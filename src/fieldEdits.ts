import type { Field, Values } from "./help";

export type Edit = { key: string; field?: Field; hidden: boolean };
export type Form = { edits: Edit[]; values: Values };

export function effectiveFields(inferred: Field[], edits: Edit[]): Field[] {
  const merged = new Map(inferred.map((f) => [f.key, f]));
  for (const edit of edits) {
    if (edit.hidden) merged.delete(edit.key);
    else if (edit.field) merged.set(edit.key, edit.field);
  }
  return [...merged.values()];
}

function record(value: unknown): value is Record<string, unknown> {
  return !!value && typeof value === "object" && !Array.isArray(value);
}
function string(value: unknown, limit: number): value is string {
  return (
    typeof value === "string" && value.length <= limit && !value.includes("\0")
  );
}
export function validKey(key: unknown): key is string {
  return (
    string(key, 256) &&
    /^(?:--?[\w?][\w.-]*|pos:[\w{][\w{},.-]*|manual:[\w-]+)$/.test(key)
  );
}
export function fieldProblem(field: Field): string | undefined {
  if (
    field.kind === "position"
      ? !/^[\w{][\w{},.-]*$/.test(field.name)
      : !/^--?[\w?][\w.-]*$/.test(field.name)
  )
    return "Enter an operand name or an option spelling such as --config.";
  if (
    field.choices.some((x) => !x || x.length > 256) ||
    field.choices.length > 128 ||
    new Set(field.choices).size !== field.choices.length
  )
    return "Use up to 128 distinct, nonempty choices.";
  if (
    field.name.length > 128 ||
    field.hint.length > 256 ||
    field.description.length > 4096
  )
    return "The field name, placeholder or description is too long.";
}
export function readForm(input: unknown): Form {
  const invalid = () => Error("Invalid saved field settings.");
  if (
    !record(input) ||
    !Array.isArray(input.edits) ||
    input.edits.length > 512 ||
    !record(input.values)
  )
    throw invalid();
  const edits: Edit[] = [],
    seen = new Set<string>();
  for (const e of input.edits) {
    if (
      !record(e) ||
      !validKey(e.key) ||
      seen.has(e.key) ||
      typeof e.hidden !== "boolean"
    )
      throw invalid();
    seen.add(e.key);
    const f = e.field;
    if (f === undefined) {
      if (!e.hidden) throw invalid();
      edits.push({ key: e.key, hidden: true });
      continue;
    }
    if (
      !record(f) ||
      f.key !== e.key ||
      !string(f.name, 128) ||
      !string(f.hint, 256) ||
      !string(f.description, 4096) ||
      (f.kind !== "flag" && f.kind !== "value" && f.kind !== "position") ||
      typeof f.attached !== "boolean" ||
      typeof f.file !== "boolean" ||
      (f.optional !== undefined && typeof f.optional !== "boolean") ||
      (f.config !== undefined && typeof f.config !== "boolean") ||
      (f.secret !== undefined && typeof f.secret !== "boolean") ||
      !Array.isArray(f.choices) ||
      f.choices.length > 128 ||
      !f.choices.every((x) => string(x, 256))
    )
      throw invalid();
    const field: Field = {
      key: e.key,
      name: f.name,
      kind: f.kind,
      hint: f.hint,
      description: f.description,
      attached: f.attached,
      file: f.file,
      ...(f.optional !== undefined ? { optional: f.optional } : {}),
      ...(f.config !== undefined ? { config: f.config } : {}),
      ...(f.secret ? { secret: true } : {}),
      choices: f.choices,
    };
    if (fieldProblem(field)) throw invalid();
    edits.push({ key: e.key, hidden: e.hidden, field });
  }
  const values: Values = Object.create(null);
  const entries = Object.entries(input.values);
  if (entries.length > 1024) throw invalid();
  for (const [key, v] of entries) {
    if (!validKey(key) || !string(v, 65536)) throw invalid();
    values[key] = v;
  }
  return { edits, values };
}
