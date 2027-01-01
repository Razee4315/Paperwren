/**
 * What Paperwren's own commands answer about a document on a computer
 * (src-tauri/src/lib.rs: `read_document`, `document_info`,
 * `files_beside`).
 *
 * They are the only way the page reads a file there. The fs plugin would
 * read any path the page names, and on Windows a path can name a server
 * (`\\server\share`), which Windows then signs in to. On Linux and macOS
 * it also never matched a folder whose name starts with a dot (#107). The
 * commands check the path: a document type on this computer, or a file
 * the person chose themselves (src-tauri/src/chosen.rs).
 */

/** A document's size, and when it last changed (ms since 1970). */
export interface DocumentInfo {
	size: number;
	modified: number | null;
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
