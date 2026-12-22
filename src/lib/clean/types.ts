import { msg } from "../i18n";

/**
 * A copy of a file without what it says about its maker: who, where,
 * when, and with what. `found` is what was in the file and is not in the
 * copy; `stays` is what a reader might expect gone and is not. Both are
 * shown, so the app never claims more than it did.
 */
export interface Cleaned {
	bytes: Uint8Array;
	found: Finding[];
	stays: string[];
	/** The file limits what a reader may do, and the copy will not. */
	limits?: boolean;
}

/** One thing taken out: its label (an i18n key) and what it said. A date
 * is kept as one, to be written the reader's way. */
export interface Finding {
	label: string;
	value?: string | Date;
}

/** Why no copy can be made. */
export class CleanError extends Error {
	constructor(readonly reason: "signed" | "locked" | "unreadable") {
		super(reason);
	}
}

export const LABEL = {
	author: msg("Author"),
	editor: msg("Last changed by"),
	organisation: msg("Organisation"),
	title: msg("Title"),
	subject: msg("Subject"),
	created: msg("Created"),
	changed: msg("Last changed"),
	software: msg("Made with"),
	place: msg("Place"),
	camera: msg("Camera"),
	lens: msg("Lens"),
	taken: msg("Taken"),
	folder: msg("Folder path"),
	pictures: msg("Details inside its pictures"),
	other: msg("Other hidden data"),
} as const;

export const STAYS = {
	comments: msg("Comments and marked changes, with the names on them"),
	attached: msg("Files kept inside it"),
	pictures: msg("Details in a picture that couldn't be read"),
	links: msg("Links to other files, with their folders"),
} as const;

/** The list being gathered: one row for each label and value. */
export class Findings {
	readonly list: Finding[] = [];
	add(label: string, value?: string | Date) {
		const clean = typeof value === "string" ? value.trim() : value;
		if (typeof clean === "string" && !clean) return;
		const text = String(clean ?? "");
		if (
			this.list.some(
				(f) =>
					f.label === label &&
					(clean === undefined || String(f.value) === text),
			)
		)
			return;
		this.list.push({ label, value: clean });
	}
}
