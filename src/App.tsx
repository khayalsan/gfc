import { useMemo, useState } from "react";
import { invoke, isTauri } from "@tauri-apps/api/core";
import {
  Activity,
  ArrowDownToLine,
  ArrowRight,
  AudioLines,
  Bookmark,
  Box,
  Check,
  ChevronRight,
  CircleHelp,
  Code2,
  FileJson,
  Folder,
  FolderOpen,
  GitBranch,
  HardDrive,
  Layers2,
  ListFilter,
  ListOrdered,
  Monitor,
  Plus,
  Save,
  ScanLine,
  SlidersHorizontal,
  SquareTerminal,
  Terminal,
  Trash2,
  X,
} from "lucide-react";
import { Fields, Arguments } from "./Controls";
import { Console, type Output } from "./Console";
import { buildArgs, parseHelp } from "./help";
import type { Values } from "./help";
import { loadProfiles, readProfile, storageKey } from "./profiles";
import type { Profile } from "./profiles";
import { effectiveFields, type Edit } from "./fieldEdits";
import { FieldEditor } from "./FieldEditor";
import "./App.css";

const starters = [
  { name: "wc", title: "Word count", icon: AudioLines },
  { name: "sort", title: "Sort lines", icon: ListOrdered },
  { name: "git", title: "Git", icon: GitBranch },
];
const emptySchema = { fields: [], commands: [] };
type Mode = "controls" | "exact" | "help";

function Diagram() {
  return (
    <div className="diagram" aria-hidden="true">
      <span className="node">
        <SquareTerminal size={21} />
      </span>
      <i />
      <span className="wire" />
      <div className="diagram-controls">
        <span>
          <i />
          <b />
        </span>
        <span>
          <i />
          <em />
        </span>
        <span>
          <i />
          <b />
        </span>
      </div>
    </div>
  );
}

export default function App() {
  const [library] = useState(() => {
    try {
      return { entries: loadProfiles(), error: "" };
    } catch (e) {
      return { entries: [], error: String(e) };
    }
  });
  const [profiles, setProfiles] = useState(library.entries);
  const [view, setView] = useState<"studio" | "profiles">("studio");
  const [program, setProgram] = useState("");
  const [commands, setCommands] = useState<string[]>([]);
  const [inspection, setInspection] = useState<Output | null>(null);
  const [result, setResult] = useState<Output | null>(null);
  const [values, setValues] = useState<Values>({});
  const [edits, setEdits] = useState<Edit[]>([]);
  const [editing, setEditing] = useState(false);
  const [exact, setExact] = useState<string[] | null>(null);
  const [usingExact, setUsingExact] = useState(false);
  const [tab, setTab] = useState<Mode>("controls");
  const [busy, setBusy] = useState("");
  const [error, setError] = useState(library.error);
  const [notice, setNotice] = useState("");
  const [saveName, setSaveName] = useState<string | null>(null);
  const [remove, setRemove] = useState<string | null>(null);
  const [selected, setSelected] = useState("");
  const [sub, setSub] = useState("");
  const raw = inspection
    ? [inspection.stdout, inspection.stderr].filter(Boolean).join("\n")
    : "";
  const schema = useMemo(
    () => (inspection ? parseHelp(raw) : emptySchema),
    [raw, inspection],
  );
  const fields = effectiveFields(schema.fields, edits);
  const generated = buildArgs(fields, values);
  const args = usingExact ? (exact ?? []) : generated;

  function clearOutput() {
    setResult(null);
    setNotice("");
    setError("");
  }
  function choose(name: string) {
    setProgram(name);
    setCommands([]);
    setInspection(null);
    setExact(null);
    setUsingExact(false);
    setValues({});
    setEdits([]);
    setEditing(false);
    setSelected("");
    setSaveName(null);
    setSub("");
    setTab("controls");
    clearOutput();
    setView("studio");
  }
  function editProgram(name: string) {
    if (!selected) {
      choose(name);
      return;
    }
    setProgram(name);
    setInspection(null);
    clearOutput();
  }
  async function action(label: string, work: () => Promise<void>) {
    if (busy) return;
    setError("");
    setNotice("");
    setBusy(label);
    try {
      if (!isTauri())
        throw Error(
          "Open the GFC desktop app to access local executables and files.",
        );
      await work();
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
    } finally {
      setBusy("");
    }
  }
  function inspect(path: string[], reset = false) {
    void action("inspect", async () => {
      setResult(null);
      setInspection(null);
      const data = await invoke<Output>("inspect_help", {
        program: program.trim(),
        commands: path,
      });
      if (data.timedOut)
        throw Error("Help inspection timed out after 5 seconds.");
      setInspection(data);
      setCommands(path);
      setSub("");
      if (reset) {
        setExact(null);
        setUsingExact(false);
        setValues({});
        setEdits([]);
        setEditing(false);
        setSelected("");
      }
      setTab(!reset && usingExact ? "exact" : "controls");
      if (data.status !== 0)
        setNotice(
          "Help exited with " +
            (data.status ?? "a signal") +
            ". Review Help text before running.",
        );
      else if (data.truncated)
        setNotice(
          "Help was truncated. Use Exact arguments for unlisted options.",
        );
    });
  }
  function switchTab(next: Mode) {
    if (next === "exact" && exact === null) setExact(generated);
    if (next !== "help") setUsingExact(next === "exact");
    if (next !== "help") setResult(null);
    setEditing(false);
    setTab(next);
  }
  function changeField(key: string, next?: Edit) {
    setEdits((current) => {
      const updated = current.filter((edit) => edit.key !== key);
      const existing = current.findIndex((edit) => edit.key === key);
      if (next)
        updated.splice(existing < 0 ? updated.length : existing, 0, next);
      return updated;
    });
    const previous =
      edits.find((e) => e.key === key)?.field ??
      schema.fields.find((f) => f.key === key);
    const field = next?.field ?? schema.fields.find((f) => f.key === key);
    if (
      !field ||
      previous?.kind !== field.kind ||
      (field.choices.length && !field.choices.includes(values[key]))
    ) {
      setValues((current) => {
        const updated = { ...current };
        delete updated[key];
        return updated;
      });
    }
    setExact(null);
    setResult(null);
  }
  function updateValue(key: string, value: string) {
    setValues((v) => ({ ...v, [key]: value }));
    setExact(null);
    setResult(null);
  }
  function pick(key?: string) {
    void action("file", async () => {
      const path = await invoke<string | null>("choose_file");
      if (path) {
        if (key) updateValue(key, path);
        else editProgram(path);
      }
    });
  }
  function persist(next: Profile[]) {
    if (library.error)
      throw Error(
        "Saving is unavailable because the local profile library could not be read.",
      );
    localStorage.setItem(storageKey, JSON.stringify(next));
    setProfiles(next);
  }
  function openProfile(p: Profile) {
    choose(p.program);
    setSelected(p.name);
    setCommands(p.commands);
    setEdits(p.form?.edits ?? []);
    setValues(p.form?.values ?? {});
    setExact(p.args);
    setUsingExact(true);
    setTab("exact");
    setNotice("Profile loaded. Inspect its executable to enable Run.");
  }
  function save() {
    try {
      const p = readProfile({
        version: 1,
        name: saveName,
        program: program.trim(),
        commands,
        args,
        ...(edits.length || Object.keys(values).length
          ? { form: { edits, values } }
          : {}),
      });
      const match = profiles.some((x) => x.name === p.name);
      if (match && selected !== p.name)
        throw Error("That profile name is already in use.");
      persist(
        match
          ? profiles.map((x) => (x.name === p.name ? p : x))
          : [...profiles, p],
      );
      setSelected(p.name);
      setSaveName(null);
      setError("");
      setNotice("Saved “" + p.name + "”.");
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
    }
  }
  function exportProfile(p: Profile) {
    void action("export", async () => {
      if (
        await invoke<boolean>("export_profile", {
          data: JSON.stringify(p, null, 2),
        })
      )
        setNotice("Profile exported.");
    });
  }
  function importProfile() {
    void action("import", async () => {
      const data = await invoke<string | null>("import_profile");
      if (data === null) return;
      const p = readProfile(JSON.parse(data));
      if (profiles.some((x) => x.name === p.name))
        throw Error(
          "This profile name already exists. Rename the profile in its JSON file before importing.",
        );
      persist([...profiles, p]);
      setNotice("Imported “" + p.name + "”.");
    });
  }
  const currentTitle = view === "studio" ? "Command studio" : "Saved profiles";
  return (
    <div className="shell">
      <aside className="sidebar">
        <div className="brand">
          <span className="brandmark">
            <Terminal size={24} />
          </span>
          <strong>
            GFC<span>.</span>
          </strong>
        </div>
        <section>
          <h2>Workspace</h2>
          <button
            title="Command studio"
            className={"nav " + (view === "studio" ? "active" : "")}
            disabled={!!busy}
            onClick={() => {
              setView("studio");
              setRemove(null);
            }}
          >
            <SlidersHorizontal />
            Command studio
          </button>
          <button
            title="Saved profiles"
            className={"nav " + (view === "profiles" ? "active" : "")}
            disabled={!!busy}
            onClick={() => {
              setView("profiles");
              setSaveName(null);
              setError("");
              setNotice("");
            }}
          >
            <Bookmark />
            Saved profiles<span className="count">{profiles.length}</span>
          </button>
        </section>
        <section className="shortcuts">
          <h2>Quick select</h2>
          {starters.map(({ name, title, icon: Icon }) => (
            <button
              disabled={!!busy}
              title={title + " (" + name + ")"}
              className="nav shortcut"
              key={name}
              onClick={() => choose(name)}
            >
              <Icon />
              {title}
              <span>{name}</span>
            </button>
          ))}
        </section>
        <div className="side-foot">
          <Monitor size={17} />
          <span>Local workspace</span>
          <i />
        </div>
      </aside>
      <div className="workspace">
        <header className="topbar">
          <div>
            <Layers2 size={16} />
            <span>Workspace</span>
            <ChevronRight size={13} />
            <b>{currentTitle}</b>
          </div>
          <span className="version">v{__APP_VERSION__}</span>
        </header>
        <main>
          <div className="page-head">
            <div>
              <h1>{currentTitle}</h1>
              <p>
                {view === "studio"
                  ? "Turn a local executable into an editable command."
                  : "Reopen, export and manage your local commands."}
              </p>
            </div>
            {view === "studio" ? (
              <button
                className="secondary"
                disabled={!inspection || !!busy}
                onClick={() =>
                  setSaveName(
                    selected ||
                      [program.split(/[\\/]/).pop(), ...commands].join(" "),
                  )
                }
              >
                <Bookmark size={15} />
                Save profile
              </button>
            ) : (
              <button
                className="secondary"
                disabled={!!busy}
                onClick={importProfile}
              >
                <Plus size={15} />
                Import profile
              </button>
            )}
          </div>
          {error && (
            <div role="alert" className="message error">
              {error}
              <button
                className="icon"
                aria-label="Dismiss error"
                onClick={() => setError("")}
              >
                <X size={14} />
              </button>
            </div>
          )}
          {notice && (
            <div role="status" className="message">
              <Check size={14} />
              {notice}
              <button
                className="icon"
                aria-label="Dismiss message"
                onClick={() => setNotice("")}
              >
                <X size={14} />
              </button>
            </div>
          )}
          {view === "studio" ? (
            <>
              {saveName !== null && (
                <form
                  className="save-form"
                  onSubmit={(e) => {
                    e.preventDefault();
                    save();
                  }}
                >
                  <label>
                    Profile name
                    <input
                      autoFocus
                      maxLength={80}
                      value={saveName}
                      onChange={(e) => setSaveName(e.target.value)}
                    />
                  </label>
                  <button className="primary" disabled={!saveName.trim()}>
                    <Save size={15} />
                    Save
                  </button>
                  <button
                    type="button"
                    className="icon"
                    aria-label="Cancel save"
                    onClick={() => setSaveName(null)}
                  >
                    <X size={16} />
                  </button>
                </form>
              )}
              <section className="card executable">
                <div className="section-heading">
                  <span className="section-icon">
                    <SquareTerminal />
                  </span>
                  <div>
                    <h2>Executable</h2>
                    <p>
                      Choose a program on your machine and inspect its help.
                    </p>
                  </div>
                </div>
                <form
                  onSubmit={(e) => {
                    e.preventDefault();
                    inspect(commands);
                  }}
                >
                  <label className="path-box">
                    <Terminal size={15} />
                    <input
                      aria-label="Executable name or absolute path"
                      placeholder="Executable name or absolute path"
                      value={program}
                      disabled={!!busy}
                      onChange={(e) => editProgram(e.target.value)}
                    />
                    <button
                      type="button"
                      title="Browse for executable"
                      className="icon"
                      disabled={!!busy}
                      onClick={() => pick()}
                    >
                      <FolderOpen size={17} />
                    </button>
                  </label>
                  <button
                    className="primary"
                    disabled={!!busy || !program.trim()}
                  >
                    <ScanLine size={16} />
                    {busy === "inspect" ? "Inspecting…" : "Inspect help"}
                  </button>
                </form>
                {inspection && (
                  <div className="resolved">
                    <HardDrive size={12} />
                    {inspection.program}
                  </div>
                )}
              </section>
              <section className="card configure">
                <div className="section-heading">
                  <span className="section-icon">
                    <SlidersHorizontal />
                  </span>
                  <div>
                    <h2>Configuration</h2>
                    <p>Options, arguments and subcommands.</p>
                  </div>
                  {inspection && (
                    <span className="control-count">
                      {fields.length} controls
                    </span>
                  )}
                </div>
                {!inspection ? (
                  <div className="empty-config">
                    <Diagram />
                    <h3>
                      {exact !== null
                        ? "Profile ready to inspect"
                        : "Your controls will appear here"}
                    </h3>
                    <p>
                      {exact !== null
                        ? "Review the saved arguments below, then inspect the executable."
                        : "Inspect an executable to generate its controls."}
                    </p>
                  </div>
                ) : (
                  <fieldset className="config-body" disabled={!!busy}>
                    {(commands.length > 0 || schema.commands.length > 0) && (
                      <div className="subcommands">
                        <GitBranch size={15} />
                        {commands.length > 0 && (
                          <button
                            onClick={() => inspect([], true)}
                            className="text-button"
                            title="Inspect root help"
                          >
                            {commands.join(" / ")} ↩
                          </button>
                        )}
                        {schema.commands.length > 0 && (
                          <>
                            <select
                              aria-label="Subcommand"
                              value={sub}
                              onChange={(e) => setSub(e.target.value)}
                            >
                              <option value="">Select subcommand…</option>
                              {schema.commands.map((name) => (
                                <option key={name}>{name}</option>
                              ))}
                            </select>
                            <button
                              className="secondary"
                              disabled={!sub}
                              onClick={() => inspect([...commands, sub], true)}
                            >
                              Inspect
                              <ArrowRight size={14} />
                            </button>
                          </>
                        )}
                      </div>
                    )}
                    <div className="tabs">
                      {(
                        [
                          ["controls", ListFilter, "Controls"],
                          ["exact", Code2, "Exact arguments"],
                          ["help", CircleHelp, "Help text"],
                        ] as const
                      ).map(([id, Icon, label]) => (
                        <button
                          key={id}
                          aria-pressed={id === tab}
                          onClick={() => switchTab(id)}
                        >
                          <Icon size={14} />
                          {label}
                        </button>
                      ))}
                    </div>
                    {tab === "controls" ? (
                      <>
                        <div className="field-toolbar">
                          <button
                            className="secondary"
                            aria-pressed={editing}
                            onClick={() => setEditing(!editing)}
                          >
                            {editing ? "Done editing" : "Edit fields"}
                          </button>
                        </div>
                        {editing ? (
                          <FieldEditor
                            inferred={schema.fields}
                            edits={edits}
                            change={changeField}
                          />
                        ) : (
                          <Fields
                            editedKeys={new Set(edits.map((e) => e.key))}
                            fields={fields}
                            values={values}
                            change={updateValue}
                            pick={pick}
                          />
                        )}
                      </>
                    ) : tab === "exact" ? (
                      <Arguments
                        args={args}
                        update={(next) => {
                          setExact(next);
                          setResult(null);
                        }}
                      />
                    ) : (
                      <div className="raw">
                        <small>
                          Help exit {inspection.status ?? "signal"}
                          {inspection.truncated && " · truncated"}
                        </small>
                        <pre>{raw || "No help text returned."}</pre>
                      </div>
                    )}
                  </fieldset>
                )}
              </section>
              <Console
                program={inspection?.program || program}
                args={[...commands, ...args]}
                result={result}
                enabled={!!inspection && !busy}
                busy={busy === "run"}
                run={() =>
                  void action("run", async () => {
                    setResult(null);
                    setResult(
                      await invoke<Output>("run_command", {
                        program: inspection!.program,
                        argv: [...commands, ...args],
                      }),
                    );
                  })
                }
              />
            </>
          ) : (
            <section className="card profile-card">
              {profiles.length ? (
                profiles.map((p) => (
                  <div className="profile-row" key={p.name}>
                    <span className="section-icon">
                      <FileJson />
                    </span>
                    <div className="profile-info">
                      <h3>{p.name}</h3>
                      <code>{[p.program, ...p.commands].join(" ")}</code>
                    </div>
                    {remove === p.name ? (
                      <>
                        <button
                          className="secondary"
                          onClick={() => {
                            try {
                              persist(
                                profiles.filter((x) => x.name !== p.name),
                              );
                              setRemove(null);
                            } catch (e) {
                              setError(String(e));
                            }
                          }}
                        >
                          Delete profile
                        </button>
                        <button
                          className="icon"
                          aria-label="Cancel deletion"
                          onClick={() => setRemove(null)}
                        >
                          <X size={15} />
                        </button>
                      </>
                    ) : (
                      <>
                        <button
                          className="secondary"
                          disabled={!!busy}
                          onClick={() => openProfile(p)}
                        >
                          Open
                          <ArrowRight size={14} />
                        </button>
                        <button
                          className="icon"
                          disabled={!!busy}
                          title={"Export " + p.name}
                          onClick={() => exportProfile(p)}
                        >
                          <ArrowDownToLine size={16} />
                        </button>
                        <button
                          className="icon"
                          disabled={!!busy}
                          title={"Delete " + p.name}
                          onClick={() => setRemove(p.name)}
                        >
                          <Trash2 size={15} />
                        </button>
                      </>
                    )}
                  </div>
                ))
              ) : (
                <div className="library-empty">
                  <span className="library-symbol">
                    <Folder size={28} />
                  </span>
                  <h3>No saved profiles yet</h3>
                  <p>Save a command in the studio or import a GFC profile.</p>
                  <button
                    className="secondary"
                    onClick={() => setView("studio")}
                  >
                    Open studio
                    <ArrowRight size={14} />
                  </button>
                </div>
              )}
            </section>
          )}
        </main>
        <footer>
          <span>
            <Activity size={13} /> {busy ? "Working" : "Ready"}
          </span>
          <span>
            <Box size={13} />
            Local execution
          </span>
        </footer>
      </div>
    </div>
  );
}
