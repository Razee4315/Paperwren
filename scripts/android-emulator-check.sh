#!/usr/bin/env bash
# Disposable emulator only. Every handoff and Back must reach the intended
# activity. Screenshots supplement the state checks, never replace them.
set -euo pipefail
APK="$1"
OUT="$2"
PKG=app.paperwren.docs
CALLER=com.android.settings
mkdir -p "$OUT"
TMP=$(mktemp -d)
uid=""
fail() { echo "::error::$1"; exit 1; }
app_pid() { adb shell pidof "$PKG" | tr -d '\r' | awk '{print $1}'; }
front() {
	adb shell dumpsys activity activities | python3 scripts/emulator_state.py foreground "$1"
}
words() {
	adb shell rm -f /sdcard/pw-test-ui.xml || return 1
	adb shell uiautomator dump /sdcard/pw-test-ui.xml >/dev/null 2>&1 || return 1
	adb exec-out cat /sdcard/pw-test-ui.xml | python3 scripts/emulator_state.py contains "$@"
}
showing() { front "$PKG" && words "$@" && front "$PKG"; }
wait_for() {
	local until=$((SECONDS + $1))
	shift
	until "$@"; do
		[ "$SECONDS" -lt "$until" ] || fail "Timed out waiting for $*"
		sleep 1
	done
}
shot() {
	front "$PKG" || fail "Paperwren left the foreground before $1"
	adb exec-out screencap -p > "$OUT/$1.png"
}
cleanup() {
	local result=$?
	trap - EXIT
	adb shell settings put system font_scale 1.0 || true
	adb shell rm -f /sdcard/pw-test-ui.xml /sdcard/Download/pw-test-* || true
	rm -rf "$TMP"
	if [ -n "$uid" ]; then
		adb logcat -d --uid="$uid" > "$OUT/logcat.txt" || result=1
		if grep -qE 'FATAL EXCEPTION|panicked at|Fatal signal' "$OUT/logcat.txt"; then
			echo "::error::App crash in scoped log"
			result=1
		fi
	fi
	exit "$result"
}
trap cleanup EXIT

adb wait-for-device
adb root >/dev/null
adb wait-for-device
adb shell settings put secure immersive_mode_confirmations confirmed
adb shell settings put global hide_error_dialogs 1
adb shell am wait-for-broadcast-idle >/dev/null 2>&1 || true
adb install -r "$APK"
uid=$(adb shell cmd package list packages -U "$PKG" | tr -d '\r' | sed -nE 's/.*uid:([0-9]+).*/\1/p')
[[ "$uid" =~ ^[0-9]+$ ]] || fail "Cannot scope diagnostics to Paperwren"
launch() { adb shell am start -W -a android.intent.action.MAIN -c android.intent.category.LAUNCHER -n "$PKG/.MainActivity" >/dev/null; }
launch
wait_for 60 showing 'Skip|newer WebView'
shot 01-welcome
if words 'newer WebView'; then
	[ "$(adb shell getprop ro.build.version.sdk | tr -d '\r')" = 30 ] ||
		fail "A supported image must exercise document handoff and Back"
	echo "PASS  Unsupported WebView explained. Document checks require a supported image."
	exit 0
fi

# Finish onboarding before testing handoff. Otherwise the first-run dialog can
# legitimately hold an incoming file until the user dismisses the dialog.
wait_for 15 showing '^Skip$'
center=$(adb exec-out cat /sdcard/pw-test-ui.xml | python3 scripts/emulator_state.py center Skip)
read -r x y <<< "$center"
adb shell input tap "$x" "$y"
wait_for 30 showing 'Open file' '^Skip$'
adb shell mkdir -p /sdcard/Download
for state in cold warm; do
	printf 'Paperwren probe %s 27491\n' "$state" > "$TMP/$state.txt"
	adb push "$TMP/$state.txt" "/sdcard/Download/pw-test-$state.txt" >/dev/null
done
adb push fixtures/sample.pdf /sdcard/Download/pw-test-sample.pdf >/dev/null
adb push fixtures/sample.pptx /sdcard/Download/pw-test-sample.pptx >/dev/null
adb push fixtures/viewer-regressions/photo-page.pdf /sdcard/Download/pw-test-photo.pdf >/dev/null
adb shell content call --uri content://media/ --method scan_volume --arg external_primary >/dev/null
lookup() {
	id=$(adb shell "content query --uri content://media/external/file --projection _id --where \"_display_name='pw-test-$1'\"" | tr -d '\r' | sed -nE 's/.*_id=([0-9]+).*/\1/p')
	[[ "$id" =~ ^[0-9]+$ ]]
}
hand_over() {
	local id
	wait_for 45 lookup "$1"
	# Only the shell user can grant this URI to the activity.
	adb shell "su shell am start -W -a android.intent.action.VIEW -t $2 -d content://media/external/file/$id --grant-read-uri-permission -n $PKG/.MainActivity" >/dev/null
	wait_for 60 showing "$3"
}

echo "== Back to another app after a cold and a warm handoff"
adb shell am force-stop "$PKG"
for state in cold warm; do
	adb shell am start -W -a android.settings.SETTINGS >/dev/null
	wait_for 20 front "$CALLER"
	hand_over "$state.txt" text/plain "Paperwren probe $state 27491"
	shot "02-$state"
	before=$(app_pid)
	if [ "$state" = warm ]; then
		[ "$before" = "$warm_pid" ] || fail "Warm handoff restarted Paperwren"
	fi
	adb shell input keyevent KEYCODE_BACK
	wait_for 20 front "$CALLER"
	launch
	wait_for 45 showing 'Open file'
	if [ "$state" = warm ]; then
		[ "$before" = "$(app_pid)" ] || fail "Back ended a warm app"
	fi
	warm_pid=$(app_pid)
done

echo "== PDF handoff and rotation"
hand_over sample.pdf application/pdf 'Paperwren test page 1 of 3'
shot 03-pdf
adb shell settings put system accelerometer_rotation 0
rotated() {
	adb exec-out screencap -p | python3 -c '
import struct, sys
png = sys.stdin.buffer.read()
width, height = struct.unpack(">II", png[16:24])
sys.exit(0 if (width > height) == (sys.argv[1] == "1") else 1)
' "$1"
}
for rotation in 1 0; do
	adb shell settings put system user_rotation "$rotation"
	wait_for 20 rotated "$rotation"
	wait_for 45 showing 'Paperwren test page 1 of 3'
	shot "04-rotation-$rotation"
done

echo "== A dead page is built again"
renderer_pid() {
	adb shell dumpsys activity services | python3 scripts/emulator_state.py renderer "$(app_pid)"
}
end_renderer() {
	old_renderer=$(renderer_pid)
	[[ "$old_renderer" =~ ^[0-9]+$ ]] || fail "Cannot identify this app's renderer"
	adb shell kill -9 "$old_renderer"
}
rebuilt() {
	local pid
	pid=$(renderer_pid 2>/dev/null) || return 1
	[[ "$pid" =~ ^[0-9]+$ && "$pid" != "$old_renderer" ]] && showing "$1"
}
before=$(app_pid)
end_renderer
wait_for 40 rebuilt 'Open file|Paperwren test page'
[ "$before" = "$(app_pid)" ] || fail "Renderer death ended Paperwren"
shot 05-rebuilt

echo "== A second death within a minute closes it and says so next time"
end_renderer
gone() { ! adb shell pidof "$PKG" >/dev/null; }
wait_for 30 gone
# Keep the renderer record. Append a synthetic exception so the preview must
# retain the diagnostic class while dropping the private message and path.
note="/data/user/0/$PKG/files/last-crash.txt"
adb shell "test -s '$note'" || fail "No renderer crash note"
adb shell "printf '\\njava.lang.IllegalStateException: /Private/PW53-personal.pdf\\n' >> '$note'"
launch
wait_for 30 showing 'closed unexpectedly'
wait_for 15 showing 'IllegalStateException' 'PW53-personal|/Private/'
shot 06-offer
adb shell input keyevent KEYCODE_BACK
wait_for 45 showing 'Open file'

echo "== A photographed page, and slides with large system text"
hand_over photo.pdf application/pdf 'Page 1 of 1|1 / 1'
shot 07-photo-page
adb shell settings put system font_scale 1.3
hand_over sample.pptx application/vnd.openxmlformats-officedocument.presentationml.presentation 'Quarterly Review'
shot 08-slides-large-text
echo "== A dead page after a new text size"
sleep 61 # outside the deliberate one-minute repeat-crash window
before=$(app_pid)
end_renderer
wait_for 45 rebuilt 'Open file|Quarterly Review'
[ "$before" = "$(app_pid)" ] || fail "One renderer death counted twice"
shot 09-after-text-size
echo "PASS  Handoff, Back and renderer recovery"
