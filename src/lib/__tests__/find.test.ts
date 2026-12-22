import { describe, expect, it } from "vitest";
import { folded, matches, matchesIn, sidewaysTo } from "../find";

describe("matchesIn", () => {
	it("ignores case unless asked", () => {
		expect(matchesIn("Report and REPORT", "report")).toEqual([0, 11]);
		expect(
			matchesIn("Report and REPORT", "REPORT", {
				matchCase: true,
				wholeWords: false,
			}),
		).toEqual([11]);
	});

	it("finds whole words only when asked", () => {
		const words = { matchCase: false, wholeWords: true };
		expect(matchesIn("cat category cat.", "cat")).toEqual([0, 4, 13]);
		expect(matchesIn("cat category cat.", "cat", words)).toEqual([0, 13]);
		// Letters of any script make a word.
		expect(matchesIn("قلمدان قلم", "قلم", words)).toEqual([7]);
		// A partial match is passed over, and the next one still found.
		expect(matchesIn("aaa a", "a", words)).toEqual([4]);
	});

	it("does not let matches overlap, and stops at the limit", () => {
		expect(matchesIn("aaaa", "aa")).toEqual([0, 2]);
		expect(matchesIn("a a a", "a", undefined, 2)).toEqual([0, 2]);
		expect(matchesIn("anything", "")).toEqual([]);
	});

	it("keeps offsets right when lower-casing changes a letter's length", () => {
		// "İ" lower-cases to two characters; it is folded to "i" instead,
		// so offsets still point into the text.
		expect(matchesIn("İstanbul x", "x")).toEqual([9]);
		expect(matches("Sheet total", "TOTAL")).toBe(true);
	});

	it("stays case-insensitive in a line that holds an İ", () => {
		const line = "Hello from İzmir and Hello again.";
		expect(matchesIn(line, "hello")).toEqual([0, 21]);
		expect(matchesIn(line, "HELLO")).toEqual([0, 21]);
		expect(matchesIn(line, "izmir")).toEqual([11]);
		expect(matchesIn(line, "İZMİR")).toEqual([11]);
		expect(line.slice(11, 16)).toBe("İzmir");
		expect(
			matchesIn(line, "izmir", { matchCase: false, wholeWords: true }),
		).toEqual([11]);
		// Matching case still tells them apart.
		expect(
			matchesIn(line, "izmir", { matchCase: true, wholeWords: false }),
		).toEqual([]);
	});
});

describe("folded", () => {
	it("never changes the text's length", () => {
		for (const text of ["İSTANBUL", "aİb", "ΟΔΟΣ", "Straße", "ǅ", "𐐀x"]) {
			expect(folded(text)).toHaveLength(text.length);
		}
		expect(folded("İSTANBUL")).toBe("istanbul");
		expect(folded("aİb İ")).toBe("aib i");
	});

	it("changes the length of no character at all", () => {
		// The one character whose lower case is longer is U+0130; if
		// Unicode adds another, this says so.
		for (let cp = 0; cp <= 0x10ffff; cp++) {
			if (cp >= 0xd800 && cp <= 0xdfff) continue;
			const c = String.fromCodePoint(cp);
			if (folded(c).length !== c.length) throw new Error(cp.toString(16));
		}
	});
});

describe("sidewaysTo", () => {
	it("leaves the page where it is when the match can be seen", () => {
		expect(sidewaysTo(0, 100, 60, 375)).toBe(0);
		expect(sidewaysTo(200, 300, 60, 375)).toBe(200);
	});

	it("puts a match past either edge in the middle", () => {
		// Where pdf.js left it: 400 px in, on a screen of 375.
		expect(sidewaysTo(0, 400, 75, 375)).toBe(250);
		expect(sidewaysTo(500, 200, 75, 375)).toBe(50);
		// Half cut off by the edge counts as past it.
		expect(sidewaysTo(0, 340, 75, 375)).toBe(190);
	});

	it("never goes before the page, and shows a long match from its start", () => {
		expect(sidewaysTo(300, 20, 40, 375)).toBe(0);
		expect(sidewaysTo(0, 400, 600, 375)).toBe(384);
	});
});
