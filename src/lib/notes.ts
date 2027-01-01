/**
 * Notes the reader writes in the app, kept on this device. Each note is
 * a file of its own in the app's store, with a list beside them holding
 * what the Notes screen shows and searches, so a long list opens without
 * reading every drawing. Nothing leaves the device, unless the reader
 * saves a note as a PDF or chooses to export a backup or recovery file.
 *
 * A locked note is kept sealed (noteCrypto) under the Notes password:
 * its file holds only the cipher, and its line in the list holds no
 * title and no words, so search cannot reach it until Notes is
 * unlocked, and then only in memory.
 */

import { backend } from "./backend";
import { BACKUP_KIND } from "./backupFile";
import {
	type DocMarks,
	prepareMarksRestore,
	readMarksSnapshot,
} from "./docMarks";
import {
	type LockInfo,
	isSealed,
	keyOpensLock,
	newLock,
	openLock,
	sameLock,
	seal,
	unseal,
	validLock,
} from "./noteCrypto";
import {
	MIN_PASSWORD,
	adoptLock,
	changingNotes,
	lockNotes,
	markChanging,
	notesLock,
	openSession,
	readLockRecord,
	relockKey,
	sessionKey,
	settleRelock,
} from "./noteLock";
import { StoreChanged } from "./serializedWriter";
import {
	type StoredRecord,
	flushMarksForBackup,
	readStoredRecord,
	withDocumentWrites,
} from "./storedValue";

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
/** The newest kind of backup this app reads. 2 added marks, 3 locked
 * notes, 4 bookmarks and, where asked for, signatures. */
const BACKUP_VERSION = 4;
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

/** Skip new blank drafts only. A saved note keeps its identity when cleared. */
export function isEmptyNote(note: Note): boolean {
	return (
		!note.title.trim() &&
		note.blocks.every((block) =>
			block.kind === "text" ? !block.text.trim() : !block.strokes.length,
		)
	);
}

/** Every word of a note. */
const wordsOf = (note: Note) =>
	note.blocks
		.flatMap((block) => (block.kind === "text" ? [block.text.trim()] : []))
		.filter(Boolean)
		.join("\n");

export function summarize(note: Note): NoteSummary {
	return {
		id: note.id,
		title: note.title.trim(),
		text: wordsOf(note).slice(0, SEARCH_LENGTH),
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

/** `all`, when given, is every word of the note in lower case: the list
 * holds only the start of a long one (`readLongNotes`). */
export function matchesNote(
	summary: NoteSummary,
	query: string,
	all?: string,
): boolean {
	const q = query.trim().toLocaleLowerCase();
	return (
		!q ||
		summary.title.toLocaleLowerCase().includes(q) ||
		(all ?? summary.text.toLocaleLowerCase()).includes(q)
	);
}

/** The words of a long note, as search wants them. */
export interface LongNote {
	updatedAt: number;
	words: string;
}

/** The notes whose words in the list stop before their end, and are not
 * in `known` as they are now. Never a locked one. */
export const unreadLongNotes = (
	list: readonly NoteSummary[],
	known: ReadonlyMap<string, LongNote>,
) =>
	list.filter(
		(row) =>
			!row.locked &&
			row.text.length >= SEARCH_LENGTH &&
			known.get(row.id)?.updatedAt !== row.updatedAt,
	);

/** Read those notes, one at a time, for a search under way: once each,
 * not at every key. `found` is told of each as it comes in. */
export async function readLongNotes(
	rows: readonly NoteSummary[],
	found: (id: string, note: LongNote) => void,
	active: () => boolean,
): Promise<void> {
	for (const row of rows) {
		if (!active()) return;
		const raw = await backend.storeGet(noteKey(row.id)).catch(() => null);
		if (!active()) return;
		const body = parseBody(raw);
		// Locked or changed since the list was read: the list comes again.
		if (!body || "iv" in body || body.updatedAt !== row.updatedAt) continue;
		found(row.id, {
			updatedAt: row.updatedAt,
			words: wordsOf(body).toLocaleLowerCase(),
		});
	}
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
	const block = raw as Partial<NoteBlock> | null;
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
		const note = parseBody(await unseal(key, sealed, sealed.id));
		if (!note || "iv" in note || note.id !== sealed.id) return null;
		return { ...note, locked: true };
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

type Body = (Note | SealedNote) & { revision?: string };

export interface NoteVersion {
	locked: boolean;
	updatedAt: number;
	revision?: string;
}

/** The version belongs to the body opened in this editor. It must never
 * advance just because a list notification arrived from another window.
 * Old bodies have a time and lock mode but no revision until first save. */
const versions = new WeakMap<Note, NoteVersion>();
export const noteVersion = (note: Note) => versions.get(note) ?? null;

function versionOf(body: Body): NoteVersion {
	return {
		locked: !!body.locked,
		updatedAt: body.updatedAt,
		revision: body.revision,
	};
}

export class NoteConflict extends Error {
	constructor(readonly locked: boolean) {
		super("Note changed elsewhere");
	}
}

function checkVersion(body: Body | null, expected: NoteVersion | null) {
	if (!body && !expected) return;
	if (
		!body ||
		!expected ||
		!!body.locked !== expected.locked ||
		body.updatedAt !== expected.updatedAt ||
		body.revision !== expected.revision
	)
		throw new NoteConflict(!!body?.locked);
}

function readIndex() {
	return readStoredRecord(NOTES_KEY, (raw) => {
		if (raw === null) return [];
		const list = validSummaries(raw);
		if (
			!Array.isArray(raw) ||
			list.length !== raw.length ||
			list.some(
				(n) =>
					!ID.test(n.id) ||
					typeof n.drawn !== "boolean" ||
					(n.locked && (!!n.title || !!n.text || n.drawn)) ||
					(n.locked !== undefined && typeof n.locked !== "boolean"),
			) ||
			new Set(list.map((n) => n.id)).size !== list.length
		)
			throw new Error("Unreadable Notes list");
		return list;
	});
}

/** Never let a failed or malformed read stand for a missing body when
 * deciding what to write. The tolerant parser is for display only. */
function parseBody(raw: unknown): Body | null {
	if (!raw || typeof raw !== "object") return null;
	const data = raw as Partial<Note>;
	if (!Number.isFinite(data.updatedAt)) return null;
	if (data.locked === true) return validSealedNote(raw);
	if (data.locked !== undefined && data.locked !== false) return null;
	const note = validNote(raw);
	if (
		!note ||
		typeof data.title !== "string" ||
		!Number.isFinite(data.createdAt) ||
		!Array.isArray(data.blocks) ||
		!data.blocks.length ||
		data.blocks.length !== note.blocks.length ||
		new Set(note.blocks.map((block) => block.id)).size !== note.blocks.length ||
		note.blocks.some((block, i) => {
			const source = data.blocks?.[i];
			if (!source || source.kind !== block.kind || source.id !== block.id)
				return true;
			return (
				block.kind === "sketch" &&
				source.kind === "sketch" &&
				block.strokes.length !== source.strokes.length
			);
		})
	)
		return null;
	return note;
}

function readBody(id: string) {
	if (!ID.test(id)) throw new Error("Invalid note id");
	return readStoredRecord<Body | null>(noteKey(id), (raw) => {
		if (raw === null) return null;
		const body = parseBody(raw);
		const revision = (raw as { revision?: unknown }).revision;
		if (
			!body ||
			body.id !== id ||
			(revision !== undefined && typeof revision !== "string")
		)
			throw new Error("Unreadable note");
		if (revision !== undefined) body.revision = revision;
		return body;
	});
}

async function checkBodyChange(id: string, operation: () => Promise<void>) {
	try {
		await operation();
	} catch (error) {
		if (!(error instanceof StoreChanged)) throw error;
		const current = await readBody(id);
		throw new NoteConflict(!!current.value?.locked);
	}
}

function summaryOf(body: Body): NoteSummary {
	return "iv" in body
		? lockedSummary(body.id, body.updatedAt)
		: summarize(body);
}

function matchesBody(row: NoteSummary, body: Body) {
	const summary = summaryOf(body);
	return (
		row.updatedAt === summary.updatedAt &&
		!!row.locked === !!summary.locked &&
		row.title === summary.title &&
		row.text === summary.text &&
		row.drawn === summary.drawn
	);
}

export async function loadNotes(): Promise<NoteSummary[]> {
	return (await readIndex()).value;
}

/** A locked note is opened with the session key. Keep the exact version
 * of its stored envelope even when the editor displays only its text. */
export async function loadNote(
	id: string,
	key: CryptoKey | null = sessionKey(),
): Promise<Note | null> {
	const record = await readBody(id);
	const body = record.value;
	if (!body) return null;
	let note: Note | null;
	if ("iv" in body) {
		if (!key) throw new Error(LOCKED);
		note = await openSealedNote(body, key);
	} else {
		const { revision: _revision, ...plain } = body;
		note = plain;
	}
	// A plain note may have been locked while its read was in flight.
	await record.assertCurrent();
	if (note) versions.set(note, versionOf(body));
	return note;
}

async function putNote(
	note: Note,
	locked: boolean,
	key: CryptoKey | null,
	expected: NoteVersion | null,
	changing: boolean,
	copyOf?: string,
): Promise<NoteSummary[]> {
	if (locked && !key) throw new Error(LOCKED);
	const body: Body = {
		...(locked && key ? await sealNote(note, key) : plainOf(note)),
		revision: fresh(),
	};
	return withDocumentWrites(async () => {
		if (locked || changing) await settleRelock();
		if (locked && key) {
			// A closing editor may retain a key for its final write. Never
			// seal work under a credential no longer kept on this device.
			const lock = await notesLock();
			if (!lock || !(await keyOpensLock(key, lock))) throw new Error(LOCKED);
		}
		const index = await readIndex();
		// A second window can lock the original while the conflict
		// dialog is open. Ask for a locked copy before saving any words.
		const original = copyOf && !locked ? await readBody(copyOf) : null;
		if (original) {
			const row = index.value.find((n) => n.id === copyOf);
			if (original.value?.locked || row?.locked) throw new NoteConflict(true);
			if (row && !original.value) throw new Error("Missing note");
		}
		const record = await readBody(note.id);
		const before = record.value;
		checkVersion(before, expected);
		const row = index.value.find((n) => n.id === note.id);
		if (
			(!before && row) ||
			(before && row && !!before.locked !== !!row.locked) ||
			(before && !changing && !!before.locked !== locked)
		)
			throw new NoteConflict(!!row?.locked || !!before?.locked);
		if (changing) await markChanging(note.id, true);
		// Keep one id for the editing session to avoid another fsync on
		// every autosave. Reopening the list checks these bodies and
		// retires the marker, including after an interrupted index write.
		if (!changing && before && row && !matchesBody(row, body)) {
			const editing = await pendingNotes("edit");
			if (!editing.value?.includes(note.id))
				await editing.replace([...(editing.value ?? []), note.id]);
		}
		// Until the list knows a new id, a crash could hide its file from
		// every subsequent backup. Lock changes have their own marker.
		const pending = !before && !changing ? await pendingRestore() : null;
		const previous = pending?.value ?? null;
		if (pending) await pending.replace([...(previous ?? []), note.id]);
		try {
			if (original && copyOf)
				await checkBodyChange(copyOf, original.assertCurrent);
			await checkBodyChange(note.id, () => record.replace(body));
		} catch (error) {
			if (pending) await pending.replace(previous).catch(() => {});
			throw error;
		}
		const next = [
			summaryOf(body),
			...index.value.filter((n) => n.id !== note.id),
		];
		try {
			await index.replace(next);
		} catch (error) {
			// A lock change has a durable recovery marker. For a normal edit
			// restore the old body only while this is still our write.
			if (changing) throw new NoteConflict(locked || !!before?.locked);
			await record.replace(before);
			if (pending) await pending.replace(previous).catch(() => {});
			throw error;
		}
		versions.set(note, versionOf(body));
		if (pending) await pending.replace(previous).catch(() => {});
		if (changing) await markChanging(note.id, false).catch(() => {});
		return next;
	});
}

export function saveNote(
	note: Note,
	key: CryptoKey | null = sessionKey(),
	expected: NoteVersion | null = noteVersion(note),
): Promise<NoteSummary[]> {
	return putNote(note, !!note.locked, key, expected, false);
}

export function saveConflictCopy(
	draft: Note,
	protectedDraft: boolean,
	key: CryptoKey | null,
): Promise<NoteSummary[]> {
	const locked = protectedDraft || !!draft.locked;
	const copy = { ...newNote(), title: draft.title, blocks: draft.blocks };
	return putNote(copy, locked, key, null, false, draft.id);
}

/** Only this explicit action may change the protection of an existing note. */
export function changeNoteLock(
	note: Note,
	locked: boolean,
	key: CryptoKey | null = sessionKey(),
	expected: NoteVersion | null = noteVersion(note),
): Promise<NoteSummary[]> {
	return putNote(note, locked, key, expected, true);
}

/** Only ids go in the recovery records. A missing body may remove its
 * row only when the reader explicitly requested a deletion. */
function pendingNotes(operation: "restore" | "remove" | "edit") {
	return readStoredRecord(`notes_${operation}_v1`, (raw): string[] | null => {
		if (raw === null) return null;
		if (
			!Array.isArray(raw) ||
			raw.some((id) => typeof id !== "string" || !ID.test(id))
		)
			throw new Error("Invalid pending notes");
		return raw;
	});
}

const pendingRestore = () => pendingNotes("restore");

const newestFirst = (rows: Map<string, NoteSummary>) =>
	[...rows.values()].sort((a, b) => b.updatedAt - a.updatedAt);

/** Repair interrupted writes from the bodies that made it to disk. */
export function recoverLocks(): Promise<void> {
	return withDocumentWrites(async () => {
		await settleRelock();
		const changing = await changingNotes();
		const pending = await pendingRestore();
		const removing = await pendingNotes("remove");
		const editing = await pendingNotes("edit");
		const deleted = new Set(removing.value);
		const ids = new Set([...changing, ...(pending.value ?? []), ...deleted]);
		const files = (await backend.documentKeys?.("note_")) ?? [];
		if (!ids.size && !files.length && !editing.value?.length) return;
		const index = await readIndex();
		const rows = new Map(index.value.map((row) => [row.id, row]));
		for (const id of files) if (!rows.has(id)) ids.add(id);
		let changed = false;
		for (const id of new Set([...ids, ...(editing.value ?? [])])) {
			const row = rows.get(id);
			const { value: body } = await readBody(id);
			if (!body) {
				if (!row) continue;
				if (!deleted.has(id)) throw new Error("Missing note");
				rows.delete(id);
			} else {
				if (row && matchesBody(row, body)) continue;
				if (row?.locked && !body.locked && !changing.includes(id))
					throw new Error("Incomplete lock change");
				// An ordinary edit cannot authorize a change of protection
				// or replace a newer summary with an older body.
				if (
					!ids.has(id) &&
					row &&
					(!body.revision ||
						!!row.locked !== !!body.locked ||
						row.updatedAt > body.updatedAt)
				)
					throw new Error("Incomplete note");
				rows.set(id, summaryOf(body));
			}
			changed = true;
		}
		if (changed) await index.replace(newestFirst(rows));
		if (pending.value) await pending.replace(null);
		if (removing.value) await removing.replace(null);
		if (editing.value) await editing.replace(null);
		for (const id of changing) await markChanging(id, false);
	});
}

/** What search needs of each locked note, opened with `key`: kept only
 * in memory, by the screen, while Notes is unlocked. */
export async function openSummaries(
	list: NoteSummary[],
	key: CryptoKey,
	active: () => boolean = () => true,
): Promise<Map<string, NoteSummary>> {
	const opened = new Map<string, NoteSummary>();
	for (const row of list) {
		if (!row.locked) continue;
		if (!active()) break;
		const sealed = validSealedNote(
			await backend.storeGet(noteKey(row.id)).catch(() => null),
		);
		if (!active()) break;
		if (sealed?.id !== row.id || sealed.updatedAt !== row.updatedAt) continue;
		const note = await openSealedNote(sealed, key);
		if (!active()) break;
		if (note)
			opened.set(row.id, {
				...summarize(note),
				// Kept in memory only, so there is no need to cut it.
				text: wordsOf(note),
				updatedAt: row.updatedAt,
				locked: true,
			});
	}
	return opened;
}

export function deleteNote(
	id: string,
	expected: NoteVersion | null,
): Promise<NoteSummary[]> {
	return withDocumentWrites(async () => {
		if (expected?.locked) await settleRelock();
		const index = await readIndex();
		const record = await readBody(id);
		const before = record.value;
		checkVersion(before, expected);
		if (!before) return index.value;
		const removing = await pendingNotes("remove");
		const previous = removing.value;
		await removing.replace([...(previous ?? []), id]);
		const next = index.value.filter((n) => n.id !== id);
		let removed = false;
		try {
			await checkBodyChange(id, () => record.replace(null));
			removed = true;
			await index.replace(next);
		} catch (error) {
			// Leave the marker if even the conditional rollback fails.
			if (removed) await record.replace(before);
			await removing.replace(previous).catch(() => {});
			throw error;
		}
		await removing.replace(previous).catch(() => {});
		return next;
	});
}

/** Delete a locked note from the list, without its password. `row` is
 * the one the reader was asked about: a note changed or unlocked since
 * stays. */
export async function deleteLockedNote(
	row: NoteSummary,
): Promise<NoteSummary[]> {
	const { value: body } = await readBody(row.id);
	if (!body?.locked || body.updatedAt !== row.updatedAt)
		throw new NoteConflict(!!body?.locked);
	return deleteNote(row.id, versionOf(body));
}

/** Seal every locked note again under `next` (see noteLock): false when
 * `current` is not the password. Rejects with the old password still the
 * one that counts, and every note as it was. */
export async function changeNotesPassword(
	current: string,
	next: string,
): Promise<boolean> {
	if (next.length < MIN_PASSWORD) throw new Error("too short");
	// Whatever was cut short is finished first, under the old password.
	await recoverLocks();
	const before = await notesLock();
	if (!before) throw new Error(LOCKED);
	const oldKey = await openLock(before, current);
	if (!oldKey) return false;
	const made = await newLock(next);
	await withDocumentWrites(async () => {
		const locks = await readLockRecord();
		if (
			!locks.value.lock ||
			!sameLock(locks.value.lock, before) ||
			locks.value.changing.length ||
			locks.value.relock
		)
			throw new Error("Notes lock changed");
		const index = await readIndex();
		const ids = index.value.flatMap((row) => (row.locked ? [row.id] : []));
		try {
			await locks.replace({
				...locks.value,
				relock: { ids, switched: false },
			});
			const bodies: StoredRecord<Body | null>[] = [];
			for (const id of ids) {
				const record = await readBody(id);
				const body = record.value;
				const note =
					body && "iv" in body && (await openSealedNote(body, oldKey));
				if (!body || !note) throw new Error("Unreadable locked note");
				const copy = await readStoredRecord(relockKey(id), (raw) => raw);
				await copy.replace({
					...(await sealNote({ ...note, updatedAt: body.updatedAt }, made.key)),
					revision: fresh(),
				});
				// Nothing takes the place of a note that was not read back.
				const kept = validSealedNote(await backend.storeGet(relockKey(id)));
				if (!kept || !(await openSealedNote(kept, made.key)))
					throw new Error("Unreadable copy");
				bodies.push(record);
			}
			for (const body of bodies) await body.assertCurrent();
			// From this one write on, the new password is the one.
			await locks.replace({
				...locks.value,
				lock: made.lock,
				relock: { ids, switched: true },
			});
		} catch (error) {
			const now = await notesLock().catch(() => null);
			if (!now || !sameLock(now, made.lock)) {
				await settleRelock().catch(() => {});
				throw error;
			}
		}
		// Cut short here, the next visit goes on with it.
		await settleRelock().catch(() => {});
	});
	await openSession(made.lock, made.key);
	return true;
}

/** Nobody can read the locked notes any more: delete them, and the
 * password with them. `asked` are the ones the reader was told about;
 * with any other locked since, nothing is deleted. */
export async function forgetNotesPassword(
	asked: readonly NoteSummary[],
): Promise<void> {
	lockNotes();
	await recoverLocks();
	await withDocumentWrites(async () => {
		const locks = await readLockRecord();
		const index = await readIndex();
		const gone = index.value.filter((row) => row.locked);
		const told = new Set(asked.map((row) => row.id));
		if (
			locks.value.changing.length ||
			locks.value.relock ||
			gone.some((row) => !told.has(row.id))
		)
			throw new NoteConflict(true);
		if (gone.length) {
			// The marker lets the next visit take the rest of them off the
			// list, if this one is cut short.
			const removing = await pendingNotes("remove");
			await removing.replace([
				...(removing.value ?? []),
				...gone.map((row) => row.id),
			]);
			for (const { id } of gone) {
				const record = await readBody(id);
				if (record.value && !record.value.locked) throw new NoteConflict(false);
				await record.replace(null);
			}
			await index.replace(index.value.filter((row) => !row.locked));
			await removing.replace(null);
		}
		await locks.replace({ lock: null, changing: [] });
	});
}

/** What else a backup may hold, beside notes and marks. Who keeps each
 * of them writes it, and checks it again on the way back. */
export interface BackupExtras {
	bookmarks?: unknown;
	signatures?: unknown;
	stamps?: unknown;
}

/** Without extras it stays what version 3 was, so an older Paperwren can
 * still bring it back. One with them it refuses, rather than drop them
 * without a word. */
function encodeBackup(
	notes: Array<Note | SealedNote>,
	lock: LockInfo | null,
	marks: DocMarks[],
	extras: BackupExtras = {},
): Uint8Array {
	return new TextEncoder().encode(
		JSON.stringify({
			kind: BACKUP_KIND,
			version: Object.keys(extras).length ? BACKUP_VERSION : 3,
			notes,
			...(lock ? { lock } : {}),
			marks,
			...extras,
		}),
	);
}

export interface NotesBackup {
	/** The file, with whatever else is to go in it. */
	encode(extras?: BackupExtras): Uint8Array;
	notes: number;
	documents: number;
}

/** Prepare the exact file whose counts the reader sees. Flush before
 * acquiring the lock. On WebViews without shared locks, check every
 * record again after the last read to catch overlapping writes. */
export async function prepareNotesBackup(
	listed: readonly NoteSummary[] = [],
): Promise<NotesBackup> {
	if (!(await flushMarksForBackup())) throw new Error("Unsaved PDF marks");
	return withDocumentWrites(async () => {
		await settleRelock();
		const pending = await pendingRestore();
		if (pending.value?.length) throw new Error("Incomplete restore");
		const removing = await pendingNotes("remove");
		if (removing.value?.length) throw new Error("Incomplete deletion");
		const locks = await readLockRecord();
		if (locks.value.changing.length) throw new Error("Incomplete lock change");
		const index = await readIndex();
		// A missing list can look like a marks-only profile. Don't silently
		// omit a note the reader could see when they requested the backup.
		const ids = new Set(index.value.map((row) => row.id));
		const files = (await backend.documentKeys?.("note_")) ?? [];
		if (files.some((id) => !ids.has(id))) throw new Error("Unlisted note");
		if (listed.some((row) => !ids.has(row.id)))
			throw new Error("Notes list changed");
		const records: StoredRecord<Body | null>[] = [];
		const notes: Array<Note | SealedNote> = [];
		for (const row of index.value) {
			const record = await readBody(row.id);
			records.push(record);
			if (!record.value) throw new Error("Missing note");
			if (!matchesBody(row, record.value)) throw new Error("Incomplete note");
			const { revision: _revision, ...body } = record.value;
			notes.push(body);
		}
		const locked = notes.some((note) => note.locked);
		const lock = locked ? locks.value.lock : null;
		if (locked && !lock) throw new Error("Missing Notes lock");
		const marks = await readMarksSnapshot();
		for (const record of records) await record.assertCurrent();
		await marks.verify();
		await locks.assertCurrent();
		await pending.assertCurrent();
		await removing.assertCurrent();
		await index.assertCurrent();
		return {
			encode: (extras) => encodeBackup(notes, lock, marks.docs, extras),
			notes: notes.length,
			documents: marks.docs.length,
		};
	});
}

export async function backupNotes(): Promise<Uint8Array> {
	return (await prepareNotesBackup()).encode();
}

/** Before handing a plain PDF to the picker, check for a lock added
 * while the editor was idle or while pages were being rendered. */
export async function checkPlainExport(id: string) {
	const record = await readBody(id);
	if (record.value?.locked) throw new NoteConflict(true);
	await checkBodyChange(id, record.assertCurrent);
}

/** Save one failed edit outside the app store. A new id lets this file
 * restore beside the original. Never export an older plain editor after
 * another window has locked its note. */
export function backupDraft(
	draft: Note,
	expected: NoteVersion | null,
	key: CryptoKey | null = sessionKey(),
): Promise<Uint8Array> {
	return withDocumentWrites(async () => {
		const original = await readBody(draft.id);
		checkVersion(original.value, expected);
		const copy = { ...newNote(), title: draft.title, blocks: draft.blocks };
		if (draft.locked || expected?.locked) {
			const locks = await readLockRecord();
			const { lock } = locks.value;
			if (!key || !lock || !(await keyOpensLock(key, lock)))
				throw new Error(LOCKED);
			const sealed = await sealNote(copy, key);
			await locks.assertCurrent();
			await checkBodyChange(draft.id, original.assertCurrent);
			return encodeBackup([sealed], lock, []);
		}
		await checkBodyChange(draft.id, original.assertCurrent);
		return encodeBackup([copy], null, []);
	});
}

/** Held only in memory if a locked editor has to disappear before its
 * changes can be saved. No key, plaintext or undo history survives. */
export interface PausedDraft {
	body: SealedNote;
	version: NoteVersion | null;
	conflict: boolean;
}

export async function pauseDraft(
	draft: Note,
	version: NoteVersion | null,
	conflict: boolean,
	key: CryptoKey,
): Promise<PausedDraft> {
	return { body: await sealNote(draft, key), version, conflict };
}

export async function resumeDraft(
	paused: PausedDraft,
	key: CryptoKey,
): Promise<Note> {
	const note = await openSealedNote(paused.body, key);
	if (!note) throw new Error(LOCKED);
	if (paused.version) versions.set(note, paused.version);
	return note;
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
	/** PDFs whose marks were brought back, when any. */
	documents?: number;
	/** Locked notes of the backup left out: no password for them. */
	left: number;
	/** What else the file holds, as it is there: not checked here. */
	extras?: BackupExtras;
}

/** Whether a backup was made by a newer Paperwren than this one. */
export function isNewerBackup(bytes: ArrayBuffer): boolean {
	try {
		const data = JSON.parse(new TextDecoder().decode(bytes));
		return data?.kind === BACKUP_KIND && data.version > BACKUP_VERSION;
	} catch {
		return false;
	}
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

/** Ask before taking the write lock. A device with no lock adopts the
 * backup's only after the local records have been checked. */
async function sealedForHere(
	incoming: SealedNote[],
	theirs: LockInfo,
	mine: LockInfo | null,
	ask: AskPassword | undefined,
): Promise<SealedNote[]> {
	if (!mine || sameLock(mine, theirs)) return incoming;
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
		if (!note) throw new Error("Unreadable locked note");
		out.push(await sealNote({ ...note, updatedAt: sealed.updatedAt }, myKey));
	}
	return out;
}

/** Preflight the affected documents, including unlisted bodies. No
 * password adoption, index or document writes until every read succeeds.
 * Versions 1 and 2 predate locks. Version 1 also predates marks. What
 * version 4 added is handed back for its keepers to bring back. */
export async function restoreNotes(
	bytes: ArrayBuffer,
	ask?: AskPassword,
): Promise<Restored | null> {
	let data: {
		kind?: unknown;
		version?: unknown;
		notes?: unknown;
		marks?: unknown;
		lock?: unknown;
	} & BackupExtras;
	try {
		data = JSON.parse(new TextDecoder().decode(bytes));
	} catch {
		return null;
	}
	if (
		data?.kind !== BACKUP_KIND ||
		!Number.isInteger(data.version) ||
		Number(data.version) < 1 ||
		Number(data.version) > BACKUP_VERSION ||
		!Array.isArray(data.notes) ||
		(data.marks !== undefined && !Array.isArray(data.marks))
	)
		return null;

	const unique = new Map<string, Body>();
	for (const raw of data.notes) {
		const body = parseBody(raw);
		if (!body || (body.locked && Number(data.version) < 3)) return null;
		const previous = unique.get(body.id);
		if (!previous || previous.updatedAt < body.updatedAt)
			unique.set(body.id, body);
	}
	const incoming: Body[] = [];
	const sealedIn: SealedNote[] = [];
	for (const body of unique.values()) {
		if ("iv" in body) sealedIn.push(body);
		else incoming.push(body);
	}
	const theirs = validLock(data.lock);
	if (sealedIn.length && !theirs) return null;
	const mine = sealedIn.length ? await notesLock() : null;
	const sealed =
		sealedIn.length && theirs
			? await sealedForHere(sealedIn, theirs, mine, ask)
			: [];
	for (const note of sealed) incoming.push(note);
	const marks = data.marks ?? [];
	const extras: BackupExtras = {};
	if (data.version === 4)
		for (const name of ["bookmarks", "signatures", "stamps"] as const)
			if (data[name] !== undefined) extras[name] = data[name];

	return withDocumentWrites(async () => {
		await settleRelock();
		const index = await readIndex();
		const pending = await pendingRestore();
		const rows = new Map(index.value.map((row) => [row.id, row]));
		const writes: Array<{
			record: StoredRecord<Body | null>;
			next: Body;
		}> = [];
		const repairs: StoredRecord<Body | null>[] = [];
		for (const note of incoming) {
			const record = await readBody(note.id);
			const here = record.value;
			const row = rows.get(note.id);
			if (row && !here) throw new Error("Missing note");
			// Restoring a plain copy is never an instruction to unlock.
			if (
				here &&
				(here.updatedAt >= note.updatedAt ||
					(row && row.updatedAt >= note.updatedAt) ||
					((here.locked || row?.locked) && !note.locked))
			) {
				if (
					!row ||
					here.updatedAt > row.updatedAt ||
					(here.locked && !row.locked) ||
					(here.updatedAt === row.updatedAt &&
						!!here.locked === !!row.locked &&
						!matchesBody(row, here))
				) {
					rows.set(note.id, summaryOf(here));
					repairs.push(record);
				}
				continue;
			}
			writes.push({ record, next: { ...note, revision: fresh() } });
			rows.set(note.id, summaryOf(note));
		}
		const commitMarks = await prepareMarksRestore(marks);
		if (theirs && writes.some(({ next }) => next.locked)) {
			const target = mine ?? theirs;
			const current = await notesLock();
			if (!current && index.value.some((row) => row.locked))
				throw new Error("Missing Notes lock");
			const matches = current
				? sameLock(current, target)
				: !mine && (await adoptLock(target));
			if (!matches) throw new Error("Notes lock changed");
		}

		if (writes.length || repairs.length) {
			const ids = writes.map(({ next }) => next.id);
			if (ids.length)
				await pending.replace([...new Set([...(pending.value ?? []), ...ids])]);
			for (const { record, next } of writes) await record.replace(next);
			for (const record of repairs) await record.assertCurrent();
			await index.replace(newestFirst(rows));
		}
		if (pending.value) {
			const checked = new Set(incoming.map((note) => note.id));
			const remaining = pending.value.filter((id) => !checked.has(id));
			if (remaining.length !== pending.value.length)
				await pending.replace(remaining.length ? remaining : null);
		}
		const documents = await commitMarks();
		return {
			added: writes.length,
			left: sealedIn.length - sealed.length,
			...(documents ? { documents } : {}),
			...(Object.keys(extras).length ? { extras } : {}),
		};
	});
}
