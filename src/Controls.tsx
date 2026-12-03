import { secretField } from "./documents";
import { FolderOpen, Plus, Search, X } from "lucide-react";
import { useState } from "react";
import { configField, type Field, type Values } from "./help";

type FieldsProps = {
  fields: Field[];
  editedKeys: Set<string>;
  values: Values;
  change: (key: string, value: string) => void;
  pick: (key: string) => void;
  editConfig: (key: string) => void;
  settingsBlocked: boolean;
};

export function Fields({
  fields,
  editedKeys,
  values,
  change,
  pick,
  editConfig,
  settingsBlocked,
}: FieldsProps) {
  const [query, setQuery] = useState("");
  const matching = fields.filter((f) =>
    (f.name + " " + f.description).toLowerCase().includes(query.toLowerCase()),
  );
  return (
    <>
      {fields.length > 6 && (
        <label className="filter">
          <Search size={15} />
          <input
            aria-label="Filter controls"
            placeholder={"Filter " + fields.length + " controls…"}
            value={query}
            onChange={(e) => setQuery(e.target.value)}
          />
        </label>
      )}
      <div className="fields">
        {matching.map((field) => (
          <div className="field" key={field.key}>
            <div className="field-info">
              <label htmlFor={"f-" + field.key}>{field.name}</label>
              {editedKeys.has(field.key) && <small>Custom field</small>}
              {field.description && <small>{field.description}</small>}
            </div>
            {field.kind === "flag" ? (
              <input
                id={"f-" + field.key}
                type="checkbox"
                className="switch"
                checked={!!values[field.key]}
                onChange={(e) => change(field.key, e.target.checked ? "1" : "")}
              />
            ) : field.choices.length && !secretField(field) ? (
              <select
                id={"f-" + field.key}
                value={values[field.key] || ""}
                onChange={(e) => change(field.key, e.target.value)}
              >
                <option value="">Choose…</option>
                {field.choices.map((value) => (
                  <option key={value}>{value}</option>
                ))}
              </select>
            ) : (
              <div className="field-value">
                <input
                  id={"f-" + field.key}
                  value={values[field.key] || ""}
                  type={secretField(field) ? "password" : "text"}
                  autoComplete="off"
                  placeholder={field.hint || "Value"}
                  onChange={(e) => change(field.key, e.target.value)}
                />
                {field.file && (
                  <button
                    className="icon"
                    title={"Choose file for " + field.name}
                    onClick={() => pick(field.key)}
                  >
                    <FolderOpen size={16} />
                  </button>
                )}
                {configField(field) &&
                  !secretField(field) &&
                  (!values[field.key] ||
                    /\.(json|toml)$/i.test(values[field.key])) && (
                    <button
                      className="secondary"
                      disabled={settingsBlocked}
                      title={
                        settingsBlocked
                          ? "Finish or discard pending Settings edits first"
                          : "Edit config for " + field.name
                      }
                      onClick={() => editConfig(field.key)}
                    >
                      Edit config
                    </button>
                  )}
              </div>
            )}
          </div>
        ))}
        {!matching.length && (
          <p className="hint">
            {query
              ? "No matching controls."
              : "Use Exact arguments to enter options or operands for this command."}
          </p>
        )}
      </div>
    </>
  );
}

export function Arguments({
  args,
  update,
}: {
  args: string[];
  update: (next: string[]) => void;
}) {
  return (
    <div className="arguments">
      <p className="hint">
        Each row is one argument. Spaces and punctuation are passed literally.
      </p>
      {args.map((value, index) => (
        <div className="argument" key={index}>
          <span>{index + 1}</span>
          <input
            aria-label={"Argument " + (index + 1)}
            value={value}
            onChange={(e) =>
              update(args.map((arg, i) => (i === index ? e.target.value : arg)))
            }
          />
          <button
            className="icon"
            aria-label={"Remove argument " + (index + 1)}
            onClick={() => update(args.filter((_, i) => i !== index))}
          >
            <X size={15} />
          </button>
        </div>
      ))}
      <button
        className="secondary"
        onClick={() => update([...args, ""])}
        disabled={args.length >= 256}
      >
        <Plus size={15} />
        Add argument
      </button>
    </div>
  );
}
