// @vitest-environment node
import { describe, expect, it } from "vitest";
import {
	type ReadLine,
	cleanPage,
	hasOwnText,
	isOcrLanguages,
	leaningLines,
	selectedLanguages,
	wordsOfTable,
} from "../ocr";

describe("OCR languages", () => {
	it("keeps language priority and never loads the same model twice", () => {
		expect(selectedLanguages("ur", "en")).toBe("ur+en");
		expect(selectedLanguages("en", "ur")).toBe("en+ur");
		expect(selectedLanguages("ur", "ur")).toBe("ur");
		expect(selectedLanguages("ur", "")).toBe("ur");
	});
	it("allows one or two distinct bundled language codes", () => {
		for (const valid of ["en", "fr+zh", "ur+ar"])
			expect(isOcrLanguages(valid)).toBe(true);
		for (const invalid of [
			"en+en",
			"it",
			"en+it",
			"fr+",
			"en+fr+zh",
			"constructor",
			"__proto__",
			"",
			null,
			{},
		])
			expect(isOcrLanguages(invalid)).toBe(false);
	});
});

const row = (
	level: number,
	box: [number, number, number, number],
	conf: number,
	text: string,
) => [level, 1, 1, 1, 1, 1, ...box, conf, text].join("\t");

describe("wordsOfTable", () => {
	it("gives each word its line's height, as fractions of the picture", () => {
		const table = [
			row(4, [100, 200, 300, 40], -1, ""),
			row(5, [100, 210, 100, 25], 96, "Hello"),
			row(5, [220, 200, 180, 40], 91, "world"),
		].join("\n");
		expect(wordsOfTable(table, 1000, 2000)).toEqual([
			{ text: "Hello", x: 0.1, y: 0.1, w: 0.1, h: 0.02, rtl: false, sure: 96 },
			{
				text: "world",
				x: 0.22,
				y: 0.1,
				w: 0.18,
				h: 0.02,
				rtl: false,
				sure: 91,
			},
		]);
	});

	it("marks right-to-left words", () => {
		const table = [
			row(4, [0, 0, 100, 10], -1, ""),
			row(5, [0, 0, 50, 10], 90, "کتاب"),
			row(5, [60, 0, 40, 10], 90, "2026"),
		].join("\n");
		expect(wordsOfTable(table, 100, 100).map((w) => w.rtl)).toEqual([
			true,
			false,
		]);
	});

	it("leaves out guesses, blanks and broken rows", () => {
		const table = [
			row(4, [0, 0, 100, 10], -1, ""),
			row(5, [0, 0, 50, 10], 12, "smudge"),
			row(5, [0, 0, 50, 10], 95, "   "),
			"not a row",
			"",
		].join("\n");
		expect(wordsOfTable(table, 100, 100)).toEqual([]);
	});
});

describe("leaningLines", () => {
	const word = { text: "Total", rtl: false, sure: 90 };
	const box = { x: 0.65, y: 0.15, w: 0.2, h: 0.1 };
	const lines: ReadLine[] = [
		{ text: "Total", opens: true, ...box, words: [{ ...word, ...box }] },
	];

	it("puts words read from a copy on its side back on the page", () => {
		// A page of 100 by 200 read as 200 by 100, a quarter turned
		// clockwise: 150 across and 20 down there is 20 and 50 here.
		const [line] = leaningLines(
			lines,
			90,
			{ width: 200, height: 100 },
			{ width: 100, height: 200 },
		);
		for (const placed of [line, line.words[0]]) {
			expect(placed.x + placed.w / 2).toBeCloseTo(0.2);
			expect(placed.y + placed.h / 2).toBeCloseTo(0.25);
			// 40 long and 10 tall, whichever way it lies.
			expect(placed.w).toBeCloseTo(0.4);
			expect(placed.h).toBeCloseTo(0.05);
			expect(placed.angle).toBe(-90);
		}
	});

	it("leaves the words of a level page alone", () => {
		const size = { width: 100, height: 200 };
		expect(leaningLines(lines, 0, size, size)).toBe(lines);
	});
});

describe("hasOwnText", () => {
	it("does not count the short line the scanner prints", () => {
		expect(hasOwnText([{ str: "Scanned with Paperwren" }])).toBe(false);
		expect(hasOwnText([])).toBe(false);
	});

	it("counts a page of text", () => {
		expect(hasOwnText([{ str: "word ".repeat(20) }, {}])).toBe(true);
	});
});

describe("cleanPage", () => {
	/** A page darkening from left to right, with one dark stroke. */
	function shaded(width: number, height: number, strokeAt: number) {
		const rgba = new Uint8ClampedArray(width * height * 4);
		for (let y = 0; y < height; y++)
			for (let x = 0; x < width; x++) {
				const paper = 220 - (x / width) * 110;
				const ink = Math.abs(x - strokeAt) < 2 ? 0.3 : 1;
				const i = (y * width + x) * 4;
				rgba.fill(paper * ink, i, i + 3);
				rgba[i + 3] = 255;
			}
		return rgba;
	}

	it("lifts the shading off the paper and keeps the ink dark", () => {
		const [width, height] = [240, 60];
		const rgba = shaded(width, height, 180);
		const at = (x: number) => rgba[(30 * width + x) * 4];
		cleanPage(rgba, width, height);
		expect(Math.abs(at(40) - at(140))).toBeLessThan(40);
		expect(at(140)).toBeGreaterThan(200);
		expect(at(180)).toBeLessThan(80);
	});

	it("leaves a blank page blank", () => {
		const rgba = new Uint8ClampedArray(40 * 40 * 4).fill(200);
		cleanPage(rgba, 40, 40);
		expect(new Set(rgba.filter((_, i) => i % 4 === 0)).size).toBe(1);
	});
});
