import { useState } from "react";
import { configField, type Field } from "./help";
import { fieldProblem, type Edit } from "./fieldEdits";

type Props = {
  inferred: Field[];
  edits: Edit[];
  change: (key: string, next?: Edit) => void;
};

export function FieldEditor({ inferred, edits, change }: Props) {
  const [draft, setDraft] = useState<Field | null>(null);
  const [choiceText, setChoiceText] = useState("");
  const [error, setError] = useState("");
  const base = new Map(inferred.map((f) => [f.key, f]));
  const overrides = new Map(edits.map((e) => [e.key, e]));
  const keys = new Set([...base.keys(), ...overrides.keys()]);
  function edit(field: Field) {
    setDraft({ ...field, file: !!field.file, config: configField(field) });
    setChoiceText(field.choices.join(", "));
    setError("");
  }
  function apply() {
    if (!draft) return;
    const field: Field = {
      ...draft,
      name: draft.name.trim(),
      choices:
        draft.kind === "flag" ||
        draft.secret ||
        draft.file ||
        !choiceText.trim()
          ? []
          : choiceText.split(",").map((x) => x.trim()),
      attached: draft.kind === "value" && draft.attached,
      file: draft.kind !== "flag" && draft.file,
      config: draft.kind !== "flag" && !!draft.config && !!draft.file,
      secret: draft.kind !== "flag" && !!draft.secret,
    };
    const duplicate = [...keys].some(
      (key) =>
        key !== field.key &&
        !overrides.get(key)?.hidden &&
        (overrides.get(key)?.field ?? base.get(key))?.name === field.name,
    );
    const problem =
      fieldProblem(field) ||
      (duplicate ? "Another visible control uses that name." : "");
    if (problem) {
      setError(problem);
      return;
    }
    change(field.key, { key: field.key, field, hidden: false });
    setDraft(null);
  }
  if (draft)
    return (
      <form
        className="field-editor"
        onSubmit={(event) => {
          event.preventDefault();
          apply();
        }}
      >
        <label>
          Field type
          <select
            value={draft.kind}
            onChange={(e) =>
              setDraft({ ...draft, kind: e.target.value as Field["kind"] })
            }
          >
            <option value="value">Option with value</option>
            <option value="flag">Flag</option>
            <option value="position">Positional argument</option>
          </select>
        </label>
        <label>
          Argument name
          <input
            autoFocus
            required
            maxLength={128}
            placeholder={draft.kind === "position" ? "INPUT" : "--config"}
            value={draft.name}
            onChange={(e) => setDraft({ ...draft, name: e.target.value })}
          />
        </label>
        {draft.kind !== "flag" && (
          <>
            <label>
              Input type
              <select
                value={
                  draft.secret
                    ? "secret"
                    : draft.config
                      ? "config"
                      : draft.file
                        ? "file"
                        : "text"
                }
                onChange={(e) =>
                  setDraft({
                    ...draft,
                    file: ["file", "config"].includes(e.target.value),
                    config: e.target.value === "config",
                    secret: e.target.value === "secret",
                  })
                }
              >
                <option value="text">Text or choices</option>
                <option value="secret">Secret (session only)</option>
                <option value="file">File path</option>
                <option value="config">Config file path</option>
              </select>
            </label>
            {draft.kind === "value" && (
              <label>
                Value syntax
                <select
                  value={draft.attached ? "=" : " "}
                  onChange={(e) =>
                    setDraft({ ...draft, attached: e.target.value === "=" })
                  }
                >
                  <option value=" ">Separate argument</option>
                  <option value="=">Joined with =</option>
                </select>
              </label>
            )}
            {!draft.file && !draft.secret && (
              <label>
                Choices (comma-separated)
                <input
                  value={choiceText}
                  onChange={(e) => setChoiceText(e.target.value)}
                />
              </label>
            )}
          </>
        )}
        <label>
          <input
            type="checkbox"
            checked={!!draft.optional}
            onChange={(e) => setDraft({ ...draft, optional: e.target.checked })}
          />
          Optional input · recipients may skip this field
        </label>
        <label>
          Description
          <input
            value={draft.description}
            maxLength={4096}
            onChange={(e) =>
              setDraft({ ...draft, description: e.target.value })
            }
          />
        </label>
        {error && <p role="alert">{error}</p>}
        <div>
          <button className="primary">Apply field</button>{" "}
          <button
            className="secondary"
            type="button"
            onClick={() => setDraft(null)}
          >
            Cancel
          </button>
        </div>
      </form>
    );
  return (
    <div className="field-manager">
      <button
        className="secondary"
        disabled={edits.length >= 512}
        onClick={() =>
          edit({
            key: "manual:" + crypto.randomUUID(),
            name: "",
            kind: "value",
            hint: "",
            description: "",
            file: false,
            attached: false,
            choices: [],
          })
        }
      >
        Add field
      </button>
      <div className="fields">
        {[...keys].map((key) => {
          const entry = overrides.get(key),
            field = entry?.field ?? base.get(key),
            name = field?.name ?? key;
          const origin = entry?.field
            ? base.has(key)
              ? "Edited"
              : "Added"
            : "Inferred";
          return (
            <div className="field" key={key}>
              <div className="field-info">
                <code>{name}</code>
                <small>
                  {origin}
                  {entry?.hidden ? " · Hidden" : ""}
                </small>
              </div>
              <div className="field-actions">
                {field && !entry?.hidden && (
                  <button
                    className="text-button"
                    aria-label={"Edit " + name}
                    onClick={() => edit(field)}
                  >
                    Edit
                  </button>
                )}
                {entry?.hidden ? (
                  <button
                    className="text-button"
                    aria-label={"Show " + name}
                    onClick={() =>
                      change(
                        key,
                        entry.field ? { ...entry, hidden: false } : undefined,
                      )
                    }
                  >
                    Show
                  </button>
                ) : (
                  <button
                    className="text-button"
                    aria-label={"Hide " + name}
                    onClick={() => change(key, { ...entry, key, hidden: true })}
                  >
                    Hide
                  </button>
                )}
                {entry?.field && (
                  <button
                    className="text-button"
                    aria-label={(base.has(key) ? "Reset " : "Remove ") + name}
                    onClick={() => change(key)}
                  >
                    {base.has(key) ? "Reset" : "Remove"}
                  </button>
                )}
              </div>
            </div>
          );
        })}
      </div>
    </div>
  );
}
