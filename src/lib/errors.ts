import { isDesktop } from "./env";
import { t } from "./i18n";

/**
 * Typed open failures: each has a name, an honest message, and one
 * recovery action. "File not found" is never a catch-all.
 */

export type OpenFailure =
	| "not_found"
	| "permission"
	| "busy"
	| "too_large"
	| "unreadable"
	| "empty"
	| "corrupt"
	| "unsupported"
	| "password";

export class OpenError extends Error {
	constructor(
		readonly failure: OpenFailure,
		detail?: string,
	) {
		super(detail ?? failure);
		this.name = "OpenError";
	}
}

/** Map whatever the platform threw onto the taxonomy. The app's own
 * commands say what went wrong in `kind`; elsewhere (the file system
 * plugin, Android) only the message tells, in the words of the system:
 * Windows', macOS's, Linux's or Android's. */
export function classifyError(err: unknown): OpenFailure {
	if (err instanceof OpenError) return err.failure;
	const kind = (err as { kind?: unknown } | null)?.kind;
	if (kind === "not_found") return "not_found";
	if (kind === "corrupt") return "corrupt";
	if (kind === "unsupported") return "unsupported";
	// The shell reads a file with a strange name, or one on a network share,
	// only once the person chose it (src-tauri/src/chosen.rs): choosing it
	// again is what helps.
	if (kind === "path") return "permission";
	const text = (
		typeof err === "string"
			? err
			: err instanceof Error
				? `${err.name} ${err.message}`
				: String((err as { message?: unknown })?.message ?? err)
	).toLowerCase();
	// Windows: another app holds it open and shares it with no one.
	if (
		/os error 3[23]\b|used by another process|locked a portion|sharing violation|ebusy/.test(
			text,
		)
	)
		return "busy";
	// Windows: the server, share or drive does not answer. Some of these
	// say "not found", and the file has not gone anywhere. The same codes
	// are in src-tauri/src/error.rs.
	if (/os error (15|21|51|53|55|59|64|67|121|1231|1232)\b/.test(text))
		return "unreadable";
	if (
		/permission|securityexception|eacces|eperm|not allowed|not permitted|denied|os error 5\b/.test(
			text,
		)
	)
		return "permission";
	if (
		/no such file|not found|does not exist|enoent|filenotfound|cannot find|os error [23]\b/.test(
			text,
		)
	)
		return "not_found";
	if (/invalidpdf|corrupt|invalid|malformed|bad zip|end of central/.test(text))
		return "corrupt";
	return "unreadable";
}

/** The Chromium version of the WebView the app runs in, or null where
 * it is not Chromium (macOS). */
export function chromeMajor(
	agent: string = typeof navigator === "undefined" ? "" : navigator.userAgent,
): number | null {
	const m = /\bChrom(?:e|ium)\/(\d+)/.exec(agent);
	return m ? Number(m[1]) : null;
}

/** Below this, a failure of the engine itself is put down to the
 * WebView being out of date rather than to the file. */
export const OLD_WEBVIEW = 110;

/**
 * A failure that comes from the phone's web engine, not from the file:
 * a built-in it lacks ("is not a function", "is not defined"), code it
 * cannot parse, or WebAssembly it cannot run. Only ever said on an old
 * WebView: on an up-to-date one the same errors are a reader's bug or a
 * strange file, and the file's own message stays.
 */
export function engineFault(
	err: unknown,
	major: number | null = chromeMajor(),
): boolean {
	if (major === null || major >= OLD_WEBVIEW) return false;
	const wasm = (globalThis as { WebAssembly?: Record<string, unknown> })
		.WebAssembly;
	for (const kind of ["CompileError", "LinkError", "RuntimeError"]) {
		const type = wasm?.[kind];
		if (typeof type === "function" && err instanceof type) return true;
	}
	if (
		err instanceof TypeError ||
		err instanceof ReferenceError ||
		err instanceof SyntaxError
	)
		return true;
	// A worker that failed to start reports an event, not an error.
	const text = String(
		(err as { message?: unknown })?.message ?? err ?? "",
	).toLowerCase();
	return /syntaxerror|referenceerror|is not a function|is not defined|unexpected token|webassembly/.test(
		text,
	);
}

/** What to tell the reader when a viewer could not show a file: the
 * viewer's own words (`damaged`), or, when the phone's web engine is
 * what failed, that it needs updating. A good file that is only too much
 * to hold (ZipTooLarge, PictureTooLarge) is not called damaged. */
export function explainFailure(err: unknown, damaged: string): string {
	if ((err as { name?: unknown } | null)?.name === "TooLarge")
		return t("This file is too large for Paperwren to show.");
	return engineFault(err)
		? t(
				"This phone's web engine (Android System WebView) is out of date, so this file couldn't be shown. Update it from your app store (on Huawei phones, update Huawei WebView in AppGallery), then try again.",
			)
		: damaged;
}

/** A tool's short word when a file it was given could not be read. */
export function unreadNote(err: unknown, name: string): string {
	if (err instanceof OpenError && err.failure === "too_large")
		return failureCopy("too_large", name).message;
	return engineFault(err)
		? t(
				"This phone's web engine is out of date. Update Android System WebView (Huawei WebView on Huawei phones), then try again.",
			)
		: t("{name} couldn't be read", { name });
}

/** A file the system asked Paperwren to open, which it cannot. */
export interface RefusedFile {
	name: string;
	failure: OpenFailure;
}

/** What to say about them, in one message: the next would take the place
 * of the first. */
export function refusedNote(files: RefusedFile[]): string {
	const kind = t("Paperwren can't open this kind of file");
	const unread = files.filter((file) => file.failure !== "unsupported");
	if (!unread.length) return kind;
	const note = t(
		"“{name}” could not be read. If it is on a USB drive or a network folder, check that it is connected, then try again.",
		{
			name:
				unread
					.slice(0, 3)
					.map((file) => file.name)
					.join(", ") + (unread.length > 3 ? ", …" : ""),
		},
	);
	return unread.length < files.length ? `${note} ${kind}` : note;
}

export interface FailureCopy {
	title: string;
	message: string;
	/** "locate": pick the file again to repair the recent. */
	action: "locate" | null;
}

export function failureCopy(failure: OpenFailure, name: string): FailureCopy {
	switch (failure) {
		case "not_found":
			return {
				title: t("File not found"),
				message: name
					? t(
							"“{name}” has been moved, renamed or deleted. If you know where it is now, choose it there.",
							{ name },
						)
					: t(
							"This file has been moved, renamed or deleted. If you know where it is now, choose it there.",
						),
				action: "locate",
			};
		case "permission":
			return {
				title: t("Paperwren can't reach this file any more"),
				message: name
					? t(
							"Paperwren no longer has access to “{name}”. Choose it again to restore access.",
							{ name },
						)
					: t(
							"Paperwren no longer has access to this file. Choose it again to restore access.",
						),
				action: "locate",
			};
		case "busy":
			return {
				title: t("File in use"),
				message: name
					? t(
							"“{name}” is open in another app that won't share it. Close it there, then try again.",
							{ name },
						)
					: t(
							"This file is open in another app that won't share it. Close it there, then try again.",
						),
				action: null,
			};
		case "too_large":
			return {
				title: t("This is a large file"),
				message: t(
					"This file exceeds the 250 MiB limit for reading a whole file. Try a smaller copy.",
				),
				action: null,
			};
		case "unreadable":
			return {
				title: t("Couldn't read the file"),
				// On a phone a file comes from an app (a cloud drive, a mail
				// app), which may be what is missing; a desktop reads its disk.
				message: isDesktop
					? name
						? t(
								"“{name}” could not be read. If it is on a USB drive or a network folder, check that it is connected, then try again.",
								{ name },
							)
						: t(
								"This file could not be read. If it is on a USB drive or a network folder, check that it is connected, then try again.",
							)
					: name
						? t(
								"“{name}” could not be read. If it is in an email or an online drive, download it to this device first, then open it.",
								{ name },
							)
						: t(
								"This file could not be read. If it is in an email or an online drive, download it to this device first, then open it.",
							),
				action: "locate",
			};
		case "empty":
			return {
				title: t("Empty file"),
				message: name
					? t(
							"“{name}” has nothing in it. Download it again, or ask whoever sent it to send it again.",
							{ name },
						)
					: t(
							"This file has nothing in it. Download it again, or ask whoever sent it to send it again.",
						),
				action: null,
			};
		case "corrupt":
			return {
				title: t("File is damaged"),
				message: name
					? t(
							"“{name}” looks damaged or incomplete. Try downloading it again.",
							{ name },
						)
					: t(
							"This file looks damaged or incomplete. Try downloading it again.",
						),
				action: null,
			};
		case "unsupported":
			return {
				title: t("Paperwren can't open this kind of file"),
				message: t(
					"Paperwren opens PDF, Word, Excel, PowerPoint, OpenDocument, EPUB, text, email, web page and ZIP files, and pictures. Ask whoever sent this one for a PDF.",
				),
				action: null,
			};
		case "password":
			return {
				title: t("Can't unlock this file"),
				message: name
					? t(
							"“{name}” is locked to certain people or a work account, not with a password, so Paperwren can't open it. Ask whoever sent it for a copy without this lock.",
							{ name },
						)
					: t(
							"This file is locked to certain people or a work account, not with a password, so Paperwren can't open it. Ask whoever sent it for a copy without this lock.",
						),
				action: null,
			};
	}
}
