import test from "node:test";
import assert from "node:assert/strict";
import { parseHelp, buildArgs } from "../src/help.ts";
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
  const schema = parseHelp("positional arguments:\n  {show}\n    show  Show a file\noptions:\n  -h, --help  Show help");
  assert.deepEqual(schema.commands, ["show"]);
});
