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
        "open_settings",
        "pick_command_config",
        "open_command_config",
        "choose_settings_schema",
        "preview_settings",
        "apply_settings",
    ]);
    tauri_build::try_build(tauri_build::Attributes::new().app_manifest(commands))
        .expect("build GFC permissions");
}
