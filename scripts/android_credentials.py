"""Create the two temporary files used by the Android release job."""
import base64
import os
from pathlib import Path
import sys

from verify_android import fingerprint


def property_value(value):
    # Java Properties.load(InputStream) interprets backslashes, leading
    # whitespace and ISO-8859-1 bytes. Escape UTF-16 units without logging them.
    units = value.encode("utf-16-be").hex()
    return "".join("\\u" + units[i:i + 4] for i in range(0, len(units), 4))


def write_signing_files(env, store, properties):
    fingerprint(env.get("ANDROID_SIGNER_SHA256", ""))
    for name in ("ANDROID_KEYSTORE_BASE64", "ANDROID_KEYSTORE_PASSWORD", "ANDROID_KEY_ALIAS"):
        if not env.get(name):
            raise ValueError(f"Missing {name}")
    data = base64.b64decode("".join(env["ANDROID_KEYSTORE_BASE64"].split()), validate=True)
    if not data:
        raise ValueError("Empty Android keystore")
    password = env["ANDROID_KEYSTORE_PASSWORD"]
    fields = {"storeFile": str(store.resolve()), "storePassword": password,
              "keyAlias": env["ANDROID_KEY_ALIAS"], "keyPassword": env.get("ANDROID_KEY_PASSWORD") or password}
    with store.open("xb") as handle:
        handle.write(data)
    with properties.open("x", encoding="ascii") as handle:
        for key, value in fields.items():
            print(key + "=" + property_value(value), file=handle)


if __name__ == "__main__":
    write_signing_files(os.environ, Path(sys.argv[1]), Path(sys.argv[2]))
