import { useEffect, useMemo, useState } from "react";
import { invoke, isTauri } from "@tauri-apps/api/core";
import {
  FileCog,
  FolderOpen,
  FileJson,
  Plus,
  RotateCcw,
  ScanLine,
  Check,
  Search,
} from "lucide-react";
import "./settings.css";

type Scalar = string | number | boolean;
type Kind = "string" | "integer" | "number" | "boolean";
type Field = {
  key: string[];
  kind: Kind;
  value: Scalar | null;
  description: string;
  choices: Scalar[];
  default: Scalar | null;
  minimum: number | null;
  maximum: number | null;
  exclusiveMin: boolean;
  exclusiveMax: boolean;
  minLength: number | null;
  maxLength: number | null;
  locked: boolean;
  declared: boolean;
};
export type Config = {
  path: string;
  revision: number;
  name: string;
  format: "json" | "toml";
  schemaName: string | null;
  message: string;
  fields: Field[];
  groups: string[][];
  skipped: number;
};
type Draft = { field: Field; text: string };
type Change = { key: string[]; before: string; after: string };
type Preview = { token: number; changes: Change[] };
const pointer = (key: string[]) =>
  "/" + key.map((k) => k.replace(/~/g, "~0").replace(/\//g, "~1")).join("/");
const secret = (key: string[]) =>
  /password|secret|token|credential|private.?key|api.?key|authorization/i.test(
    key.join(" "),
  );
const origin = (f: Field) =>
  f.value === null ? "Available" : f.declared ? "Schema" : "From file";
function valueOf({ field, text }: Draft): Scalar {
  if (field.kind === "boolean") return text === "true";
  if (field.kind === "string") return text;
  if (
    !text.trim() ||
    !Number.isFinite(Number(text)) ||
    (field.kind === "integer" && !Number.isSafeInteger(Number(text)))
  )
    throw Error(
      "Enter a valid " + field.kind + " for " + pointer(field.key) + ".",
    );
  return Number(text);
}
function guidance(f: Field) {
  const parts = [];
  if (f.minimum !== null)
    parts.push((f.exclusiveMin ? "> " : "≥ ") + f.minimum);
  if (f.maximum !== null)
    parts.push((f.exclusiveMax ? "< " : "≤ ") + f.maximum);
  if (f.default !== null && !secret(f.key))
    parts.push("Default " + JSON.stringify(f.default));
  return parts.join(" · ");
}
export function SettingsWorkspace({
  initial,
  onBlocked,
  back,
}: {
  initial: Config | null;
  onBlocked: (value: boolean) => void;
  back: () => void;
}) {
  const [config, setConfig] = useState<Config | null>(initial);
  const [drafts, setDrafts] = useState(new Map<string, Draft>());
  const [preview, setPreview] = useState<Preview | null>(null);
  const [filter, setFilter] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");
  const [adding, setAdding] = useState(false);
  const [group, setGroup] = useState("[]");
  const [name, setName] = useState("");
  const [kind, setKind] = useState<Kind>("string");
  useEffect(() => {
    onBlocked(busy || drafts.size > 0);
  }, [busy, drafts.size, onBlocked]);
  async function action(work: () => Promise<void>) {
    if (busy) return;
    setBusy(true);
    setError("");
    setNotice("");
    try {
      if (!isTauri())
        throw Error("Open the desktop app to choose a local config.");
      await work();
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
      setPreview(null);
    } finally {
      setBusy(false);
    }
  }
  function reset(next: Config) {
    setConfig(next);
    setDrafts(new Map());
    setPreview(null);
    setFilter("");
    setAdding(false);
    setGroup("[]");
  }
  function open() {
    void action(async () => {
      const next = await invoke<Config | null>("open_settings");
      if (next) reset(next);
    });
  }
  function schema() {
    void action(async () => {
      const next = await invoke<Config | null>("choose_settings_schema", {
        revision: config!.revision,
      });
      if (next) reset(next);
    });
  }
  function edit(field: Field, text: string) {
    setDrafts((current) => {
      const next = new Map(current);
      const id = pointer(field.key);
      if (field.value !== null && String(field.value) === text) next.delete(id);
      else next.set(id, { field, text });
      return next;
    });
    setPreview(null);
    setError("");
    setNotice("");
  }
  function undo(key: string[]) {
    setDrafts((current) => {
      const next = new Map(current);
      next.delete(pointer(key));
      return next;
    });
    setPreview(null);
    setError("");
  }
  function add() {
    const key = [...JSON.parse(group), name];
    const id = pointer(key);
    if (
      !name.trim() ||
      name.length > 256 ||
      key[0] === "$schema" ||
      config!.fields.some((f) => pointer(f.key) === id) ||
      drafts.has(id)
    ) {
      setError("Choose a new key in this section.");
      return;
    }
    const field: Field = {
      key,
      kind,
      value: null,
      description: "",
      choices: [],
      default: null,
      minimum: null,
      maximum: null,
      exclusiveMin: false,
      exclusiveMax: false,
      minLength: null,
      maxLength: null,
      locked: false,
      declared: false,
    };
    edit(field, kind === "string" ? "" : kind === "boolean" ? "false" : "0");
    setAdding(false);
    setName("");
    setFilter("");
  }
  function inspect() {
    void action(async () => {
      setPreview(
        await invoke<Preview>("preview_settings", {
          revision: config!.revision,
          edits: [...drafts.values()].map((d) => ({
            key: d.field.key,
            value: valueOf(d),
          })),
        }),
      );
    });
  }
  function apply() {
    void action(async () => {
      const updated = await invoke<Config>("apply_settings", {
        revision: config!.revision,
        token: preview!.token,
      });
      reset(updated);
      setNotice("Changes applied and verified on disk.");
    });
  }
  const sections = useMemo(() => {
    const rows = new Map(
      (config?.fields ?? []).map((f) => [pointer(f.key), f]),
    );
    for (const [id, d] of drafts) rows.set(id, d.field);
    const groups = new Map<string, Field[]>();
    for (const f of rows.values()) {
      if (
        filter &&
        !(pointer(f.key) + " " + f.description)
          .toLowerCase()
          .includes(filter.toLowerCase())
      )
        continue;
      const path = JSON.stringify(f.key.slice(0, -1));
      if (!groups.has(path)) groups.set(path, []);
      groups.get(path)!.push(f);
    }
    return [...groups];
  }, [config, drafts, filter]);
  function row(f: Field) {
    const id = pointer(f.key);
    const d = drafts.get(id);
    const text = d?.text ?? String(f.value ?? "");
    const missing = f.value === null && !d;
    const hint = guidance(f);
    return (
      <div className="setting-row" key={id}>
        <div>
          <span className="setting-key">{f.key[f.key.length - 1]}</span>{" "}
          <small>{d ? "Changed" : origin(f)}</small>
          {f.description && <p>{f.description}</p>}
          {hint && <p className="setting-hint">{hint}</p>}
        </div>
        <div className="setting-input">
          {missing && f.locked ? (
            <small>Schema guidance</small>
          ) : missing ? (
            <button
              className="secondary"
              disabled={f.locked}
              onClick={() =>
                edit(
                  f,
                  String(
                    f.default ??
                      f.choices[0] ??
                      (f.kind === "string"
                        ? ""
                        : f.kind === "boolean"
                          ? false
                          : 0),
                  ),
                )
              }
            >
              Set value
            </button>
          ) : f.choices.length ? (
            <select
              aria-label={id}
              disabled={f.locked}
              value={text}
              onChange={(e) => edit(f, e.target.value)}
            >
              {f.choices.map((v) => (
                <option key={String(v)} value={String(v)}>
                  {String(v)}
                </option>
              ))}
            </select>
          ) : f.kind === "boolean" ? (
            <label className="setting-boolean">
              <input
                type="checkbox"
                aria-label={id}
                checked={text === "true"}
                disabled={f.locked}
                onChange={(e) => edit(f, String(e.target.checked))}
              />
              {text === "true" ? "On" : "Off"}
            </label>
          ) : f.kind === "string" &&
            !secret(f.key) &&
            (text.includes("\n") || String(f.value ?? "").includes("\n")) ? (
            <textarea
              aria-label={id}
              autoComplete="off"
              spellCheck={false}
              rows={3}
              value={text}
              disabled={f.locked}
              onChange={(e) => edit(f, e.target.value)}
            />
          ) : (
            <input
              aria-label={id}
              autoComplete="off"
              spellCheck={false}
              type={
                secret(f.key)
                  ? "password"
                  : f.kind === "string"
                    ? "text"
                    : "number"
              }
              step={f.kind === "integer" ? "1" : "any"}
              value={text}
              disabled={f.locked}
              onChange={(e) => edit(f, e.target.value)}
            />
          )}
          {d && (
            <button
              className="icon"
              title={"Undo " + id}
              aria-label={"Undo " + id}
              onClick={() => undo(f.key)}
            >
              <RotateCcw size={15} />
            </button>
          )}
        </div>
      </div>
    );
  }
  return (
    <div className="settings-workspace">
      <div className="page-head">
        <div>
          <h1>Settings</h1>
          {initial && (
            <button className="text-button" onClick={back}>
              Back to command
            </button>
          )}
          <p>Edit a tool’s local configuration.</p>
        </div>
        <button
          className="secondary"
          disabled={busy || !!drafts.size}
          onClick={open}
        >
          <FolderOpen size={16} />
          Open config
        </button>
      </div>
      {error && (
        <div className="message error" role="alert">
          {error}
        </div>
      )}
      {notice && (
        <div className="message" role="status">
          <Check size={16} />
          {notice}
        </div>
      )}
      {!config ? (
        <section className="card settings-empty">
          <span className="library-symbol">
            <FileCog size={28} />
          </span>
          <h2>Choose a configuration file</h2>
          <p>
            Open a JSON or TOML file to generate controls from its values. A
            local JSON Schema can supply descriptions, choices and limits.
          </p>
        </section>
      ) : (
        <fieldset disabled={busy} className="settings-body">
          <section className="card settings-source">
            <FileJson size={22} />
            <div>
              <h2>{config.name}</h2>
              <p className="config-location">{config.path}</p>
              <p>
                {config.schemaName
                  ? "Local schema · " + config.schemaName
                  : "Inferred from existing values"}{" "}
                · {config.format.toUpperCase()}
              </p>
            </div>
            <button
              className="secondary"
              disabled={!!drafts.size}
              onClick={schema}
            >
              Choose local schema
            </button>
          </section>
          {config.message && <p className="settings-note">{config.message}</p>}
          <section className="card settings-form">
            <div className="settings-tools">
              <label>
                <Search size={15} />
                <input
                  aria-label="Filter settings"
                  placeholder="Find a setting"
                  value={filter}
                  onChange={(e) => setFilter(e.target.value)}
                />
              </label>
              {!config.schemaName && config.format === "json" && (
                <button
                  className="secondary"
                  onClick={() => setAdding(!adding)}
                >
                  <Plus size={15} />
                  Add field
                </button>
              )}
            </div>
            {adding && (
              <div className="settings-add">
                <label>
                  Section
                  <select
                    value={group}
                    onChange={(e) => setGroup(e.target.value)}
                  >
                    {config.groups.map((g) => (
                      <option key={JSON.stringify(g)} value={JSON.stringify(g)}>
                        {pointer(g)}
                      </option>
                    ))}
                  </select>
                </label>
                <label>
                  New key
                  <input
                    value={name}
                    onChange={(e) => setName(e.target.value)}
                    maxLength={256}
                  />
                </label>
                <label>
                  Type
                  <select
                    value={kind}
                    onChange={(e) => setKind(e.target.value as Kind)}
                  >
                    {["string", "integer", "number", "boolean"].map((t) => (
                      <option key={t}>{t}</option>
                    ))}
                  </select>
                </label>
                <button className="secondary" onClick={add}>
                  Add to form
                </button>
              </div>
            )}
            {sections.map(([id, fields]) => {
              const keys = JSON.parse(id) as string[];
              const existing = fields.filter(
                (f) => f.value !== null || drafts.has(pointer(f.key)),
              );
              const missing = fields.filter(
                (f) => f.value === null && !drafts.has(pointer(f.key)),
              );
              return (
                <section className="settings-group" key={id}>
                  <h3>{keys.length ? keys.join(" / ") : "General"}</h3>
                  {existing.map(row)}
                  {missing.length > 0 && (
                    <details>
                      <summary>Available fields ({missing.length})</summary>
                      {missing.map(row)}
                    </details>
                  )}
                </section>
              );
            })}
            {!sections.length && (
              <p className="settings-note">No matching scalar fields.</p>
            )}
            <p className="settings-note">
              {config.schemaName
                ? "Checks cover supported scalar constraints."
                : "The file shows only the keys it contains."}
              {config.skipped > 0
                ? " Arrays and other unsupported values stay in the file."
                : ""}
            </p>
          </section>
          <section className="card settings-review">
            <div className="settings-actions">
              <div>
                <h2>Review changes</h2>
                <p>
                  {drafts.size ? drafts.size + " pending" : "No pending edits"}
                </p>
              </div>
              {!!drafts.size && (
                <button
                  className="text-button"
                  onClick={() => {
                    setDrafts(new Map());
                    setPreview(null);
                    setError("");
                  }}
                >
                  Discard changes
                </button>
              )}
              <button
                className="secondary"
                disabled={!drafts.size}
                onClick={inspect}
              >
                <ScanLine size={16} />
                Preview changes
              </button>
              {preview && (
                <button className="primary" onClick={apply}>
                  <Check size={16} />
                  Apply changes
                </button>
              )}
            </div>
            {preview &&
              preview.changes.map((c) => {
                const block = (
                  <>
                    <small>Before</small>
                    <pre className="setting-before">{c.before || "∅"}</pre>
                    <small>After</small>
                    <pre className="setting-after">{c.after}</pre>
                  </>
                );
                return (
                  <div key={pointer(c.key)} className="settings-change">
                    <code>{pointer(c.key)}</code>
                    {secret(c.key) ? (
                      <details>
                        <summary>Show exact change</summary>
                        {block}
                      </details>
                    ) : (
                      block
                    )}
                  </div>
                );
              })}
          </section>
        </fieldset>
      )}
    </div>
  );
}
