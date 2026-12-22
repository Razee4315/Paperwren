import { describe, expect, it } from "vitest";
import { placeText, wrapLine } from "../lineWrap";

/** Every letter a hundredth of the page wide. */
const measure = (text: string) => [...text].length / 100;
const LONG = "I accept the offer and will start on Monday the fifth of January";

describe("wrapLine", () => {
	it("leaves a line that fits as it is", () => {
		expect(wrapLine("two  words ", 0.5, measure)).toEqual(["two  words "]);
	});
	it("breaks between words and loses none", () => {
		const lines = wrapLine(LONG, 0.3, measure);
		expect(lines.join(" ")).toBe(LONG);
		for (const line of lines) expect(measure(line)).toBeLessThanOrEqual(0.3);
	});
	it("breaks a word longer than a line", () => {
		expect(wrapLine("ab abcdefghij", 0.04, measure)).toEqual([
			"ab",
			"abcd",
			"efgh",
			"ij",
		]);
	});
});

describe("placeText", () => {
	it("takes the whole width before it runs off the foot", () => {
		const long = Array(60).fill(LONG).join(" ");
		const at = placeText(long, { x: 0.6, y: 0.8 }, 0.02, 0.06, measure);
		expect(at.x).toBeCloseTo(0.02);
		expect(at.h).toBeLessThanOrEqual(1);
		expect(at.y + at.h).toBeLessThanOrEqual(1);
		expect(at.lines.join(" ")).toBe(long);
	});
	it("keeps short text where it was put", () => {
		const at = placeText("Anna", { x: 0.5, y: 0.5 }, 0.02, 0.06, measure);
		expect(at).toEqual({ x: 0.5, y: 0.5, w: 0.06, h: 0.02, lines: ["Anna"] });
	});
	it("wraps long text at the page's edge", () => {
		const at = placeText(LONG, { x: 0.5, y: 0.5 }, 0.02, 0.06, measure);
		expect(at.x).toBe(0.5);
		expect(at.lines).toHaveLength(2);
		expect(at.x + at.w).toBeLessThanOrEqual(0.98);
		expect(at.lines.join(" ")).toBe(LONG);
	});
	it("moves in from the edge, and up from the foot", () => {
		const at = placeText(LONG, { x: 0.95, y: 0.99 }, 0.02, 0.06, measure);
		expect(at.x).toBeCloseTo(0.58);
		expect(at.y + at.h).toBeLessThanOrEqual(1);
		expect(at.lines.join(" ")).toBe(LONG);
	});
});
