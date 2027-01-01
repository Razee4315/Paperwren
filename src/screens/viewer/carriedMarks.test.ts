// @vitest-environment jsdom
import type { DocMark } from "@/lib/docMarks";
import type { PDFDocumentProxy } from "pdfjs-dist";
import { describe, expect, it } from "vitest";
import {
	type KeptMarks,
	type Likeness,
	bringMarks,
	keepMarks,
	lettersOf,
	samePage,
	unlike,
} from "./carriedMarks";

/** A PDF whose pages have these lines, 20 points apart. */
const pdf = (...pages: string[][]) =>
	({
		numPages: pages.length,
		getPage: async (n: number) => ({
			getViewport: () => ({
				width: 600,
				height: 800,
				transform: [1, 0, 0, -1, 0, 800],
			}),
			getTextContent: async () => ({
				items: pages[n - 1].map((str, i) => ({
					str,
					width: str.length * 6,
					transform: [12, 0, 0, 12, 60, 700 - i * 20],
					dir: "ltr",
					hasEOL: true,
				})),
			}),
		}),
	}) as unknown as PDFDocumentProxy;

const mark = (id: string, page: number, text: string, row: number) =>
	({
		id,
		createdAt: 1,
		page,
		kind: "highlight",
		color: "#8ee06e",
		text,
		boxes: [{ x: 0.1, y: (90 + row * 20) / 800, w: 0.2, h: 0.016 }],
	}) as DocMark;

const PAGE = [
	"Rent is due on the first day.",
	"The rent is paid by transfer.",
	"Notice is sixty days in writing.",
];
const old = pdf(PAGE, ["Another page with other words."]);

async function carried(next: PDFDocumentProxy, marks: DocMark[]) {
	const kept = await keepMarks(old, "old", {
		list: marks,
		note: "About it",
		scales: {},
	});
	if (!kept) throw new Error("nothing kept");
	return bringMarks(next, kept, { list: [], note: "" });
}
const places = (marks: DocMark[]) =>
	marks.map((m) => [
		m.id,
		m.page,
		"boxes" in m ? Math.round((m.boxes[0].y * 800 - 90) / 20) : null,
	]);

describe("marks in a new version of a file", () => {
	it("compares words without what saving again changes", () => {
		expect(lettersOf("an exam-\nple of\u00a0ﬁre").letters).toBe(
			"anexampleoffire",
		);
		const { letters, at } = lettersOf("ﬁ x");
		expect([letters, at]).toEqual(["fix", [0, 0, 2]]);
	});

	it("go where their words are now, on that page or a later one", async () => {
		const marks = [mark("a", 0, "sixty days", 2), mark("b", 0, "rent", 1)];
		const same = await carried(pdf(PAGE, ["Else."]), marks);
		expect(places(same.marks)).toEqual([
			["a", 0, 2],
			["b", 0, 1],
		]);
		expect(same).toMatchObject({ note: "About it", total: 3 });
		const moved = await carried(
			pdf(["A new first page."], ["One line more.", ...PAGE]),
			marks,
		);
		expect(places(moved.marks)).toEqual([
			["a", 1, 3],
			["b", 1, 2],
		]);
	});

	it("are left behind where the words are gone, or are others", async () => {
		const marks = [mark("a", 0, "sixty days", 2), mark("b", 0, "rent", 1)];
		const next = await carried(
			pdf([
				"Notice is ninety days in writing.",
				"Nobody has to rent the garden too.",
			]),
			marks,
		);
		// "rent" is there, but not where anything beside it was.
		expect(next).toMatchObject({ marks: [], note: "", total: 3 });
	});

	it("already there are not brought twice", async () => {
		const marks = [mark("a", 0, "sixty days", 2)];
		const kept = (await keepMarks(old, "old", {
			list: marks,
			note: "About it",
			scales: {},
		})) as KeptMarks;
		expect(
			await bringMarks(old, kept, { list: marks, note: "Mine" }),
		).toMatchObject({ marks: [], total: 0 });
	});

	it("keep nothing of a file with no marks", async () => {
		expect(
			await keepMarks(old, "old", { list: [], note: " ", scales: {} }),
		).toBeNull();
	});
});

describe("whether a drawing still belongs", () => {
	/** A page with lines of text at these heights, out of 100. */
	const page = (...lines: number[]): Likeness => {
		const ink = new Uint8Array(100 * 100);
		for (const y of lines) ink.fill(200, y * 100 + 10, y * 100 + 90);
		return { width: 100, height: 100, ink };
	};
	const at = (y: number) => ({ x: 0.4, y, w: 0.2, h: 0.02 });
	it("is asked of the page around it", () => {
		const before = page(10, 14, 18, 60, 64);
		expect(unlike(before, before)).toBe(0);
		expect(samePage(before, page(10, 14, 18, 62, 66), at(0.12), true)).toBe(
			true,
		);
		expect(samePage(before, page(12, 16, 20, 60, 64), at(0.12), true)).toBe(
			false,
		);
	});
	it("is asked of the whole page where nothing is near, or it moved", () => {
		const before = page(10, 14, 18);
		expect(unlike(before, before, at(0.8))).toBeNull();
		expect(samePage(before, before, at(0.8), true)).toBe(true);
		expect(samePage(before, page(40, 44, 48), at(0.8), true)).toBe(false);
		expect(samePage(before, page(10, 14, 18, 60), at(0.12), false)).toBe(false);
	});
});
