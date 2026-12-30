"""Keep Playwright timings and test identities, never report bodies, logs or traces."""
from collections import defaultdict
from html import escape
import json
import math
import os
from pathlib import Path
import re
import sys


def cases(suite):
    for spec in suite.get("specs", []):
        for test in spec["tests"]:
            runs = test["results"]
            project = test.get("projectId") or test.get("projectName", "")
            skipped = not runs or test.get("status") == "skipped" or runs[-1]["status"] == "skipped"
            yield {"id": project + "/" + spec["id"], "name": spec["file"] + ": " + spec["title"],
                   "duration": 0 if skipped else runs[0]["duration"], "retries": max(0, len(runs) - 1),
                   "first": runs[0]["status"] if runs else "skipped",
                   "final": runs[-1]["status"] if runs else "skipped",
                   "expected": test.get("expectedStatus", "passed"), "skipped": skipped}
    for child in suite.get("suites", []):
        yield from cases(child)


def percentiles(samples):
    ordered = sorted(samples)
    return {f"p{p}": ordered[math.ceil(len(ordered) * p / 100) - 1] if ordered else None
            for p in (50, 95)}


def stats(history):
    values = defaultdict(list)
    rows = {}
    for run in history:
        for case in run["cases"]:
            if not case["skipped"]:
                values[case["id"]].append(case)
    for case in history[-1]["cases"]:
        if case["skipped"]:
            continue
        attempts = values[case["id"]]
        samples = [c["duration"] for c in attempts if c["first"] == "passed"]
        rows[case["id"]] = {**case, "samples": len(samples),
                            "runs": len(attempts),
                            "runs_retried": sum(c["retries"] > 0 for c in attempts),
                            **percentiles(samples)}
    return sorted(rows.values(), key=lambda row: row["p95"] or 0, reverse=True)


def collect(report, env):
    config = report["config"]
    totals = report["stats"]
    number = int(env["SHARD"])
    if config.get("shard") != {"current": number, "total": int(env["SHARDS"])}:
        raise ValueError("Playwright reported a different shard")
    rows = list(cases(report))
    if len(rows) != sum(totals[key] for key in ("expected", "skipped", "unexpected", "flaky")):
        raise ValueError("Playwright case count mismatch")
    if sum(c["skipped"] for c in rows) != totals["skipped"]:
        raise ValueError("Playwright skip count mismatch")
    durations = [totals["duration"], *(c["duration"] for c in rows)]
    if not rows or any(not math.isfinite(n) or n < 0 for n in durations):
        raise ValueError("Empty shard or invalid duration")
    return {"sha": env["GITHUB_SHA"], "run": env["GITHUB_RUN_ID"], "attempt": env["GITHUB_RUN_ATTEMPT"],
            "config": {"playwright": config["version"], "workers": config["workers"],
                       "parallel": config.get("fullyParallel"),
                       "retry_limits": [p["retries"] for p in config["projects"]],
                       "runtime": env["RUNTIME"], "shards": int(env["SHARDS"])},
            "shard": number, "chromium_cache": env["CHROMIUM_CACHE"],
            "complete": totals["unexpected"] == 0 and not report.get("errors"),
            "duration": totals["duration"], "cases": rows}


def merge(shards, env):
    """Reject incomplete matrices and duplicate identities before recording any history."""
    parts = sorted(shards, key=lambda s: s["shard"])
    count = int(env["SHARDS"])
    if count < 1 or [s["shard"] for s in parts] != list(range(1, count + 1)):
        raise ValueError("Missing or duplicate shard")
    # Hosted runners may expose different CPU counts, so match worker counts
    # per shard when comparing revisions instead of requiring identical hosts.
    config = dict(parts[0]["config"], workers=[s["config"]["workers"] for s in parts])
    rows = []
    for s in parts:
        if s["sha"] != env["GITHUB_SHA"] or s["run"] != env["GITHUB_RUN_ID"]:
            raise ValueError("Stale shard")
        if not s["complete"]:
            raise ValueError("Unsuccessful shard cannot enter timing history")
        if dict(config, workers=s["config"]["workers"]) != s["config"] or s["config"]["shards"] != count:
            raise ValueError("Inconsistent shard configuration")
        if s["chromium_cache"] not in ("warm", "cold"):
            raise ValueError("Unknown Chromium cache state")
        rows.extend(dict(c, shard=s["shard"]) for c in s["cases"])
    if len({c["id"] for c in rows}) != len(rows):
        raise ValueError("Duplicate Playwright case across shards")
    if all(c["skipped"] for c in rows):
        raise ValueError("No browser tests ran")
    caches = {s["chromium_cache"] for s in parts}
    return {"sha": env["GITHUB_SHA"], "run": env["GITHUB_RUN_ID"],
            "attempt": env["GITHUB_RUN_ATTEMPT"], "config": config,
            "partial_rerun": any(s["attempt"] != env["GITHUB_RUN_ATTEMPT"] for s in parts),
            "chromium_cache": caches.pop() if len(caches) == 1 else "mixed",
            "shards": [{k: s[k] for k in ("shard", "duration", "chromium_cache", "attempt")} for s in parts],
            "slowest_ms": max(s["duration"] for s in parts), "cases": rows}


def measurement(runs):
    executed = [c for r in runs for c in r["cases"] if not c["skipped"]]
    return {"runs": len(runs), "case_runs": len(executed),
            "retried": sum(c["retries"] > 0 for c in executed),
            "retries": sum(c["retries"] for c in executed),
            "slowest_ms": percentiles([r["slowest_ms"] for r in runs])}


def inventory(run):
    return {c["id"]: (c["expected"], c["skipped"]) for c in run["cases"]}


def compare(history, current, baseline=""):
    """Compare the slowest elapsed shard per run. Summing overlapping cases inflates it."""
    baseline = baseline.strip().lower()
    if baseline and not re.fullmatch("[0-9a-f]{40}", baseline):
        raise ValueError("Use a full commit SHA for the browser baseline")
    matching = [r for r in history if r["config"] == current["config"]]
    if not baseline:
        baseline = next((r["sha"] for r in reversed(matching) if r["sha"] != current["sha"]), "")
    report = {"baseline": baseline, "candidate": current["sha"], "groups": {}}
    for cache in ("cold", "warm"):
        cohort = [r for r in matching if r["chromium_cache"] == cache]
        before = [r for r in cohort if r["sha"] == baseline]
        after = [r for r in cohort if r["sha"] == current["sha"]]
        old, new = measurement(before), measurement(after)
        reasons = []
        group = {"before": old, "after": new, "issues": reasons}
        report["groups"][cache] = group
        if baseline == current["sha"]:
            reasons.append("Baseline and candidate are the same revision")
            continue
        if not before or not after:
            if not before:
                reasons.append("No matching baseline in saved history")
            if not after:
                reasons.append("No matching candidate run")
            continue
        # Detect even equal-count substitutions, skips, or a change to expected failure.
        reference = inventory(before[0])
        changed = set()
        for run in before[1:] + after:
            now = inventory(run)
            changed.update(key for key in reference.keys() | now.keys() if reference.get(key) != now.get(key))
        if changed:
            reasons.append("Case identities, skips or expected outcomes changed")
            group["changed_cases"] = sorted({c["name"] for r in before + after for c in r["cases"]
                                             if c["id"] in changed})
            continue
        if min(len(before), len(after)) < 2:
            reasons.append("Repeat both revisions before interpreting the change")
        if new["retried"] * old["case_runs"] > old["retried"] * new["case_runs"]:
            reasons.append("The fraction of cases retried increased")
        if any(new["slowest_ms"][p] >= old["slowest_ms"][p] for p in ("p50", "p95")):
            reasons.append("Slowest shard did not decrease at both p50 and p95")
    return report


def milliseconds(value):
    return "—" if value is None else f"{value:.1f}"


def compare_saved(baseline, paths):
    """Compare downloaded run.json files when branch cache scopes do not overlap."""
    runs = {}
    baseline = baseline.strip().lower()
    for path in paths:
        run = json.loads(path.read_bytes())
        if run["partial_rerun"] or run["chromium_cache"] not in ("warm", "cold"):
            raise ValueError("Use complete runs with a single cache state")
        key = (run["run"], run["attempt"])
        if key in runs and runs[key] != run:
            raise ValueError("Conflicting reports for one attempt")
        runs[key] = run
    revisions = {r["sha"] for r in runs.values()}
    if len(revisions) != 2 or baseline not in revisions:
        raise ValueError("Supply reports from the baseline and exactly one candidate revision")
    candidate = next(r for r in runs.values() if r["sha"] != baseline)
    if any(r["config"] != candidate["config"] for r in runs.values()):
        raise ValueError("Choose matching browser and worker settings")
    return compare(list(runs.values()), candidate, baseline)


def markdown(run, rows, comparison):
    yield "### Browser timings"
    yield "Playwright elapsed time in milliseconds. Chromium cache state excludes npm and app caches.\n"
    yield "| Shard | Cache | Elapsed | Cases run | Retried |"
    yield "| ---: | --- | ---: | ---: | ---: |"
    for shard in run["shards"]:
        n = shard["shard"]
        cases_run = [c for c in rows if c["shard"] == n]
        yield (f"| {n} | {shard['chromium_cache']} | {shard['duration']:.0f} | {len(cases_run)} | "
               f"{sum(c['retries'] > 0 for c in cases_run)} |")
    yield (f"\nSlowest shard {run['slowest_ms']:.0f} ms. {len(rows)} cases ran, "
           f"{len(run['cases']) - len(rows)} skipped.")
    if "excluded" in comparison:
        yield comparison["excluded"]
        return
    yield f"\nBaseline `{comparison['baseline'] or 'unavailable'}` and candidate `{run['sha']}`.\n"
    yield "| Chromium cache | Revision | Runs | Slowest p50 | Slowest p95 | Retried / executed |"
    yield "| --- | --- | ---: | ---: | ---: | ---: |"
    for cache, group in comparison["groups"].items():
        for name in ("before", "after"):
            data = group[name]
            times = data["slowest_ms"]
            yield (f"| {cache} | {name} | {data['runs']} | {milliseconds(times['p50'])} | "
                   f"{milliseconds(times['p95'])} | "
                   f"{data['retried']}/{data['case_runs']} |")
    yield ""
    for cache, group in comparison["groups"].items():
        issues = ". ".join(group["issues"]) or "Measured checks met. Review the samples before retaining a change"
        yield f"- **{cache}** {issues}."
    yield "\nSlowest passing first attempts for this revision and cache state.\n"
    yield "| Case | Shard | p50 | p95 | Samples | Runs retried |"
    yield "| --- | ---: | ---: | ---: | ---: | ---: |"
    for row in rows[:10]:
        name = escape(" ".join(row["name"].split())[:150]).replace("|", "&#124;")
        yield (f"| {name} | {row['shard']} | {milliseconds(row['p50'])} | {milliseconds(row['p95'])} | "
               f"{row['samples']} | "
               f"{row['runs_retried']}/{row['runs']} |")


def summarize(source, out, env):
    run = merge([json.loads(p.read_bytes()) for p in source.glob("shard-*.json")], env)
    out.mkdir(exist_ok=True)
    path = out / "history.json"
    history = json.loads(path.read_bytes()) if path.exists() else []
    record = not run["partial_rerun"] and run["chromium_cache"] != "mixed"
    if record:
        history = [r for r in history if (r["run"], r["attempt"]) != (run["run"], run["attempt"])]
        history = (history + [run])[-30:]
    identities = inventory(run)
    matching = [r for r in history if all(r[k] == run[k] for k in ("config", "sha", "chromium_cache"))
                and inventory(r) == identities]
    rows = stats(matching if record else [run])
    if record:
        comparison = compare(history, run, env.get("BROWSER_BASELINE_SHA", ""))
    else:
        comparison = {"excluded": "Mixed cache states or partial rerun. Excluded from history and comparisons."}
    for name, data in (("run", run), ("percentiles", rows), ("comparison", comparison)):
        (out / f"{name}.json").write_text(json.dumps(data, indent=2), encoding="utf-8")
    with open(env["GITHUB_STEP_SUMMARY"], "a", encoding="utf-8") as summary:
        print("\n".join(markdown(run, rows, comparison)), file=summary)
    if record:
        path.write_text(json.dumps(history), encoding="utf-8")
        with open(env["GITHUB_OUTPUT"], "a") as outputs:
            print("recorded=true", file=outputs)


if __name__ == "__main__":
    if sys.argv[1] == "compare":
        print(json.dumps(compare_saved(sys.argv[2], map(Path, sys.argv[3:])), indent=2))
        sys.exit(0)
    action, source, target = sys.argv[1:]
    if action == "collect":
        shard = collect(json.loads(Path(source).read_bytes()), os.environ)
        Path(target).write_text(json.dumps(shard), encoding="utf-8")
    elif action == "summarize":
        summarize(Path(source), Path(target), os.environ)
    else:
        raise ValueError("Unknown timing action")
