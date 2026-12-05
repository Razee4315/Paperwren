import { describe, expect, it } from "vitest";
import * as XLSX from "xlsx";
import { delimitedRowsNeeded, guessSeparator, scanDelimited } from "../csvCut";
import { parseWorkbook } from "../workbookModel";

/** Where the real parser puts the first cell over `budget`, counting
 * cells in reading order and only columns below `maxCols`. */
function trueCutRow(text: string, budget: number, maxCols = 500) {
	const wb = XLSX.read(text, { type: "string", cellStyles: true });
	const ws = wb.Sheets[wb.SheetNames[0]];
	let n = 0;
	for (const key of Object.keys(ws)) {
		if (key.startsWith("!")) continue;
		const { r, c } = XLSX.utils.decode_cell(key);
		if (c >= maxCols) continue;
		n++;
		if (n > budget) return r;
	}
	return undefined;
}

const lines = (n: number, make: (r: number) => string, eol = "\n") =>
	`${Array.from({ length: n }, (_, r) => make(r)).join(eol)}${eol}`;

const shapes: Record<string, string> = {
	plain: lines(400, (r) => `a${r},b${r},c${r}`),
	crlf: lines(400, (r) => `${r},${r + 1},x`, "\r\n"),
	loneCr: lines(400, (r) => `${r},y,z`, "\r"),
	quoted: lines(400, (r) =>
		[`"a, ${r}"`, "", `"line\nbreak"`, '""', " ", `"q""x"`, `${r}`].join(","),
	),
	ragged: lines(400, (r) =>
		Array.from({ length: (r % 7) + 1 }, (_, c) => (c % 3 ? `v${c}` : "")).join(
			",",
		),
	),
	semicolons: lines(400, (r) => `a${r};b;c;d`),
	tabs: lines(400, (r) => `a${r}\tb\tc`),
	strayQuote: lines(400, (r) => `5" pipe,${r},"x"`),
};

describe("early cut for delimited text", () => {
	it("guesses the separator the way SheetJS does", () => {
		expect(guessSeparator("a,b,c\n1,2,3")).toBe(0x2c);
		expect(guessSeparator("a;b;c\n1;2;3")).toBe(0x3b);
		expect(guessSeparator("a\tb\tc")).toBe(0x09);
		expect(guessSeparator("a|b|c")).toBe(0x7c);
		expect(guessSeparator("no separators")).toBe(0x2c);
		// Equal counts: comma wins over tab, as in SheetJS's weights.
		expect(guessSeparator("a,b\tc")).toBe(0x2c);
		// Separators inside quotes do not count.
		expect(guessSeparator('"a,b,c,d";x;y')).toBe(0x3b);
	});

	for (const [name, text] of Object.entries(shapes)) {
		it(`finds the same cut row as the parser (${name})`, () => {
			const sep = guessSeparator(text);
			for (const budget of [1, 50, 333, 700]) {
				const scan = scanDelimited(text, sep, budget, 500, 1_000_000);
				expect(scan.cutRow, `budget ${budget}`).toBe(trueCutRow(text, budget));
			}
		});
	}

	it("counts only the columns the grid keeps", () => {
		const wide = lines(10, (r) =>
			Array.from({ length: 30 }, (_, c) => `${r}:${c}`).join(","),
		);
		const scan = scanDelimited(wide, 0x2c, 45, 20, 1_000_000);
		expect(scan.cutRow).toBe(trueCutRow(wide, 45, 20));
		expect(scan.cutRow).toBe(2);
	});

	it("needs every row when the budget is never reached", () => {
		expect(
			delimitedRowsNeeded(XLSX, shapes.plain, 10_000, 500, 1_000_000),
		).toBeUndefined();
	});

	it("leaves a sep= line to the parser", () => {
		const text = `sep=;\n${lines(2_000, (r) => `a${r};b;c`)}`;
		expect(delimitedRowsNeeded(XLSX, text, 100, 500, 1_000_000)).toBe(
			undefined,
		);
	});

	it("trusts no scan the parser disagrees with", () => {
		// HTML is not read as delimited text by SheetJS.
		const html = `<table>${lines(3_000, (r) => `<tr><td>${r},a,b</td></tr>`)}</table>`;
		expect(
			delimitedRowsNeeded(XLSX, html, 500, 500, 1_000_000),
		).toBeUndefined();
	});

	it("gives the parser the rows up to and including the cut row", () => {
		// Four cells a row: cell 1,001 is the first of row 250.
		const text = lines(5_000, (r) => `${r},a,b,c`);
		expect(trueCutRow(text, 1_000)).toBe(250);
		expect(delimitedRowsNeeded(XLSX, text, 1_000, 500, 1_000_000)).toBe(251);
	});

	it("shows the same sheet as a full parse of a big CSV", () => {
		// 41,000 rows of 10 numbers: the 400,000-cell budget ends at row
		// 40,000, so the grid shows the same 40,000 rows either way.
		const text = lines(41_000, (r) =>
			Array.from({ length: 10 }, (_, c) => String(r * 10 + c)).join(","),
		);
		const full = {
			...XLSX,
			read: (d: unknown, o: XLSX.ParsingOptions) =>
				XLSX.read(d, { ...o, sheetRows: undefined }),
		} as typeof XLSX;
		const cut = parseWorkbook(XLSX, text);
		const whole = parseWorkbook(full, text);
		expect(cut).toEqual(whole);
		if (!cut.ok) throw new Error("parse failed");
		expect(cut.sheets[0].limit).toEqual({ rows: 40_000 });
	}, 60_000);
});
