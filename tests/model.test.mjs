import test from "node:test";
import assert from "node:assert/strict";
import { parseHelp, buildArgs, configField } from "../src/help.ts";
import { readProfile } from "../src/profiles.ts";

test("GNU help preserves joined values, literal operands and flags", () => {
  const { fields } = parseHelp(
    "Usage: sort [OPTION]... [FILE]...\n  -r, --reverse  reverse order\n  -o, --output=FILE  write result",
  );
  assert.deepEqual(
    buildArgs(fields, {
      "--reverse": "1",
      "--output": "a b",
      "pos:FILE": "many words.txt",
    }),
    ["--reverse", "--output=a b", "many words.txt"],
  );
});
test("Clap and argparse enums, options, positionals and subcommands", () => {
  const { fields } = parseHelp(
    "Arguments:\n  <INPUT>  Source\nOptions:\n  -m, --mode <MODE>  Select mode\n                     [possible values: fast, slow]\n  --color[=WHEN]  Color",
  );
  assert.deepEqual(fields.find((f) => f.name === "--mode").choices, [
    "fast",
    "slow",
  ]);
  assert.deepEqual(
    buildArgs(fields, {
      "--mode": "fast",
      "--color": "auto",
      "pos:INPUT": "a",
    }),
    ["--mode", "fast", "--color=auto", "a"],
  );
  assert.deepEqual(
    parseHelp("Commands:\n  build  Compile\n  check  Verify").commands,
    ["build", "check"],
  );
  const parsed = parseHelp(
    "positional arguments:\n  {add,list}\n    add       Add item\n    list      List items\noptions:\n  -o OUT, --output OUT  Write result\n  --theme {dark,light}  Palette",
  );
  assert.deepEqual(parsed.commands, ["add", "list"]);
  assert.deepEqual(parsed.fields[1].choices, ["dark", "light"]);
  assert.deepEqual(buildArgs(parsed.fields, { "--output": "some path" }), [
    "--output",
    "some path",
  ]);
});
test("versioned portable profiles preserve empty and literal argv", () => {
  const p = {
    version: 1,
    name: "Count",
    program: "wc",
    commands: [],
    args: ["", "a b", ";"],
  };
  assert.deepEqual(readProfile(JSON.parse(JSON.stringify(p))), p);
  for (const bad of [
    { version: 2 },
    { args: "a b" },
    { commands: ["--help"] },
    { args: ["a\0b"] },
  ]) {
    assert.throws(() => readProfile({ ...p, ...bad }));
  }
});
test("GNU option descriptions do not turn punctuation into arguments", () => {
  const { fields } = parseHelp(
    "  -r, --reverse  Reverse\n  --width=COLS  Column count\nUsage: tool [OPTION]... [FILE]...",
  );
  assert.deepEqual(
    buildArgs(fields, {
      "--reverse": "1",
      "--width": "80",
      "pos:FILE": "two words",
    }),
    ["--reverse", "--width=80", "two words"],
  );
});

test("argparse can expose a single subparser", () => {
  const schema = parseHelp(
    "positional arguments:\n  {show}\n    show  Show a file\noptions:\n  -h, --help  Show help",
  );
  assert.deepEqual(schema.commands, ["show"]);
});

test("Click choices, Cobra spacing and options documented only in usage", () => {
  const schema = parseHelp(
    "Usage: render [--theme={dark,light}] [--config FILE] <INPUT>\nOptions:\n  -m,  --mode [fast|slow]  Rendering mode\n  --verbose, -v  Verbose",
  );
  assert.deepEqual(schema.fields.find((f) => f.name === "--mode").choices, [
    "fast",
    "slow",
  ]);
  assert.equal(schema.fields.find((f) => f.name === "--verbose").kind, "flag");
  assert.equal(schema.fields.find((f) => f.name === "--config").file, true);
  assert.deepEqual(
    buildArgs(schema.fields, {
      "--theme": "dark",
      "--config": "some path",
      "pos:INPUT": "cover",
    }),
    ["--theme=dark", "--config", "some path", "cover"],
  );
});

test("form overrides and exact arguments survive portable serialization", async () => {
  const { effectiveFields, readForm } = await import("../src/fieldEdits.ts");
  const inferred = parseHelp("  --quiet  Mute\n  --setup  Setup").fields;
  const config = {
    ...inferred[1],
    name: "--config",
    kind: "value",
    file: true,
  };
  const added = { ...config, key: "manual:extra", name: "--more" };
  const form = {
    edits: [
      { key: "--quiet", hidden: true },
      { key: "--setup", hidden: false, field: config },
      { key: added.key, hidden: false, field: added },
    ],
    values: { "--quiet": "1", "--setup": "my config", "manual:extra": "a b" },
  };
  const p = readProfile(
    JSON.parse(
      JSON.stringify({
        version: 1,
        name: "fixture",
        program: "fixture",
        commands: [],
        args: ["--config", "my config", "--more", "a b"],
        form,
      }),
    ),
  );
  assert.deepEqual(
    buildArgs(effectiveFields(inferred, p.form.edits), p.form.values),
    p.args,
  );
  assert.throws(() =>
    readForm({ ...form, edits: [...form.edits, form.edits[0]] }),
  );
  assert.throws(() => readForm({ ...form, values: { constructor: "bad" } }));
});

test("a generic data path and an explicitly ordinary file stay outside Settings", () => {
  const { fields } = parseHelp(
    "Options:\n  --config FILE  Preferences\n  --input FILE  Data file",
  );
  assert(configField(fields[0]));
  assert(!configField(fields[1]));
  assert(!configField({ ...fields[0], config: false }));
  assert(configField({ ...fields[1], config: true }));
});

test("optional review needs positive synopsis evidence", () => {
  const { fields } = parseHelp(
    "Usage: demo [--caption TEXT] --config FILE [INPUT]\nOptions:\n  --caption TEXT  Caption\n  --config FILE  Settings",
  );
  assert.equal(fields.find((f) => f.key === "--caption").optional, true);
  assert(!fields.find((f) => f.key === "--config").optional);
  assert.equal(fields.find((f) => f.key === "pos:INPUT").optional, true);
});
