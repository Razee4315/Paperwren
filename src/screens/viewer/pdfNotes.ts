/**
 * What is on the pages of a PDF besides their text: the comments its
 * readers left, and the files pinned to a page or behind a link. One look
 * through the pages serves the menu, the lists and the side panel. It
 * starts when one of them asks, never as the file opens, and goes on only
 * while somebody is waiting for it.
 */

import { type Store, createStore, useSelect } from "@/state/store";
import type { PDFDocumentProxy } from "pdfjs-dist";
import { useEffect, useSyncExternalStore } from "react";

export interface Attachment {
	name: string;
	bytes: Uint8Array;
	description?: string;
	/** The page it is pinned to; none for one attached to the whole. */
	page?: number;
}

export interface Comment {
	page: number;
	kind: string;
	text: string;
	author?: string;
	/** Where it sits on its page, in the page's own space. */
	rect: number[];
}

interface FileSpec {
	filename?: string;
	content?: Uint8Array;
	description?: string;
}

/** pdf.js's annotations, as far as they are read here. */
interface Annotation {
	id?: string;
	subtype?: string;
	contentsObj?: { str?: string };
	titleObj?: { str?: string };
	rect?: number[];
	/** A paperclip's file. */
	file?: FileSpec;
	/** The file a link opens. */
	attachment?: FileSpec;
}

export interface PageNotes {
	comments: Comment[];
	files: Attachment[];
	/** Every page has been looked at. */
	done: boolean;
}

/** Marks that say something without words: listed even when empty. */
const MARKS = new Set(["Highlight", "Underline", "Squiggly", "StrikeOut"]);
const WORDED = new Set([
	"Text",
	"FreeText",
	"Ink",
	"Square",
	"Circle",
	"Line",
	"Polygon",
	"PolyLine",
	"Stamp",
	"Caret",
]);

/** How many pages are looked at before what was found is shown. */
const BATCH = 20;
/** A longer file than this is looked through only when asked. */
const IDLE_PAGES = 100;

const NOTHING: PageNotes = { comments: [], files: [], done: false };
const EMPTY = createStore(NOTHING);

/** A file as it is listed; null where the PDF names one it lacks. */
export function attachmentOf(
	file: FileSpec | undefined,
	key = "",
	page?: number,
): Attachment | null {
	if (!file?.content?.byteLength) return null;
	const name = (file.filename || key).split(/[\\/]/).pop() || key;
	if (!name) return null;
	return {
		name,
		bytes: file.content,
		description: file.description || undefined,
		...(page ? { page } : {}),
	};
}

const sameFile = (a: Attachment, b: Attachment) =>
	a.name === b.name && a.bytes.byteLength === b.bytes.byteLength;

/** The files attached to the whole, then those found on its pages. A
 * link or a paperclip often leads to one of the first: it is listed once. */
export function allFiles(
	whole: Attachment[],
	pinned: Attachment[],
): Attachment[] {
	const out = [...whole];
	for (const file of pinned)
		if (!out.some((other) => sameFile(other, file))) out.push(file);
	return out;
}

interface Look {
	store: Store<PageNotes>;
	next: number;
	wanted: number;
	running: boolean;
}
const looks = new WeakMap<PDFDocumentProxy, Look>();

function lookAt(doc: PDFDocumentProxy): Look {
	let look = looks.get(doc);
	if (!look) {
		look = {
			store: createStore(NOTHING),
			next: 1,
			wanted: 0,
			running: false,
		};
		looks.set(doc, look);
	}
	return look;
}

async function readNotes(doc: PDFDocumentProxy, n: number) {
	const page = await doc.getPage(n);
	return (await page.getAnnotations()) as Annotation[];
}

const filesIn = (notes: Annotation[], page: number) =>
	notes.flatMap(
		(note) =>
			attachmentOf(note.file ?? note.attachment, note.id ?? "", page) ?? [],
	);

/** `files` with the ones not known yet, in page order; the same array
 * when there are none. */
function withFiles(files: Attachment[], found: Attachment[]) {
	const more = found.filter(
		(file) => !files.some((f) => f.page === file.page && sameFile(f, file)),
	);
	return more.length
		? [...files, ...more].sort((a, b) => (a.page ?? 0) - (b.page ?? 0))
		: files;
}

async function go(doc: PDFDocumentProxy, look: Look) {
	if (look.running) return;
	look.running = true;
	let comments: Comment[] = [];
	let files: Attachment[] = [];
	const show = () => {
		const now = look.store.get();
		const done = look.next > doc.numPages;
		if (comments.length || files.length || done !== now.done)
			look.store.set({
				comments: comments.length
					? [...now.comments, ...comments]
					: now.comments,
				files: withFiles(now.files, files),
				done,
			});
		comments = [];
		files = [];
	};
	while (look.wanted > 0 && look.next <= doc.numPages) {
		const n = look.next;
		// A page that cannot be read has nothing to list.
		const notes = await readNotes(doc, n).catch(() => []);
		look.next = n + 1;
		for (const note of notes) {
			const kind = note.subtype ?? "";
			const text = note.contentsObj?.str?.trim() ?? "";
			if (MARKS.has(kind) || (text && WORDED.has(kind)))
				comments.push({
					page: n,
					kind,
					text,
					author: note.titleObj?.str?.trim() || undefined,
					rect: note.rect ?? [],
				});
		}
		files.push(...filesIn(notes, n));
		if (n % BATCH === 0) show();
	}
	show();
	look.running = false;
	// Asked for again as it was stopping.
	if (look.wanted > 0 && look.next <= doc.numPages) void go(doc, look);
}

function hold(doc: PDFDocumentProxy): () => void {
	const look = lookAt(doc);
	look.wanted++;
	void go(doc, look);
	return () => {
		look.wanted--;
	};
}

/** The comments of a document, looked for while `on`; the list grows as
 * they are found. `done` once every page was looked at. */
export function useComments(doc: PDFDocumentProxy | null, on: boolean) {
	useEffect(() => (doc && on ? hold(doc) : undefined), [doc, on]);
	const { subscribe, get } = doc ? lookAt(doc).store : EMPTY;
	const { comments: items, done } = useSyncExternalStore(subscribe, get);
	return { items, done };
}

/** The files found on the pages so far. Asks for no look of its own. */
export const usePageFiles = (doc: PDFDocumentProxy | null) =>
	useSelect(doc ? lookAt(doc).store : EMPTY, (notes) => notes.files);

/** A page was drawn with a paperclip on it: its file is listed without a
 * look through the rest. Gives back the files by their annotations. */
export async function notePageFiles(
	doc: PDFDocumentProxy,
	page: number,
): Promise<Map<string, Attachment>> {
	const notes = await readNotes(doc, page);
	const { store } = lookAt(doc);
	const now = store.get();
	const files = withFiles(now.files, filesIn(notes, page));
	if (files !== now.files) store.set({ ...now, files });
	return new Map(
		notes.flatMap((note) => {
			const file = attachmentOf(note.file, note.id, page);
			return file && note.id ? [[note.id, file] as const] : [];
		}),
	);
}

/** Look through a short file once it is open and nothing else is going
 * on, so a list beside the document is whole without being asked for. */
export function useIdleLook(doc: PDFDocumentProxy | null, on: boolean) {
	useEffect(() => {
		if (!doc || !on || doc.numPages > IDLE_PAGES) return;
		let release: (() => void) | undefined;
		let idle = 0;
		const start = () => {
			release = hold(doc);
		};
		const soon = window.setTimeout(() => {
			if (window.requestIdleCallback)
				idle = window.requestIdleCallback(start, { timeout: 5000 });
			else start();
		}, 1500);
		return () => {
			window.clearTimeout(soon);
			if (idle) window.cancelIdleCallback?.(idle);
			release?.();
		};
	}, [doc, on]);
}
