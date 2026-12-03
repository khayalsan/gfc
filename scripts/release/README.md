# Validate a Windows release candidate

The manual **Validate Windows release candidate** workflow on `main` has read-only permissions. It compares the npm, Cargo and Tauri versions, requires release notes at the top of the changelog, and checks that the candidate is newer than the existing semantic version tags.

With the optional **smoke_run_id**, it checks a successful **Windows installer smoke** run on `main` at the same commit. It downloads that run attempt’s tested installer by immutable artifact ID and reports the verified SHA-256. Leave the input empty to check release metadata alone.

Run the local checks from the repository root with Python 3.11 or later.

```sh
python3 -m unittest discover -s scripts/release -v
python3 scripts/release/validation.py
```

For an extracted smoke artifact belonging to your exact checkout, append `--artifact <directory>` to the validation command. Tagged binaries and release publication are outside this workflow.
