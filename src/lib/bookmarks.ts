/**
 * Bookmarks: places in a document the reader asked to come back to.
 * They live in the app's own storage, by file (the same identity as
 * recents), and are never written into the document. Pure functions over
 * plain data, so every rule is unit-tested without React.
 */

import { cleanPosition, idForReopen, legacyIdForReopen } from "./recents";
import type { Position, Reopen } from "./types";

export interface Bookmark {
	id: string;
	/** What the place is called: "Page 12", or the words found there. */
	label: string;
	position: Position;
	/** When it was made. */
	at: number;
}

/** Every file's bookmarks, by file id. */
export type Bookmarks = Record<string, Bookmark[]>;

/** Older ids can name multiple documents. Keep unmatched and ambiguous
 * records available for explicit assignment in the bookmark panel. */
export function migrateBookmarkKeys(
	all: Bookmarks,
	sources: Reopen[],
): Bookmarks {
	const targets = new Map<string, string | null>();
	for (const source of sources) {
		const old = legacyIdForReopen(source);
		if (!all[old]) continue;
		const id = idForReopen(source);
		targets.set(old, targets.has(old) && targets.get(old) !== id ? null : id);
	}
	const next = { ...all };
	for (const [old, id] of targets) {
		if (!id || next[id]) continue;
		next[id] = next[old];
		delete next[old];
	}
	return next;
}

export const BOOKMARKS_KEY = "bookmarks_v1";
/** A file keeps this many; more is a list nobody reads. */
const MAX_PER_FILE = 500;
const MAX_LABEL = 120;

/** Where a position falls in reading order. */
export function orderOf(position: Position): number {
	switch (position.kind) {
		case "pdf":
			// Down the page: a larger "top" (PDF points from the bottom) is
			// higher up, so earlier.
			return position.page * 1e6 - Math.min(1e6 - 1, Math.max(0, position.top));
		case "slides":
			return position.slide;
		case "pages":
			return position.page;
		case "sheet":
			return position.sheet * 1e12 + position.top * 1e4 + position.left;
		case "scroll":
			return position.ratio;
	}
}

/** By chapter where both know theirs: a share of the whole height is a
 * guess until every chapter has been drawn. */
function inOrder(a: Position, b: Position): number {
	if (
		a.kind === "scroll" &&
		b.kind === "scroll" &&
		a.part !== undefined &&
		b.part !== undefined
	)
		return a.part - b.part || (a.within ?? 0) - (b.within ?? 0);
	return orderOf(a) - orderOf(b);
}

/** Two positions so close a second bookmark there would be the same. */
export function samePlace(a: Position, b: Position): boolean {
	if (a.kind !== b.kind) return false;
	switch (a.kind) {
		case "pdf":
			return (
				b.kind === "pdf" && a.page === b.page && Math.abs(a.top - b.top) < 40
			);
		case "slides":
			return b.kind === "slides" && a.slide === b.slide;
		case "pages":
			return b.kind === "pages" && a.page === b.page;
		case "sheet":
			return (
				b.kind === "sheet" &&
				a.sheet === b.sheet &&
				Math.abs(a.top - b.top) < 40 &&
				Math.abs(a.left - b.left) < 40
			);
		case "scroll":
			if (b.kind !== "scroll") return false;
			return a.part !== undefined && b.part !== undefined
				? a.part === b.part &&
						Math.abs((a.within ?? 0) - (b.within ?? 0)) < 0.01
				: Math.abs(a.ratio - b.ratio) < 0.005;
	}
}

const tidyLabel = (label: string) => {
	const one = label.replace(/\s+/g, " ").trim();
	return one.length > MAX_LABEL ? `${one.slice(0, MAX_LABEL - 1)}…` : one;
};

/** Add a bookmark (or rename the one already at that place), keeping
 * the list in reading order. */
export function bookmarkChange(list: Bookmark[], mark: Bookmark) {
	const added = { ...mark, label: tidyLabel(mark.label) };
	const displaced = list.filter((b) => samePlace(b.position, mark.position));
	const kept = list.filter((b) => !displaced.includes(b));
	if (kept.length >= MAX_PER_FILE) return null;
	const ordered = (items: Bookmark[]) =>
		items.sort((a, b) => inOrder(a.position, b.position));
	const next = ordered([...kept, added]);
	return {
		next,
		undo(current: Bookmark[]): Bookmark[] | null {
			const matching = current.find((b) => b.id === added.id);
			if (
				!matching ||
				matching.at !== added.at ||
				matching.label !== added.label ||
				JSON.stringify(cleanPosition(matching.position)) !==
					JSON.stringify(cleanPosition(added.position))
			)
				return null;
			const others = removeBookmark(current, added.id);
			if (others.length + displaced.length > MAX_PER_FILE) return null;
			if (
				displaced.some((old) =>
					others.some(
						(b) => b.id === old.id || samePlace(b.position, old.position),
					),
				)
			)
				return null;
			return ordered([...others, ...displaced]);
		},
	};
}

export function addBookmark(list: Bookmark[], mark: Bookmark): Bookmark[] {
	return bookmarkChange(list, mark)?.next ?? list;
}

/** Assign older records without replacing current labels or losing overflow.
 * Unassigned bookmarks can still be claimed after making room. */
export function recoverBookmarks(
	all: Bookmarks,
	file: string,
	legacy: string,
): Bookmarks {
	const older = all[legacy];
	if (!older || file === legacy) return all;
	let list = all[file] ?? [];
	const remaining: Bookmark[] = [];
	for (const mark of older) {
		if (
			list.length >= MAX_PER_FILE ||
			list.some((b) => b.id === mark.id || samePlace(b.position, mark.position))
		) {
			remaining.push(mark);
		} else {
			list = addBookmark(list, mark);
		}
	}
	if (remaining.length === older.length) return all;
	const next = { ...all, [file]: list };
	if (remaining.length) next[legacy] = remaining;
	else delete next[legacy];
	return next;
}

/** Two addresses turned out to be one file: its bookmarks go together
 * under `to`, each place once. */
export function joinBookmarks(
	all: Bookmarks,
	from: string,
	to: string,
): Bookmarks {
	if (from === to || !all[from]) return all;
	const next = { ...recoverBookmarks(all, to, from) };
	delete next[from];
	return next;
}

export function removeBookmark(list: Bookmark[], id: string): Bookmark[] {
	return list.filter((b) => b.id !== id);
}

/** Validate what storage gave back; anything unusable is dropped. */
export function normalizeBookmarks(value: unknown): Bookmarks {
	if (!value || typeof value !== "object" || Array.isArray(value)) return {};
	const out: Bookmarks = {};
	for (const [file, raw] of Object.entries(value as Record<string, unknown>)) {
		if (!Array.isArray(raw)) continue;
		let list: Bookmark[] = [];
		for (const item of raw) {
			if (!item || typeof item !== "object") continue;
			const b = item as Record<string, unknown>;
			const position = cleanPosition(b.position);
			if (!position || typeof b.id !== "string") continue;
			list = addBookmark(list, {
				id: b.id,
				label: typeof b.label === "string" ? b.label : "",
				position,
				at: typeof b.at === "number" && Number.isFinite(b.at) ? b.at : 0,
			});
		}
		if (list.length) out[file] = list;
	}
	return out;
}
