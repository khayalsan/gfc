# Windows installer smoke check

The Windows installer workflow starts only through manual dispatch. It builds an unsigned x64 NSIS installer with the locked dependencies, installs that file in a disposable user session, and drives the installed GFC window through Windows UI Automation. The fixture reads a unique token from a config filename containing spaces. Its output must appear in the console before and after an app restart. The check then opens an external copy of the profile through its registered Windows association, first with GFC running and then with it closed. It checks the offline form, saved config value, disabled Run button and library file count.

The workflow uploads the tested installer and a manifest containing its SHA-256, version and commit. The installer is hashed before installation and again after the desktop check. Build output, the smoke transcript and a UI tree on desktop-test failure are retained as separate diagnostic artifacts.

## Reproduce on a disposable Windows x64 desktop

Use a fresh interactive account with Rust MSVC, Visual Studio C++ build tools, Node 24 and WebView2 installed. The test installs and uninstalls GFC, writes to the clipboard and uses a temporary WebView2 data directory. Close any other GFC instances first.

```powershell
npm ci
npm test
cargo test --locked --manifest-path src-tauri/Cargo.toml
rustc --edition=2024 --target x86_64-pc-windows-msvc tests/windows/fixture.rs -o "$env:TEMP/gfc-fixture.exe"
npm run tauri build -- --ci --no-sign --bundles nsis --target x86_64-pc-windows-msvc -- --locked
$setup = @(Get-ChildItem src-tauri/target/x86_64-pc-windows-msvc/release/bundle/nsis/*-setup.exe)
if ($setup.Count -ne 1) { throw "Expected one installer" }
powershell.exe -NoProfile -STA -File tests/windows/smoke.ps1 -Installer $setup[0].FullName -Fixture "$env:TEMP/gfc-fixture.exe" -LogDirectory smoke-logs
```

Use the target directory you configured if it differs from the default. A passing native run is required to establish installer behavior, UI Automation accessibility and profile persistence on Windows.
