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
import { onStoreChangedUnder } from "./storeSync";
import {
	readStoredRecord,
	storeFailed,
	withDocumentWrites,
} from "./storedValue";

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
	prefix: "sig_" | "stamp_";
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

// The journal holds only ids. After an interruption the current list
// decides which pictures belong, including any restored by another window.
const pending = (spec: ListSpec) =>
	readStoredRecord(`${spec.key}_pending`, (raw): string[] | null => {
		if (raw === null) return null;
		if (!Array.isArray(raw) || !raw.every(validId))
			throw new Error("Invalid picture cleanup list");
		return raw;
	});

const pictureRecord = (key: string) =>
	readStoredRecord(key, (raw): string | null => {
		if (raw !== null && !validPicture(raw)) throw new Error("Invalid picture");
		return raw;
	});

const currentIndex = (spec: ListSpec) =>
	readStoredRecord(spec.key, (raw) => {
		const list = normalizeIndex(raw);
		if (raw !== null && (!Array.isArray(raw) || list.length !== raw.length))
			throw new Error("Unreadable picture list");
		return list;
	});

async function purge(spec: ListSpec) {
	const journal = await pending(spec);
	if (!journal.value) return;
	const index = await currentIndex(spec);
	const still = new Set(index.value.map((s) => s.id));
	for (const id of journal.value) {
		if (still.has(id)) continue;
		const key = spec.prefix + id;
		// A damaged, unlisted body is still private data to remove.
		// Never try to decode it or offer it as an Undo picture.
		const picture = await readStoredRecord(key, (raw) => raw);
		await index.assertCurrent();
		if (picture.value !== null) await picture.replace(null);
		evict(key);
		if ((await backend.storeGet(key)) !== null)
			throw new Error("Picture was not removed");
	}
	await journal.replace(null);
}

async function readIndex(spec: ListSpec) {
	await purge(spec);
	let index = await currentIndex(spec);
	const legacy = await readStoredRecord(spec.old, (value) => value);
	if (legacy.value === null) return index;
	const old = normalizeSignatures(legacy.value);
	if (
		!Array.isArray(legacy.value) ||
		old.length !== legacy.value.length ||
		old.some((s) => !validId(s.id))
	)
		throw new Error("Unreadable legacy pictures");
	// A failed cleanup can leave v1 behind an authoritative v2 index.
	if ((await backend.storeGet(spec.key)) === null) {
		const migrated: KeptEntry[] = [];
		const now = Date.now();
		for (const [i, s] of old.entries()) {
			if (migrated.some((entry) => entry.id === s.id)) continue;
			const picture = await pictureRecord(spec.prefix + s.id);
			if (picture.value !== s.src) await picture.replace(s.src);
			migrated.push({
				id: s.id,
				w: s.w,
				h: s.h,
				initials: s.initials || undefined,
				created: now - i,
			});
		}
		await index.replace(migrated);
		index = await currentIndex(spec);
		if (
			index.value.length !== migrated.length ||
			index.value.some((entry, i) => entry.id !== migrated[i].id)
		)
			throw new Error("Migrated pictures were not recorded");
	}
	await index.assertCurrent();
	await legacy.replace(null);
	return index;
}

export async function recoverKeptPictures() {
	for (const spec of Object.values(SPECS)) {
		try {
			await withDocumentWrites(async () => {
				// Migrate first. Old versions could leave unlisted pictures
				// without a journal when the app closed during an Undo toast.
				const index = await readIndex(spec);
				const journal = await pending(spec);
				if (journal.value) throw new Error("Picture update in progress");
				const kept = new Set(index.value.map((entry) => entry.id));
				const ids = await backend.documentKeys(spec.prefix);
				const stale = ids.filter((id) => validId(id) && !kept.has(id));
				if (!stale.length) return;
				// The same lock covers adding, undo and migration. A writer
				// outside it must also leave the list and journal unchanged.
				await index.assertCurrent();
				await journal.replace(stale);
				await purge(spec);
			});
		} catch {
			storeFailed(() => void recoverKeptPictures());
		}
	}
}

/** Pictures read lately: a chooser scrolled back and forth, or the one
 * just picked. The oldest are let go past `PICTURES`. */
const pictures = new Map<string, string>();
const reading = new Map<string, Promise<string | null>>();
const PICTURES = 24;
function evict(key: string) {
	// A chooser can still be waiting for the pre-delete value.
	reading.delete(key);
	pictures.delete(key);
}
function remember(key: string, src: string) {
	evict(key);
	pictures.set(key, src);
	if (pictures.size > PICTURES) {
		const oldest = pictures.keys().next().value;
		if (oldest !== undefined) pictures.delete(oldest);
	}
}

for (const { prefix } of Object.values(SPECS))
	onStoreChangedUnder(prefix, evict);

async function loadList(name: ListName): Promise<KeptEntry[]> {
	try {
		return (await withDocumentWrites(() => readIndex(SPECS[name]))).value;
	} catch {
		storeFailed(() => void recoverKeptPictures());
		return [];
	}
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
	const inFlight = reading.get(key);
	if (inFlight) return inFlight;
	const request: Promise<string | null> = backend
		.storeGet(key)
		.catch(() => null)
		.then((src) => {
			if (reading.get(key) !== request) return null;
			reading.delete(key);
			if (!validPicture(src)) return null;
			remember(key, src);
			return src;
		});
	reading.set(key, request);
	return request;
}

// Undo holds the picture only in memory, bounded by the kept-item limits
// and the toast queue. Nothing relies on a toast expiring to clear disk.
const undo = new WeakMap<KeptEntry, string>();

async function add(
	name: ListName,
	entries: KeptEntry[],
	source: (entry: KeptEntry) => string | undefined,
	at: number,
) {
	const spec = SPECS[name];
	return withDocumentWrites(async () => {
		const list = await readIndex(spec);
		const next = [...list.value];
		const back = entries.filter((s) => !next.some((w) => w.id === s.id));
		if (!back.length) return next;
		let pos = at < 0 ? next.length : Math.min(at, next.length);
		for (const entry of back) {
			const kind = kindOf(entry, spec.stamp);
			if (!hasRoom(next, kind)) throw new KeptFullError(kind);
			if (!validId(entry.id) || !validPicture(source(entry)))
				throw new Error("Missing picture");
			next.splice(pos++, 0, entry);
		}
		const journal = await pending(spec);
		await journal.replace(back.map((s) => s.id));
		try {
			for (const entry of back) {
				const key = spec.prefix + entry.id;
				const picture = await pictureRecord(key);
				const src = source(entry);
				if (!src || (picture.value && picture.value !== src))
					throw new Error("Picture changed");
				await picture.replace(src);
				remember(key, src);
			}
			await journal.assertCurrent();
			await list.replace(next);
		} finally {
			await purge(spec).catch(() =>
				storeFailed(() => void recoverKeptPictures()),
			);
		}
		return next;
	});
}

function keep(name: ListName, picture: Signature) {
	const entry: KeptEntry = {
		id: picture.id,
		w: picture.w,
		h: picture.h,
		initials: picture.initials || undefined,
		name: cleanName(picture.name),
		created: Date.now(),
	};
	return add(name, [entry], () => picture.src, 0);
}

async function remove(name: ListName, id?: string) {
	const spec = SPECS[name];
	return withDocumentWrites(async () => {
		const list = await readIndex(spec);
		const previous = list.value.filter((s) => id === undefined || s.id === id);
		const at = list.value.findIndex((s) => s.id === id);
		const next = list.value.filter((s) => id !== undefined && s.id !== id);
		if (previous.length) {
			for (const entry of previous) {
				const picture = await pictureRecord(spec.prefix + entry.id);
				if (picture.value) undo.set(entry, picture.value);
			}
			const journal = await pending(spec);
			await journal.replace(previous.map((s) => s.id));
			await list.replace(next);
			try {
				await purge(spec);
			} catch (error) {
				storeFailed(() => void recoverKeptPictures());
				throw error;
			}
		}
		return { list: next, gone: previous[0] ?? null, at, previous };
	});
}

const forget = (name: ListName, id: string) => remove(name, id);
const forgetAll = async (name: ListName) => (await remove(name)).previous;
const restore = (name: ListName, previous: KeptEntry[], at = -1) =>
	add(name, previous, (entry) => undo.get(entry), at);

async function release(_name: ListName, gone: KeptEntry[]) {
	for (const entry of gone) undo.delete(entry);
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

/** A kept picture as a backup carries it. */
type Carried = Signature & { created: number };

/** Every kept signature and stamp, with its picture, for a backup. One
 * that cannot be read rejects: none is left out without a word. */
export function carryKept(): Promise<Record<ListName, Carried[]>> {
	return withDocumentWrites(async () => {
		const out: Record<ListName, Carried[]> = { signatures: [], stamps: [] };
		for (const name of Object.keys(SPECS) as ListName[]) {
			const spec = SPECS[name];
			for (const entry of (await readIndex(spec)).value) {
				const { value: src } = await pictureRecord(spec.prefix + entry.id);
				if (!src) throw new Error("Missing picture");
				out[name].push({ ...entry, src });
			}
		}
		return out;
	});
}

/** Put a backup's signatures and stamps after the ones here. Those kept
 * here already stay as they are, and a kind that is full takes no more. */
export async function bringKept(
	carried: Partial<Record<ListName, unknown>>,
): Promise<{ added: number; full: number }> {
	let added = 0;
	let full = 0;
	for (const name of Object.keys(SPECS) as ListName[]) {
		const raw = carried[name];
		const { value: here } = await withDocumentWrites(() =>
			readIndex(SPECS[name]),
		);
		const known = new Set(here.map((entry) => entry.id));
		for (const one of Array.isArray(raw) ? raw : []) {
			const [entry] = normalizeIndex([one]);
			if (!entry || known.has(entry.id) || !validPicture(one.src)) continue;
			try {
				await add(name, [entry], () => one.src, -1);
				known.add(entry.id);
				added++;
			} catch (error) {
				if (!(error instanceof KeptFullError)) throw error;
				full++;
			}
		}
	}
	return { added, full };
}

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
