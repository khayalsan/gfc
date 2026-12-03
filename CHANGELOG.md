# Changelog

## 0.7.0

- Show which populated inputs a shared profile omits and whether it drops Exact argument rows.
- Review replacements before running. File inputs use a local picker, optional fields can be explicitly skipped, and changed field mappings block Run.
- Read older profile documents with their original behavior. Copies that need recipient review use document version 3.

## 0.6.0

- Open an explicitly selected command config in Settings and return to the populated form.
- Distinguish ordinary file arguments from config documents. Typed, imported and stale paths require a fresh local selection before editing.

## 0.5.0

- Generate editable Settings forms from local JSON and TOML configs, with nested sections, search and deliberately added JSON fields.
- Use a selected local JSON Schema or a sibling schema association for descriptions, choices, scalar validation and suggested defaults.
- Preview exact edits before applying them. GFC preserves unrelated text and TOML comments, checks for external changes and verifies the written file.

## 0.4.0

- Store each saved profile as a versioned `.gfc` file and open the Profiles folder from the library.
- Open a profile directly into its stored form, including before the executable is installed. Save an external document to the library explicitly.
- Separate local defaults from portable exports. Mark sensitive fields as session-only and review the JSON before sharing.
- Open older JSON exports and migrate existing libraries with per-profile read-back verification and access to previous defaults.

## 0.3.0

- Add, correct, hide and restore generated controls, including config-file pickers and positional arguments.
- Save field settings and values in local and portable profiles. Existing profiles retain their exact arguments.
- Detect options documented in usage lines, Click-style choice lists and spaced option aliases.

## 0.2.0

- Inspect local executables and subcommands to generate editable controls from their help text.
- Preview structured arguments, override them one at a time and run with bounded output and execution time.
- Save local profiles and transfer them as versioned JSON files through native file dialogs.

## 0.1.0

- Initial Tauri and React TypeScript project.
