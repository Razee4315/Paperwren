/**
 * What was read from a scan, kept with its content key: a page takes
 * long enough on a phone that it should only ever be read once.
 */

import { backend } from "./backend";
import { LANGUAGES, type Language } from "./i18n";
import type { ReadLine } from "./ocr";

export interface KeptRead {
	language: Language;
	/** Image rotation in degrees, so saved word boxes match the preview. */
	rotation?: number;
	/** The lines of each page read, by its index. */
	pages: Record<string, ReadLine[]>;
}

const storeKey = (key: string) => `read_${key}`;

const isLine = (line: unknown) => {
	const l = line as Partial<ReadLine> | null;
	return (
		!!l &&
		typeof l.text === "string" &&
		Array.isArray(l.words) &&
		Number.isFinite(l.x) &&
		Number.isFinite(l.y) &&
		Number.isFinite(l.w) &&
		Number.isFinite(l.h)
	);
};

export function validRead(raw: unknown): KeptRead | null {
	const read = raw as Partial<KeptRead> | null;
	if (!read || !read.pages || typeof read.pages !== "object") return null;
	if (!LANGUAGES.some(([code]) => code === read.language)) return null;
	const pages: Record<string, ReadLine[]> = {};
	for (const [page, lines] of Object.entries(read.pages)) {
		if (/^\d+$/.test(page) && Array.isArray(lines) && lines.every(isLine))
			pages[page] = lines;
	}
	return {
		language: read.language as Language,
		pages,
		rotation: Number.isFinite(read.rotation) ? read.rotation : undefined,
	};
}

const LIST_KEY = "reads_v1";

/** A snapshot of cleared OCR reads, for Settings Undo. */
export type ReadSnapshot = Array<{ key: string; read: KeptRead }>;

/** The list as last read or written: each page read saves, and the
 * list is not read from the store again for every one. */
let known: string[] | null = null;
/** Index updates wait their turn so concurrent saves and clears do not race. */
let listing: Promise<unknown> = Promise.resolve();

const readList = async (): Promise<string[]> => {
	if (known) return known;
	const list = await backend.storeGet(LIST_KEY);
	const valid = Array.isArray(list)
		? list.filter(
				(key): key is string =>
					typeof key === "string" && /^[0-9a-f]{32}$/.test(key),
			)
		: [];
	// A write made while this was reading is the newer list.
	known ??= valid;
	return known;
};

function changeList(edit: (list: string[]) => string[]): Promise<string[]> {
	const run = listing.then(async () => {
		const next = edit(await readList());
		await backend.storeSet(LIST_KEY, next);
		known = next;
		return next;
	});
	listing = run.catch(() => {});
	return run;
}

export const loadRead = async (key: string) =>
	validRead(await backend.storeGet(storeKey(key)).catch(() => null));

export async function saveRead(key: string, read: KeptRead | null) {
	if (read) {
		await backend.storeSet(storeKey(key), read);
		await changeList((list) => [key, ...list.filter((other) => other !== key)]);
	} else {
		await changeList((list) => list.filter((other) => other !== key));
		await backend.storeSet(storeKey(key), null);
	}
}

/** How many documents have text kept. */
export const readCount = async () => (await readList()).length;

/** Forget everything read from scans. Returns a snapshot for Undo. */
export async function clearReads(): Promise<ReadSnapshot> {
	const keys = await readList();
	const snapshot: ReadSnapshot = [];
	for (const key of keys) {
		const read = await loadRead(key);
		if (read) snapshot.push({ key, read });
	}
	for (const key of keys) await backend.storeSet(storeKey(key), null);
	await changeList(() => []);
	return snapshot;
}

/** Bring back previously cleared OCR reads (for Settings Undo). */
export async function restoreReads(snapshot: ReadSnapshot): Promise<number> {
	if (!snapshot.length) return 0;
	const written: string[] = [];
	for (const { key, read } of snapshot) {
		if (!/^[0-9a-f]{32}$/.test(key)) continue;
		const clean = validRead(read);
		if (!clean) continue;
		await backend.storeSet(storeKey(key), clean);
		written.push(key);
	}
	if (written.length) {
		const added = new Set(written);
		await changeList((list) => [
			...written,
			...list.filter((key) => !added.has(key)),
		]);
	}
	return written.length;
}
