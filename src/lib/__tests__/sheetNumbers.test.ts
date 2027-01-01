import { describe, expect, it } from "vitest";
import {
	type DecimalMark,
	NUMERIC,
	decimalMarks,
	readNumber,
} from "../sheetNumbers";

describe("readNumber", () => {
	// What is shown, the decimal mark of its column where known, and what
	// it is worth: null when it is no number.
	const CASES: Array<
		[string, DecimalMark | undefined, number | null | "unclear"]
	> = [
		// One reading only, whatever the column says.
		["12,50", undefined, 12.5],
		["7.5", undefined, 7.5],
		["1.234,50", undefined, 1234.5],
		["1,234.50", undefined, 1234.5],
		["1,234,567", undefined, 1234567],
		["12,34,567.50", undefined, 1234567.5],
		["0,123", undefined, 0.123],
		["1234,567", undefined, 1234.567],
		[".5", undefined, 0.5],
		["5.", undefined, 5],
		["0012", undefined, 12],
		// Two readings: the column decides, or nobody does.
		["1,234", undefined, "unclear"],
		["1,234", ".", 1234],
		["1,234", ",", 1.234],
		["1.234", undefined, "unclear"],
		["1.234", ".", 1.234],
		["1.234", ",", 1234],
		// Points between thousands are also how an address looks.
		["1.234.567", ",", 1234567],
		["1.234.567", ".", null],
		["192.168.1.1", undefined, null],
		["05.03.2026", ",", null],
		["1.2.3", undefined, null],
		["1,2,3", undefined, null],
		// Spaces and apostrophes between thousands.
		["1 234,50", undefined, 1234.5],
		["1\u202f234\u202f567,5", undefined, 1234567.5],
		["1\u00a0234", undefined, 1234],
		["1 234,500", undefined, 1234.5],
		["1'234.50", undefined, 1234.5],
		["1’234’567", undefined, 1234567],
		["12 50", undefined, null],
		// Currencies, signs and percent, on either side.
		["$1.50", undefined, 1.5],
		["€ 12,50", undefined, 12.5],
		["12,50 €", undefined, 12.5],
		["R$ 1.234,56", undefined, 1234.56],
		["CHF 1'234.50", undefined, 1234.5],
		["1.234,50 TL", undefined, 1234.5],
		["-3", undefined, -3],
		["\u221212,50", undefined, -12.5],
		["12,50-", undefined, -12.5],
		["€ -12,50", undefined, -12.5],
		["-€12.50", undefined, -12.5],
		["(4.25)", undefined, -4.25],
		["50%", undefined, 0.5],
		["12,5 %", undefined, 0.125],
		["%12,5", undefined, 0.125],
		// Arabic and Persian digits, with their own marks.
		["١٬٢٣٤٫٥٠", undefined, 1234.5],
		["۱۲۳", undefined, 123],
		["٥٠٪", undefined, 0.5],
		// Not numbers.
		["", undefined, null],
		["n/a", undefined, null],
		[".", undefined, null],
		["2026-03-05", undefined, null],
		["12:30", undefined, null],
		["--5", undefined, null],
		["A12", undefined, null],
	];
	it.each(CASES)("reads %j, decimal mark %j, as %j", (text, mark, worth) => {
		expect(readNumber(text, mark)).toBe(worth);
	});

	it("sets what it can read to the right, as before and more", () => {
		for (const text of ["12", "1,234.50", "$1.50", "(4.25)", "50%", "1.2.3"])
			expect(NUMERIC.test(text)).toBe(true);
		for (const text of ["12,50 €", "1 234,50", "−3", "١٢"])
			expect(NUMERIC.test(text)).toBe(true);
		for (const text of ["", "abc", "2026-03-05", "12 50", "Q1 2026"])
			expect(NUMERIC.test(text)).toBe(false);
	});
});

describe("decimalMarks", () => {
	const marks = (rows: string[][], separator?: string) =>
		decimalMarks(
			rows.flatMap((row, r) =>
				row.map((value, c): [number, number, { value: string }] => [
					r,
					c,
					{ value },
				]),
			),
			rows[0].length,
			separator,
		);

	it("goes by the column's own numbers first", () => {
		expect(
			marks([
				["12,50", "1.5"],
				["1.234", "1,234"],
			]),
		).toEqual([",", "."]);
	});

	it("then by what the other columns agree on", () => {
		expect(
			marks([
				["1.234", "12,50", "Rent"],
				["5.678", "7,50", "Food"],
			]),
		).toEqual([",", ",", ","]);
		// A file with semicolons and decimal points keeps its points.
		expect(marks([["1.234", "12.50"]], ";")).toEqual([".", "."]);
	});

	it("then by how the file parts its columns", () => {
		expect(marks([["1.234"]], ";")).toEqual([","]);
		// As an English file always was read.
		expect(marks([["1,234"], ["999"]], ",")).toEqual(["."]);
	});

	it("says nothing when nothing tells", () => {
		expect(marks([["1,234"], ["999"]], "\t")).toEqual([undefined]);
		expect(marks([["1,234"]])).toEqual([undefined]);
	});

	it("is not misled by dates, addresses or one odd value", () => {
		expect(marks([["05.03.2026", "1,234"]], ",")).toEqual([".", "."]);
		expect(marks([["192.168.100.200", "1,234"]], ",")).toEqual([".", "."]);
		const column = [...Array(30).fill(["12.50"]), ["12,50"], ["1,234"]];
		expect(marks(column, "\t")).toEqual(["."]);
	});
});
