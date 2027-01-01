/**
 * How a Paperwren backup says what it is, apart from the code that makes
 * and reads one: the reader of documents asks this of every text file,
 * and must not load the notes for it.
 */

/** The first thing in the file, so its first bytes are enough. */
export const BACKUP_KIND = "paperwren-notes";

const START = new RegExp(`^\\s*\\{\\s*"kind"\\s*:\\s*"${BACKUP_KIND}"`);

/** Whether a file is a backup, by how it starts. */
export const isBackupFile = (data: ArrayBuffer) =>
	START.test(
		new TextDecoder().decode(
			new Uint8Array(data, 0, Math.min(200, data.byteLength)),
		),
	);
