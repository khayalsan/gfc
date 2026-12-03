import test from "node:test";
import assert from "node:assert/strict";
import { reviewItems } from "../src/recipientReview.ts";
const field = {
  key: "--config",
  name: "--config",
  kind: "value",
  file: true,
  attached: false,
  choices: [],
  hint: "",
  description: "",
};
const doc = {
  fields: [field],
  form: { edits: [], values: {} },
  review: { fieldIds: [field.key], exactDropped: true },
};
test("review requires a picked path, an unchanged field mapping and matching Exact rows", () => {
  const v = { "--config": "a b.json" };
  const state = (f, how, rows) =>
    reviewItems(doc, [f], v, new Map([[field.key, how]]), rows)[0];
  assert(!state(field, "entered").done);
  assert(state(field, "picked", ["--config", "a b.json"]).done);
  assert(!state(field, "picked", ["--caption", "a b.json"]).done);
  assert(!state({ ...field, name: "--source" }, "picked").matches);
  assert(!state({ ...field, optional: true }, "skipped").optional);
  assert(
    !reviewItems(
      { ...doc, review: { fieldIds: ["--missing"], exactDropped: false } },
      [field],
      {},
      new Map(),
    )[0].done,
  );
});
