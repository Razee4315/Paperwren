/**
 * What was read from a scan, kept with its content key: a page takes
 * long enough on a phone that it should only ever be read once.
 */

import { backend } from "./backend";
import { clearDocuments, recoverClear } from "./documentClear";
import { OCR_NAMES, type OcrLanguage, type ReadLine } from "./ocr";
import { onStoreChanged } from "./storeSync";
import { readStoredRecord, withDocumentWrites } from "./storedValue";

export interface KeptRead {
	language: OcrLanguage;
	/** Image rotation in degrees, so saved word boxes match the preview. */
	rotation?: number;
	/** The lines of each page read, by its index. */
	pages: Record<string, ReadLine[]>;
	/** Pages read that have no words, by index. Kept apart: an older
	 * version left empty pages in `pages` that were never read well. */
	blank?: number[];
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
	if (
		typeof read.language !== "string" ||
		!Object.prototype.hasOwnProperty.call(OCR_NAMES, read.language)
	)
		return null;
	const pages: Record<string, ReadLine[]> = {};
	for (const [page, lines] of Object.entries(read.pages)) {
		if (/^\d+$/.test(page) && Array.isArray(lines) && lines.every(isLine))
			pages[page] = lines;
	}
	return {
		language: read.language as OcrLanguage,
		pages,
		rotation: Number.isFinite(read.rotation) ? read.rotation : undefined,
		blank: Array.isArray(read.blank)
			? read.blank.filter((page) => Number.isInteger(page) && page >= 0)
			: undefined,
	};
}

const LIST_KEY = "reads_v1";

/** A snapshot of cleared OCR reads, for Settings Undo. */
export type ReadSnapshot = Array<{ key: string; read: KeptRead }>;

const id = /^[0-9a-f]{32}$/;
const readList = () =>
	readStoredRecord(LIST_KEY, (raw): string[] => {
		if (raw === null) return [];
		if (
			!Array.isArray(raw) ||
			raw.some((k) => typeof k !== "string" || !id.test(k))
		)
			throw new Error("Invalid text index");
		return [...new Set(raw)];
	});

function recordOf(key: string) {
	if (!id.test(key)) throw new Error("Invalid scan");
	return readStoredRecord(storeKey(key), (raw): KeptRead | null => {
		if (raw === null) return null;
		const kept = validRead(raw);
		if (
			!kept ||
			Object.keys(kept.pages).length !==
				Object.keys((raw as KeptRead).pages).length
		)
			throw new Error("Invalid saved text");
		return kept;
	});
}

const cleared = new Set<() => void>();
/** Clear affects every open scan. A remote Undo changes just the
 * restored body, without advancing the deletion generation. */
export function onReadsCleared(listener: () => void, key?: string) {
	cleared.add(listener);
	const stop = key ? onStoreChanged(storeKey(key), listener) : undefined;
	return () => {
		cleared.delete(listener);
		stop?.();
	};
}
function notify() {
	for (const listener of cleared) listener();
}
onStoreChanged("reads_clear_v1", notify);

export function readSnapshot(key: string) {
	return withDocumentWrites(async () => ({
		generation: await recoverClear("reads"),
		read: (await recordOf(key)).value,
	}));
}

export const loadRead = async (key: string) => (await readSnapshot(key)).read;

async function writeRead(
	key: string,
	read: KeptRead | null,
	generation: number,
	undo = false,
) {
	const index = await readList();
	const record = await recordOf(key);
	const previous = record.value;
	if (undo && previous) return false;
	const list = index.value.filter((other) => other !== key);
	if (generation !== (await recoverClear("reads"))) return false;
	await record.replace(read);
	try {
		await index.replace(read ? [key, ...list] : list);
	} catch (error) {
		await record.replace(previous);
		throw error;
	}
	return true;
}

export function saveRead(
	key: string,
	read: KeptRead | null,
	generation?: number,
) {
	return withDocumentWrites(async () => {
		const current = await recoverClear("reads");
		if (generation !== undefined && current !== generation) return false;
		return writeRead(key, read, current);
	});
}

async function records() {
	const generation = await recoverClear("reads");
	const index = await readList();
	const found = await backend.documentKeys?.("read_");
	const keys = new Set([...index.value, ...(found ?? [])]);
	return { generation, index, keys };
}

export const readCount = () =>
	withDocumentWrites(async () => (await records()).keys.size);

export function clearReads(): Promise<ReadSnapshot> {
	return withDocumentWrites(async () => {
		const { generation, index, keys } = await records();
		const bodies = [];
		const snapshot: ReadSnapshot = [];
		for (const key of keys) {
			const record = await recordOf(key);
			if (!record.value) throw new Error("Missing saved text");
			snapshot.push({ key, read: record.value });
			bodies.push({ key, record });
		}
		await clearDocuments("reads", generation, index, bodies);
		notify();
		return snapshot;
	});
}

/** A read made after Clear takes priority over Undo. */
export function restoreReads(snapshot: ReadSnapshot): Promise<number> {
	return withDocumentWrites(async () => {
		const generation = await recoverClear("reads");
		let count = 0;
		try {
			for (const { key, read } of snapshot) {
				if (
					id.test(key) &&
					validRead(read) &&
					(await writeRead(key, read, generation, true))
				)
					count++;
			}
			return count;
		} finally {
			if (count) notify();
		}
	});
}
