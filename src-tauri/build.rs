fn main() {
    let commands = tauri_build::AppManifest::new().commands(&[
        "inspect_help",
        "run_command",
        "choose_file",
        "import_profile",
        "export_profile",
        "list_profiles",
        "read_library_profile",
        "save_library_profile",
        "delete_library_profile",
        "open_profiles_folder",
        "next_document",
    ]);
    tauri_build::try_build(tauri_build::Attributes::new().app_manifest(commands))
        .expect("build GFC permissions");
}
