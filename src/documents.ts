import { buildArgs, configField, type Field } from "./help.ts";
import { effectiveFields, readForm, type Form } from "./fieldEdits.ts";
import { readProfile, type Profile } from "./profiles.ts";

export type Document = Omit<Profile, "version" | "form"> & {
  format: "gfc-profile";
  version: 2;
  scope: "local" | "portable";
  mode: "controls" | "exact";
  fields: Field[];
  form: Form;
};
export const limit = 256 * 1024;
export function fromLegacy(p: Profile): Document {
  return {
    ...p,
    format: "gfc-profile",
    version: 2,
    scope: "local",
    mode: "exact",
    fields: [],
    form: p.form ?? { edits: [], values: {} },
  };
}
export function decode(data: string): Document {
  if (new TextEncoder().encode(data).length > limit)
    throw Error("Profile exceeds 256 KiB.");
  const raw = JSON.parse(data);
  if (raw?.version === 1 && raw.format === undefined)
    return fromLegacy(readProfile(raw));
  if (raw?.format !== "gfc-profile" || raw.version !== 2)
    throw Error("Unsupported GFC document version.");
  if (
    !["local", "portable"].includes(raw.scope) ||
    !["controls", "exact"].includes(raw.mode) ||
    !raw.form ||
    !Array.isArray(raw.fields) ||
    raw.fields.length > 512
  )
    throw Error("Invalid profile form.");
  const p = readProfile({ ...raw, version: 1 });
  const fields = readForm({
    values: {},
    edits: raw.fields.map((field: Field) => ({
      key: field?.key,
      field,
      hidden: false,
    })),
  }).edits.map((e) => e.field!);
  return { ...fromLegacy(p), scope: raw.scope, mode: raw.mode, fields };
}
const sensitive =
  /pass(?:word|phrase|wd)?\b|token|secret|credential|api[-_]?key|private[-_]?key|authorization|bearer|cookie/i;
export function secretField(f: Field) {
  return !!f.secret || sensitive.test([f.name, f.key, f.hint].join(" "));
}
export function forStorage(
  source: Document,
  scope: Document["scope"],
  remember = false,
): Document {
  const portable = scope === "portable";
  const all = effectiveFields(source.fields, source.form.edits);
  const values: Record<string, string> = {};
  const definitions = new Map(
    [
      ...source.fields,
      ...source.form.edits.flatMap((e) => (e.field ? [e.field] : [])),
    ].map((f) => [f.key, f]),
  );
  for (const [key, v] of Object.entries(source.form.values)) {
    const f = definitions.get(key);
    if (!v || (f ? secretField(f) : sensitive.test(key))) continue;
    // A v1 profile can have values whose inferred fields were never serialized.
    if (!f) {
      if (!portable && remember) values[key] = v;
      continue;
    }
    if (f.kind === "flag") values[key] = "1";
    else if (remember && (!portable || shareableChoices(f).includes(v)))
      values[key] = v;
  }
  // Exact rows have no reliable type information. Only an explicit local opt-in can retain them.
  const riskyArgs =
    source.args.some((a) => sensitive.test(a)) ||
    [...definitions.values()].some(secretField);
  const exact = source.mode === "exact" && !portable && remember && !riskyArgs;
  function shareableChoices(f: Field) {
    if (
      f.file ||
      secretField(f) ||
      !remember ||
      !f.choices.every((c) => /^[a-z][a-z0-9_-]{0,31}$/i.test(c))
    )
      return [];
    return f.choices;
  }
  function definition(f: Field): Field {
    const secret = secretField(f);
    return {
      ...f,
      file: !!f.file,
      config: configField(f),
      secret,
      description: portable || secret ? "" : f.description,
      hint: portable || secret ? "" : f.hint,
      choices: secret ? [] : portable ? shareableChoices(f) : f.choices,
    };
  }
  const edits = source.form.edits.map((e) =>
    e.field ? { ...e, field: definition(e.field) } : e,
  );
  const doc: Document = {
    ...source,
    scope,
    program: portable
      ? source.program.split(/[\\/]/).pop() || ""
      : source.program,
    mode: exact ? "exact" : "controls",
    args: exact ? source.args : buildArgs(all, values),
    fields: source.fields.map(definition),
    form: { edits, values },
  };
  return decode(JSON.stringify(doc));
}
