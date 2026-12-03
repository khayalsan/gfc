// Drives the built Tauri window through WebKitGTK's W3C WebDriver endpoint.
import assert from "node:assert/strict";
import { mkdtemp, mkdir, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { spawn } from "node:child_process";
import { setTimeout as delay } from "node:timers/promises";
import { once } from "node:events";
import { createServer } from "node:net";

const binary = process.argv[2];
if (!binary) throw Error("Pass the path to a built Linux GFC binary.");
const scratch = await mkdtemp(join(tmpdir(), "gfc-desktop-"));
const documentPath = join(scratch, "sample lines; literal.txt");
await writeFile(documentPath, "one\ntwo\nthree\n");
const fixture = join(scratch, "catalog");
await writeFile(
  fixture,
  `#!/usr/bin/env python3
import argparse
parser = argparse.ArgumentParser(prog="catalog")
commands = parser.add_subparsers(dest="command")
show = commands.add_parser("show", help="Show a file")
show.add_argument("--format", choices=["short", "long"], help="Output format")
show.add_argument("--config", help="Config file path")
show.add_argument("--caption", help=argparse.SUPPRESS)
options = parser.parse_args()
if options.command == "show":
    print(options.format, options.config, options.caption or "")
`,
  { mode: 0o755 },
);
const portProbe = createServer();
portProbe.listen(0, "127.0.0.1");
await once(portProbe, "listening");
const port = portProbe.address().port;
await new Promise((done) => portProbe.close(done));
const env = {
  ...process.env,
  TAURI_WEBVIEW_AUTOMATION: "true",
  XDG_DATA_HOME: join(scratch, "data"),
  XDG_CACHE_HOME: join(scratch, "cache"),
  XDG_CONFIG_HOME: join(scratch, "config"),
};
for (const key of ["XDG_DATA_HOME", "XDG_CACHE_HOME", "XDG_CONFIG_HOME"])
  await mkdir(env[key]);
const driver = spawn(
  process.env.WEBKIT_DRIVER || "WebKitWebDriver",
  ["--port=" + port],
  { env, stdio: "inherit" },
);
let launchError;
driver.on("error", (e) => {
  launchError = e;
});
const root = "http://127.0.0.1:" + port;
let session;
async function request(method, path, data) {
  const response = await fetch(root + path, {
    method,
    headers: { "content-type": "application/json" },
    body: data === undefined ? undefined : JSON.stringify(data),
    signal: AbortSignal.timeout(20_000),
  });
  const { value } = await response.json();
  if (!response.ok) throw Error(value.message || JSON.stringify(value));
  return value;
}
async function until(predicate, label) {
  for (let i = 0; i < 100; i++) {
    if (await predicate()) return;
    await delay(100);
  }
  throw Error("Timed out waiting for " + label);
}
function script(source, ...args) {
  return request("POST", session + "/execute/sync", { script: source, args });
}
const byText = (text) => `//button[normalize-space(.)="${text}"]`;
async function element(using, value) {
  const data = await request("POST", session + "/element", { using, value });
  return session + "/element/" + data["element-6066-11e4-a52e-4f735466cecf"];
}
async function click(using, value) {
  await request("POST", (await element(using, value)) + "/click", {});
}
const button = (text) => click("xpath", byText(text));
const cssClick = (selector) => click("css selector", selector);
async function type(selector, text) {
  const path = await element("css selector", selector);
  await request("POST", path + "/clear", {});
  await request("POST", path + "/value", { text });
}
const visibleText = () => script("return document.body.innerText");
const waitFor = (text) =>
  until(async () => (await visibleText()).includes(text), text);
async function startApp() {
  const caps = await request("POST", "/session", {
    capabilities: {
      alwaysMatch: {
        "webkitgtk:browserOptions": { binary: resolve(binary), args: [] },
      },
    },
  });
  session = "/session/" + caps.sessionId;
  await waitFor("Turn a local executable");
}
try {
  await until(async () => {
    if (launchError) throw launchError;
    try {
      await request("GET", "/status");
      return true;
    } catch {
      return false;
    }
  }, "WebKitWebDriver");
  await startApp();
  await cssClick(".shortcut");
  assert(await script("return document.querySelector('.run').disabled"));
  await button("Inspect help");
  await waitFor("--lines");
  await cssClick("label[for='f---lines']");
  await type("[id='f-pos:FILE']", documentPath);
  assert(
    (
      await script("return document.querySelector('.preview').textContent")
    ).includes(JSON.stringify(documentPath)),
  );
  await button("Run command");
  await waitFor("Exit 0");
  assert.equal(
    (
      await script(
        "return document.querySelector(\"[aria-label='Standard output']\").textContent",
      )
    ).trim(),
    "3 " + documentPath,
  );
  await button("Save profile");
  await type(".save-form input", "Count lines");
  await button("Save");
  await waitFor("Saved “Count lines”");
  await request("DELETE", session);
  session = undefined;
  await startApp();
  await cssClick(".nav:nth-of-type(2)");
  await button("Open");
  assert(await script("return document.querySelector('.run').disabled"));
  await button("Inspect help");
  await waitFor("Each row is one argument");
  await button("Run command");
  await waitFor("Exit 0");
  assert((await visibleText()).includes("3 " + documentPath));
  console.log(
    "PASS: real wc inspection, literal filename, captured output and profile persistence across restart",
  );
  await cssClick(".shortcut");
  await type(".path-box input", fixture);
  await button("Inspect help");
  await until(
    () =>
      script(
        "return !!document.querySelector('select[aria-label=Subcommand]')",
      ),
    "subcommand selector",
  );
  await cssClick(
    "select[aria-label='Subcommand'] option[value='show'], select[aria-label='Subcommand'] option:nth-child(2)",
  );
  await button("Inspect");
  await waitFor("--format");
  await cssClick("[id='f---format'] option:nth-child(2)");
  await type("[id='f---config']", documentPath);
  await button("Run command");
  await waitFor("Exit 0");
  assert((await visibleText()).includes("short " + documentPath));
  console.log(
    "PASS: real argparse subcommand inspection, enum control and config-file argument",
  );
  await button("Edit fields");
  await cssClick("[aria-label='Hide --format']");
  await cssClick("[aria-label='Edit --config']");
  await type(".field-editor input[required]", "--caption");
  await cssClick(".field-editor select:nth-of-type(1) option[value='text']");
  await button("Apply field");
  await button("Add field");
  await type(".field-editor input[required]", "--config");
  await cssClick(".field-editor select option[value='file']");
  await button("Apply field");
  await button("Done editing");
  assert(await script("return !document.getElementById('f---format')"));
  await type("[id='f---config']", "demo caption");
  const manual = ".field-value input[id^='f-manual:']";
  await type(manual, documentPath);
  assert(
    await script(
      "return [...document.querySelectorAll('button')].some(b=>b.title==='Choose file for --config')",
    ),
  );
  await button("Run command");
  await waitFor("Exit 0");
  await waitFor("None " + documentPath + " demo caption");
  await button("Save profile");
  await type(".save-form input", "Adjusted form");
  await button("Save");
  await waitFor("Saved “Adjusted form”");
  await request("DELETE", session);
  session = undefined;
  await startApp();
  await cssClick(".nav:nth-of-type(2)");
  await click(
    "xpath",
    "//div[contains(@class,'profile-row')][.//h3[.='Adjusted form']]//button[normalize-space(.)='Open']",
  );
  await button("Inspect help");
  await waitFor("Each row is one argument");
  await button("Controls");
  assert.equal(
    await script("return document.querySelector(arguments[0]).value", manual),
    documentPath,
  );
  await button("Edit fields");
  await cssClick("[aria-label='Show --format']");
  await button("Done editing");
  assert.equal(
    await script("return document.getElementById('f---format').value"),
    "short",
  );
  console.log(
    "PASS: add a config picker, correct an option, hide and restore an inferred field, persist form across restart",
  );
} catch (error) {
  if (session) console.error(await visibleText().catch(() => ""));
  throw error;
} finally {
  if (session) await request("DELETE", session).catch(() => {});
  driver.kill();
  await rm(scratch, { recursive: true, force: true });
}
