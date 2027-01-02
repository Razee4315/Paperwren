"""Read only the foreground activity, its visible words and its WebView binding."""
import re
import sys
from xml.etree import ElementTree

PACKAGE = "app.paperwren.docs"


# ActivityTaskManagerService emits ResumedActivity across Android 11–14.
# Per-task records use mResumedActivity or topResumedActivity. DisplayContent
# separately reports the focused app and the window actually receiving input.
_FIELD = re.compile(r"^\s*(ResumedActivity|topResumedActivity|mResumedActivity|mFocusedApp|mCurrentFocus)\s*[:=]\s*(.*)$")
_COMPONENT = r"[0-9a-fA-F]+\s+(u\d+)\s+([A-Za-z]\w*(?:\.[A-Za-z]\w*)*)/[.\w$]+"
_ACTIVITY = re.compile(r"ActivityRecord\{" + _COMPONENT + r"\s+t\d+\}", re.ASCII)
_WINDOW = re.compile(r"Window\{" + _COMPONENT + r"\}", re.ASCII)


def focus_state(activities, require_window=True):
    fields = {}
    for line in activities.splitlines():
        field = _FIELD.match(line)
        if not field:
            continue
        key, value = field.groups()
        match = (_WINDOW if key == "mCurrentFocus" else _ACTIVITY).fullmatch(value.strip())
        # Keep even an unrecognized record. A null/transition/overlay window
        # cannot be ignored in favor of a previously resumed app.
        fields.setdefault(key, set()).add(match.groups() if match else None)

    resumed = fields.get("topResumedActivity", set()) | fields.get("ResumedActivity", set())
    if not resumed:
        resumed = fields.get("mResumedActivity", set())
    focused = fields.get("mFocusedApp", set())
    window = fields.get("mCurrentFocus", set())
    owners = resumed | focused | window
    # A window title by itself does not identify the owning activity.
    owner = None
    if (resumed or focused) and len(owners) == 1 and None not in owners:
        if window or (not require_window and not focused):
            owner = next(iter(owners))[1]

    def describe(records):
        if not records:
            return "missing"
        if len(records) != 1:
            return "ambiguous"
        record = next(iter(records))
        return record[1] if record else "unavailable"

    # Never copy activity names, titles, intents or raw dump lines into CI.
    status = (f"foreground={owner or 'unconfirmed'} resumed={describe(resumed)} "
              f"app={describe(focused)} window={describe(window)}")
    return owner, status


def foreground(activities, require_window=False):
    return focus_state(activities, require_window)[0]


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
        box = None
        if "bounds" in node.attrib:
            match = re.fullmatch(r"\[(\d+),(\d+)\]\[(\d+),(\d+)\]", node.get("bounds"))
            if not match:
                continue
            x, y, right, bottom = box = tuple(map(int, match.groups()))
            if right <= x or bottom <= y:
                continue
        for key in ("text", "content-desc"):
            value = " ".join(node.get(key, "").split())
            if value:
                yield value, box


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
    centers = {(x + (right - x) // 2, y + (bottom - y) // 2)
               for value, box in visible(xml) if box and re.fullmatch(pattern, value)
               for x, y, right, bottom in [box]}
    if len(centers) != 1:
        raise ValueError("No unique visible button")
    return centers.pop()


def camera_grant(xml):
    """Only the system's foreground grant for Paperwren's camera request.

    The ordinary app selectors must never see another package's controls.
    """
    tree = ElementTree.fromstring(xml)
    controllers = {"com.android.permissioncontroller", "com.google.android.permissioncontroller"}
    matches = []
    for package in controllers:
        nodes = [n for n in tree.iter("node") if n.get("package") == package
                 and n.get("visible-to-user") != "false"]
        text = " ".join(n.get("text", "") for n in nodes)
        if "Paperwren" not in text or not re.search(r"take pictures|camera", text, re.I):
            continue
        for node in nodes:
            if (not node.get("resource-id", "").endswith(":id/permission_allow_foreground_only_button")
                    or node.get("enabled") != "true" or node.get("clickable") != "true"):
                continue
            box = re.fullmatch(r"\[(\d+),(\d+)\]\[(\d+),(\d+)\]", node.get("bounds", ""))
            if box:
                x, y, right, bottom = map(int, box.groups())
                if x < right and y < bottom:
                    matches.append((package, (x + right) // 2, (y + bottom) // 2))
    if len(matches) != 1:
        raise ValueError("No unique camera permission button")
    return matches[0]


def height(xml, pattern):
    """How tall a line of the page's text is drawn, in pixels."""
    heights = {box[3] - box[1] for value, box in visible(xml) if box and re.fullmatch(pattern, value)}
    if not heights:
        raise ValueError("No such visible text")
    return min(heights)


def recents(tasks):
    """Whether the newest Paperwren task is "listed" in the phone's recent
    apps or "hidden" from them (FLAG_ACTIVITY_EXCLUDE_FROM_RECENTS)."""
    for block in re.split(r"(?m)^\s*\* Recent #\d+: ", tasks)[1:]:
        if not re.match(rf"Task(?:Record)?\{{[^\n]*\bA=(?:\d+:)?{re.escape(PACKAGE)}\b", block):
            continue
        intent = re.search(r"(?m)^\s*intent=\{([^\n]*)\}", block)
        if not intent:
            raise ValueError("The recent task has no intent")
        flags = re.search(r"\bflg=0x([0-9a-f]+)", intent[1])
        return "hidden" if flags and int(flags[1], 16) & 0x00800000 else "listed"
    raise ValueError("No recent Paperwren task")


def renderer(services, owner):
    def check_pid(pid):
        # The result goes to kill. Reject process groups, reserved processes
        # and values that would wrap when read as a signed process ID.
        if (not isinstance(pid, str) or not re.fullmatch(r"[1-9][0-9]{0,9}", pid)
                or not 2 < int(pid) <= 2_147_483_647):
            raise ValueError("Invalid process ID for renderer lookup")

    # An empty pidof result would match the colon after any client's PID.
    check_pid(owner)
    # Multiple WebViews may exist. Only ever choose the isolated service
    # with the current Paperwren process listed as a binding client.
    client = rf"Client AppBindRecord[^\n]*[ \t]{owner}:{re.escape(PACKAGE)}/"
    matches = set()
    for block in re.split(r"(?m)^\s*\* ServiceRecord\{", services)[1:]:
        if not re.search(client, block):
            continue
        match = re.search(r"\bapp=ProcessRecord\{\S+[ \t]+([^:\s]*):[^\n]*sandboxed_process", block)
        if match:
            check_pid(match[1])
            if match[1] == owner:
                raise ValueError("The renderer cannot be the Paperwren process")
            matches.add(match[1])
    if len(matches) != 1:
        raise ValueError("No unique renderer bound to Paperwren")
    return matches.pop()


if __name__ == "__main__":
    action, *args = sys.argv[1:]
    data = sys.stdin.read()
    if action == "status":
        print(focus_state(data)[1])
        sys.exit(0)
    if action == "camera-grant":
        try:
            print(*camera_grant(data))
        except (ElementTree.ParseError, ValueError):
            sys.exit(1)
        sys.exit(0)
    expected, *options = args
    if action == "renderer":
        print(renderer(data, expected))
    elif action == "foreground":
        sys.exit(0 if foreground(data, "--window" in options) == expected else 1)
    elif action == "contains":
        sys.exit(0 if contains(data, expected, *options) else 1)
    elif action == "scoped" and expected == PACKAGE:
        try:
            print(scoped(data))
        except (ElementTree.ParseError, ValueError):
            sys.exit(1)
    elif action == "center":
        print(*button_center(data, expected))
    elif action == "height":
        print(height(data, expected))
    elif action == "recents":
        sys.exit(0 if recents(data) == expected else 1)
    else:
        raise ValueError("Unknown emulator check")
