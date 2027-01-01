/**
 * A page's words as one running text, and where each stretch of it is on
 * the page: to mark the sentence being read aloud, and to find marked
 * words again in a new version of a file. It is worked out from what
 * pdf.js reads of the page, so the page need not be drawn.
 */

import {
	type PageTextItem,
	type PageView,
	letterEdges,
	times,
} from "@/lib/pageText";
import type { TextBox } from "@/lib/pdfMarkup";
import { runningLines } from "@/lib/speech";

type Item = PageTextItem & { hasEOL?: boolean };

/** Part of a line of the page: where it starts in the text, and the
 * boxes round it, in shares of the page as shown. */
export interface WordsLine {
	at: number;
	boxes: TextBox[];
}

export interface PageWords {
	text: string;
	/** The lines that letters `from` to `to` of the text are on, as read. */
	lines: (from: number, to: number) => WordsLine[];
}

/** Boxes of one line of text, side by side, as one to a stretch of it: a
 * wide gap is a column, and starts another. */
function joined(boxes: TextBox[]): TextBox[] {
	const out: TextBox[] = [];
	for (const box of boxes.sort((a, b) => a.x - b.x)) {
		const last = out[out.length - 1];
		if (!last || box.x - (last.x + last.w) > box.h * 3) {
			out.push({ ...box });
			continue;
		}
		const right = Math.max(last.x + last.w, box.x + box.w);
		const foot = Math.max(last.y + last.h, box.y + box.h);
		last.y = Math.min(last.y, box.y);
		last.w = right - last.x;
		last.h = foot - last.y;
	}
	return out;
}

const clip = (n: number) => Math.min(1, Math.max(0, n));

/** The box round letters `lo` to `hi` of an item. Null for what has no
 * width; `level` is false for text set at an angle. */
function boxOf(item: Item, lo: number, hi: number, view: PageView) {
	const text = item.str ?? "";
	const width = item.width ?? 0;
	if (!item.transform || width <= 0) return null;
	const [a, b, c, d, e, f] = times(view.transform, item.transform);
	const along = Math.hypot(a, b);
	const tall = Math.hypot(c, d);
	if (!along || !tall) return null;
	const edges =
		lo > 0 || hi < text.length ? letterEdges(text) : { [lo]: 0, [hi]: 1 };
	// Right to left, a run is read from its other end.
	const [near, far] =
		item.dir === "rtl"
			? [1 - edges[hi], 1 - edges[lo]]
			: [edges[lo], edges[hi]];
	const xs: number[] = [];
	const ys: number[] = [];
	// From a little under the line the letters stand on, to their tops.
	for (const share of [near, far])
		for (const up of [-0.25, 0.85]) {
			xs.push(e + (a / along) * width * share + c * up);
			ys.push(f + (b / along) * width * share + d * up);
		}
	const x = clip(Math.min(...xs) / view.width);
	const y = clip(Math.min(...ys) / view.height);
	return {
		level: Math.abs(b) < Math.abs(a) * 0.02,
		box: {
			x,
			y,
			w: clip(Math.max(...xs) / view.width) - x,
			h: clip(Math.max(...ys) / view.height) - y,
		},
	};
}

export function pageWords(items: Item[], view: PageView): PageWords {
	const lines: Array<{ text: string; items: Array<[number, Item]> }> = [];
	let open = true;
	for (const item of items) {
		if (typeof item.str !== "string") continue;
		if (open) lines.push({ text: "", items: [] });
		const line = lines[lines.length - 1];
		line.items.push([line.text.length, item]);
		line.text += item.str;
		open = item.hasEOL === true;
	}
	const { text, from: stretches } = runningLines(lines.map((l) => l.text));
	return {
		text,
		lines(from, to) {
			const found: WordsLine[] = [];
			for (const stretch of stretches) {
				const start = Math.max(from, stretch.at);
				const end = Math.min(to, stretch.at + stretch.length);
				if (start >= end) continue;
				const shift = stretch.from - stretch.at;
				const boxes: TextBox[] = [];
				let level = true;
				for (const [at, item] of lines[stretch.line].items) {
					const lo = Math.max(0, start + shift - at);
					const hi = Math.min(item.str?.length ?? 0, end + shift - at);
					if (lo >= hi || !item.str?.slice(lo, hi).trim()) continue;
					const part = boxOf(item, lo, hi, view);
					if (!part) continue;
					boxes.push(part.box);
					level &&= part.level;
				}
				if (boxes.length)
					found.push({ at: start, boxes: level ? joined(boxes) : boxes });
			}
			return found;
		},
	};
}
