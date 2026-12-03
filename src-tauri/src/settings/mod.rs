mod file;
mod schema;
mod syntax;
use file::{Metadata, Selected};
use schema::Field;
use serde::{Deserialize, Serialize};
use serde_json::Value;
use std::{
    collections::{BTreeMap, HashSet},
    ffi::OsStr,
    path::{Path, PathBuf},
    sync::{
        Mutex,
        atomic::{AtomicU64, Ordering},
    },
};
use syntax::{Key, Syntax};
use tauri::{AppHandle, State};
use tauri_plugin_dialog::DialogExt;
const MAX_BYTES: usize = 512 * 1024;
type Result<T> = std::result::Result<T, String>;
fn id() -> u64 {
    static IDS: AtomicU64 = AtomicU64::new(1);
    IDS.fetch_add(1, Ordering::Relaxed)
}
#[derive(Default)]
pub struct Settings(Mutex<Option<Session>>);
struct Session {
    path: PathBuf,
    grant: Option<String>,
    file: Selected,
    original: String,
    meta: Metadata,
    format: String,
    syntax: Syntax,
    schema_name: Option<String>,
    schema: Option<Value>,
    message: String,
    fields: BTreeMap<Key, Field>,
    revision: u64,
    preview: Option<(u64, String)>,
}
#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct View<'a> {
    revision: u64,
    name: String,
    path: String,
    format: &'a str,
    schema_name: &'a Option<String>,
    message: &'a str,
    fields: Vec<&'a Field>,
    groups: Vec<&'a Key>,
    skipped: usize,
}
#[derive(Deserialize)]
pub struct Edit {
    key: Key,
    value: Value,
}
#[derive(Serialize)]
pub struct Change {
    key: Key,
    before: String,
    after: String,
}
#[derive(Serialize)]
pub struct Preview {
    token: u64,
    changes: Vec<Change>,
}
fn sibling(s: &str) -> Option<&OsStr> {
    let name = s.strip_prefix("./").unwrap_or(s);
    let stem = name.split('.').next()?.trim_end().to_ascii_uppercase();
    let device = matches!(
        stem.as_str(),
        "CON" | "NUL" | "AUX" | "PRN" | "CONIN$" | "CONOUT$"
    ) || ["COM", "LPT"].iter().any(|prefix| {
        stem.strip_prefix(prefix).is_some_and(|s| {
            s.len() == 1 && s.as_bytes()[0].is_ascii_digit() || matches!(s, "¹" | "²" | "³")
        })
    });
    if device
        || name.chars().any(char::is_control)
        || name.is_empty()
        || name.len() > 255
        || name.contains(['/', '\\', ':', '%', '?', '#', '\0'])
        || !name.to_ascii_lowercase().ends_with(".json")
        || name.starts_with('.')
    {
        return None;
    }
    Some(OsStr::new(name))
}
impl Session {
    fn open(path: &Path) -> Result<Self> {
        Self::open_matching(path, None)
    }
    fn open_matching(path: &Path, expected: Option<&Metadata>) -> Result<Self> {
        let format = path
            .extension()
            .and_then(OsStr::to_str)
            .unwrap_or("")
            .to_ascii_lowercase();
        if !matches!(format.as_str(), "json" | "toml") {
            return Err("Choose a .json or .toml config.".into());
        }
        let file = Selected::new(path)?;
        let (original, meta) = file.read_matching(&file.name, expected)?;
        let syntax = Syntax::parse(&original, &format)?;
        let mut schema = None;
        let mut schema_name = None;
        let mut message = String::new();
        let mut fields = schema::fields(&syntax, None)?;
        if let Some(association) = syntax.leaves.get(&vec!["$schema".into()]) {
            if let Some(name) = association
                .value
                .as_str()
                .and_then(sibling)
                .filter(|n| *n != file.name)
            {
                let result = file
                    .read(name)
                    .and_then(|(text, _)| schema::parse(&text))
                    .and_then(|s| Ok((schema::fields(&syntax, Some(&s))?, s)));
                match result {
                    Ok((projected, raw)) => {
                        fields = projected;
                        schema = Some(raw);
                        schema_name = Some(name.to_string_lossy().into_owned());
                    }
                    Err(_) => {
                        message = String::from(
                            "The associated local schema could not be loaded. Showing fields from the config.",
                        );
                    }
                }
            } else {
                message = String::from(
                    "Choose a local schema to use this association. Showing fields from the config.",
                );
            }
        }
        Ok(Self {
            path: path.to_owned(),
            grant: None,
            file,
            original,
            meta,
            format,
            syntax,
            schema_name,
            schema,
            message,
            fields,
            revision: id(),
            preview: None,
        })
    }
    fn view(&self) -> Result<Value> {
        serde_json::to_value(View {
            revision: self.revision,
            name: self.file.name.to_string_lossy().into_owned(),
            path: self.path.to_string_lossy().into_owned(),
            format: &self.format,
            schema_name: &self.schema_name,
            message: &self.message,
            fields: self.fields.values().collect(),
            groups: self.syntax.objects.keys().collect(),
            skipped: self.syntax.skipped,
        })
        .map_err(|_| "Cannot display settings.".into())
    }
    fn attach(&mut self, path: &Path) -> Result<()> {
        if !path
            .extension()
            .is_some_and(|e| e.eq_ignore_ascii_case("json"))
        {
            return Err("Choose a JSON schema.".into());
        }
        let f = Selected::new(path)?;
        let (text, _) = f.read(&f.name)?;
        let schema = schema::parse(&text)?;
        let fields = schema::fields(&self.syntax, Some(&schema))?;
        self.schema = Some(schema);
        self.fields = fields;
        self.schema_name = Some(f.name.to_string_lossy().into_owned());
        self.message.clear();
        self.revision = id();
        self.preview = None;
        Ok(())
    }
    fn prepare(&mut self, edits: Vec<Edit>) -> Result<Preview> {
        self.preview = None;
        self.file.check(&self.original, &self.meta)?;
        if edits.is_empty() || edits.len() > 128 {
            return Err("Preview between 1 and 128 changes.".into());
        }
        let mut replacements = vec![];
        let mut changes = vec![];
        let mut added = HashSet::new();
        let mut seen = HashSet::new();
        let mut output_size = self.original.len();
        for Edit { key, value } in edits {
            if key.is_empty()
                || key.len() > 25
                || key
                    .iter()
                    .any(|k| k.is_empty() || k.len() > 256 || k.chars().any(char::is_control))
                || key == ["$schema"]
                || !seen.insert(key.clone())
                || !syntax::usable(&value)
            {
                return Err("Invalid or repeated setting.".into());
            }
            if let Some(field) = self.fields.get(&key) {
                field.validate(&value)?
            } else if self.schema_name.is_some() || self.syntax.occupied.contains(&key) {
                return Err("This setting cannot be added or edited.".into());
            }
            let encoded = if self.format == "json" {
                value.to_string()
            } else {
                match &value {
                    Value::String(s) => toml_edit::Value::from(s.clone()),
                    Value::Bool(b) => toml_edit::Value::from(*b),
                    Value::Number(n)
                        if self
                            .syntax
                            .leaves
                            .get(&key)
                            .is_some_and(|l| l.kind == "number") =>
                    {
                        toml_edit::Value::from(n.as_f64().ok_or("Invalid number.")?)
                    }
                    Value::Number(n) if n.is_i64() => toml_edit::Value::from(n.as_i64().unwrap()),
                    Value::Number(n) => {
                        toml_edit::Value::from(n.as_f64().ok_or("Invalid number.")?)
                    }
                    _ => return Err("Unsupported TOML type.".into()),
                }
                .to_string()
            };
            let (span, after) = if let Some(leaf) = self.syntax.leaves.get(&key) {
                if leaf.value == value {
                    continue;
                }
                (leaf.span.clone(), encoded)
            } else {
                let parent = &key[..key.len() - 1];
                let obj = self
                    .syntax
                    .objects
                    .get(parent)
                    .and_then(Option::as_ref)
                    .ok_or("Add a key within an existing JSON object.")?;
                let first = added.insert(parent.to_vec());
                let insertion = format!(
                    "{}{}{}: {}",
                    if obj.nonempty || !first { "," } else { "" },
                    obj.indent,
                    Value::from(key.last().unwrap().clone()),
                    encoded
                );
                (obj.insertion..obj.insertion, insertion)
            };
            let before = self.original[span.clone()].to_owned();
            output_size = output_size + after.len() - before.len();
            if output_size > MAX_BYTES {
                return Err("Edited document exceeds 512 KiB.".into());
            }
            changes.push(Change {
                key,
                before,
                after: after.clone(),
            });
            replacements.push((span, after));
        }
        if changes.is_empty() {
            return Err("No values have changed.".into());
        }
        replacements.sort_by_key(|(r, _)| (r.start, r.end));
        let mut candidate = self.original.clone();
        for (r, s) in replacements.into_iter().rev() {
            candidate.replace_range(r, &s)
        }
        Syntax::parse(&candidate, &self.format)?;
        let token = id();
        self.preview = Some((token, candidate));
        Ok(Preview { token, changes })
    }
    fn apply(&mut self, token: u64) -> Result<()> {
        let (current, next) = self.preview.as_ref().ok_or("Preview changes again.")?;
        if *current != token {
            return Err("Preview changes again.".into());
        }
        let syntax = Syntax::parse(next, &self.format)?;
        let fields = schema::fields(&syntax, self.schema.as_ref())?;
        self.file.replace(&self.original, &self.meta, next)?;
        let actual = self.file.read(&self.file.name);
        let (_, next) = self.preview.take().unwrap();
        let (text, meta) =
            actual.map_err(|_| "Replacement completed but read-back failed. Reopen the file.")?;
        if text != next {
            return Err("Replacement completed but the file changed again. Reopen it.".into());
        }
        self.syntax = syntax;
        self.fields = fields;
        self.original = text;
        self.meta = meta;
        self.revision = id();
        Ok(())
    }
}
fn pick(app: &AppHandle, title: &str, ext: &[&str]) -> Result<Option<PathBuf>> {
    app.dialog()
        .file()
        .set_title(title)
        .add_filter(title, ext)
        .blocking_pick_file()
        .map(|p| p.into_path().map_err(|_| "Choose a local file.".into()))
        .transpose()
}
fn with_session<T>(
    state: &Settings,
    revision: u64,
    f: impl FnOnce(&mut Session) -> Result<T>,
) -> Result<T> {
    let mut lock = state.0.lock().map_err(|_| "Settings unavailable.")?;
    let s = lock
        .as_mut()
        .filter(|s| s.revision == revision)
        .ok_or("Reopen the selected config.")?;
    f(s)
}
#[derive(Default)]
pub struct ConfigGrants(Mutex<std::collections::VecDeque<(String, PathBuf, Metadata)>>);
#[derive(Serialize)]
pub struct ConfigPick {
    path: String,
    token: Option<String>,
}
#[tauri::command]
pub async fn pick_command_config(
    app: AppHandle,
    grants: State<'_, ConfigGrants>,
    editable_only: bool,
) -> Result<Option<ConfigPick>> {
    let selection = if editable_only {
        pick(&app, "Choose command config", &["json", "toml"])?
    } else {
        app.dialog()
            .file()
            .set_title("Choose command config")
            .blocking_pick_file()
            .map(|f| f.into_path().map_err(|_| "Choose a local file."))
            .transpose()?
    };
    let Some(path) = selection else {
        return Ok(None);
    };
    let display = path.to_str().ok_or("Choose a UTF-8 path.")?.to_owned();
    let supported = path
        .extension()
        .is_some_and(|ext| ext.eq_ignore_ascii_case("json") || ext.eq_ignore_ascii_case("toml"));
    let token = if supported {
        let meta = Selected::new(&path)?.snapshot()?;
        let token = uuid::Uuid::new_v4().to_string();
        let mut grants = grants.0.lock().map_err(|_| "Config picker unavailable.")?;
        if grants.len() >= 64 {
            grants.pop_front();
        }
        grants.push_back((token.clone(), path, meta));
        Some(token)
    } else if editable_only {
        return Err("Choose a JSON or TOML document.".into());
    } else {
        None
    };
    Ok(Some(ConfigPick {
        path: display,
        token,
    }))
}
#[tauri::command]
pub async fn open_command_config(
    token: String,
    grants: State<'_, ConfigGrants>,
    state: State<'_, Settings>,
) -> Result<Value> {
    let (path, meta) = {
        let grants = grants.0.lock().map_err(|_| "Config picker unavailable.")?;
        grants
            .iter()
            .find(|g| g.0 == token)
            .map(|g| (g.1.clone(), g.2.clone()))
            .ok_or("Choose this config again to edit it.")?
    };
    let mut session = Session::open_matching(&path, Some(&meta))?;
    session.grant = Some(token);
    let view = session.view()?;
    *state.0.lock().map_err(|_| "Settings unavailable.")? = Some(session);
    Ok(view)
}
#[tauri::command]
pub async fn open_settings(app: AppHandle, state: State<'_, Settings>) -> Result<Option<Value>> {
    let Some(p) = pick(&app, "Open config", &["json", "toml"])? else {
        return Ok(None);
    };
    let session = Session::open(&p)?;
    let view = session.view()?;
    *state.0.lock().map_err(|_| "Settings unavailable.")? = Some(session);
    Ok(Some(view))
}
#[tauri::command]
pub async fn choose_settings_schema(
    app: AppHandle,
    state: State<'_, Settings>,
    revision: u64,
) -> Result<Option<Value>> {
    let Some(p) = pick(&app, "Choose local schema", &["json"])? else {
        return Ok(None);
    };
    with_session(&state, revision, |s| {
        s.attach(&p)?;
        Ok(Some(s.view()?))
    })
}
#[tauri::command]
pub async fn preview_settings(
    state: State<'_, Settings>,
    revision: u64,
    edits: Vec<Edit>,
) -> Result<Preview> {
    with_session(&state, revision, |s| s.prepare(edits))
}
#[tauri::command]
pub async fn apply_settings(
    grants: State<'_, ConfigGrants>,
    state: State<'_, Settings>,
    revision: u64,
    token: u64,
) -> Result<Value> {
    with_session(&state, revision, |s| {
        s.apply(token)?;
        if let Some(grant) = &s.grant
            && let Ok(mut list) = grants.0.lock()
            && let Some(entry) = list.iter_mut().find(|g| &g.0 == grant)
        {
            entry.2 = s.meta.clone();
        }

        s.view()
    })
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::fs;
    fn edit(keys: &[&str], v: Value) -> Edit {
        Edit {
            key: keys.iter().map(|k| k.to_string()).collect(),
            value: v,
        }
    }
    fn fixture(name: &str, text: &str) -> (tempfile::TempDir, PathBuf) {
        let tmp = tempfile::tempdir().unwrap();
        let p = tmp.path().join(name);
        fs::write(&p, text).unwrap();
        (tmp, p)
    }
    #[test]
    fn json_splices_and_additions_preserve_other_bytes() {
        let input = "{\r\n  \"nested\": {\"x\": 2},\r\n  \"opaque\": [ 1,2 ],\r\n  \"untouched\": 1.2300e+02\r\n}\r\n";
        let (_d, p) = fixture("config.json", input);
        let mut s = Session::open(&p).unwrap();
        let change = s
            .prepare(vec![
                edit(&["nested", "x"], 3.into()),
                edit(&["nested", "a/b"], "space".into()),
                edit(&["new"], true.into()),
                edit(&["__proto__"], false.into()),
            ])
            .unwrap();
        assert_eq!(fs::read_to_string(&p).unwrap(), input);
        assert_eq!(change.changes[0].before, "2");
        assert!(s.apply(change.token + 1).is_err());
        s.apply(change.token).unwrap();
        let saved = fs::read_to_string(&p).unwrap();
        assert_eq!(
            saved,
            input
                .replace("\"x\": 2", "\"x\": 3, \"a/b\": \"space\"")
                .replace(
                    "1.2300e+02",
                    "1.2300e+02,\r\n  \"new\": true,\r\n  \"__proto__\": false"
                )
        );
        assert!(s.apply(change.token).is_err());
    }
    #[test]
    fn schema_guidance_does_not_insert_defaults_and_invalid_edits_do_not_write() {
        let (d, p) = fixture("app.json", r#"{"$schema":"schema.json","level":1}"#);
        fs::write(d.path().join("schema.json"),r##"{"$schema":"http://json-schema.org/draft-07/schema#","properties":{"level":{"$ref":"#/definitions/level"},"theme":{"type":"string","default":"dark","enum":["light","dark"]}},"definitions":{"level":{"type":"integer","minimum":1,"maximum":3}}}"##).unwrap();
        let mut s = Session::open(&p).unwrap();
        assert!(s.prepare(vec![edit(&["level"], 4.into())]).is_err());
        assert!(s.prepare(vec![edit(&["theme"], "unknown".into())]).is_err());
        let q = s.prepare(vec![edit(&["level"], 2.into())]).unwrap();
        s.apply(q.token).unwrap();
        assert!(!fs::read_to_string(&p).unwrap().contains("theme"));
        let q = s.prepare(vec![edit(&["theme"], "light".into())]).unwrap();
        s.apply(q.token).unwrap();
        assert!(fs::read_to_string(&p).unwrap().contains("light"));
    }
    #[test]
    fn toml_values_keep_comments_layout_and_arrays() {
        let orig = include_str!("../../../tests/settings/prompt.toml").replace('\n', "\r\n");
        let (d, p) = fixture("prompt.toml", &orig);
        fs::write(
            d.path().join("prompt.schema.json"),
            include_str!("../../../tests/settings/prompt.schema.json"),
        )
        .unwrap();
        let mut s = Session::open(&p).unwrap();
        assert!(
            s.prepare(vec![edit(&["command_timeout"], 2.into())])
                .is_err()
        );
        let q = s
            .prepare(vec![
                edit(&["command_timeout"], 700.into()),
                edit(&["character", "disabled"], true.into()),
                edit(&["character", "style"], "blue".into()),
            ])
            .unwrap();
        assert_eq!(fs::read_to_string(&p).unwrap(), orig);
        s.apply(q.token).unwrap();
        assert_eq!(
            fs::read_to_string(&p).unwrap(),
            orig.replace("450", "700")
                .replace("disabled = false", "disabled = true")
                .replace("'green'", "\"blue\"")
        );
    }
    #[test]
    fn changed_selection_must_be_picked_again() {
        let (_d, p) = fixture("picked config.json", r#"{"level":1}"#);
        let grant = Selected::new(&p).unwrap().snapshot().unwrap();
        assert!(Session::open_matching(&p, Some(&grant)).is_ok());
        fs::write(&p, r#"{"level":123}"#).unwrap();
        assert!(Session::open_matching(&p, Some(&grant)).is_err());
    }
    #[test]
    fn rejects_stale_unsafe_and_malformed_inputs() {
        let (_d, p) = fixture("a.json", "{\"level\":1}");
        let mut s = Session::open(&p).unwrap();
        let q = s.prepare(vec![edit(&["level"], 2.into())]).unwrap();
        fs::write(&p, "{\"level\":3}").unwrap();
        assert!(s.apply(q.token).is_err());
        assert_eq!(fs::read_to_string(&p).unwrap(), "{\"level\":3}");
        for bad in ["[]", "{\"a\":1,\"a\":2}", "{\"a\":}"] {
            assert!(Syntax::parse(bad, "json").is_err())
        }
        assert!(Syntax::parse(&" ".repeat(MAX_BYTES + 1), "toml").is_err());
        for bad in [
            "../other.json",
            "https://example.org/s.json",
            "/tmp/s.json",
            "C:\\other.json",
            "sub/schema.json",
        ] {
            assert!(sibling(bad).is_none())
        }
    }
    #[test]
    fn unsupported_references_and_readonly_parents_never_authorize_edits() {
        let (d, p) = fixture("config.json", r#"{"a":1,"b":1,"parent":{"x":1},"ok":true}"#);
        let schema = d.path().join("schema.json");
        fs::write(&schema,r##"{"properties":{"a":{"$ref":"https://example.invalid/a"},"b":{"$ref":"#/properties/b"},"parent":{"readOnly":true,"properties":{"x":{"type":"integer"}}},"ok":{"type":"boolean"}}}"##).unwrap();
        let mut s = Session::open(&p).unwrap();
        s.attach(&schema).unwrap();
        for key in [vec!["a"], vec!["b"], vec!["parent", "x"]] {
            assert!(s.prepare(vec![edit(&key, 2.into())]).is_err())
        }
        let preview = s.prepare(vec![edit(&["ok"], false.into())]).unwrap();
        s.apply(preview.token).unwrap();
        assert!(s.prepare(vec![edit(&["a"], 2.into())]).is_err());
    }
    #[test]
    fn escaping_ambiguous_keys_and_file_formatting_remain_literal() {
        let (_d, p) = fixture(
            "literal.json",
            r#"{"a/b":{"~x.y":"old"}, "null":null, "items":[]}"#,
        );
        let mut s = Session::open(&p).unwrap();
        for key in ["null", "items"] {
            assert!(s.prepare(vec![edit(&[key], 1.into())]).is_err())
        }
        let q = s
            .prepare(vec![edit(
                &["a/b", "~x.y"],
                "line\nquoted \"value\"".into(),
            )])
            .unwrap();
        s.apply(q.token).unwrap();
        assert_eq!(
            fs::read_to_string(&p).unwrap(),
            r#"{"a/b":{"~x.y":"line\nquoted \"value\""}, "null":null, "items":[]}"#
        );
    }
    #[cfg(unix)]
    #[test]
    fn denies_symlinks_and_hardlinked_writes() {
        use std::os::unix::fs::symlink;
        let (d, p) = fixture("a.json", "{\"n\":1}");
        let link = d.path().join("link.json");
        symlink(&p, &link).unwrap();
        assert!(Session::open(&link).is_err());
        let mut s = Session::open(&p).unwrap();
        let q = s.prepare(vec![edit(&["n"], 2.into())]).unwrap();
        let other = d.path().join("other.json");
        fs::write(&other, "{\"n\":1}").unwrap();
        fs::remove_file(&p).unwrap();
        symlink(&other, &p).unwrap();
        assert!(s.apply(q.token).is_err());
        assert_eq!(fs::read_to_string(&other).unwrap(), "{\"n\":1}");
        fs::remove_file(&p).unwrap();
        fs::hard_link(&other, &p).unwrap();
        let mut s = Session::open(&p).unwrap();
        assert!(s.prepare(vec![edit(&["n"], 3.into())]).is_err());
    }
}
