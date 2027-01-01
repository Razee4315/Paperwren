/**
 * What read aloud reads: a document's text from the place on show, a
 * piece at a time, each able to show itself (the sentence is marked
 * and kept in view while it is said).
 */

import { hasRtl } from "@/lib/bidi";
import { markRanges, unmarkRanges } from "@/lib/markRanges";
import type { TextBox } from "@/lib/pdfMarkup";
import { pieces, runningText, sentences } from "@/lib/speech";
import type { PDFDocumentProxy } from "pdfjs-dist";
import type { RefObject } from "react";
import { clearView } from "./clearView";
import type { PageWords, WordsLine } from "./pageWords";
import { isPaged, reveal } from "./paged";
import type { SpokenPages } from "./spokenPages";

export interface SpeechPiece {
	text: string;
	/** The language it is written in, when the document says. */
	lang?: string;
	/** Bring it into view, and mark it. */
	show?: () => void;
}

/** The text to read, from where the reader is. */
export type SpeechSource = () => AsyncGenerator<SpeechPiece>;

// ---------- the marked sentence ----------

/** The pages of the PDF being read, which hold their own mark. */
let spoken: SpokenPages | null = null;

export function unmark() {
	unmarkRanges("pw-speech");
	spoken?.clear();
	spoken = null;
}

function mark(range: Range, scroller: HTMLElement | null) {
	markRanges("pw-speech", [range], scroller);
	if (!scroller) return;
	const rect = range.getBoundingClientRect();
	const view = clearView(scroller);
	if (isPaged(scroller)) {
		if (rect.height) reveal(scroller, rect);
		return;
	}
	if (
		rect.height &&
		(rect.top < view.top + 24 || rect.bottom > view.bottom - 24)
	)
		scroller.scrollTop += rect.top - view.top - (view.bottom - view.top) / 3;
}

// ---------- documents drawn in the page ----------

/** What ends a stretch of text: a sentence never runs across one. */
const BLOCK =
	"p, li, h1, h2, h3, h4, h5, h6, pre, td, th, blockquote, dt, dd, figcaption, caption, section, article, div";
/** Never read: what is not shown, or is not the document's text. */
const SKIP = "script, style, noscript, [hidden], [aria-hidden='true']";

interface Stretch {
	nodes: Text[];
	starts: number[];
	text: string;
	block: Element;
}

/** The document's text in stretches, in reading order: each stretch the
 * text nodes that share their nearest block. */
function stretches(root: HTMLElement): Stretch[] {
	const out: Stretch[] = [];
	const walker = document.createTreeWalker(root, NodeFilter.SHOW_TEXT, {
		acceptNode: (node) =>
			node.parentElement?.closest(SKIP)
				? NodeFilter.FILTER_REJECT
				: NodeFilter.FILTER_ACCEPT,
	});
	let current: Stretch | null = null;
	for (let node = walker.nextNode(); node; node = walker.nextNode()) {
		const text = node.nodeValue ?? "";
		if (!text) continue;
		const block = node.parentElement?.closest(BLOCK) ?? root;
		if (!current || current.block !== block) {
			current = { nodes: [], starts: [], text: "", block };
			out.push(current);
		}
		current.nodes.push(node as Text);
		current.starts.push(current.text.length);
		current.text += text;
	}
	return out.filter((s) => s.text.trim());
}

function rangeIn(stretch: Stretch, from: number, to: number): Range {
	const at = (offset: number, end: boolean) => {
		let i = stretch.nodes.length - 1;
		while (
			i > 0 &&
			(end ? stretch.starts[i] >= offset : stretch.starts[i] > offset)
		)
			i--;
		return i;
	};
	const a = at(from, false);
	const b = at(to, true);
	const range = document.createRange();
	range.setStart(stretch.nodes[a], from - stretch.starts[a]);
	range.setEnd(
		stretch.nodes[b],
		Math.min(to - stretch.starts[b], stretch.nodes[b].length),
	);
	return range;
}

/** Where to begin: the first stretch still on show under the top edge,
 * and in a long text (one stretch) the line there. */
function startAt(list: Stretch[], scroller: HTMLElement): [number, number] {
	const top = scroller.getBoundingClientRect().top + 8;
	for (let i = 0; i < list.length; i++) {
		const s = list[i];
		const range = rangeIn(s, 0, s.text.length);
		const rect = range.getBoundingClientRect();
		if (rect.bottom <= top) continue;
		if (rect.top >= top || s.nodes.length !== 1) return [i, 0];
		// A long text: the line at the top edge, by its height.
		const line = Number.parseFloat(getComputedStyle(s.block).lineHeight) || 20;
		const skip = Math.floor((top - rect.top) / line);
		let offset = 0;
		for (let n = 0; n < skip; n++) {
			const next = s.text.indexOf("\n", offset);
			if (next === -1) break;
			offset = next + 1;
		}
		return [i, offset];
	}
	return [0, 0];
}

/** A document drawn in the page (Word, books, text, slides). */
export function domSpeech(
	scroller: RefObject<HTMLElement | null>,
	content: RefObject<HTMLElement | null>,
): SpeechSource {
	return async function* () {
		const root = content.current;
		const box = scroller.current;
		if (!root || !box) return;
		const list = stretches(root);
		const [first, offset] = startAt(list, box);
		for (let i = first; i < list.length; i++) {
			const stretch = list[i];
			if (!stretch.nodes[0]?.isConnected) return;
			const lang =
				stretch.block.closest("[lang]")?.getAttribute("lang") || undefined;
			const from = i === first ? offset : 0;
			for (const [a, b] of pieces(stretch.text.slice(from))) {
				const start = from + a;
				const end = from + b;
				yield {
					text: stretch.text.slice(start, end),
					lang,
					show: () => {
						if (stretch.nodes[0]?.isConnected)
							mark(rangeIn(stretch, start, end), scroller.current);
					},
				};
			}
		}
	};
}

// ---------- PDF ----------

/** What a PDF's reading does about pages with no words of their own. */
export interface WordlessPages {
	/** What Read text has read of such a page, or "". */
	read: (n: number) => Promise<string>;
	/** Pages passed over in silence. `nothing`: there was nothing else to
	 * read. Said once a reading, as it goes past the first of them. */
	passed: (pages: number[], nothing: boolean) => void;
}

/** Lines already gone off the top that a sentence may begin with and
 * still be read from its start. */
const LINES_BACK = 2;

/** Where in a page's text to begin: at the first sentence on show, and in
 * a long one at the first of its lines. One with only its last line on
 * show was read already, unless it is the last there is. */
export function firstOnShow(words: PageWords, seen: TextBox): number {
	const onShow = (line: WordsLine) =>
		line.boxes.some(
			(box) =>
				box.y + box.h / 2 >= seen.y &&
				box.y + box.h / 2 <= seen.y + seen.h &&
				box.x < seen.x + seen.w &&
				box.x + box.w > seen.x,
		);
	let below = -1;
	let end = 0;
	for (const [from, to] of sentences(words.text)) {
		const lines = words.lines(from, to);
		const first = lines.findIndex(onShow);
		if (first >= 0) {
			end = first > LINES_BACK ? lines[first].at : from;
			if (!first || lines.slice(first + 1).some(onShow)) return end;
		}
		if (below < 0 && lines[0]?.boxes[0].y > seen.y) below = from;
	}
	return below < 0 ? end : below;
}

/** A PDF, page by page from the one on show, which the reading follows.
 * `pages` is where the sentence is marked as it is read; without it only
 * the page is turned to. */
export function pdfSpeech(
	doc: PDFDocumentProxy,
	page: () => number,
	goTo: (n: number) => void,
	wordless?: WordlessPages,
	pages?: SpokenPages,
): SpeechSource {
	return async function* () {
		spoken = pages ?? null;
		const first = Math.max(1, page());
		let silent: number[] = [];
		let spoke = false;
		let told = false;
		const tell = () => {
			if (!silent.length || told) return;
			told = true;
			wordless?.passed(silent, !spoke);
		};
		for (let n = first; n <= doc.numPages; n++) {
			const proxy = await doc.getPage(n);
			const content = await proxy.getTextContent();
			const lines: string[] = [];
			let line = "";
			for (const item of content.items) {
				if (!("str" in item)) continue;
				line += item.str;
				if (item.hasEOL) {
					lines.push(line);
					line = "";
				}
			}
			if (line) lines.push(line);
			const own = runningText(lines);
			// The same text, with where its words are on the page.
			const words = own ? pages?.words(proxy, content.items) : undefined;
			const text =
				own || runningText(((await wordless?.read(n)) ?? "").split("\n"));
			if (!text) {
				silent.push(n);
				continue;
			}
			spoke = true;
			tell();
			silent = [];
			const seen = n === first ? pages?.seen(n) : null;
			const start = words && seen ? firstOnShow(words, seen) : 0;
			const rtl = hasRtl(text);
			let turn = true;
			for (const [a, b] of pieces(text.slice(start))) {
				const [from, to] = [start + a, start + b];
				const showPage = turn;
				turn = false;
				yield {
					text: text.slice(from, to),
					show: () => {
						const boxes =
							words?.lines(from, to).flatMap((line) => line.boxes) ?? [];
						if (boxes.length) pages?.show(n, boxes, rtl);
						else if (showPage && page() !== n) goTo(n);
					},
				};
			}
		}
		tell();
	};
}
