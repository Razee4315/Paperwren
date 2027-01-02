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
ui_pid=""
ui_dir=/data/local/tmp
ui_xml=/sdcard/pw-test-ui.xml
declare -A app_pids=()
fail() { echo "::error::$1"; exit 1; }
app_pid() { adb shell pidof "$PKG" | tr -d '\r' | awk '{print $1}'; }
remember_pid() {
	local pid
	pid=$(app_pid) || return 1
	[[ "$pid" =~ ^[1-9][0-9]*$ ]] || return 1
	app_pids[$pid]=1
}
app_log() {
	local options pid
	options=$(adb logcat --help 2>&1 || true)
	if [[ "$options" == *--uid* ]]; then
		adb logcat -d --uid="$uid"
		return
	fi
	# API 30 lacks --uid. Capture each process observed after an app
	# start, including the ones ended by force-stop and renderer tests.
	(( ${#app_pids[@]} > 0 )) || return 1
	for pid in "${!app_pids[@]}"; do
		adb logcat -d --pid="$pid" || return 1
	done
}
activity_state() {
	adb shell dumpsys activity activities && adb shell dumpsys window displays
}
front() {
	activity_state | python3 scripts/emulator_state.py foreground "$1" --window
}
describe_state() {
	local pid
	activity_state | python3 scripts/emulator_state.py status || true
	if pid=$(app_pid) && [[ "$pid" =~ ^[1-9][0-9]*$ ]]; then
		echo "Paperwren PID $pid"
	else
		echo "No Paperwren PID found"
	fi
	adb shell dumpsys power | sed -nE 's/^[[:space:]]*(mWakefulness=[A-Za-z]+).*/\1/p' || true
	adb shell dumpsys activity exit-info "$PKG" | sed -nE 's/.* reason=([0-9]+).*/Paperwren exit reason \1/p' | head -3 || true
}
start_activity() {
	local status
	# am can exit successfully despite reporting a launch error.
	status=$(adb shell "$@" 2>&1) && grep -Eq '^Status:[[:space:]]+ok[[:space:]]*$' <<< "$status" || {
		printf '%s\n' "$status" >&2
		fail "Activity did not start"
	}
}
start_reader() {
	ui_xml=$ui_dir/pw-ui.xml
	adb shell "cd $ui_dir && rm -f pw-ui.ready pw-ui.request pw-ui.stop pw-ui.xml pw-ui.jar"
	adb push "$RUNNER_TEMP/pw-ui.jar" "$ui_dir/pw-ui.jar" >/dev/null
	adb shell chmod 444 "$ui_dir/pw-ui.jar"
	# Android 12's default reporter loads android.test.RepetitiveTest
	# before the first test. The stock launcher omits its base library.
	adb shell uiautomator runtest pw-ui.jar /system/framework/android.test.base.jar \
		-c paperwren.ci.ScreenReader -s >"$TMP/reader.log" 2>&1 &
	ui_pid=$!
	timeout 25s adb shell "until [ -f $ui_dir/pw-ui.ready ]; do sleep 0.1; done" ||
		fail "UI Automator session did not start"
}
read_screen() {
	if [ -n "$ui_pid" ]; then
		# A second UI Automator client would disconnect the first. Only
		# read after the single writer acknowledges this request.
		kill -0 "$ui_pid" 2>/dev/null || fail "UI Automator session ended"
		timeout 15s adb shell "cd $ui_dir && touch pw-ui.request &&
			while [ -f pw-ui.request ]; do sleep 0.1; done" ||
			fail "UI Automator did not acknowledge the screen request"
		adb shell test -s "$ui_xml" || { echo "No active window root" >&2; return 1; }
	else
		adb shell rm -f "$ui_xml" || return 1
		timeout 15s adb shell uiautomator dump "$ui_xml" >/dev/null 2>&1 || return 1
	fi
	adb exec-out cat "$ui_xml" > "$TMP/ui.xml" && [ -s "$TMP/ui.xml" ]
}
seen() { python3 scripts/emulator_state.py contains "$@" < "$TMP/ui.xml"; }
words() { read_screen && seen "$@"; }
showing() { front "$PKG" && words "$@" && front "$PKG"; }
timeout_evidence() {
	describe_state
	# This walk uses only synthetic fixtures in a disposable emulator.
	# Never publish an old dump, another package's nodes or the caller's screen.
	front "$PKG" || return 0
	if read_screen &&
		python3 scripts/emulator_state.py scoped "$PKG" < "$TMP/ui.xml" > "$TMP/timeout.xml" &&
		front "$PKG"; then
		cp "$TMP/timeout.xml" "$OUT/timeout.xml" || true
	fi
	if front "$PKG" && timeout 15s adb exec-out screencap -p > "$TMP/timeout.png" &&
		[ -s "$TMP/timeout.png" ] && front "$PKG"; then
		cp "$TMP/timeout.png" "$OUT/timeout.png"
	fi
}
wait_for() {
	local until=$((SECONDS + $1))
	shift
	until "$@"; do
		if [ "$SECONDS" -ge "$until" ]; then
			timeout_evidence || true
			fail "Timed out waiting for $*"
		fi
		sleep 1
	done
}
shot() {
	front "$PKG" || fail "Paperwren left the foreground before $1"
	adb exec-out screencap -p > "$TMP/$1.png"
	front "$PKG" || fail "Paperwren left the foreground during $1"
	mv "$TMP/$1.png" "$OUT/$1.png"
}
cleanup() {
	local result=$?
	trap - EXIT
	if [ -n "$ui_pid" ]; then
		adb shell touch "$ui_dir/pw-ui.stop" || true
		if ! timeout 5s tail --pid="$ui_pid" -f /dev/null; then
			kill "$ui_pid" 2>/dev/null || true
		fi
		wait "$ui_pid" || true
		if [ "$result" != 0 ]; then
			grep -oE '(java[.a-zA-Z]+(Exception|Error)|(com\.android\.uiautomator|android\.test|paperwren\.ci|junit\.framework)[.a-zA-Z0-9_]+)' "$TMP/reader.log" | head -8 || true
		fi
		adb shell "cd $ui_dir && rm -f pw-ui.ready pw-ui.request pw-ui.stop pw-ui.xml pw-ui.jar" || true
	fi
	adb shell settings put system font_scale 1.0 || true
	adb shell wm density reset || true
	adb shell rm -f /data/local/tmp/webview-command-line || true
	adb shell rm -f /sdcard/pw-test-ui.xml /sdcard/Download/pw-test-* || true
	rm -rf "$TMP"
	if [ -n "$uid" ]; then
		if ! app_log > "$OUT/logcat.txt"; then
			echo "::error::Cannot capture scoped app logs"
			if [ "$result" = 0 ]; then result=1; fi
		fi
		if grep -qE 'FATAL EXCEPTION|panicked at|Fatal signal' "$OUT/logcat.txt"; then
			echo "::error::App crash in scoped log"
			if [ "$result" = 0 ]; then result=1; fi
		fi
	fi
	exit "$result"
}
trap cleanup EXIT

adb wait-for-device
adb root >/dev/null
adb wait-for-device
echo "Guest EGL: $(adb shell getprop ro.hardware.egl)"
sdk=$(adb shell getprop ro.build.version.sdk | tr -d '\r')
# Prepare the accessibility tree even before the first screen query.
adb shell "echo '_ --force-renderer-accessibility' > /data/local/tmp/webview-command-line"
adb shell settings put secure immersive_mode_confirmations confirmed
adb shell settings put global hide_error_dialogs 1
adb shell svc power stayon true
unlock() {
	adb shell input keyevent KEYCODE_WAKEUP && adb shell wm dismiss-keyguard
}
adb shell am wait-for-broadcast-idle >/dev/null 2>&1 || true
# A first-boot Play services update can close apps that started too early.
sleep 20
adb install -r "$APK"
if [ "$sdk" = 31 ]; then start_reader; fi
uid=$(adb shell cmd package list packages -U "$PKG" | tr -d '\r' | sed -nE 's/.*uid:([0-9]+).*/\1/p')
[[ "$uid" =~ ^[0-9]+$ ]] || fail "Cannot scope diagnostics to Paperwren"
launch() {
	start_activity am start -W -a android.intent.action.MAIN -c android.intent.category.LAUNCHER -n "$PKG/.MainActivity"
	remember_pid
}
unlock
launch
welcome_start=$SECONDS
welcome_retried=0
welcome_ready() {
	showing 'Skip|newer WebView' && return 0
	# First-boot services can take focus while WebView starts. Retry only
	# this launcher intent, never a handoff, Back or renderer recovery.
	if (( !welcome_retried && SECONDS - welcome_start >= 15 )) && ! front "$PKG"; then
		welcome_retried=1
		describe_state
		unlock || fail "Cannot wake the emulator"
		launch || fail "Cannot restart onboarding"
	fi
	return 1
}
wait_for 75 welcome_ready
shot 01-welcome
if words 'newer WebView'; then
	[ "$sdk" = 30 ] ||
		fail "A supported image must exercise document handoff and Back"
	echo "PASS  Unsupported WebView explained. Document checks require a supported image."
	exit 0
fi

# Finish onboarding before testing handoff. Otherwise the first-run dialog can
# legitimately hold an incoming file until the user dismisses the dialog.
skip_taps=0
finish_onboarding() {
	local center x y
	showing 'Open file' '^Skip$|Read your documents' && [ "$skip_taps" -gt 0 ] && return 0
	# An initial tap can be lost while the WebView gets focus. Only retry
	# on the same first page and compute the position from a fresh dump.
	[ "$skip_taps" -lt 2 ] && showing 'Read your documents' || return 1
	center=$(python3 scripts/emulator_state.py center Skip < "$TMP/ui.xml") || return 1
	read -r x y <<< "$center"
	front "$PKG" || return 1
	adb shell input tap "$x" "$y" || fail "Could not tap Skip"
	skip_taps=$((skip_taps + 1))
	return 1
}
wait_for 45 finish_onboarding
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
	start_activity "su shell am start -W -a android.intent.action.VIEW -t $2 -d content://media/external/file/$id --grant-read-uri-permission -n $PKG/.MainActivity"
	remember_pid
	wait_for 60 showing "$3"
}

recents() { adb shell dumpsys activity -a recents | python3 scripts/emulator_state.py recents "$1"; }
# Tap the one button with these words on the screen last read.
tap_seen() {
	local center x y
	center=$(python3 scripts/emulator_state.py center "$1" < "$TMP/ui.xml") || return 1
	read -r x y <<< "$center"
	adb shell input tap "$x" "$y"
}

# Keep camera permissions and the unsaved photo out of the handoff tests.
if [ "${3:-documents}" = camera ]; then
	[ "$sdk" = 34 ] || fail "Expected the live camera emulator"
	echo "== Live camera permission, capture and release"
	wait_for 45 showing 'Scan a document'
	tap_seen 'Scan a document' || fail "Cannot open Scan from Home"
	wait_for 45 showing '^Take a photo$'
	permissions=$(adb shell dumpsys package "$PKG")
	[[ "$permissions" == *android.permission.CAMERA* && "$permissions" != *'android.permission.CAMERA: granted=true'* ]] ||
		fail "Scan must open with camera permission still ungranted"
	shot 10-scan-before-permission
	tap_seen 'Take a photo' || fail "Cannot start the camera"

	# No pre-grant. Confirm the actual system prompt, then tap it once.
	camera_prompt() {
		local button
		read_screen || return 1
		button=$(python3 scripts/emulator_state.py camera-grant < "$TMP/ui.xml") || return 1
		read -r controller grant_x grant_y <<< "$button"
		front "$controller"
	}
	wait_for 40 camera_prompt
	adb shell input tap "$grant_x" "$grant_y"
	camera_active() {
		local ops
		ops=$(adb shell cmd appops get "$PKG" CAMERA) || return 1
		[[ "$ops" == *"(running)"* ]]
	}
	camera_released() {
		local ops
		ops=$(adb shell cmd appops get "$PKG" CAMERA) || return 1
		[[ "$ops" == *"duration="* && "$ops" != *"(running)"* ]]
	}
	wait_for 60 showing 'Auto capture'
	wait_for 20 camera_active
	shot 11-live-camera
	tap_seen 'Take a photo' || fail "Cannot find the live shutter"
	wait_for 45 showing '\b1 page\b'
	# WebView may consume a first tap for focus under software rendering.
	# Re-read the view and retry once only on the same captured page.
	finish_taps=0
	camera_closed() {
		showing 'Remove page 1' 'Auto capture' && [ "$finish_taps" -gt 0 ] && return 0
		[ "$finish_taps" -lt 2 ] && showing '^Auto capture$' && seen '^1 page$' || return 1
		tap_seen 'Done' || return 1
		finish_taps=$((finish_taps + 1))
		return 1
	}
	wait_for 60 camera_closed
	wait_for 20 camera_released
	shot 12-camera-closed
	echo "PASS  Camera started on request, captured one page and stopped"
	exit 0
fi

echo "== Back to another app after a cold and a warm handoff"
adb shell am force-stop "$PKG"
for state in cold warm; do
	start_activity am start -W -a android.settings.SETTINGS
	wait_for 20 front "$CALLER"
	hand_over "$state.txt" text/plain "Paperwren probe $state 27491"
	shot "02-$state"
	before=$(app_pid)
	if [ "$state" = warm ]; then
		[ "$before" = "$warm_pid" ] || fail "Warm handoff restarted Paperwren"
	fi
	adb shell input keyevent KEYCODE_BACK
	wait_for 20 front "$CALLER"
	if [ "$state" = cold ]; then
		# Settings can resume before finishAndRemoveTask tears down the
		# last Tauri window. Start the warm case in a fresh process.
		adb shell am force-stop "$PKG"
		wait_for 20 front "$CALLER"
	fi
	launch
	wait_for 45 showing 'Open file'
	if [ "$state" = warm ]; then
		[ "$before" = "$(app_pid)" ] || fail "Back ended a warm app"
	fi
	warm_pid=$(app_pid)
done

echo "== Opened from another app it stays out of recent apps, until a tool opens"
adb shell am force-stop "$PKG"
hand_over sample.pdf application/pdf 'Paperwren test page 1 of 3'
recents hidden || fail "A file from another app is in recent apps"
tool_listed() {
	recents listed && return 0
	# A first tap can be lost while the WebView gets focus.
	showing 'Fill & sign' && tap_seen 'Fill & sign'
	return 1
}
wait_for 45 tool_listed
shot 02-tool
adb shell am force-stop "$PKG"
launch
wait_for 45 showing 'Open file'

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
	local owner
	owner=$(app_pid) || return 1
	adb shell dumpsys activity services | python3 scripts/emulator_state.py renderer "$owner"
}
end_renderer() {
	old_renderer=$(renderer_pid) || fail "Cannot identify this app's renderer"
	[[ "$old_renderer" =~ ^[1-9][0-9]*$ ]] && (( old_renderer > 2 )) || fail "Invalid renderer PID"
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
# The page says it in one line, which goes again after a while: read the
# screen once per try. The details come only when they are asked for.
offer_taps=0
offer_opened() {
	read_screen && front "$PKG" || return 1
	[ "$offer_taps" -gt 0 ] && seen 'IllegalStateException' 'PW53-personal|/Private/' && return 0
	seen 'closed unexpectedly' 'IllegalStateException' || return 1
	tap_seen 'Show details' && offer_taps=$((offer_taps + 1))
	return 1
}
wait_for 45 offer_opened
shot 06-offer
adb shell input keyevent KEYCODE_BACK
wait_for 45 showing 'Open file'
adb shell "test ! -e '$note'" || fail "The crash note was told but kept"

echo "== A new text size and a new display size keep the open document"
text_height() { words "$1" && python3 scripts/emulator_state.py height "$1" < "$TMP/ui.xml"; }
plain=$(text_height Tools) || fail "Cannot measure the text on Home"
before=$(app_pid)
hand_over photo.pdf application/pdf 'Page 1 of 1|1 / 1'
shot 07-photo-page
density=$(adb shell wm density | tr -d '\r' | sed -nE 's/^Physical density: ([0-9]+)$/\1/p')
[[ "$density" =~ ^[1-9][0-9]*$ ]] || fail "Cannot read the display density"
for change in "settings put system font_scale 1.3" "wm density $((density * 6 / 5))" "wm density reset"; do
	adb shell "$change"
	adb shell am wait-for-broadcast-idle >/dev/null
	# An activity made anew starts at Home. Give that time to happen.
	sleep 5
	wait_for 20 showing 'Page 1 of 1|1 / 1'
done
[ "$before" = "$(app_pid)" ] || fail "A new text or display size ended Paperwren"
shot 07-photo-larger-text
# Back puts the document away and steps behind the app before it.
adb shell input keyevent KEYCODE_BACK
behind() { ! front "$PKG"; }
wait_for 20 behind
launch
wait_for 45 showing 'Open file'
larger=$(text_height Tools) || fail "Cannot measure the larger text on Home"
(( larger * 100 >= plain * 115 )) || fail "The page did not follow the text size ($plain to $larger px)"

echo "== Slides with large system text"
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
