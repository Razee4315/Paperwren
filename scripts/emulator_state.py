"""Read only the foreground activity, its visible words and its WebView binding."""
import re
import sys
from xml.etree import ElementTree

PACKAGE = "app.paperwren.docs"


def foreground(activities):
    for key in ("topResumedActivity", "mResumedActivity", "ResumedActivity"):
        lines = [line for line in activities.splitlines() if re.search(rf"\b{key}\s*[:=]", line)]
        if lines:
            packages = {m[1] for line in lines if (m := re.search(r"\bu\d+\s+([\w.]+)/", line))}
            return packages.pop() if len(packages) == 1 else None
    return None


def visible(xml):
    try:
        tree = ElementTree.fromstring(xml)
    except ElementTree.ParseError:
        return
    for node in tree.iter("node"):
        if node.get("package") != PACKAGE or node.get("visible-to-user") == "false":
            continue
        center = None
        if "bounds" in node.attrib:
            match = re.fullmatch(r"\[(\d+),(\d+)\]\[(\d+),(\d+)\]", node.get("bounds"))
            if not match:
                continue
            x, y, right, bottom = map(int, match.groups())
            if right <= x or bottom <= y:
                continue
            center = (x + (right - x) // 2, y + (bottom - y) // 2)
        for key in ("text", "content-desc"):
            if node.get(key):
                yield node.get(key), center


def contains(xml, pattern, forbidden=None):
    words = [value for value, _ in visible(xml)]
    return any(re.search(pattern, w) for w in words) and not (
        forbidden and any(re.search(forbidden, w) for w in words))


def button_center(xml, pattern):
    centers = {center for value, center in visible(xml) if center and re.fullmatch(pattern, value)}
    if len(centers) != 1:
        raise ValueError("No unique visible button")
    return centers.pop()


def renderer(services, owner):
    # Multiple WebViews may exist. Only ever choose the isolated service
    # with the current Paperwren process listed as a binding client.
    matches = set()
    for block in re.split(r"(?m)^\s*\* ServiceRecord\{", services)[1:]:
        client = rf"Client AppBindRecord[^\n]*\b{re.escape(owner)}:{re.escape(PACKAGE)}/"
        if not re.search(client, block):
            continue
        match = re.search(r"app=ProcessRecord\{\S+ (\d+):[^\n]*sandboxed_process", block)
        if match:
            matches.add(match[1])
    if len(matches) != 1:
        raise ValueError("No unique renderer bound to Paperwren")
    return matches.pop()


if __name__ == "__main__":
    action, expected, *options = sys.argv[1:]
    data = sys.stdin.read()
    if action == "renderer":
        print(renderer(data, expected))
    elif action == "foreground":
        sys.exit(0 if foreground(data) == expected else 1)
    elif action == "contains":
        sys.exit(0 if contains(data, expected, *options) else 1)
    elif action == "center":
        print(*button_center(data, expected))
    else:
        raise ValueError("Unknown emulator check")
