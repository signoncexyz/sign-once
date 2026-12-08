//! Sign Once, the offline signer. The web view does the UI and the signing (the SDK); this side only does what a
//! web page cannot: keep the encrypted vault on disk, build the key tree fast, and write a file the user picked.
//! There is no network code here and no plugin that could add any. See tauri.conf.json (CSP) and capabilities/.

use serde::Serialize;
use sign_once_core::{files, tree};
use std::path::PathBuf;
use std::sync::atomic::{AtomicUsize, Ordering};
use tauri::ipc::{InvokeBody, Request, Response};
use tauri::{AppHandle, Manager, WebviewWindow};

/// Leaves finished by the tree build that is running now (the UI polls this for its progress bar).
static TREE_PROGRESS: AtomicUsize = AtomicUsize::new(0);

#[derive(Serialize)]
struct Flags {
    /// SIGNONCE_DEMO=1 (screenshot runs only): fixed demo seed and a footer that says so.
    demo: bool,
    /// Only with the demo flag: a 32-byte hex seed from SIGNONCE_DEMO_SEED (the public fork-only demo seed).
    demo_seed: Option<String>,
    version: &'static str,
    platform: &'static str,
    data_dir: String,
}

fn data_dir(app: &AppHandle) -> Result<PathBuf, String> {
    // SIGNONCE_DATA_DIR lets tests and screenshot runs use a throwaway folder.
    if let Ok(d) = std::env::var("SIGNONCE_DATA_DIR") {
        if !d.is_empty() {
            return Ok(PathBuf::from(d));
        }
    }
    app.path().app_data_dir().map_err(|e| e.to_string())
}

fn raw_body<'a>(request: &'a Request<'a>) -> Result<&'a [u8], String> {
    match request.body() {
        InvokeBody::Raw(b) => Ok(b.as_slice()),
        InvokeBody::Json(_) => Err("expected a binary body".into()),
    }
}

fn header(request: &Request<'_>, name: &str) -> String {
    request.headers().get(name).and_then(|v| v.to_str().ok()).unwrap_or("").to_string()
}

fn decode_component(s: &str) -> String {
    let b = s.as_bytes();
    let mut out = Vec::with_capacity(b.len());
    let mut i = 0;
    while i < b.len() {
        if b[i] == b'%' && i + 2 < b.len() {
            let hex = std::str::from_utf8(&b[i + 1..i + 3]).ok().and_then(|h| u8::from_str_radix(h, 16).ok());
            if let Some(v) = hex {
                out.push(v);
                i += 3;
                continue;
            }
        }
        out.push(b[i]);
        i += 1;
    }
    String::from_utf8_lossy(&out).into_owned()
}

#[tauri::command]
fn app_flags(app: AppHandle) -> Result<Flags, String> {
    let demo = std::env::var("SIGNONCE_DEMO").map(|v| v == "1").unwrap_or(false);
    let demo_seed = if demo {
        std::env::var("SIGNONCE_DEMO_SEED").ok().filter(|h| h.len() == 64 && h.bytes().all(|c| c.is_ascii_hexdigit()))
    } else {
        None
    };
    Ok(Flags {
        demo,
        demo_seed,
        version: env!("CARGO_PKG_VERSION"),
        platform: std::env::consts::OS,
        data_dir: data_dir(&app)?.to_string_lossy().into_owned(),
    })
}

#[tauri::command]
fn vault_load(app: AppHandle) -> Result<Response, String> {
    let bytes = files::vault_load(&data_dir(&app)?).map_err(|e| format!("could not read the vault: {e}"))?;
    Ok(Response::new(bytes.unwrap_or_default()))
}

#[tauri::command]
fn vault_save(app: AppHandle, request: Request<'_>) -> Result<(), String> {
    let bytes = raw_body(&request)?;
    files::vault_save(&data_dir(&app)?, bytes).map_err(|e| format!("could not save the vault: {e}"))
}

#[tauri::command]
fn vault_wipe(app: AppHandle) -> Result<(), String> {
    files::vault_wipe(&data_dir(&app)?).map_err(|e| format!("could not wipe the vault: {e}"))
}

#[tauri::command]
fn tree_progress() -> usize {
    TREE_PROGRESS.load(Ordering::SeqCst)
}

/// Returns root (32) ++ pubSeed (32) ++ packed tree (2,047 x 32) as one binary response.
#[tauri::command]
async fn build_tree(seed_hex: String, chain_id: u64, account: u32, generation: u32) -> Result<Response, String> {
    let mut raw = tree::from_hex(&seed_hex)?;
    if raw.len() != 32 {
        raw.fill(0);
        return Err("the seed must be 32 bytes".into());
    }
    let mut seed = [0u8; 32];
    seed.copy_from_slice(&raw);
    raw.fill(0);
    let wire = tauri::async_runtime::spawn_blocking(move || {
        let t = tree::build_tree(&seed, chain_id, account, generation, &TREE_PROGRESS);
        seed.fill(0);
        t.to_wire()
    })
    .await
    .map_err(|e| e.to_string())?;
    Ok(Response::new(wire))
}

/// Body = file bytes. Headers: x-file-name (URL-encoded), x-save-mode ("dialog" or "documents").
/// Returns the path written, or "" if the user closed the dialog.
#[tauri::command]
async fn save_file(app: AppHandle, window: WebviewWindow, request: Request<'_>) -> Result<String, String> {
    let bytes = raw_body(&request)?.to_vec();
    let name = files::sanitize_name(&decode_component(&header(&request, "x-file-name")));
    let mode = header(&request, "x-save-mode");
    let documents = app.path().document_dir().map_err(|e| e.to_string())?.join("SignOnce");

    if mode == "documents" {
        let path = files::write_new_file(&documents, &name, &bytes).map_err(|e| format!("could not save: {e}"))?;
        return Ok(path.to_string_lossy().into_owned());
    }

    save_with_dialog(window, name, bytes, documents).await
}

#[cfg(any(windows, target_os = "macos"))]
async fn save_with_dialog(window: WebviewWindow, name: String, bytes: Vec<u8>, _documents: PathBuf) -> Result<String, String> {
    let chosen = tauri::async_runtime::spawn_blocking(move || {
        rfd::FileDialog::new().set_file_name(&name).set_parent(&window).save_file()
    })
    .await
    .map_err(|e| e.to_string())?;
    match chosen {
        None => Ok(String::new()),
        Some(path) => {
            std::fs::write(&path, &bytes).map_err(|e| format!("could not save: {e}"))?;
            Ok(path.to_string_lossy().into_owned())
        }
    }
}

/// Linux: no dialog crate (see Cargo.toml); the file goes to ~/Documents/SignOnce and the UI shows the path.
#[cfg(not(any(windows, target_os = "macos")))]
async fn save_with_dialog(_window: WebviewWindow, name: String, bytes: Vec<u8>, documents: PathBuf) -> Result<String, String> {
    let path = files::write_new_file(&documents, &name, &bytes).map_err(|e| format!("could not save: {e}"))?;
    Ok(path.to_string_lossy().into_owned())
}

#[cfg_attr(mobile, tauri::mobile_entry_point)]
pub fn run() {
    tauri::Builder::default()
        .invoke_handler(tauri::generate_handler![
            app_flags,
            build_tree,
            tree_progress,
            vault_load,
            vault_save,
            vault_wipe,
            save_file
        ])
        .run(tauri::generate_context!())
        .expect("error while running Sign Once");
}
