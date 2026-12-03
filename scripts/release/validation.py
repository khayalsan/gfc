"""Read-only validation for an unsigned Windows release candidate."""
import argparse
import hashlib
import json
import os
from pathlib import Path
import re
import subprocess
import tomllib

VERSION = re.compile(r"(0|[1-9][0-9]*)\.(0|[1-9][0-9]*)\.(0|[1-9][0-9]*)")
REPO = "khayalsan/gfc"


def require(condition, message):
    if not condition:
        raise ValueError(message)


def version_tuple(text):
    require(isinstance(text, str) and VERSION.fullmatch(text), "Expected major.minor.patch")
    return tuple(map(int, text.split(".")))


def read_json(path):
    return json.loads(path.read_text(encoding="utf-8"))


def metadata(root):
    version = read_json(root / "package.json")["version"]
    version_tuple(version)
    lock = read_json(root / "package-lock.json")
    crate = tomllib.loads((root / "src-tauri/Cargo.toml").read_text())["package"]
    crates = tomllib.loads((root / "src-tauri/Cargo.lock").read_text())["package"]
    locked = [c["version"] for c in crates if c["name"] == crate["name"] and "source" not in c]
    require(locked == [version] and all(v == version for v in (
        lock["version"], lock["packages"][""]["version"], crate["version"],
        read_json(root / "src-tauri/tauri.conf.json")["version"])), "Version declarations disagree")
    changelog = (root / "CHANGELOG.md").read_text(encoding="utf-8")
    headings = list(re.finditer(r"^## (.+?)\s*$", changelog, re.MULTILINE))
    require(headings and headings[0][1] == version and sum(h[1] == version for h in headings) == 1,
            "The first changelog section must match the version exactly once")
    notes = changelog[headings[0].end():headings[1].start() if len(headings) > 1 else None].strip()
    require(re.search(r"^- \S", notes, re.MULTILINE), "Add release notes for this version")
    return version, notes


def digest(path):
    with path.open("rb") as file:
        return hashlib.file_digest(file, "sha256").hexdigest()


def tested_installer(directory, version, sha):
    manifest = read_json(directory / "manifest.json")
    filename = f"GFC_{version}_x64-setup.exe"
    require(manifest["file"] == filename and manifest["commit"] == sha and manifest["version"] == version,
            "Tested artifact identity mismatch")
    asset = directory / filename
    require({p.name for p in directory.iterdir()} == {"manifest.json", filename} and asset.is_file() and not asset.is_symlink(),
            "Unexpected package contents")
    require(asset.stat().st_size > 0 and digest(asset) == manifest["sha256"], "Tested installer checksum mismatch")
    return asset, manifest["sha256"]


def check_new_version(version, tags):
    candidate = version_tuple(version)
    for tag in tags:
        if tag.startswith("v") and VERSION.fullmatch(tag[1:]):
            require(version_tuple(tag[1:]) < candidate, f"Candidate {version} must be newer than {tag}")


def identify_artifact(run_id, sha, api):
    require(re.fullmatch("[1-9][0-9]{0,19}", run_id), "Expected a numeric Windows smoke run ID")
    run = api(f"actions/runs/{run_id}")
    require(run["event"] == "workflow_dispatch" and run["conclusion"] == "success"
            and run["head_repository"]["full_name"] == REPO and run["head_branch"] == "main"
            and run["head_sha"] == sha and run["path"] == ".github/workflows/windows-smoke.yml",
            "Expected a successful manual Windows smoke run on main at this revision")
    name = f"windows-x64-tested-{run_id}-{int(run['run_attempt'])}"
    listing = api(f"actions/runs/{run_id}/artifacts?name={name}&per_page=100")
    require(listing["total_count"] == 1 and len(listing["artifacts"]) == 1, "Expected one tested installer artifact")
    artifact = listing["artifacts"][0]
    require(artifact["name"] == name and not artifact["expired"] and isinstance(artifact["id"], int)
            and artifact["id"] > 0, "Invalid or expired tested package")
    return artifact["id"]


def api(path):
    return json.loads(subprocess.check_output(["gh", "api", f"repos/{REPO}/{path}"], text=True))


def main():
    parser = argparse.ArgumentParser()
    parser.add_argument("--smoke-run", default="")
    parser.add_argument("--artifact", type=Path)
    args = parser.parse_args()
    version, notes = metadata(Path.cwd())
    tags = subprocess.check_output(["git", "tag", "--list", "v*"], text=True).splitlines()
    check_new_version(version, tags)
    sha = subprocess.check_output(["git", "rev-parse", "HEAD"], text=True).strip()
    if "GITHUB_SHA" in os.environ:
        require(os.environ["GITHUB_SHA"] == sha, "Unexpected checkout revision")
    if args.smoke_run:
        identifier = identify_artifact(args.smoke_run, sha, api)
        with open(os.environ["GITHUB_OUTPUT"], "a", encoding="utf-8") as output:
            print(f"artifact_id={identifier}", file=output)
    if args.artifact:
        asset, checksum = tested_installer(args.artifact, version, sha)
        report = f"Verified tested installer `{asset.name}`\n\nSHA-256 `{checksum}`"
    else:
        report = f"## GFC {version}\n\nRevision `{sha}`\n\n{notes}"
    print(report)
    if "GITHUB_STEP_SUMMARY" in os.environ:
        with open(os.environ["GITHUB_STEP_SUMMARY"], "a", encoding="utf-8") as summary:
            print(report, file=summary)


if __name__ == "__main__":
    main()
