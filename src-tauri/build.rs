fn main() {
    let commands = tauri_build::AppManifest::new().commands(&[
        "inspect_help",
        "run_command",
        "choose_file",
        "import_profile",
        "export_profile",
    ]);
    tauri_build::try_build(tauri_build::Attributes::new().app_manifest(commands))
        .expect("build GFC permissions");
}
