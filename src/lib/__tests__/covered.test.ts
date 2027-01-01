import { describe, expect, it } from "vitest";
import { blackoutsByPage, isCovered } from "../covered";
import type { Markup } from "../pdfMarkup";

const box = {
	kind: "blackout",
	page: 0,
	x: 0.2,
	y: 0.2,
	w: 0.3,
	h: 0.1,
} as const;
const highlight = (y: number, h = 0.02): Markup => ({
	kind: "highlight",
	page: 0,
	color: "#ffd93b",
	text: "words",
	boxes: [{ x: 0.1, y, w: 0.3, h }],
});
const note = (x: number, y: number): Markup => ({
	kind: "note",
	page: 0,
	x,
	y,
	text: "A note",
});

describe("isCovered", () => {
	it("covers words a box lies on, in part or whole", () => {
		expect(isCovered(highlight(0.22), [box])).toBe(true);
		expect(isCovered(highlight(0.195), [box])).toBe(true);
	});

	it("leaves the line above, which the box only grazes", () => {
		expect(isCovered(highlight(0.183), [box])).toBe(false);
		expect(isCovered(highlight(0.1), [box])).toBe(false);
	});

	it("covers a note by where it is put, and a text box by any of it", () => {
		expect(isCovered(note(0.3, 0.25), [box])).toBe(true);
		expect(isCovered(note(0.52, 0.25), [box])).toBe(false);
		const text: Markup = {
			kind: "text",
			page: 0,
			x: 0.45,
			y: 0.28,
			w: 0.4,
			h: 0.05,
			size: 14,
			text: "typed",
			color: "#111111",
		};
		expect(isCovered(text, [box])).toBe(true);
		expect(isCovered({ ...text, y: 0.31 }, [box])).toBe(false);
	});

	it("covers ink and measurements that cross it, and no other box", () => {
		const points: Array<[number, number]> = [
			[0.1, 0.25],
			[0.9, 0.25],
		];
		const ink: Markup = {
			kind: "ink",
			page: 0,
			points,
			color: "#111111",
			width: 2,
		};
		expect(isCovered(ink, [box])).toBe(true);
		expect(isCovered(ink, [])).toBe(false);
		const line: Markup = { kind: "measure", page: 0, points, color: "#111111" };
		expect(isCovered(line, [box])).toBe(true);
		// Only its words, written over the line, reach into the box.
		const below: Markup = {
			...line,
			points: [
				[0.3, 0.32],
				[0.5, 0.32],
			],
		};
		expect(isCovered(below, [box])).toBe(true);
		expect(isCovered(box, [box])).toBe(false);
	});
});

it("lists the black boxes of each page", () => {
	const other = { ...box, page: 3 };
	const pages = blackoutsByPage([box, highlight(0.5), other, { ...box, x: 0 }]);
	expect([...pages.keys()]).toEqual([0, 3]);
	expect(pages.get(0)).toHaveLength(2);
	expect(pages.get(3)).toEqual([other]);
});
