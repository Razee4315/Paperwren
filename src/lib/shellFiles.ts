/**
 * Reading a document on a computer through Paperwren's own commands
 * (src-tauri/src/lib.rs: `read_document`, `document_info`,
 * `files_beside`) instead of the fs plugin.
 *
 * On Linux and macOS the fs plugin's `**` scope never matches a folder
 * whose name starts with a dot, so a document under `~/.cache` (where
 * the ZapFast WhatsApp client keeps attachments) failed with "Couldn't
 * read the file" (#107). The app's commands check the path by its
 * document type and keep the app's own folders out, whatever the
 * folders on the way are called.
 *
 * Where a command refuses a path by its own rules (`kind: "path"`: a
 * type the app does not know, or on Windows a path given as
 * `\\server\share`, which the commands do not reach; a mapped network
 * drive such as `Z:\` they do), the fs plugin is asked as before, within
 * its own scope. Any other failure (gone, locked, too large) is the
 * answer.
 */

/** A document's size, and when it last changed (ms since 1970). */
export interface DocumentInfo {
	size: number;
	modified: number | null;
}

/** True when the app's command refused the path by its rules, rather
 * than failing to read it. */
export function refusedByShell(err: unknown): boolean {
	return (err as { kind?: unknown } | null)?.kind === "path";
}

/** The app's command first; the fs plugin where the command refused the
 * path by its rules. */
export async function shellFirst<T>(
	shell: () => Promise<T>,
	plugin: () => Promise<T>,
): Promise<T> {
	try {
		return await shell();
	} catch (err) {
		if (!refusedByShell(err)) throw err;
		return plugin();
	}
}

/** Raw bytes as Tauri hands them over: an ArrayBuffer, or a list of
 * numbers where the IPC fell back to JSON. */
export function asBytes(
	answer: ArrayBuffer | Uint8Array | number[],
): Uint8Array {
	if (answer instanceof Uint8Array) return answer;
	if (answer instanceof ArrayBuffer) return new Uint8Array(answer);
	return Uint8Array.from(answer);
}
