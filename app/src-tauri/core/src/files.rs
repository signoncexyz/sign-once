//! The two kinds of file the app writes: the encrypted vault (atomic, with one backup) and user-chosen
//! output files (signed bundles, seed exports). The vault bytes are opaque here: the web view encrypts them.

use std::fs;
use std::io::{self, Write};
use std::path::{Path, PathBuf};

/// Every vault starts with these 8 bytes so a damaged or foreign file is never mistaken for one.
pub const VAULT_MAGIC: &[u8; 8] = b"ONCEVLT1";
const VAULT_FILE: &str = "vault.once";
const VAULT_TMP: &str = "vault.once.tmp";
const VAULT_BAK: &str = "vault.once.bak";
/// Upper bound for one vault (public trees for a few accounts plus the ledger stay far below this).
pub const VAULT_MAX: usize = 32 * 1024 * 1024;

fn valid_vault(bytes: &[u8]) -> bool {
    bytes.len() > VAULT_MAGIC.len() && bytes.len() <= VAULT_MAX && bytes.starts_with(VAULT_MAGIC)
}

/// Write the vault atomically: temp file, flush to disk, keep the previous copy as `.bak`, rename into place.
pub fn vault_save(dir: &Path, bytes: &[u8]) -> io::Result<()> {
    if !valid_vault(bytes) {
        return Err(io::Error::new(io::ErrorKind::InvalidInput, "not a Sign Once vault"));
    }
    fs::create_dir_all(dir)?;
    let tmp = dir.join(VAULT_TMP);
    let final_path = dir.join(VAULT_FILE);
    {
        let mut f = fs::File::create(&tmp)?;
        f.write_all(bytes)?;
        f.sync_all()?;
    }
    if final_path.exists() {
        // Best effort: a failed backup must not block saving the new ledger.
        let _ = fs::copy(&final_path, dir.join(VAULT_BAK));
    }
    fs::rename(&tmp, &final_path)
}

/// The vault bytes, or None when there is none. Falls back to the backup if the main file is damaged.
pub fn vault_load(dir: &Path) -> io::Result<Option<Vec<u8>>> {
    for name in [VAULT_FILE, VAULT_BAK] {
        match fs::read(dir.join(name)) {
            Ok(b) if valid_vault(&b) => return Ok(Some(b)),
            Ok(_) => continue,
            Err(e) if e.kind() == io::ErrorKind::NotFound => continue,
            Err(e) => return Err(e),
        }
    }
    Ok(None)
}

/// Delete the vault, its backup and any leftover temp file.
pub fn vault_wipe(dir: &Path) -> io::Result<()> {
    for name in [VAULT_FILE, VAULT_BAK, VAULT_TMP] {
        match fs::remove_file(dir.join(name)) {
            Ok(()) => {}
            Err(e) if e.kind() == io::ErrorKind::NotFound => {}
            Err(e) => return Err(e),
        }
    }
    Ok(())
}

/// Keep only a plain file name: no folders, no drive letters, no control characters, at most 120 characters.
pub fn sanitize_name(name: &str) -> String {
    let base = name.rsplit(['/', '\\']).next().unwrap_or("");
    let cleaned: String = base
        .chars()
        .map(|c| if c.is_ascii_alphanumeric() || matches!(c, '.' | '-' | '_' | ' ') { c } else { '-' })
        .collect();
    let cleaned = cleaned.trim_matches(|c| c == '.' || c == ' ').to_string();
    let cleaned: String = cleaned.chars().take(120).collect();
    if cleaned.is_empty() {
        "sign-once-file".to_string()
    } else {
        cleaned
    }
}

/// Write `bytes` into `dir` under a safe version of `name`, never overwriting an existing file.
pub fn write_new_file(dir: &Path, name: &str, bytes: &[u8]) -> io::Result<PathBuf> {
    fs::create_dir_all(dir)?;
    let safe = sanitize_name(name);
    let (stem, ext) = match safe.rfind('.') {
        Some(i) if i > 0 => (safe[..i].to_string(), safe[i..].to_string()),
        _ => (safe.clone(), String::new()),
    };
    for n in 0..1000 {
        let candidate = if n == 0 { safe.clone() } else { format!("{stem}-{n}{ext}") };
        let path = dir.join(candidate);
        match fs::OpenOptions::new().write(true).create_new(true).open(&path) {
            Ok(mut f) => {
                f.write_all(bytes)?;
                f.sync_all()?;
                return Ok(path);
            }
            Err(e) if e.kind() == io::ErrorKind::AlreadyExists => continue,
            Err(e) => return Err(e),
        }
    }
    Err(io::Error::new(io::ErrorKind::AlreadyExists, "too many files with this name"))
}

#[cfg(test)]
mod tests {
    use super::*;

    fn scratch(tag: &str) -> PathBuf {
        let p = std::env::temp_dir().join(format!("sign-once-test-{}-{}", tag, std::process::id()));
        let _ = fs::remove_dir_all(&p);
        p
    }

    fn blob(tail: &[u8]) -> Vec<u8> {
        let mut v = VAULT_MAGIC.to_vec();
        v.extend_from_slice(tail);
        v
    }

    #[test]
    fn vault_round_trips_byte_for_byte() {
        let dir = scratch("rt");
        assert_eq!(vault_load(&dir).unwrap(), None);
        let data = blob(&(0..=255u8).collect::<Vec<_>>());
        vault_save(&dir, &data).unwrap();
        assert_eq!(vault_load(&dir).unwrap().unwrap(), data);
        assert!(!dir.join(VAULT_TMP).exists(), "temp file must be gone after a save");
        fs::remove_dir_all(&dir).unwrap();
    }

    #[test]
    fn second_save_replaces_and_keeps_a_backup() {
        let dir = scratch("bak");
        vault_save(&dir, &blob(b"one")).unwrap();
        vault_save(&dir, &blob(b"two")).unwrap();
        assert_eq!(vault_load(&dir).unwrap().unwrap(), blob(b"two"));
        assert_eq!(fs::read(dir.join(VAULT_BAK)).unwrap(), blob(b"one"));
        fs::remove_dir_all(&dir).unwrap();
    }

    #[test]
    fn damaged_vault_falls_back_to_the_backup() {
        let dir = scratch("dmg");
        vault_save(&dir, &blob(b"one")).unwrap();
        vault_save(&dir, &blob(b"two")).unwrap();
        fs::write(dir.join(VAULT_FILE), b"half-written garbage").unwrap();
        assert_eq!(vault_load(&dir).unwrap().unwrap(), blob(b"one"));
        fs::remove_dir_all(&dir).unwrap();
    }

    #[test]
    fn leftover_temp_file_is_ignored() {
        let dir = scratch("tmp");
        vault_save(&dir, &blob(b"good")).unwrap();
        fs::write(dir.join(VAULT_TMP), blob(b"crashed mid-write")).unwrap();
        assert_eq!(vault_load(&dir).unwrap().unwrap(), blob(b"good"));
        fs::remove_dir_all(&dir).unwrap();
    }

    #[test]
    fn refuses_to_save_something_that_is_not_a_vault() {
        let dir = scratch("bad");
        assert!(vault_save(&dir, b"plain text").is_err());
        assert!(vault_save(&dir, VAULT_MAGIC).is_err(), "magic alone is empty");
        assert_eq!(vault_load(&dir).unwrap(), None);
        let _ = fs::remove_dir_all(&dir);
    }

    #[test]
    fn wipe_removes_everything_and_is_repeatable() {
        let dir = scratch("wipe");
        vault_save(&dir, &blob(b"one")).unwrap();
        vault_save(&dir, &blob(b"two")).unwrap();
        vault_wipe(&dir).unwrap();
        assert_eq!(vault_load(&dir).unwrap(), None);
        vault_wipe(&dir).unwrap();
        fs::remove_dir_all(&dir).unwrap();
    }

    #[test]
    fn names_cannot_escape_the_folder() {
        assert_eq!(sanitize_name("..\\..\\Windows\\evil.exe"), "evil.exe");
        assert_eq!(sanitize_name("../../etc/passwd"), "passwd");
        assert_eq!(sanitize_name("C:\\x\\signed 0x12.json"), "signed 0x12.json");
        assert_eq!(sanitize_name(""), "sign-once-file");
        assert_eq!(sanitize_name("..."), "sign-once-file");
        assert_eq!(sanitize_name("a\u{0}b:c*d.json"), "a-b-c-d.json");
        assert!(sanitize_name(&"x".repeat(500)).len() <= 120);
    }

    #[test]
    fn output_files_never_overwrite() {
        let dir = scratch("out");
        let a = write_new_file(&dir, "signed.json", b"1").unwrap();
        let b = write_new_file(&dir, "signed.json", b"2").unwrap();
        assert_ne!(a, b);
        assert_eq!(fs::read(&a).unwrap(), b"1");
        assert_eq!(b.file_name().unwrap(), "signed-1.json");
        fs::remove_dir_all(&dir).unwrap();
    }
}
