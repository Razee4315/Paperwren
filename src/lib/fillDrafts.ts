/**
 * Forms being filled in, kept on this device until they are saved: a phone
 * can end the app while its picture picker or its save screen is open, and
 * everything typed and signed was gone.
 *
 * Each is found again by what its file contains, as a document's marks are
 * (docMarks), so the same form opened again from a chat finds its own. The
 * answers and the places of the marks are in one small list; the pictures
 * of signatures and stamps, which are large, are written beside it, once
 * for each form and only when they change.
 *
 * Never kept: a digital ID, a password, anything of a file opened with a
 * password. A draft goes when the copy is saved, when it is discarded, and
 * after 30 days.
 */

import type { Face } from "./handwriting";
import type { Ink } from "./inks";
import {
	createStoredValue,
	readStoredRecord,
	withDocumentWrites,
} from "./storedValue";

const KINDS = [
	"sign",
	"initials",
	"stamp",
	"text",
	"date",
	"check",
	"cross",
] as const;
const LETTERING: Face[] = ["plain", "neat", "cursive", "quick"];

/** Something put on a page, without its picture. */
export interface DraftMark {
	kind: (typeof KINDS)[number];
	page: number;
	x: number;
	y: number;
	w: number;
	h: number;
	text?: string;
	lines?: string[];
	/** Which of the draft's pictures it shows. */
	picture?: string;
}

export interface FillDraft {
	name: string;
	/** ms since 1970. */
	updatedAt: number;
	/** The form's answers by the fields' names. */
	values: Record<string, string | boolean | null>;
	marks: DraftMark[];
	ink: Ink;
	face: Face;
}

/** "image/png" data URLs by their name in the draft. */
export type DraftPictures = Record<string, string>;

interface Drafts {
	/** By content key. */
	docs: Record<string, FillDraft>;
	/** Forms whose pictures are still to be deleted: written down first, so
	 * an app that ends in between deletes them the next time. */
	stale: string[];
}

const LIST_KEY = "fill_drafts_v1";
const pictureKey = (key: string) => `fill_${key}`;
const isKey = (key: unknown): key is string =>
	typeof key === "string" && /^[0-9a-f]{32}$/.test(key);

/** Kept no longer than this. */
const DAYS = 30;
const KEPT_MS = DAYS * 24 * 60 * 60 * 1000;
/** The oldest goes when there are more. */
const MOST = 20;
/** The pictures of one form, in characters: well inside what the store
 * takes in one value (16 MiB). */
export const MOST_PICTURES = 6_000_000;

const isObject = (raw: unknown): raw is Record<string, unknown> =>
	!!raw && typeof raw === "object" && !Array.isArray(raw);

function validMark(raw: unknown): DraftMark | null {
	if (!isObject(raw)) return null;
	const m = raw as Partial<DraftMark>;
	if (!KINDS.includes(m.kind as DraftMark["kind"])) return null;
	if (!Number.isInteger(m.page) || (m.page as number) < 0) return null;
	if (![m.x, m.y, m.w, m.h].every(Number.isFinite)) return null;
	return {
		kind: m.kind as DraftMark["kind"],
		page: m.page as number,
		x: m.x as number,
		y: m.y as number,
		w: m.w as number,
		h: m.h as number,
		text: typeof m.text === "string" ? m.text : undefined,
		lines:
			Array.isArray(m.lines) && m.lines.every((l) => typeof l === "string")
				? m.lines
				: undefined,
		picture: typeof m.picture === "string" ? m.picture : undefined,
	};
}

export function validDraft(raw: unknown): FillDraft | null {
	if (!isObject(raw) || !Number.isFinite(raw.updatedAt)) return null;
	const values: FillDraft["values"] = {};
	if (isObject(raw.values))
		for (const [name, value] of Object.entries(raw.values))
			if (
				value === null ||
				typeof value === "string" ||
				typeof value === "boolean"
			)
				values[name] = value;
	return {
		name: typeof raw.name === "string" ? raw.name : "",
		updatedAt: raw.updatedAt as number,
		values,
		marks: Array.isArray(raw.marks)
			? raw.marks.flatMap((mark) => validMark(mark) ?? [])
			: [],
		ink: raw.ink === "black" ? "black" : "blue",
		face: LETTERING.find((face) => face === raw.face) ?? "plain",
	};
}

function validDrafts(raw: unknown): Drafts {
	const docs: Drafts["docs"] = {};
	if (isObject(raw) && isObject(raw.docs))
		for (const [key, value] of Object.entries(raw.docs)) {
			const draft = isKey(key) ? validDraft(value) : null;
			if (draft) docs[key] = draft;
		}
	return {
		docs,
		stale:
			isObject(raw) && Array.isArray(raw.stale) ? raw.stale.filter(isKey) : [],
	};
}

const validPictures = (raw: unknown): DraftPictures | null => {
	if (!isObject(raw)) return null;
	const pictures: DraftPictures = {};
	for (const [id, src] of Object.entries(raw))
		if (typeof src === "string" && src.startsWith("data:image/png;base64,"))
			pictures[id] = src;
	return pictures;
};

const store = createStoredValue<Drafts>({
	key: LIST_KEY,
	initial: { docs: {}, stale: [] },
	normalize: validDrafts,
	// With none left, nothing is.
	stored: (all) =>
		Object.keys(all.docs).length || all.stale.length ? all : null,
	// A computer's windows share it: each writes its own form into it.
	shared: true,
	// A word typed is one write.
	delay: 600,
});

/** Pictures are written one form after another, and always after the list
 * that says they are there. */
let pictures: Promise<unknown> = Promise.resolve();
/** The pictures last written here, by their form. */
const written = new Map<string, string>();

const without = (key: string) => (all: Drafts) => {
	const { [key]: gone, ...docs } = all.docs;
	return {
		docs,
		stale: gone && !all.stale.includes(key) ? [...all.stale, key] : all.stale,
	};
};

/** Delete the pictures of every form that has no draft any more. */
function sweepPictures(): Promise<unknown> {
	pictures = pictures
		.then(async () => {
			if (!(await store.flush())) return;
			const done: string[] = [];
			for (const key of store.value.get().stale) {
				written.delete(key);
				if (store.value.get().docs[key]) continue;
				await withDocumentWrites(async () => {
					const record = await readStoredRecord(pictureKey(key), (raw) => raw);
					if (record.value !== null) await record.replace(null);
				});
				done.push(key);
			}
			if (!done.length) return;
			store.edit((all) => ({
				...all,
				stale: all.stale.filter((key) => !done.includes(key) || all.docs[key]),
			}));
			await store.flush();
		})
		// Still in `stale`: the next time.
		.catch(() => {});
	return pictures;
}

/** Drop what is too old, and the oldest of too many. Run when the app is
 * idle and before a draft is looked for. */
export async function sweepDrafts(now = Date.now()): Promise<void> {
	await store.load();
	if (!store.ready.get()) return;
	const { docs, stale } = store.value.get();
	const old = Object.entries(docs)
		.sort(([, a], [, b]) => b.updatedAt - a.updatedAt)
		.filter(([, draft], i) => i >= MOST || now - draft.updatedAt > KEPT_MS);
	for (const [key] of old) store.edit(without(key));
	if (old.length || stale.length) await sweepPictures();
}

/** The draft of a form, if it has one. A picture that could not be kept is
 * missing from `pictures`. */
export async function loadDraft(
	key: string,
): Promise<{ draft: FillDraft; pictures: DraftPictures } | null> {
	if (!isKey(key)) return null;
	await sweepDrafts();
	// What another window has just written, or dropped.
	store.refresh();
	await store.flush();
	const draft = store.value.get().docs[key];
	if (!draft) return null;
	if (!draft.marks.some((mark) => mark.picture)) return { draft, pictures: {} };
	const record = await readStoredRecord(pictureKey(key), validPictures).catch(
		() => null,
	);
	const kept = record?.value ?? {};
	written.set(key, Object.keys(kept).sort().join());
	return { draft, pictures: kept };
}

/** Keep a form as it is now: written shortly, or at once when the app is
 * put away (storedValue). Pictures too large to keep are left out; the
 * answers and the other marks stay. */
export function keepDraft(
	key: string,
	draft: FillDraft,
	all: DraftPictures,
): void {
	if (!isKey(key)) return;
	const kept: DraftPictures = {};
	let size = 0;
	for (const [id, src] of Object.entries(all)) {
		if (size + src.length > MOST_PICTURES) continue;
		size += src.length;
		kept[id] = src;
	}
	store.edit((drafts) => ({
		docs: { ...drafts.docs, [key]: draft },
		stale: drafts.stale.filter((other) => other !== key),
	}));
	const names = Object.keys(kept).sort().join();
	if ((written.get(key) ?? "") === names) return;
	written.set(key, names);
	pictures = pictures
		.then(async () => {
			if (!store.ready.get()) await store.load();
			if (!(await store.flush())) throw new Error("draft not kept");
			// Dropped meanwhile: nothing of it is written again.
			if (!store.value.get().docs[key]) return;
			await withDocumentWrites(async () => {
				const record = await readStoredRecord(pictureKey(key), validPictures);
				await record.replace(names ? kept : null);
			});
		})
		.catch(() => {
			// The store says so itself when it can't write; the next change
			// tries the pictures again.
			if (written.get(key) === names) written.delete(key);
		});
}

/** Forget a form: it is saved, or discarded. Resolves once it is gone. */
export async function dropDraft(key: string): Promise<void> {
	if (!isKey(key) || !store.value.get().docs[key]) return;
	written.delete(key);
	store.edit(without(key));
	await store.flush();
	await sweepPictures();
}

/** What Settings deletes, and can bring back. */
export type DraftSnapshot = Array<{
	key: string;
	draft: FillDraft;
	pictures: DraftPictures;
}>;

export async function draftCount(): Promise<number> {
	await sweepDrafts();
	if (!store.ready.get()) throw new Error("drafts not read");
	return Object.keys(store.value.get().docs).length;
}

export async function clearDrafts(): Promise<DraftSnapshot> {
	await sweepDrafts();
	const gone: DraftSnapshot = [];
	for (const key of Object.keys(store.value.get().docs)) {
		const found = await loadDraft(key);
		if (found) gone.push({ key, ...found });
	}
	await store.commit((all) =>
		gone.reduce((next, { key }) => without(key)(next), all),
	);
	for (const { key } of gone) written.delete(key);
	await sweepPictures();
	return gone;
}

/** Undo of clearDrafts. A draft begun since stays. */
export async function restoreDrafts(gone: DraftSnapshot): Promise<void> {
	for (const { key, draft, pictures: kept } of gone)
		if (!store.value.get().docs[key]) keepDraft(key, draft, kept);
	if (!(await store.flush())) throw new Error("drafts not restored");
	await pictures;
}

/** Only the window that has a form open first keeps its draft: a second one
 * with the same file waits its turn. `work` runs when it is this one's, and
 * holds it until the returned function is called. */
export function ownDraft(key: string, work: () => void): () => void {
	let gone = false;
	let release = () => {};
	const locks = globalThis.navigator?.locks;
	if (!locks) {
		work();
		return release;
	}
	locks
		.request(`paperwren-fill-${key}`, () => {
			if (gone) return;
			work();
			return new Promise<void>((done) => {
				release = done;
			});
		})
		.catch(() => {});
	return () => {
		gone = true;
		release();
	};
}
