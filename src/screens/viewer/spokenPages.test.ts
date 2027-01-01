// @vitest-environment jsdom
import type { PDFDocumentProxy } from "pdfjs-dist";
import { describe, expect, it, vi } from "vitest";
import { pageWords } from "./pageWords";
import { firstOnShow, pdfSpeech, unmark } from "./speechSources";
import type { SpokenPages } from "./spokenPages";

const view = { width: 600, height: 800, transform: [1, 0, 0, -1, 0, 800] };
/** A line of text, its foot `down` points from the top of the page. */
const line = (str: string, down: number, more = {}) => ({
	str,
	width: str.length * 10,
	transform: [12, 0, 0, 12, 60, 800 - down],
	dir: "ltr",
	hasEOL: true,
	...more,
});
const page = [
	line("The first sentence is on a", 100),
	line("line and an-", 120),
	line("other. The second is short.", 140),
	line("A third one goes on for", 400),
	line("line after line, all of it", 420),
	line("on show or not, as the page", 440),
	line("is scrolled, to its end.", 460),
];

describe("the words of a page", () => {
	it("are one text, each line of it with its place", () => {
		const words = pageWords(page, view);
		expect(words.text).toMatch(
			/^The first sentence is on a line and another\./,
		);
		const lines = words.lines(0, words.text.indexOf(" The second"));
		expect(lines.map((l) => l.boxes.length)).toEqual([1, 1, 1]);
		const [first, second, third] = lines.map((l) => l.boxes[0]);
		expect(first).toMatchObject({ x: 0.1 });
		expect(first.w).toBeCloseTo(260 / 600);
		// The line stands at 100 points: its letters go up from there.
		expect(first.y * 800).toBeCloseTo(100 - 12 * 0.85);
		expect(second.y).toBeGreaterThan(first.y);
		// Only its first word of the third line.
		expect(third.w).toBeLessThan(0.15);
	});

	it("are found from the other end where they run right to left", () => {
		const words = pageWords(
			[line("أهلا وسهلا بكم", 100, { dir: "rtl" })],
			view,
		);
		const [all] = words.lines(0, words.text.length);
		const [start] = words.lines(0, 4);
		const end = all.boxes[0].x + all.boxes[0].w;
		expect(start.boxes[0].x + start.boxes[0].w).toBeCloseTo(end);
		expect(start.boxes[0].w).toBeLessThan(all.boxes[0].w / 2);
	});

	it("keep their boxes on a page turned on its side", () => {
		const turned = { width: 800, height: 600, transform: [0, 1, 1, 0, 0, 0] };
		const [{ boxes }] = pageWords([page[0]], turned).lines(0, 26);
		expect(boxes[0].h * 600).toBeCloseTo(260);
		expect(boxes[0].w * 800).toBeCloseTo(12 * 1.1);
	});
});

describe("where a PDF's reading begins", () => {
	const words = pageWords(page, view);
	const from = (top: number, bottom = top + 300) =>
		words.text.slice(
			firstOnShow(words, { x: 0, y: top / 800, w: 1, h: (bottom - top) / 800 }),
		);
	it("is the first sentence on show", () => {
		expect(from(0)).toMatch(/^The first/);
		// Its last word alone is left of the first.
		expect(from(130)).toMatch(/^The second/);
		expect(from(110)).toMatch(/^The first/);
		expect(from(200)).toMatch(/^A third/);
	});
	it("is its first line on show, for a long one", () => {
		expect(from(425, 800)).toMatch(/^A third/);
		expect(from(445, 800)).toMatch(/^is scrolled/);
	});
	it("is the next below where no words are on show", () => {
		expect(from(200, 300)).toMatch(/^A third/);
		expect(from(600)).toMatch(/^The first/);
	});
});

it("marks each sentence, and lets go of the last", async () => {
	const doc = {
		numPages: 2,
		getPage: async (n: number) => ({
			getTextContent: async () => ({
				items: n === 1 ? page : [line("Page two.", 100)],
			}),
		}),
	} as unknown as PDFDocumentProxy;
	const pages: SpokenPages = {
		words: (_, items) => pageWords(items as typeof page, view),
		seen: vi.fn(() => ({ x: 0, y: 0.45, w: 1, h: 0.5 })),
		show: vi.fn(),
		clear: vi.fn(),
	};
	const turn = vi.fn();
	const said: string[] = [];
	for await (const piece of pdfSpeech(doc, () => 1, turn, undefined, pages)()) {
		said.push(piece.text);
		piece.show?.();
	}
	expect(said[0]).toMatch(/^A third/);
	expect(said.at(-1)).toBe("Page two.");
	expect(vi.mocked(pages.show).mock.calls.map(([n]) => n)).toEqual([1, 2]);
	expect(turn).not.toHaveBeenCalled();
	expect(pages.seen).toHaveBeenCalledOnce();
	unmark();
	expect(pages.clear).toHaveBeenCalledOnce();
});
