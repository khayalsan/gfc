import { buildArgs, configField, type Field, type Values } from "./help.ts";
import { secretField, type Document } from "./documents.ts";
export function fieldType(f: Field) {
  if (secretField(f)) return "Secret";
  if (configField(f)) return "Config file";
  if (f.file) return "File";
  if (f.kind === "position") return "Operand";
  if (f.kind === "flag") return "Switch";
  return "Value";
}
export function omitted(doc: Document) {
  const definitions = new Map(
    [
      ...doc.fields,
      ...doc.form.edits.flatMap((e) => (e.field ? [e.field] : [])),
    ].map((f) => [f.key, f]),
  );
  return (doc.review?.fieldIds ?? []).map((key) => ({
    key,
    definition: definitions.get(key),
  }));
}
export type Answers = Map<string, "entered" | "picked" | "skipped">;
export function reviewItems(
  doc: Document,
  fields: Field[],
  values: Values,
  answers: Answers,
  exactRows?: string[],
) {
  const usedRows = new Set<number>();
  const visible = new Map(fields.map((f) => [f.key, f]));
  return omitted(doc).map(({ key, definition }) => {
    const field = visible.get(key);
    const matches =
      !!field &&
      !!definition &&
      field.name === definition.name &&
      field.kind === definition.kind &&
      field.attached === definition.attached &&
      fieldType(field) === fieldType(definition);
    const optional =
      matches && !!field.optional && definition.optional === true;
    const answer = answers.get(key);
    const filled =
      matches &&
      !!values[key] &&
      (!field.choices.length || field.choices.includes(values[key])) &&
      (answer === "picked" || (!field.file && answer === "entered"));
    const skipped = optional && !values[key] && answer === "skipped";
    let missingRows = false;
    if (filled && exactRows) {
      const tokens = buildArgs([field], values);
      const start = exactRows.findIndex((_, i) =>
        tokens.every((t, n) => exactRows[i + n] === t && !usedRows.has(i + n)),
      );
      missingRows = start < 0;
      if (start >= 0) tokens.forEach((_, n) => usedRows.add(start + n));
    }
    return {
      key,
      name: definition?.name ?? key,
      type: definition ? fieldType(definition) : "Unknown field",
      matches,
      optional,
      filled,
      skipped,
      missingRows,
      done: (filled && !missingRows) || skipped,
    };
  });
}
export function exportSummary(doc: Document) {
  return omitted(doc).map(({ key, definition }) => ({
    key,
    name: definition?.name ?? key,
    type: definition ? fieldType(definition) : "Unknown field",
  }));
}
