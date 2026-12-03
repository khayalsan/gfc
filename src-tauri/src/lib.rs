mod documents;
mod settings;
use settings::*;
mod runner;
use documents::*;

use runner::{Output, execute, resolve};
use std::{path::PathBuf, time::Duration};
use tauri::{AppHandle, State};
use tauri_plugin_dialog::DialogExt;
use tokio::sync::Mutex;

#[derive(Default)]
struct Session(Mutex<Option<PathBuf>>);

#[tauri::command]
async fn inspect_help(
    program: String,
    commands: Vec<String>,
    session: State<'_, Session>,
) -> Result<Output, String> {
    let mut inspected = session
        .0
        .try_lock()
        .map_err(|_| "An executable is already running.")?;
    *inspected = None;
    if commands.len() > 8
        || commands.iter().any(|s| {
            s.is_empty()
                || s.len() > 128
                || s.starts_with('-')
                || !s
                    .bytes()
                    .all(|b| b.is_ascii_alphanumeric() || b"-_:.".contains(&b))
        })
    {
        return Err("Invalid subcommand path.".into());
    }
    let path = resolve(&program)?;
    let mut argv = commands;
    argv.push("--help".into());
    let output = execute(&path, &argv, Duration::from_secs(5)).await?;
    if !output.timed_out {
        *inspected = Some(path);
    }
    Ok(output)
}

#[tauri::command]
async fn run_command(
    program: String,
    argv: Vec<String>,
    session: State<'_, Session>,
) -> Result<Output, String> {
    let guard = session
        .0
        .try_lock()
        .map_err(|_| "An executable is already running.")?;
    let path = guard
        .as_ref()
        .filter(|p| p.to_str() == Some(&program))
        .ok_or("Inspect this executable first.")?;
    execute(path, &argv, Duration::from_secs(30)).await
}

#[tauri::command]
async fn choose_file(app: AppHandle) -> Result<Option<String>, String> {
    let path = app.dialog().file().blocking_pick_file();
    path.map(|file| {
        file.into_path().map_err(|e| e.to_string()).and_then(|p| {
            p.into_os_string()
                .into_string()
                .map_err(|_| "The file path must be valid UTF-8.".into())
        })
    })
    .transpose()
}

pub fn run() {
    tauri::Builder::default()
        .manage(Incoming::default())
        .manage(Settings::default())
        .manage(ConfigGrants::default())
        .plugin(tauri_plugin_single_instance::init(|app, args, cwd| {
            enqueue(
                app,
                args.into_iter()
                    .skip(1)
                    .map(|p| PathBuf::from(&cwd).join(p)),
            );
        }))
        .setup(|app| {
            enqueue(app.handle(), std::env::args_os().skip(1).map(PathBuf::from));
            Ok(())
        })
        .plugin(tauri_plugin_dialog::init())
        .plugin(tauri_plugin_opener::init())
        .manage(Session::default())
        .invoke_handler(tauri::generate_handler![
            inspect_help,
            run_command,
            choose_file,
            import_profile,
            export_profile,
            list_profiles,
            read_library_profile,
            save_library_profile,
            delete_library_profile,
            open_profiles_folder,
            next_document,
            open_settings,
            pick_command_config,
            open_command_config,
            choose_settings_schema,
            preview_settings,
            apply_settings
        ])
        .build(tauri::generate_context!())
        .expect("error while running GFC")
        .run(|_app, _event| {
            #[cfg(target_os = "macos")]
            if let tauri::RunEvent::Opened { urls } = _event {
                enqueue(
                    _app,
                    urls.into_iter().filter_map(|url| url.to_file_path().ok()),
                );
            }
        });
}
