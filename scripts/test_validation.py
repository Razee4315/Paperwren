"""Small regression cases for the CI checks themselves."""
import json
from pathlib import Path
import re
import shutil
import subprocess
import tempfile
import unittest
from zipfile import ZipFile

import browser_timings
import emulator_state as emulator


class Emulator(unittest.TestCase):
    def walk(self, tmp, flag, result):
        # Never call the SDK even through timeout. Advance the wait loop
        # without a real emulator or the first-boot delay.
        harness = r"""
        filter=$1
        outcome=$2
        RUNNER_TEMP=$3
        timeout() { shift; "$@"; }
        sleep() { SECONDS=$((SECONDS + 61)); }
        adb() {
            case "$*" in
                "shell cmd package list packages -U app.paperwren.docs") echo "package:app.paperwren.docs uid:10167" ;;
                "shell pidof app.paperwren.docs") echo 4242 ;;
                "shell am start -W "*) echo "Status: ok" ;;
                "shell dumpsys activity activities")
                    if [[ "$outcome" == "caller" ]]; then
                        echo "mResumedActivity: ActivityRecord{abc u0 com.android.settings/.Settings t34}"
                    else
                        echo "mResumedActivity: ActivityRecord{abc u0 app.paperwren.docs/.MainActivity t34}"
                    fi ;;
                "shell dumpsys window"|"shell dumpsys window displays")
                    if [[ "$outcome" == "caller" ]]; then
                        echo "mCurrentFocus=Window{fea u0 com.android.settings/.Settings}"
                    elif [[ "$outcome" == "overlay" ]]; then
                        echo "mCurrentFocus=Window{fea u0 NotificationShade}"
                    else
                        echo "mCurrentFocus=Window{fea u0 app.paperwren.docs/app.paperwren.docs.MainActivity}"
                    fi ;;
                "exec-out cat /sdcard/pw-test-ui.xml")
                    if [[ "$outcome" == "timeout" ]]; then
                        echo '<node package="app.paperwren.docs" text="stuck"><node package="other" text="hidden"/></node>'
                    else
                        echo '<node package="app.paperwren.docs" text="newer WebView"/>'
                    fi ;;
                "exec-out screencap -p") echo "mock image" ;;
                "shell getprop ro.build.version.sdk")
                    if [[ "$outcome" == session-* ]]; then echo 31; else echo 30; fi ;;
                "shell uiautomator runtest "*)
                    [[ "$*" == *" /system/framework/android.test.base.jar -c paperwren.ci.ScreenReader -s" ]] || return 1
                    for i in {1..100}; do
                        [[ -e "$TMP/stop" ]] && break
                        command sleep 0.05
                    done ;;
                "shell touch /data/local/tmp/pw-ui.stop") touch "$TMP/stop" ;;
                "shell cd /data/local/tmp && touch pw-ui.request"*)
                    [[ "$outcome" != "session-no-ack" ]] ;;
                "shell test -s /data/local/tmp/pw-ui.xml")
                    [[ "$outcome" != "session-no-root" ]] ;;
                "exec-out cat /data/local/tmp/pw-ui.xml")
                    echo '<node package="app.paperwren.docs" text="stuck"/>' ;;
                "logcat --help") echo "$filter" ;;
                "logcat -d --pid=4242"|"logcat -d --uid=10167")
                    [[ "$*" == "logcat -d $filter="* && "$outcome" != "unavailable" ]] || return 1
                    echo "$outcome" ;;
                logcat*) return 1 ;;
            esac
        }
        source scripts/android-emulator-check.sh fake.apk "$3"
        """
        return subprocess.run(["bash", "-c", harness, "mock", flag, result, tmp],
                              text=True, capture_output=True, timeout=15)

    def test_logcat_on_an_older_image_stays_scoped_and_reports_failures(self):
        with tempfile.TemporaryDirectory() as tmp:
            for flag, result in (("--uid", "ok"), ("--pid", "ok"), ("--pid", "FATAL EXCEPTION"),
                                 ("--pid", "unavailable")):
                with self.subTest(flag=flag, result=result):
                    walk = self.walk(tmp, flag, result)
                    self.assertIn("PASS  Unsupported WebView", walk.stdout)
                    self.assertEqual(walk.returncode == 0, result == "ok", walk.stderr)
                    self.assertEqual(Path(tmp, "logcat.txt").read_text().strip(),
                                     "" if result == "unavailable" else result)

    def test_timeout_evidence_is_app_only_and_still_fails_the_walk(self):
        for mode in ("timeout", "caller", "overlay"):
            with self.subTest(mode=mode), tempfile.TemporaryDirectory() as tmp:
                walk = self.walk(tmp, "--uid", mode)
                self.assertIn("Timed out waiting for welcome_ready", walk.stdout, walk.stderr)
                self.assertIn("window=" + {"caller": "com.android.settings", "overlay": "unavailable",
                                           "timeout": emulator.PACKAGE}[mode], walk.stdout)
                self.assertEqual(walk.returncode, 1)
                if mode == "timeout":
                    report = Path(tmp, "timeout.xml").read_text()
                    self.assertIn("stuck", report)
                    self.assertNotIn("hidden", report)
                    self.assertIn("mock image", Path(tmp, "timeout.png").read_text())
                else:
                    self.assertEqual(list(Path(tmp).glob("timeout.*")), [])

    def test_persistent_reader_requires_a_fresh_acknowledged_root(self):
        for mode in ("session-no-ack", "session-no-root", "session-current"):
            with self.subTest(mode=mode), tempfile.TemporaryDirectory() as tmp:
                walk = self.walk(tmp, "--uid", mode)
                self.assertEqual(walk.returncode, 1, walk.stderr)
                report = Path(tmp, "timeout.xml")
                if mode == "session-no-ack":
                    self.assertIn("did not acknowledge", walk.stdout)
                else:
                    self.assertIn("Timed out waiting for welcome_ready", walk.stdout)
                if mode == "session-current":
                    self.assertIn("stuck", report.read_text())
                else:
                    self.assertFalse(report.exists())

    def test_the_app_switcher_lists_or_hides_the_newest_task(self):
        def task(package, flags, number=0):
            return (f"  * Recent #{number}: Task{{3a2b #1{number} type=standard A=10167:{package} U=0 visible=true}}\n"
                    f"    userId=0 effectiveUid=u0a167\n"
                    f"    intent={{act=android.intent.action.VIEW typ=text/plain{flags} cmp={package}/.MainActivity}}\n")
        hidden, listed = " flg=0x10800000", " flg=0x10000000"
        self.assertEqual(emulator.recents(task(emulator.PACKAGE, hidden)), "hidden")
        self.assertEqual(emulator.recents(task(emulator.PACKAGE, listed)), "listed")
        self.assertEqual(emulator.recents(task(emulator.PACKAGE, "")), "listed")
        # Another app's task, or an older one of ours, does not answer.
        self.assertEqual(emulator.recents(task("com.android.settings", hidden) + task(emulator.PACKAGE, listed, 1) +
                                          task(emulator.PACKAGE, hidden, 2)), "listed")
        with self.assertRaises(ValueError):
            emulator.recents(task("com.android.settings", hidden))

    def test_visible_words_can_wrap_or_span_adjacent_nodes(self):
        def node(value):
            return f'<node package="{emulator.PACKAGE}" text="{value}"/>'
        xml = "<hierarchy>" + node("Paperwren&#10; probe") + node("cold") + node("27491") + "</hierarchy>"
        self.assertTrue(emulator.contains(xml, "Paperwren probe cold 27491"))
        self.assertFalse(emulator.contains(xml, "Paperwren probe warm 27491"))
        self.assertFalse(emulator.contains(xml, "Paperwren probe 27491"))
        self.assertFalse(emulator.contains(xml, "Paperwren probe cold 2749"))
        self.assertFalse(emulator.contains(xml, "cold", "probe cold"))

    def test_camera_grant_requires_a_unique_system_request_for_this_app(self):
        package = "com.google.android.permissioncontroller"
        prompt = f'<node package="{package}" text="Allow Paperwren to take pictures and record video?"/>'
        button = (f'<node package="{package}" text="While using the app" enabled="true" clickable="true" '
                  'resource-id="com.android.permissioncontroller:id/permission_allow_foreground_only_button" '
                  'bounds="[10,20][50,80]"/>')
        xml = f"<hierarchy>{prompt}{button}</hierarchy>"
        self.assertEqual(emulator.camera_grant(xml), (package, 30, 50))
        self.assertFalse(emulator.contains(xml, "While using the app"))
        for bad in (xml.replace(package, emulator.PACKAGE), xml.replace("Paperwren", "Other"),
                    xml.replace("take pictures", "read contacts"), xml.replace(button, button * 2),
                    xml.replace("foreground_only", "one_time"), xml.replace('enabled="true"', 'enabled="false"'),
                    xml.replace('clickable="true"', 'visible-to-user="false" clickable="true"')):
            with self.assertRaises(ValueError):
                emulator.camera_grant(bad)

    def test_only_the_foreground_activity_counts(self):
        foreground = "mResumedActivity: ActivityRecord{abc u0 app.paperwren.docs/.MainActivity t34}"
        self.assertEqual(emulator.foreground(foreground), emulator.PACKAGE)
        self.assertIsNone(emulator.foreground(foreground.replace("mResumedActivity", "history")))
        self.assertEqual(emulator.foreground(foreground.replace(emulator.PACKAGE, "com.android.settings")),
                         "com.android.settings")
        current = foreground.replace("mResumedActivity", "topResumedActivity")
        settings = current.replace(emulator.PACKAGE, "com.android.settings")
        self.assertEqual(emulator.foreground(foreground + "\n" + settings), "com.android.settings")
        self.assertIsNone(emulator.foreground(current + "\n" + settings))

    def test_activity_and_window_must_agree_on_the_current_owner(self):
        record = "ActivityRecord{abcd u0 app.paperwren.docs/.MainActivity t34}"
        window = "  mCurrentFocus=Window{dabe u0 app.paperwren.docs/app.paperwren.docs.MainActivity}"
        app = "  mFocusedApp=" + record
        for field in ("  mResumedActivity: ", "topResumedActivity=", "  ResumedActivity: "):
            with self.subTest(field=field):
                resumed = field + record
                self.assertEqual(emulator.foreground(resumed), emulator.PACKAGE)
                self.assertIsNone(emulator.foreground(resumed, require_window=True))
                state = "\r\n".join([resumed, window, app])
                self.assertEqual(emulator.focus_state(state)[0], emulator.PACKAGE)
                self.assertIsNone(emulator.focus_state(state.replace("u0", "u10", 1))[0])
        self.assertEqual(emulator.focus_state(app + "\n" + window)[0], emulator.PACKAGE)
        self.assertIsNone(emulator.focus_state(window)[0])
        self.assertIsNone(emulator.focus_state(app)[0])
        self.assertIsNone(emulator.focus_state("history: ResumedActivity: " + record + "\n" + window)[0])

    def test_overlay_transition_or_conflicting_owner_blocks_capture(self):
        activity = "ResumedActivity: ActivityRecord{abc u0 app.paperwren.docs/.MainActivity t34}\n"
        window = "mCurrentFocus=Window{f4 u0 app.paperwren.docs/.MainActivity}"
        other = "mCurrentFocus=Window{bc u0 com.android.settings/.Settings}"
        for focus in ("mCurrentFocus=null", "mCurrentFocus=Window{ac u0 NotificationShade}",
                      window.replace("}", " EXITING}"), other, window + "\n" + other,
                      window + "\nmCurrentFocus=null", window + "\nmFocusedApp=null",
                      window + "\n" + activity.replace(emulator.PACKAGE, "com.android.settings")):
            with self.subTest(focus=focus):
                self.assertIsNone(emulator.focus_state(activity + focus)[0])

    def test_status_prints_only_packages_or_fixed_state_names(self):
        records = ("ResumedActivity: ActivityRecord{abc u0 app.paperwren.docs/.MainActivity t34}\n"
                   "  intent={dat=content://private/secret}\n"
                   "mCurrentFocus=Window{fee u0 Private Window Title}\n"
                   "mFocusedApp=ActivityRecord{acd u0 com.android.settings/.Sensitive t33}")
        self.assertEqual(emulator.focus_state(records),
                         (None, "foreground=unconfirmed resumed=app.paperwren.docs "
                                "app=com.android.settings window=unavailable"))

    def test_blank_or_unrelated_screen_fails(self):
        probe = "Paperwren probe warm 27491"
        xml = f'<hierarchy><node package="{emulator.PACKAGE}" text="{probe}"/></hierarchy>'
        self.assertTrue(emulator.contains(xml, probe))
        self.assertFalse(emulator.contains(xml, probe.replace("warm", "cold")))
        self.assertFalse(emulator.contains(xml.replace(emulator.PACKAGE, "other"), probe))
        self.assertFalse(emulator.contains("<hierarchy/>", probe))
        self.assertFalse(emulator.contains("", probe))

    def test_only_visible_words_and_one_consistent_crash_preview_count(self):
        node = f'<node package="{emulator.PACKAGE}" text="Skip" bounds="[10,20][50,80]"/>'
        self.assertEqual(emulator.button_center(node, "Skip"), (30, 50))
        self.assertFalse(emulator.contains(node.replace("50,80", "10,20"), "Skip"))
        self.assertFalse(emulator.contains(node.replace("<node", '<node visible-to-user="false"'), "Skip"))
        # A larger system text size makes the same words taller.
        self.assertEqual(emulator.height(node, "Skip"), 60)
        self.assertEqual(emulator.height(f"<hierarchy>{node}{node.replace('80]', '95]')}</hierarchy>", "Skip"), 60)
        with self.assertRaises(ValueError):
            emulator.height(node, "Ski")
        preview = node.replace("Skip", "IllegalStateException")
        self.assertTrue(emulator.contains(preview, "IllegalStateException", "Private"))
        self.assertFalse(emulator.contains(preview.replace("Exception", "Exception: /Private"),
                                           "IllegalStateException", "Private"))
        self.assertFalse(emulator.contains("", "IllegalStateException", "Private"))

    def test_never_select_another_apps_renderer(self):
        def service(pid, client):
            return (f"* ServiceRecord{{service{pid}}}\n"
                    f"  app=ProcessRecord{{abc {pid}:webview:sandboxed_process0/u0i1}}\n"
                    f"  * Client AppBindRecord{{xyz ProcessRecord{{def {client}:{emulator.PACKAGE}/u0a1}}}}\n")
        services = service(1234, 852) + service(5678, 900)
        self.assertEqual(emulator.renderer(services, "852"), "1234")
        with self.assertRaises(ValueError):
            emulator.renderer(services, "1")
        with self.assertRaises(ValueError):
            emulator.renderer(services + service(6789, 852), "852")
        with self.assertRaises(ValueError):
            emulator.renderer(service(1234, 852), "")
        with self.assertRaises(ValueError):
            emulator.renderer(service(1234, -852), "852")
        with self.assertRaises(ValueError):
            emulator.renderer(service(852, 852), "852")
        for bad in (None, "", "0", "1", "2", "-1", "+852", "0852", "8x2", "８５２", "2147483648"):
            with self.subTest(owner=bad), self.assertRaises(ValueError):
                emulator.renderer(service(1234, bad), bad)
            with self.subTest(renderer=bad), self.assertRaises(ValueError):
                emulator.renderer(service(bad, 852), "852")


class Toolchain(unittest.TestCase):
    def test_playwright_runner_and_browser_are_locked_together(self):
        package = json.loads(Path("package.json").read_bytes())
        lock = json.loads(Path("package-lock.json").read_bytes())["packages"]
        runner = package["devDependencies"]["@playwright/test"]
        self.assertRegex(runner, r"^\d+\.\d+\.\d+$")
        self.assertEqual(lock[""]["devDependencies"]["@playwright/test"], runner)
        for name in ("@playwright/test", "playwright", "playwright-core"):
            self.assertEqual(lock["node_modules/" + name]["version"], runner)
        node = Path(".node-version").read_text().strip()
        self.assertRegex(node, r"^\d+\.\d+\.\d+$")
        for root in (Path("."), Path("website")):
            config = json.loads((root / "package.json").read_bytes())
            runtime = config["engines"]["node"]
            package_lock = json.loads((root / "package-lock.json").read_bytes())["packages"][""]
            self.assertEqual(package_lock["engines"]["node"], runtime)
            self.assertRegex(runtime, r"^\^\d+\.\d+\.\d+$")
            self.assertEqual(node.split(".")[0], runtime[1:].split(".")[0])
            self.assertGreaterEqual(tuple(map(int, node.split("."))), tuple(map(int, runtime[1:].split("."))))

    def test_generated_gradle_patch_refuses_an_unexpected_signing_configuration(self):
        template = 'android {\n    buildTypes {\n        getByName("release") {\n        }\n    }\n}\n'
        with tempfile.TemporaryDirectory() as tmp:
            path = Path(tmp, "build.gradle.kts")
            command = ["node", "scripts/patch-android-signing.mjs", path]
            path.write_text(template)
            subprocess.run(command, check=True)
            once = path.read_text()
            self.assertIn('else -> error("Release signing requires keystore.properties")', once)
            self.assertIn('System.getenv("PAPERWREN_TEST_KEY") == "true"', once)
            subprocess.run(command, check=True)
            self.assertEqual(path.read_text(), once)
            path.write_text(template.replace('("release") {', '("release") { signingConfig = debug'))
            mismatch = subprocess.run(command, capture_output=True, text=True)
            self.assertNotEqual(mismatch.returncode, 0)
            self.assertIn("Unexpected Android signing configuration", mismatch.stderr)

    def test_disposable_fixture_generation_preserves_every_manifest_entry(self):
        # Put the copy below the repository so Node can resolve the locked
        # dependencies, but the generator only sees a disposable fixture tree.
        with tempfile.TemporaryDirectory(dir=".") as tmp:
            directory = Path(tmp, "fixtures/viewer-regressions")
            directory.mkdir(parents=True)
            script = Path("scripts/make-viewer-fixtures.mjs")
            Path(tmp, "scripts").mkdir()
            shutil.copyfile(script, Path(tmp, script))
            target = directory / "manifest.json"
            original = json.loads(Path("fixtures/viewer-regressions/manifest.json").read_text())
            original["archive.doc"] = {"tests": "separate generator"}
            target.write_text(json.dumps(original))
            first = None
            for _ in range(2):
                subprocess.run(["node", script], cwd=tmp, check=True)
                for workbook in ("grid-align.xlsx", "merges.xlsx"):
                    with ZipFile(directory / workbook) as archive:
                        self.assertIn("xl/worksheets/sheet1.xml", archive.namelist())
                generated = json.loads(target.read_text())
                self.assertEqual(set(generated), set(original))
                for name in original:
                    if not (directory / name).exists():
                        self.assertEqual(generated[name], original[name])
                if first is not None:
                    self.assertEqual(generated, first)
                first = generated

    def test_workflow_dependencies_are_immutable(self):
        workflows = Path(".github/workflows")
        for path in workflows.glob("*.yml"):
            text = path.read_text(encoding="utf-8")
            for action in re.findall(r"uses: ([^\n]+)", text):
                self.assertRegex(action, r"^[\w./-]+@[0-9a-f]{40} # \S+$")
            self.assertNotIn("node-version: ", text)
            if path.name != "release.yml":
                self.assertNotIn("contents: write", text)
            else:
                self.assertNotIn("PAPERWREN_TEST_KEY", text)
                self.assertNotIn("testkey", text)
                self.assertIn("needs: [version, desktop, android]", text)

    def test_timings_include_nested_suites_without_counting_retry_as_a_new_case(self):
        history = []
        for duration in [1, 2, 3, 4, 50]:
            retry = [{"duration": t, "status": "passed"} for t in [duration, 8]]
            spec = {"id": "test", "file": "one.ts", "title": "name", "tests": [{"results": retry}]}
            report = {"suites": [{"suites": [{"specs": [spec]}]}]}
            history.append({"cases": list(browser_timings.cases(report))})
        row, = browser_timings.stats(history)
        self.assertEqual((row["p50"], row["p95"], row["retries"], row["samples"]), (3, 50, 1, 5))

    def test_timeouts_cannot_be_reported_as_successful_first_attempts(self):
        failed = {"duration": 30000, "status": "timedOut"}
        passed = {"duration": 50, "status": "passed"}
        def run(results):
            spec = {"id": "test", "file": "one.ts", "title": "name", "tests": [{"results": results}]}
            return {"cases": list(browser_timings.cases({"specs": [spec]}))}
        timeout, = browser_timings.stats([run([failed])])
        self.assertIsNone(timeout["p95"])
        current, = browser_timings.stats([run([failed, passed]), run([passed])])
        self.assertEqual((current["samples"], current["p95"], current["runs_retried"]), (1, 50, 1))
