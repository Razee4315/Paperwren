/**
 * The single platform boundary. Everything the UI needs from the
 * host (pick a file, read bytes, persist JSON, manage imported
 * copies) goes through `backend`, which is the Tauri implementation
 * in the app and an in-browser implementation in dev/tests.
 */

import {
	androidCall,
	androidCallWithToken,
	androidToken,
	cancelAndroidCall,
} from "./androidRequests";
import { isDesktop, isMac, isTauri } from "./env";
import { OpenError, type RefusedFile, classifyError } from "./errors";
import {
	storedFileClear,
	storedFileGet,
	storedFilePut,
	storedFileStats,
} from "./fileStore";
import {
	type FileFormat,
	KEPT_EXTENSIONS,
	MAX_WHOLE_READ_BYTES,
	PICKER_EXTENSIONS,
	SCRIPT_EXTENSIONS,
	extensionOf,
	formatFromName,
	mimeOf,
} from "./formats";
import { compareNames, formatNumber, msg, t } from "./i18n";
import {
	INCOMPLETE_COPY_NOTE,
	OPEN_FILE,
	holdSources,
	openDocuments,
	openHeader,
	openPaths,
	saveAsking,
	saveRefused,
	watchOpen,
} from "./openFiles";
import { idForReopen, managedRelPath } from "./recents";
import {
	type Renamed,
	documentRenamed,
	originRenamed,
	renameRefused,
	renameWay,
} from "./rename";
import {
	type ExpectedValue,
	StoreChanged,
	createCheckedWriter,
	sameStoredValue,
} from "./serializedWriter";
import { type DocumentInfo, asBytes } from "./shellFiles";
import type { OpenRequest, Reopen } from "./types";

export interface ImportsStats {
	bytes: number;
	files: number;
}

/** A file the user is looking at, as other apps need it described. */
export interface FileRef {
	name: string;
	format: FileFormat;
	reopen: Reopen;
	/** A file Paperwren does not open (lib/fileKinds.ts): the type other
	 * apps know it by, and whether it may be given to one. */
	other?: { mime: string; handOn: boolean };
}

/** What this platform can do with a given file. */
export interface FileAbilities {
	/** Send it to another app or person (system share sheet). */
	share: boolean;
	/** The share falls back to saving a copy (no share sheet here). */
	shareIsDownload: boolean;
	/** Save a copy of it as a new file, where the reader picks. */
	saveCopy: boolean;
	/** Open it in another installed app. */
	openWith: boolean;
	/** Show it in the system file manager. */
	reveal: boolean;
	/** Give it a new name. */
	rename: boolean;
	/** A rename reaches the file itself (or is tried there). False where
	 * only the name it goes by in Paperwren can change: a copy the app
	 * holds, whose original is out of reach. */
	renameOriginal: boolean;
}

/** A folder the user chose to browse from Home. */
export interface Folder {
	/** Stable identity: the path or tree URI. */
	id: string;
	name: string;
	/** The provider or final write has not yet confirmed removal. */
	releasing?: true;
	source:
		| { kind: "path"; path: string } // desktop
		| { kind: "tree"; uri: string } // Android (Storage Access Framework)
		| { kind: "browser"; key: string }; // dev / web preview
}

/** A document found in a browsed folder. */
export interface FolderFile {
	name: string;
	size: number;
	/** Last modified, ms since the epoch; 0 when unknown. */
	modified: number;
	/** Sub-folder inside the browsed folder ("" for its top level). */
	folder: string;
	request: OpenRequest;
}

export interface FolderListing {
	/** "partial": something in the folder could not be read. */
	status: "ready" | "empty" | "revoked" | "unavailable" | "partial";
	files: FolderFile[];
	/** The folder holds more than FOLDER_LIMITS, and `files` are the
	 * newest. Nothing went wrong, so this is no reason to try again. Ask it
	 * before `status`: a limit reached before any document was found comes
	 * as "partial", never as "empty". */
	limited?: true;
}

/** What a scan found. A scan that stopped early says nothing of the rest,
 * so it never calls a folder empty. */
function listed(
	files: FolderFile[],
	partial: boolean,
	limited: boolean,
): FolderListing {
	const found = files.length ? "ready" : limited ? "partial" : "empty";
	return {
		status: partial ? "partial" : found,
		files,
		...(limited ? { limited: true as const } : {}),
	};
}

type TreeFile = Omit<FolderFile, "request"> & { uri: string };
type TreeReply = {
	status: FolderListing["status"];
	files: TreeFile[];
	limited?: boolean;
};

export function treeListing(
	reply: TreeReply | TreeFile[] | null,
): FolderListing {
	if (!reply) return { status: "unavailable", files: [] };
	const rows = Array.isArray(reply) ? reply : reply.files;
	const status = Array.isArray(reply)
		? rows.length
			? "ready"
			: "empty"
		: reply.status;
	if (status === "revoked" || status === "unavailable")
		return { status, files: [] };
	if (!Array.isArray(rows) || !["ready", "empty", "partial"].includes(status))
		return { status: "unavailable", files: [] };
	const files: FolderFile[] = [];
	const seen = new Set<string>();
	for (const row of rows) {
		if (
			!row ||
			typeof row.uri !== "string" ||
			!row.uri.startsWith("content://") ||
			seen.has(row.uri) ||
			typeof row.name !== "string" ||
			!row.name ||
			typeof row.folder !== "string" ||
			!Number.isFinite(row.size) ||
			!Number.isFinite(row.modified)
		)
			continue;
		seen.add(row.uri);
		const { uri, ...file } = row;
		files.push({
			...file,
			request: request(file.name, true, file.size, { kind: "uri", uri }),
		});
	}
	const limited = !Array.isArray(reply) && reply.limited === true;
	const partial =
		status === "partial" ||
		rows.length !== files.length ||
		(!limited && (status === "empty") !== (files.length === 0));
	return listed(files, partial, limited);
}

/** A file the reader saved: its name, and where to open it again
 * when the platform says. */
export interface SavedFile {
	name: string;
	reopen?: Reopen;
	/** True when Android could not persist read access across restarts. */
	ephemeral?: boolean;
	/** A changed copy of a file that stays as it was, which is said with
	 * its name (Fill & sign, Mark up). */
	ofOriginal?: boolean;
}

/** Bounds for a folder scan, matched on the native side. */
export const FOLDER_LIMITS = { files: 2000, folders: 400, depth: 4 } as const;

/** What the app does while files hover over, and land on, the window. */
export interface DropHandlers {
	hover(active: boolean): void;
	drop(requests: OpenRequest[]): void;
}

/** What a signature or a stamp can be picked from. */
const PICTURE_EXTENSIONS = ["png", "jpg", "jpeg", "jfif", "webp", "gif", "bmp"];

/** One of several picked files, made ready when called. */
export type PickedFile = () => Promise<OpenRequest>;
/** What a digital ID (a certificate with its private key) comes in. */
const DIGITAL_ID_EXTENSIONS = ["pfx", "p12"];
const ID_MAX_BYTES = 4 * 1024 * 1024;

/** A digital ID the reader picked, read into memory. */
export interface PickedDigitalId {
	name: string;
	bytes: Uint8Array;
}

interface Backend {
	/** Ask for a document to open; with `pictures`, for a picture only. */
	pickFile(options?: { pictures?: boolean }): Promise<OpenRequest | null>;
	/** Ask for several at once (a tool that puts many together), in the
	 * order the picker gives them. None when the reader cancels. Each is
	 * made ready only when asked for (on Android that copies it in), so
	 * the caller can show how far it is and leave the rest alone. */
	pickFiles(options?: { pictures?: boolean }): Promise<PickedFile[]>;
	/** Ask for a digital ID (.pfx, .p12) and read it into memory. It is
	 * never copied, kept among the recent files or stored: it holds a
	 * private key, and is wanted for one signing only. Null when the
	 * reader cancels. */
	pickDigitalId(): Promise<PickedDigitalId | null>;
	/** Files dragged onto the window (desktop). Returns an unsubscribe. */
	onFileDrop(handlers: DropHandlers): () => void;
	/** True where the user can pick a folder to browse. */
	canBrowseFolders(): boolean;
	/** Ask for a folder. Null when the user cancels. */
	pickFolder(regrant?: string): Promise<Folder | null>;
	/** An unreadable provider is distinct from a folder with no documents. */
	listFolder(folder: Folder): Promise<FolderListing>;
	/** Stop holding access to a folder the user removed. */
	forgetFolder(folder: Folder): boolean;
	/** Files the system asks the app to open (desktop: a double-clicked
	 * document, "Open with Paperwren"): the ones it was started with,
	 * and on a Mac the ones that come while it runs. `refused` is told
	 * which files it was asked to open but cannot, and why. Returns an
	 * unsubscribe. */
	onOpenFiles(
		open: (requests: OpenRequest[]) => void,
		refused?: (files: RefusedFile[]) => void,
		launch?: (idle: boolean) => void,
	): () => void;
	/** The pictures in the folder a picture was opened from, itself
	 * included, in name order. Empty where the folder cannot be read (a
	 * phone is handed one file, not the folder around it). */
	picturesBeside(file: FileRef): Promise<OpenRequest[]>;
	abilities(file: FileRef): FileAbilities;
	/** Hand the file to the system share sheet. Rejects when it fails;
	 * a share the user cancels resolves quietly. */
	share(file: FileRef): Promise<void>;
	openWith(file: FileRef): Promise<void>;
	reveal(file: FileRef): Promise<void>;
	/** Open the Windows page where the person chooses which app opens which
	 * files. Rejects where there is none: on Windows only. */
	openDefaultApps(): Promise<void>;
	/** Save bytes the app made (a filled-in form, pages put together)
	 * as a new file, where the reader says. Null when they cancel. Never
	 * over a file that is open: the reader is told and asked again. */
	saveFile(
		name: string,
		bytes: Uint8Array,
		mime: string,
		sources?: Array<Reopen | undefined>,
	): Promise<SavedFile | null>;
	/** A Notes backup must not replace an earlier one, even if it is closed. */
	saveBackup(name: string, bytes: Uint8Array): Promise<SavedFile | null>;
	/** Give the file a new name. On a desktop the file itself is
	 * renamed in its folder; on Android a document whose provider lets
	 * the app is renamed there. A copy the app holds (and a document
	 * its provider will not rename) only changes the name it is known
	 * by here (and is shared or saved by), which the answer says.
	 * Rejects, renaming nothing, when the rename is refused. */
	rename(file: FileRef, name: string): Promise<Renamed>;
	/** Android: hold on to a picked document over restarts (Recent files
	 * names it), or give that access back once nothing names it. True
	 * when the access is held now; false where the system refused it, or
	 * off Android. */
	keepDocument(uri: string): Promise<boolean>;
	releaseDocument(uri: string): boolean;
	/** Ask the host to print the page as it is laid out for print.
	 * False when the host has no printing of its own (use window.print). */
	printPage(jobName: string): Promise<boolean>;
	/** Print the original file itself (exact, e.g. a PDF). False when
	 * the host cannot. */
	printOriginal(file: FileRef): Promise<boolean>;
	/** Name the window after what it shows (desktop title bar, task
	 * switcher). Phones have no title to set. */
	setTitle(title: string): void;
	/** Provider display name of a content:// URI, or null. */
	providerName(uri: string): string | null;
	read(reopen: Reopen, signal?: AbortSignal): Promise<ArrayBuffer>;
	/** When the file was last changed (ms), to notice another app
	 * change it while it is open; null where that cannot be known. */
	stamp(reopen: Reopen): Promise<number | null>;
	storeGet(key: string): Promise<unknown>;
	documentKeys(
		prefix: "marks_" | "read_" | "note_" | "sig_" | "stamp_",
	): Promise<string[]>;
	/** Writes for one key land in the order made; one that fails rejects
	 * (the next still runs), so a caller can say it was not kept. */
	storeSet(
		key: string,
		value: unknown,
		expected?: ExpectedValue,
	): Promise<void>;
	importsStats(): Promise<ImportsStats>;
	importsClear(): Promise<void>;
	importsRemove(paths: string[]): Promise<void>;
	/** Delete unreferenced copies and enforce the size cap. Returns the
	 * referenced copies that had to be evicted. */
	importsPrune(keep: string[]): Promise<string[]>;
}

interface RawBackend extends Omit<Backend, "saveFile" | "saveBackup"> {
	saveFile(
		name: string,
		bytes: Uint8Array,
		mime: string,
		open: string[],
		newFile: boolean,
	): Promise<SavedFile | null>;
}

declare global {
	interface Window {
		/** Android bridge installed by MainActivity. */
		__paperwrenAndroid?: {
			displayName(uri: string): string;
			contentSize(uri: string): number;
			importPicked(uri: string, token: string): boolean;
		};
		/** Hand-offs added after 1.0 (share, print, folders, ...). A web
		 * layer running in an older shell simply finds this missing. */
		__paperwrenAndroidExtras?: {
			shareFile(target: string, name: string, mime: string): boolean;
			openFile(target: string, name: string, mime: string): boolean;
			/** Show a number in the dialler, or a new mail to an address in
			 * the mail app (lib/reach.ts). False where there is none. */
			reach?(kind: string, to: string): boolean;
			printPage(jobName: string): boolean;
			printFile(target: string, jobName: string): boolean;
			keepAwake(on: boolean): void;
			/** Keep the window out of screenshots and the recent-apps
			 * picture (FLAG_SECURE) while locked notes are open, or let it
			 * be seen again. Added after 1.11.0. */
			secureScreen?(on: boolean): void;
			/** Hide the status and navigation bars (a slide show), turning
			 * the screen sideways for it when asked. Added after 1.0.4. */
			immersive?(on: boolean, landscape: boolean): void;
			/** Reapply an active full-screen request after a tap or rotation
			 * without starting a new session or changing orientation. */
			refreshImmersive?(): void;
			/** Tell the system which way the app's bars are coloured, so
			 * the clock and battery are drawn to be read on them. */
			systemBars?(dark: boolean): void;
			/** The room the system bars take, as JSON {top, right, bottom,
			 * left} in CSS pixels, or "null"; changes come through
			 * window.__paperwrenInsets. Added after 1.4.1. */
			insets?(): string;
			pickFolder(token: string): boolean;
			liveCamera?(): boolean;
			takePhoto?(token: string): boolean;
			releasePhoto?(token: string): void;
			recoveredPhoto?(): string | null;
			acceptPicker?(token: string): void;
			/** Read `text` aloud with the system's text-to-speech, in an
			 * on-device voice for `lang`; the outcome comes back through
			 * window.__paperwrenSpoken(token, ...). False when there is no
			 * such voice. Added after 1.1.4. */
			speak?(text: string, lang: string, rate: number, token: string): boolean;
			stopSpeaking?(): void;
			/** Draw a picture the webview cannot (HEIC) and hand it back as
			 * a JPEG through window.__paperwrenDecoded(token, base64 | null).
			 * Added after 1.1.4. */
			decodePicture?(base64: string, token: string): boolean;
			/** Hear the volume keys (they turn pages), or let them change
			 * the volume again. Added after 1.1.4. */
			volumeKeys?(on: boolean): void;
			listFolder(treeUri: string, extensions: string, token: string): boolean;
			releaseFolder(treeUri: string): boolean;
			/** Saving a copy: begin, the bytes in base64 pieces, then the
			 * system's save screen; the answer comes back through
			 * window.__paperwrenSaved(token, {name, uri, persisted} | "cancel" |
			 * "is_open" | "incomplete" | null). */
			saveBegin?(token: string): boolean;
			saveChunk?(token: string, base64: string): boolean;
			saveAbort?(token: string): void;
			saveFinish?(
				token: string,
				name: string,
				mime: string,
				openUris: string,
			): boolean;
			/** Back on a file another app opened with Paperwren: back to
			 * that app, ending Paperwren if that start began it (`started`).
			 * Added after 1.7.0. */
			leaveToCaller?(started: boolean): boolean;
			/** Ask a document's provider to rename it; the answer comes
			 * back through window.__paperwrenRenamed(token, {uri, name} |
			 * "unsupported" | "permission" | "not_found" | null). Added
			 * after 1.7.1. */
			renameDocument?(uri: string, name: string, token: string): boolean;
			/** The system's own document picker ("Open file"), which lets the
			 * app keep the address of what was picked; the answer comes back
			 * through window.__paperwrenPicked(token, [uri, ...] | null),
			 * empty when the reader cancels. Added after 1.8.0. */
			pickDocuments?(
				token: string,
				pictures: boolean,
				multiple: boolean,
			): boolean;
			/** Keep access to a picked document over restarts (reading, and
			 * writing where the provider allows it). Added after 1.8.0. */
			keepDocument?(uri: string): boolean;
			sameDocument?(first: string, second: string, token: string): boolean;
			/** The provider says the document can be renamed and the app may
			 * write to it. Added after 1.8.0. */
			canRenameDocument?(uri: string): boolean;
			/** Read up to `length` bytes from `offset` as base64, or null when
			 * the document cannot be read in pieces. Added after 1.8.1. */
			readRange?(target: string, offset: number, length: number): string | null;
			beginRead?(target: string, token: string, digitalId: boolean): boolean;
			readPart?(token: string, offset: number, length: number): string | null;
			endRead?(token: string): void;
			/** Size in bytes of a document `readRange` can read, or -1 when
			 * unknown. Added after 1.8.1. */
			fileSize?(target: string): number;
			/** Release the file descriptor held open for `readRange`. */
			closeRange?(target?: string): void;
			/** Whether an incoming intent document is still on its way to the
			 * page. Added after 1.8.1. */
			incoming?(): boolean;
			/** The page died the last time the app ran (the shell started
			 * it again, or closed after a second time). True once, then
			 * false. Added after 1.11.0. */
			restartedAfterCrash?(): boolean;
			/** What ended the last run (the app, the phone, the kind of
			 * failure), or null. Said by the shell's "closed"; shared or
			 * copied only when the reader asks. Added after 1.15.0. */
			crashReport?(): string | null;
			shareCrashReport?(): boolean;
			copyCrashReport?(): boolean;
			/** Opened from another app, Paperwren stays out of the phone's
			 * recent apps. Show it there from now on. Added after 1.15.0. */
			showInRecents?(): void;
		};
		/** MainActivity's answers to pickFolder / listFolder. */
		__paperwrenSaved?: (token: string, result: unknown) => void;
		__paperwrenRenamed?: (token: string, result: unknown) => void;
		__paperwrenPicked?: (token: string, result: unknown) => void;
		__paperwrenPhoto?: (token: string, result: unknown) => void;
		__paperwrenRead?: (token: string, result: unknown) => void;
		__paperwrenSameDocument?: (token: string, result: unknown) => void;
		__paperwrenFolder?: (
			token: string,
			folder: { uri: string; name: string } | null,
		) => void;
		__paperwrenFolderList?: (
			token: string,
			files: TreeReply | TreeFile[] | null,
		) => void;
		/** MainActivity reports a hand-off that failed ("share", "print",
		 * "open-with", "open"); the page says so in the reader's language
		 * and answers true. */
		__paperwrenNativeError?: (code: string) => boolean;
		/** MainActivity: a volume key was pressed (1 down, -1 up) while
		 * they turn pages. */
		__paperwrenVolumeKey?: (dir: number) => void;
		/** The system bars' room changed (see extras.insets). */
		__paperwrenInsets?: (insets: unknown) => void;
		/** MainActivity's answer to importPicked. */
		__paperwrenImported?: (token: string, copy: ManagedCopy | null) => void;
		/** Test hook: the next pick returns this file. */
		__paperwrenTestFile?: File;
		/** Test hook: the next pick of several returns these files. */
		__paperwrenTestFiles?: File[];
		/** Test hook: the next digital ID picked is this file. */
		__paperwrenTestDigitalId?: File;
		/** Test hook: when the open file was last changed. */
		__paperwrenTestStamp?: number;
		/** Test hook: where a copy went that the app can open again, as
		 * Android's save screen answers. */
		__paperwrenTestSaved?: (name: string) => Reopen;
		/** Test hook: the bytes of copies Android "delivered" (by path),
		 * for the browser, which has no such store. */
		__paperwrenTestCopies?: Record<string, Blob>;
		/** Test hook: stands in for the system renaming the file itself.
		 * Resolves to where it is now (renamed there), null (only the
		 * app's name changes), or rejects ({kind}) as the system would. */
		__paperwrenTestRename?: (
			reopen: Reopen,
			name: string,
		) => Promise<Reopen | null> | Reopen | null;
		/** Test hook: every rename the backend was asked for. */
		__paperwrenTestRenames?: Array<{ reopen: Reopen; name: string }>;
	}
}

function request(
	name: string,
	nameVerified: boolean,
	size: number,
	reopen: Reopen,
): OpenRequest {
	return { id: idForReopen(reopen), name, nameVerified, size, reopen };
}

function toArrayBuffer(bytes: Uint8Array): ArrayBuffer {
	// plugin-fs returns a fresh whole-buffer view; avoid a second copy.
	return bytes.byteOffset === 0 && bytes.byteLength === bytes.buffer.byteLength
		? (bytes.buffer as ArrayBuffer)
		: (bytes.slice().buffer as ArrayBuffer);
}

// ---------- Browser (dev server, tests) ----------

// Let picked files go with the last tool, folder or recent that uses them.
const liveFiles = new WeakMap<Reopen, File>();
const browserKeys = new WeakMap<File, string>();
const browserFolders = new Map<string, File[]>();

/** Several files from the browser's own picker. */
function browserPickMany(extensions = PICKER_EXTENSIONS): Promise<File[]> {
	const injected = window.__paperwrenTestFiles;
	if (injected) {
		window.__paperwrenTestFiles = undefined;
		return Promise.resolve(injected);
	}
	const one = window.__paperwrenTestFile;
	if (one) {
		window.__paperwrenTestFile = undefined;
		return Promise.resolve([one]);
	}
	return new Promise((resolve) => {
		const input = document.createElement("input");
		input.type = "file";
		input.multiple = true;
		input.accept = extensions.map((e) => `.${e}`).join(",");
		input.onchange = () => resolve(Array.from(input.files ?? []));
		input.oncancel = () => resolve([]);
		input.click();
	});
}

function browserPick(extensions = PICKER_EXTENSIONS): Promise<File | null> {
	const injected = window.__paperwrenTestFile;
	if (injected) {
		window.__paperwrenTestFile = undefined;
		return Promise.resolve(injected);
	}
	return new Promise((resolve) => {
		const input = document.createElement("input");
		input.type = "file";
		input.accept = extensions.map((e) => `.${e}`).join(",");
		input.onchange = () => resolve(input.files?.[0] ?? null);
		input.oncancel = () => resolve(null);
		input.click();
	});
}

function bridgeName(uri: string): string | null {
	try {
		const name = window.__paperwrenAndroid?.displayName(uri)?.trim();
		return name || null;
	} catch {
		return null;
	}
}

/** The bytes of a file as a File object, for the Web Share API. */
async function asFile(file: FileRef, read: Backend["read"]): Promise<File> {
	return new File([await read(file.reopen)], file.name, {
		type: mimeOf(file.format, file.name),
	});
}

/** Share through the Web Share API. A cancelled sheet is not an error. */
async function webShare(shared: File): Promise<void> {
	try {
		await navigator.share({ files: [shared], title: shared.name });
	} catch (err) {
		if ((err as Error)?.name !== "AbortError") throw err;
	}
}

let webShareSupported: boolean | null = null;

function canWebShare(): boolean {
	if (webShareSupported !== null) return webShareSupported;
	try {
		webShareSupported =
			typeof navigator.canShare === "function" &&
			navigator.canShare({
				files: [new File([""], "probe.pdf", { type: "application/pdf" })],
			});
	} catch {
		webShareSupported = false;
	}
	return webShareSupported;
}

/** Whether something the app made can go to the share sheet as it is. An
 * Android shell shares only what has been saved. */
export const canShareBytes = canWebShare;

export const shareBytes = (name: string, bytes: Uint8Array, mime: string) =>
	webShare(new File([bytes as BlobPart], name, { type: mime }));

/** Bytes per piece handed to the Android bridge when saving. */
const SAVE_PIECE = 384 * 1024;

function base64Of(bytes: Uint8Array): string {
	let text = "";
	for (let at = 0; at < bytes.length; at += 0x8000)
		text += String.fromCharCode(...bytes.subarray(at, at + 0x8000));
	return btoa(text);
}

function saveCopy(file: File) {
	const url = URL.createObjectURL(file);
	const link = document.createElement("a");
	link.href = url;
	link.download = file.name;
	link.click();
	window.setTimeout(() => URL.revokeObjectURL(url), 10_000);
}

function adoptBrowserFile(file: File): OpenRequest {
	// Browser pickers hide the real path. Two copies, including pictures
	// in separate subfolders, can share name, byte count and modified time.
	let key = browserKeys.get(file);
	if (!key) {
		key = Array.from(crypto.getRandomValues(new Uint8Array(16)), (n) =>
			n.toString(16).padStart(2, "0"),
		).join("");
		browserKeys.set(file, key);
	}
	const reopen: Reopen = { kind: "browser", key };
	liveFiles.set(reopen, file);
	return request(file.name, true, file.size, reopen);
}

/** Only a successfully opened recent needs to survive a page reload.
 * Folder listings, tools and failed reads need no persistent copy. */
export function keepBrowserFile(reopen: Extract<Reopen, { kind: "browser" }>) {
	const file = liveFiles.get(reopen);
	if (file) void storedFilePut(reopen.key, file).catch(() => {});
}

const browserBackend: RawBackend = {
	providerName: bridgeName,
	setTitle(title) {
		document.title = title;
	},
	async pickFile(options) {
		// A test standing in for the Android shell, with its own picker.
		const chosen = await androidPick(!!options?.pictures, false);
		if (chosen) return chosen[0] ? requestForPicked(chosen[0], true) : null;
		const file = await browserPick(
			options?.pictures ? PICTURE_EXTENSIONS : undefined,
		);
		return file ? adoptBrowserFile(file) : null;
	},
	async pickFiles(options) {
		const chosen = await androidPick(!!options?.pictures, true);
		if (chosen) return chosen.map((uri) => () => requestForPicked(uri, true));
		const files = await browserPickMany(
			options?.pictures ? PICTURE_EXTENSIONS : undefined,
		);
		return files.map((file) => async () => adoptBrowserFile(file));
	},
	async pickDigitalId() {
		// Read once and let go: not adopted as a document, so it is in no
		// list of files and not in the browser's file store.
		const injected = window.__paperwrenTestDigitalId;
		window.__paperwrenTestDigitalId = undefined;
		const file =
			injected ??
			(await new Promise<File | null>((resolve) => {
				const input = document.createElement("input");
				input.type = "file";
				input.accept = DIGITAL_ID_EXTENSIONS.map((e) => `.${e}`).join(",");
				input.onchange = () => resolve(input.files?.[0] ?? null);
				input.oncancel = () => resolve(null);
				input.click();
			}));
		if (!file) return null;
		if (file.size > ID_MAX_BYTES)
			throw new OpenError("unreadable", "file too large");
		return { name: file.name, bytes: new Uint8Array(await file.arrayBuffer()) };
	},
	onFileDrop({ hover, drop }) {
		// dragenter/dragleave fire per element crossed; count the depth.
		let depth = 0;
		const carriesFiles = (e: DragEvent) =>
			Array.from(e.dataTransfer?.types ?? []).includes("Files");
		const onEnter = (e: DragEvent) => {
			if (!carriesFiles(e)) return;
			e.preventDefault();
			if (++depth === 1) hover(true);
		};
		const onOver = (e: DragEvent) => {
			if (carriesFiles(e)) e.preventDefault();
		};
		const onLeave = (e: DragEvent) => {
			if (!carriesFiles(e)) return;
			depth = Math.max(0, depth - 1);
			if (depth === 0) hover(false);
		};
		const onDrop = (e: DragEvent) => {
			if (!carriesFiles(e)) return;
			e.preventDefault();
			depth = 0;
			hover(false);
			drop(Array.from(e.dataTransfer?.files ?? []).map(adoptBrowserFile));
		};
		window.addEventListener("dragenter", onEnter);
		window.addEventListener("dragover", onOver);
		window.addEventListener("dragleave", onLeave);
		window.addEventListener("drop", onDrop);
		return () => {
			window.removeEventListener("dragenter", onEnter);
			window.removeEventListener("dragover", onOver);
			window.removeEventListener("dragleave", onLeave);
			window.removeEventListener("drop", onDrop);
		};
	},
	canBrowseFolders() {
		return true;
	},
	pickFolder() {
		// Dev / web preview: the browser's own directory input. The
		// listing lives for this session only.
		return new Promise((resolve) => {
			const input = document.createElement("input");
			input.type = "file";
			input.setAttribute("webkitdirectory", "");
			input.onchange = () => {
				const files = Array.from(input.files ?? []);
				if (!files.length) return resolve(null);
				const top = files[0].webkitRelativePath.split("/")[0] || "Folder";
				const key = `folder:${top}:${Date.now()}`;
				browserFolders.set(key, files);
				resolve({ id: key, name: top, source: { kind: "browser", key } });
			};
			input.oncancel = () => resolve(null);
			input.click();
		});
	},
	async listFolder(folder) {
		const files =
			folder.source.kind === "browser"
				? browserFolders.get(folder.source.key)
				: undefined;
		if (!files) throw new OpenError("not_found");
		const recognized = files
			.filter((f) => formatFromName(f.name) !== "unknown")
			.sort((a, b) => b.lastModified - a.lastModified);
		const kept = recognized.slice(0, FOLDER_LIMITS.files).map((f) => ({
			name: f.name,
			size: f.size,
			modified: f.lastModified,
			folder: f.webkitRelativePath.split("/").slice(1, -1).join("/"),
			request: adoptBrowserFile(f),
		}));
		return listed(kept, false, recognized.length > kept.length);
	},
	forgetFolder(folder) {
		if (folder.source.kind === "browser")
			browserFolders.delete(folder.source.key);
		return true;
	},
	onOpenFiles() {
		return () => {};
	},
	async picturesBeside() {
		return [];
	},
	abilities(file) {
		const sheet = canWebShare();
		return {
			share: true,
			shareIsDownload: !sheet,
			// Its share already saves a download where there is no sheet.
			saveCopy: false,
			openWith: false,
			reveal: false,
			rename: true,
			// A browser hands over a copy: the file on disk is out of reach.
			renameOriginal:
				!!window.__paperwrenTestRename || androidRenamesOriginal(file.reopen),
		};
	},
	async share(file) {
		const shared = await asFile(file, browserBackend.read);
		if (canWebShare()) await webShare(shared);
		else saveCopy(shared);
	},
	async openWith() {
		throw new OpenError("unsupported");
	},
	async reveal() {
		throw new OpenError("unsupported");
	},
	async openDefaultApps() {
		throw new OpenError("unsupported");
	},
	async saveFile(name, bytes, mime) {
		saveCopy(new File([bytes as BlobPart], name, { type: mime }));
		return { name, reopen: window.__paperwrenTestSaved?.(name) };
	},
	async rename(file, name) {
		window.__paperwrenTestRenames?.push({ reopen: file.reopen, name });
		const extras = window.__paperwrenAndroidExtras;
		if (renameWay(file.reopen, !!extras?.renameDocument) === "origin")
			return renameOrigin(file.reopen, name);
		const system = window.__paperwrenTestRename;
		const now = system ? await system(file.reopen, name) : null;
		return now
			? { reopen: now, name, original: true }
			: { reopen: file.reopen, name, original: false };
	},
	keepDocument: keepAndroidDocument,
	releaseDocument: releaseAndroidDocument,
	async printPage() {
		return false;
	},
	async printOriginal() {
		return false;
	},
	// A browser hands over a copy: the file on disk is out of sight.
	async stamp() {
		return window.__paperwrenTestStamp ?? null;
	},
	async read(reopen) {
		const copy =
			reopen.kind === "managed"
				? window.__paperwrenTestCopies?.[reopen.path]
				: reopen.kind === "uri"
					? window.__paperwrenTestCopies?.[reopen.uri]
					: undefined;
		if (copy) {
			if (copy.size > MAX_WHOLE_READ_BYTES)
				throw new OpenError("unreadable", "file too large");
			return copy.arrayBuffer();
		}
		if (reopen.kind !== "browser") throw new OpenError("not_found");
		const blob =
			liveFiles.get(reopen) ??
			(await storedFileGet(reopen.key).catch(() => null));
		if (!blob) throw new OpenError("not_found");
		if (blob.size > MAX_WHOLE_READ_BYTES)
			throw new OpenError("unreadable", "file too large");
		return blob.arrayBuffer();
	},
	async documentKeys(prefix) {
		const start = `paperwren.${prefix}`;
		const pattern =
			prefix === "note_"
				? /^[a-z0-9]{1,40}$/
				: prefix === "sig_" || prefix === "stamp_"
					? /^[A-Za-z0-9_-]{1,40}$/
					: /^[a-f0-9]{32}$/;
		const ids: string[] = [];
		for (let i = 0; i < localStorage.length; i++) {
			const key = localStorage.key(i);
			if (!key?.startsWith(start)) continue;
			const id = key.slice(start.length);
			if (pattern.test(id)) ids.push(id);
		}
		return ids;
	},
	async storeGet(key) {
		const raw = localStorage.getItem(`paperwren.${key}`);
		return raw === null ? null : JSON.parse(raw);
	},
	async storeSet(key, value, expected) {
		if (expected) {
			const raw = localStorage.getItem(`paperwren.${key}`);
			const current = raw === null ? null : JSON.parse(raw);
			if (!sameStoredValue(current, expected.value))
				throw new StoreChanged(key);
		}
		// Null forgets the key, as the shell's store does.
		if (value === null || value === undefined)
			localStorage.removeItem(`paperwren.${key}`);
		else localStorage.setItem(`paperwren.${key}`, JSON.stringify(value));
	},
	importsStats: () => storedFileStats(),
	async importsClear() {
		await storedFileClear();
	},
	async importsRemove() {},
	async importsPrune() {
		return [];
	},
};

// ---------- Tauri ----------

let coreMod: typeof import("@tauri-apps/api/core") | null = null;
let coreLoading: Promise<typeof import("@tauri-apps/api/core")> | null = null;
let fsMod: typeof import("@tauri-apps/plugin-fs") | null = null;
let fsLoading: Promise<typeof import("@tauri-apps/plugin-fs")> | null = null;
let windowLoading: Promise<typeof import("@tauri-apps/api/window")> | null =
	null;
let dialogLoading: Promise<typeof import("@tauri-apps/plugin-dialog")> | null =
	null;

const loadFs = async () => {
	if (fsMod) return fsMod;
	if (!fsLoading) fsLoading = import("@tauri-apps/plugin-fs");
	fsMod = await fsLoading;
	return fsMod;
};
const loadWindow = () => {
	if (!windowLoading) windowLoading = import("@tauri-apps/api/window");
	return windowLoading;
};
const loadDialog = () => {
	if (!dialogLoading) dialogLoading = import("@tauri-apps/plugin-dialog");
	return dialogLoading;
};

async function invoke<T>(
	cmd: string,
	args?: Record<string, unknown> | Uint8Array,
	options?: { headers: Record<string, string> },
): Promise<T> {
	if (!coreMod) {
		if (!coreLoading) coreLoading = import("@tauri-apps/api/core");
		coreMod = await coreLoading;
	}
	return coreMod.invoke<T>(cmd, args, options);
}

function androidName(uri: string): {
	name: string;
	verified: boolean;
	size: number;
} {
	const bridge = window.__paperwrenAndroid;
	try {
		const name = bridge?.displayName(uri)?.trim();
		if (name) {
			const rawSize = bridge?.contentSize(uri);
			const size =
				typeof rawSize === "number" && Number.isFinite(rawSize) ? rawSize : -1;
			return { name, verified: true, size };
		}
	} catch {
		// Bridge not installed yet: fall back below.
	}
	let segment = uri.slice(uri.lastIndexOf("/") + 1);
	try {
		segment = decodeURIComponent(segment);
		segment = segment.slice(segment.lastIndexOf("/") + 1);
		segment = segment.slice(segment.lastIndexOf(":") + 1);
	} catch {
		// Keep the raw segment.
	}
	return { name: segment || "Document", verified: false, size: -1 };
}

interface ManagedCopy {
	path: string;
	name: string;
	size: number;
}

/** A copy of large or cloud files can legitimately take a while; past
 * this the pick still opens, just without surviving a restart. */
const IMPORT_TIMEOUT_MS = 120_000;

/** Ask MainActivity to copy a picked content:// file into managed
 * storage. The dialog plugin picks with ACTION_GET_CONTENT, whose
 * grant ends with the process, so the bare URI of a recent is dead
 * after the app is closed ("Paperwren can't reach this file any more"). Null when the copy is
 * not possible; the caller then falls back to the URI. */
async function importPicked(uri: string): Promise<ManagedCopy | null> {
	const bridge = window.__paperwrenAndroid;
	if (!bridge?.importPicked) return null;
	const copy = await androidCall<ManagedCopy>(
		"__paperwrenImported",
		(token) => bridge.importPicked(uri, token),
		IMPORT_TIMEOUT_MS,
	);
	return copy && typeof copy.path === "string" ? copy : null;
}

export async function sameAndroidDocument(first: string, second: string) {
	const extras = window.__paperwrenAndroidExtras;
	if (!extras?.sameDocument) return false;
	// A slow provider must not block opening from the folder.
	return (
		(await androidCall<boolean>(
			"__paperwrenSameDocument",
			(token) => extras.sameDocument?.(first, second, token) ?? false,
			1000,
		)) === true
	);
}

let readingPhoto: string | undefined;
let releasedPhoto: string | undefined;

/** One camera result. The file belongs to the scanner only until its
 * bytes are in the queue. Cancellation keeps earlier pages. */
export async function takeScanPhoto(recover = false): Promise<Blob | null> {
	const extras = window.__paperwrenAndroidExtras;
	const pending = recover ? extras?.recoveredPhoto?.() : null;
	if (recover && !pending) return null;
	const prior: { token: string; uri: string } | null = pending
		? JSON.parse(pending)
		: null;
	const token = prior?.token ?? androidToken("photo");
	if (readingPhoto || token === releasedPhoto) return null;
	readingPhoto = token;
	try {
		const uri =
			prior?.uri ??
			(await androidCallWithToken<string>(
				"__paperwrenPhoto",
				token,
				() => extras?.takePhoto?.(token) ?? false,
			));
		if (uri === "") return null;
		if (!uri?.startsWith("content://")) throw new OpenError("unreadable");
		const bytes = extras?.beginRead
			? await readUriBounded(uri)
			: await (await loadFs()).readFile(uri);
		return new Blob([bytes as BlobPart], { type: "image/jpeg" });
	} finally {
		readingPhoto = undefined;
		releasedPhoto = token;
		extras?.releasePhoto?.(token);
	}
}

// ---------- Android documents picked with "Open file" ----------
// Used by the Tauri backend on a phone, and by the browser one when a
// test stands in for the Android shell.

/** Documents from the Android shell's own picker, which lets the app
 * keep each one's address (so its original can be renamed later). An
 * empty list when the reader cancels; null when there is no such picker
 * (an older shell) or it failed, and the caller asks the old way. */
async function androidPick(
	pictures: boolean,
	multiple: boolean,
): Promise<string[] | null> {
	const extras = window.__paperwrenAndroidExtras;
	if (!extras?.pickDocuments) return null;
	const { pickDocuments } = extras;
	const answer = await androidCall<unknown>("__paperwrenPicked", (token) =>
		pickDocuments.call(extras, token, pictures, multiple),
	);
	if (!Array.isArray(answer)) return null;
	return answer.filter(
		(uri): uri is string =>
			typeof uri === "string" && uri.startsWith("content://"),
	);
}

/** Whether a picked original can be renamed where it is, as its
 * provider says; asked once per document, as menus ask often. */
const renamable = new Map<string, boolean>();
function originRenamable(uri: string): boolean {
	const known = renamable.get(uri);
	if (known !== undefined) return known;
	const extras = window.__paperwrenAndroidExtras;
	let can = false;
	try {
		can = !!extras?.canRenameDocument?.(uri);
	} catch {
		// The shell could not tell: only the app's name will change.
	}
	renamable.set(uri, can);
	return can;
}

/** Rename the original a copy was picked from, through its provider;
 * the copy takes the name it gets there. */
async function renameOrigin(reopen: Reopen, name: string): Promise<Renamed> {
	const extras = window.__paperwrenAndroidExtras;
	if (reopen.kind !== "managed" || !reopen.origin || !extras?.renameDocument)
		return { reopen, name, original: false };
	const { origin } = reopen;
	const { renameDocument } = extras;
	const answer = await androidCall<unknown>("__paperwrenRenamed", (token) =>
		renameDocument.call(extras, origin, name, token),
	);
	renamable.delete(origin);
	return originRenamed(answer, reopen, name);
}

/** A rename on Android reaches the file itself (or is tried there): a
 * document opened where it is, or the original of a picked copy whose
 * provider lets the app rename it. */
function androidRenamesOriginal(reopen: Reopen): boolean {
	const way = renameWay(
		reopen,
		!!window.__paperwrenAndroidExtras?.renameDocument,
	);
	if (way === "document") return true;
	return way === "origin" && reopen.kind === "managed" && !!reopen.origin
		? originRenamable(reopen.origin)
		: false;
}

async function keepAndroidDocument(uri: string): Promise<boolean> {
	try {
		return window.__paperwrenAndroidExtras?.keepDocument?.(uri) === true;
	} catch {
		// Readable until the app closes; renamed in the app only after.
		return false;
	}
}

let keptAtPick: (uri: string) => void = () => {};

/** Hear of each picked document the app took access to over restarts
 * at the pick, before anything names it (state/recents gives back the
 * ones Recent files never takes up). Set once by the app. */
export function onDocumentKept(heard: (uri: string) => void) {
	keptAtPick = heard;
}

/** Record that an incoming Android URI was persisted outside the picker
 * (ACTION_VIEW / ACTION_SEND) so strayGrants releases it if dropped. */
export function noteDocumentKept(uri: string) {
	keptAtPick(uri);
}

function releaseAndroidDocument(uri: string) {
	renamable.delete(uri);
	try {
		// Gives back any document's access, not only a folder's.
		return (
			window.__paperwrenAndroidExtras?.releaseFolder?.(uri) ??
			!window.__paperwrenAndroid
		);
	} catch {
		return false;
	}
}

/**
 * A desktop folder's documents, within FOLDER_LIMITS: one call to the
 * shell (folder.rs), which walks it and reads every size and date off
 * the main thread. Asking for them one file at a time froze the window
 * on Linux, where the fs plugin answers on the thread that draws it.
 */
async function listDesktopFolder(root: string): Promise<FolderListing> {
	let found: {
		files: Array<Omit<TreeFile, "uri"> & { path: string }>;
		partial: boolean;
		limited: boolean;
	};
	try {
		found = await invoke("list_folder", {
			path: root,
			extensions: PICKER_EXTENSIONS,
			limits: FOLDER_LIMITS,
		});
	} catch (err) {
		throw new OpenError(
			classifyError(err),
			String((err as { message?: string })?.message ?? err),
		);
	}
	const files = found.files.map((file) => ({
		name: file.name,
		size: file.size,
		modified: file.modified,
		folder: file.folder,
		request: request(file.name, true, file.size, {
			kind: "path",
			path: file.path,
		}),
	}));
	return listed(files, found.partial, found.limited);
}

/** The shell's word that files are waiting to be opened (lib.rs). */
const OPEN_EVENT = "paperwren-open";

/** The path or content:// URI native code can open. */
function nativeTarget(file: FileRef): string {
	const { reopen } = file;
	if (reopen.kind === "uri") return reopen.uri;
	if (reopen.kind === "browser" || reopen.kind === "memory")
		throw new OpenError("unsupported");
	return reopen.path;
}

/** A file the system picker gave: a path on a computer, or on Android
 * a content:// document. One from the shell's own picker (`original`)
 * is opened where it is when the system lets the app keep access to it
 * over restarts: no copy of it fills the phone, it opens at once, and
 * a rename reaches the file. Otherwise it is copied in where the
 * bridge can (the older picker's access ends with the app), so Recent
 * files can open it again after a restart. `inPlace` is off where the
 * document cannot be read where it is (the browser standing in for the
 * shell in tests reads copies only). */
async function requestForPicked(
	picked: string,
	original = false,
	inPlace = false,
): Promise<OpenRequest> {
	if (picked.startsWith("content://")) {
		if (inPlace) {
			const kept = original ? await keepAndroidDocument(picked) : false;
			if (kept) keptAtPick(picked);
			const { name, verified, size } = androidName(picked);
			return {
				...request(name, verified, size, { kind: "uri", uri: picked }),
				...(kept ? {} : { ephemeral: true }),
			};
		}
		const copy = await importPicked(picked);
		if (copy) {
			// From the shell's own picker the original stays in reach: its
			// address goes with the copy, so a rename can reach it.
			return request(copy.name, true, copy.size, {
				kind: "managed",
				path: copy.path,
				...(original ? { origin: picked } : {}),
			});
		}
		const { name, verified, size } = androidName(picked);
		return request(name, verified, size, { kind: "uri", uri: picked });
	}
	return requestForPath(picked);
}

/** A file's size and date by its path, on a computer: the app's own
 * command answers (shellFiles.ts), off the main thread, for a file of any
 * type. */
function pathInfo(path: string): Promise<DocumentInfo> {
	return invoke<DocumentInfo>("document_info", { path });
}

/** A file whole by its path, on a computer. */
async function readPath(path: string): Promise<Uint8Array> {
	return asBytes(
		await invoke<ArrayBuffer | number[]>("read_document", { path }),
	);
}

type PickFilter = { name: string; extensions: string[] };

/** The system's picker: the paths picked, none when the reader cancels.
 * On a computer the app's own command shows it, so the shell knows they
 * are the person's choice and may be read (src-tauri/src/chosen.rs). A
 * phone without its own picker has the dialog plugin. */
async function pickPaths({
	title,
	filters,
	multiple = false,
	folder = false,
}: {
	title: string;
	filters?: PickFilter[];
	multiple?: boolean;
	folder?: boolean;
}): Promise<string[]> {
	if (!window.__paperwrenAndroid)
		return invoke<string[]>("pick_files", {
			pick: { title, filters: filters ?? [], multiple, folder },
		});
	const { open } = await loadDialog();
	const picked = await open({ title, filters, multiple, directory: folder });
	return Array.isArray(picked) ? picked : picked ? [picked] : [];
}

/** What "Open file" offers: the types Paperwren knows, and on a computer
 * every file, since its content decides and not its name. A Mac's picker
 * has no list to choose from: it greys out whatever no filter names, so
 * there it is given none. */
function documentFilters(): PickFilter[] | undefined {
	const known = { name: t("Documents"), extensions: PICKER_EXTENSIONS };
	if (window.__paperwrenAndroid) return [known];
	return isMac
		? undefined
		: [known, { name: t("All files"), extensions: ["*"] }];
}

/** The picture types, for asking the shell for the pictures beside one. */
let pictureTypes: string[] | null = null;
const imageExtensions = () => {
	pictureTypes ??= PICKER_EXTENSIONS.filter(
		(ext) => formatFromName(`x.${ext}`) === "image",
	);
	return pictureTypes;
};

/** A desktop file as an open request. Its size is asked for so a very
 * large file can be warned about before it is read; a refused ask
 * leaves it unknown. */
async function requestForPath(path: string): Promise<OpenRequest> {
	const name = path.split(/[\\/]/).pop() || path;
	let size = 0;
	try {
		size = (await pathInfo(path)).size;
	} catch {
		// Unknown size: the read reports the real length.
	}
	return request(name, true, size, { kind: "path", path });
}

/** A provider's metadata can be wrong, and pipes cannot be rewound.
 * The shell checks the bound on the actual stream. Allocate only the
 * final buffer and one decoded piece at a time. */
export async function readUriBounded(
	target: string,
	digitalId = false,
	signal?: AbortSignal,
): Promise<ArrayBuffer> {
	const extras = window.__paperwrenAndroidExtras;
	if (
		!extras?.beginRead ||
		!extras.readPart ||
		!extras.endRead ||
		signal?.aborted
	)
		throw new OpenError("unreadable");
	const token = androidToken("read");
	const stop = () => cancelAndroidCall(token);
	signal?.addEventListener("abort", stop, { once: true });
	try {
		const size = await androidCallWithToken<unknown>(
			"__paperwrenRead",
			token,
			() => extras.beginRead?.(target, token, digitalId) ?? false,
			IMPORT_TIMEOUT_MS,
		);
		if (signal?.aborted) throw new OpenError("unreadable");
		if (size === "permission" || size === "not_found")
			throw new OpenError(size);
		const limit = digitalId ? ID_MAX_BYTES : MAX_WHOLE_READ_BYTES;
		if (size === "too_large" || (typeof size === "number" && size > limit))
			throw new OpenError(
				digitalId ? "unreadable" : "too_large",
				"file too large",
			);
		if (typeof size !== "number" || !Number.isSafeInteger(size) || size < 0)
			throw new OpenError("unreadable");
		const out = new Uint8Array(size);
		const piece = 1024 * 1024;
		for (let at = 0; at < size; at += piece) {
			if (at > 0 && at % (4 * piece) === 0)
				await new Promise<void>((resolve) => window.setTimeout(resolve, 0));
			if (signal?.aborted) throw new OpenError("unreadable");
			const length = Math.min(size - at, piece);
			const encoded = extras.readPart(token, at, length);
			if (!encoded || encoded.length > Math.ceil(length / 3) * 4)
				throw new OpenError("unreadable");
			const data = atob(encoded);
			if (data.length !== length) throw new OpenError("unreadable");
			for (let i = 0; i < length; i++) out[at + i] = data.charCodeAt(i);
		}
		if (signal?.aborted) throw new OpenError("unreadable");
		return out.buffer;
	} finally {
		signal?.removeEventListener("abort", stop);
		extras.endRead(token);
	}
}

const tauriBackend: RawBackend = {
	providerName: bridgeName,
	setTitle(title) {
		document.title = title;
		if (window.__paperwrenAndroid) return;
		loadWindow()
			.then(({ getCurrentWindow }) => getCurrentWindow().setTitle(title))
			.catch(() => {});
	},
	async pickFile(options) {
		const chosen = await androidPick(!!options?.pictures, false);
		if (chosen)
			return chosen[0] ? requestForPicked(chosen[0], true, true) : null;
		const [picked] = await pickPaths({
			title: options?.pictures ? t("Pick a picture") : t("Open a document"),
			filters: options?.pictures
				? [{ name: t("Pictures"), extensions: PICTURE_EXTENSIONS }]
				: documentFilters(),
		});
		return picked ? requestForPicked(picked, false, true) : null;
	},
	async pickFiles(options) {
		const chosen = await androidPick(!!options?.pictures, true);
		if (chosen)
			return chosen.map((uri) => () => requestForPicked(uri, true, true));
		const picked = await pickPaths({
			multiple: true,
			title: options?.pictures ? t("Choose pictures") : t("Choose documents"),
			filters: options?.pictures
				? [{ name: t("Pictures"), extensions: PICTURE_EXTENSIONS }]
				: documentFilters(),
		});
		return picked.map((path) => () => requestForPicked(path, false, true));
	},
	async pickDigitalId() {
		const phone = !!window.__paperwrenAndroid;
		const [picked] = await pickPaths({
			title: t("Choose your digital ID (.pfx or .p12)"),
			// A phone's file managers often call a .pfx "application/
			// octet-stream", and a filter would grey it out: any file can be
			// picked there, and what it is is found from its contents.
			filters: phone
				? undefined
				: [
						{ name: t("Digital IDs"), extensions: DIGITAL_ID_EXTENSIONS },
						{ name: t("All files"), extensions: ["*"] },
					],
		});
		if (!picked) return null;
		// Read straight into memory, a phone's content:// URI too: never
		// through importPicked, which keeps a copy for the recent files.
		let bytes: Uint8Array;
		try {
			if (picked.startsWith("content://")) {
				bytes = new Uint8Array(await readUriBounded(picked, true));
			} else {
				const { size } = await pathInfo(picked);
				if (size > ID_MAX_BYTES) throw new OpenError("unreadable");
				bytes = await readPath(picked);
				if (bytes.length > ID_MAX_BYTES) throw new OpenError("unreadable");
			}
		} catch (err) {
			throw new OpenError(classifyError(err), String(err));
		}
		const name = picked.startsWith("content://")
			? androidName(picked).name
			: picked.split(/[\\/]/).pop() || picked;
		return { name, bytes };
	},
	onFileDrop({ hover, drop }) {
		// The webview reports drags natively (with real paths), and the shell
		// notes them as the person's own choice (windows.rs). Nothing to hear
		// on mobile.
		let stop = () => {};
		let cancelled = false;
		import("@tauri-apps/api/webview")
			.then(({ getCurrentWebview }) =>
				getCurrentWebview().onDragDropEvent(({ payload }) => {
					if (payload.type === "enter") hover(payload.paths.length > 0);
					else if (payload.type === "leave") hover(false);
					else if (payload.type === "drop") {
						hover(false);
						Promise.all(payload.paths.map(requestForPath))
							.then(drop)
							.catch(() => {});
					}
				}),
			)
			.then((unlisten) => {
				if (cancelled) unlisten();
				else stop = unlisten;
			})
			.catch(() => {});
		return () => {
			cancelled = true;
			stop();
		};
	},
	canBrowseFolders() {
		return window.__paperwrenAndroid ? !!window.__paperwrenAndroidExtras : true;
	},
	async pickFolder(regrant) {
		const extras = window.__paperwrenAndroidExtras;
		if (extras) {
			const picked = await androidCall<{ uri: string; name: string }>(
				"__paperwrenFolder",
				(token) => extras.pickFolder(token),
			);
			if (picked && regrant && picked.uri !== regrant)
				throw new OpenError("permission");
			// Home checks the record still exists before keeping access.
			return picked
				? {
						id: picked.uri,
						name: picked.name || "Folder",
						source: { kind: "tree", uri: picked.uri },
					}
				: null;
		}
		const [picked] = await pickPaths({
			folder: true,
			title: t("Choose a folder to browse"),
		});
		if (!picked) return null;
		return {
			id: picked,
			name: picked.split(/[\\/]/).filter(Boolean).pop() || picked,
			source: { kind: "path", path: picked },
		};
	},
	async listFolder(folder) {
		if (folder.source.kind === "tree") {
			const extras = window.__paperwrenAndroidExtras;
			const { uri } = folder.source;
			if (!extras) throw new OpenError("unsupported");
			const listing = await androidCall<TreeReply | TreeFile[]>(
				"__paperwrenFolderList",
				(token) => extras.listFolder(uri, PICKER_EXTENSIONS.join(","), token),
				IMPORT_TIMEOUT_MS,
			);
			return treeListing(listing);
		}
		if (folder.source.kind !== "path") throw new OpenError("unsupported");
		return listDesktopFolder(folder.source.path);
	},
	forgetFolder(folder) {
		return (
			folder.source.kind !== "tree" || releaseAndroidDocument(folder.source.uri)
		);
	},
	onOpenFiles(open, refused, launch) {
		// Android delivers files through intents (see index.html).
		if (window.__paperwrenAndroid) return () => {};
		// The shell hands each waiting file over once, so a file is never
		// opened twice however often it is asked. Files it was asked to
		// open but cannot (gone, a program) are named, so the reader is told.
		const take = () => {
			invoke<{
				files: string[];
				refused: Array<{ path: string; kind: string }>;
			}>("launch_files")
				.then(({ files, refused: cannot }) => {
					launch?.(!files.length && !cannot.length);
					if (cannot.length)
						refused?.(
							cannot.map(({ path, kind }) => ({
								name: path.split(/[\\/]/).pop() || path,
								failure: classifyError({ kind }),
							})),
						);
					return Promise.all(files.map(requestForPath));
				})
				.then((requests) => {
					if (requests.length) open(requests);
				})
				.catch(() => launch?.(false));
		};
		// Files opened while the app runs (a double-click in Explorer or a
		// file manager starts Paperwren again, and that start hands them
		// over; macOS sends them itself): the shell says when some are
		// waiting, and they open as tabs. Listening comes first, then the
		// files that came before it (the ones the app was started with)
		// are asked for once: one call to the shell at start, not two.
		// This window's word only: on a computer with more than one window
		// the shell keeps files for the one focused last, and tells it.
		let stop = () => {};
		let cancelled = false;
		import("@tauri-apps/api/webviewWindow")
			.then(({ getCurrentWebviewWindow }) =>
				getCurrentWebviewWindow().listen(OPEN_EVENT, take),
			)
			.then(
				(unlisten) => {
					if (cancelled) return unlisten();
					stop = unlisten;
					take();
				},
				// No word from the shell: the files it started with still open.
				() => {
					if (!cancelled) take();
				},
			)
			.catch(() => {});
		return () => {
			cancelled = true;
			stop();
		};
	},
	async picturesBeside(file) {
		if (window.__paperwrenAndroid || file.reopen.kind !== "path") return [];
		const { path } = file.reopen;
		const cut = Math.max(path.lastIndexOf("/"), path.lastIndexOf("\\"));
		if (cut < 0) return [];
		const folder = path.slice(0, cut + 1);
		try {
			// The shell lists the folder of a document it may read, even a
			// dot folder (#107).
			const found = await invoke<Array<{ name: string; size: number }>>(
				"files_beside",
				{ path, extensions: imageExtensions() },
			);
			return found
				.filter((e) => formatFromName(e.name) === "image")
				.sort((a, b) => compareNames(a.name, b.name))
				.slice(0, FOLDER_LIMITS.files)
				.map((e) =>
					request(e.name, true, e.size, {
						kind: "path",
						path: folder + e.name,
					}),
				);
		} catch {
			return [];
		}
	},
	abilities(file) {
		if (window.__paperwrenAndroid) {
			const extras = !!window.__paperwrenAndroidExtras;
			return {
				share: extras,
				shareIsDownload: false,
				saveCopy: !!window.__paperwrenAndroidExtras?.saveBegin,
				openWith: extras && file.other?.handOn !== false,
				reveal: false,
				rename: true,
				renameOriginal: androidRenamesOriginal(file.reopen),
			};
		}
		return {
			share: canWebShare(),
			shareIsDownload: false,
			saveCopy: true,
			// Desktop: the OS opens it with whatever app owns the type; what
			// that app might run is not handed on (open.rs refuses it too).
			openWith:
				file.reopen.kind === "path" &&
				(file.other?.handOn ??
					![...SCRIPT_EXTENSIONS, ...KEPT_EXTENSIONS].includes(
						extensionOf(file.name),
					)),
			reveal: file.reopen.kind === "path",
			rename: true,
			renameOriginal: renameWay(file.reopen, false) === "file",
		};
	},
	async share(file) {
		const bridge = window.__paperwrenAndroidExtras;
		if (bridge) {
			if (
				!bridge.shareFile(
					nativeTarget(file),
					file.name,
					mimeOf(file.format, file.name),
				)
			)
				throw new OpenError("unreadable");
			return;
		}
		await webShare(await asFile(file, tauriBackend.read));
	},
	async openWith(file) {
		const bridge = window.__paperwrenAndroidExtras;
		if (bridge) {
			if (
				!bridge.openFile(
					nativeTarget(file),
					file.name,
					file.other?.mime ?? mimeOf(file.format, file.name),
				)
			)
				throw new OpenError("unsupported");
			return;
		}
		await invoke("open_external", { path: nativeTarget(file) });
	},
	async reveal(file) {
		await invoke("reveal_in_folder", { path: nativeTarget(file) });
	},
	async openDefaultApps() {
		await invoke("open_default_apps");
	},
	async saveFile(name, bytes, mime, open, newFile) {
		const bridge = window.__paperwrenAndroidExtras;
		if (window.__paperwrenAndroid) {
			if (!bridge?.saveBegin || !bridge.saveChunk || !bridge.saveFinish)
				throw new OpenError("unsupported");
			const { saveBegin, saveChunk, saveFinish, saveAbort } = bridge;
			const token = androidToken("__paperwrenSaved");
			let begun = false;
			try {
				if (!saveBegin.call(bridge, token)) throw new OpenError("unreadable");
				begun = true;
				for (
					let at = 0, chunk = 0;
					at < bytes.length;
					at += SAVE_PIECE, chunk++
				) {
					if (chunk > 0 && chunk % 4 === 0)
						await new Promise<void>((r) => setTimeout(r, 0));
					if (
						!saveChunk.call(
							bridge,
							token,
							base64Of(bytes.subarray(at, at + SAVE_PIECE)),
						)
					)
						throw new OpenError("unreadable");
				}
			} catch (err) {
				if (begun) {
					try {
						saveAbort?.call(bridge, token);
					} catch {
						// Ignore cleanup failure on an older shell.
					}
				}
				if (err instanceof OpenError) throw err;
				throw new OpenError("unreadable", String(err));
			}
			const openList = JSON.stringify([
				...new Set([...open, ...openDocuments()]),
			]);
			const answer = await androidCallWithToken<unknown>(
				"__paperwrenSaved",
				token,
				() => saveFinish.call(bridge, token, name, mime, openList),
			);
			if (answer === "cancel") return null;
			if (answer === "is_open")
				throw Object.assign(new Error(OPEN_FILE), { kind: OPEN_FILE });
			// Said here, once for every tool: the folder advice each gives for
			// a failed save would leave out that a file is now broken. Nothing
			// was saved, so the work stays open, as after a cancel.
			if (answer === "incomplete") {
				saveRefused(INCOMPLETE_COPY_NOTE);
				return null;
			}
			if (answer === null) {
				try {
					saveAbort?.call(bridge, token);
				} catch {
					// Already cleaned up if saveFinish consumed the token.
				}
				throw new OpenError("unreadable");
			}
			const result = answer as { claimAccess?: boolean; uri?: string };
			if (result.claimAccess && result.uri)
				return androidSaved(
					{ ...result, persisted: await keepAndroidDocument(result.uri) },
					name,
				);
			return androidSaved(answer, name);
		}
		// The shell refuses a place that is one of the open files (it alone
		// sees where the reader picked before anything is written).
		const headers: Record<string, string> = {
			"x-name": encodeURIComponent(name),
			"x-open": openHeader(open),
		};
		if (newFile) headers["x-new-file"] = "1";
		const path = await invoke<string | null>("save_as", bytes, { headers });
		if (!path) return null;
		const cut = Math.max(path.lastIndexOf("/"), path.lastIndexOf("\\"));
		return { name: path.slice(cut + 1), reopen: { kind: "path", path } };
	},
	async rename(file, name) {
		const { reopen } = file;
		const extras = window.__paperwrenAndroidExtras;
		const way = renameWay(reopen, !!extras?.renameDocument);
		if (way === "file" && reopen.kind === "path") {
			const path = await invoke<string>("rename_file", {
				path: reopen.path,
				name,
			});
			const cut = Math.max(path.lastIndexOf("/"), path.lastIndexOf("\\"));
			return {
				reopen: { kind: "path", path },
				name: path.slice(cut + 1) || name,
				original: true,
			};
		}
		if (way === "document" && reopen.kind === "uri" && extras?.renameDocument) {
			const { renameDocument } = extras;
			const answer = await androidCall<unknown>("__paperwrenRenamed", (token) =>
				renameDocument.call(extras, reopen.uri, name, token),
			);
			return documentRenamed(answer, reopen, name);
		}
		if (way === "origin") return renameOrigin(reopen, name);
		if (way === null) throw renameRefused("unsupported");
		// A copy the app holds with no way back to its original (opened
		// from another app, or picked with an older picker): the name is
		// the one it goes by here.
		return { reopen, name, original: false };
	},
	keepDocument: keepAndroidDocument,
	releaseDocument: releaseAndroidDocument,
	async printPage(jobName) {
		return window.__paperwrenAndroidExtras?.printPage(jobName) ?? false;
	},
	async printOriginal(file) {
		if (file.format !== "pdf") return false;
		return (
			window.__paperwrenAndroidExtras?.printFile(
				nativeTarget(file),
				file.name,
			) ?? false
		);
	},
	async read(reopen, signal) {
		if (reopen.kind === "browser" || reopen.kind === "memory")
			throw new OpenError("not_found");
		const target = reopen.kind === "uri" ? reopen.uri : reopen.path;
		try {
			if (reopen.kind === "uri" || window.__paperwrenAndroid)
				return await readUriBounded(target, false, signal);
			const bytes = await readPath(target);
			if (bytes.byteLength > MAX_WHOLE_READ_BYTES)
				throw new OpenError("unreadable", "file too large");
			return toArrayBuffer(bytes);
		} catch (err) {
			if (err instanceof OpenError) throw err;
			throw new OpenError(
				classifyError(err),
				String((err as { message?: unknown } | null)?.message ?? err),
			);
		}
	},
	async stamp(reopen) {
		// Only a desktop opens files in place; a phone's are copies or
		// content the system hands over.
		if (reopen.kind !== "path" || window.__paperwrenAndroid) return null;
		try {
			return (await pathInfo(reopen.path)).modified;
		} catch {
			return null;
		}
	},
	storeGet: (key) => invoke("store_get", { key }),
	documentKeys: (key) =>
		invoke<string[]>("store_get", { key, documents: true }),
	async storeSet(key, value, expected) {
		const written = await invoke<boolean>("store_set", {
			key,
			value,
			expected,
		});
		if (expected && written !== true) throw new StoreChanged(key);
	},
	importsStats: () => invoke("imports_stats"),
	importsClear: () => invoke("imports_clear"),
	async importsRemove(paths) {
		if (paths.length > 0) await invoke("imports_remove", { paths });
	},
	async importsPrune(keep) {
		const report = await invoke<{ evicted: string[] }>("imports_prune", {
			keep,
		});
		return report.evicted;
	},
};

const raw = isTauri ? tauriBackend : browserBackend;

// Publish complete snapshots in order. A window's last lease lives
// until the next snapshot or the native window closes.
if (isTauri && isDesktop) {
	let pending = Promise.resolve();
	let latest: string | undefined;
	const publish = () => {
		const snapshot = JSON.stringify(openPaths());
		if (snapshot === latest) return;
		latest = snapshot;
		const paths = new TextEncoder().encode(snapshot);
		pending = pending
			.then(() =>
				invoke<void>("save_as", paths, { headers: { "x-lease-only": "1" } }),
			)
			.catch(() => {
				if (snapshot === latest) latest = undefined;
			});
	};
	watchOpen(publish);
	publish();
}

/** Files that live inside another one (a PDF's attachments), held for
 * this run only. */
const held = new Map<string, File>();
let nextHeldKey = 0;
let ownedMemory = new Set<string>();

/** Release attachments only when their last tab or screen has left. */
export function retainMemoryFiles(reopens: Array<Reopen | undefined>) {
	const next = new Set(
		reopens.flatMap((r) => (r?.kind === "memory" ? [r.key] : [])),
	);
	for (const key of ownedMemory) if (!next.has(key)) held.delete(key);
	ownedMemory = next;
}

/** Open a file found inside another document. It is read from memory
 * and never kept in recents: once the app closes, it is gone. */
export function requestForBytes(name: string, bytes: Uint8Array): OpenRequest {
	const key = `${++nextHeldKey}:${name}`;
	held.set(key, new File([bytes as BlobPart], name));
	return request(name, true, bytes.byteLength, { kind: "memory", key });
}

async function saveWithPicker(
	name: string,
	bytes: Uint8Array,
	mime: string,
	newFile: boolean,
	sources?: Array<Reopen | undefined>,
) {
	// A closed Recent can be the source of an action. Protect it in
	// other windows for the entire time this picker is in use, too.
	const release = sources?.length ? holdSources(sources) : undefined;
	try {
		return await saveAsking(
			(open) => raw.saveFile(name, bytes, mime, open, newFile),
			saveRefused,
			() =>
				window.__paperwrenAndroid ? openDocuments(sources) : openPaths(sources),
		);
	} finally {
		release?.();
	}
}

export const backend: Backend = {
	...raw,
	storeSet: createCheckedWriter(raw.storeSet),
	saveFile(name, bytes, mime, sources) {
		return saveWithPicker(name, bytes, mime, false, sources);
	},
	saveBackup(name, bytes) {
		return saveWithPicker(name, bytes, "application/json", true);
	},
	stamp(reopen) {
		return reopen.kind === "memory" ? Promise.resolve(null) : raw.stamp(reopen);
	},
	read(reopen, signal) {
		if (reopen.kind !== "memory") return raw.read(reopen, signal);
		const file = held.get(reopen.key);
		return file
			? file.arrayBuffer()
			: Promise.reject(new OpenError("not_found"));
	},
	abilities(file) {
		if (file.reopen.kind !== "memory") return raw.abilities(file);
		// It has no place of its own: it can only be shared, or saved
		// where the browser keeps downloads.
		const sheet = canWebShare();
		return {
			share: sheet || !isTauri,
			shareIsDownload: !sheet,
			saveCopy: isTauri && raw.abilities(file).saveCopy,
			openWith: false,
			reveal: false,
			rename: false,
			renameOriginal: false,
		};
	},
	async rename(file, name) {
		if (file.reopen.kind === "memory") throw new OpenError("unsupported");
		return raw.rename(file, name);
	},
	async share(file) {
		if (file.reopen.kind !== "memory") return raw.share(file);
		const shared = await asFile(file, backend.read);
		if (canWebShare()) await webShare(shared);
		else saveCopy(shared);
	},
};

/** Where Android's "save as" put a copy: its name and the document's
 * address, so it can be opened from the message and again from Recent
 * files (when the provider granted persistable access). A bare name, or
 * an answer with no address, can only be named. */
export function androidSaved(answer: unknown, offered: string): SavedFile {
	if (answer && typeof answer === "object") {
		const { name, uri, persisted } = answer as {
			name?: unknown;
			uri?: unknown;
			persisted?: unknown;
		};
		const validUri = typeof uri === "string" && uri.startsWith("content://");
		if (validUri && persisted !== false) noteDocumentKept(uri);
		return {
			name: typeof name === "string" && name ? name : offered,
			reopen: validUri ? { kind: "uri", uri } : undefined,
			...(validUri && persisted === false ? { ephemeral: true } : {}),
		};
	}
	return { name: typeof answer === "string" && answer ? answer : offered };
}

/** Open a copy the reader just saved, where the platform said it is. */
export function requestForSaved(
	saved: SavedFile,
	size: number,
): OpenRequest | null {
	if (!saved.reopen) return null;
	return {
		...request(saved.name, true, size, saved.reopen),
		...(saved.ephemeral ? { ephemeral: true } : {}),
	};
}

/** Build an open request for a file delivered by Android "Open with". */
export function requestForManagedCopy(
	path: string,
	name: string,
	size: number,
): OpenRequest {
	return request(name, true, size, { kind: "managed", path });
}

export { managedRelPath };

/** A file's size in the reader's language: "1.5 MB", "1,5 МБ", "1,5 Mo". */
export function formatBytes(bytes: number): string {
	const size = (value: number, digits: number, unit: string) =>
		t(unit, {
			n: formatNumber(value, {
				minimumFractionDigits: digits,
				maximumFractionDigits: digits,
			}),
		});
	if (!Number.isFinite(bytes) || bytes <= 0) return size(0, 0, msg("{n} B"));
	if (bytes < 1024) return size(bytes, 0, msg("{n} B"));
	if (bytes < 1024 ** 2) return size(bytes / 1024, 0, msg("{n} KB"));
	if (bytes < 1024 ** 3) return size(bytes / 1024 ** 2, 1, msg("{n} MB"));
	return size(bytes / 1024 ** 3, 2, msg("{n} GB"));
}
