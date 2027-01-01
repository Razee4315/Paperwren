/**
 * The files this window has open, so a copy the reader saves never goes
 * over one of them: the app's rule is that a tool saves a new copy and
 * the file it opened is never changed. Whoever holds files (the tabs, a
 * tool's list) says which; the save is refused where the reader picks
 * one of them, and asked again.
 */

import { msg } from "./i18n";
import { managedRelPath } from "./recents";
import type { Reopen } from "./types";

const held = new Map<string, string[]>();
/** Everything each owner holds, a phone's copies and documents too, so
 * housekeeping never deletes or gives back what is open. */
const holding = new Map<string, Reopen[]>();
const listeners = new Set<() => void>();
let nextAction = 0;

/** A file action may start from a closed Recent or a folder listing.
 * Hold its sources from the first read until cancellation or completion. */
export function holdSources(sources: Array<Reopen | undefined>) {
	const owner = `action-${++nextAction}`;
	holdOpen(owner, sources);
	return () => holdOpen(owner, []);
}

/** The desktop paths among `reopens` (a phone's files are copies or
 * documents the system hands over: saving never reaches them). */
export function pathsOf(reopens: Array<Reopen | undefined>): string[] {
	const paths: string[] = [];
	for (const reopen of reopens)
		if (reopen?.kind === "path" && !paths.includes(reopen.path))
			paths.push(reopen.path);
	return paths;
}

/** `owner` has these files open now (an empty list lets them go). */
export function holdOpen(owner: string, reopens: Array<Reopen | undefined>) {
	const paths = pathsOf(reopens);
	if (paths.length) held.set(owner, paths);
	else held.delete(owner);
	const all = reopens.filter((r): r is Reopen => !!r);
	const before = holding.get(owner) ?? [];
	if (all.length) holding.set(owner, all);
	else holding.delete(owner);
	if (JSON.stringify(before) !== JSON.stringify(all))
		for (const heard of [...listeners]) heard();
}

/** Hear when what is open changes (a document or a tool closed).
 * Returns a stop. */
export function watchOpen(heard: () => void): () => void {
	listeners.add(heard);
	return () => {
		listeners.delete(heard);
	};
}

/** The managed copies open now, relative to the imports directory, as
 * the Rust housekeeping commands take them. */
export function openManagedPaths(): string[] {
	const paths = new Set<string>();
	for (const reopen of [...holding.values()].flat()) {
		const rel = reopen.kind === "managed" ? managedRelPath(reopen.path) : null;
		if (rel) paths.add(rel);
	}
	return [...paths];
}

/** Browser tabs or tools still reading an entry removed from Recent. */
export function openBrowserKeys(): string[] {
	return [...holding.values()]
		.flat()
		.flatMap((reopen) => (reopen.kind === "browser" ? [reopen.key] : []));
}

/** The Android documents open now: ones opened where they are, and the
 * originals of open copies. */
export function openDocuments(
	sources: Array<Reopen | undefined> = [],
): string[] {
	const uris = new Set<string>();
	for (const reopen of [...holding.values(), sources].flat()) {
		if (!reopen) continue;
		if (reopen.kind === "uri") uris.add(reopen.uri);
		else if (reopen.kind === "managed" && reopen.origin)
			uris.add(reopen.origin);
	}
	return [...uris];
}

/** Every file open in this window, each once. */
export function openPaths(sources: Array<Reopen | undefined> = []): string[] {
	return [...new Set([...held.values(), pathsOf(sources)].flat())];
}

/** The refusal the desktop side gives a save over an open file. */
export const OPEN_FILE = "is_open";

export const OPEN_FILE_NOTE = msg(
	"That's the file you have open. Choose another name.",
);

/** Android stopped writing halfway and could not take the file back: one
 * the reader chose to replace, or one its folder would not delete. */
export const INCOMPLETE_COPY_NOTE = msg(
	"The copy was cut short, so that file is incomplete. Save it again.",
);

function isOpenRefusal(err: unknown): boolean {
	return (err as { kind?: unknown } | null)?.kind === OPEN_FILE;
}

/**
 * Save, telling the reader when they picked a file that is open and
 * asking again (the system's save screen comes back) until they pick
 * another place or cancel. `save` is given the open files to refuse.
 */
export async function saveAsking<T>(
	save: (open: string[]) => Promise<T>,
	refused: (note: string) => void,
	open: () => string[] = openPaths,
	tries = 5,
): Promise<T | null> {
	for (let left = tries; ; left--) {
		try {
			return await save(open());
		} catch (err) {
			if (!isOpenRefusal(err)) throw err;
			refused(OPEN_FILE_NOTE);
			// The reader keeps picking it: leave it to them to try again.
			if (left <= 1) return null;
		}
	}
}

let notice: (note: string) => void = () => {};

/** How the app says a save was refused (set once by the app). */
export function onSaveRefused(say: (note: string) => void) {
	notice = say;
}

export function saveRefused(note: string) {
	notice(note);
}

/** A Unix file name can have line breaks. Keep boundaries in JSON. */
export function openHeader(paths: string[]): string {
	return encodeURIComponent(JSON.stringify(paths));
}
