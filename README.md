# GFC

GFC turns an installed command-line program into a local desktop form. Inspect a tool’s help, edit its arguments, preview the command and run it. Save frequently used combinations as profiles.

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

In **Controls → Edit fields**, each row shows whether it was inferred, edited or added. Edit the argument spelling, control type, choices or value syntax. For an undocumented config option, click **Add field**, enter its spelling (for example, `--config`), select **File or config path** and apply it. Click **Done editing** to fill in the form. Hide a field to omit it from generated arguments. Return to the editor to show it again, reset a correction or remove an added field.

Help formats vary. **Help text** shows the source used for inference. **Exact arguments** lets you specify the full argument order after the selected subcommands, repeat flags, enter empty values and express syntax the form missed. Enter one argument per row, including any spaces it contains. Path and config options pass a filename to the selected program. The program reads its own configuration.

## Reuse a command

Choose **Save profile** to keep the program name, subcommand path and argument values on this device. Open it from **Saved profiles**, inspect the executable, then run. Profiles reopen in **Exact arguments** to preserve ordering and empty values. After inspection, choose **Controls** to revisit your saved field changes and form values. Profiles created with GFC 0.2 continue to open with their original argument lists.

Use **Export** on a saved profile or **Import profile** in the library to transfer a versioned JSON file. On another machine, install the executable and adjust machine-specific paths. Profiles contain the argument values you save in plain text. Each profile runs inside GFC.

## Execution limits

Inspect and run only programs you trust. Both actions start a real local process with your user permissions. GFC passes an argument array directly to the executable and renders its help and output as text. Standard input is closed. Inspection has a five-second deadline and runs have a thirty-second deadline. Each stream retains up to 64 KiB. The console marks truncation and timeouts.

## Build and verify

```sh
npm test
cargo test --locked --manifest-path src-tauri/Cargo.toml
npm run tauri build -- --debug --no-bundle
```

On Linux with WebKitWebDriver, Python 3, GNU coreutils and a display, run the desktop smoke test against the built binary. It exercises real local commands and profile persistence across an app restart.

```sh
npm run test:desktop -- src-tauri/target/debug/gfc
```

For a headless machine with Xvfb, prefix the last command with `xvfb-run -a dbus-run-session --`. Supply the corresponding binary path if you set `CARGO_TARGET_DIR`.

See the [changelog](CHANGELOG.md) for version history.
