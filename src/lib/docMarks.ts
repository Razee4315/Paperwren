/**
 * The marks a reader makes on a PDF, kept by the app on this device:
 * highlights, ink, notes and text boxes, and a note about the document
 * as a whole. The file itself is never touched. They are found again
 * by what the file contains, so they follow it through a rename or a
 * move, and two files that happen to share a name stay apart.
 *
 * Each document has a key of its own in the app's store, with a list
 * beside them saying which there are. A document opened with a
 * password is not stored at all.
 */

import { backend } from "./backend";
import { plainLetters } from "./copyText";
import { blackoutsByPage, isCovered } from "./covered";
import { clearDocuments, recoverClear } from "./documentClear";
import { PEN_INKS } from "./inks";
import { sha512 } from "./office/sha";
import type { Markup } from "./pdfMarkup";
import { StoreChanged } from "./serializedWriter";
import { onStoreChangedUnder } from "./storeSync";
import {
	type StoredRecord,
	readStoredRecord,
	withDocumentWrites,
} from "./storedValue";

export type DocMark = Markup & {
	id: string;
	/** When it was made, to keep marks in order at one spot. */
	createdAt: number;
};

/** A page's scale for measuring: how long a point of the page is. */
export interface PageScale {
	perPoint: number;
	unit: string;
}

/** Each page's scale, by its index. A plan's sheets differ. */
export type Scales = Record<string, PageScale>;

/** What is kept for one document. */
export interface DocMarks {
	/** The content key, without the store's prefix. */
	key: string;
	name: string;
	/** About the document as a whole. */
	note: string;
	marks: DocMark[];
	scales?: Scales;
	updatedAt: number;
}

/** A line of the list of documents that have marks. */
export interface DocSummary {
	key: string;
	name: string;
	count: number;
	updatedAt: number;
}

export const PEN_COLORS = PEN_INKS;
export const MARKER_COLORS = [
	"#ffd93b",
	"#8ee06e",
	"#ff9ecb",
	"#7fd3ff",
	"#ffb07a",
];

const LIST_KEY = "marks_v1";
const PENDING_KEY = "marks_pending_v1";
const docKey = (key: string) => `marks_${key}`;
const isDocKey = (key: unknown): key is string =>
	typeof key === "string" && /^[0-9a-f]{32}$/.test(key);
/** How much of each end of a file its key is read from. */
const SAMPLE = 1 << 20;

/** A mark's id, good for as long as the mark is kept. */
export const newMarkId = () =>
	`${Date.now().toString(36)}${Math.random().toString(36).slice(2, 8)}`;

/** The two ends of a file and its size: enough to know it again, and
 * quick to read however large it is. A copy, so the file's own bytes
 * can go to pdf.js. */
export function fileSample(bytes: Uint8Array): Uint8Array {
	const size = new TextEncoder().encode(`:${bytes.byteLength}`);
	const whole = bytes.byteLength <= SAMPLE * 2;
	const body = whole ? bytes.byteLength : SAMPLE * 2;
	const out = new Uint8Array(body + size.length);
	if (whole) out.set(bytes);
	else {
		out.set(bytes.subarray(0, SAMPLE));
		out.set(bytes.subarray(bytes.byteLength - SAMPLE), SAMPLE);
	}
	out.set(size, body);
	return out;
}

function hexKey(digest: Uint8Array): string {
	let hex = "";
	for (const byte of digest.subarray(0, 16))
		hex += byte.toString(16).padStart(2, "0");
	return hex;
}

/** The key of a file's sample. Its letters are ones a store key may
 * have, and short enough to fit one. */
export function contentKey(sample: Uint8Array): string {
	return hexKey(sha512(sample));
}

/** Same key as `contentKey`, hashed off the main thread via WebCrypto
 * when available (secure contexts such as Tauri and localhost). */
export async function contentKeyAsync(sample: Uint8Array): Promise<string> {
	const subtle = globalThis.crypto?.subtle;
	if (subtle) {
		try {
			const view =
				sample.buffer instanceof ArrayBuffer
					? new Uint8Array(sample.buffer, sample.byteOffset, sample.byteLength)
					: sample.slice();
			const digest = await subtle.digest("SHA-512", view);
			return hexKey(new Uint8Array(digest));
		} catch {
			// Fall back to the synchronous JS hash when WebCrypto is unavailable.
		}
	}
	return contentKey(sample);
}

const isPoint = (p: unknown): p is [number, number] =>
	Array.isArray(p) &&
	p.length === 2 &&
	Number.isFinite(p[0]) &&
	Number.isFinite(p[1]);

const isBox = (b: unknown) => {
	const box = b as { x?: unknown; y?: unknown; w?: unknown; h?: unknown };
	return (
		!!box &&
		Number.isFinite(box.x) &&
		Number.isFinite(box.y) &&
		Number.isFinite(box.w) &&
		Number.isFinite(box.h)
	);
};

/** A mark as read back; null when it is not one. */
export function validMark(raw: unknown): DocMark | null {
	const m = raw as Partial<Record<keyof DocMark | string, unknown>> | null;
	if (!m || typeof m.id !== "string" || !m.id) return null;
	if (!Number.isInteger(m.page) || (m.page as number) < 0) return null;
	if (!Number.isFinite(m.createdAt)) return null;
	const base = {
		id: m.id,
		page: m.page as number,
		createdAt: m.createdAt as number,
	};
	if (m.kind === "note") {
		if (!Number.isFinite(m.x) || !Number.isFinite(m.y)) return null;
		if (typeof m.text !== "string") return null;
		return {
			...base,
			kind: "note",
			x: m.x as number,
			y: m.y as number,
			text: m.text,
		};
	}
	if (m.kind === "blackout") {
		if (!isBox(m)) return null;
		const { x, y, w, h } = m as Record<"x" | "y" | "w" | "h", number>;
		return { ...base, kind: "blackout", x, y, w, h };
	}
	const color = m.color;
	if (typeof color !== "string") return null;
	switch (m.kind) {
		case "ink":
			if (!Array.isArray(m.points) || !m.points.every(isPoint)) return null;
			if (!m.points.length || !Number.isFinite(m.width)) return null;
			if (m.marker !== undefined && typeof m.marker !== "boolean") return null;
			return {
				...base,
				kind: "ink",
				points: m.points as Array<[number, number]>,
				color,
				width: m.width as number,
				marker: m.marker === true || undefined,
			};
		case "highlight":
		case "underline":
		case "strike":
			if (!Array.isArray(m.boxes) || !m.boxes.every(isBox)) return null;
			if (!m.boxes.length) return null;
			if (typeof m.text !== "string") return null;
			if (m.note !== undefined && typeof m.note !== "string") return null;
			return {
				...base,
				kind: m.kind,
				// The native store may reorder object keys. Keep the same
				// field order on both sides of an editor's version check.
				boxes: m.boxes.map(({ x, y, w, h }) => ({ x, y, w, h })),
				color,
				text: m.text,
				note: m.note || undefined,
			};
		case "text":
			if (!Number.isFinite(m.x) || !Number.isFinite(m.y)) return null;
			if (!Number.isFinite(m.w) || !Number.isFinite(m.h)) return null;
			if (!Number.isFinite(m.size) || typeof m.text !== "string") return null;
			return {
				...base,
				kind: "text",
				x: m.x as number,
				y: m.y as number,
				w: m.w as number,
				h: m.h as number,
				size: m.size as number,
				text: m.text,
				color,
			};
		case "measure":
			if (!Array.isArray(m.points) || !m.points.every(isPoint)) return null;
			if ((m.points as unknown[]).length < 2) return null;
			if (m.closed !== undefined && typeof m.closed !== "boolean") return null;
			return {
				...base,
				kind: "measure",
				points: m.points as Array<[number, number]>,
				closed: m.closed === true || undefined,
				color,
			};
		default:
			return null;
	}
}

function validScales(raw: unknown): Scales {
	const scales: Scales = {};
	if (!raw || typeof raw !== "object") return scales;
	for (const [page, value] of Object.entries(raw)) {
		const scale = value as Partial<PageScale> | null;
		if (
			/^\d+$/.test(page) &&
			scale &&
			Number.isFinite(scale.perPoint) &&
			(scale.perPoint as number) > 0 &&
			typeof scale.unit === "string"
		)
			scales[page] = { perPoint: scale.perPoint as number, unit: scale.unit };
	}
	return scales;
}

/** A document's record as read back, with whatever in it is sound. */
export function validDoc(raw: unknown, key: string): DocMarks | null {
	const doc = raw as Partial<DocMarks> | null;
	if (!doc || typeof doc !== "object") return null;
	return {
		key,
		name: typeof doc.name === "string" ? doc.name : "",
		note: typeof doc.note === "string" ? doc.note : "",
		marks: Array.isArray(doc.marks)
			? doc.marks.flatMap((mark) => validMark(mark) ?? [])
			: [],
		scales: validScales(doc.scales),
		updatedAt: Number(doc.updatedAt) || 0,
	};
}

/** A partial record is unsafe to edit or back up. Saving it would
 * silently discard anything the reader could not understand. */
function checkedDoc(raw: unknown, key: string): DocMarks {
	const saved = raw as Partial<DocMarks> | null;
	if (
		!saved ||
		saved.key !== key ||
		typeof saved.name !== "string" ||
		typeof saved.note !== "string" ||
		!Number.isFinite(saved.updatedAt) ||
		!Array.isArray(saved.marks) ||
		(saved.scales !== undefined &&
			(!saved.scales ||
				typeof saved.scales !== "object" ||
				Array.isArray(saved.scales)))
	)
		throw new Error("Invalid document marks");
	const doc = validDoc(saved, key);
	if (
		!doc ||
		doc.marks.length !== saved.marks.length ||
		new Set(doc.marks.map((m) => m.id)).size !== doc.marks.length ||
		Object.keys(doc.scales ?? {}).length !==
			Object.keys(saved.scales ?? {}).length
	)
		throw new Error("Incomplete document marks");
	return doc;
}

function checkedList(raw: unknown): DocSummary[] {
	if (raw === null) return [];
	if (!Array.isArray(raw)) throw new Error("Invalid marks list");
	const keys = new Set<string>();
	for (const row of raw) {
		if (
			!isDocKey(row?.key) ||
			keys.has(row.key) ||
			typeof row.name !== "string" ||
			!Number.isSafeInteger(row.count) ||
			row.count < 0 ||
			!Number.isFinite(row.updatedAt)
		)
			throw new Error("Invalid marks list entry");
		keys.add(row.key);
	}
	return raw;
}

const readList = () => readStoredRecord(LIST_KEY, checkedList);
const readPending = () =>
	readStoredRecord(PENDING_KEY, (raw): string[] | null => {
		if (raw === null) return null;
		if (
			!Array.isArray(raw) ||
			!raw.every(isDocKey) ||
			new Set(raw).size !== raw.length
		)
			throw new Error("Invalid pending marks");
		return raw;
	});

function readDoc(key: string) {
	if (!isDocKey(key)) throw new Error("Invalid marks key");
	return readStoredRecord(docKey(key), (raw) =>
		raw === null ? null : checkedDoc(raw, key),
	);
}

export class MarksCleared extends Error {}

// A failed first generation read leaves no number to compare. Keep
// track of clears heard since the draft's first edit as well.
let observedClears = 0;
export const marksClearEvents = () => observedClears;

export const readMarksGeneration = () =>
	withDocumentWrites(() => recoverClear("marks"));

export const loadMarkList = () =>
	withDocumentWrites(async () => {
		await recoverClear("marks");
		return (await readList()).value;
	});

export const markCount = () =>
	withDocumentWrites(async () => {
		await recoverClear("marks");
		const keys = new Set((await readList()).value.map((row) => row.key));
		for (const key of (await backend.documentKeys?.("marks_")) ?? [])
			keys.add(key);
		return keys.size;
	});

/** Only a missing record means that the document has no marks. */
export async function loadMarks(key: string): Promise<DocMarks | null> {
	return withDocumentWrites(async () => {
		await recoverClear("marks");
		const doc = (await readDoc(key)).value;
		if (!doc && (await readList()).value.some((row) => row.key === key))
			throw new Error("Missing document marks");
		return doc;
	});
}

const watchers = new Map<string, Set<(from: unknown) => void>>();

/** Hear when a document's record changes. Several places can have one
 * document open at once (a tab kept under the tools, Mark up, two tabs
 * of one file). Returns a stop. */
export function watchMarks(
	key: string,
	heard: (from: unknown) => void,
): () => void {
	const list = watchers.get(key) ?? new Set();
	watchers.set(key, list);
	list.add(heard);
	return () => {
		list.delete(heard);
		if (!list.size && watchers.get(key) === list) watchers.delete(key);
	};
}

const announce = (key: string, from?: unknown) => {
	for (const heard of watchers.get(key) ?? []) heard(from);
};

const savers = new Set<() => void>();
/** Hear when marks are kept for any document in this window. Returns a
 * stop. */
export function onMarksSaved(heard: () => void): () => void {
	savers.add(heard);
	return () => {
		savers.delete(heard);
	};
}

function announceClear() {
	observedClears++;
	for (const key of watchers.keys()) announce(key);
}

// Another window of a computer wrote a document's record: what is shown
// of it here follows (storeSync).
onStoreChangedUnder("marks_", (written) => {
	if (written === "marks_clear_v1") {
		announceClear();
		return;
	}
	const key = written.slice("marks_".length);
	if (watchers.has(key)) announce(key);
});

/** Keep a document's record, or drop it once there is nothing in it.
 * `from` is who wrote it, and already knows. The editor passes the last
 * record it saw, including null if it saw an unmarked document. */
export async function saveMarks(
	doc: DocMarks,
	from?: unknown,
	expected?: DocMarks | null,
	generation?: number,
): Promise<void> {
	await withDocumentWrites(async () => {
		const current = await recoverClear("marks");
		if (generation !== undefined && current !== generation)
			throw new MarksCleared();
		const index = await readList();
		const record = await readDoc(doc.key);
		if (!record.value && index.value.some((row) => row.key === doc.key))
			throw new Error("Missing document marks");
		if (expected !== undefined) {
			const seen = expected && checkedDoc(expected, doc.key);
			if (JSON.stringify(seen) !== JSON.stringify(record.value))
				throw new StoreChanged(doc.key);
		}
		const checked = checkedDoc(doc, doc.key);
		const next = isEmptyMarks(checked) ? null : checked;
		const commit = await prepareMarkWrites(
			index,
			[checked],
			[{ record, next }],
		);
		if (current !== (await recoverClear("marks"))) throw new MarksCleared();
		await commit();
		announce(doc.key, from);
		if (next) for (const heard of [...savers]) heard();
	});
}

export const isEmptyMarks = (doc: DocMarks) =>
	!doc.marks.length &&
	!doc.note.trim() &&
	!Object.keys(doc.scales ?? {}).length;

/** The list with `docs` written into it, in turn: the last written at
 * the top, as one save after another would leave it, and an empty one
 * taken off. */
function listed(list: DocSummary[], docs: DocMarks[]): DocSummary[] {
	const written = new Set(docs.map((doc) => doc.key));
	const top: DocSummary[] = [];
	const seen = new Set<string>();
	for (let i = docs.length - 1; i >= 0; i--) {
		const doc = docs[i];
		if (seen.has(doc.key)) continue;
		seen.add(doc.key);
		if (isEmptyMarks(doc)) continue;
		const { key, name, updatedAt } = doc;
		top.push({ key, name, updatedAt, count: doc.marks.length });
	}
	return [...top, ...list.filter((n) => !written.has(n.key))];
}

type MarkRecord = StoredRecord<DocMarks | null>;
type MarkWrite = { record: MarkRecord; next: DocMarks | null };

/** Stale keys are harmless. If a concurrent writer added another key,
 * leave its pending list alone. */
async function releasePending(
	pending: StoredRecord<string[] | null> | null,
	done: Set<string>,
) {
	if (!pending?.value) return;
	const rest = pending.value.filter((key) => !done.has(key));
	if (rest.length < pending.value.length)
		await pending.replace(rest.length ? rest : null).catch(() => {});
}

/** A new body is invisible to a backup until its list entry is saved.
 * Keep only the affected keys so a crash or failed rollback cannot hide
 * those bodies. Even the pending list is read before a restore writes. */
async function prepareMarkWrites(
	index: StoredRecord<DocSummary[]>,
	updates: DocMarks[],
	writes: MarkWrite[],
) {
	const list = listed(index.value, updates);
	const added = new Set<string>();
	for (const doc of updates) if (!isEmptyMarks(doc)) added.add(doc.key);
	for (const row of index.value) added.delete(row.key);
	const pending = added.size ? await readPending() : null;
	const keys = new Set(pending?.value);
	let publishing = false;
	for (const { next } of writes)
		if (next && added.has(next.key)) {
			keys.add(next.key);
			publishing = true;
		}
	return async () => {
		if (pending && publishing) await pending.replace([...keys]);
		await writeMarks(index, list, writes);
		await releasePending(pending, added);
	};
}

/** The caller holds the write lock. Keep the old records until the
 * list is safe too, including when clearing the marks for Undo. */
async function writeMarks(
	index: StoredRecord<DocSummary[]>,
	list: DocSummary[],
	writes: MarkWrite[],
) {
	const undo: Array<() => Promise<void>> = [];
	try {
		for (const { record, next } of writes) {
			const previous = record.value;
			await record.replace(next);
			undo.push(() => record.replace(previous));
		}
		await index.replace(list);
	} catch (error) {
		// If one rollback fails, still try every other document. The
		// original failure reaches the caller in either case.
		for (const restore of undo.reverse()) await restore().catch(() => {});
		throw error;
	}
}

/** An interrupted first save can leave a body outside the list. Include
 * it in backups and Clear, and check even absent pending bodies again
 * before export in case a writer was still adding them. */
async function readAll() {
	const generation = await recoverClear("marks");
	const pending = await readPending();
	const index = await readList();
	const records: MarkRecord[] = [];
	const docs: DocMarks[] = [];
	const unlisted = new Set(pending.value);
	for (const key of (await backend.documentKeys?.("marks_")) ?? [])
		unlisted.add(key);
	for (const row of index.value) {
		unlisted.delete(row.key);
		const record = await readDoc(row.key);
		const doc = record.value;
		if (!doc) throw new Error("Missing document marks");
		if (
			isEmptyMarks(doc) ||
			doc.updatedAt !== row.updatedAt ||
			doc.name !== row.name ||
			doc.marks.length !== row.count
		)
			throw new Error("Inconsistent document marks");
		records.push(record);
		docs.push(doc);
	}
	for (const key of unlisted) {
		const record = await readDoc(key);
		records.push(record);
		if (!record.value) continue;
		if (isEmptyMarks(record.value)) throw new Error("Empty document marks");
		docs.push(record.value);
	}
	return { generation, index, pending, records, docs };
}

/** Recheck raw values after gathering the rest of the backup. Comparing
 * summaries alone misses edits that share a timestamp and mark count. */
export async function readMarksSnapshot(): Promise<{
	docs: DocMarks[];
	verify: () => Promise<void>;
}> {
	const { generation, index, pending, records, docs } = await readAll();
	return {
		docs,
		async verify() {
			for (const record of records) await record.assertCurrent();
			await index.assertCurrent();
			await pending.assertCurrent();
			if (generation !== (await recoverClear("marks")))
				throw new MarksCleared();
		},
	};
}

/** Every document's record for a backup. */
export async function allMarks(): Promise<DocMarks[]> {
	return withDocumentWrites(async () => {
		const { docs, verify } = await readMarksSnapshot();
		await verify();
		return docs;
	});
}

/** Forget the marks of every document. Returns them, for Undo. */
export async function clearAllMarks(): Promise<DocMarks[]> {
	return withDocumentWrites(async () => {
		const { generation, index, pending, records, docs } = await readAll();
		const bodies = records.flatMap((record) =>
			record.value ? [{ key: record.value.key, record }] : [],
		);
		await clearDocuments("marks", generation, index, bodies);
		await releasePending(pending, new Set(pending.value));
		announceClear();
		return docs;
	});
}

/** Check every affected record before writing any part of a backup. Notes and
 * marks share one write lock, held by the caller through commit. */
export async function prepareMarksRestore(
	docs: unknown[],
	mode: "merge" | "undo" = "merge",
): Promise<() => Promise<number>> {
	const generation = await recoverClear("marks");
	const incoming = new Map<string, DocMarks>();
	for (const raw of docs) {
		const key = (raw as { key?: unknown } | null)?.key;
		if (!isDocKey(key)) throw new Error("Invalid backup marks key");
		const doc = checkedDoc(raw, key);
		// A backup never contains deletions.
		if (isEmptyMarks(doc)) throw new Error("Empty backup marks");
		const previous = incoming.get(key);
		if (!previous || previous.updatedAt < doc.updatedAt) incoming.set(key, doc);
	}
	const index = await readList();
	const summaries = new Map(index.value.map((row) => [row.key, row]));
	const writes: MarkWrite[] = [];
	const updates: DocMarks[] = [];
	const repairs: MarkRecord[] = [];
	for (const [key, doc] of incoming) {
		const row = summaries.get(key);
		const record = await readDoc(key);
		const here = record.value;
		if (row && !here) throw new Error("Missing document marks");
		if (
			here &&
			(mode === "undo" ||
				here.updatedAt >= doc.updatedAt ||
				(row && row.updatedAt >= doc.updatedAt))
		) {
			// A previous attempt may have written the record but failed
			// to update its list entry. Never move a newer list backwards.
			if (
				!row ||
				here.updatedAt > row.updatedAt ||
				(here.updatedAt === row.updatedAt &&
					(row.name !== here.name || row.count !== here.marks.length))
			) {
				updates.push(here);
				repairs.push(record);
			}
			continue;
		}
		writes.push({ record, next: doc });
		updates.push(doc);
	}
	const commit = updates.length
		? await prepareMarkWrites(index, updates, writes)
		: null;
	return async () => {
		if (commit) {
			for (const record of repairs) await record.assertCurrent();
			if (generation !== (await recoverClear("marks")))
				throw new MarksCleared();
			await commit();
			for (const { key } of updates) announce(key);
		}
		return writes.length;
	};
}

/** A backup keeps the newer copy. Undo must never replace marks made
 * after Clear, even when the device clock has moved backwards. */
export async function restoreMarks(
	docs: unknown[],
	mode: "merge" | "undo" = "merge",
): Promise<number> {
	return withDocumentWrites(async () => {
		const commit = await prepareMarksRestore(docs, mode);
		return commit();
	});
}

/** How far down its page a mark starts. */
function topOf(mark: DocMark): number {
	switch (mark.kind) {
		case "ink":
		case "measure": {
			let highest = Number.POSITIVE_INFINITY;
			for (const point of mark.points) highest = Math.min(highest, point[1]);
			return highest;
		}
		case "note":
		case "text":
		case "blackout":
			return mark.y;
		default:
			return mark.boxes[0]?.y ?? 0;
	}
}

/** The marks in reading order: by page, then down it. */
export function sortMarks(marks: DocMark[]): DocMark[] {
	return [...marks].sort(
		(a, b) =>
			a.page - b.page || topOf(a) - topOf(b) || a.createdAt - b.createdAt,
	);
}

/** Marks that hold words: the rest are only drawn. */
export const hasWords = (
	mark: DocMark,
): mark is Extract<DocMark, { text: string }> => "text" in mark;

/** The words a mark holds, or the words of the note on it. */
export function markText(mark: DocMark): string {
	return hasWords(mark) ? mark.text : "";
}

/** In place of words under a black box. */
const HIDDEN = "\u2588".repeat(5);

/** The document's note and marks as Markdown, in reading order.
 * `label` names a page as the document numbers it. Words under a black
 * box are not quoted: what the reader wrote about them is their own. */
export function marksToMarkdown(
	name: string,
	doc: Pick<DocMarks, "note" | "marks">,
	label: (page: number) => string,
): string {
	const title = name.replace(/\.pdf$/i, "");
	const lines = [`# ${title}`, ""];
	if (doc.note.trim()) lines.push(doc.note.trim(), "");
	const boxes = blackoutsByPage(doc.marks);
	for (const mark of sortMarks(doc.marks)) {
		const page = label(mark.page);
		const covered = isCovered(mark, boxes.get(mark.page));
		if (mark.kind === "note" || mark.kind === "text") {
			if (!covered)
				lines.push(`- ${mark.text.replace(/\n+/g, " ")} (${page})`, "");
		} else if ("boxes" in mark) {
			// A highlight made before its letters were split still has them joined.
			const words = covered
				? HIDDEN
				: plainLetters(mark.text).replace(/\n+/g, " ");
			lines.push(`> ${words} (${page})`, "");
			if (mark.note) lines.push(mark.note, "");
		}
	}
	return `${lines.join("\n").trim()}\n`;
}
