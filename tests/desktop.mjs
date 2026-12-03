// Drives the built Tauri window through WebKitGTK's W3C WebDriver endpoint.
import { checkSharedReview } from "./shared-review-desktop.mjs";
import { checkCommandConfig } from "./command-config-desktop.mjs";
import { checkSettings } from "./settings-desktop.mjs";
import assert from "node:assert/strict";
import {
  mkdtemp,
  mkdir,
  rm,
  writeFile,
  readdir,
  readFile,
} from "node:fs/promises";
import { tmpdir } from "node:os";
import { basename, join, resolve } from "node:path";
import { execFileSync, spawn } from "node:child_process";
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
// Optional: exercise the actual Debian package's MIME association with GIO in an isolated desktop.
const deb = process.env.GFC_DESKTOP_DEB;
if (deb) {
  const installed = join(scratch, "package");
  execFileSync("dpkg-deb", ["-x", resolve(deb), installed]);
  const share = join(installed, "usr/share");
  env.XDG_DATA_DIRS = [
    share,
    process.env.XDG_DATA_DIRS || "/usr/local/share:/usr/share",
  ].join(":");
  env.PATH = join(installed, "usr/bin") + ":" + env.PATH;
  execFileSync("update-mime-database", [join(share, "mime")], { env });
  execFileSync("update-desktop-database", [join(share, "applications")], {
    env,
  });
  execFileSync("gio", ["mime", "application/x-gfc-profile", "GFC.desktop"], {
    env,
  });
}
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
  await script("document.querySelector(arguments[0]).focus()", selector);
  // Send a real Select All and replacement keystrokes to the focused control.
  const down = (value) => ({ type: "keyDown", value });
  const up = (value) => ({ type: "keyUp", value });
  const control = "\uE009";
  const keys = [down(control), down("a"), up("a"), up(control)];
  for (const ch of text || "\uE003") keys.push(down(ch), up(ch));
  await request("POST", session + "/actions", {
    actions: [{ type: "key", id: "keyboard", actions: keys }],
  });
  assert.equal(
    await script(
      "return document.querySelector(arguments[0]).value === arguments[1]",
      selector,
      text,
    ),
    true,
    "The keyboard replacement reached " + selector,
  );
}
const visibleText = () => script("return document.body.innerText");
const waitFor = (text) =>
  until(async () => (await visibleText()).includes(text), text);
async function startApp(args = []) {
  const caps = await request("POST", "/session", {
    capabilities: {
      alwaysMatch: {
        "webkitgtk:browserOptions": { binary: resolve(binary), args },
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
  await cssClick(".remember input");
  await button("Save");
  await waitFor("Saved “Count lines”");
  await request("DELETE", session);
  session = undefined;
  await startApp();
  await cssClick(".nav:nth-of-type(2)");
  await button("Open");
  await waitFor("Opened “Count lines”");
  assert(await script("return document.querySelector('.run').disabled"));
  await button("Inspect help");
  await until(
    () => script("return !document.querySelector('.run').disabled"),
    "inspected executable",
  );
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
  await cssClick(".remember input");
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
  await waitFor("Opened “Adjusted form”");
  await button("Inspect help");
  await until(
    () => script("return !document.querySelector('.run').disabled"),
    "inspected executable",
  );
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
  const library = join(env.XDG_DATA_HOME, "dev.khayal.gfc", "Profiles");
  const before = await readdir(library);
  assert.equal(before.length, 2);
  const legacy = {
    version: 1,
    name: "Earlier count",
    program: "wc",
    commands: [],
    args: ["--lines", documentPath],
  };
  const oldStore = JSON.stringify([legacy, { version: 99 }]);
  await script(
    "localStorage.setItem('gfc.profiles.v1',arguments[0])",
    oldStore,
  );
  await request("DELETE", session);
  session = undefined;
  const tracked = join(scratch, "offline fixture");
  const canary = join(scratch, "invocations");
  await writeFile(
    tracked,
    "#!/usr/bin/env python3\nfrom pathlib import Path\nPath(" +
      JSON.stringify(canary) +
      ').write_text("invoked")\n',
    { mode: 0o755 },
  );
  const f = {
    key: "--caption",
    name: "--caption",
    hint: "TEXT",
    description: "Caption",
    kind: "value",
    file: false,
    attached: false,
    choices: [],
  };
  const cold = {
    format: "gfc-profile",
    version: 2,
    scope: "local",
    mode: "controls",
    name: "Offline example",
    program: tracked,
    fields: [f],
    commands: [],
    args: ["--caption", "outside default"],
    form: { edits: [], values: { "--caption": "outside default" } },
  };
  const first = join(scratch, "open from outside.gfc");
  await writeFile(first, JSON.stringify(cold));
  await startApp([first]);
  await waitFor("Opened “Offline example”");
  assert.equal(
    await script("return document.getElementById('f---caption').value"),
    "outside default",
  );
  assert(await script("return document.querySelector('.run').disabled"));
  await until(
    async () => (await readdir(library)).length === 3,
    "verified legacy migration",
  );
  assert.equal(
    await script("return localStorage.getItem('gfc.profiles.v1')"),
    oldStore,
  );
  const migrated = (await readdir(library)).find((id) =>
    id.startsWith("Legacy-"),
  );
  assert(migrated);
  assert(
    !(await readFile(join(library, migrated), "utf8")).includes(documentPath),
  );
  assert.equal(
    await script(
      "return localStorage.getItem(arguments[0])",
      "gfc.migrated." + migrated,
    ),
    "verified",
  );
  await button("Save to Library");
  await button("Save");
  await waitFor("Saved “Offline example”");
  const localFile = join(library, "GFC-Offline example.gfc");
  const newFile = await readFile(localFile, "utf8");
  assert(!newFile.includes("outside default"));
  const updated = { ...JSON.parse(newFile), name: "External edit" };
  await writeFile(localFile, JSON.stringify(updated));
  await button("Save profile");
  await button("Save");
  await waitFor("changed on disk");
  await cssClick("[aria-label='Cancel save']");
  const second = join(scratch, "second document.gfc");
  await writeFile(
    second,
    JSON.stringify({ ...cold, name: "Another external form" }),
  );
  if (deb) {
    assert.match(
      execFileSync("gio", ["info", "-a", "standard::content-type", second], {
        env,
        encoding: "utf8",
      }),
      /application\/x-gfc-profile/,
    );
    execFileSync("gio", ["open", second], {
      env,
      stdio: "ignore",
      timeout: 10000,
    });
  } else {
    execFileSync(resolve(binary), [basename(second)], {
      env,
      cwd: scratch,
      stdio: "ignore",
      timeout: 10000,
    });
  }
  await waitFor("Opened “Another external form”");
  assert(await script("return document.querySelector('.run').disabled"));
  assert.equal((await readdir(library)).length, 4);
  await assert.rejects(readFile(canary), { code: "ENOENT" });
  await cssClick(".nav:nth-of-type(2)");
  await waitFor("External edit");
  await cssClick(".message details summary");
  await waitFor("Previous profile 2");
  if (process.env.GFC_X11_DIALOG_TEST) {
    const xdo = (...args) =>
      execFileSync("xdotool", args, {
        env,
        encoding: "utf8",
        stdio: ["ignore", "pipe", "ignore"],
      }).trim();
    function windowId(pattern) {
      try {
        return xdo("search", "--onlyvisible", "--name", pattern)
          .split("\n")
          .at(-1);
      } catch {
        return null;
      }
    }
    async function chooseNative(pattern, path) {
      await until(() => windowId(pattern), "native " + pattern + " dialog");
      const id = windowId(pattern);
      xdo("windowfocus", "--sync", id);
      xdo("key", "ctrl+l");
      await delay(200);
      xdo("key", "ctrl+a");
      xdo("type", "--clearmodifiers", path);
      xdo("key", "Return");
      await delay(700);
      if (windowId(pattern) === id) xdo("key", "Return");
      await until(() => windowId(pattern) !== id, "completed native dialog");
    }
    await checkSharedReview({
      until,
      scratch,
      library,
      button,
      cssClick,
      type,
      waitFor,
      chooseNative,
      script,
    });
    await checkCommandConfig({
      scratch,
      button,
      cssClick,
      type,
      waitFor,
      chooseNative,
      script,
    });
    await checkSettings({
      scratch,
      button,
      cssClick,
      type,
      waitFor,
      chooseNative,
      script,
    });
    await cssClick("[title='Saved profiles']");
    await waitFor("External edit");
    await button("Open Profiles Folder");
    await until(
      () => windowId("Profiles.*Thunar"),
      "Profiles folder in Thunar",
    );
    xdo("windowfocus", "--sync", windowId("Profiles.*Thunar"));
    xdo("key", "ctrl+w");
    await until(() => !windowId("Profiles.*Thunar"), "file manager closed");
    xdo("windowfocus", "--sync", windowId("^GFC$"));
    await until(
      () =>
        script(
          "return !document.querySelector(arguments[0]).disabled",
          "[title='Export Adjusted form']",
        ),
      "export action ready",
    );
    await cssClick("[title='Export Adjusted form']");
    await waitFor("Review portable document");
    await cssClick(".remember input");
    await button("Export .gfc");
    const portable = join(scratch, "portable copy.gfc");
    await chooseNative("Save", portable);
    const saved = JSON.parse(await readFile(portable, "utf8"));
    assert.equal(saved.scope, "portable");
    assert.equal(saved.program, "catalog");
    assert.equal(saved.form.values["--format"], "short");
    assert(!JSON.stringify(saved).includes(documentPath));
    const oldPath = join(scratch, "old export.json");
    await writeFile(oldPath, JSON.stringify(legacy));
    await button("Open document");
    await chooseNative("Open", oldPath);
    await waitFor("Opened “Earlier count” as an external document");
    assert(
      (
        await script("return document.querySelector('.preview').textContent")
      ).includes(documentPath),
    );
    assert(await script("return document.querySelector('.run').disabled"));
    assert.equal((await readdir(library)).length, 4);
    await cssClick(".nav:nth-of-type(2)");
    console.log(
      "PASS: native file manager, portable export and legacy JSON open via GTK dialogs",
    );
  }
  await button("Review previous defaults");
  await waitFor("Each row is one argument");
  assert(
    (
      await script("return document.querySelector('.preview').textContent")
    ).includes(documentPath),
  );
  const interrupted = JSON.parse(
    await readFile(join(library, migrated), "utf8"),
  );
  interrupted.version = 2;
  delete interrupted.review;
  const priorBytes = JSON.stringify(interrupted, null, 2) + "\n";
  await writeFile(join(library, migrated), priorBytes);
  await script(
    "localStorage.removeItem(arguments[0])",
    "gfc.migrated." + migrated,
  );
  const broken = join(library, "Broken.gfc");
  await writeFile(broken, JSON.stringify({ version: 123 }));
  await request("DELETE", session);
  session = undefined;
  await startApp();
  await cssClick(".nav:nth-of-type(2)");
  await waitFor("External edit");
  await cssClick(".message details summary");
  await waitFor("Unsupported GFC document version");
  assert.equal((await readdir(library)).length, 5);
  assert.equal(await readFile(join(library, migrated), "utf8"), priorBytes);
  assert.equal(
    await script(
      "return localStorage.getItem(arguments[0])",
      "gfc.migrated." + migrated,
    ),
    "verified",
  );
  assert.equal(
    await script("return localStorage.getItem('gfc.profiles.v1')"),
    oldStore,
  );
  console.log(
    "PASS: cold external file open, warm " +
      (deb ? "packaged GIO file association" : "second-instance activation") +
      ", offline form, explicit private save, stale-write detection, migration and restart",
  );
} catch (error) {
  if (session) {
    const settingsOpen = await script(
      "return !!document.querySelector('.settings-workspace')?.offsetParent || !!document.querySelector('.recipient-review')?.offsetParent",
    ).catch(() => true);
    if (!settingsOpen) console.error(await visibleText().catch(() => ""));
  }
  throw error;
} finally {
  if (session) await request("DELETE", session).catch(() => {});
  driver.kill();
  await rm(scratch, {
    recursive: true,
    force: true,
    maxRetries: 6,
    retryDelay: 150,
  });
}
