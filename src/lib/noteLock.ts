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
 */

import { useSyncExternalStore } from "react";
import {
	type LockInfo,
	newLock,
	openLock,
	sameLock,
	validLock,
} from "./noteCrypto";
import { createStoredValue } from "./storedValue";

export const LOCK_KEY = "notes_lock_v1";
/** A Notes password is at least this long. */
export const MIN_PASSWORD = 6;
/** Notes locks again after this long without a touch or a key. */
export const IDLE_LOCK = 5 * 60_000;

interface LockState {
	lock: LockInfo | null;
	/** Notes whose lock is changing: body written, list row maybe not. */
	changing: string[];
}

const ID = /^[a-z0-9]{1,40}$/;

const stored = createStoredValue<LockState>({
	key: LOCK_KEY,
	initial: { lock: null, changing: [] },
	normalize: (raw) => {
		const state = raw as Partial<LockState> | null;
		return {
			lock: validLock(state?.lock),
			changing: Array.isArray(state?.changing)
				? state.changing.filter(
						(id): id is string => typeof id === "string" && ID.test(id),
					)
				: [],
		};
	},
	// A desktop's windows share one store.
	shared: true,
});

let key: CryptoKey | null = null;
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

async function state(): Promise<LockState> {
	await stored.load();
	if (!stored.ready.get()) throw new Error(`${LOCK_KEY} not read`);
	return stored.value.get();
}

/** The Notes password's lock, or null when none has been set. */
export async function notesLock(): Promise<LockInfo | null> {
	return (await state()).lock;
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
	if (password.length < MIN_PASSWORD) throw new Error("too short");
	if (await notesLock()) throw new Error("already set");
	const made = await newLock(password);
	await stored.commit((s) => (s.lock ? s : { ...s, lock: made.lock }));
	const now = stored.value.get().lock;
	if (!now || !sameLock(now, made.lock)) throw new Error("already set");
	key = made.key;
	emit();
}

/** Open locked notes; false for a wrong password or none set. */
export async function unlockNotes(password: string): Promise<boolean> {
	const lock = await notesLock();
	if (!lock) return false;
	const opened = await openLock(lock, password);
	if (!opened) return false;
	key = opened;
	emit();
	return true;
}

/** Close locked notes: the key is dropped at once. */
export function lockNotes() {
	if (!key) return;
	key = null;
	emit();
}

/** Take a backup's lock as this device's own, when none is set here.
 * True when that lock is the one kept now. */
export async function adoptLock(lock: LockInfo): Promise<boolean> {
	await stored.commit((s) => (s.lock ? s : { ...s, lock }));
	const now = stored.value.get().lock;
	return !!now && sameLock(now, lock);
}

/** Mark a note's lock as changing (before its body is written), or
 * done (after its list row is). */
export async function markChanging(id: string, on: boolean): Promise<void> {
	await stored.commit((s) => ({
		...s,
		changing: on
			? [...s.changing.filter((one) => one !== id), id]
			: s.changing.filter((one) => one !== id),
	}));
}

/** Notes whose lock change may have been cut short. */
export async function changingNotes(): Promise<string[]> {
	return (await state()).changing;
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
