"""Fail closed on missing tools, wrong identity, unsigned entries or permissions."""
import json
import os
from pathlib import Path
import re
import subprocess
import sys
import tempfile
from xml.etree import ElementTree
from zipfile import ZipFile

PACKAGE = "app.paperwren.docs"
PERMISSION = PACKAGE + ".DYNAMIC_RECEIVER_NOT_EXPORTED_PERMISSION"
ANDROID = "{http://schemas.android.com/apk/res/android}"


def fingerprint(value):
    value = value.replace(":", "").lower()
    if not re.fullmatch("[0-9a-f]{64}", value):
        raise ValueError("Expected ANDROID_SIGNER_SHA256 certificate fingerprint")
    return value


def signer(found, expected):
    if [fingerprint(value) for value in found] != [fingerprint(expected)]:
        raise ValueError("Wrong Android signing certificate")


def check_apk_signer(info, expected):
    # Build Tools 37 labels the signer by scheme. Older tools number it.
    found = []
    for line in info.splitlines():
        if "certificate SHA-256 digest:" not in line:
            continue
        match = re.fullmatch(r"(?:Signer #\d+|V2 Signer:) certificate SHA-256 digest: (\S+)", line)
        if not match:
            raise ValueError("Unrecognized Android signer")
        found.append(match[1])
    signer(found, expected)


def sdk_tool(home, name):
    tools = Path(home, "build-tools")
    versions = [p for p in tools.iterdir() if re.fullmatch(r"\d+\.\d+\.\d+", p.name)]
    if not versions:
        raise FileNotFoundError(f"Missing Android SDK build tools for {name}")
    path = max(versions, key=lambda p: tuple(map(int, p.name.split(".")))) / name
    if not path.is_file():
        raise FileNotFoundError(f"Missing Android SDK tool {name}")
    return path


def validate(package, code, name, target, permissions, version):
    major, minor, patch = map(int, version.split("."))
    # A version rebuilt for Play has a higher code (release.yml, play_rebuild).
    wanted = major * 1000000 + minor * 1000 + patch + int(os.environ.get("PLAY_REBUILD") or 0)
    if (package, name, int(code)) != (PACKAGE, version, wanted):
        raise ValueError("Wrong Android package or version")
    if int(target) < 36:
        raise ValueError("Target SDK below 36")
    if any(permission != PERMISSION for permission in permissions):
        raise ValueError("Unexpected Android permission")


def check_apk(data, version):
    package = re.search(r"^package: name='([^']+)' versionCode='(\d+)' versionName='([^']+)'",
                        data, re.MULTILINE)
    target = re.search(r"^targetSdkVersion:'(\d+)'", data, re.MULTILINE)
    if not package or not target:
        raise ValueError("Unreadable Android badging")
    permissions = []
    for line in data.splitlines():
        if line.lstrip().startswith(("uses-permission", "uses-implied-permission")):
            match = re.search(r"name='([^']+)'", line)
            if not match:
                raise ValueError("Unreadable permission")
            permissions.append(match[1])
    validate(*package.groups(), target[1], permissions, version)


def check_aab(xml, version):
    root = ElementTree.fromstring(xml)
    sdk = root.findall("uses-sdk")
    if root.tag != "manifest" or len(sdk) != 1:
        raise ValueError("Expected one Android bundle manifest and SDK declaration")
    code = root.get(ANDROID + "versionCode", "")
    target = sdk[0].get(ANDROID + "targetSdkVersion", "")
    if not re.fullmatch(r"[0-9]+", code) or not re.fullmatch(r"[0-9]+", target):
        raise ValueError("Missing Android bundle version code or target SDK")
    permissions = [entry.get(ANDROID + "name") for entry in root
                   if entry.tag.startswith("uses-permission")]
    validate(root.get("package"), code, root.get(ANDROID + "versionName"), target, permissions, version)


def check_modules(aab):
    # bundletool dumps the base manifest below. A feature module could add its own permissions.
    with ZipFile(aab) as archive:
        manifests = [name for name in archive.namelist() if name.endswith("/manifest/AndroidManifest.xml")]
    if manifests != ["base/manifest/AndroidManifest.xml"]:
        raise ValueError("Unexpected Android bundle modules")


def output(*command):
    return subprocess.check_output(command, text=True)


def verify(aab, universal, arm64):
    expected = fingerprint(os.environ.get("ANDROID_SIGNER_SHA256", ""))
    version = json.loads(Path("src-tauri/tauri.conf.json").read_text())["version"]
    home = os.environ["ANDROID_HOME"]
    for apk in (universal, arm64):
        info = output(sdk_tool(home, "apksigner"), "verify", "--print-certs", apk)
        check_apk_signer(info, expected)
        output(sdk_tool(home, "zipalign"), "-c", "-P", "16", "4", apk)
        check_apk(output(sdk_tool(home, "aapt2"), "dump", "badging", apk), version)

    # Use the actual leaf from the bundle as a temporary trust anchor only
    # after checking its fingerprint. A Play upload key can be self-signed.
    info = output("keytool", "-J-Duser.language=en", "-printcert", "-jarfile", aab)
    signer(re.findall(r"SHA256:\s*([A-F0-9:]+)", info, re.I), expected)
    with tempfile.TemporaryDirectory() as directory:
        truststore = Path(directory, "truststore")
        pem = output("keytool", "-printcert", "-rfc", "-jarfile", aab)
        cert, = re.findall(r"-----BEGIN CERTIFICATE-----.*?-----END CERTIFICATE-----", pem, re.S)
        subprocess.run(["keytool", "-importcert", "-noprompt", "-alias", "release",
                        "-keystore", truststore, "-storepass", "public-only"],
                       input=cert + "\n", text=True, check=True)
        output("jarsigner", "-verify", "-strict", "-keystore", truststore, "-storepass",
               "public-only", aab, "release")
    bundletool = ["java", "-jar", os.environ["BUNDLETOOL"]]
    output(*bundletool, "validate", f"--bundle={aab}")
    check_modules(aab)
    check_aab(output(*bundletool, "dump", "manifest", f"--bundle={aab}", "--module=base"), version)
    print("Verified release signer, package, version, target SDK and permissions.")


if __name__ == "__main__":
    verify(*sys.argv[1:])
