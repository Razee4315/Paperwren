#!/usr/bin/env bash
# Walks an installed build through what only Android can show, on an
# emulator with `adb root`: a first start, a PDF handed over by another
# app, rotation, Back, a dead page renderer, and a second one.
# Usage: android-emulator-check.sh <apk> <folder for screenshots>
set -uo pipefail

APK="$1"
OUT="$2"
PKG=app.paperwren.docs
FAILED=0
mkdir -p "$OUT"

pass() { echo "PASS  $1"; }
fail() {
	echo "::error::$1"
	FAILED=1
}
shot() { adb exec-out screencap -p >"$OUT/$1.png"; }
app_pid() { adb shell pidof "$PKG" | tr -d '\r' | awk '{print $1}'; }
in_front() { adb shell dumpsys activity activities | grep -E 'ResumedActivity' | grep -q "$PKG"; }
# The words on screen, as a screen reader gets them.
words() {
	adb shell uiautomator dump /sdcard/ui.xml >/dev/null 2>&1
	adb exec-out cat /sdcard/ui.xml 2>/dev/null
}
# The first screen is drawn: a blank one is a tiny picture. Some images
# give uiautomator no words from a WebView; the pictures are kept then.
drawn() { [ "$(adb exec-out screencap -p | wc -c)" -gt 40000 ]; }
HAS_WORDS=1
# wait_for <seconds> <extended regex>
wait_for() {
	local until=$((SECONDS + $1))
	while [ $SECONDS -lt $until ]; do
		words | grep -qE "$2" && return 0
		sleep 1
	done
	return 1
}
# The page's own renderer, for this app only.
renderer() {
	adb shell ps -A -o PID,NAME | tr -d '\r' | grep -E 'webview.*sandboxed_process|sandboxed_process.*webview' | awk '{print $1}' | tail -1
}

adb wait-for-device
adb root >/dev/null
adb wait-for-device
adb shell settings put secure immersive_mode_confirmations confirmed
# A slow emulator's own apps stop answering, and the system's message about
# it lies over the app under test: no words are read, no picture is clear.
adb shell settings put global hide_error_dialogs 1
# Google Play services updates itself after a first start. Android then
# closes every app that uses it, this one too: it is given time to settle.
adb shell am wait-for-broadcast-idle >/dev/null 2>&1 || true
sleep 20
adb logcat -c
adb install -r "$APK" || {
	fail "the APK did not install"
	exit 1
}
adb shell dumpsys package com.google.android.webview | grep -m1 versionName || true

echo "== First start"
adb shell am start -W -n "$PKG/.MainActivity" | grep -E 'TotalTime|Status'
if wait_for 45 'Skip|newer WebView'; then
	pass "the first screen shows"
elif drawn; then
	HAS_WORDS=0
	pass "the first screen is drawn"
	echo "::warning::this image gives no words from the page; look at the pictures"
else
	fail "nothing was drawn"
fi
sleep 1
shot 01-welcome
# An image whose WebView the app does not support says so and stops here.
if words | grep -q 'newer WebView'; then
	pass "an old WebView is explained"
	exit $FAILED
fi

echo "== A PDF from another app"
adb shell mkdir -p /sdcard/Download
adb push fixtures/sample.pdf /sdcard/Download/sample.pdf >/dev/null
adb push fixtures/sample.pptx /sdcard/Download/sample.pptx >/dev/null
adb shell content call --uri content://media/ --method scan_volume --arg external_primary >/dev/null 2>&1
sleep 3
ID=$(adb shell "content query --uri content://media/external/file --projection _id --where \"_display_name='sample.pdf'\"" | tr -d '\r' | sed -nE 's/.*_id=([0-9]+).*/\1/p' | tail -1)
if [ -n "$ID" ]; then
	# As the shell user: the system refuses a grant from root.
	adb shell "su shell am start -W -a android.intent.action.VIEW -t application/pdf -d content://media/external/file/$ID --grant-read-uri-permission -n $PKG/.MainActivity" | grep -E 'Status|Error'
	if [ $HAS_WORDS = 0 ]; then
		sleep 15
	elif wait_for 45 'test page|1 / 3'; then
		pass "the PDF opens"
	else
		fail "the PDF did not open"
	fi
	if adb logcat -d | grep -E "$PKG has no access to content"; then
		fail "the PDF was handed over without access"
	fi
	sleep 2
	shot 02-pdf
else
	adb shell content query --uri content://media/external/file --projection _id:_data 2>&1 | tail -5
	fail "the media store has no id for the PDF, so opening it was not checked"
fi

echo "== Rotation"
adb shell settings put system accelerometer_rotation 0
adb shell settings put system user_rotation 1
sleep 4
shot 03-landscape
if in_front; then pass "still open in landscape"; else fail "rotation closed the app"; fi
adb shell settings put system user_rotation 0
sleep 3
shot 04-portrait-again

echo "== A dead page is built again"
BEFORE=$(app_pid)
R=$(renderer)
if [ -n "$R" ]; then
	adb shell kill -9 "$R"
	sleep 8
	shot 05-after-first-death
	AFTER=$(app_pid)
	if in_front; then pass "the app is still in front"; else fail "a dead renderer sent the app away"; fi
	if [ -n "$AFTER" ] && [ "$BEFORE" = "$AFTER" ]; then
		pass "in the same process ($AFTER)"
	else
		fail "the process changed: ${BEFORE:-none} to ${AFTER:-none}"
	fi
	if { [ $HAS_WORDS = 1 ] && wait_for 30 'Paperwren|Skip|Open'; } || drawn; then
		pass "the page is drawn again"
	else
		fail "the page stayed blank"
	fi
	shot 06-page-again

	echo "== A second death within a minute closes it and says so next time"
	R=$(renderer)
	if [ -n "$R" ]; then
		adb shell kill -9 "$R"
		sleep 6
		if in_front; then fail "the app stayed after a second death"; else pass "the app closed"; fi
		adb shell am start -W -n "$PKG/.MainActivity" >/dev/null
		if wait_for 30 'closed unexpectedly'; then pass "the next start offers the details"; else fail "no word about the close"; fi
		shot 07-offer
	fi
else
	echo "::warning::no renderer process found; the dead page was not checked"
fi

echo "== A photographed page, and slides with large system text"
# hand_over <file name> <type>: as another app does.
hand_over() {
	local id
	id=$(adb shell "content query --uri content://media/external/file --projection _id --where \"_display_name='$1'\"" | tr -d '\r' | sed -nE 's/.*_id=([0-9]+).*/\1/p' | tail -1)
	[ -n "$id" ] || return 1
	adb shell "su shell am start -W -a android.intent.action.VIEW -t $2 -d content://media/external/file/$id --grant-read-uri-permission -n $PKG/.MainActivity" | grep -E 'Status|Error'
	sleep 12
}
adb push fixtures/viewer-regressions/photo-page.pdf /sdcard/Download/photo-page.pdf >/dev/null
adb shell content call --uri content://media/ --method scan_volume --arg external_primary >/dev/null 2>&1
sleep 3
# The page is a photo with an EXIF turn, which a PDF ignores: look at the
# picture, no words tell which way up it is.
if hand_over photo-page.pdf application/pdf; then shot 08-photo-page; else echo "::warning::the photographed page was not opened"; fi
# The words of a slide keep to their boxes whatever the system's text size.
adb shell settings put system font_scale 1.3
sleep 4
if hand_over sample.pptx application/vnd.openxmlformats-officedocument.presentationml.presentation; then
	shot 09-slides-large-text
	if in_front; then pass "slides open with large system text"; else fail "slides with large system text closed the app"; fi
else
	echo "::warning::the slides were not opened"
fi

# The new text size made the screen again, and the WebView it left behind
# reports the same dead renderer: one death must not count as two.
echo "== A dead page after a new text size"
sleep 50 # past the minute in which a second death closes the app
BEFORE=$(app_pid)
R=$(renderer)
if [ -n "$R" ]; then
	adb shell kill -9 "$R"
	sleep 10
	shot 10-dead-after-text-size
	if in_front && [ "$BEFORE" = "$(app_pid)" ]; then
		pass "one death after a new text size is not taken for two"
	else
		fail "one dead renderer closed the app after a new text size"
	fi
	if drawn; then pass "the page is drawn again"; else fail "the page stayed blank"; fi
else
	fail "no renderer process found after the text size changed"
fi
adb shell settings put system font_scale 1.0

adb logcat -d >"$OUT/logcat.txt"
# A crash the walk did not cause itself.
# uiautomator can crash too, so only this app's process counts.
if grep -A1 'FATAL EXCEPTION' "$OUT/logcat.txt" | grep "Process: $PKG" ||
	grep -E 'panicked at|Fatal signal.*paperwren' "$OUT/logcat.txt"; then
	fail "the log shows a crash"
else
	pass "no crash in the log"
fi
exit $FAILED
