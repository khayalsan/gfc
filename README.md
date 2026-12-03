# GFC

GFC turns an installed command-line program into a local desktop form. Inspect a tool’s help, edit its arguments, preview the command and run it. Save frequently used combinations as profiles. Use the Settings workspace to edit a tool’s JSON or TOML configuration on disk.

![GFC running nproc with one processing unit excluded, showing the generated controls, argument preview and result](docs/command-studio.png)

## Run from source

Install Node.js 24, a current stable Rust toolchain and the system libraries for your platform. [Tauri desktop prerequisites](https://v2.tauri.app/start/prerequisites/)

```sh
git clone https://github.com/khayalsan/gfc.git
cd gfc
npm ci
npm run tauri dev
```

## Build a form

1. Enter an executable name from your desktop session’s `PATH`, or browse for its absolute path. On Windows, select an `.exe` file.
2. Click **Inspect help**. GFC runs the selected executable with `--help`. For a listed subcommand, select it and click **Inspect** to read its own help.
3. Fill in the generated controls. Common flags become switches, declared choices become menus, and value-taking options and positional arguments become fields. For example, on a system with GNU `wc`, choose **Word count**, inspect help, enable `--lines` and choose a text file for `FILE`.
4. Review **Argument preview** and click **Run command**. The console displays standard output, standard error, elapsed time and exit status.

In **Controls → Edit fields**, each row shows whether it was inferred, edited or added. Edit the argument spelling, control type, choices or value syntax. For an undocumented config option, click **Add field**, enter its spelling (for example, `--config`), select **Config file path** and apply it. Click **Done editing** to fill in the form. Hide a field to omit it from generated arguments. Return to the editor to show it again, reset a correction or remove an added field.

Help formats vary. **Help text** shows the source used for inference. **Exact arguments** lets you specify the full argument order after the selected subcommands, repeat flags, enter empty values and express syntax the form missed. Enter one argument per row, including any spaces it contains. Path and config options pass a filename to the selected program. The program reads its own configuration.

For a config argument such as `--config`, choose a JSON or TOML file and click **Edit config** to open it in Settings. **Back to command** restores the form. A typed or imported path needs a local picker selection. GFC also asks you to choose again if the selected file changed outside the app. Pick **File path** in the field editor for ordinary data, or **Config file path** to explicitly enable this handoff.

## Edit a tool’s settings

1. Choose **Settings → Open config** and select a local JSON object or TOML document. GFC groups scalar values by section. Strings become text fields, numbers become numeric inputs, and booleans become switches. Use **Find a setting** to filter by name or description.
2. A root `$schema` such as `"./schema.json"` can name a JSON schema beside the config. Use **Choose local schema** for a different location or a config with an online schema URL. Schema lookup stays on your machine. Without an applicable schema, the form shows the values already in the file. Other supported keys may exist.
3. Edit the values you want to change. Under **Available fields**, schema defaults are suggestions. **Set value** deliberately adds a missing JSON scalar. In inferred JSON, **Add field** adds a named scalar to an existing object. TOML supports changes to existing scalar values and displays available schema fields as guidance.
4. Choose **Preview changes** to see the exact text substitutions. Opening, editing the form, and previewing leave the file untouched. **Apply changes** writes the reviewed version and reads it back. If the file changes on disk, discard the pending edits and reopen it.

GFC reads common scalar declarations from Draft 7 and 2020-12 schemas, including document-local JSON Pointer references, choices, descriptions, number ranges and defaults. Validation covers supported scalar constraints. Tool-specific rules and complex schema conditions can require validation by the tool itself. Arrays, TOML dates and other unsupported values remain in their original form. Applying an edit preserves unrelated bytes, including TOML comments, line endings and JSON formatting.

Choose regular UTF-8 files up to 512 KiB. GFC caps nesting, form size and pending edits. Link targets, read-only files and files whose access metadata cannot be safely retained can prevent Apply. Config values and previews stay in this workspace. Settings are separate from saved command profiles.

## Reuse a command

**Save profile** writes a versioned JSON `.gfc` document in GFC’s app-data **Profiles** folder. The document holds the CLI, subcommands, field definitions, edits and enabled flags. To retain reviewed text, file values or exact arguments on this machine, select the checkbox when saving. Local documents are plain text. Fields marked **Secret (session only)** and recognized credential fields omit their values. Exact rows containing a recognized sensitive argument, or belonging to a form with a secret field, are omitted on save. Review free text and exact rows yourself before opting in.

**Saved profiles** reads that folder from disk. Choose **Open Profiles Folder** to manage the files in your file manager. The library refreshes when you return. If another editor changes an open file, reopen it to review the changes before saving. A second profile with the same destination filename needs a different name.

### Open and share documents

Open a `.gfc` from your file manager on a desktop with the GFC association installed, or choose **Saved profiles → Open document**. The stored form opens immediately, including when its CLI is missing. Opening reads the document. **Inspect help** and **Run command** each require a separate action. Choose **Save to Library** to keep an external document in your Profiles folder.

For another machine, use **Export** on a library row and review the JSON before choosing **Export .gfc**. The portable copy uses the executable’s basename and keeps field structure, edits and enabled flags. Executable directories, file and free-text values, exact argument rows and free-form help text are omitted. An optional checkbox includes reviewed identifier-like menu choices and their saved defaults. Check profile names, option names and menu labels for private information. The recipient selects the matching installed CLI and any local files.

### Review a shared command

The export preview lists omitted active inputs by name and type, including values removed when the sender saved a private library copy. Documents that need this review use format version 3. Their review record contains field IDs and an Exact-rows indicator. Older clients reject that document version. Version 1 JSON and version 2 documents continue to open, with no assumptions about why an old field is blank.

On the receiving machine, open the document and select the installed CLI. **Inspect help** is an explicit action that runs the CLI with `--help`. Fill the missing controls and use the chooser for omitted file or config paths. **Skip** is available only for a matching optional field. Optionality comes from a bracketed synopsis item or the field editor’s explicit marking. Unknown requirements need a replacement.

Review the argument preview, then choose **Use reviewed controls**. If Exact rows were dropped, you can instead rebuild them in **Exact arguments** and choose **Use reviewed Exact arguments**. The rebuilt rows must include the replacements in their generated spelling. Changing the arguments requires fresh review. **Run command** is a separate action. An unavailable or changed field binding blocks Run until the mapping is restored or you build a new command. Binding a stored form to an executable without inspecting help and editing parent-command options independently of a subcommand are planned follow-ons.

### Upgrade an older library

GFC opens version 1 `.json` exports through **Open document** and displays their exact arguments. On first launch after upgrading, GFC also migrates profiles from its previous local store. It verifies each new document by reading it back before marking that entry migrated. The original store stays on the device. Choose **Review previous defaults** on a migrated row to recover its original arguments in memory, inspect its CLI if needed, and explicitly save the defaults you want to keep. The library lists problems with individual files or legacy entries. Each document can be up to 256 KiB.

## Execution limits

Inspect and run only programs you trust. Both actions start a real local process with your user permissions. GFC passes an argument array directly to the executable and renders its help and output as text. Standard input is closed. Inspection has a five-second deadline and runs have a thirty-second deadline. Each stream retains up to 64 KiB. The console marks truncation and timeouts.

## Build and verify

```sh
npm test
cargo test --locked --manifest-path src-tauri/Cargo.toml
npm run tauri build -- --debug --no-bundle
```

On Linux with WebKitWebDriver, Python 3, GNU coreutils and a display, run the desktop smoke test against the built binary. It exercises real local commands, native startup and subsequent file opens, profile persistence, external edits and migration across restarts.

```sh
npm run test:desktop -- src-tauri/target/debug/gfc
```

For a headless machine with Xvfb, prefix the last command with `xvfb-run -a dbus-run-session --`. Supply the corresponding binary path if you set `CARGO_TARGET_DIR`. Set `GFC_DESKTOP_DEB` to the path of a locally built Debian package to check filename recognition and the packaged association through GIO. Set `GFC_X11_DIALOG_TEST=1` on an English-language X11 test desktop with xdotool and Thunar configured as its file manager to also exercise native open, export, folder browsing and Settings. The Settings check uses a disposable copy of GFC’s own Tauri config with the matching schema from the locked Tauri CLI, plus an independent prompt-style TOML fixture. It checks read-only preview, exact read-back, validation and stale writes.

The Windows installer smoke script covers cold and warm file association and offline form restoration. It requires an interactive Windows desktop to verify the installed behavior. [Windows test instructions](tests/windows/README.md)

See the [changelog](CHANGELOG.md) for version history.
