mod runner;

use runner::{Output, execute, resolve};
use std::{
    fs::File,
    io::{Read, Write},
    path::PathBuf,
    time::Duration,
};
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

const PROFILE_LIMIT: usize = 256 * 1024;

#[tauri::command]
async fn import_profile(app: AppHandle) -> Result<Option<String>, String> {
    let Some(file) = app
        .dialog()
        .file()
        .add_filter("GFC profile", &["json"])
        .blocking_pick_file()
    else {
        return Ok(None);
    };
    let mut data = String::new();
    File::open(file.into_path().map_err(|e| e.to_string())?)
        .map_err(|e| e.to_string())?
        .take((PROFILE_LIMIT + 1) as u64)
        .read_to_string(&mut data)
        .map_err(|e| e.to_string())?;
    if data.len() > PROFILE_LIMIT {
        return Err("Profile exceeds 256 KiB.".into());
    }
    Ok(Some(data))
}

#[tauri::command]
async fn export_profile(app: AppHandle, data: String) -> Result<bool, String> {
    if data.len() > PROFILE_LIMIT {
        return Err("Profile exceeds 256 KiB.".into());
    }
    let Some(file) = app
        .dialog()
        .file()
        .set_file_name("command.gfc.json")
        .add_filter("GFC profile", &["json"])
        .blocking_save_file()
    else {
        return Ok(false);
    };
    let path = file.into_path().map_err(|e| e.to_string())?;
    let mut temporary =
        tempfile::NamedTempFile::new_in(path.parent().ok_or("Invalid destination.")?)
            .map_err(|e| e.to_string())?;
    temporary
        .write_all(data.as_bytes())
        .map_err(|e| e.to_string())?;
    temporary.persist(path).map_err(|e| e.to_string())?;
    Ok(true)
}

pub fn run() {
    tauri::Builder::default()
        .plugin(tauri_plugin_dialog::init())
        .manage(Session::default())
        .invoke_handler(tauri::generate_handler![
            inspect_help,
            run_command,
            choose_file,
            import_profile,
            export_profile
        ])
        .run(tauri::generate_context!())
        .expect("error while running GFC");
}
