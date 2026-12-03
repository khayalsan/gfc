import assert from "node:assert/strict";
import { copyFile, readFile, writeFile } from "node:fs/promises";
import { join } from "node:path";

// The caller provides the real WebKitGTK session and native GTK picker driver.
export async function checkSettings({
  scratch,
  button,
  cssClick,
  type,
  waitFor,
  chooseNative,
  script,
}) {
  const jsonPath = join(scratch, "tool config.json");
  const realConfig = await readFile(
    new URL("../src-tauri/tauri.conf.json", import.meta.url),
    "utf8",
  );
  await writeFile(jsonPath, realConfig);
  const schemaPath = join(scratch, "tauri-local.json");
  await copyFile(
    new URL(
      "../node_modules/@tauri-apps/cli/config.schema.json",
      import.meta.url,
    ),
    schemaPath,
  );
  await button("Settings");
  await button("Open config");
  await chooseNative("Open config", jsonPath);
  await waitFor("Inferred from existing values");
  assert.equal(await readFile(jsonPath, "utf8"), realConfig);
  await button("Add field");
  await type(".settings-add input", "displayTheme");
  await button("Add to form");
  await type("[aria-label='/displayTheme']", "night");
  await button("Preview changes");
  await waitFor("Apply changes");
  assert.equal(await readFile(jsonPath, "utf8"), realConfig);
  await button("Discard changes");
  await button("Choose local schema");
  await chooseNative("Choose local schema", schemaPath);
  await waitFor("Local schema · tauri-local.json");
  await type("[aria-label='/productName']", "GFC Desktop Fixture");
  await button("Preview changes");
  await waitFor("Apply changes");
  assert.deepEqual(
    await script(
      "return [...document.querySelectorAll('.settings-change pre')].map(e=>e.textContent)",
    ),
    ['"GFC"', '"GFC Desktop Fixture"'],
  );
  assert.equal(await readFile(jsonPath, "utf8"), realConfig);
  await button("Apply changes");
  await waitFor("Changes applied and verified");
  const jsonExpected = realConfig.replace(
    '"productName": "GFC"',
    '"productName": "GFC Desktop Fixture"',
  );
  assert.equal(await readFile(jsonPath, "utf8"), jsonExpected);
  console.log(
    "PASS: real Tauri config, inference/add/discard, explicit draft-07 schema, exact read-only preview and verified JSON Apply",
  );

  const tomlPath = join(scratch, "prompt.toml");
  const initial = await readFile(
    new URL("./settings/prompt.toml", import.meta.url),
    "utf8",
  );
  await writeFile(tomlPath, initial);
  await copyFile(
    new URL("./settings/prompt.schema.json", import.meta.url),
    join(scratch, "prompt.schema.json"),
  );
  await button("Open config");
  await chooseNative("Open config", tomlPath);
  await waitFor("Local schema · prompt.schema.json");
  await waitFor("Maximum time for prompt commands");
  await type("[aria-label='/command_timeout']", "2");
  await button("Preview changes");
  await waitFor("outside the schema range");
  assert.equal(await readFile(tomlPath, "utf8"), initial);
  assert.equal(
    await script(
      "return [...document.querySelectorAll('.settings-workspace button')].some(e=>e.textContent==='Apply changes')",
    ),
    false,
  );
  await type("[aria-label='/command_timeout']", "750");
  await cssClick("[aria-label='/character/disabled']");
  await cssClick("[aria-label='/character/style'] option[value='purple']");
  await button("Preview changes");
  await waitFor("Apply changes");
  assert.equal(await readFile(tomlPath, "utf8"), initial);
  await button("Apply changes");
  await waitFor("Changes applied and verified");
  const applied = initial
    .replace("450", "750")
    .replace("disabled = false", "disabled = true")
    .replace("'green'", '"purple"');
  assert.equal(await readFile(tomlPath, "utf8"), applied);
  await type("[aria-label='/command_timeout']", "850");
  await button("Preview changes");
  await waitFor("Apply changes");
  const external = applied + "# edited elsewhere\n";
  await writeFile(tomlPath, external);
  await button("Apply changes");
  await waitFor("changed on disk");
  assert.equal(await readFile(tomlPath, "utf8"), external);
  await button("Discard changes");
  console.log(
    "PASS: TOML sibling 2020-12 schema, local reference range, boolean and enum, comment preservation, validation and stale-write conflict",
  );
}
