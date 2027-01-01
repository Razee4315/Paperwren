// @vitest-environment jsdom
import type { PDFDocumentProxy } from "pdfjs-dist";
import { describe, expect, it, vi } from "vitest";
import { type WordlessPages, pdfSpeech } from "./speechSources";

/** A PDF whose pages have these words ("" is a scan). */
const pdf = (...pages: string[]) =>
	({
		numPages: pages.length,
		getPage: async (n: number) => ({
			getTextContent: async () => ({
				items: pages[n - 1] ? [{ str: pages[n - 1], hasEOL: true }] : [],
			}),
		}),
	}) as unknown as PDFDocumentProxy;

async function read(doc: PDFDocumentProxy, from: number, kept = "") {
	const passed = vi.fn<WordlessPages["passed"]>();
	const said: string[] = [];
	const source = pdfSpeech(
		doc,
		() => from,
		() => {},
		{ read: async () => kept, passed },
	);
	for await (const piece of source()) said.push(piece.text);
	return { said, passed: passed.mock.calls };
}

describe("reading a PDF aloud", () => {
	it("says so when there is nothing to read", async () => {
		expect(await read(pdf("Words.", "", ""), 2)).toEqual({
			said: [],
			passed: [[[2, 3], true]],
		});
	});

	it("says once that pages without words were passed over", async () => {
		expect(await read(pdf("One.", "", "Three.", "", "Five."), 1)).toEqual({
			said: ["One.", "Three.", "Five."],
			passed: [[[2], false]],
		});
		expect((await read(pdf("One.", ""), 1)).passed).toEqual([[[2], false]]);
	});

	it("reads what Read text has kept of them", async () => {
		expect(await read(pdf("", ""), 1, "Kept\nwords.")).toEqual({
			said: ["Kept words.", "Kept words."],
			passed: [],
		});
	});

	it("says nothing of a document that is all words", async () => {
		expect((await read(pdf("One.", "Two."), 1)).passed).toEqual([]);
	});
});
