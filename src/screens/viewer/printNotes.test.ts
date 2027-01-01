// @vitest-environment jsdom
import type { DocMark } from "@/lib/docMarks";
import { describe, expect, it } from "vitest";
import { notesSheet, notesToPrint } from "./printNotes";

const at = { createdAt: 1, color: "#ffd93b" };
const box = { x: 0.1, y: 0.2, w: 0.5, h: 0.02 };
const note = (id: string, page: number, y: number, text: string): DocMark => ({
	...at,
	id,
	page,
	kind: "note",
	x: 0.5,
	y,
	text,
});
const highlight = (id: string, text: string, words?: string): DocMark => ({
	...at,
	id,
	page: 0,
	kind: "highlight",
	boxes: [box, { ...box, y: 0.23, w: 0.2 }],
	text,
	note: words,
});

describe("notes on paper", () => {
	it("are numbered as they are read, for the pages printed", () => {
		const marks = [
			note("c", 2, 0.1, "Third page"),
			note("b", 0, 0.9, "Foot of the first"),
			highlight("a", "the  rent", " Ask about it "),
			highlight("d", "no note here"),
			note("e", 0, 0.5, "  "),
		];
		expect(notesToPrint(marks, 0, 2)).toMatchObject([
			{ number: 1, page: 0, words: "Ask about it", quote: "the rent" },
			{ number: 2, page: 0, words: "Foot of the first" },
			{ number: 3, page: 2, words: "Third page" },
		]);
		expect(notesToPrint(marks, 2, 2)).toMatchObject([{ number: 1, page: 2 }]);
	});

	it("point at the end of the words, in their own direction", () => {
		const [english] = notesToPrint([highlight("a", "rent", "x")], 0, 0);
		const [arabic] = notesToPrint([highlight("a", "الإيجار", "x")], 0, 0);
		expect(english.x).toBeCloseTo(0.3);
		expect(arabic.x).toBeCloseTo(0.1);
	});

	it("do not say what a black box hides", () => {
		const black = {
			id: "z",
			createdAt: 2,
			page: 0,
			kind: "blackout",
			x: 0,
			y: 0.19,
			w: 1,
			h: 0.04,
		} as unknown as DocMark;
		const [kept, ...rest] = notesToPrint(
			[
				black,
				highlight("a", "12 345 678", "His number"),
				note("b", 0, 0.2, "x"),
			],
			0,
			0,
		);
		expect(kept).toMatchObject({ words: "His number", quote: "█████" });
		expect(rest).toEqual([]);
	});

	it("are listed with their page, each in its own direction", () => {
		const sheet = notesSheet(
			notesToPrint(
				[highlight("a", "the rent", "One\nTwo"), note("b", 1, 0.1, "ملاحظة")],
				0,
				1,
			),
			(index) => ["iv", "v"][index],
		);
		expect(sheet.textContent).toContain("Page iv");
		expect(sheet.textContent).toContain("Page v");
		expect(
			[...sheet.querySelectorAll("p[dir]")].map((p) => [
				p.textContent,
				(p as HTMLElement).dir,
			]),
		).toEqual([
			["the rent", "ltr"],
			["One", "ltr"],
			["Two", "ltr"],
			["ملاحظة", "rtl"],
		]);
	});
});
