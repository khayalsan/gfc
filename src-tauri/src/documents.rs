use serde::Serialize;
use sha2::{Digest, Sha256};
use std::{
    collections::VecDeque,
    fs,
    io::{Read, Write},
    path::{Component, Path, PathBuf},
    sync::Mutex,
};
use tauri::{AppHandle, Emitter, Manager};
use tauri_plugin_dialog::DialogExt;
use tauri_plugin_opener::OpenerExt;

const LIMIT: usize = 256 * 1024;
type Result<T> = std::result::Result<T, String>;
static WRITES: Mutex<()> = Mutex::new(());
#[derive(Default)]
pub struct Incoming(Mutex<VecDeque<PathBuf>>);

fn gfc(path: &Path) -> bool {
    path.extension()
        .is_some_and(|e| e.eq_ignore_ascii_case("gfc"))
}

pub fn enqueue(app: &AppHandle, paths: impl IntoIterator<Item = PathBuf>) {
    let incoming = app.state::<Incoming>();
    let mut queue = incoming.0.lock().unwrap();
    for path in paths.into_iter().filter(|p| gfc(p)) {
        if queue.len() < 32 && !queue.contains(&path) {
            queue.push_back(path);
        }
    }
    if !queue.is_empty() {
        drop(queue);
        let _ = app.emit_to("main", "profile-open", ());
        if let Some(window) = app.get_webview_window("main") {
            let _ = window.unminimize();
            let _ = window.set_focus();
        }
    }
}
fn folder(app: &AppHandle) -> Result<PathBuf> {
    let dir = app
        .path()
        .app_data_dir()
        .map_err(|e| e.to_string())?
        .join("Profiles");
    fs::create_dir_all(&dir).map_err(|e| e.to_string())?;
    if !fs::symlink_metadata(&dir)
        .map_err(|e| e.to_string())?
        .file_type()
        .is_dir()
    {
        return Err("Profiles must be a directory.".into());
    }
    Ok(dir)
}
fn library_path(dir: &Path, id: &str) -> Result<PathBuf> {
    let path = Path::new(id);
    if id.contains(['/', '\\', ':', '\0'])
        || !gfc(path)
        || !matches!(
            path.components().collect::<Vec<_>>().as_slice(),
            [Component::Normal(_)]
        )
    {
        return Err("Invalid profile filename.".into());
    }
    Ok(dir.join(id))
}
#[derive(Serialize)]
pub struct Contents {
    data: String,
    revision: String,
}
fn read(path: &Path) -> Result<Contents> {
    let meta = fs::symlink_metadata(path).map_err(|e| e.to_string())?;
    if !meta.file_type().is_file() || meta.len() > LIMIT as u64 {
        return Err("Expected a regular profile file of at most 256 KiB.".into());
    }
    let mut options = fs::OpenOptions::new();
    options.read(true);
    #[cfg(unix)]
    {
        use std::os::unix::fs::OpenOptionsExt;
        options.custom_flags(libc::O_NOFOLLOW | libc::O_NONBLOCK);
    }
    let file = options.open(path).map_err(|e| e.to_string())?;
    if !file.metadata().map_err(|e| e.to_string())?.is_file() {
        return Err("Expected a regular file.".into());
    }
    let mut data = String::new();
    file.take((LIMIT + 1) as u64)
        .read_to_string(&mut data)
        .map_err(|e| e.to_string())?;
    if data.len() > LIMIT {
        return Err("Profile exceeds 256 KiB.".into());
    }
    let revision = format!("{:x}", Sha256::digest(data.as_bytes()));
    Ok(Contents { data, revision })
}
fn validate(data: &str) -> Result<()> {
    if data.len() > LIMIT {
        return Err("Profile exceeds 256 KiB.".into());
    }
    let doc: serde_json::Value = serde_json::from_str(data).map_err(|e| e.to_string())?;
    if doc["format"] != "gfc-profile" || !matches!(doc["version"].as_u64(), Some(2 | 3)) {
        return Err("Unsupported GFC document.".into());
    }
    Ok(())
}
fn atomic_write(path: &Path, data: &str, replace: bool) -> Result<()> {
    validate(data)?;
    let mut file = tempfile::NamedTempFile::new_in(path.parent().ok_or("Invalid destination.")?)
        .map_err(|e| e.to_string())?;
    file.write_all(data.as_bytes())
        .and_then(|_| file.as_file().sync_all())
        .map_err(|e| e.to_string())?;
    if replace {
        file.persist(path)
    } else {
        file.persist_noclobber(path)
    }
    .map_err(|e| format!("Could not save profile: {}", e.error))?;
    Ok(())
}
fn check_revision(path: &Path, expected: &str) -> Result<()> {
    if read(path)?.revision != expected {
        return Err("This file changed on disk. Reopen it before saving or deleting.".into());
    }
    Ok(())
}
#[tauri::command]
pub async fn list_profiles(app: AppHandle) -> Result<Vec<String>> {
    let mut names = Vec::new();
    for entry in fs::read_dir(folder(&app)?).map_err(|e| e.to_string())? {
        let entry = entry.map_err(|e| e.to_string())?;
        if gfc(&entry.path()) {
            names.push(entry.file_name().to_string_lossy().into_owned());
        }
    }
    names.sort();
    Ok(names)
}
#[tauri::command]
pub async fn read_library_profile(app: AppHandle, id: String) -> Result<Contents> {
    read(&library_path(&folder(&app)?, &id)?)
}
#[tauri::command]
pub async fn save_library_profile(
    app: AppHandle,
    id: String,
    data: String,
    expected: Option<String>,
) -> Result<String> {
    let _guard = WRITES
        .lock()
        .map_err(|_| "Could not lock profile library.")?;
    let path = library_path(&folder(&app)?, &id)?;
    if let Some(revision) = &expected {
        check_revision(&path, revision)?
    }
    atomic_write(&path, &data, expected.is_some())?;
    let saved = read(&path)?;
    if saved.data != data {
        return Err("Profile could not be verified after saving.".into());
    }
    Ok(saved.revision)
}
#[tauri::command]
pub async fn delete_library_profile(app: AppHandle, id: String, expected: String) -> Result<()> {
    let _guard = WRITES
        .lock()
        .map_err(|_| "Could not lock profile library.")?;
    let path = library_path(&folder(&app)?, &id)?;
    check_revision(&path, &expected)?;
    fs::remove_file(path).map_err(|e| e.to_string())
}
#[tauri::command]
pub async fn open_profiles_folder(app: AppHandle) -> Result<()> {
    app.opener()
        .open_path(folder(&app)?.to_string_lossy(), None::<String>)
        .map_err(|e| e.to_string())
}
#[derive(Serialize)]
#[serde(rename_all = "lowercase")]
pub enum Opened {
    Ok(Contents),
    Error(String),
}

#[tauri::command]
pub async fn next_document(app: AppHandle) -> Option<Opened> {
    let path = app.state::<Incoming>().0.lock().unwrap().pop_front();
    path.map(|p| match read(&p) {
        Ok(file) => Opened::Ok(file),
        Err(e) => Opened::Error(format!("{}: {e}", p.display())),
    })
}
#[tauri::command]
pub async fn import_profile(app: AppHandle) -> Result<Option<Contents>> {
    let selected = app
        .dialog()
        .file()
        .add_filter("GFC profile", &["gfc", "json"])
        .blocking_pick_file();
    selected
        .map(|f| read(&f.into_path().map_err(|e| e.to_string())?))
        .transpose()
}
#[tauri::command]
pub async fn export_profile(app: AppHandle, data: String) -> Result<bool> {
    validate(&data)?;
    let selected = app
        .dialog()
        .file()
        .set_file_name("command.gfc")
        .add_filter("GFC document", &["gfc"])
        .blocking_save_file();
    let Some(file) = selected else {
        return Ok(false);
    };
    let path = file.into_path().map_err(|e| e.to_string())?;
    if !gfc(&path) {
        return Err("Use a .gfc filename.".into());
    }
    atomic_write(&path, &data, true)?;
    Ok(true)
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn failed_writes_leave_existing_files_intact() {
        let dir = tempfile::tempdir().unwrap();
        let destination = dir.path().join("profile.gfc");
        fs::write(&destination, "original").unwrap();
        assert!(atomic_write(&destination, "{}", true).is_err());
        assert_eq!(fs::read_to_string(&destination).unwrap(), "original");
        let absent = dir.path().join("missing/profile.gfc");
        assert!(atomic_write(&absent, r#"{"format":"gfc-profile","version":2}"#, false).is_err());
        assert!(!absent.exists());
    }

    #[test]
    fn no_clobber_and_stale_writes() {
        let dir = tempfile::tempdir().unwrap();
        let p = library_path(dir.path(), "Sample.gfc").unwrap();
        let data = r#"{"format":"gfc-profile","version":2}"#;
        atomic_write(&p, data, false).unwrap();
        let rev = read(&p).unwrap().revision;
        assert!(atomic_write(&p, data, false).is_err());
        assert!(check_revision(&p, &rev).is_ok());
        fs::write(&p, "changed").unwrap();
        assert!(check_revision(&p, &rev).is_err());
        for bad in ["../a.gfc", "C:foo.gfc", "a/b.gfc", "test.json"] {
            assert!(library_path(dir.path(), bad).is_err())
        }
        assert!(validate(r#"{"version":9}"#).is_err());
        fs::write(&p, vec![b' '; LIMIT + 1]).unwrap();
        assert!(read(&p).is_err());
    }
}
