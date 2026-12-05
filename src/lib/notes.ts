/**
 * Notes the reader writes in the app, kept on this device. Each note is
 * a file of its own in the app's store, with a list beside them holding
 * what the Notes screen shows and searches, so a long list opens without
 * reading every drawing. Nothing leaves the device, unless the reader
 * saves a note as a PDF or all of them as a backup file.
 *
 * A locked note is kept sealed (noteCrypto) under the Notes password:
 * its file holds only the cipher, and its line in the list holds no
 * title and no words, so search cannot reach it until Notes is
 * unlocked, and then only in memory.
 */

import { backend } from "./backend";
import { allMarks, restoreMarks } from "./docMarks";
import {
	type LockInfo,
	isSealed,
	openLock,
	sameLock,
	seal,
	unseal,
	validLock,
} from "./noteCrypto";
import {
	adoptLock,
	changingNotes,
	markChanging,
	notesLock,
	sessionKey,
} from "./noteLock";

export interface NoteStroke {
	/** Both as fractions of the sketch's width, so it can grow downward. */
	points: Array<[number, number]>;
	color: string;
	/** Units of a sheet SKETCH_WIDTH across. */
	width: number;
}

export type NoteBlock =
	| { kind: "text"; id: string; text: string }
	| { kind: "sketch"; id: string; height: number; strokes: NoteStroke[] };

export interface Note {
	id: string;
	title: string;
	blocks: NoteBlock[];
	createdAt: number;
	updatedAt: number;
	/** Kept sealed under the Notes password. */
	locked?: boolean;
}

/** A line of the Notes screen. */
export interface NoteSummary {
	id: string;
	title: string;
	/** The note's words, as far as search reaches. */
	text: string;
	drawn: boolean;
	updatedAt: number;
	/** A locked note: as stored, its title and words are empty. */
	locked?: boolean;
}

/** A locked note as stored: the note, sealed, and when it changed. */
interface SealedNote {
	id: string;
	locked: true;
	iv: string;
	data: string;
	updatedAt: number;
}

export const NOTES_KEY = "notes_v1";
export const SKETCH_WIDTH = 1000;
/** A new sketch's height, on a sheet SKETCH_WIDTH across. */
export const SKETCH_HEIGHT = 600;
const SEARCH_LENGTH = 4000;
/** What a backup file says it is. */
const BACKUP_KIND = "paperwren-notes";
/** Said when a locked note is read or written without the key. */
export const LOCKED = "locked";

const ID = /^[a-z0-9]{1,40}$/;
const noteKey = (id: string) => `note_${id}`;
const fresh = () =>
	`${Date.now().toString(36)}${Math.random().toString(36).slice(2, 8)}`;

export const blockId = fresh;

export function newNote(now = Date.now()): Note {
	return {
		id: fresh(),
		title: "",
		blocks: [{ kind: "text", id: fresh(), text: "" }],
		createdAt: now,
		updatedAt: now,
	};
}

/** Nothing written or drawn: not worth keeping. */
export function isEmptyNote(note: Note): boolean {
	return (
		!note.title.trim() &&
		note.blocks.every((block) =>
			block.kind === "text" ? !block.text.trim() : !block.strokes.length,
		)
	);
}

export function summarize(note: Note): NoteSummary {
	const text = note.blocks
		.flatMap((block) => (block.kind === "text" ? [block.text.trim()] : []))
		.filter(Boolean)
		.join("\n");
	return {
		id: note.id,
		title: note.title.trim(),
		text: text.slice(0, SEARCH_LENGTH),
		drawn: note.blocks.some(
			(block) => block.kind === "sketch" && block.strokes.length > 0,
		),
		updatedAt: note.updatedAt,
	};
}

/** A locked note's line as stored: nothing of what it says. */
const lockedSummary = (id: string, updatedAt: number): NoteSummary => ({
	id,
	title: "",
	text: "",
	drawn: false,
	updatedAt,
	locked: true,
});

export function matchesNote(summary: NoteSummary, query: string): boolean {
	const q = query.trim().toLocaleLowerCase();
	return (
		!q ||
		summary.title.toLocaleLowerCase().includes(q) ||
		summary.text.toLocaleLowerCase().includes(q)
	);
}

function validPoint(p: unknown): p is [number, number] {
	return (
		Array.isArray(p) &&
		p.length === 2 &&
		Number.isFinite(p[0]) &&
		Number.isFinite(p[1])
	);
}

function validBlock(raw: unknown): NoteBlock | null {
	const block = raw as Partial<Extract<NoteBlock, { kind: "sketch" }>> &
		Partial<Extract<NoteBlock, { kind: "text" }>>;
	if (!block || typeof block.id !== "string") return null;
	if (block.kind === "text" && typeof block.text === "string")
		return { kind: "text", id: block.id, text: block.text };
	if (
		block.kind === "sketch" &&
		Number.isFinite(block.height) &&
		Array.isArray(block.strokes)
	)
		return {
			kind: "sketch",
			id: block.id,
			height: Math.max(100, Number(block.height)),
			strokes: block.strokes.filter(
				(s) =>
					s &&
					typeof s.color === "string" &&
					Number.isFinite(s.width) &&
					Array.isArray(s.points) &&
					s.points.every(validPoint),
			),
		};
	return null;
}

/** A note read from the store or a backup; null if it is not one. */
export function validNote(raw: unknown): Note | null {
	const note = raw as Partial<Note> | null;
	if (
		!note ||
		typeof note.id !== "string" ||
		!ID.test(note.id) ||
		!Array.isArray(note.blocks)
	)
		return null;
	const blocks = note.blocks.flatMap((b) => validBlock(b) ?? []);
	return {
		id: note.id,
		title: typeof note.title === "string" ? note.title : "",
		blocks: blocks.length ? blocks : [{ kind: "text", id: fresh(), text: "" }],
		createdAt: Number(note.createdAt) || 0,
		updatedAt: Number(note.updatedAt) || 0,
	};
}

function validSealedNote(raw: unknown): SealedNote | null {
	const note = raw as Partial<SealedNote> | null;
	if (
		!note ||
		note.locked !== true ||
		typeof note.id !== "string" ||
		!ID.test(note.id) ||
		!isSealed(raw)
	)
		return null;
	return {
		id: note.id,
		locked: true,
		iv: raw.iv,
		data: raw.data,
		updatedAt: Number(note.updatedAt) || 0,
	};
}

/** The note without its lock flag: what is sealed, or stored plain. */
function plainOf(note: Note): Note {
	const { locked: _locked, ...plain } = note;
	return plain;
}

async function sealNote(note: Note, key: CryptoKey): Promise<SealedNote> {
	const box = await seal(key, plainOf(note), note.id);
	return { id: note.id, locked: true, ...box, updatedAt: note.updatedAt };
}

/** The note in a sealed one; null when `key` is not its key. */
async function openSealedNote(
	sealed: SealedNote,
	key: CryptoKey,
): Promise<Note | null> {
	try {
		const note = validNote(await unseal(key, sealed, sealed.id));
		return note && note.id === sealed.id ? { ...note, locked: true } : null;
	} catch {
		return null;
	}
}

function validSummaries(raw: unknown): NoteSummary[] {
	if (!Array.isArray(raw)) return [];
	return raw.filter(
		(n): n is NoteSummary =>
			!!n &&
			typeof n.id === "string" &&
			typeof n.title === "string" &&
			typeof n.text === "string" &&
			Number.isFinite(n.updatedAt),
	);
}

// Index updates wait their turn so concurrent saves, deletes and restores
// never overwrite each other's changes to NOTES_KEY.
let indexQueue: Promise<unknown> = Promise.resolve();

function updateIndex(
	edit: (list: NoteSummary[]) => NoteSummary[],
): Promise<NoteSummary[]> {
	const run = indexQueue.then(async () => {
		const current = validSummaries(await backend.storeGet(NOTES_KEY));
		const next = edit(current);
		await backend.storeSet(NOTES_KEY, next);
		return next;
	});
	indexQueue = run.catch(() => {});
	return run;
}

export async function loadNotes(): Promise<NoteSummary[]> {
	return validSummaries(await backend.storeGet(NOTES_KEY).catch(() => null));
}

/** A note as stored. A locked one is opened with `key` (by default the
 * open session's); without one it rejects with Error(LOCKED). */
export async function loadNote(
	id: string,
	key: CryptoKey | null = sessionKey(),
): Promise<Note | null> {
	const raw = await backend.storeGet(noteKey(id)).catch(() => null);
	const sealed = validSealedNote(raw);
	if (!sealed) return validNote(raw);
	if (!key) throw new Error(LOCKED);
	return openSealedNote(sealed, key);
}

/** Keep a note and put it at the top of the list. A failed write
 * reaches the caller, who still holds the note. A locked note is sealed
 * with `key` (by default the open session's) and rejects without one. */
export async function saveNote(
	note: Note,
	key: CryptoKey | null = sessionKey(),
): Promise<NoteSummary[]> {
	if (note.locked && !key) throw new Error(LOCKED);
	// Write the note body before pointing the index at it.
	await backend.storeSet(
		noteKey(note.id),
		note.locked && key ? await sealNote(note, key) : plainOf(note),
	);
	const summary = note.locked
		? lockedSummary(note.id, note.updatedAt)
		: summarize(note);
	return updateIndex((list) => [
		summary,
		...list.filter((n) => n.id !== note.id),
	]);
}

/** Lock a note, or take its lock off. Its new body is written first and
 * its list line after; the note is marked as changing around both, so
 * a change cut short between them is finished by `recoverLocks` and the
 * list never keeps the words of a note that is locked. */
export async function changeNoteLock(
	note: Note,
	locked: boolean,
	key: CryptoKey | null = sessionKey(),
): Promise<NoteSummary[]> {
	if (locked && !key) throw new Error(LOCKED);
	await markChanging(note.id, true);
	const list = await saveNote(
		locked ? { ...plainOf(note), locked: true } : plainOf(note),
		key,
	);
	// Left marked, the next visit only checks this note again.
	await markChanging(note.id, false).catch(() => {});
	return list;
}

/** Finish lock changes that were cut short: each note marked as
 * changing gets the list line its body calls for. */
export async function recoverLocks(): Promise<void> {
	for (const id of await changingNotes()) {
		const raw = await backend.storeGet(noteKey(id));
		const sealed = validSealedNote(raw);
		const plain = sealed ? null : validNote(raw);
		await updateIndex((list) =>
			list.map((row) => {
				if (row.id !== id) return row;
				if (sealed) return lockedSummary(id, row.updatedAt);
				return plain ? summarize(plain) : row;
			}),
		);
		await markChanging(id, false);
	}
}

/** What search needs of each locked note, opened with `key`: kept only
 * in memory, by the screen, while Notes is unlocked. */
export async function openSummaries(
	list: NoteSummary[],
	key: CryptoKey,
): Promise<Map<string, NoteSummary>> {
	const opened = new Map<string, NoteSummary>();
	for (const row of list) {
		if (!row.locked) continue;
		const sealed = validSealedNote(
			await backend.storeGet(noteKey(row.id)).catch(() => null),
		);
		const note = sealed && (await openSealedNote(sealed, key));
		if (note)
			opened.set(row.id, {
				...summarize(note),
				updatedAt: row.updatedAt,
				locked: true,
			});
	}
	return opened;
}

export async function deleteNote(id: string): Promise<NoteSummary[]> {
	// Remove from the index before dropping the note body.
	const list = await updateIndex((current) =>
		current.filter((n) => n.id !== id),
	);
	await backend.storeSet(noteKey(id), null);
	return list;
}

/** Every note as one file's bytes, to keep somewhere safe: the app's
 * store goes when the app is uninstalled. Locked notes stay sealed, with
 * the lock they open with (version 3); no password is needed to make it. */
export async function backupNotes(): Promise<Uint8Array> {
	const notes: Array<Note | SealedNote> = [];
	for (const { id } of await loadNotes()) {
		const raw = await backend.storeGet(noteKey(id)).catch(() => null);
		const note = validSealedNote(raw) ?? validNote(raw);
		if (note) notes.push(note);
	}
	const lock = notes.some((note) => note.locked)
		? await notesLock().catch(() => null)
		: null;
	return new TextEncoder().encode(
		JSON.stringify({
			kind: BACKUP_KIND,
			version: 3,
			notes,
			...(lock ? { lock } : {}),
			// What was marked on documents goes with them.
			marks: await allMarks().catch(() => []),
		}),
	);
}

/** A password a restore needs: the backup's own ("backup"), or this
 * device's to open Notes here ("here"). `wrong`: the last one given did
 * not work. Null leaves the backup's locked notes out. */
export type AskPassword = (
	which: "backup" | "here",
	wrong: boolean,
) => Promise<string | null>;

export interface Restored {
	/** Notes brought back. */
	added: number;
	/** Locked notes of the backup left out: no password for them. */
	left: number;
}

async function askUntilRight(
	which: "backup" | "here",
	ask: AskPassword | undefined,
	open: (password: string) => Promise<CryptoKey | null>,
): Promise<CryptoKey | null> {
	let wrong = false;
	while (ask) {
		const password = await ask(which, wrong);
		if (password === null) return null;
		const key = await open(password);
		if (key) return key;
		wrong = true;
	}
	return null;
}

/** The backup's locked notes, ready to store here as they are: kept as
 * they come when they share this device's lock (or this device takes
 * theirs, having none), else opened with the backup's password and
 * sealed again with this device's key. */
async function sealedForHere(
	incoming: SealedNote[],
	theirs: LockInfo | null,
	ask: AskPassword | undefined,
): Promise<SealedNote[]> {
	if (!incoming.length || !theirs) return [];
	const here = await notesLock();
	if (!here && (await adoptLock(theirs).catch(() => false))) return incoming;
	const mine = await notesLock();
	if (!mine) return [];
	if (sameLock(mine, theirs)) return incoming;
	const theirKey = await askUntilRight("backup", ask, (password) =>
		openLock(theirs, password),
	);
	if (!theirKey) return [];
	const myKey =
		sessionKey() ??
		(await askUntilRight("here", ask, (password) => openLock(mine, password)));
	if (!myKey) return [];
	const out: SealedNote[] = [];
	for (const sealed of incoming) {
		const note = await openSealedNote(sealed, theirKey);
		if (note)
			out.push(await sealNote({ ...note, updatedAt: sealed.updatedAt }, myKey));
	}
	return out;
}

/** Bring the notes of a backup file back, beside those here. A note that
 * is here too keeps whichever copy was changed last. Null when the file
 * is not a backup; otherwise how many notes came in, and how many locked
 * ones were left out. Version 2 backups (no locked notes) read as before. */
export async function restoreNotes(
	bytes: ArrayBuffer,
	ask?: AskPassword,
): Promise<Restored | null> {
	let data: {
		kind?: unknown;
		notes?: unknown;
		marks?: unknown;
		lock?: unknown;
	};
	try {
		data = JSON.parse(new TextDecoder().decode(bytes));
	} catch {
		return null;
	}
	if (data?.kind !== BACKUP_KIND || !Array.isArray(data.notes)) return null;
	const plain = data.notes.flatMap((raw) =>
		validSealedNote(raw) ? [] : (validNote(raw) ?? []),
	);
	const sealedIn = data.notes.flatMap((raw) => validSealedNote(raw) ?? []);
	const sealed = await sealedForHere(sealedIn, validLock(data.lock), ask);
	const incoming: Array<Note | SealedNote> = [...plain, ...sealed].sort(
		(a, b) => a.updatedAt - b.updatedAt,
	);
	let added = 0;
	const here = new Map((await loadNotes()).map((n) => [n.id, n]));
	// Each note is written before the index is updated once at the end.
	const written: NoteSummary[] = [];
	for (const note of incoming) {
		if ((here.get(note.id)?.updatedAt ?? -1) >= note.updatedAt) continue;
		await backend.storeSet(noteKey(note.id), note);
		const summary = note.locked
			? lockedSummary(note.id, note.updatedAt)
			: summarize(note as Note);
		here.set(note.id, summary);
		written.push(summary);
		added++;
	}
	if (written.length) {
		await updateIndex((current) => {
			const merged = new Map(current.map((n) => [n.id, n]));
			for (const summary of written) {
				if ((merged.get(summary.id)?.updatedAt ?? -1) < summary.updatedAt)
					merged.set(summary.id, summary);
			}
			// The list stays newest first.
			return [...merged.values()].sort((a, b) => b.updatedAt - a.updatedAt);
		});
	}
	if (Array.isArray(data.marks)) await restoreMarks(data.marks);
	return { added, left: sealedIn.length - sealed.length };
}
