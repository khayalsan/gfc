use super::{
    Result,
    syntax::{Key, Syntax, scalar_kind, usable},
};
use serde::Serialize;
use serde_json::Value;
use std::collections::{BTreeMap, HashSet};

pub fn parse(text: &str) -> Result<Value> {
    let v: Value = serde_json::from_str(text).map_err(|_| "Invalid JSON schema.")?;
    if !v.is_object() {
        return Err("Choose an object-form JSON Schema.".into());
    }
    if let Some(d) = v.get("$schema")
        && !matches!(
            d.as_str(),
            Some(
                "http://json-schema.org/draft-07/schema#"
                    | "https://json-schema.org/draft-07/schema#"
                    | "https://json-schema.org/draft/2020-12/schema"
                    | "https://json-schema.org/draft/2020-12/schema#"
            )
        )
    {
        return Err("Unsupported schema dialect. Use Draft 7 or 2020-12.".into());
    }
    // Each field resolves its own local pointer chain. No schema keyword performs I/O.
    Ok(v)
}
fn resolved<'a>(root: &'a Value, mut node: &'a Value) -> Option<&'a Value> {
    let mut visited = HashSet::new();
    for _ in 0..24 {
        if !visited.insert(node as *const Value) {
            return None;
        }
        if let Some(r) = node.get("$ref") {
            let p = r.as_str()?.strip_prefix('#')?;
            if !p.starts_with('/') || p.len() > 1024 {
                return None;
            }
            if root
                .get("$schema")
                .and_then(Value::as_str)
                .is_some_and(|s| s.contains("2020-12"))
                && node.as_object()?.keys().any(|k| {
                    !matches!(
                        k.as_str(),
                        "$ref" | "description" | "title" | "default" | "examples" | "deprecated"
                    )
                })
            {
                return None;
            }
            node = root.pointer(p)?;
        } else if let Some(items) = node.get("allOf") {
            let a = items.as_array()?;
            if a.len() != 1
                || node.as_object()?.keys().any(|k| {
                    !matches!(
                        k.as_str(),
                        "allOf" | "description" | "title" | "default" | "examples" | "deprecated"
                    )
                })
            {
                return None;
            }
            node = &a[0];
        } else {
            return Some(node);
        }
    }
    None
}
// A missing declaration can be inferred, while an unsupported or read-only ancestor
// must stay read-only. Keep these cases distinct when following nested properties.
fn lookup<'a>(root: &'a Value, key: &[String]) -> (Option<&'a Value>, bool) {
    let mut node = root;
    let mut locked = false;
    for k in key {
        let Some(parent) = resolved(root, node) else {
            return (None, true);
        };
        locked |= parent == &Value::Bool(false)
            || parent["readOnly"] == true
            || [
                "anyOf",
                "oneOf",
                "if",
                "not",
                "$dynamicRef",
                "dependentSchemas",
            ]
            .iter()
            .any(|p| parent.get(p).is_some());
        if let Some(child) = parent["properties"].get(k) {
            node = child
        } else if parent.get("patternProperties").is_some() {
            return (None, true);
        } else if let Some(extra) = parent.get("additionalProperties").filter(|n| n.is_object()) {
            node = extra
        } else {
            return (None, locked || parent["additionalProperties"] == false);
        }
    }
    (Some(node), locked)
}
#[derive(Clone, Serialize, Default)]
#[serde(rename_all = "camelCase")]
pub struct Field {
    pub key: Key,
    pub kind: String,
    pub value: Option<Value>,
    pub description: String,
    pub choices: Vec<Value>,
    pub default: Option<Value>,
    pub minimum: Option<f64>,
    pub maximum: Option<f64>,
    pub exclusive_min: bool,
    pub exclusive_max: bool,
    pub min_length: Option<u64>,
    pub max_length: Option<u64>,
    pub pattern: Option<String>,
    pub locked: bool,
    pub declared: bool,
}
fn supported(kind: &str, v: &Value) -> bool {
    match kind {
        "string" => v.is_string(),
        "boolean" => v.is_boolean(),
        "integer" => v
            .as_f64()
            .is_some_and(|n| n.fract() == 0.0 && n.abs() <= 9_007_199_254_740_991.0),
        "number" => v.is_number(),
        _ => false,
    }
}
fn rule(
    key: &Key,
    root: Option<&Value>,
    node: Option<&Value>,
    current: Option<&Value>,
    existing_kind: Option<&str>,
) -> Option<Field> {
    let spec = root.and_then(|r| resolved(r, node?));
    let mut f = Field {
        key: key.clone(),
        value: current.cloned(),
        declared: node.is_some(),
        ..Field::default()
    };
    let s = spec.unwrap_or(&Value::Null);
    let t = &s["type"];
    let kind = t
        .as_str()
        .or_else(|| {
            let mut kinds = t
                .as_array()?
                .iter()
                .filter_map(Value::as_str)
                .filter(|k| *k != "null");
            let first = kinds.next()?;
            kinds.next().is_none().then_some(first)
        })
        .or(existing_kind)
        .or_else(|| s["enum"].as_array()?.first().and_then(scalar_kind))?;
    if !matches!(kind, "string" | "boolean" | "integer" | "number") {
        return None;
    }
    f.kind = kind.into();
    f.locked = node.is_some()
        && (spec.is_none()
            || !s.is_object()
            || s.get("readOnly") == Some(&Value::Bool(true))
            || [
                "oneOf",
                "anyOf",
                "not",
                "if",
                "const",
                "multipleOf",
                "$dynamicRef",
            ]
            .iter()
            .any(|k| s.get(k).is_some()))
        || current.is_some_and(|v| !supported(kind, v));
    f.description = node
        .and_then(|n| n["description"].as_str())
        .or_else(|| s["description"].as_str())
        .unwrap_or("")
        .chars()
        .take(1200)
        .collect();
    f.default = node
        .and_then(|n| n.get("default"))
        .or_else(|| s.get("default"))
        .filter(|v| usable(v) && supported(kind, v))
        .cloned();
    if let Some(e) = s.get("enum") {
        if let Some(a) = e.as_array().filter(|a| {
            !a.is_empty() && a.len() <= 128 && a.iter().all(|v| usable(v) && supported(kind, v))
        }) {
            f.choices = a.clone()
        } else {
            f.locked = true
        }
    }
    f.minimum = s["minimum"].as_f64();
    f.maximum = s["maximum"].as_f64();
    if let Some(n) = s["exclusiveMinimum"].as_f64()
        && f.minimum.is_none_or(|m| n >= m)
    {
        f.minimum = Some(n);
        f.exclusive_min = true
    }
    if let Some(n) = s["exclusiveMaximum"].as_f64()
        && f.maximum.is_none_or(|m| n <= m)
    {
        f.maximum = Some(n);
        f.exclusive_max = true
    }
    f.min_length = s["minLength"].as_u64();
    f.max_length = s["maxLength"].as_u64();
    if let Some(p) = s["pattern"].as_str() {
        if p.len() > 1024
            || regex::RegexBuilder::new(p)
                .size_limit(128 * 1024)
                .build()
                .is_err()
        {
            f.locked = true
        } else {
            f.pattern = Some(p.into())
        }
    }
    Some(f)
}
impl Field {
    pub fn validate(&self, v: &Value) -> Result<()> {
        if self.locked || !usable(v) || !supported(&self.kind, v) {
            return Err("Unsupported value or read-only setting.".into());
        }
        if !self.choices.is_empty() && !self.choices.contains(v) {
            return Err("Choose a declared menu value.".into());
        }
        if let Some(n) = v.as_f64()
            && (self
                .minimum
                .is_some_and(|m| n < m || self.exclusive_min && n == m)
                || self
                    .maximum
                    .is_some_and(|m| n > m || self.exclusive_max && n == m))
        {
            return Err("Value is outside the schema range.".into());
        }
        if let Some(s) = v.as_str() {
            let n = s.chars().count() as u64;
            if self.min_length.is_some_and(|m| n < m) || self.max_length.is_some_and(|m| n > m) {
                return Err("Text length is outside the schema range.".into());
            }
            if let Some(p) = &self.pattern
                && !regex::RegexBuilder::new(p)
                    .size_limit(128 * 1024)
                    .build()
                    .map_err(|_| "Unsupported pattern.")?
                    .is_match(s)
            {
                return Err("Text does not match the schema pattern.".into());
            }
        }
        Ok(())
    }
}
pub fn fields(syntax: &Syntax, schema: Option<&Value>) -> Result<BTreeMap<Key, Field>> {
    let mut fields = BTreeMap::new();
    let mut budget = 4 * super::MAX_BYTES;
    let mut insert = |mut f: Field, locked: bool| -> Result<()> {
        f.locked |= locked;
        let size = serde_json::to_vec(&f)
            .map_err(|_| "Invalid field metadata.")?
            .len();
        budget = budget
            .checked_sub(size)
            .ok_or("Expanded schema exceeds the form limit.")?;
        if fields.len() >= 2048 {
            return Err("Too many schema fields.".into());
        }
        fields.insert(f.key.clone(), f);
        Ok(())
    };
    for (key, leaf) in &syntax.leaves {
        if key == &["$schema"] {
            continue;
        }
        let (declaration, locked) = schema.map_or((None, false), |s| lookup(s, key));
        if let Some(f) = rule(key, schema, declaration, Some(&leaf.value), Some(leaf.kind)) {
            insert(f, locked)?;
        }
    }
    if let Some(root) = schema {
        for (parent, obj) in &syntax.objects {
            let (parent_schema, ancestor_locked) = lookup(root, parent);
            let Some(props) = parent_schema
                .and_then(|n| resolved(root, n))
                .and_then(|n| n["properties"].as_object())
            else {
                continue;
            };
            for (k, n) in props {
                let mut key = parent.clone();
                key.push(k.clone());
                if k == "$schema" || syntax.occupied.contains(&key) || k.len() > 256 {
                    continue;
                }
                if let Some(f) = rule(&key, schema, Some(n), None, None) {
                    insert(f, ancestor_locked || obj.is_none() || lookup(root, &key).1)?;
                }
            }
        }
    }
    Ok(fields)
}
