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


def scoped(xml):
    # A matching parent can contain another application's child. Copy only
    # the attributes needed for diagnosing a timeout, never a whole subtree.
    tree = ElementTree.fromstring(xml)
    result = ElementTree.Element("hierarchy")
    keys = ("package", "class", "text", "content-desc", "bounds", "clickable", "focused", "visible-to-user")
    for node in tree.iter("node"):
        if node.get("package") == PACKAGE:
            ElementTree.SubElement(result, "node", {key: node.get(key) for key in keys if key in node.attrib})
    if not len(result):
        raise ValueError("No Paperwren nodes")
    return ElementTree.tostring(result, encoding="unicode")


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
            value = " ".join(node.get(key, "").split())
            if value:
                yield value, center


def contains(xml, pattern, forbidden=None):
    words = [value for value, _ in visible(xml)]

    def matches(expression):
        if any(re.search(expression, w) for w in words):
            return True
        # WebView can expose adjacent words as separate accessible nodes.
        # Keep their order and require whole tokens across a node boundary.
        return bool(re.search(r"(?<!\S)(?:" + expression + r")(?!\S)", " ".join(words)))

    return bool(words) and matches(pattern) and not (forbidden and matches(forbidden))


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
    elif action == "scoped" and expected == PACKAGE:
        try:
            print(scoped(data))
        except (ElementTree.ParseError, ValueError):
            sys.exit(1)
    elif action == "center":
        print(*button_center(data, expected))
    else:
        raise ValueError("Unknown emulator check")
