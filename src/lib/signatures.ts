/**
 * Signatures the reader made, kept on this device so the next form is
 * signed in a tap. Each is a PNG with a clear background, as a data
 * URL, with its size. Nothing leaves the device.
 *
 * A list is a small index (`signatures_v2`, `stamps_v2`) of what is
 * kept, and each picture has a key of its own (`sig_<id>`,
 * `stamp_<id>`), as Home keeps its thumbnails. So the list reads fast,
 * a chooser loads only the pictures it shows, and no single value grows
 * past what the store takes (16 MiB a key in the app; a browser's
 * localStorage is about 5 MB in all).
 */

import { backend } from "./backend";
import {
	type InkOptions,
	type PixelImage,
	type ReadPhoto,
	inkFromPhoto,
	oneInk,
	readPhoto,
} from "./inkFromPhoto";
import { createStoredValue } from "./storedValue";

/** A picture ready to place. */
export interface Signature {
	id: string;
	/** "image/png" data URL. */
	src: string;
	/** Its size in pixels, for its shape. */
	w: number;
	h: number;
	/** Initials rather than a whole signature. */
	initials?: boolean;
	/** What the reader called it, if anything: its label and alt text. */
	name?: string;
}

/** One kept picture as the list holds it: its picture is read apart. */
export interface KeptEntry {
	id: string;
	w: number;
	h: number;
	initials?: boolean;
	name?: string;
	/** When it was kept (ms since 1970). */
	created: number;
}

export type KeptKind = "signature" | "initials" | "stamp";

export const SIGNATURES_KEY = "signatures_v2";
/** Stamps are kept the same way, apart from signatures. */
export const STAMPS_KEY = "stamps_v2";
/** Where 1.11 and earlier kept the whole pictures in one value. */
export const OLD_SIGNATURES_KEY = "signatures_v1";
export const OLD_STAMPS_KEY = "stamps_v1";
/** How many of each kind are kept: signatures, initials and stamps
 * each have their own. A new one past this is refused, never one
 * dropped to make room. */
export const MAX_KEPT = 50;
/** Larger ones are not kept (a photo that was never trimmed). */
export const MAX_SRC = 400_000;
/** A name longer than this is cut. */
export const MAX_NAME = 60;

/** Kept with 1.11 and earlier: whole pictures in one list. */
export function normalizeSignatures(raw: unknown): Signature[] {
	if (!Array.isArray(raw)) return [];
	return raw
		.filter(
			(s): s is Signature =>
				!!s &&
				typeof s.id === "string" &&
				typeof s.src === "string" &&
				validPicture(s.src) &&
				Number.isFinite(s.w) &&
				Number.isFinite(s.h) &&
				s.w > 0 &&
				s.h > 0,
		)
		.map((s) => ({ ...s, initials: s.initials === true || undefined }));
}

const validPicture = (src: unknown): src is string =>
	typeof src === "string" &&
	src.startsWith("data:image/png;base64,") &&
	src.length <= MAX_SRC;

/** An id that makes a store key (letters, digits, - and _). */
const validId = (id: unknown): id is string =>
	typeof id === "string" && /^[A-Za-z0-9_-]{1,40}$/.test(id);

const cleanName = (name: unknown): string | undefined => {
	if (typeof name !== "string") return undefined;
	const clean = name.replace(/\s+/g, " ").trim().slice(0, MAX_NAME);
	return clean || undefined;
};

export function normalizeIndex(raw: unknown): KeptEntry[] {
	if (!Array.isArray(raw)) return [];
	const seen = new Set<string>();
	const out: KeptEntry[] = [];
	for (const s of raw) {
		if (
			!s ||
			!validId(s.id) ||
			seen.has(s.id) ||
			!Number.isFinite(s.w) ||
			!Number.isFinite(s.h) ||
			s.w <= 0 ||
			s.h <= 0
		)
			continue;
		seen.add(s.id);
		out.push({
			id: s.id,
			w: s.w,
			h: s.h,
			initials: s.initials === true || undefined,
			name: cleanName(s.name),
			created: Number.isFinite(s.created) ? s.created : 0,
		});
	}
	return out;
}

/** The kind a kept entry counts towards. */
export const kindOf = (
	entry: { initials?: boolean },
	stamp = false,
): KeptKind => (stamp ? "stamp" : entry.initials ? "initials" : "signature");

/** A new one of a kind that already has `MAX_KEPT`. */
export class KeptFullError extends Error {
	constructor(readonly kind: KeptKind) {
		super(`${kind}: ${MAX_KEPT} kept`);
	}
}

/** Whether a list has room for one more of a kind. */
export function hasRoom(list: KeptEntry[], kind: KeptKind): boolean {
	return (
		list.filter((s) => kind === "stamp" || kindOf(s) === kind).length < MAX_KEPT
	);
}

interface ListSpec {
	key: string;
	old: string;
	/** Each picture's own key. */
	prefix: string;
	stamp: boolean;
}
const SPECS = {
	signatures: {
		key: SIGNATURES_KEY,
		old: OLD_SIGNATURES_KEY,
		prefix: "sig_",
		stamp: false,
	},
	stamps: {
		key: STAMPS_KEY,
		old: OLD_STAMPS_KEY,
		prefix: "stamp_",
		stamp: true,
	},
} satisfies Record<string, ListSpec>;
type ListName = keyof typeof SPECS;

/**
 * The first read. A list kept as v2 is read as it is. Otherwise the v1
 * list (whole pictures) is moved over once: every picture to its own
 * key first, then the index, and only then the old value is let go, so
 * a move cut short loses nothing and is made again at the next read.
 */
async function readIndex(spec: ListSpec): Promise<KeptEntry[]> {
	const there = await backend.storeGet(spec.key);
	if (there !== null && there !== undefined) return normalizeIndex(there);
	const old = normalizeSignatures(await backend.storeGet(spec.old));
	if (!old.length) return [];
	const index: KeptEntry[] = [];
	const now = Date.now();
	for (const [i, s] of old.entries()) {
		if (!validId(s.id) || index.some((e) => e.id === s.id)) continue;
		await backend.storeSet(spec.prefix + s.id, s.src);
		// Newest first, as the old list was.
		index.push({
			id: s.id,
			w: s.w,
			h: s.h,
			initials: s.initials || undefined,
			created: now - i,
		});
	}
	await backend.storeSet(spec.key, index);
	await backend.storeSet(spec.old, null).catch(() => {});
	return index;
}

/** Each list is read once, and every change is made to it as it is in
 * the store then (another window may have kept one meanwhile), one
 * change at a time. */
const lists = {
	signatures: createStoredValue<KeptEntry[]>({
		key: SIGNATURES_KEY,
		initial: [],
		normalize: normalizeIndex,
		read: () => readIndex(SPECS.signatures),
		shared: true,
	}),
	stamps: createStoredValue<KeptEntry[]>({
		key: STAMPS_KEY,
		initial: [],
		normalize: normalizeIndex,
		read: () => readIndex(SPECS.stamps),
		shared: true,
	}),
};

/** Pictures read lately: a chooser scrolled back and forth, or the one
 * just picked. The oldest are let go past `PICTURES`. */
const pictures = new Map<string, string>();
const PICTURES = 24;
function remember(key: string, src: string) {
	pictures.delete(key);
	pictures.set(key, src);
	if (pictures.size > PICTURES) {
		const oldest = pictures.keys().next().value;
		if (oldest !== undefined) pictures.delete(oldest);
	}
}

async function loadList(name: ListName): Promise<KeptEntry[]> {
	const list = lists[name];
	await list.load();
	// What another window kept since.
	list.refresh();
	await list.flush();
	return list.value.get();
}

/** A kept picture, or null when it cannot be read. */
async function loadPicture(name: ListName, id: string): Promise<string | null> {
	if (!validId(id)) return null;
	const key = SPECS[name].prefix + id;
	const known = pictures.get(key);
	if (known) {
		remember(key, known);
		return known;
	}
	const src = await backend.storeGet(key).catch(() => null);
	if (!validPicture(src)) return null;
	remember(key, src);
	return src;
}

/** Keep a new one, first. Its picture is written before the list, so
 * the list never names a picture that is not there. Returns the list
 * as stored, which is what the chooser shows. Rejects, keeping nothing,
 * with KeptFullError when its kind is full, or when it could not be
 * written; the caller says which. */
async function keep(name: ListName, picture: Signature): Promise<KeptEntry[]> {
	const spec = SPECS[name];
	const list = lists[name];
	const kind = kindOf(picture, spec.stamp);
	if (!validId(picture.id) || !validPicture(picture.src))
		throw new Error("not a picture that can be kept");
	await list.load();
	if (!list.ready.get()) throw new Error(`${spec.key} not read`);
	list.refresh();
	await list.flush();
	if (!hasRoom(list.value.get(), kind)) throw new KeptFullError(kind);
	const key = spec.prefix + picture.id;
	await backend.storeSet(key, picture.src);
	remember(key, picture.src);
	const entry: KeptEntry = {
		id: picture.id,
		w: picture.w,
		h: picture.h,
		initials: picture.initials || undefined,
		name: cleanName(picture.name),
		created: Date.now(),
	};
	try {
		await list.commit((was) => [
			entry,
			...was.filter((s) => s.id !== entry.id),
		]);
	} catch (err) {
		// The list was not written: its picture goes too.
		pictures.delete(key);
		await backend.storeSet(key, null).catch(() => {});
		throw err;
	}
	return list.value.get();
}

/** Take one out of the list. Its picture stays until `release`, so
 * Undo can put it back. Returns the list as stored and the one taken;
 * rejects, forgetting nothing, when that could not be written. */
async function forget(
	name: ListName,
	id: string,
): Promise<{ list: KeptEntry[]; gone: KeptEntry | null; at: number }> {
	const list = lists[name];
	let gone: KeptEntry | null = null;
	let at = -1;
	await list.commit((was) => {
		at = was.findIndex((s) => s.id === id);
		gone = was[at] ?? null;
		return was.filter((s) => s.id !== id);
	});
	return { list: list.value.get(), gone, at };
}

/** Put back ones taken a moment ago (Undo), each where it was. */
async function restore(
	name: ListName,
	previous: KeptEntry[],
	at = -1,
): Promise<KeptEntry[]> {
	const list = lists[name];
	await list.commit((was) => {
		const back = previous.filter((s) => !was.some((w) => w.id === s.id));
		if (!back.length) return was;
		if (at < 0) return [...was, ...back];
		const next = [...was];
		next.splice(Math.min(at, next.length), 0, ...back);
		return next;
	});
	return list.value.get();
}

/** Let go of the pictures of ones forgotten for good (the Undo toast
 * went). One put back meanwhile, or kept again, keeps its picture. */
async function release(name: ListName, gone: KeptEntry[]) {
	const spec = SPECS[name];
	const list = lists[name];
	await list.load().catch(() => {});
	const still = new Set(list.value.get().map((s) => s.id));
	for (const s of gone) {
		if (still.has(s.id) || !validId(s.id)) continue;
		pictures.delete(spec.prefix + s.id);
		await backend.storeSet(spec.prefix + s.id, null).catch(() => {});
	}
}

/** Forget every one of a kind (Settings). Returns them, for Undo; their
 * pictures stay until `release`. Rejects when that could not be kept
 * (nothing is forgotten then). */
async function forgetAll(name: ListName): Promise<KeptEntry[]> {
	let previous: KeptEntry[] = [];
	await lists[name].commit((was) => {
		previous = was;
		return [];
	});
	return previous;
}

export const loadSignatures = () => loadList("signatures");
export const loadSignaturePicture = (id: string) =>
	loadPicture("signatures", id);
export const keepSignature = (signature: Signature) =>
	keep("signatures", signature);
export const forgetSignature = (id: string) => forget("signatures", id);
export const restoreSignatures = (previous: KeptEntry[], at?: number) =>
	restore("signatures", previous, at);
export const releaseSignatures = (gone: KeptEntry[]) =>
	release("signatures", gone);
export const forgetAllSignatures = () => forgetAll("signatures");

export const loadStamps = () => loadList("stamps");
export const loadStampPicture = (id: string) => loadPicture("stamps", id);
export const keepStamp = (stamp: Signature) => keep("stamps", stamp);
export const forgetStamp = (id: string) => forget("stamps", id);
export const restoreStamps = (previous: KeptEntry[], at?: number) =>
	restore("stamps", previous, at);
export const releaseStamps = (gone: KeptEntry[]) => release("stamps", gone);
export const forgetAllStamps = () => forgetAll("stamps");

/** The smallest box around what is drawn (alpha above a trace), with
 * a little room, or null when nothing is. */
export function inkBounds(
	data: Uint8ClampedArray,
	width: number,
	height: number,
	pad = 6,
): { x: number; y: number; w: number; h: number } | null {
	let x0 = width;
	let y0 = height;
	let x1 = -1;
	let y1 = -1;
	for (let y = 0; y < height; y++)
		for (let x = 0; x < width; x++)
			if (data[(y * width + x) * 4 + 3] > 16) {
				if (x < x0) x0 = x;
				if (x > x1) x1 = x;
				if (y < y0) y0 = y;
				if (y > y1) y1 = y;
			}
	if (x1 < 0) return null;
	const x = Math.max(0, x0 - pad);
	const y = Math.max(0, y0 - pad);
	return {
		x,
		y,
		w: Math.min(width, x1 + pad + 1) - x,
		h: Math.min(height, y1 + pad + 1) - y,
	};
}

/** The share of a picture that is see-through: a PNG made with a clear
 * background has much of it, a photo has none. */
export function clearShare(data: Uint8ClampedArray): number {
	let clear = 0;
	for (let i = 3; i < data.length; i += 4) if (data[i] < 250) clear++;
	return data.length ? clear / (data.length / 4) : 0;
}

/** A picture of a signature or a stamp, ready to be made into ink: a
 * PNG made with a clear background as it is, a photo or a scan read
 * against its paper (which is slow, so it is done once). */
export function readPicture(image: PixelImage): PixelImage | ReadPhoto {
	return clearShare(image.data) >= 0.01 ? image : readPhoto(image);
}

/**
 * A picture of a signature or a stamp, made ready to place, as a new
 * picture: one already on a clear background (a PNG made for it) is
 * kept as it is; a photo or a scan has its paper made clear. With one
 * ink, every mark takes that colour.
 */
export function inkFromPicture(
	picture: PixelImage | ReadPhoto,
	options: InkOptions = {},
): PixelImage {
	if ("amount" in picture || clearShare(picture.data) < 0.01)
		return inkFromPhoto(picture, options);
	const data = new Uint8ClampedArray(picture.data);
	if (options.ink) oneInk(data, options.ink);
	return { data, width: picture.width, height: picture.height };
}

/** The bytes of a PNG data URL. */
export function pngBytes(src: string): Uint8Array {
	const raw = atob(src.slice(src.indexOf(",") + 1));
	const out = new Uint8Array(raw.length);
	for (let i = 0; i < raw.length; i++) out[i] = raw.charCodeAt(i);
	return out;
}
