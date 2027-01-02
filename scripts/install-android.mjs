/**
 * Prepares the generated Android project (run after `tauri android init`):
 *
 * 1. Installs src-tauri/android/MainActivity.kt over the generated
 *    activity. The file is maintained as real Kotlin source instead of
 *    being string-patched into the template.
 * 2. Hardens AndroidManifest.xml: camera access for the scanner alone
 *    (the template adds INTERNET), backup disabled, "Open with" / "Share"
 *    intent filters for every supported document type, and an activity
 *    that is kept when the phone's settings change under it.
 * 3. Declares the FileProvider that lets "Share" and "Open in another
 *    app" hand one imported copy to another app (no permission needed),
 *    and writes its path list (res/xml/paperwren_files.xml).
 *
 * Usage:
 *   node scripts/install-android.mjs check   # validate sources only (CI)
 *   node scripts/install-android.mjs         # apply to src-tauri/gen/android
 */
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";

const ACTIVITY_SRC = "src-tauri/android/MainActivity.kt";
const GEN = "src-tauri/gen/android/app/src/main";
const ACTIVITY_DEST = `${GEN}/java/app/paperwren/docs/MainActivity.kt`;
const MANIFEST = `${GEN}/AndroidManifest.xml`;
const PROVIDER_PATHS = `${GEN}/res/xml/paperwren_files.xml`;
/** In filesDir: MainActivity and lib.rs both write what made the app
 * fail there, and the next start offers to send it. */
const CRASH_NOTE = "last-crash.txt";

/** Only the imports store is ever shareable. */
const PROVIDER_PATHS_XML = `<?xml version="1.0" encoding="utf-8"?>
<paths>
    <files-path name="imports" path="imports/" />
</paths>
`;

const PROVIDER = `
        <!-- paperwren:files -->
        <provider
            android:name=".PaperwrenFiles"
            android:authorities="\${applicationId}.files"
            android:exported="false"
            android:grantUriPermissions="true">
            <meta-data
                android:name="android.support.FILE_PROVIDER_PATHS"
                android:resource="@xml/paperwren_files" />
        </provider>
`;

export const MIME_TYPES = [
	"application/pdf",
	"application/x-pdf",
	"application/msword",
	"application/vnd.openxmlformats-officedocument.wordprocessingml.document",
	"application/vnd.ms-word.document.macroEnabled.12",
	"application/vnd.openxmlformats-officedocument.wordprocessingml.template",
	"application/vnd.ms-excel",
	"application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
	"application/vnd.ms-excel.sheet.macroEnabled.12",
	"application/vnd.ms-excel.sheet.binary.macroEnabled.12",
	"application/vnd.openxmlformats-officedocument.spreadsheetml.template",
	"application/vnd.ms-powerpoint",
	"application/vnd.openxmlformats-officedocument.presentationml.presentation",
	"application/vnd.ms-powerpoint.presentation.macroEnabled.12",
	"application/vnd.openxmlformats-officedocument.presentationml.slideshow",
	"application/vnd.oasis.opendocument.text",
	"application/vnd.oasis.opendocument.spreadsheet",
	"application/vnd.oasis.opendocument.presentation",
	"application/rtf",
	"text/rtf",
	"application/epub+zip",
	"image/png",
	"image/jpeg",
	"image/gif",
	"image/webp",
	"image/bmp",
	"image/svg+xml",
	"image/avif",
	"image/heic",
	"image/heif",
	"image/tiff",
	"application/vnd.comicbook+zip",
	"application/x-cbz",
	"text/vcard",
	"text/x-vcard",
	"text/directory",
	"model/gltf-binary",
	"text/csv",
	"text/comma-separated-values",
	"text/tab-separated-values",
	"text/markdown",
	"text/plain",
	"application/json",
	"application/xml",
	"text/xml",
	"text/html",
	"text/calendar",
	"message/rfc822",
	"application/vnd.ms-outlook",
	"application/vnd.apple.pages",
	"application/vnd.apple.numbers",
	"application/vnd.apple.keynote",
	"application/zip",
	"application/x-zip-compressed",
];

/** What mail and chat apps send a file as when they do not know what it
 * is. Taken in Share, which the reader picks for one file. Not in "Open
 * with": Paperwren would be offered for every unknown file on the phone. */
const UNKNOWN_TYPE = "application/octet-stream";

/** Many apps share by email by asking for whoever takes this type, and
 * Paperwren sends no mail: a saved message is opened, never shared in. */
const OPEN_ONLY = ["message/rfc822"];

const dataOf = (types) =>
	types
		.map((m) => `                <data android:mimeType="${m}" />`)
		.join("\n");

const FILTERS = `
            <!-- paperwren:open-with -->
            <intent-filter>
                <action android:name="android.intent.action.VIEW" />
                <category android:name="android.intent.category.DEFAULT" />
                <category android:name="android.intent.category.BROWSABLE" />
                <data android:scheme="content" />
${dataOf(MIME_TYPES)}
            </intent-filter>
            <intent-filter>
                <action android:name="android.intent.action.SEND" />
                <action android:name="android.intent.action.SEND_MULTIPLE" />
                <category android:name="android.intent.category.DEFAULT" />
${dataOf([...MIME_TYPES.filter((m) => !OPEN_ONLY.includes(m)), UNKNOWN_TYPE])}
            </intent-filter>`;

/**
 * What the phone may change while the app runs. For a change that is not
 * named here Android ends the activity and makes it anew: the page starts
 * again at Home, and the open document and anything not saved are gone.
 * A new text size did that to a form half filled in. MainActivity's
 * onConfigurationChanged hands on what the WebView does not follow by
 * itself. layoutDirection belongs to locale: a new language changes both.
 */
const CONFIG_CHANGES = [
	"orientation",
	"screenSize",
	"smallestScreenSize",
	"screenLayout",
	"density",
	"fontScale",
	"fontWeightAdjustment",
	"uiMode",
	"locale",
	"layoutDirection",
	"grammaticalGender",
	"colorMode",
	"keyboard",
	"keyboardHidden",
	"navigation",
	"touchscreen",
];

/** Android 11 and later only let an app see the apps and services it
 * names: the system's text-to-speech, for read aloud, the camera app
 * available as a fallback, and the dialler and mail app a contact
 * card hands a number or an address to. This is not a permission. */
const QUERIES = `
    <!-- paperwren:queries -->
    <queries>
        <intent>
            <action android:name="android.intent.action.TTS_SERVICE" />
        </intent>
        <intent>
            <action android:name="android.media.action.IMAGE_CAPTURE" />
        </intent>
        <intent>
            <action android:name="android.intent.action.DIAL" />
            <data android:scheme="tel" />
        </intent>
        <intent>
            <action android:name="android.intent.action.SENDTO" />
            <data android:scheme="mailto" />
        </intent>
    </queries>
`;

// CAMERA implies both features on Play. Document viewing and importing
// photos must still work on devices without a camera or autofocus.
const CAMERA_ACCESS = `<uses-permission android:name="android.permission.CAMERA" />
    <uses-feature android:name="android.hardware.camera" android:required="false" />
    <uses-feature android:name="android.hardware.camera.autofocus" android:required="false" />`;

/**
 * The system camera fallback and the WebView chooser write through a
 * FileProvider with the authority "<package>.fileprovider" into the
 * app's own Pictures folder (no storage permission: the folder is the
 * app's). The Tauri template declares that provider; where it does not,
 * this one does. MainActivity clears the photos out again.
 */
const CAMERA_PROVIDER = `
        <!-- paperwren:camera -->
        <provider
            android:name="androidx.core.content.FileProvider"
            android:authorities="\${applicationId}.fileprovider"
            android:exported="false"
            android:grantUriPermissions="true">
            <meta-data
                android:name="android.support.FILE_PROVIDER_PATHS"
                android:resource="@xml/paperwren_camera" />
        </provider>
`;
const CAMERA_PATH =
	'<external-files-path name="paperwren_camera" path="Pictures/" />';
const CAMERA_PATHS_XML = `<?xml version="1.0" encoding="utf-8"?>
<paths>
    ${CAMERA_PATH}
</paths>
`;

/** The paths file the camera's FileProvider reads, as the manifest names it. */
function cameraPathsResource(manifest) {
	const at = manifest.search(
		/android:authorities="\$\{applicationId\}\.fileprovider"/,
	);
	if (at === -1) return null;
	const end = manifest.indexOf("</provider>", at);
	const block = manifest.slice(at, end === -1 ? undefined : end);
	return block.match(/android:resource="@xml\/([\w.]+)"/)?.[1] ?? null;
}

/**
 * The camera provider's paths file: the app's own Pictures folder and
 * nothing else. The template's file hands out "." under external
 * storage and the cache, far more than the camera writes to (wry puts
 * its photo in getExternalFilesDir(Pictures)), so it is replaced, not
 * extended: what the file held before is not kept.
 */
export function reachCameraFolder(_paths) {
	return CAMERA_PATHS_XML;
}

function fail(message, content = "") {
	console.error(message + (content ? `\n---- content ----\n${content}` : ""));
	process.exit(1);
}

function balanced(src) {
	let depth = 0;
	for (const ch of src) {
		if (ch === "{") depth++;
		if (ch === "}") depth--;
		if (depth < 0) return false;
	}
	return depth === 0;
}

// A function can still compile after losing @JavascriptInterface or
// changing its callback contract. The WebView then cannot use it.
const BRIDGE_METHODS = [
	"liveCamera(): Boolean",
	"takePhoto(token: String): Boolean",
	"recoveredPhoto(): String?",
	"releasePhoto(token: String)",
	"acceptPicker(token: String)",
	"pickDocuments(token: String, pictures: Boolean, multiple: Boolean): Boolean",
	"keepDocument(target: String): Boolean",
	"sameDocument(first: String, second: String, token: String): Boolean",
	"beginRead(target: String, token: String, digitalId: Boolean): Boolean",
	"readPart(token: String, offset: Int, length: Int): String?",
	"endRead(token: String)",
	"pickFolder(token: String): Boolean",
	"listFolder(treeUri: String, extensions: String, token: String): Boolean",
	"releaseFolder(treeUri: String): Boolean",
	"speak(text: String, lang: String, rate: Double, token: String): Boolean",
	"stopSpeaking()",
	"volumeKeys(on: Boolean)",
	"saveBegin(token: String): Boolean",
	"saveChunk(token: String, base64: String): Boolean",
	"saveAbort(token: String)",
	"saveFinish(token: String, name: String, mime: String, openUris: String): Boolean",
	"readRange(target: String, offset: Long, length: Int): String?",
	"closeRange()",
	"closeRange(target: String)",
	"crashReport(): String?",
	"shareCrashReport(): Boolean",
	"copyCrashReport(): Boolean",
	"showInRecents()",
	"reach(kind: String, to: String): Boolean",
];

function missingBridge(src) {
	const methods = new Set(
		Array.from(
			src.matchAll(/^[ \t]*@JavascriptInterface\s+fun\s+([^{}=]+?)\s*[{=]/gm),
			(match) => match[1].replace(/\s+/g, " "),
		),
	);
	return BRIDGE_METHODS.find((method) => !methods.has(method));
}

function validateActivity(src) {
	const missing = missingBridge(src);
	if (missing)
		fail(`MainActivity.kt must expose @JavascriptInterface fun ${missing}`);
	const required = [
		"package app.paperwren.docs",
		"class MainActivity : TauriActivity()",
		"override fun onCreate(savedInstanceState: Bundle?)",
		"private fun restorePicker()",
		"__paperwrenRead",
		"__paperwrenSameDocument",
		"__paperwrenFolderList",
		"super.onCreate(savedInstanceState)",
		"override fun onNewIntent(intent: Intent)",
		"__paperwrenOpenFile",
		"__paperwrenHandleBack",
		"__paperwrenAndroid",
		"__paperwrenAndroidExtras",
		"__paperwrenNativeError",
		"fun immersive(on: Boolean, landscape: Boolean)",
		"fun systemBars(dark: Boolean)",
		"fun decodePicture(base64: String, token: String)",
		"__paperwrenSaved",
		// The share filter takes text/plain, and a shared link or quote
		// comes as words, not a file: the activity must read them.
		"Intent.EXTRA_TEXT",
		"fun restartedAfterCrash()",
		// .cargo/config.toml calls this from the WebView client.
		"fun onRendererGone(view: WebView, crashed: Boolean): Boolean",
		// A dead page is built again in this process. Starting a new
		// activity and killing the process lost the new start as well.
		"recreate()",
		// What ended the last run, offered at the next start.
		"noteUncaughtExceptions(filesDir)",
		"showLastCrash()",
		`"${CRASH_NOTE}"`,
		"__paperwrenDecoded",
		"__paperwrenSpoken",
		"__paperwrenVolumeKey",
		// The activity is kept for these (CONFIG_CHANGES): the page's text
		// follows the phone's only because this hands the new size on.
		"override fun onConfigurationChanged(newConfig: Configuration)",
		"webView.settings.textZoom = zoom",
		"class PaperwrenFiles : FileProvider()",
		'"$packageName.files"',
	];
	for (const needle of required) {
		if (!src.includes(needle)) fail(`MainActivity.kt is missing: ${needle}`);
	}
	const shareStart = src.indexOf("private fun shareCrash(");
	const copyStart = src.indexOf("private fun copyCrash(");
	if (
		shareStart < 0 ||
		copyStart <= shareStart ||
		src.slice(shareStart, copyStart).includes("copyCrash(") ||
		!src.includes(".setMessage(report)") ||
		!src.includes("android.content.extra.IS_SENSITIVE") ||
		src.includes("error.printStackTrace(")
	)
		fail(
			"Crash reports need sanitized details, an exact preview and a separate sensitive Copy action.",
		);
	const extStart = src.indexOf("private fun withExtension(");
	if (extStart === -1) fail("MainActivity.kt is missing withExtension().");
	const extEnd = src.indexOf("\n  }", extStart);
	const extBlock =
		extEnd === -1 ? src.slice(extStart) : src.slice(extStart, extEnd);
	for (const type of MIME_TYPES) {
		if (!extBlock.includes(`"${type}"`)) {
			fail(`MainActivity.kt withExtension() is missing MIME type: ${type}`);
		}
	}
	if (!balanced(src)) fail("MainActivity.kt has unbalanced braces.");
}

export function hardenManifest(original) {
	let src = original
		.replace(/^[ \t]*<uses-permission\b[^>]*\/>[ \t]*\r?\n/gm, "")
		.replace(
			/^[ \t]*<uses-feature\b[^>]*android:name="android\.hardware\.camera(?:\.autofocus)?"[^>]*\/>[ \t]*\r?\n/gm,
			"",
		);
	if (/android:allowBackup="true"/.test(src)) {
		src = src.replace(
			'android:allowBackup="true"',
			'android:allowBackup="false"',
		);
	} else if (!/android:allowBackup="false"/.test(src)) {
		if (!/<application\b/.test(src)) fail("No <application> tag.", src);
		src = src.replace(
			/<application\b/,
			'<application\n        android:allowBackup="false"',
		);
	}
	if (!src.includes("paperwren:open-with")) {
		const launcherEnd = src.indexOf("</intent-filter>");
		if (launcherEnd === -1) fail("No launcher intent-filter in manifest.", src);
		const at = launcherEnd + "</intent-filter>".length;
		src = src.slice(0, at) + FILTERS + src.slice(at);
	}
	if (/<uses-permission\b/.test(src))
		fail("Unexpected permission declaration in the Android template.", src);
	if (!src.includes("paperwren:files")) {
		const end = src.lastIndexOf("</application>");
		if (end === -1) fail("No </application> in manifest.", src);
		src = `${src.slice(0, end).trimEnd()}\n${PROVIDER}    ${src.slice(end)}`;
	}
	if (!src.includes("paperwren:queries")) {
		const at = src.search(/<application\b/);
		if (at === -1) fail("No <application> tag.", src);
		src = `${src.slice(0, at).trimEnd()}\n${QUERIES}    ${src.slice(at)}`;
	}
	src = src.replace(/<application\b/, `${CAMERA_ACCESS}\n    <application`);
	if (!src.includes('.fileprovider"')) {
		const end = src.lastIndexOf("</application>");
		if (end === -1) fail("No </application> in manifest.", src);
		src = `${src.slice(0, end).trimEnd()}\n${CAMERA_PROVIDER}    ${src.slice(end)}`;
	}
	if (!/launchMode="singleTask"/.test(src)) {
		src = src.replace(
			/(<activity\b[^>]*android:name="\.MainActivity")/,
			'$1\n            android:launchMode="singleTask"',
		);
	}
	// Everything the template names is kept, in case it knows of more.
	const activity = src.match(
		/<activity\b[^>]*android:name="\.MainActivity"[^>]*>/,
	)?.[0];
	if (!activity) fail("No MainActivity in manifest.", src);
	const named = activity.match(/android:configChanges="([^"]+)"/);
	const changes = `android:configChanges="${[
		...new Set([...(named?.[1].split("|") ?? []), ...CONFIG_CHANGES]),
	].join("|")}"`;
	const kept = named
		? activity.replace(named[0], changes)
		: activity.replace("<activity", `<activity\n            ${changes}`);
	return src.replace(activity, () => kept);
}

/**
 * tao before 0.37 drops the wake-up for IPC replies whenever it lands
 * together with a lifecycle event (the Looper returns the fd event and
 * the wake is lost). On Android that is exactly the moment the file
 * picker closes: the reply sits unread until some later IPC call, so
 * "Open" looks dead until the next tap. Refuse any lockfile that pulls
 * an affected tao back in.
 */
function validateTao(lock) {
	const match = lock.match(/name = "tao"\r?\nversion = "(\d+)\.(\d+)\.(\d+)"/);
	if (!match) fail("tao not found in src-tauri/Cargo.lock.");
	const [major, minor] = [Number(match[1]), Number(match[2])];
	if (major === 0 && minor < 37)
		fail(
			`tao ${match.slice(1).join(".")} loses Android IPC wake-ups; need >= 0.37.`,
		);
}

const mode = process.argv[2] ?? "apply";
const activity = readFileSync(ACTIVITY_SRC, "utf8");
validateActivity(activity);
validateTao(readFileSync("src-tauri/Cargo.lock", "utf8"));
// The Rust side writes a panic to the note the activity reads.
if (!readFileSync("src-tauri/src/lib.rs", "utf8").includes(`"${CRASH_NOTE}"`))
	fail(`src-tauri/src/lib.rs no longer writes panics to ${CRASH_NOTE}.`);

if (mode === "check") {
	const hidden = activity.replace(
		/@JavascriptInterface(\s+fun beginRead\()/,
		"$1",
	);
	if (!missingBridge(hidden))
		fail("A hidden Android reader passed bridge validation.");
	const outdated = activity.replace(
		/(fun beginRead\([^)]*\): )Boolean/,
		"$1String",
	);
	if (!missingBridge(outdated))
		fail("A stale Android reader passed bridge validation.");
	const sample = `<manifest>
    <uses-permission android:name="android.permission.INTERNET" />
    <uses-permission-sdk-23 android:name="android.permission.RECORD_AUDIO" />
    <uses-feature android:name="android.hardware.camera" android:required="true" />
    <application android:allowBackup="true">
        <activity android:name=".MainActivity" android:exported="true">
            <intent-filter>
                <action android:name="android.intent.action.MAIN" />
            </intent-filter>
        </activity>
    </application>
</manifest>`;
	const once = hardenManifest(sample);
	if (hardenManifest(once) !== once)
		fail("Manifest hardening is not idempotent.", once);
	if (
		!once.includes(CAMERA_ACCESS) ||
		once.split("<uses-permission").length !== 2 ||
		once.split("<uses-feature").length !== 3
	)
		fail("Expected camera access alone, with both features optional.", once);
	if (!once.includes('android:launchMode="singleTask"'))
		fail("launchMode missing.", once);
	// With the template's own list, and with none.
	for (const source of [
		sample,
		sample.replace(
			"<activity ",
			'<activity android:configChanges="orientation|uiMode|mcc" ',
		),
	]) {
		const out = hardenManifest(source);
		const lists = [...out.matchAll(/android:configChanges="([^"]*)"/g)];
		const handled = lists[0]?.[1].split("|") ?? [];
		const missing = CONFIG_CHANGES.find((c) => !handled.includes(c));
		if (
			lists.length !== 1 ||
			missing ||
			new Set(handled).size !== handled.length ||
			(source !== sample && !handled.includes("mcc")) ||
			hardenManifest(out) !== out
		)
			fail(`Android would rebuild the activity (${missing}).`, out);
	}
	if (!once.includes('android:name=".PaperwrenFiles"'))
		fail("FileProvider missing.", once);
	if (!once.includes("android.intent.action.TTS_SERVICE"))
		fail("Text-to-speech query missing.", once);
	if (!once.includes("android.media.action.IMAGE_CAPTURE"))
		fail("Camera query missing.", once);
	if (cameraPathsResource(once) !== "paperwren_camera")
		fail("Camera FileProvider missing.", once);
	// A template that declares the camera's provider keeps its own.
	const withProvider = hardenManifest(
		sample.replace(
			"</application>",
			'<provider android:name="androidx.core.content.FileProvider" android:authorities="${applicationId}.fileprovider"><meta-data android:resource="@xml/file_paths" /></provider></application>',
		),
	);
	if (withProvider.split('.fileprovider"').length !== 2)
		fail("Camera FileProvider declared twice.", withProvider);
	if (cameraPathsResource(withProvider) !== "file_paths")
		fail("Template's camera paths not found.", withProvider);
	// The template's broad paths give way to the Pictures folder alone.
	const root =
		'<paths><external-path name="my_images" path="." /><cache-path name="c" path="." /></paths>';
	for (const paths of [root, "<paths>\n</paths>", ""]) {
		const out = reachCameraFolder(paths);
		if (out !== CAMERA_PATHS_XML || /path="\."/.test(out))
			fail("Camera paths not narrowed to Pictures.", out);
	}
	// "Open with" takes content:// only: a file:// address could name
	// the app's own private files.
	if (/android:scheme="file"/.test(once))
		fail("Intent filter still takes file://.", once);
	if (once.indexOf("<queries>") > once.indexOf("<application"))
		fail("<queries> must come before <application>.", once);
	// Each type appears once per filter (open-with, share), exactly.
	for (const type of MIME_TYPES) {
		const found = once.split(`android:mimeType="${type}"`).length - 1;
		if (found !== (OPEN_ONLY.includes(type) ? 1 : 2))
			fail(`Intent filters list ${type} ${found} times.`, once);
	}
	// A file of unknown type is taken in Share alone.
	const unknown = once.split(`android:mimeType="${UNKNOWN_TYPE}"`);
	if (
		unknown.length !== 2 ||
		!unknown[0].includes("android.intent.action.SEND")
	)
		fail(`${UNKNOWN_TYPE} belongs in the share filter only.`, once);
	if (new Set(MIME_TYPES).size !== MIME_TYPES.length)
		fail("MIME_TYPES repeats a type.");
	console.log(
		"Android sources OK: activity validated, manifest patch idempotent, tao >= 0.37.",
	);
	process.exit(0);
}

if (!existsSync(ACTIVITY_DEST) || !existsSync(MANIFEST)) {
	fail("Generated Android project not found. Run `tauri android init` first.");
}
const generated = readFileSync(ACTIVITY_DEST, "utf8");
if (!generated.includes("TauriActivity")) {
	fail(
		"Generated MainActivity no longer extends TauriActivity; review the template.",
		generated,
	);
}
writeFileSync(ACTIVITY_DEST, activity);
writeFileSync(MANIFEST, hardenManifest(readFileSync(MANIFEST, "utf8")));
mkdirSync(`${GEN}/res/xml`, { recursive: true });
writeFileSync(PROVIDER_PATHS, PROVIDER_PATHS_XML);
const manifest = readFileSync(MANIFEST, "utf8");
const cameraResource = cameraPathsResource(manifest);
if (!cameraResource) fail("No camera FileProvider in the manifest.", manifest);
const cameraFile = `${GEN}/res/xml/${cameraResource}.xml`;
writeFileSync(cameraFile, reachCameraFolder(""));
console.log(
	"Installed MainActivity.kt, hardened AndroidManifest.xml, declared the share and camera FileProviders.",
);
