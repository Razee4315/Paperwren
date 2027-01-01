// @vitest-environment jsdom
import type { ReadLine } from "@/lib/ocr";
import { describe, expect, it } from "vitest";
import { scanHits } from "./scans";

const word = (text: string, x: number, w: number) => ({
	text,
	x,
	y: 0.1,
	w,
	h: 0.02,
	rtl: false,
});
const line: ReadLine = {
	text: "The harbour lights",
	words: [
		word("The", 0.1, 0.05),
		word("harbour", 0.2, 0.1),
		word("lights", 0.4, 0.1),
	],
	x: 0.1,
	y: 0.1,
	w: 0.4,
	h: 0.02,
	opens: true,
};
const any = { matchCase: false, wholeWords: false };

describe("matches in the words read from a scan", () => {
	it("are boxed round the words they touch", () => {
		const [hit] = scanHits([line], 3, "HARBOUR", any);
		expect(hit.page).toBe(3);
		expect(hit.box.x).toBeCloseTo(0.2);
		expect(hit.box.w).toBeCloseTo(0.1);
	});

	it("can run over two words", () => {
		const [hit] = scanHits([line], 1, "our lig", any);
		expect(hit.box.x).toBeCloseTo(0.2);
		expect(hit.box.w).toBeCloseTo(0.3);
	});

	it("keep to the search options", () => {
		expect(scanHits([line], 1, "harb", any)).toHaveLength(1);
		expect(
			scanHits([line], 1, "harb", { matchCase: false, wholeWords: true }),
		).toEqual([]);
		expect(
			scanHits([line], 1, "Harbour", { matchCase: true, wholeWords: false }),
		).toEqual([]);
	});
});
