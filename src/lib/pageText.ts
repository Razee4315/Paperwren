/**
 * Where a page's words are, so a highlight can follow them: the lines of
 * text pdf.js reads from a page, and the stretch of them between two
 * points. Letters are placed by their widths in a common face, which is
 * close enough to end a highlight between two of them.
 */

import { hasRtl } from "./bidi";
import { plainLetters } from "./copyText";
import type { TextBox } from "./pdfMarkup";

/** A run of text on one line, as fractions of the page as shown. */
export interface TextRun extends TextBox {
	text: string;
	rtl: boolean;
}

export interface TextLine {
	runs: TextRun[];
	top: number;
	bottom: number;
}

/** pdf.js's text items, as far as they are read here. */
export interface PageTextItem {
	str?: string;
	width?: number;
	transform?: number[];
	dir?: string;
}

/** A page's viewport at scale 1: its size as shown, and its transform. */
export interface PageView {
	width: number;
	height: number;
	transform: number[];
}

export const times = (m: number[], n: number[]) => [
	m[0] * n[0] + m[2] * n[1],
	m[1] * n[0] + m[3] * n[1],
	m[0] * n[2] + m[2] * n[3],
	m[1] * n[2] + m[3] * n[3],
	m[0] * n[4] + m[2] * n[5] + m[4],
	m[1] * n[4] + m[3] * n[5] + m[5],
];

/** The page's lines, in the file's own reading order. Text set at an
 * angle is left out. */
export function textLines(items: PageTextItem[], view: PageView): TextLine[] {
	const lines: TextLine[] = [];
	let last: TextLine | null = null;
	for (const item of items) {
		if (!item.str || !item.transform) continue;
		const [a, b, c, d, e, f] = times(view.transform, item.transform);
		if (Math.abs(b) > Math.abs(a) * 0.02) continue;
		const tall = Math.hypot(c, d);
		const width = item.width ?? 0;
		if (tall <= 0 || width <= 0) continue;
		const run: TextRun = {
			x: e / view.width,
			y: (f - tall * 0.85) / view.height,
			w: width / view.width,
			h: (tall * 1.1) / view.height,
			text: item.str,
			rtl: item.dir === "rtl",
		};
		const near =
			last && Math.abs(last.bottom - (run.y + run.h)) < run.h * 0.5
				? gapTo(last, run) * view.width < tall * 3
				: false;
		if (near && last) {
			last.runs.push(run);
			last.top = Math.min(last.top, run.y);
			last.bottom = Math.max(last.bottom, run.y + run.h);
		} else if (item.str.trim()) {
			last = { runs: [run], top: run.y, bottom: run.y + run.h };
			lines.push(last);
		}
	}
	return lines;
}

/** Whether what a form's box asks for is written on its right: on a page
 * of a right-to-left script, unless its only words are on the left. */
export function labelOnRight(
	lines: TextLine[],
	box: { x: number; y: number; w: number; h: number },
): boolean {
	const middle = box.y + box.h / 2;
	const runs = lines.flatMap((line) => line.runs);
	const beside = runs.filter(
		(run) =>
			run.text.trim() &&
			middle > run.y - box.h / 2 &&
			middle < run.y + run.h + box.h / 2,
	);
	const before = beside.some((run) => run.x + run.w <= box.x + box.w * 0.1);
	const after = beside.filter((run) => run.x >= box.x + box.w * 0.9);
	if (before && !after.length) return false;
	if (after.length && !before) return after.some((run) => hasRtl(run.text));
	let score = 0;
	for (const run of runs)
		for (const letter of run.text)
			if (hasRtl(letter)) score++;
			else if (/\p{L}/u.test(letter)) score--;
	return score > 0;
}

const left = (line: TextLine) => Math.min(...line.runs.map((r) => r.x));
const right = (line: TextLine) => Math.max(...line.runs.map((r) => r.x + r.w));

function gapTo(line: TextLine, run: TextRun): number {
	return Math.max(0, run.x - right(line), left(line) - (run.x + run.w));
}

/** The line a point falls on or beside, within a line's height of it. */
function lineAt(lines: TextLine[], u: number, v: number): number {
	let best = -1;
	let bestGap = Number.POSITIVE_INFINITY;
	lines.forEach((line, i) => {
		const tall = line.bottom - line.top;
		const down = Math.max(0, line.top - v, v - line.bottom);
		if (down > tall * 1.5) return;
		const across = Math.max(0, left(line) - u, u - right(line));
		const gap = down * 4 + across;
		if (gap < bestGap) {
			bestGap = gap;
			best = i;
		}
	});
	return best;
}

/** A letter of a word set off by spaces. Scripts written without them
 * have no such words to keep whole. */
const IN_WORD =
	/(?![\p{Script=Han}\p{Script=Hiragana}\p{Script=Katakana}\p{Script=Thai}\p{Script=Lao}\p{Script=Khmer}\p{Script=Myanmar}])[\p{L}\p{M}\p{N}'’-]/u;

/** Letters `lo` to `hi` of a run, out to whole words: a finger cannot
 * start on one letter of small print, and half a word is no quotation. */
function wholeWords(text: string, lo: number, hi: number): [number, number] {
	let [from, to] = [lo, hi];
	while (from < to && /\s/.test(text[from])) from++;
	while (to > from && /\s/.test(text[to - 1])) to--;
	if (from === to) return [lo, hi];
	if (IN_WORD.test(text[from]))
		while (from > 0 && IN_WORD.test(text[from - 1])) from--;
	if (IN_WORD.test(text[to - 1]))
		while (to < text.length && IN_WORD.test(text[to])) to++;
	return [from, to];
}

let measurer: CanvasRenderingContext2D | null | undefined;
/** Where each letter of a run begins, as shares of its width, and 1. The
 * file's own face is not at hand: a common one is nearer than taking an
 * "i" to be as wide as an "m". */
export function letterEdges(text: string): number[] {
	const count = text.length;
	if (measurer === undefined) {
		measurer =
			typeof document === "undefined"
				? null
				: document.createElement("canvas").getContext("2d");
		if (measurer) measurer.font = "20px Helvetica, Arial, sans-serif";
	}
	const all = measurer?.measureText(text).width ?? 0;
	return Array.from({ length: count + 1 }, (_, i) =>
		all && measurer
			? measurer.measureText(text.slice(0, i)).width / all
			: i / count,
	);
}
/** A run is asked about at every move of a drag, and measured once. */
const edgesOf = new WeakMap<TextRun, number[]>();
function edges(run: TextRun): number[] {
	let found = edgesOf.get(run);
	if (!found) {
		found = letterEdges(run.text);
		edgesOf.set(run, found);
	}
	return found;
}

/** The letters of a run between two shares of its width, counted from
 * where it starts to be read: those more than half inside, or, for a
 * drag within one letter, the one it is in. */
function lettersIn(run: TextRun, from: number, to: number): [number, number] {
	const at = edges(run);
	const count = run.text.length;
	const middle = (i: number) => (at[i] + at[i + 1]) / 2;
	let lo = 0;
	while (lo < count && middle(lo) <= from) lo++;
	let hi = count;
	while (hi > lo && middle(hi - 1) >= to) hi--;
	// Only a drag that begins and ends in this run is within one letter.
	if (hi > lo || from < 0 || to > 1) return [lo, hi];
	lo = 0;
	while (lo < count - 1 && at[lo + 1] <= from) lo++;
	return [lo, lo + 1];
}

/** The text between two points: one box to a line, and its words.
 * Null where neither is near any text. */
export function textBetween(
	lines: TextLine[],
	from: [number, number],
	to: [number, number],
): { boxes: TextBox[]; text: string } | null {
	let start = lineAt(lines, from[0], from[1]);
	let end = lineAt(lines, to[0], to[1]);
	if (start < 0 && end < 0) return null;
	if (start < 0) start = end;
	if (end < 0) end = start;
	let [a, b] = [from, to];
	if (start > end || (start === end && a[0] > b[0])) {
		[start, end] = [end, start];
		[a, b] = [b, a];
	}
	const boxes: TextBox[] = [];
	const words: string[] = [];
	for (let i = start; i <= end; i++) {
		const line = lines[i];
		const from_ = i === start ? a[0] : 0;
		const to_ = i === end ? b[0] : 1;
		let x0 = 1;
		let x1 = 0;
		let text = "";
		for (const run of line.runs) {
			const [u, v] = [(from_ - run.x) / run.w, (to_ - run.x) / run.w];
			// Right to left, a run is read from its other end.
			const [near, far] = run.rtl
				? lettersIn(run, 1 - v, 1 - u)
				: lettersIn(run, u, v);
			if (far <= near) continue;
			const [from, to] = wholeWords(run.text, near, far);
			const at = edges(run);
			const [lo, hi] = run.rtl
				? [1 - at[to], 1 - at[from]]
				: [at[from], at[to]];
			x0 = Math.min(x0, run.x + lo * run.w);
			x1 = Math.max(x1, run.x + hi * run.w);
			text += run.text.slice(from, to);
		}
		if (x1 <= x0) continue;
		boxes.push({ x: x0, y: line.top, w: x1 - x0, h: line.bottom - line.top });
		words.push(text.trim());
	}
	return boxes.length ? { boxes, text: plainLetters(words.join(" ")) } : null;
}
