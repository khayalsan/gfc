import hashlib
import json
from pathlib import Path
import shutil
import tempfile
import unittest

import validation as v


class CandidateTests(unittest.TestCase):
    def setUp(self):
        self.temp = tempfile.TemporaryDirectory()
        self.addCleanup(self.temp.cleanup)
        self.root = Path(self.temp.name)

    def test_all_declarations_and_first_changelog_heading(self):
        files = ["package.json","package-lock.json","src-tauri/tauri.conf.json","src-tauri/Cargo.toml",
                 "src-tauri/Cargo.lock","CHANGELOG.md"]
        for name in files:
            dest = self.root/name
            dest.parent.mkdir(exist_ok=True,parents=True)
            shutil.copy(name,dest)
        version, notes = v.metadata(self.root)
        self.assertIn("- ",notes)
        for name in files:
            with self.subTest(name=name):
                dest = self.root/name
                original = dest.read_text()
                dest.write_text(original.replace(version,"99.8.7"))
                with self.assertRaises(ValueError): v.metadata(self.root)
                dest.write_text(original)

    def test_new_semantic_version(self):
        v.check_new_version("0.10.0",["unrelated","v0.9.0"])
        for version in ("0.9.0","0.8.1","0.09.1"):
            with self.assertRaises(ValueError): v.check_new_version(version,["v0.9.0"])

    def test_native_artifact_must_match_run_revision_and_attempt(self):
        run = {"event":"workflow_dispatch","conclusion":"success","head_repository":{"full_name":v.REPO},
               "head_branch":"main","head_sha":"abc","path":".github/workflows/windows-smoke.yml","run_attempt":2}
        asset = {"id":19,"name":"windows-x64-tested-123-2","expired":False}
        def api(path):
            if path == "actions/runs/123": return run
            self.assertEqual(path,"actions/runs/123/artifacts?name=windows-x64-tested-123-2&per_page=100")
            return {"artifacts":[asset],"total_count":1}
        self.assertEqual(v.identify_artifact("123","abc",api),19)
        with self.assertRaises(ValueError): v.identify_artifact("123","other",api)
        for obj,key,value in [(asset,"expired",True),(asset,"name","old"),(run,"event","pull_request"),
                              (run,"conclusion","failure"),(run,"head_repository",{"full_name":"other/repo"})]:
            original = obj[key]
            obj[key] = value
            with self.assertRaises(ValueError): v.identify_artifact("123","abc",api)
            obj[key] = original

    def test_installer_name_commit_version_and_digest(self):
        filename = "GFC_0.3.0_x64-setup.exe"
        (self.root/filename).write_bytes(b"fixture")
        manifest = {"file":filename,"version":"0.3.0","commit":"abc","sha256":hashlib.sha256(b"fixture").hexdigest()}
        def write(): (self.root/"manifest.json").write_text(json.dumps(manifest))
        write()
        self.assertEqual(v.tested_installer(self.root,"0.3.0","abc")[0].name,filename)
        for key,bad in [("file","../evil.exe"),("version","0.1.0"),("commit","other"),("sha256","0"*64)]:
            original = manifest[key]
            manifest[key] = bad
            write()
            with self.assertRaises(ValueError): v.tested_installer(self.root,"0.3.0","abc")
            manifest[key] = original
        write()
        (self.root/"extra.exe").touch()
        with self.assertRaises(ValueError): v.tested_installer(self.root,"0.3.0","abc")
