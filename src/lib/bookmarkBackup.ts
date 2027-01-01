import {
	type Bookmark,
	type Bookmarks,
	normalizeBookmarks,
	recoverBookmarks,
} from "./bookmarks";
import type { RecentEntry } from "./types";

/**
 * Bookmarks in a backup. An address means nothing on another phone, so a
 * file goes by its name and size as well. Until it is opened there, its
 * bookmarks wait under those.
 */
export interface CarriedBookmarks {
	/** What the file is known by on the device that made the backup. */
	id: string;
	name?: string;
	size?: number;
	list: Bookmark[];
}

/** Where bookmarks wait for the file of this name and size. */
export const waitingKey = (name: string, size: number) =>
	`from:${size}:${name}`;

/** A file in the recent list, as far as its bookmarks need to know. */
type Listed = Pick<RecentEntry, "id" | "name" | "size">;

/** Every file's bookmarks for a backup, named from the recent list. A
 * file no longer in it has only its id, which helps on this device. */
export function carryBookmarks(
	all: Bookmarks,
	recents: readonly Listed[],
): CarriedBookmarks[] {
	const files = new Map(recents.map((entry) => [entry.id, entry]));
	return Object.entries(all).map(([id, list]) => {
		const waiting = /^from:(\d+):(.+)$/s.exec(id);
		const file = files.get(id);
		return {
			id,
			...(waiting
				? { name: waiting[2], size: Number(waiting[1]) }
				: file && { name: file.name, size: file.size }),
			list,
		};
	});
}

/** A backup's bookmarks put with the ones here: with their file where the
 * recent list has it, else waiting for it. None here is replaced. */
export function bringBookmarks(
	all: Bookmarks,
	carried: unknown,
	recents: readonly Listed[],
): Bookmarks {
	let next = all;
	for (const raw of Array.isArray(carried) ? carried : []) {
		const { id, name, size, list } = (raw ?? {}) as Partial<CarriedBookmarks>;
		if (typeof id !== "string") continue;
		const older = normalizeBookmarks({ older: list }).older;
		if (!older) continue;
		const known = all[id] || recents.some((entry) => entry.id === id);
		const same = recents.find((e) => e.name === name && e.size === size);
		const to =
			known || typeof name !== "string" || typeof size !== "number"
				? id
				: (same?.id ?? waitingKey(name, size));
		// Added as older records are: beside what is there, each place once.
		const { older: _rest, ...joined } = recoverBookmarks(
			{ ...next, older },
			to,
			"older",
		);
		next = joined;
	}
	return next;
}

/** The file of this name and size was opened: what waited is its own. */
export function claimBookmarks(
	all: Bookmarks,
	file: string,
	waiting: string,
): Bookmarks {
	if (!all[waiting]) return all;
	const next = { ...recoverBookmarks(all, file, waiting) };
	delete next[waiting];
	return next;
}
