"""Exercise publication gates without network, signing material or real packages."""
import base64
import json
import os
from pathlib import Path
import struct
import subprocess
import tempfile
import unittest
from unittest.mock import patch
from zipfile import ZipFile

import android_credentials
import release
import verify_android as android


class Release(unittest.TestCase):
    def setUp(self):
        temp = tempfile.TemporaryDirectory()
        self.addCleanup(temp.cleanup)
        self.root = Path(temp.name)
        self.out = self.root / "publish"
        for platform in release.PACKAGES:
            directory = self.root / f"stage-{platform}"
            directory.mkdir()
            for pattern in release.PACKAGES[platform]:
                name = Path(pattern.format(version="1.2.3")).name
                name = name.replace("*_", "Paperwren_1.2.3_", 1)
                name = name.replace("*.msi", "en-US.msi").replace("*.x86", "Paperwren-1.2.3-1.x86")
                (directory / name).write_bytes(b"fixture")
                if platform != "android":
                    (directory / (name + ".sig")).write_bytes(b"signature")
            self.manifest(platform)

    def manifest(self, platform, commit="revision"):
        directory = self.root / f"stage-{platform}"
        _, inventory = release.inventory(directory, platform, "1.2.3", commit, flat=True)
        (directory / "manifest.json").write_text(json.dumps(inventory))

    def prepare(self):
        with patch.object(release, "verify_signature", return_value="checked"):
            self.checked = release.prepare(self.root, self.out, "1.2.3", "revision", "org/app", "key", "1234")

    def publish(self):
        return release.publish(self.out, "1.2.3", "revision", "org/app", self.checked)

    def test_source_versions_must_agree(self):
        cargo = self.root / "src-tauri"
        cargo.mkdir()
        package = {"version": "1.2.3"}
        (self.root / "package.json").write_text(json.dumps(package))
        (cargo / "tauri.conf.json").write_text(json.dumps(package))
        (cargo / "Cargo.toml").write_text('[package]\nversion = "1.2.3"')
        lock = cargo / "Cargo.lock"
        lock.write_text('[[package]]\nname = "paperwren"\nversion = "1.2.3"')
        npm = self.root / "package-lock.json"
        npm.write_text(json.dumps({**package, "packages": {"": {"version": "0.0.1"}}}))
        with self.assertRaisesRegex(ValueError, "package-lock.json root"):
            release.validate_version(self.root, "1.2.3")
        npm.write_text(json.dumps({**package, "packages": {"": package}}))
        release.validate_version(self.root, "1.2.3")
        lock.write_text('[[package]]\nname = "paperwren"\nversion = "1.2.4"')
        with self.assertRaisesRegex(ValueError, "Cargo.lock"):
            release.validate_version(self.root, "1.2.3")

    def test_single_merged_feed(self):
        self.prepare()
        feed = json.loads((self.out / "latest.json").read_text())
        self.assertEqual(feed["version"], "1.2.3")
        self.assertEqual(set(feed["platforms"]), {
            "windows-x86_64", "windows-x86_64-msi", "windows-x86_64-nsis",
            "darwin-x86_64", "darwin-aarch64", "linux-x86_64", "linux-x86_64-appimage",
            "linux-x86_64-rpm", "linux-x86_64-deb",
        })
        for item in feed["platforms"].values():
            self.assertEqual(item["signature"], "checked")
            self.assertTrue(item["url"].startswith("https://github.com/org/app/releases/download/v1.2.3/"))
            self.assertTrue((self.out / item["url"].split("/")[-1]).is_file())
        self.assertFalse(list(self.out.glob("*.aab")))
        self.assertEqual(len(list(self.out.glob("*.apk"))), 2)

    def test_every_platform_required(self):
        for platform in release.PACKAGES:
            with self.subTest(platform=platform):
                directory = self.root / f"stage-{platform}"
                directory.rename(self.root / "missing")
                self.out = self.root / f"attempt-{platform}"
                with self.assertRaises(ValueError):
                    self.prepare()
                (self.root / "missing").rename(directory)

    def test_rejects_mixed_revisions(self):
        self.manifest("linux", "other")
        with self.assertRaisesRegex(ValueError, "Stale source"):
            self.prepare()

    def test_rejects_unknown_staging_job(self):
        (self.root / "stage-android-other").mkdir()
        with self.assertRaisesRegex(ValueError, "matrix"):
            self.prepare()

    def test_rejects_changed_package(self):
        next(self.root.glob("stage-android/*.apk")).write_bytes(b"different")
        with self.assertRaisesRegex(ValueError, "changed package"):
            self.prepare()

    def test_rejects_missing_signature(self):
        next(self.root.glob("stage-windows/*.sig")).unlink()
        with self.assertRaisesRegex(ValueError, "Missing"):
            self.prepare()

    def test_rejects_wrong_signed_version(self):
        package = next(self.root.glob("stage-macos/*.gz"))
        signature = base64.b64encode(b"comment\nsignature\ntrusted comment: file:x\tversion:0.0.1\n")
        package.with_name(package.name + ".sig").write_bytes(signature)
        with patch.object(release, "run"), self.assertRaisesRegex(ValueError, "Wrong signed version"):
            release.verify_signature(package, "a2V5", "1.2.3")

    def test_resume_must_match_revision(self):
        draft = {"target_commitish": "revision", "draft": True}
        self.assertEqual(release.release_mode(None, "revision", ""), "create")
        self.assertEqual(release.release_mode(draft, "revision", "revision"), "resume")
        for sha, resume in (("revision", ""), ("revision", "other"), ("other", "other")):
            with self.assertRaises(ValueError):
                release.release_mode(draft, sha, resume)
        draft["draft"] = False
        self.assertEqual(release.release_mode(draft, "revision", "revision"), "published")
        with self.assertRaisesRegex(ValueError, "prerelease"):
            release.release_mode(dict(draft, prerelease=True), "revision", "revision")

    def test_rejects_renamed_and_ambiguous_signatures(self):
        package = next(self.root.glob("stage-macos/*.gz"))
        def check(fields):
            comment = f"comment\nsignature\ntrusted comment: timestamp:101\t{fields}\n"
            package.with_name(package.name + ".sig").write_bytes(base64.b64encode(comment.encode()))
            with patch.object(release, "run"):
                release.verify_signature(package, "a2V5", "1.2.3")
        good = f"file:{package.name}\tversion:1.2.3"
        check(good)
        with self.assertRaisesRegex(ValueError, "Wrong signed file"):
            check("file:renamed\tversion:1.2.3")
        with self.assertRaisesRegex(ValueError, "Wrong signed version"):
            check("version:0.0.1\t" + good)

    def test_only_resume_from_original_release_run(self):
        self.prepare()
        draft = {"draft": True, "target_commitish": "revision", "assets": []}
        source = {"head_repository": {"full_name": "org/app"}, "head_branch": "main", "head_sha": "revision",
                  "path": ".github/workflows/release.yml", "event": "workflow_dispatch"}
        def original():
            manifest = (self.out / "build.json").read_text()
            with patch.object(release, "find_release", return_value=draft), \
                    patch.object(release, "run", side_effect=[manifest, json.dumps(source), "parent"]):
                return release.reviewed_run("org/app", "1.2.3", "revision", "revision")
        self.assertEqual(original(), "")
        draft["assets"].append({"id": 123, "name": "build.json", "state": "uploaded"})
        self.assertEqual(original(), "1234")
        source["head_sha"] = "parent"
        self.assertEqual(original(), "1234")
        source["head_sha"] = "other"
        with self.assertRaisesRegex(ValueError, "another revision"):
            original()
        source["event"] = "pull_request"
        with self.assertRaisesRegex(ValueError, "Untrusted staging run"):
            original()

    def test_completed_draft_or_publication_cannot_be_replaced_by_a_rebuild(self):
        self.prepare()
        assets = [{"name": p.name, "state": "uploaded", "size": p.stat().st_size,
                   "digest": release.digest(p),
                   "browser_download_url": f"https://github.com/org/app/releases/download/v1.2.3/{p.name}"}
                  for p in self.out.iterdir()]
        existing = {"draft": False, "prerelease": False, "target_commitish": "revision",
                    "tag_name": "v1.2.3", "assets": assets}
        with patch.dict(os.environ, RESUME_SHA="revision", DRAFT="false"), \
                patch.object(release, "find_release", return_value=existing), \
                patch.object(release, "run", return_value="revision refs/tags/v1.2.3") as command:
            self.assertTrue(self.publish())
            next(a for a in assets if a["name"] == "build.json")["digest"] = "changed on remote"
            for draft in (False, True):
                existing["draft"] = draft
                with self.assertRaisesRegex(ValueError, "integrity"):
                    self.publish()
            self.assertTrue(all(call.args[0] == "git" for call in command.call_args_list))

    def test_local_upload_set_must_match_verified_manifest(self):
        self.prepare()
        feed = self.out / "latest.json"
        with patch.dict(os.environ, DRAFT="false"), patch.object(release, "run") as command:
            feed.write_bytes(b"changed")
            with self.assertRaisesRegex(ValueError, "integrity"):
                self.publish()
            feed.unlink()
            with self.assertRaisesRegex(ValueError, "file list"):
                self.publish()
            (self.out / "build.json").write_bytes(b"different play build")
            with self.assertRaisesRegex(ValueError, "integrity"):
                self.publish()
            command.assert_not_called()

    def test_bad_upload_leaves_draft_unlocked_and_retry_replaces_only_that_asset(self):
        self.prepare()
        existing = {"id": 100, "draft": True, "prerelease": False, "target_commitish": "revision",
                    "tag_name": "v1.2.3", "assets": []}
        uploads = []

        def command(*args):
            if args[0] == "git":
                return ""
            if args[2:4] == ("-X", "POST"):
                file = args[args.index("--input") + 1]
                uploads.append(file.name)
                existing["assets"].append({"id": len(uploads), "name": file.name, "state": "uploaded",
                                           "size": file.stat().st_size,
                                           "digest": "bad" if len(uploads) == 1 else release.digest(file)})
            elif args[2:4] == ("-X", "DELETE"):
                self.assertEqual(args[4], "repos/org/app/releases/assets/1")
                existing["assets"].pop(0)
            else:
                self.assertEqual(args[2:], ("repos/org/app/releases/100",))
            return json.dumps(existing)

        with patch.dict(os.environ, RESUME_SHA="revision", DRAFT="true"), \
                patch.object(release, "find_release", return_value=existing), \
                patch.object(release, "run", side_effect=command):
            with self.assertRaisesRegex(ValueError, "integrity"):
                self.publish()
            self.assertNotIn("build.json", uploads)
            sent = len(uploads)
            self.assertFalse(self.publish())
            self.assertEqual(uploads[sent:], [uploads[0], "build.json"])

    def test_draft_completes_last_then_publishes_once_without_replacing_artifacts(self):
        self.prepare()
        existing = {"id": 100, "draft": True, "prerelease": False, "target_commitish": "revision",
                    "tag_name": "v1.2.3", "assets": []}
        uploads = []
        published = []

        def command(*args):
            if args[0] == "git":
                return "" if existing["draft"] else "revision refs/tags/v1.2.3"
            self.assertEqual(args[:2], ("gh", "api"))
            if args[2:4] == ("-X", "POST"):
                path = args[args.index("--input") + 1]
                uploads.append(path.name)
                existing["assets"].append({"name": path.name, "size": path.stat().st_size,
                                           "digest": release.digest(path), "state": "uploaded"})
            elif args[2:4] == ("-X", "PATCH"):
                self.assertEqual(uploads[-1], "build.json")
                self.assertEqual(set(uploads), {file.name for file in self.out.iterdir()})
                published.append(True)
                existing["draft"] = False
                for asset in existing["assets"]:
                    asset["browser_download_url"] = (
                        "https://github.com/org/app/releases/download/v1.2.3/" + asset["name"])
            else:
                self.assertEqual(args[2:], ("repos/org/app/releases/100",))
            return json.dumps(existing)

        with patch.dict(os.environ, RESUME_SHA="revision", DRAFT="true"), \
                patch.object(release, "find_release", return_value=existing), \
                patch.object(release, "run", side_effect=command):
            self.assertFalse(self.publish())
            self.assertFalse(published)
            self.assertEqual(uploads[-1], "build.json")
            os.environ["DRAFT"] = "false"
            for _ in range(2):
                self.assertTrue(self.publish())
            self.assertEqual(len(published), 1)
            self.assertEqual(len(uploads), len(set(uploads)))

    def test_incomplete_or_corrupt_upload_blocks_publication(self):
        asset = {"name": "latest.json", "digest": "sha256:1", "state": "uploaded", "size": 25}
        draft = {"draft": True, "assets": [asset]}
        expected = {"latest.json": "sha256:1"}
        release.check_assets(draft, expected, "org/app")
        for mismatch in ([], [dict(asset, digest="bad")], [dict(asset, state="starter")], [dict(asset, size=0)]):
            with self.assertRaises(ValueError):
                release.check_assets(dict(draft, assets=mismatch), expected, "org/app")


class Android(unittest.TestCase):
    camera = "uses-permission: name='android.permission.CAMERA'\n"
    camera_xml = '<uses-permission android:name="android.permission.CAMERA"/>'
    badging = ("package: name='app.paperwren.docs' versionCode='1002003' versionName='1.2.3'\n"
               "targetSdkVersion:'36'\n" + camera +
               "  uses-feature-not-required: name='android.hardware.camera'\n"
               "  uses-feature-not-required: name='android.hardware.camera.autofocus'\n")
    xml = ('<manifest xmlns:android="http://schemas.android.com/apk/res/android" '
           'package="app.paperwren.docs" android:versionName="1.2.3" android:versionCode="1002003">'
           '<uses-sdk android:targetSdkVersion="36"/>' + camera_xml +
           '<uses-feature android:name="android.hardware.camera" android:required="false"/>'
           '<uses-feature android:name="android.hardware.camera.autofocus" android:required="false"/>'
           '</manifest>')

    def test_signing_requires_complete_credentials_before_writing(self):
        env = {"ANDROID_SIGNER_SHA256": "ab" * 32, "ANDROID_KEYSTORE_BASE64": "YWJj",
               "ANDROID_KEY_ALIAS": "alias", "ANDROID_KEYSTORE_PASSWORD": " x\\y\nø"}
        with tempfile.TemporaryDirectory() as tmp:
            store = Path(tmp, "test.p12")
            props = Path(tmp, "keystore.properties")
            for missing in env:
                with self.assertRaises(ValueError):
                    android_credentials.write_signing_files({**env, missing: ""}, store, props)
                self.assertFalse(store.exists() or props.exists())
            android_credentials.write_signing_files(env, store, props)
            self.assertEqual(store.read_bytes(), b"abc")
            fields = dict(line.split("=", 1) for line in props.read_text().splitlines())
            self.assertEqual(fields["keyPassword"], fields["storePassword"])
            self.assertEqual(fields["keyPassword"], r"\u0020\u0078\u005c\u0079\u000a\u00f8")

    def test_badging(self):
        internal = f"uses-permission: name='{android.PERMISSION}'\n"
        android.check_apk(self.badging, "1.2.3")
        android.check_apk(self.badging + internal, "1.2.3")
        for value in (self.badging.replace("docs", "other"), self.badging.replace("36", "35"),
                      self.badging.replace("1002003", "2"), self.badging.replace("1.2.3", "1.2.4"),
                      self.badging.replace(self.camera, ""), self.badging + self.camera,
                      self.badging.replace(self.camera, internal), self.badging + internal * 2,
                      self.badging.replace("uses-permission:", "uses-implied-permission:"),
                      self.badging.replace("CAMERA'", "CAMERA' maxSdkVersion='30'"),
                      self.badging.replace("CAMERA'", "CAMERA' name='android.permission.INTERNET'"),
                      self.badging + "uses-permission: name='android.permission.RECORD_AUDIO'",
                      self.badging + "uses-permission-sdk-23: name='android.permission.INTERNET'",
                      self.badging.replace("uses-feature-not-required:", "uses-feature:", 1),
                      self.badging.replace(".autofocus", ".any"),
                      self.badging + "uses-permission: malformed", ""):
            with self.subTest(badging=value), self.assertRaises(ValueError):
                android.check_apk(value, "1.2.3")

    def test_rebuilt_for_play_has_the_next_code_and_no_other(self):
        rebuilt = self.badging.replace("1002003", "1002004")
        with patch.dict(os.environ, {"PLAY_REBUILD": "1"}):
            android.check_apk(rebuilt, "1.2.3")
            with self.assertRaises(ValueError):
                android.check_apk(self.badging, "1.2.3")
        with patch.dict(os.environ, {"PLAY_REBUILD": "0"}):
            android.check_apk(self.badging, "1.2.3")
            with self.assertRaises(ValueError):
                android.check_apk(rebuilt, "1.2.3")

    def test_bundle_manifest_too(self):
        internal = f'<uses-permission android:name="{android.PERMISSION}"/>'
        android.check_aab(self.xml, "1.2.3")
        android.check_aab(self.xml.replace("</manifest>", internal + "</manifest>"), "1.2.3")
        for permission in ("", internal, self.camera_xml * 2, self.camera_xml + internal * 2,
                           self.camera_xml.replace("uses-permission", "uses-permission-sdk-23"),
                           self.camera_xml.replace("/>", ' android:maxSdkVersion="30"/>'),
                           self.camera_xml.replace("android:name", "name"),
                           self.camera_xml + '<uses-permission/>',
                           self.camera_xml + '<uses-permission android:name="android.permission.RECORD_AUDIO"/>',
                           self.camera_xml + '<uses-permission-sdk-23 android:name="android.permission.INTERNET"/>'):
            with self.subTest(permission=permission), self.assertRaises(ValueError):
                android.check_aab(self.xml.replace(self.camera_xml, permission), "1.2.3")
        for xml in (self.xml.replace('android:required="false"', 'android:required="true"', 1),
                    self.xml.replace('android:required="false"', ''),
                    self.xml.replace(".autofocus", ".any")):
            with self.subTest(xml=xml), self.assertRaises(ValueError):
                android.check_aab(xml, "1.2.3")

    def test_bundle_requires_an_unambiguous_sdk_and_version(self):
        sdk = '<uses-sdk android:targetSdkVersion="36"/>'
        for xml in (self.xml.replace(sdk, ""), self.xml.replace(sdk, sdk * 2),
                    self.xml.replace(sdk, "<uses-sdk/>"),
                    self.xml.replace('android:versionCode="1002003"', "")):
            with self.assertRaises(ValueError):
                android.check_aab(xml, "1.2.3")

    def test_no_unchecked_feature_manifest(self):
        with tempfile.TemporaryDirectory() as directory:
            path = Path(directory, "app.aab")
            with ZipFile(path, "w") as archive:
                archive.writestr("base/manifest/AndroidManifest.xml", self.xml)
            android.check_modules(path)
            with ZipFile(path, "a") as archive:
                archive.writestr("extra/manifest/AndroidManifest.xml", self.xml)
            with self.assertRaisesRegex(ValueError, "modules"):
                android.check_modules(path)

    def test_wrong_machine_and_unrelated_library_do_not_count_as_arm64(self):
        elf = bytearray(120)
        elf[:6] = b"\x7fELF\x02\x01"
        struct.pack_into("<HH", elf, 16, 3, 62)  # Shared x86_64
        struct.pack_into("<Q", elf, 32, 64)
        struct.pack_into("<HH", elf, 54, 56, 1)
        struct.pack_into("<I", elf, 64, 1)
        struct.pack_into("<Q", elf, 112, 16384)
        with tempfile.TemporaryDirectory() as directory:
            path = Path(directory, "app.aab")
            def reject(file, reason):
                with ZipFile(path, "w") as archive:
                    archive.writestr(f"base/lib/arm64-v8a/{file}", elf)
                result = subprocess.run(["node", "scripts/verify-android-release.mjs", path, path, path],
                                        capture_output=True, text=True)
                self.assertNotEqual(result.returncode, 0)
                self.assertIn(reason, result.stderr)
            reject("libpaperwren_lib.so", "Unexpected ABI")
            struct.pack_into("<H", elf, 18, 183)
            reject("other.so", "no Paperwren library for arm64-v8a")
            struct.pack_into("<Q", elf, 112, 16385)
            reject("libpaperwren_lib.so", "Invalid PT_LOAD alignment")
            struct.pack_into("<Q", elf, 112, 16384)
            struct.pack_into("<Q", elf, 72, 4096)
            reject("libpaperwren_lib.so", "Invalid PT_LOAD alignment")
            struct.pack_into("<H", elf, 56, 2)
            reject("libpaperwren_lib.so", "Invalid ELF program header table")

    def test_signer_is_mandatory_and_unique(self):
        expected = "aa" * 32
        android.signer([":".join(["AA"] * 32)], expected)
        for signers in ([], ["bb" * 32], [expected, expected]):
            with self.assertRaises(ValueError):
                android.signer(signers, expected)
        with self.assertRaises(ValueError):
            android.signer([expected], "")

    def test_apk_signer_labels(self):
        expected = "aa" * 32
        old = f"Signer #1 certificate SHA-256 digest: {expected}"
        current = f"V2 Signer: certificate SHA-256 digest: {expected}"
        for info in (old, current):
            android.check_apk_signer(info, expected)
        for info in ("", current + "\n" + old, current.replace("V2", "Unknown"),
                     current.replace(expected, "bb" * 32), "certificate SHA-256 digest: " + expected):
            with self.assertRaises(ValueError):
                android.check_apk_signer(info, expected)

    def test_missing_tools_block_signoff(self):
        with tempfile.TemporaryDirectory() as home:
            Path(home, "build-tools").mkdir()
            with self.assertRaises(FileNotFoundError):
                android.sdk_tool(home, "aapt2")
            Path(home, "build-tools", "36.0.0").mkdir()
            for tool in ("aapt2", "zipalign", "apksigner"):
                with self.assertRaises(FileNotFoundError):
                    android.sdk_tool(home, tool)
