// Scalar ranges refer to original UTF-8 bytes. Untouched syntax is never serialized.
use super::{MAX_BYTES, Result};
use serde::{
    Deserialize, Deserializer,
    de::{MapAccess, Visitor},
};
use serde_json::{Value, value::RawValue};
use std::{
    collections::{BTreeMap, HashSet},
    fmt,
    ops::Range,
};
use toml_edit::{Document, TableLike};

pub type Key = Vec<String>;
pub struct Leaf {
    pub value: Value,
    pub span: Range<usize>,
    pub kind: &'static str,
}
pub struct Object {
    pub insertion: usize,
    pub nonempty: bool,
    pub indent: String,
}
#[derive(Default)]
pub struct Syntax {
    pub leaves: BTreeMap<Key, Leaf>,
    pub objects: BTreeMap<Key, Option<Object>>,
    pub skipped: usize,
    pub occupied: HashSet<Key>,
}
pub fn scalar_kind(v: &Value) -> Option<&'static str> {
    match v {
        Value::String(_) => Some("string"),
        Value::Bool(_) => Some("boolean"),
        Value::Number(n) if n.is_i64() || n.is_u64() => Some("integer"),
        Value::Number(_) => Some("number"),
        _ => None,
    }
}
pub fn usable(v: &Value) -> bool {
    match v {
        Value::Number(n) if n.is_i64() || n.is_u64() => n
            .as_f64()
            .is_some_and(|v| v.abs() <= 9_007_199_254_740_991.0),
        Value::String(s) => s.len() <= 16384,
        _ => scalar_kind(v).is_some(),
    }
}

struct Members<'a>(Vec<(String, &'a RawValue)>);
impl<'de> Deserialize<'de> for Members<'de> {
    fn deserialize<D: Deserializer<'de>>(d: D) -> std::result::Result<Self, D::Error> {
        struct ReadMembers;
        impl<'de> Visitor<'de> for ReadMembers {
            type Value = Members<'de>;
            fn expecting(&self, f: &mut fmt::Formatter) -> fmt::Result {
                f.write_str("a JSON object")
            }
            fn visit_map<M: MapAccess<'de>>(
                self,
                mut m: M,
            ) -> std::result::Result<Self::Value, M::Error> {
                let mut pairs = Vec::new();
                let mut seen = HashSet::new();
                while let Some((key, value)) = m.next_entry::<String, &RawValue>()? {
                    if !seen.insert(key.clone()) {
                        return Err(serde::de::Error::custom("Duplicate object key"));
                    }
                    pairs.push((key, value));
                }
                Ok(Members(pairs))
            }
        }
        d.deserialize_map(ReadMembers)
    }
}
impl Syntax {
    pub fn parse(text: &str, format: &str) -> Result<Self> {
        if text.len() > MAX_BYTES {
            return Err("Config exceeds the file size limit.".into());
        }
        let mut tree = Self::default();
        if format == "json" {
            // The full parse enforces JSON syntax and its recursion limit, including read-only arrays.
            let v: Value = serde_json::from_str(text).map_err(|e| {
                format!("Invalid JSON at line {}, column {}.", e.line(), e.column())
            })?;
            if !v.is_object() {
                return Err("Choose a JSON object config.".into());
            }
            let raw: &RawValue = serde_json::from_str(text).map_err(|_| "Invalid JSON.")?;
            tree.json(text, raw, &mut vec![])?;
        } else {
            let doc = Document::parse(text).map_err(|_| "Invalid TOML config.")?;
            tree.toml(doc.as_table(), &mut vec![])?;
        }
        Ok(tree)
    }
    fn bound(&self, key: &Key) -> Result<()> {
        if key.len() > 24
            || self.leaves.len() + self.objects.len() + self.skipped > 2048
            || key.last().is_some_and(|k| k.len() > 256)
        {
            return Err("Config exceeds supported depth, key length or field count.".into());
        }
        Ok(())
    }
    fn json(&mut self, text: &str, raw: &RawValue, key: &mut Key) -> Result<()> {
        self.bound(key)?;
        self.occupied.insert(key.clone());
        let token = raw.get();
        let start = token.as_ptr() as usize - text.as_ptr() as usize;
        if token.starts_with('{') {
            let Members(members) =
                serde_json::from_str(token).map_err(|_| "Invalid JSON object or duplicate key.")?;
            let insertion = members.last().map_or(start + 1, |(_, v)| {
                v.get().as_ptr() as usize - text.as_ptr() as usize + v.get().len()
            });
            let line = &text[..start].rsplit('\n').next().unwrap_or("");
            let indent = if token.contains('\n') {
                let indent = token
                    .lines()
                    .skip(1)
                    .find(|l| l.trim_start().starts_with('"'))
                    .map(|l| &l[..l.len() - l.trim_start().len()]);
                format!(
                    "{}{}",
                    if text.contains("\r\n") { "\r\n" } else { "\n" },
                    indent.map(str::to_owned).unwrap_or_else(|| format!(
                        "{}  ",
                        line.chars()
                            .take_while(|c| *c == ' ' || *c == '\t')
                            .collect::<String>()
                    ))
                )
            } else {
                " ".into()
            };
            self.objects.insert(
                key.clone(),
                Some(Object {
                    insertion,
                    nonempty: !members.is_empty(),
                    indent,
                }),
            );
            for (k, v) in members {
                key.push(k);
                self.json(text, v, key)?;
                key.pop();
            }
        } else if token.starts_with('[') || token == "null" {
            self.skipped += 1
        } else {
            let v: Value = serde_json::from_str(token).map_err(|_| "Invalid scalar.")?;
            if usable(&v) {
                self.leaves.insert(
                    key.clone(),
                    Leaf {
                        kind: scalar_kind(&v).unwrap(),
                        value: v,
                        span: start..start + token.len(),
                    },
                );
            } else {
                self.skipped += 1
            }
        }
        Ok(())
    }
    fn toml(&mut self, table: &dyn TableLike, key: &mut Key) -> Result<()> {
        self.bound(key)?;
        self.objects.insert(key.clone(), None);
        for (k, item) in table.iter() {
            key.push(k.into());
            self.occupied.insert(key.clone());
            self.bound(key)?;
            if let Some(t) = item.as_table_like() {
                self.toml(t, key)?
            } else if let Some(v) = item.as_value() {
                let scalar = match v {
                    toml_edit::Value::String(s) => Some(Value::from(s.value().clone())),
                    toml_edit::Value::Integer(n) => Some(Value::from(*n.value())),
                    toml_edit::Value::Float(n) => {
                        serde_json::Number::from_f64(*n.value()).map(Value::Number)
                    }
                    toml_edit::Value::Boolean(b) => Some(Value::from(*b.value())),
                    _ => None,
                };
                if let (Some(val), Some(span)) = (scalar.filter(usable), v.span()) {
                    self.leaves.insert(
                        key.clone(),
                        Leaf {
                            kind: scalar_kind(&val).unwrap(),
                            value: val,
                            span,
                        },
                    );
                } else {
                    self.skipped += 1
                }
            } else {
                self.skipped += 1
            }
            key.pop();
        }
        Ok(())
    }
}
