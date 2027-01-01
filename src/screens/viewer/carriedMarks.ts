/**
 * Marks follow a file by what is in it, so a PDF saved again by another
 * app opens without them: they are still kept, with the version they were
 * made on. This finds where they belong in the new one. What was marked
 * by its words goes where those words are now. What was only drawn (ink,
 * a note, a text box, a measurement) has nothing but its place, so it is
 * brought only where the page around it still looks the same.
 */

import type { DocMark, Scales } from "@/lib/docMarks";
import { PAGE_CANVAS } from "@/lib/pageCanvas";
import type { PageTextItem } from "@/lib/pageText";
import type { TextBox } from "@/lib/pdfMarkup";
import type { PDFDocumentProxy, PDFPageProxy } from "pdfjs-dist";
import { type PageWords, pageWords } from "./pageWords";
import { whole } from "./pdfCrop";

/** A small drawing of a page: how dark each of its points is. */
export interface Likeness {
	width: number;
	height: number;
	ink: Uint8Array;
}

/** What the reader marked on one version of a file, with what its pages
 * held, taken before the next version is read. */
export interface KeptMarks {
	key: string;
	marks: DocMark[];
	note: string;
	scales: Scales;
	/** The letters before and after a mark's words, by the mark. */
	around: Map<string, [before: string, after: string]>;
	/** How a page with something drawn on it looked, by its index. */
	pages: Map<number, { width: number; height: number; likeness: Likeness }>;
}

// ---------- the words ----------

/** A text without what differs from one saving to the next: spaces, the
 * hyphen at a line's end, letters joined into one. With where each letter
 * left came from. */
export function lettersOf(text: string): { letters: string; at: number[] } {
	let letters = "";
	const at: number[] = [];
	for (let i = 0; i < text.length; i++)
		for (const letter of text[i].normalize("NFKC")) {
			if (/[\s\u00ad\u2010-]/.test(letter)) continue;
			for (let k = 0; k < letter.length; k++) at.push(i);
			letters += letter;
		}
	return { letters, at };
}

/** Letters kept on either side of marked words, to know them again. */
const CONTEXT = 24;
/** Words this long are seldom on a page twice by chance. */
const LONG = 12;
/** This many letters the same beside them: the same place. */
const SAME_PLACE = 8;

function* places(letters: string, needle: string) {
	if (!needle) return;
	for (
		let i = letters.indexOf(needle);
		i >= 0;
		i = letters.indexOf(needle, i + 1)
	)
		yield i;
}

const beside = (letters: string, from: number, to: number) =>
	[
		letters.slice(Math.max(0, from - CONTEXT), from),
		letters.slice(to, to + CONTEXT),
	] as [string, string];

/** How many letters next to the words are the same in both. */
function same(a: [string, string], b: [string, string]) {
	let before = 0;
	while (
		before < Math.min(a[0].length, b[0].length) &&
		a[0].at(-1 - before) === b[0].at(-1 - before)
	)
		before++;
	let after = 0;
	while (
		after < Math.min(a[1].length, b[1].length) &&
		a[1][after] === b[1][after]
	)
		after++;
	return before + after;
}

const off = (a: TextBox | undefined, b: TextBox) =>
	a
		? Math.hypot(a.x + a.w / 2 - b.x - b.w / 2, a.y + a.h / 2 - b.y - b.h / 2)
		: 1;

interface Found {
	boxes: TextBox[];
	/** The words are where they were: these letters are beside them too. */
	sure: boolean;
}

/** Where on a page a mark's words are now, if they are there. `around` is
 * what was beside them; `here` is false on a page they were not on. */
export function findWords(
	words: PageWords,
	mark: { text: string; boxes: TextBox[] },
	around: [string, string] | undefined,
	here = true,
): Found | null {
	const { letters, at } = lettersOf(words.text);
	const needle = lettersOf(mark.text).letters;
	const all = [...places(letters, needle)].map((from) => {
		const to = from + needle.length;
		const boxes = words
			.lines(at[from], at[to - 1] + 1)
			.flatMap((line) => line.boxes);
		return {
			boxes,
			score: around ? same(around, beside(letters, from, to)) : 0,
			off: off(boxes[0], mark.boxes[0]),
		};
	});
	const [best, next] = all
		.filter((place) => place.boxes.length)
		.sort((a, b) => b.score - a.score || a.off - b.off);
	if (!best) return null;
	// At the start or the end of a page there is less beside them to know
	// them by.
	const known = around ? around[0].length + around[1].length : 0;
	const sure = best.score >= Math.max(1, Math.min(SAME_PLACE, known));
	// Not the same place for certain. Long words are taken all the same,
	// but not one of several alike on another page.
	if (!sure && (needle.length < LONG || (!here && next))) return null;
	return { boxes: best.boxes, sure };
}

async function wordsOf(page: PDFPageProxy): Promise<PageWords> {
	const { items } = await page.getTextContent();
	return pageWords(
		items as PageTextItem[],
		whole(page, () => page.getViewport({ scale: 1 })),
	);
}

// ---------- the drawings ----------

/** Wide enough to tell lines of text from one another. */
const LIKENESS = 240;

async function likenessOf(page: PDFPageProxy): Promise<Likeness> {
	const viewport = whole(page, () => {
		const { width } = page.getViewport({ scale: 1 });
		return page.getViewport({ scale: LIKENESS / width });
	});
	const canvas = document.createElement("canvas");
	canvas.width = LIKENESS;
	canvas.height = Math.max(1, Math.round(viewport.height));
	const ctx = canvas.getContext("2d", PAGE_CANVAS);
	if (!ctx) throw new Error("no canvas");
	try {
		await page.render({ canvasContext: ctx, viewport }).promise;
		const { data } = ctx.getImageData(0, 0, canvas.width, canvas.height);
		const ink = new Uint8Array(data.length / 4);
		for (let i = 0; i < ink.length; i++)
			ink[i] =
				255 - (data[i * 4] * 3 + data[i * 4 + 1] * 6 + data[i * 4 + 2]) / 10;
		return { width: canvas.width, height: canvas.height, ink };
	} finally {
		canvas.width = canvas.height = 0;
	}
}

/** How unlike two drawings are in a part of the page: 0 for the same, 1
 * for nothing in common. Null where both are all but blank there. */
export function unlike(
	a: Likeness,
	b: Likeness,
	part: TextBox = { x: 0, y: 0, w: 1, h: 1 },
): number | null {
	const [x0, x1] = [part.x, part.x + part.w].map((x) =>
		Math.round(Math.min(1, Math.max(0, x)) * a.width),
	);
	const [y0, y1] = [part.y, part.y + part.h].map((y) =>
		Math.round(Math.min(1, Math.max(0, y)) * Math.min(a.height, b.height)),
	);
	let differ = 0;
	let ink = 0;
	for (let y = y0; y < y1; y++)
		for (let x = x0; x < x1; x++) {
			const i = y * a.width + x;
			differ += Math.abs(a.ink[i] - b.ink[i]);
			ink += a.ink[i] + b.ink[i];
		}
	return ink < (x1 - x0) * (y1 - y0) * 2 ? null : differ / ink;
}

/** Around a drawing, as a share of the page. */
const ROOM = 0.08;

/** Where a drawn mark is on its page. */
function placeOf(mark: DocMark): TextBox {
	if ("points" in mark) {
		const xs = mark.points.map((p) => p[0]);
		const ys = mark.points.map((p) => p[1]);
		const [x, y] = [Math.min(...xs), Math.min(...ys)];
		return { x, y, w: Math.max(...xs) - x, h: Math.max(...ys) - y };
	}
	const { x = 0, y = 0, w = 0, h = 0 } = mark as Partial<TextBox>;
	return { x, y, w, h };
}

/** Whether the page a mark was drawn on is this one. */
export function samePage(
	a: Likeness,
	b: Likeness,
	mark: TextBox,
	/** The page where it was. Another must be the same all over. */
	here: boolean,
): boolean {
	const all = unlike(a, b) ?? 0;
	if (!here) return all < 0.1;
	const near = unlike(a, b, {
		x: mark.x - ROOM,
		y: mark.y - ROOM,
		w: mark.w + ROOM * 2,
		h: mark.h + ROOM * 2,
	});
	// Nothing is printed near it: the rest of the page has to tell.
	return near === null ? all < 0.25 : near < 0.15;
}

// ---------- from one version to the next ----------

/** A file is read again at once: its marks wait for this long at most. */
const TAKE_MS = 4000;

/** Take what the new version is to be compared with. What cannot be read
 * in time (the file under a streamed document has changed already) is
 * left out, and its marks are then not taken to belong there. */
export async function keepMarks(
	doc: PDFDocumentProxy,
	key: string,
	{ list, note, scales }: { list: DocMark[]; note: string; scales: Scales },
): Promise<KeptMarks | null> {
	if (!list.length && !note.trim()) return null;
	const kept: KeptMarks = {
		key,
		marks: list,
		note,
		scales,
		around: new Map(),
		pages: new Map(),
	};
	let late = false;
	const take = async () => {
		for (const index of new Set(list.map((mark) => mark.page))) {
			if (late) return;
			try {
				const page = await doc.getPage(index + 1);
				const here = list.filter((mark) => mark.page === index);
				if (here.some((mark) => "boxes" in mark)) {
					const words = await wordsOf(page);
					const { letters, at } = lettersOf(words.text);
					for (const mark of here) {
						if (!("boxes" in mark)) continue;
						const needle = lettersOf(mark.text).letters;
						let nearest = Number.POSITIVE_INFINITY;
						for (const from of places(letters, needle)) {
							const to = from + needle.length;
							const [line] = words.lines(at[from], at[to - 1] + 1);
							const gap = off(line?.boxes[0], mark.boxes[0]);
							if (gap >= nearest) continue;
							nearest = gap;
							kept.around.set(mark.id, beside(letters, from, to));
						}
					}
				}
				if (here.some((mark) => !("boxes" in mark))) {
					const { width, height } = whole(page, () =>
						page.getViewport({ scale: 1 }),
					);
					const likeness = await likenessOf(page);
					if (!late) kept.pages.set(index, { width, height, likeness });
				}
			} catch {
				// This page tells nothing.
			}
		}
	};
	await Promise.race([
		take(),
		new Promise((done) => window.setTimeout(done, TAKE_MS)),
	]);
	late = true;
	return kept;
}

/** Pages looked through on either side of the one a mark was on. */
const NEARBY = 10;

/** What can be brought, each mark with the place it has now, and how many
 * there were to bring. The note about the document counts as one. */
export interface Brought {
	marks: DocMark[];
	note: string;
	scales: Scales;
	total: number;
}

export async function bringMarks(
	doc: PDFDocumentProxy,
	kept: KeptMarks,
	here: { list: DocMark[]; note: string },
	wanted: () => boolean = () => true,
): Promise<Brought> {
	const have = new Set(here.list.map((mark) => mark.id));
	const todo = kept.marks.filter((mark) => !have.has(mark.id));
	const note = here.note.trim() ? "" : kept.note;
	const out: Brought = {
		marks: [],
		note,
		scales: {},
		total: todo.length + (note.trim() ? 1 : 0),
	};
	const once = <T>(read: (page: PDFPageProxy) => Promise<T>) => {
		const all = new Map<number, Promise<T | null>>();
		return (index: number) => {
			let one = all.get(index);
			if (!one) {
				one = doc
					.getPage(index + 1)
					.then(read)
					.catch(() => null);
				all.set(index, one);
			}
			return one;
		};
	};
	const words = once(wordsOf);
	const looks = once(async (page) => ({
		...whole(page, () => {
			const { width, height } = page.getViewport({ scale: 1 });
			return { width, height };
		}),
		likeness: await likenessOf(page),
	}));
	/** How many pages later a page is than it was, as last seen. */
	let shift = 0;
	const near = (page: number, reach: number) => {
		const first = [page + shift, page];
		for (let k = 1; k <= reach; k++) first.push(page + k, page - k);
		return [...new Set(first)].filter((n) => n >= 0 && n < doc.numPages);
	};

	const place = new Map<string, DocMark>();
	for (const mark of todo) {
		if (!wanted()) return out;
		if (!("boxes" in mark)) continue;
		let moved: { page: number; boxes: TextBox[] } | null = null;
		for (const page of near(mark.page, NEARBY)) {
			const text = await words(page);
			const found =
				text &&
				findWords(text, mark, kept.around.get(mark.id), page === mark.page);
			if (found?.sure) {
				moved = { page, boxes: found.boxes };
				shift = page - mark.page;
				break;
			}
			if (found) moved ??= { page, boxes: found.boxes };
		}
		if (!moved) continue;
		// Where it was, it stays as it was drawn.
		const still =
			moved.page === mark.page &&
			moved.boxes.length === mark.boxes.length &&
			moved.boxes.every((box, i) => off(box, mark.boxes[i]) < 0.006);
		place.set(mark.id, still ? mark : { ...mark, ...moved });
	}
	for (const mark of todo) {
		if (!wanted()) return out;
		const old = kept.pages.get(mark.page);
		if ("boxes" in mark || !old) continue;
		for (const page of near(mark.page, 2)) {
			const now = await looks(page);
			if (
				!now ||
				Math.abs(now.width - old.width) > 1 ||
				Math.abs(now.height - old.height) > 1 ||
				!samePage(old.likeness, now.likeness, placeOf(mark), page === mark.page)
			)
				continue;
			place.set(mark.id, page === mark.page ? mark : { ...mark, page });
			const scale = kept.scales[mark.page];
			if (mark.kind === "measure" && scale) out.scales[page] = scale;
			break;
		}
	}
	out.marks = todo.flatMap((mark) => place.get(mark.id) ?? []);
	// None of them is here: it is another document, and not what the note
	// was about.
	if (todo.length && !out.marks.length) out.note = "";
	return out;
}
