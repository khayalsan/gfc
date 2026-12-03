import assert from "node:assert/strict";
import { readFile, writeFile } from "node:fs/promises";
import { join } from "node:path";

export async function checkCommandConfig({
  scratch,
  button,
  cssClick,
  type,
  waitFor,
  chooseNative,
  script,
}) {
  const missing = join(scratch, "missing untrusted.json");
  const path = join(scratch, "selected settings file.json");
  const source = '{"theme":"day"}\n';
  await writeFile(path, source);
  const field = (name) => ({
    key: name,
    name,
    kind: "value",
    hint: "FILE",
    description: "",
    attached: false,
    file: true,
    choices: [],
  });
  const doc = {
    format: "gfc-profile",
    version: 2,
    name: "Config bridge",
    scope: "local",
    mode: "controls",
    program: "uninstalled-demo",
    commands: [],
    args: [],
    fields: [field("--config"), field("--input")],
    form: { edits: [], values: { "--config": missing, "--input": path } },
  };
  const external = join(scratch, "config bridge.gfc");
  await writeFile(external, JSON.stringify(doc));
  await button("Open document");
  await chooseNative("Open", external);
  await waitFor("Opened “Config bridge”");
  assert.equal(
    await script(
      "return document.querySelectorAll('.field button[title^=\\\"Edit config for\\\"]').length",
    ),
    1,
  );
  await button("Edit config");
  await chooseNative("Choose command config", path);
  await waitFor(path);
  assert.equal(
    await script(
      "return document.querySelector('.config-location').textContent",
    ),
    path,
  );
  await button("Back to command");
  assert.equal(
    await script("return document.getElementById('f---input').value"),
    path,
  );
  assert(await script("return document.querySelector('.run').disabled"));
  await cssClick("[title='Choose file for --config']");
  await chooseNative("Choose command config", path);
  await button("Edit config");
  await waitFor("Edit a tool’s local configuration.");
  await type("[aria-label='/theme']", "night");
  await button("Preview changes");
  await waitFor("Apply changes");
  assert.equal(await readFile(path, "utf8"), source);
  await button("Apply changes");
  await waitFor("Changes applied and verified");
  assert.equal(await readFile(path, "utf8"), source.replace("day", "night"));
  await button("Back to command");
  await button("Edit config");
  await waitFor("Edit a tool’s local configuration.");
  await button("Back to command");
  await writeFile(path, '{"theme":"outside"}\n');
  await button("Edit config");
  await waitFor("Choose it again");
  assert(await script("return document.querySelector('.run').disabled"));
  await cssClick("[title='Saved profiles']");
  await waitFor("External edit");
  console.log(
    "PASS: inert imported missing config requires a picker; scoped command pick, Settings Apply, return, ordinary input and stale re-selection",
  );
}
