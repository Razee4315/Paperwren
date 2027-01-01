/**
 * The Notes password and the session it opens.
 *
 * What is stored (`notes_lock_v1`) holds no secret: the salt, the
 * rounds and a sealed known word to check a password against, and the
 * ids of notes whose lock is being put on or taken off (so a change cut
 * short is finished on the next visit). The key itself lives only in
 * this module's memory, from the moment the password is given until
 * Notes is left, the app is put away or Notes sits idle (the screen
 * calls `lockNotes`). There is no way back from a forgotten password.
 *
 * A new password needs every locked note sealed again. Each new copy is
 * written beside its note (`relock_<id>`) while the old password still
 * counts. Then one write of this record makes the new password the one
 * that counts, and the copies take their notes' places. Cut short before
 * that write, the copies are thrown away; after it, they are moved on
 * the next visit, which needs no password.
 */

import { useSyncExternalStore } from "react";
import { backend } from "./backend";
import {
	type LockInfo,
	isSealed,
	newLock,
	openLock,
	sameLock,
	validLock,
} from "./noteCrypto";
import { onStoreChanged } from "./storeSync";
import { readStoredRecord, withDocumentWrites } from "./storedValue";

export const LOCK_KEY = "notes_lock_v1";
/** A Notes password is at least this long. */
export const MIN_PASSWORD = 6;
/** Notes locks again after this long without a touch or a key. */
export const IDLE_LOCK = 5 * 60_000;

interface LockState {
	lock: LockInfo | null;
	/** Notes whose lock is changing: body written, list row maybe not. */
	changing: string[];
	/** A new password on its way: the notes with a copy sealed under it,
	 * and whether it is already the one that counts. */
	relock?: { ids: string[]; switched: boolean };
}

const ID = /^[a-z0-9]{1,40}$/;
const isIds = (raw: unknown): raw is string[] =>
	Array.isArray(raw) &&
	raw.every((id) => typeof id === "string" && ID.test(id));

function readState(raw: unknown): LockState {
	if (raw === null) return { lock: null, changing: [] };
	const state = raw as Partial<LockState>;
	const lock = validLock(state?.lock);
	if (
		!state ||
		!isIds(state.changing) ||
		(state.lock !== null && !lock) ||
		(state.relock !== undefined &&
			(!isIds(state.relock?.ids) || typeof state.relock.switched !== "boolean"))
	)
		throw new Error("Invalid Notes lock");
	const { relock } = state;
	return { lock, changing: state.changing, ...(relock ? { relock } : {}) };
}

let key: CryptoKey | null = null;
let identity: LockInfo | null = null;
let attempt = 0;
const visible = () => typeof document === "undefined" || !document.hidden;
const listeners = new Set<() => void>();
const emit = () => {
	for (const listener of [...listeners]) listener();
};
const subscribe = (listener: () => void) => {
	listeners.add(listener);
	return () => {
		listeners.delete(listener);
	};
};

export async function readLockRecord() {
	const record = await readStoredRecord(LOCK_KEY, readState).catch((error) => {
		// A damaged credential must not leave its old session open.
		if (identity) lockNotes();
		throw error;
	});
	const current = record.value.lock;
	if (identity && (!current || !sameLock(current, identity))) lockNotes();
	return record;
}

onStoreChanged(LOCK_KEY, () => {
	if (key) void readLockRecord().catch(lockNotes);
});

async function promote(id: number, lock: LockInfo, opened: CryptoKey) {
	const current = await notesLock();
	if (id !== attempt || !visible() || !current || !sameLock(lock, current))
		return false;
	identity = current;
	key = opened;
	emit();
	return true;
}

/** A restore or an unlock must see a password set in another window,
 * even before that window's change notification arrives. */
export async function notesLock(): Promise<LockInfo | null> {
	return (await readLockRecord()).value.lock;
}

/** The key while locked notes are open; null otherwise. */
export const sessionKey = () => key;

/** Whether locked notes are open now, for a screen to follow. */
export function useNotesUnlocked(): boolean {
	return useSyncExternalStore(
		subscribe,
		() => key !== null,
		() => false,
	);
}

/** Set the first Notes password and open the session with it. Rejects
 * when one is already set (here or in another window) or it was not
 * kept. */
export async function setNotesPassword(password: string): Promise<void> {
	const id = ++attempt;
	if (password.length < MIN_PASSWORD) throw new Error("too short");
	if (await notesLock()) throw new Error("already set");
	const made = await newLock(password);
	const kept = await withDocumentWrites(() => {
		if (id !== attempt || !visible()) throw new Error("Notes closed");
		return adoptLock(made.lock, () => id === attempt && visible());
	});
	if (!kept) throw new Error("already set");
	if (!(await promote(id, made.lock, made.key)))
		throw new Error("Notes closed");
}

/** Open locked notes; false for a wrong password or none set. */
export async function unlockNotes(password: string): Promise<boolean> {
	const id = ++attempt;
	if (!visible()) return false;
	const { lock, relock } = (await readLockRecord()).value;
	// Another window's new password, cut short: its notes first.
	if (relock) await withDocumentWrites(settleRelock);
	if (!lock) return false;
	const opened = await openLock(lock, password);
	if (!opened) return false;
	return promote(id, lock, opened);
}

/** Go on with the key of a password just given for something else. */
export function openSession(lock: LockInfo, opened: CryptoKey) {
	return promote(++attempt, lock, opened);
}

/** Close locked notes: the key is dropped at once. */
export function lockNotes() {
	attempt++;
	identity = null;
	if (!key) return;
	key = null;
	emit();
}

/** Take a backup's lock as this device's own, when none is set here.
 * True when that lock is the one kept now. */
export async function adoptLock(
	lock: LockInfo,
	active: () => boolean = () => true,
): Promise<boolean> {
	const record = await readLockRecord();
	if (record.value.lock) return sameLock(record.value.lock, lock);
	// A lost credential does not make this a fresh profile. Installing a
	// different password would strand the existing sealed notes under it.
	const list = await readStoredRecord("notes_v1", (raw) => {
		if (raw === null) return [];
		if (
			!Array.isArray(raw) ||
			raw.some(
				(row) => typeof row?.id !== "string" || !ID.test(row.id) || row.locked,
			)
		)
			throw new Error("Missing Notes lock");
		return raw;
	});
	if (record.value.changing.length) throw new Error("Missing Notes lock");
	const listed = new Set(list.value.map((row) => row.id));
	for (const id of (await backend.documentKeys?.("note_")) ?? []) {
		if (listed.has(id)) continue;
		if (!ID.test(id)) throw new Error("Invalid note id");
		await readStoredRecord(`note_${id}`, (raw) => {
			const note = raw as { id?: unknown; locked?: unknown } | null;
			if (!note || note.id !== id || note.locked)
				throw new Error("Missing Notes lock");
			return note;
		});
	}
	await list.assertCurrent();
	if (!active()) throw new Error("Notes closed");
	await record.replace({ ...record.value, lock });
	const now = await notesLock();
	return !!now && sameLock(now, lock);
}

/** Where a note's copy under a new password waits. */
export const relockKey = (id: string) => `relock_${id}`;

/** Finish a change of password that was cut short, or take back one that
 * never came to count. The caller holds the write lock. */
export async function settleRelock(): Promise<void> {
	const record = await readLockRecord();
	const { relock, ...settled } = record.value;
	if (!relock) return;
	for (const id of relock.ids) {
		const copy = await readStoredRecord(relockKey(id), (raw) => raw);
		// Already in its place, or never written.
		if (copy.value === null) continue;
		if (relock.switched) {
			if (!isSealed(copy.value)) throw new Error("Unreadable note");
			const note = await readStoredRecord(`note_${id}`, (raw) => raw);
			await note.replace(copy.value);
		}
		await copy.replace(null);
	}
	await record.replace(settled);
}

/** Mark a note's lock as changing (before its body is written), or
 * done (after its list row is). */
export async function markChanging(id: string, on: boolean): Promise<void> {
	const record = await readLockRecord();
	const s = record.value;
	await record.replace({
		...s,
		changing: on
			? [...s.changing.filter((one) => one !== id), id]
			: s.changing.filter((one) => one !== id),
	});
}

/** Notes whose lock change may have been cut short. */
export async function changingNotes(): Promise<string[]> {
	return (await readLockRecord()).value.changing;
}

let secureHolds = 0;
/** Keep the screen out of screenshots and the recent-apps picture
 * (Android's FLAG_SECURE) until the returned release is called. Other
 * platforms have no such switch here. */
export function holdSecureScreen(): () => void {
	if (secureHolds++ === 0)
		window.__paperwrenAndroidExtras?.secureScreen?.(true);
	let released = false;
	return () => {
		if (released) return;
		released = true;
		if (--secureHolds === 0)
			window.__paperwrenAndroidExtras?.secureScreen?.(false);
	};
}
