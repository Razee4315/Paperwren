"""Stage immutable packages, verify them together, then publish a single draft."""
import base64
import hashlib
import json
import os
from pathlib import Path
import re
import shutil
import subprocess
import sys
import tempfile
import tomllib
from urllib.parse import quote

# An empty tuple means a download that the desktop updater never installs.
PACKAGES = {
    "windows": {
        "nsis/*_x64-setup.exe": ("windows-x86_64", "windows-x86_64-nsis"),
        "msi/*_x64_*.msi": ("windows-x86_64-msi",),
    },
    "macos": {
        "dmg/*_universal.dmg": (),
        "macos/Paperwren.app.tar.gz": ("darwin-aarch64", "darwin-x86_64"),
    },
    "linux": {
        "appimage/*_amd64.AppImage": ("linux-x86_64", "linux-x86_64-appimage"),
        "deb/*_amd64.deb": ("linux-x86_64-deb",),
        "rpm/*.x86_64.rpm": ("linux-x86_64-rpm",),
    },
    "android": {
        "Paperwren-v{version}-android.apk": (),
        "Paperwren-v{version}-android-arm64.apk": (),
        "Paperwren-v{version}-play.aab": (),
    },
}


def require(ok, reason):
    if not ok:
        raise ValueError(reason)


def run(*args):
    return subprocess.check_output(args, text=True).strip()


def validate_version(root, version):
    require(re.fullmatch(r"[0-9]+\.[0-9]+\.[0-9]+", version), "Invalid version")
    cargo = root / "src-tauri"
    npm_lock = json.loads((root / "package-lock.json").read_bytes())
    crates = tomllib.loads((cargo / "Cargo.lock").read_text(encoding="utf-8"))["package"]
    versions = {
        "package.json": json.loads((root / "package.json").read_bytes())["version"],
        "package-lock.json": npm_lock["version"],
        "package-lock.json root": npm_lock["packages"][""]["version"],
        "tauri.conf.json": json.loads((cargo / "tauri.conf.json").read_bytes())["version"],
        "Cargo.toml": tomllib.loads((cargo / "Cargo.toml").read_text(encoding="utf-8"))["package"]["version"],
    }
    for name, value in versions.items():
        require(value == version, f"Mismatched version in {name}")
    require([p["version"] for p in crates if p["name"] == "paperwren"] == [version],
            "Mismatched version in Cargo.lock")


def digest(path):
    h = hashlib.sha256()
    with path.open("rb") as src:
        for part in iter(lambda: src.read(1024 * 1024), b""):
            h.update(part)
    return "sha256:" + h.hexdigest()


def inventory(directory, platform, version, commit, flat=False):
    files = {}
    for pattern, platforms in PACKAGES[platform].items():
        pattern = pattern.format(version=version)
        matches = list(directory.glob(Path(pattern).name if flat else pattern))
        require(len(matches) == 1, f"Expected exactly one {platform} {pattern}")
        file = matches[0]
        require(re.fullmatch(r"(?i)paperwren[0-9a-z._-]+", file.name), "Unexpected name")
        if file.name != "Paperwren.app.tar.gz":
            require(re.search(rf"[-_]v?{re.escape(version)}[-_]", file.name),
                    f"Wrong version in {file.name}")
        files[file] = platforms
        if platform != "android":
            files[file.with_name(file.name + ".sig")] = ()
    for path in files:
        require(path.is_file() and not path.is_symlink() and path.stat().st_size,
                f"Missing or empty package {path}")
    manifest = {"version": version, "commit": commit, "platform": platform,
                "files": {p.name: digest(p) for p in files}}
    return files, manifest


def stage(platform, source, version, commit):
    files, manifest = inventory(source, platform, version, commit)
    out = Path("stage")
    out.mkdir()
    for file in files:
        shutil.copyfile(file, out / file.name)
    (out / "manifest.json").write_text(json.dumps(manifest))


def verify_signature(package, key, version):
    signature = package.with_name(package.name + ".sig").read_text().strip()
    raw = base64.b64decode(signature, validate=True)
    with tempfile.TemporaryDirectory() as tmp:
        public = Path(tmp, "public")
        signed = Path(tmp, "signature")
        public.write_bytes(base64.b64decode(key, validate=True))
        signed.write_bytes(raw)
        run("minisign", "-V", "-p", public, "-m", package, "-x", signed)
    comment = raw.decode().splitlines()[2]
    require(comment.startswith("trusted comment: "), "Missing trusted comment")
    fields = comment.removeprefix("trusted comment: ").split("\t")
    # The updater uses the first version field. Reject ambiguous comments.
    for key, expected in (("version", version), ("file", package.name)):
        values = [item.partition(":")[2] for item in fields if item.startswith(key + ":")]
        require(values == [expected], f"Wrong signed {key} for {package}")
    return signature


def prepare(root, output, version, commit, repository, key, run_id):
    require({path.name for path in root.glob("stage-*")} == {f"stage-{p}" for p in PACKAGES},
            "Unexpected release staging matrix")
    feed = {"version": version, "platforms": {}}
    build = {"commit": commit, "version": version, "run_id": run_id, "files": {}}
    base = f"https://github.com/{repository}/releases/download/v{version}/"
    output.mkdir()
    for platform in PACKAGES:
        directory = root / f"stage-{platform}"
        files, manifest = inventory(directory, platform, version, commit, flat=True)
        require(json.loads((directory / "manifest.json").read_text()) == manifest,
                f"Stale source or changed package in {platform}")
        require(set(directory.iterdir()) == {*files, directory / "manifest.json"},
                f"Unexpected file in {platform}")
        build["files"].update(manifest["files"])
        for file, targets in files.items():
            if file.suffix == ".aab":  # Play only
                continue
            if targets or file.suffix == ".dmg":
                sig = verify_signature(file, key, version)
                for target in targets:
                    feed["platforms"][target] = {"signature": sig, "url": base + quote(file.name)}
            shutil.copyfile(file, output / file.name)
    (output / "latest.json").write_text(json.dumps(feed, indent=2))
    build["files"]["latest.json"] = digest(output / "latest.json")
    (output / "build.json").write_text(json.dumps(build, indent=2))
    return digest(output / "build.json")


def prepared_assets(output, version, commit, build_digest):
    """Only publish the files verified by the preparation step."""
    marker = output / "build.json"
    require(marker.is_file() and not marker.is_symlink() and digest(marker) == build_digest,
            "Release manifest failed integrity check")
    build = json.loads(marker.read_bytes())
    require(build["version"] == version and build["commit"] == commit, "Wrong release manifest")
    expected = build["files"]
    # Only the digest of the Play bundle goes on the public release.
    del expected[f"Paperwren-v{version}-play.aab"]
    expected[marker.name] = build_digest
    files = sorted(output.iterdir(), key=lambda p: (p == marker, p.name))
    require({p.name for p in files} == set(expected), "Prepared file list changed")
    for path in files:
        require(path.is_file() and not path.is_symlink() and digest(path) == expected[path.name],
                f"Prepared file failed integrity check for {path.name}")
    return files, expected


def release_mode(existing, commit, resume):
    if existing is None:
        return "create"
    require(existing["target_commitish"] == commit, "Another revision owns this release")
    require(not existing.get("prerelease"), "A prerelease already owns this tag")
    require(resume == commit, "Set resume_sha to this exact revision to resume")
    return "resume" if existing["draft"] else "published"


def uploaded(asset, expected):
    return (asset["state"] == "uploaded" and asset["size"] > 0
            and asset.get("digest") == expected[asset["name"]])


def check_assets(release, expected, repository):
    assets = release["assets"]
    require(len(assets) == len(expected), "Incomplete release")
    require({a["name"] for a in assets} == set(expected), "Asset names do not match")
    for asset in assets:
        name = asset["name"]
        require(uploaded(asset, expected), f"Upload failed integrity check for {name}")
        if not release["draft"]:
            url = f"https://github.com/{repository}/releases/download/{release['tag_name']}/{name}"
            require(asset["browser_download_url"] == url, f"Wrong published URL for {name}")


def find_release(endpoint, tag):
    releases = json.loads(run("gh", "api", "--paginate", "--slurp", endpoint + "?per_page=100"))
    matches = [r for page in releases for r in page if r["tag_name"] == tag]
    require(len(matches) <= 1, "Multiple matching drafts")
    return matches[0] if matches else None


def reviewed_run(repository, version, commit, resume):
    """Resume completed drafts from their original signed artifacts, never a rebuild."""
    endpoint = f"repos/{repository}/releases"
    existing = find_release(endpoint, f"v{version}")
    mode = release_mode(existing, commit, resume)
    if mode == "create":
        return ""
    markers = [a for a in existing["assets"] if a["name"] == "build.json" and a["state"] == "uploaded"]
    if not markers and mode == "resume":
        return ""  # Interrupted before all packages were uploaded.
    require(len(markers) == 1, "Missing release manifest")
    manifest = json.loads(run("gh", "api", "-H", "Accept: application/octet-stream",
                              f"{endpoint}/assets/{markers[0]['id']}"))
    require(manifest["version"] == version and manifest["commit"] == commit, "Wrong release manifest")
    run_id = manifest.get("run_id", "")
    require(isinstance(run_id, str) and re.fullmatch("[0-9]+", run_id), "Invalid staging run")
    source = json.loads(run("gh", "api", f"repos/{repository}/actions/runs/{run_id}"))
    require(source["head_repository"]["full_name"] == repository and source["head_branch"] == "main"
            and source["path"] == ".github/workflows/release.yml" and source["event"] == "workflow_dispatch",
            "Untrusted staging run")
    # The version job may have created exactly one bump commit after dispatch.
    require(source["head_sha"] == commit or source["head_sha"] == run("git", "rev-parse", "HEAD^"),
            "Staging run is for another revision")
    return run_id


def publish(output, version, commit, repository, build_digest):
    require(os.environ["DRAFT"] in {"true", "false"}, "Specify draft or publication")
    files, expected = prepared_assets(output, version, commit, build_digest)
    tag = f"v{version}"
    endpoint = f"repos/{repository}/releases"
    existing = find_release(endpoint, tag)
    mode = release_mode(existing, commit, os.getenv("RESUME_SHA"))
    refs = run("git", "ls-remote", "--tags", "origin", f"refs/tags/{tag}").split()
    require(not refs or refs[0] == commit, "Tag points elsewhere")
    # Upload build.json last. Its presence locks the entire reviewed set, including the Play digest.
    if mode == "published" or (mode == "resume" and any(
            a["name"] == "build.json" and a["state"] == "uploaded" for a in existing["assets"])):
        check_assets(existing, expected, repository)
        if mode == "published":
            require(refs and refs[0] == commit, "Published tag missing")
            return True
    if mode == "create":
        require(not refs, "An existing tag needs a matching draft")
        notes = f"[Changelog](https://github.com/{repository}/blob/{commit}/CHANGELOG.md)"
        existing = json.loads(run("gh", "api", endpoint, "-f", f"tag_name={tag}",
                                  "-f", f"target_commitish={commit}", "-F", "draft=true",
                                  "-f", f"name=Paperwren {tag}", "-f", f"body={notes}"))
    release_url = f"{endpoint}/{existing['id']}"
    require(existing["draft"] and existing["target_commitish"] == commit, "Unexpected draft")
    require({a["name"] for a in existing["assets"]} <= set(expected), "Unknown asset in draft")

    def draft():
        current = json.loads(run("gh", "api", release_url))
        require(current["draft"] and current["target_commitish"] == commit and current["tag_name"] == tag
                and not current["prerelease"], "Draft changed during staging")
        return current

    for path in files:
        previous = next((a for a in existing["assets"] if a["name"] == path.name), None)
        if previous and uploaded(previous, expected):
            continue
        current = draft()
        require(not any(a["name"] == "build.json" and a["state"] == "uploaded" for a in current["assets"]),
                "Another upload completed this draft")
        previous = next((a for a in current["assets"] if a["name"] == path.name), None)
        if previous:
            run("gh", "api", "-X", "DELETE", f"{endpoint}/assets/{previous['id']}")
        if path.name == "build.json":
            # A failed upload must leave a resumable partial draft, without
            # the marker that prevents replacing already reviewed packages.
            packages = {name: value for name, value in expected.items() if name != "build.json"}
            check_assets(draft() if previous else current, packages, repository)
        url = f"https://uploads.github.com/{release_url}/assets?name={quote(path.name)}"
        run("gh", "api", "-X", "POST", url, "--input", path,
            "-H", "Content-Type: application/octet-stream")
    check_assets(draft(), expected, repository)
    if os.environ["DRAFT"] == "true":
        return False
    refs = run("git", "ls-remote", "--tags", "origin", f"refs/tags/{tag}").split()
    require(not refs or refs[0] == commit, "Tag changed during staging")
    public = json.loads(run("gh", "api", "-X", "PATCH", release_url,
                            "-F", "draft=false", "-f", "make_latest=true"))
    require(not public["draft"] and not public["prerelease"] and public["tag_name"] == tag and
            public["target_commitish"] == commit, "Publication failed")
    check_assets(public, expected, repository)
    require(run("git", "ls-remote", "--tags", "origin", f"refs/tags/{tag}").split()[0] == commit,
            "Published revision mismatch")
    return True


if __name__ == "__main__":
    if sys.argv[1] == "versions":
        validate_version(Path("."), sys.argv[2])
        sys.exit(0)
    config = json.loads(Path("src-tauri/tauri.conf.json").read_bytes())
    version = os.environ["VERSION"]
    commit = os.environ["SOURCE_SHA"]
    repo = os.environ["GITHUB_REPOSITORY"]
    validate_version(Path("."), version)
    require(commit == run("git", "rev-parse", "HEAD"), "Mismatched checkout")
    if sys.argv[1] == "source":
        original = reviewed_run(repo, version, commit, os.environ["RESUME_SHA"])
        with open(os.environ["GITHUB_OUTPUT"], "a") as outputs:
            print(f"original={original}", file=outputs)
    elif sys.argv[1] == "stage":
        stage(sys.argv[2], Path(sys.argv[3]), version, commit)
    elif sys.argv[1] == "prepare":
        checked = prepare(Path("packages"), Path("publish"), version, commit, repo,
                          config["plugins"]["updater"]["pubkey"], os.environ["STAGE_RUN_ID"])
        with open(os.environ["GITHUB_OUTPUT"], "a") as outputs:
            print(f"build_digest={checked}", file=outputs)
    elif sys.argv[1] == "publish":
        if publish(Path("publish"), version, commit, repo, os.environ["BUILD_DIGEST"]):
            with open(os.environ["GITHUB_OUTPUT"], "a") as outputs:
                print("published=true", file=outputs)
    else:
        raise ValueError("Unknown command")
