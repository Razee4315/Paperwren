/**
 * The cipher behind locked notes, and nothing else: no store, no state.
 *
 * One Notes password gives one key: PBKDF2 (SHA-256) over the password
 * and a random 16-byte salt, to an AES-GCM key of 256 bits that cannot
 * be exported. Each sealed value has its own random 12-byte IV, and its
 * note's id as additional data, so a sealed body cannot be moved under
 * another note's name. A sealed known word (the verifier) tells a right
 * password from a wrong one before any note is touched.
 */

/** PBKDF2 rounds for a new password. A low-end phone may take about a
 * second for them; that is still to be measured on a device. */
export const ITERATIONS = 310_000;
/** Rounds a stored or restored lock may ask for: fewer is too weak to
 * have been made here, more would hang the app on a crafted backup. */
const MIN_ITERATIONS = 100_000;
const MAX_ITERATIONS = 5_000_000;
const VERIFIER = "paperwren-notes-lock-1";
const VERIFIER_DATA = "verifier";

/** A sealed value: base64 IV and base64 ciphertext with its tag. */
export interface Sealed {
	iv: string;
	data: string;
}

/** What a Notes password is checked against. It holds no secret. */
export interface LockInfo {
	salt: string;
	iterations: number;
	verifier: Sealed;
}

const subtle = () => globalThis.crypto.subtle;

function toBase64(bytes: Uint8Array): string {
	let text = "";
	for (let i = 0; i < bytes.length; i += 0x8000)
		text += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
	return btoa(text);
}

function fromBase64(text: string): Uint8Array<ArrayBuffer> {
	const raw = atob(text);
	const bytes = new Uint8Array(raw.length);
	for (let i = 0; i < raw.length; i++) bytes[i] = raw.charCodeAt(i);
	return bytes;
}

const utf8 = (text: string) => new TextEncoder().encode(text);

export async function deriveKey(
	password: string,
	salt: Uint8Array<ArrayBuffer>,
	iterations: number,
): Promise<CryptoKey> {
	const base = await subtle().importKey(
		"raw",
		utf8(password),
		"PBKDF2",
		false,
		["deriveKey"],
	);
	return subtle().deriveKey(
		{ name: "PBKDF2", salt, iterations, hash: "SHA-256" },
		base,
		{ name: "AES-GCM", length: 256 },
		false,
		["encrypt", "decrypt"],
	);
}

/** Seal `value` (as JSON) under `key`, bound to `context`. */
export async function seal(
	key: CryptoKey,
	value: unknown,
	context: string,
): Promise<Sealed> {
	const iv = globalThis.crypto.getRandomValues(new Uint8Array(12));
	const data = await subtle().encrypt(
		{ name: "AES-GCM", iv, additionalData: utf8(context) },
		key,
		utf8(JSON.stringify(value)),
	);
	return { iv: toBase64(iv), data: toBase64(new Uint8Array(data)) };
}

/** The value sealed under `key` and `context`; rejects for another key,
 * another context or changed bytes. */
export async function unseal(
	key: CryptoKey,
	sealed: Sealed,
	context: string,
): Promise<unknown> {
	const plain = await subtle().decrypt(
		{
			name: "AES-GCM",
			iv: fromBase64(sealed.iv),
			additionalData: utf8(context),
		},
		key,
		fromBase64(sealed.data),
	);
	return JSON.parse(new TextDecoder().decode(plain));
}

export function isSealed(raw: unknown): raw is Sealed {
	const box = raw as Partial<Sealed> | null;
	// Check the envelope before an unopened backup can replace a local
	// record. Only opening it with the password can verify its contents.
	return (
		!!box &&
		typeof box.iv === "string" &&
		typeof box.data === "string" &&
		/^[A-Za-z0-9+/]{16}$/.test(box.iv) &&
		box.data.length >= 24 &&
		box.data.length % 4 === 0 &&
		/^[A-Za-z0-9+/]+={0,2}$/.test(box.data)
	);
}

/** A lock read from the store or a backup; null if it is not one. */
export function validLock(raw: unknown): LockInfo | null {
	const lock = raw as Partial<LockInfo> | null;
	if (
		!lock ||
		typeof lock.salt !== "string" ||
		!Number.isInteger(lock.iterations) ||
		Number(lock.iterations) < MIN_ITERATIONS ||
		Number(lock.iterations) > MAX_ITERATIONS ||
		!isSealed(lock.verifier)
	)
		return null;
	try {
		if (fromBase64(lock.salt).length !== 16) return null;
	} catch {
		return null;
	}
	return {
		salt: lock.salt,
		iterations: Number(lock.iterations),
		verifier: { iv: lock.verifier.iv, data: lock.verifier.data },
	};
}

export const sameLock = (a: LockInfo, b: LockInfo) =>
	a.salt === b.salt &&
	a.iterations === b.iterations &&
	a.verifier.iv === b.verifier.iv &&
	a.verifier.data === b.verifier.data;

/** A new lock for `password`, and its key. */
export async function newLock(
	password: string,
	iterations = ITERATIONS,
): Promise<{ lock: LockInfo; key: CryptoKey }> {
	const salt = globalThis.crypto.getRandomValues(new Uint8Array(16));
	const key = await deriveKey(password, salt, iterations);
	const verifier = await seal(key, VERIFIER, VERIFIER_DATA);
	return { lock: { salt: toBase64(salt), iterations, verifier }, key };
}

/** The key of `lock` if `password` is its password; null if not. */
export async function openLock(
	lock: LockInfo,
	password: string,
): Promise<CryptoKey | null> {
	const key = await deriveKey(password, fromBase64(lock.salt), lock.iterations);
	return (await keyOpensLock(key, lock)) ? key : null;
}

/** A recovery copy must carry the lock for the key sealing it. */
export async function keyOpensLock(key: CryptoKey, lock: LockInfo) {
	try {
		return (await unseal(key, lock.verifier, VERIFIER_DATA)) === VERIFIER;
	} catch {
		return false;
	}
}
