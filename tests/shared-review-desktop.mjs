import assert from "node:assert/strict";
import { readFile, writeFile, rm } from "node:fs/promises";
import { join } from "node:path";

export async function checkSharedReview({
  until,
  scratch,
  library,
  button,
  cssClick,
  type,
  waitFor,
  chooseNative,
  script,
}) {
  const program = join(scratch, "recipient-demo"),
    log = join(scratch, "review-invocations");
  const localConfig = join(scratch, "recipient chosen.json");
  await writeFile(localConfig, '{"demo":true}\n');
  await writeFile(
    program,
    `#!/usr/bin/env python3
import json,sys
from pathlib import Path
from argparse import ArgumentParser
log=Path(${JSON.stringify(log)})
if sys.argv[1:]==["--help"]:
    with log.open("a") as f: f.write("inspect\\n")
    print("Usage: recipient-demo [--caption TEXT] [--secret-token TEXT] --config FILE\\nOptions:\\n  --config FILE  Settings file\\n  --caption TEXT  Caption\\n  --secret-token TEXT  Optional input")
else:
    parser=ArgumentParser()
    parser.add_argument("--config",required=True)
    parser.add_argument("--secret-token")
    parser.add_argument("--caption")
    a=parser.parse_args()
    print("REVIEW_OK",Path(a.config).name,"caption="+str(a.caption is not None),"replacement="+str(a.secret_token is not None))
    with log.open("a") as f: f.write("run\\n")
`,
    { mode: 0o755 },
  );
  const oldPath = "/old-machine/private-example.json",
    oldCaption = "sender-caption-sentinel",
    oldSecret = "sender-secret-sentinel",
    oldExact = "sender-exact-sentinel";
  const field = (name, file, optional) => ({
    key: name,
    name,
    kind: "value",
    file,
    optional,
    attached: false,
    choices: [],
    hint: "",
    description: "",
  });
  const source = {
    format: "gfc-profile",
    version: 2,
    name: "Recipient review sample",
    scope: "local",
    mode: "exact",
    program,
    commands: [],
    args: ["--config", oldPath, oldExact],
    fields: [
      field("--config", true, false),
      field("--caption", false, true),
      field("--secret-token", false, true),
    ],
    form: {
      edits: [],
      values: {
        "--config": oldPath,
        "--caption": oldCaption,
        "--secret-token": oldSecret,
      },
    },
  };
  const from = join(scratch, "sender.gfc");
  const open = async (path) => {
    await button("Open document");
    await chooseNative("Open", path);
    await waitFor("Opened “Recipient review sample”");
  };
  const list = async () => {
    await cssClick("[title='Saved profiles']");
    await waitFor("Open Profiles Folder");
  };
  const waitForHelp = () =>
    until(
      () =>
        script(
          "return !!document.querySelector('.resolved') && !document.querySelector('.config-body').disabled",
        ),
      "inspected recipient form",
    );
  const disabled = () =>
    script("return document.querySelector('.run').disabled");
  await writeFile(from, JSON.stringify(source));
  await open(from);
  await button("Save to Library");
  await cssClick(".remember input");
  await button("Save");
  await waitFor("Saved “Recipient review sample”");
  await list();
  await cssClick("[title='Export Recipient review sample']");
  await waitFor("Omitted from this copy");
  const summary = await script(
    "return document.querySelector('.export-omissions').innerText",
  );
  for (const label of [
    "--config",
    "Config file",
    "--caption",
    "--secret-token",
    "Exact argument rows omitted",
  ])
    assert(summary.includes(label));
  const out = join(scratch, "portable recipient.gfc");
  await button("Export .gfc");
  await chooseNative("Save", out);
  const data = await readFile(out, "utf8"),
    portable = JSON.parse(data);
  for (const old of [oldPath, oldCaption, oldSecret, oldExact, program]) {
    assert(!data.includes(old));
    assert(!summary.includes(old));
  }
  assert.deepEqual([...portable.review.fieldIds].sort(), [
    "--caption",
    "--config",
    "--secret-token",
  ]);
  assert.equal(portable.review.exactDropped, true);
  assert.equal(portable.program, "recipient-demo");
  await open(out);
  await waitFor("Review this profile");
  assert(await disabled());
  await assert.rejects(readFile(log), { code: "ENOENT" });
  await type(".path-box input", program);
  await assert.rejects(readFile(log), { code: "ENOENT" });
  await button("Inspect help");
  await waitForHelp();
  await waitFor("Skip --caption");
  assert(await disabled());
  assert(
    !(await script(
      "return [...document.querySelectorAll('.recipient-review button')].some(b=>b.textContent==='Skip --config')",
    )),
  );
  await button("Skip --caption");
  await waitFor("Value · Skipped");
  await type("[id='f---secret-token']", "recipient-replacement");
  await type("[id='f---config']", localConfig);
  assert(
    await script(
      "return [...document.querySelectorAll('.recipient-review button')].find(b=>b.textContent==='Use reviewed controls').disabled",
    ),
  );
  await cssClick("[title='Choose file for --config']");
  await chooseNative("Choose command config", localConfig);
  assert(await disabled());
  await button("Use reviewed controls");
  assert(!(await disabled()));
  await button("Run command");
  await waitFor(
    "REVIEW_OK recipient chosen.json caption=False replacement=True",
  );
  assert.equal(await readFile(log, "utf8"), "inspect\nrun\n");
  await button("Exact arguments");
  assert(await disabled());
  await type("[aria-label='Argument 1']", "--incorrect");
  await waitFor("Include this replacement in Exact arguments");
  assert(await disabled());
  await type("[aria-label='Argument 1']", "--config");
  await button("Use reviewed Exact arguments");
  await button("Run command");
  await waitFor(
    "REVIEW_OK recipient chosen.json caption=False replacement=True",
  );
  await list();
  const stale = join(scratch, "stale binding.gfc");
  await writeFile(
    stale,
    JSON.stringify({
      ...portable,
      review: { ...portable.review, fieldIds: ["--retired-field"] },
    }),
  );
  await open(stale);
  await waitFor("Field changed or unavailable");
  await type(".path-box input", program);
  await button("Inspect help");
  await waitForHelp();
  await waitFor("Restore the original field mapping");
  assert(await disabled());
  assert.equal(await readFile(log, "utf8"), "inspect\nrun\nrun\ninspect\n");
  await rm(join(library, "GFC-Recipient review sample.gfc"));
  await list();
  await waitFor("External edit");
  console.log(
    "PASS: private export, inert open, stale ID refusal, required picker replacement, optional skip and explicit Controls/Exact review with real output",
  );
}
