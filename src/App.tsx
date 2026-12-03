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
  Settings2,
  SlidersHorizontal,
  SquareTerminal,
  Terminal,
  Trash2,
  X,
} from "lucide-react";
import { ProfileReview } from "./ProfileReview";
import { exportSummary, reviewItems, type Answers } from "./recipientReview";
import { SettingsWorkspace, type Config } from "./SettingsWorkspace";
import { Fields, Arguments } from "./Controls";
import { Console, type Output } from "./Console";
import { buildArgs, configField, parseHelp } from "./help";
import type { Values } from "./help";
import { decode, forStorage, type Document } from "./documents";
import {
  entries,
  filename,
  writeDocument,
  type Entry,
  type Contents,
} from "./library";
import { useProfileLibrary, useDocumentOpens } from "./useProfileLibrary";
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
  const { profiles, previous, warnings, refresh } = useProfileLibrary();
  const [loaded, setLoaded] = useState<Document | null>(null);
  const [reviewSource, setReviewSource] = useState<Document | null>(null);
  const [answers, setAnswers] = useState<Answers>(new Map());
  const [accepted, setAccepted] = useState(false);
  const [opened, setOpened] = useState<Entry | null>(null);
  const [remember, setRemember] = useState(false);
  const [shareMenus, setShareMenus] = useState(false);
  const [sharing, setSharing] = useState<{
    plain: Document;
    menus: Document;
  } | null>(null);
  const [view, setView] = useState<"studio" | "profiles" | "settings">(
    "studio",
  );
  const [program, setProgram] = useState("");
  const [commands, setCommands] = useState<string[]>([]);
  const [inspection, setInspection] = useState<Output | null>(null);
  const [result, setResult] = useState<Output | null>(null);
  const [grants, setGrants] = useState(
    new Map<string, { path: string; token: string | null }>(),
  );
  const [handoff, setHandoff] = useState<Config | null>(null);
  const [settingsBlocked, setSettingsBlocked] = useState(false);
  const [values, setValues] = useState<Values>({});
  const [edits, setEdits] = useState<Edit[]>([]);
  const [editing, setEditing] = useState(false);
  const [exact, setExact] = useState<string[] | null>(null);
  const [usingExact, setUsingExact] = useState(false);
  const [tab, setTab] = useState<Mode>("controls");
  const [busy, setBusy] = useState("");
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");
  const [saveName, setSaveName] = useState<string | null>(null);
  const [remove, setRemove] = useState<Entry | null>(null);

  const [sub, setSub] = useState("");
  const raw = inspection
    ? [inspection.stdout, inspection.stderr].filter(Boolean).join("\n")
    : "";
  const schema = useMemo(
    () =>
      inspection
        ? parseHelp(raw)
        : loaded
          ? { fields: loaded.fields, commands: [] }
          : emptySchema,
    [raw, inspection, loaded],
  );
  const fields = effectiveFields(schema.fields, edits);
  const generated = buildArgs(fields, values);
  const args = usingExact ? (exact ?? []) : generated;

  const items = reviewSource
    ? reviewItems(
        reviewSource,
        fields,
        values,
        answers,
        usingExact ? args : undefined,
      )
    : [];
  const reviewed = !reviewSource || (accepted && items.every((i) => i.done));
  function answer(key: string, how: "entered" | "picked" | "skipped") {
    setAccepted(false);
    setAnswers((current) => new Map(current).set(key, how));
  }
  function clearOutput() {
    setResult(null);
    setNotice("");
    setError("");
  }
  function choose(name: string) {
    setReviewSource(null);
    setAnswers(new Map());
    setAccepted(false);
    setGrants(new Map());
    setProgram(name);
    setCommands([]);
    setInspection(null);
    setExact(null);
    setUsingExact(false);
    setValues({});
    setEdits([]);
    setEditing(false);
    setLoaded(null);
    setOpened(null);
    setSharing(null);
    setRemember(false);
    setSaveName(null);
    setSub("");
    setTab("controls");
    clearOutput();
    setView("studio");
  }
  function editProgram(name: string) {
    setAnswers(new Map());
    setAccepted(false);
    if (!loaded) {
      choose(name);
      return;
    }
    setGrants(new Map());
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
      setAccepted(false);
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
        setAnswers(new Map());
        setGrants(new Map());
        setExact(null);
        setUsingExact(false);
        setValues({});
        setEdits([]);
        setEditing(false);
        setLoaded(null);
        setOpened(null);
        setSharing(null);
        setRemember(false);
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
    if (next !== "help" && (next === "exact") !== usingExact)
      setAccepted(false);
    if (next !== "help") setUsingExact(next === "exact");
    if (next !== "help") setResult(null);
    setEditing(false);
    setTab(next);
  }
  function changeField(key: string, next?: Edit) {
    setAccepted(false);
    setAnswers((current) => {
      const next = new Map(current);
      next.delete(key);
      return next;
    });
    revoke(key);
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
  function revoke(key: string) {
    setGrants((current) => {
      const next = new Map(current);
      next.delete(key);
      return next;
    });
  }
  function updateValue(
    key: string,
    value: string,
    how: "entered" | "picked" | "skipped" = "entered",
  ) {
    answer(key, how);
    revoke(key);
    setValues((v) => ({ ...v, [key]: value }));
    setExact(null);
    setResult(null);
  }
  function pick(key?: string) {
    void action("file", async () => {
      const f = fields.find((f) => f.key === key);
      if (key && f && configField(f)) {
        const picked = await chooseConfig(false);
        if (picked) {
          updateValue(key, picked.path, "picked");
          setGrants((current) => new Map(current).set(key, picked));
        }
        return;
      }
      const path = await invoke<string | null>("choose_file");
      if (path) {
        if (key) updateValue(key, path, "picked");
        else editProgram(path);
      }
    });
  }
  function chooseConfig(editableOnly: boolean) {
    return invoke<{ path: string; token: string | null } | null>(
      "pick_command_config",
      { editableOnly },
    );
  }
  function editConfig(key: string) {
    void action("config", async () => {
      if (settingsBlocked)
        throw Error("Finish or discard pending Settings edits first.");
      const f = fields.find((f) => f.key === key);
      if (!f || !configField(f)) return;
      let picked = grants.get(key);
      if (!picked?.token || picked.path !== values[key])
        picked = (await chooseConfig(true)) ?? undefined;
      if (!picked?.token) return;
      try {
        const next = await invoke<Config>("open_command_config", {
          token: picked.token,
        });
        if (values[key] !== picked.path)
          updateValue(key, picked.path, "picked");
        else answer(key, "picked");
        setGrants((current) => new Map(current).set(key, picked!));
        setHandoff(next);
        setView("settings");
      } catch (e) {
        revoke(key);
        throw e;
      }
    });
  }
  function openProfile(doc: Document, entry: Entry | null = null) {
    choose(doc.program);
    setReviewSource(doc.review ? doc : null);
    setLoaded(doc);
    setOpened(entry);
    setCommands(doc.commands);
    setEdits(doc.form.edits);
    setValues(doc.form.values);
    setExact(doc.mode === "exact" ? doc.args : null);
    setUsingExact(doc.mode === "exact");
    setTab(doc.mode === "exact" ? "exact" : "controls");
    setNotice(
      entry
        ? "Opened “" +
            doc.name +
            "” from the library. Inspect help to enable Run."
        : "Opened “" +
            doc.name +
            "” as an external document. Review its form and executable before inspecting. Save to Library to keep a copy.",
    );
  }
  useDocumentOpens(!!busy, openProfile, setError);
  async function openEntry(entry: Entry) {
    await action("open", async () => {
      const current = await invoke<Contents>("read_library_profile", {
        id: entry.id,
      });
      const doc = decode(current.data);
      openProfile(doc, { id: entry.id, revision: current.revision, doc });
    });
  }
  function save() {
    void action("save", async () => {
      const name = saveName?.trim() || "";
      if (reviewSource && items.some((i) => !i.matches))
        throw Error(
          "Restore the original field mappings before saving this reviewed profile.",
        );
      if (
        reviewSource &&
        !reviewed &&
        items.some(
          (item) =>
            !item.optional && fields.find((f) => f.key === item.key)?.optional,
        )
      ) {
        throw Error(
          "Complete the original input review before saving a changed optional field.",
        );
      }
      const source: Document = {
        review: reviewSource && !reviewed ? reviewSource.review : undefined,
        format: "gfc-profile",
        version: 2,
        scope: "local",
        mode: usingExact ? "exact" : "controls",
        name,
        program: program.trim(),
        commands,
        args,
        fields: schema.fields,
        form: { edits, values },
      };
      const doc = forStorage(source, "local", remember);
      const update = opened?.doc.name === name ? opened : null;
      const current = await entries();
      if (current.list.some((x) => x.doc.name === name && x.id !== update?.id))
        throw Error(
          "That profile name is already in use. Choose another name.",
        );
      const id = update?.id ?? filename(name);
      const revision = await writeDocument(id, doc, update?.revision);
      setOpened({ id, revision, doc });
      setLoaded(doc);
      setSaveName(null);
      setRemember(false);
      await refresh();
      setNotice(
        "Saved “" +
          name +
          "”." +
          (usingExact && doc.mode !== "exact"
            ? " Exact rows were omitted from this copy."
            : ""),
      );
    });
  }
  function share(entry: Entry) {
    void action("share", async () => {
      const file = await invoke<Contents>("read_library_profile", {
        id: entry.id,
      });
      const local = decode(file.data);
      setShareMenus(false);
      setSharing({
        plain: forStorage(local, "portable"),
        menus: forStorage(local, "portable", true),
      });
    });
  }
  function exportProfile(doc: Document) {
    void action("export", async () => {
      if (
        await invoke<boolean>("export_profile", {
          data: JSON.stringify(doc, null, 2) + "\n",
        })
      ) {
        setSharing(null);
        setNotice("Portable .gfc document exported.");
      }
    });
  }
  function importProfile() {
    void action("open", async () => {
      const file = await invoke<Contents | null>("import_profile");
      if (file) openProfile(decode(file.data));
    });
  }
  const portableDocument = sharing
    ? shareMenus
      ? sharing.menus
      : sharing.plain
    : null;
  const currentTitle = {
    studio: "Command studio",
    settings: "Settings",
    profiles: "Saved profiles",
  }[view];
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
              void refresh();
              setSaveName(null);
              setError("");
              setNotice("");
            }}
          >
            <Bookmark />
            Saved profiles<span className="count">{profiles.length}</span>
          </button>
          <button
            title="Settings"
            className={"nav " + (view === "settings" ? "active" : "")}
            disabled={!!busy}
            onClick={() => setView("settings")}
          >
            <Settings2 />
            Settings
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
        <main hidden={view !== "settings"}>
          <SettingsWorkspace
            key={handoff?.revision ?? 0}
            initial={handoff}
            onBlocked={setSettingsBlocked}
            back={() => setView("studio")}
          />
        </main>
        <main hidden={view === "settings"}>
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
                disabled={(!inspection && !loaded) || !!busy}
                onClick={() => {
                  setRemember(false);
                  setSaveName(
                    loaded?.name ||
                      [program.split(/[\\/]/).pop(), ...commands].join(" "),
                  );
                }}
              >
                <Bookmark size={15} />
                {loaded && !opened ? "Save to Library" : "Save profile"}
              </button>
            ) : (
              <div className="field-actions">
                <button
                  className="secondary"
                  disabled={!!busy}
                  onClick={() =>
                    void action("folder", () => invoke("open_profiles_folder"))
                  }
                >
                  <FolderOpen size={15} />
                  Open Profiles Folder
                </button>
                <button
                  className="secondary"
                  disabled={!!busy}
                  onClick={importProfile}
                >
                  <Plus size={15} />
                  Open document
                </button>
              </div>
            )}
          </div>
          {view === "profiles" && warnings.length > 0 && (
            <div className="message error" role="alert">
              <details>
                <summary>{warnings.length} profile library warning(s)</summary>
                {warnings.map((w, i) => (
                  <p key={i}>{w}</p>
                ))}
              </details>
            </div>
          )}
          {portableDocument && view === "profiles" && (
            <section className="card portable-review">
              <h2>Review portable document</h2>
              <p>
                Includes the CLI name, field structure and enabled flags. Local
                paths, text defaults and exact argument rows are omitted. Review
                the names before sharing.
              </p>
              {portableDocument.review && (
                <div className="export-omissions">
                  <h3>Omitted from this copy</h3>
                  {exportSummary(portableDocument).map((i) => (
                    <p key={i.key}>
                      <code>{i.name}</code> · {i.type}
                    </p>
                  ))}
                  {portableDocument.review.exactDropped && (
                    <p>Exact argument rows omitted</p>
                  )}
                </div>
              )}
              <label className="remember">
                <input
                  type="checkbox"
                  checked={shareMenus}
                  onChange={(e) => setShareMenus(e.target.checked)}
                />
                Include reviewed menu choices and their saved defaults
              </label>
              <details>
                <summary>View exported JSON</summary>
                <pre className="document-json">
                  {JSON.stringify(portableDocument, null, 2)}
                </pre>
              </details>
              <div className="field-actions">
                <button
                  className="primary"
                  disabled={!!busy}
                  onClick={() => exportProfile(portableDocument)}
                >
                  Export .gfc
                </button>{" "}
                <button className="secondary" onClick={() => setSharing(null)}>
                  Cancel
                </button>
              </div>
            </section>
          )}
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
                  <label className="remember">
                    <input
                      type="checkbox"
                      checked={remember}
                      onChange={(e) => setRemember(e.target.checked)}
                    />
                    Remember reviewed non-secret values and exact arguments on
                    this device
                  </label>
                  <button
                    className="primary"
                    disabled={!saveName.trim() || !!busy}
                  >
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
                {!inspection && !loaded ? (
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
                          disabled={id === "help" && !inspection}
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
                            editConfig={editConfig}
                            settingsBlocked={settingsBlocked}
                          />
                        )}
                      </>
                    ) : tab === "exact" ? (
                      <Arguments
                        args={args}
                        update={(next) => {
                          setAccepted(false);
                          setExact(next);
                          setResult(null);
                        }}
                      />
                    ) : (
                      <div className="raw">
                        <small>
                          Help exit {inspection?.status ?? "signal"}
                          {inspection?.truncated && " · truncated"}
                        </small>
                        <pre>{raw || "No help text returned."}</pre>
                      </div>
                    )}
                  </fieldset>
                )}
              </section>
              {reviewSource && (
                <ProfileReview
                  doc={reviewSource}
                  items={items}
                  accepted={accepted && reviewed}
                  inspected={!!inspection && !busy}
                  exact={usingExact}
                  skip={(key) => updateValue(key, "", "skipped")}
                  accept={() => {
                    if (inspection && items.every((i) => i.done))
                      setAccepted(true);
                  }}
                />
              )}
              <Console
                program={inspection?.program || program}
                args={[...commands, ...args]}
                result={result}
                enabled={!!inspection && !busy && reviewed}
                busy={busy === "run"}
                run={() =>
                  void action("run", async () => {
                    if (!inspection || !reviewed)
                      throw Error(
                        "Complete the profile review before running.",
                      );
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
                profiles.map((entry) => {
                  const p = entry.doc;
                  return (
                    <div className="profile-row" key={entry.id}>
                      <span className="section-icon">
                        <FileJson />
                      </span>
                      <div className="profile-info">
                        <h3>{p.name}</h3>
                        <code>{[p.program, ...p.commands].join(" ")}</code>
                      </div>
                      {remove?.id === entry.id ? (
                        <>
                          <button
                            className="secondary"
                            onClick={() => {
                              void action("delete", async () => {
                                await invoke("delete_library_profile", {
                                  id: remove.id,
                                  expected: remove.revision,
                                });
                                setRemove(null);
                                await refresh();
                              });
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
                            onClick={() => openEntry(entry)}
                          >
                            Open
                            <ArrowRight size={14} />
                          </button>
                          {previous.has(entry.id) && (
                            <button
                              className="text-button"
                              disabled={!!busy}
                              onClick={() => {
                                openProfile(previous.get(entry.id)!, entry);
                                setNotice(
                                  "Previous defaults are in memory. Review them before choosing which values to save.",
                                );
                              }}
                            >
                              Review previous defaults
                            </button>
                          )}
                          <button
                            className="icon"
                            disabled={!!busy}
                            title={"Export " + p.name}
                            onClick={() => share(entry)}
                          >
                            <ArrowDownToLine size={16} />
                          </button>
                          <button
                            className="icon"
                            disabled={!!busy}
                            title={"Delete " + p.name}
                            onClick={() => setRemove(entry)}
                          >
                            <Trash2 size={15} />
                          </button>
                        </>
                      )}
                    </div>
                  );
                })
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
