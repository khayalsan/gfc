import assert from "node:assert/strict";
import test from "node:test";
import { decode, forStorage, limit } from "../src/documents.ts";
import { parseHelp } from "../src/help.ts";

const fields = parseHelp(
  "Options:\n  --verbose  Extra info\n  --format {short,long}  Output format\n  --config FILE  Load configuration\n  --caption TEXT  Caption\n  --api-token VALUE  Credential",
).fields;
const local = {
  format: "gfc-profile",
  version: 2,
  scope: "local",
  mode: "controls",
  name: "Report",
  program: "C:\\Local tools\\report.exe",
  commands: ["show"],
  fields,
  form: {
    edits: [],
    values: {
      "--verbose": "1",
      "--format": "short",
      "--config": "C:\\Private location",
      "--caption": "opaque-input",
      "--api-token": "hidden-input",
    },
  },
  args: [],
};

test("a default save records flags and schema without recording arbitrary input", () => {
  const doc = forStorage(local, "local");
  assert.equal(doc.program, local.program);
  assert.deepEqual({ ...doc.form.values }, { "--verbose": "1" });
  assert.deepEqual(doc.args, ["--verbose"]);
  assert(!JSON.stringify(doc).includes("hidden-input"));
  assert(!JSON.stringify(doc).includes("opaque-input"));
  assert.deepEqual(decode(JSON.stringify(doc)), doc);
});
test("reviewed local defaults retain file paths; a secret field is always session-only", () => {
  const caption = fields.find((f) => f.key === "--caption");
  const doc = forStorage(
    {
      ...local,
      form: {
        ...local.form,
        edits: [
          {
            key: caption.key,
            hidden: false,
            field: { ...caption, secret: true },
          },
        ],
      },
    },
    "local",
    true,
  );
  assert.equal(doc.form.values["--config"], "C:\\Private location");
  assert(!JSON.stringify(doc).includes("hidden-input"));
  assert(!JSON.stringify(doc).includes("opaque-input"));
});
test("portable preview exports only the CLI basename, reviewed structure and allowed defaults", () => {
  const stored = forStorage(local, "local", true);
  const plain = forStorage(stored, "portable");
  assert.equal(plain.program, "report.exe");
  assert.deepEqual({ ...plain.form.values }, { "--verbose": "1" });
  const withMenus = forStorage(stored, "portable", true);
  assert.deepEqual(
    { ...withMenus.form.values },
    { "--verbose": "1", "--format": "short" },
  );
  assert.deepEqual(withMenus.fields.find((f) => f.key === "--format").choices, [
    "short",
    "long",
  ]);
  assert(!JSON.stringify(withMenus).includes("Private location"));
  assert(!JSON.stringify(withMenus).includes("opaque-input"));
  const unsafeMenu = forStorage(
    {
      ...stored,
      fields: stored.fields.map((f) =>
        f.key === "--format" ? { ...f, choices: ["short", "/home/data"] } : f,
      ),
    },
    "portable",
    true,
  );
  assert.deepEqual(
    unsafeMenu.fields.find((f) => f.key === "--format").choices,
    [],
  );
  assert(!unsafeMenu.form.values["--format"]);
});
test("old JSON opens with its exact rows and needs explicit local review to persist them", () => {
  const old = decode(
    JSON.stringify({
      version: 1,
      name: "Earlier",
      program: "wc",
      commands: [],
      args: ["-l", "file name", ""],
      form: { edits: [], values: { "pos:FILE": "file name" } },
    }),
  );
  assert.equal(old.mode, "exact");
  assert.deepEqual(forStorage(old, "local").args, []);
  const reviewed = forStorage(old, "local", true);
  assert.deepEqual(reviewed.args, old.args);
  assert.equal(reviewed.form.values["pos:FILE"], "file name");
  assert.deepEqual(forStorage(reviewed, "portable").args, []);
  assert.deepEqual(
    forStorage({ ...old, args: ["--token", "private"] }, "local", true).args,
    [],
  );
});
test("unknown versions, oversized data, malformed schemas and duplicate keys fail before opening", () => {
  const base = forStorage(local, "local");
  for (const invalid of [
    { ...base, version: 4 },
    { ...base, version: 1 },
    { ...base, mode: "run" },
    { ...base, fields: [base.fields[0], base.fields[0]] },
    { ...base, form: { edits: [], values: { __invalid: "x" } } },
  ]) {
    assert.throws(() => decode(JSON.stringify(invalid)));
  }
  assert.throws(() => decode(" ".repeat(limit + 1)), /256 KiB/);
});

test("omission metadata survives private saves and contains only populated field IDs", () => {
  const extra = {
    ...fields.find((f) => f.name === "--caption"),
    key: "--unused",
    name: "--unused",
  };
  const source = { ...local, fields: [...fields, extra] };
  const privateDoc = forStorage(source, "local");
  const portable = forStorage(privateDoc, "portable");
  assert.equal(portable.version, 3);
  assert.deepEqual([...portable.review.fieldIds].sort(), [
    "--api-token",
    "--caption",
    "--config",
    "--format",
  ]);
  assert.equal(portable.review.exactDropped, false);
  assert.deepEqual(Object.keys(portable.review).sort(), [
    "exactDropped",
    "fieldIds",
  ]);
  for (const old of [
    "hidden-input",
    "opaque-input",
    "Private location",
    "Local tools",
  ])
    assert(!JSON.stringify(portable).includes(old));
  assert.deepEqual(decode(JSON.stringify(portable)), portable);
  const noSecrets = {
    ...local,
    fields: [],
    form: { edits: [], values: {} },
    mode: "exact",
    args: ["opaque exact row"],
  };
  const plain = forStorage(forStorage(noSecrets, "local", true), "portable");
  assert.deepEqual(plain.review, { fieldIds: [], exactDropped: true });
  assert(!JSON.stringify(plain).includes("opaque exact row"));
  const legacy = { ...portable, version: 2 };
  delete legacy.review;
  assert.equal(decode(JSON.stringify(legacy)).review, undefined);
  for (const r of [
    { fieldIds: ["../path"], exactDropped: false },
    { fieldIds: ["--config", "--config"], exactDropped: false },
    { fieldIds: ["--config"], exactDropped: false, oldValue: "value" },
  ])
    assert.throws(() => decode(JSON.stringify({ ...portable, review: r })));
});
test("edited secret definitions suppress choices from the underlying field", () => {
  const f = {
    ...fields.find((f) => f.name === "--format"),
    choices: ["privateMenu"],
  };
  const doc = forStorage(
    {
      ...local,
      fields: [f],
      form: {
        edits: [{ key: f.key, field: { ...f, secret: true }, hidden: false }],
        values: { [f.key]: "privateMenu" },
      },
    },
    "portable",
    true,
  );
  assert(!JSON.stringify(doc).includes("privateMenu"));
  assert.deepEqual(doc.review.fieldIds, [f.key]);
});

test("an intentionally empty Exact invocation remains empty when sharing", () => {
  const source = {
    ...local,
    mode: "exact",
    args: [],
    form: { edits: [], values: { "--verbose": "1" } },
  };
  const doc = forStorage(forStorage(source, "local"), "portable");
  assert.equal(doc.mode, "exact");
  assert.deepEqual(doc.args, []);
  assert.equal(doc.review, undefined);
});
