"""Synthetic Playwright reports. No browser or GitHub connection required."""
from copy import deepcopy
import json
from pathlib import Path
import tempfile
import unittest

import browser_timings as timing


BASE, CANDIDATE = "a" * 40, "b" * 40


def environment(sha=CANDIDATE, run=1, cache="warm"):
    return {"GITHUB_RUN_ID": str(run), "GITHUB_RUN_ATTEMPT": "1", "GITHUB_SHA": sha,
            "SHARDS": "4", "RUNTIME": "linux-test", "CHROMIUM_CACHE": cache}


def report(number, elapsed):
    case = {"projectId": "chromium", "status": "expected",
            "results": [{"duration": 20, "status": "passed", "stdout": ["private log"]}]}
    spec = {"id": str(number), "file": "demo.ts", "title": f"case | {number}", "tests": [case]}
    return {"config": {"version": "1", "workers": 2, "projects": [{"retries": 1}],
                       "fullyParallel": True, "shard": {"current": number, "total": 4}},
            "stats": {"duration": elapsed, "expected": 1, "skipped": 0, "unexpected": 0, "flaky": 0},
            "suites": [{"suites": [{"specs": [spec]}]}]}


def shards(env, maximum=100):
    return [timing.collect(report(n, maximum - n + 1), dict(env, SHARD=str(n))) for n in range(1, 5)]


def sample(sha, run, maximum, cache="warm"):
    env = environment(sha, run, cache)
    return timing.merge(shards(env, maximum), env)


class BrowserTimings(unittest.TestCase):
    def test_collect_keeps_skips_separate_and_omits_logs(self):
        data = report(1, 50.5)
        data["stats"]["skipped"] = 1
        spec, = data["suites"][0]["suites"][0]["specs"]
        spec["tests"].append({"projectId": "other", "status": "skipped", "results": []})
        reduced = timing.collect(data, dict(environment(), SHARD="1"))
        self.assertNotIn("private log", json.dumps(reduced))
        self.assertTrue(reduced["cases"][1]["skipped"])
        row, = timing.stats([reduced])
        self.assertEqual(row["id"], "chromium/1")
        self.assertEqual(row["p95"], 20)

    def test_bad_reports_cannot_silently_shorten_the_sample(self):
        env = dict(environment(), SHARD="1")
        with self.assertRaisesRegex(ValueError, "different shard"):
            timing.collect(report(3, 10), env)
        for key, change in [("duration", -1), ("duration", float("nan")), ("expected", 2)]:
            bad = report(1, 10)
            bad["stats"][key] = change
            with self.assertRaises(ValueError):
                timing.collect(bad, env)
        data = shards(env)
        with self.assertRaisesRegex(ValueError, "Missing"):
            timing.merge(data[:-1], env)
        with self.assertRaisesRegex(ValueError, "duplicate shard"):
            timing.merge(data + data[:1], env)
        data[1]["run"] = "stale"
        with self.assertRaisesRegex(ValueError, "Stale"):
            timing.merge(data, env)
        data = shards(env)
        data[2]["complete"] = False
        with self.assertRaisesRegex(ValueError, "Unsuccessful"):
            timing.merge(data, env)
        data = shards(env)
        data[1]["cases"] = data[0]["cases"]
        with self.assertRaisesRegex(ValueError, "Duplicate Playwright"):
            timing.merge(data, env)

    def test_compares_same_environment_and_cache_with_measured_elapsed_maxima(self):
        history = [sample(BASE, 1, 300), sample(BASE, 2, 350), sample(CANDIDATE, 3, 220),
                   sample(BASE, 4, 900, "cold"), sample(CANDIDATE, 5, 700, "cold"),
                   sample(BASE, 6, 2000), sample(CANDIDATE, 7, 230)]
        history[-2]["config"]["workers"][2] = 8
        # Changing which shard holds the case must preserve its identity.
        first, second = history[-1]["cases"][:2]
        first["shard"], second["shard"] = second["shard"], first["shard"]
        result = timing.compare(history, history[-1], BASE)
        warm = result["groups"]["warm"]
        self.assertEqual(warm["before"]["slowest_ms"], {"p50": 300, "p95": 350})
        self.assertEqual(warm["after"]["slowest_ms"], {"p50": 220, "p95": 230})
        self.assertEqual(warm["issues"], [])
        self.assertEqual(result["groups"]["cold"]["after"]["runs"], 1)
        self.assertIn("Repeat", result["groups"]["cold"]["issues"][0])
        self.assertEqual(timing.compare(history, history[-1])["baseline"], BASE)
        missing = timing.compare(history, history[-1], "f" * 40)
        self.assertIn("No matching baseline", missing["groups"]["warm"]["issues"][0])
        with self.assertRaisesRegex(ValueError, "full commit SHA"):
            timing.compare(history, history[-1], "not a revision")

    def test_removed_replaced_skipped_and_expected_failure_cases_block_comparison(self):
        before = sample(BASE, 1, 400)
        for change in ({}, {"id": "another"}, {"skipped": True}, {"expected": "failed"}):
            after = sample(CANDIDATE, 2, 200)
            if change:
                after["cases"][0].update(change)
            else:
                after["cases"].pop(0)
            group = timing.compare([before, after], after)["groups"]["warm"]
            self.assertIn("Case identities", group["issues"][0])
            self.assertIn("demo.ts: case | 1", group["changed_cases"])

    def test_retry_fraction_is_normalized_and_tail_regression_stays_visible(self):
        history = [sample(BASE, 1, 100), sample(BASE, 2, 110), sample(CANDIDATE, 3, 80),
                   sample(CANDIDATE, 4, 90), sample(CANDIDATE, 5, 120)]
        for run in (history[0], history[2]):
            run["cases"][0].update(first="timedOut", retries=1)
        group = timing.compare(history, history[-1])["groups"]["warm"]
        self.assertEqual(group["after"]["case_runs"], 12)
        self.assertEqual(group["after"]["retried"], 1)
        self.assertEqual(len(group["issues"]), 1)
        self.assertIn("Slowest shard", group["issues"][0])
        history[-1]["cases"][0].update(first="failed", retries=1)
        group = timing.compare(history, history[-1])["groups"]["warm"]
        self.assertIn("fraction of cases", group["issues"][0])

    def test_history_deduplicates_runs_and_excludes_partial_or_mixed_matrices(self):
        with tempfile.TemporaryDirectory() as tmp:
            root = Path(tmp)
            out = root / "timings"
            env = dict(environment(), GITHUB_OUTPUT=str(root / "output"),
                       GITHUB_STEP_SUMMARY=str(root / "summary"))
            data = shards(env)

            def summarize(parts):
                for part in parts:
                    (root / f"shard-{part['shard']}.json").write_text(json.dumps(part))
                timing.summarize(root, out, env)
                return json.loads((out / "history.json").read_bytes())

            first = summarize(data)
            self.assertEqual(summarize(data), first)
            self.assertEqual(len(first), 1)
            self.assertIn("case &#124; 1", (root / "summary").read_text(encoding="utf-8"))
            for key, value in (("attempt", "2"), ("chromium_cache", "cold")):
                mixed = deepcopy(data)
                mixed[0][key] = value
                self.assertEqual(summarize(mixed), first)
                self.assertIn("excluded", json.loads((out / "comparison.json").read_bytes()))
            self.assertEqual((root / "output").read_text().splitlines(), ["recorded=true"] * 2)

    def test_saved_artifact_comparison_requires_two_revisions_and_distinct_attempts(self):
        with tempfile.TemporaryDirectory() as tmp:
            old, new = Path(tmp, "before.json"), Path(tmp, "after.json")
            old.write_text(json.dumps(sample(BASE, 1, 100)))
            candidate = sample(CANDIDATE, 2, 90)
            new.write_text(json.dumps(candidate))
            result = timing.compare_saved(BASE, [old, new, new])
            self.assertEqual(result["groups"]["warm"]["after"]["runs"], 1)
            with self.assertRaisesRegex(ValueError, "one candidate"):
                timing.compare_saved(BASE, [old])
            candidate["config"]["workers"][1] = 4
            new.write_text(json.dumps(candidate))
            with self.assertRaisesRegex(ValueError, "matching browser"):
                timing.compare_saved(BASE, [old, new])
