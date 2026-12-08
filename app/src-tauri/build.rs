fn main() {
    // Only these commands exist for the web view, and each one needs its own permission in capabilities/.
    let commands = &[
        "app_flags",
        "build_tree",
        "tree_progress",
        "vault_load",
        "vault_save",
        "vault_wipe",
        "save_file",
    ];
    tauri_build::try_build(
        tauri_build::Attributes::new().app_manifest(tauri_build::AppManifest::new().commands(commands)),
    )
    .expect("failed to run tauri-build");
}
