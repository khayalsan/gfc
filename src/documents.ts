import { buildArgs, configField, type Field } from "./help.ts";
import {
  effectiveFields,
  readForm,
  validKey,
  type Form,
} from "./fieldEdits.ts";
import { readProfile, type Profile } from "./profiles.ts";

export type Review = { fieldIds: string[]; exactDropped: boolean };
export type Document = Omit<Profile, "version" | "form"> & {
  format: "gfc-profile";
  version: 2 | 3;
  review?: Review;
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
  if (raw?.format !== "gfc-profile" || ![2, 3].includes(raw.version))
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
  let review: Review | undefined;
  if (raw.version === 3) {
    const r = raw.review;
    if (
      !r ||
      !Array.isArray(r.fieldIds) ||
      r.fieldIds.length > 512 ||
      !r.fieldIds.every(validKey) ||
      new Set(r.fieldIds).size !== r.fieldIds.length ||
      typeof r.exactDropped !== "boolean" ||
      (!r.fieldIds.length && !r.exactDropped) ||
      Object.keys(r).some((k) => k !== "fieldIds" && k !== "exactDropped") ||
      r.fieldIds.some((k: string) => p.form?.values[k])
    )
      throw Error("Invalid omitted-input review.");
    review = { fieldIds: [...r.fieldIds], exactDropped: r.exactDropped };
  } else if (raw.review !== undefined)
    throw Error("Review metadata requires document version 3.");
  return {
    ...fromLegacy(p),
    version: raw.version,
    ...(review ? { review } : {}),
    scope: raw.scope,
    mode: raw.mode,
    fields,
  };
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
  if (
    portable &&
    source.review?.fieldIds.some((key) => !all.some((f) => f.key === key))
  ) {
    throw Error(
      "A reviewed field is unavailable. Restore its original mapping before exporting.",
    );
  }
  const values: Record<string, string> = {};
  const definitions = new Map(
    [
      ...source.fields,
      ...source.form.edits.flatMap((e) => (e.field ? [e.field] : [])),
    ].map((f) => [f.key, f]),
  );
  const protectedKeys = new Set(
    [
      ...source.fields,
      ...source.form.edits.flatMap((e) => (e.field ? [e.field] : [])),
    ]
      .filter(secretField)
      .map((f) => f.key),
  );
  for (const [key, v] of Object.entries(source.form.values)) {
    const f = definitions.get(key);
    if (!v || protectedKeys.has(key) || (!f && sensitive.test(key))) continue;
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
    source.args.some((a) => sensitive.test(a)) || protectedKeys.size > 0;
  const exact = source.mode === "exact" && !portable && remember && !riskyArgs;
  function shareableChoices(f: Field) {
    if (
      f.file ||
      protectedKeys.has(f.key) ||
      !remember ||
      !f.choices.every((c) => /^[a-z][a-z0-9_-]{0,31}$/i.test(c))
    )
      return [];
    return f.choices;
  }
  function definition(f: Field): Field {
    const secret = protectedKeys.has(f.key);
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
  const missing = new Set(source.review?.fieldIds ?? []);
  for (const f of all) {
    if (source.form.values[f.key] && !values[f.key]) missing.add(f.key);
  }
  for (const key of missing) delete values[key];
  const controlArgs = buildArgs(all, values);
  const emptyExact =
    source.mode === "exact" &&
    !source.args.length &&
    !source.review?.exactDropped;
  const retainExact = emptyExact || (exact && !source.review);
  const exactDropped =
    !!source.review?.exactDropped ||
    (source.mode === "exact" && !retainExact && source.args.length > 0);
  const review =
    missing.size || exactDropped
      ? { fieldIds: [...missing], exactDropped }
      : undefined;
  const doc: Document = {
    ...source,
    version: review ? 3 : 2,
    review,
    scope,
    program: portable
      ? source.program.split(/[\\/]/).pop() || ""
      : source.program,
    mode: retainExact ? "exact" : "controls",
    args: retainExact ? source.args : controlArgs,
    fields: source.fields.map(definition),
    form: { edits, values },
  };
  return decode(JSON.stringify(doc));
}
