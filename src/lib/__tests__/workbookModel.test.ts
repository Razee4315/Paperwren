import { strToU8, zipSync } from "fflate";
import { describe, expect, it } from "vitest";
import * as XLSX from "xlsx";
import { readOdsMeta } from "../odsMeta";
import { NUMERIC } from "../sheetNumbers";
import {
	MAX_MERGE_EXPANSION,
	type ParseResult,
	formatColor,
	parseWorkbook,
} from "../workbookModel";

function parseAoa(
	rows: unknown[][],
	opts?: { merges?: XLSX.Range[]; cols?: { wpx: number }[] },
) {
	const wb = XLSX.utils.book_new();
	const ws = XLSX.utils.aoa_to_sheet(rows);
	if (opts?.merges) ws["!merges"] = opts.merges;
	if (opts?.cols) ws["!cols"] = opts.cols;
	XLSX.utils.book_append_sheet(wb, ws, "S1");
	return parseWorkbookDirect(wb);
}

/** Run parseWorkbook against an in-memory workbook without round-
 * tripping through a file write. */
function parseWorkbookDirect(wb: XLSX.WorkBook): ParseResult {
	// Reuse the module's parser by stubbing read: parseWorkbook takes
	// the API object; wrap read to return our workbook.
	const stubbed = {
		...XLSX,
		read: () => wb,
	};
	return parseWorkbook(stubbed as typeof XLSX, new ArrayBuffer(0));
}

describe("parseWorkbook (worker model, audit XLS-05)", () => {
	it("keeps finite workbook numbers apart from text, dates and rendered values", () => {
		const wb = XLSX.utils.book_new();
		XLSX.utils.book_append_sheet(
			wb,
			{
				"!ref": "A1:G1",
				A1: { t: "n", v: 1.4, w: "1" },
				B1: { t: "n", v: 0.25, w: "25%", f: "1/4" },
				C1: { t: "n", v: 1234.5, w: "1.234,50 €" },
				D1: { t: "s", v: "00123" },
				E1: { t: "n", v: 45292, w: "2024", z: "yyyy" },
				F1: { t: "n", f: "A1+B1", w: "7" },
				G1: { t: "b", v: true },
			},
			"S",
		);
		const result = parseWorkbookDirect(wb);
		if (!result.ok) throw new Error("parse failed");
		const sheet = result.sheets[0];
		expect(sheet.typed).toBe(true);
		expect(sheet.cells.map(([, , cell]) => cell.number)).toEqual([
			1.4,
			0.25,
			1234.5,
			undefined,
			undefined,
			undefined,
			undefined,
		]);
		expect(sheet.cells[5][2].noCachedResult).toBe(true);
		expect(sheet.cells[2][2].value).toBe("1.234,50 €");
	});

	it("emits sparse triples, not one entry per coordinate", () => {
		const result = parseAoa([
			["A1", "B1"],
			["A2", null],
		]);
		expect(result.ok).toBe(true);
		if (!result.ok) return;
		const sheet = result.sheets[0];
		expect(sheet.rows).toBe(2);
		expect(sheet.cols).toBe(2);
		// Three populated cells only.
		expect(sheet.cells).toHaveLength(3);
		expect(sheet.cells[0]).toEqual([0, 0, { value: "A1" }]);
	});

	it("reads authored column widths", () => {
		const result = parseAoa([["x"]], { cols: [{ wpx: 140 }] });
		if (!result.ok) throw new Error("parse failed");
		expect(result.sheets[0].widths).toEqual([140]);
	});

	it("handles an empty worksheet as a 1x1 sheet with no cells", () => {
		const wb = XLSX.utils.book_new();
		const ws = XLSX.utils.aoa_to_sheet([[]]);
		wb.SheetNames = [];
		wb.Sheets = {};
		XLSX.utils.book_append_sheet(wb, ws, "Blank");
		const result = parseWorkbookDirect(wb);
		if (!result.ok) throw new Error("parse failed");
		// The sheet exists but carries no cells; the viewer decides the
		// empty-vs-ready policy from the workbook structure.
		expect(result.sheets[0].cells).toHaveLength(0);
	});

	it("suppresses covered merge cells but keeps the anchor", () => {
		const result = parseAoa(
			[
				["Title", "", "", ""],
				["a", "b", "c", "d"],
			],
			{ merges: [{ s: { r: 0, c: 0 }, e: { r: 0, c: 3 } }] },
		);
		if (!result.ok) throw new Error("parse failed");
		const sheet = result.sheets[0];
		const covered = sheet.cells.filter(([r, c]) => r === 0 && c > 0);
		expect(covered).toHaveLength(0);
		expect(sheet.cells.some(([r, c]) => r === 0 && c === 0)).toBe(true);
		expect(sheet.mergeLimitHit).toBeFalsy();
	});

	it("bounds huge merges without hanging or dropping data", () => {
		// A full-column merge across 200 rows x 500 cols = 100k covered
		// coordinates; the budget keeps the expansion bounded.
		const rows: string[][] = Array.from({ length: 200 }, (_, r) =>
			Array.from({ length: 500 }, (_, c) => `v${r}:${c}`),
		);
		const result = parseAoa(rows, {
			merges: [{ s: { r: 0, c: 0 }, e: { r: 199, c: 499 } }],
		});
		if (!result.ok) throw new Error("parse failed");
		const sheet = result.sheets[0];
		expect(sheet.cells.length).toBeGreaterThan(0);
		expect(MAX_MERGE_EXPANSION).toBeGreaterThanOrEqual(100_000);
	});

	it("skips malformed merges without failing the parse", () => {
		const result = parseAoa([["a", "b"]], {
			merges: [{ s: { r: 5, c: 0 }, e: { r: 9, c: 1 } }],
		});
		if (!result.ok) throw new Error("parse failed");
		expect(result.sheets[0].cells).toHaveLength(2);
	});

	it("shows whole rows up to the cell budget, and says how many", () => {
		const rows: number[][] = Array.from({ length: 900 }, () =>
			Array.from({ length: 500 }, (_, c) => c),
		);
		const result = parseAoa(rows, {
			merges: [{ s: { r: 790, c: 0 }, e: { r: 850, c: 1 } }],
		});
		if (!result.ok) throw new Error("parse failed");
		const [sheet] = result.sheets;
		// 400,000 cells at 500 a row: 800 whole rows.
		expect(sheet.rows).toBe(800);
		expect(sheet.limit).toEqual({ rows: 800 });
		expect(sheet.rowPrefix).toHaveLength(801);
		expect(sheet.cells.every(([r]) => r < 800)).toBe(true);
		expect(sheet.merges).toEqual([{ r0: 790, c0: 0, r1: 799, c1: 1 }]);
	});
});

describe("workbook meaning (audit XLS-04)", () => {
	it("maps hidden rows and columns out of the visible space", () => {
		const wb = XLSX.utils.book_new();
		const ws = XLSX.utils.aoa_to_sheet([
			["a", "b", "c"],
			["d", "e", "f"],
			["g", "h", "i"],
		]);
		// Hide the second row and second column (0-based index 1).
		ws["!rows"] = [{ hidden: false }, { hidden: true }, { hidden: false }];
		ws["!cols"] = [{}, { hidden: true }, {}];
		XLSX.utils.book_append_sheet(wb, ws, "H");
		const result = parseWorkbookDirect(wb);
		if (!result.ok) throw new Error("parse failed");
		const sheet = result.sheets[0];
		expect(sheet.rows).toBe(2);
		expect(sheet.cols).toBe(2);
		expect(sheet.rowOrigins).toEqual([0, 2]);
		expect(sheet.colOrigins).toEqual([0, 2]);
		// Cell "a" stays at visible (0,0); "i" at visible (1,1).
		expect(sheet.cells).toContainEqual([0, 0, { value: "a" }]);
		expect(sheet.cells).toContainEqual([1, 1, { value: "i" }]);
		// The hidden column's value ("b") carries no remnant.
		expect(sheet.cells.some(([, , cell]) => cell.value === "b")).toBe(false);
	});

	it("keeps authored row heights through prefix sums", () => {
		const wb = XLSX.utils.book_new();
		const ws = XLSX.utils.aoa_to_sheet([["a"], ["b"], ["c"]]);
		ws["!rows"] = [{ hpx: 40 }, {}, { hpx: 60 }];
		XLSX.utils.book_append_sheet(wb, ws, "H");
		const result = parseWorkbookDirect(wb);
		if (!result.ok) throw new Error("parse failed");
		const sheet = result.sheets[0];
		expect(sheet.rowHeights).toEqual([40, 30, 60]);
		expect(sheet.rowPrefix).toEqual([0, 40, 70, 130]);
	});

	it("converts character widths with one documented rule", () => {
		const wb = XLSX.utils.book_new();
		const ws = XLSX.utils.aoa_to_sheet([["a", "b"]]);
		ws["!cols"] = [{ wch: 10 }, { width: 20 }];
		XLSX.utils.book_append_sheet(wb, ws, "W");
		const result = parseWorkbookDirect(wb);
		if (!result.ok) throw new Error("parse failed");
		// `wch` leaves the cell padding out (wch * 7 + 5); the file's own
		// `width` includes it (width * 7).
		expect(result.sheets[0].widths).toEqual([75, 140]);
	});

	it("prefers the file's own width over the parser's pixel guess", () => {
		const wb = XLSX.utils.book_new();
		const ws = XLSX.utils.aoa_to_sheet([["a"]]);
		// What the parser hands back for a column 44 characters wide.
		ws["!cols"] = [{ width: 44, wch: 43.17, wpx: 264 }];
		XLSX.utils.book_append_sheet(wb, ws, "W");
		const result = parseWorkbookDirect(wb);
		if (!result.ok) throw new Error("parse failed");
		expect(result.sheets[0].widths).toEqual([308]);
	});

	it("reads a row's height from its points", () => {
		const wb = XLSX.utils.book_new();
		const ws = XLSX.utils.aoa_to_sheet([["a"]]);
		ws["!rows"] = [{ hpt: 48, hpx: 48 }];
		XLSX.utils.book_append_sheet(wb, ws, "H");
		const result = parseWorkbookDirect(wb);
		if (!result.ok) throw new Error("parse failed");
		expect(result.sheets[0].rowHeights).toEqual([64]);
	});

	it("fits columns to their text when the file gives no widths", () => {
		const result = parseAoa([
			["id", "A description that is a good deal longer than a default column"],
			["7", "short"],
		]);
		if (!result.ok) throw new Error("parse failed");
		const [id, description] = result.sheets[0].widths;
		// Never narrower than the default, wider for long text, capped.
		expect(id).toBe(96);
		expect(description).toBeGreaterThan(300);
		expect(description).toBeLessThanOrEqual(360);
	});

	it("leaves authored widths alone, even next to long text", () => {
		const result = parseAoa(
			[["id", "A description that is a good deal longer than its column"]],
			{ cols: [{ wpx: 60 }, { wpx: 80 }] },
		);
		if (!result.ok) throw new Error("parse failed");
		expect(result.sheets[0].widths).toEqual([60, 80]);
	});

	it("makes a row tall enough for wrapped text it gives no height", () => {
		const wb = XLSX.utils.book_new();
		const ws = XLSX.utils.aoa_to_sheet([
			["Wrapped text that needs several lines in a narrow column", "x"],
			["plain text that is not wrapped and stays on one line", "y"],
		]);
		ws["!cols"] = [{ wpx: 120 }, { wpx: 60 }];
		XLSX.utils.book_append_sheet(wb, ws, "S1");
		const stubbed = { ...XLSX, read: () => wb } as typeof XLSX;
		const result = parseWorkbook(stubbed, new ArrayBuffer(0), {
			styles: [{ wrap: true }],
			sheets: new Map([["S1", new Map([["A1", 0]])]]),
			freeze: new Map(),
			gridless: new Set(),
			anchors: new Map(),
			media: [],
			accents: [],
		});
		if (!result.ok) throw new Error("parse failed");
		const [wrapped, plain] = result.sheets[0].rowHeights;
		expect(wrapped).toBeGreaterThan(60);
		expect(plain).toBe(30);
		expect(result.sheets[0].rowPrefix).toEqual([0, wrapped, wrapped + 30]);
	});

	it("wraps merged text across the merged width, and its rows share the height", () => {
		const wb = XLSX.utils.book_new();
		const ws = XLSX.utils.aoa_to_sheet([
			[
				"Wrapped text across three merged columns that needs a second line",
				null,
				null,
			],
			[null, null, null],
			["Wrapped text in one merged column, over two rows, that is long", null],
			[null, null],
		]);
		ws["!cols"] = [{ wpx: 120 }, { wpx: 120 }, { wpx: 120 }];
		ws["!merges"] = [
			{ s: { r: 0, c: 0 }, e: { r: 0, c: 2 } },
			{ s: { r: 2, c: 0 }, e: { r: 3, c: 0 } },
		];
		XLSX.utils.book_append_sheet(wb, ws, "S1");
		const stubbed = { ...XLSX, read: () => wb } as typeof XLSX;
		const result = parseWorkbook(stubbed, new ArrayBuffer(0), {
			styles: [{ wrap: true }],
			sheets: new Map([
				[
					"S1",
					new Map([
						["A1", 0],
						["A3", 0],
					]),
				],
			]),
			freeze: new Map(),
			gridless: new Set(),
			anchors: new Map(),
			media: [],
			accents: [],
		});
		if (!result.ok) throw new Error("parse failed");
		const [first, , third, fourth] = result.sheets[0].rowHeights;
		// Two lines across 360px, not the six one column would take.
		expect(first).toBe(2 * 18 + 10);
		// Four lines in 120px; the first row keeps its height, the last grows.
		expect(third).toBe(30);
		expect(third + fourth).toBe(5 * 18 + 10);
	});

	it("labels a formula without a cached result instead of undefined", () => {
		const wb = XLSX.utils.book_new();
		const ws: XLSX.WorkSheet = {};
		ws.A1 = { t: "n", v: 2 };
		// B1 references A1 but carries no cached value (no w, no v).
		ws.B1 = { t: "n", f: "A1*2" };
		ws["!ref"] = "A1:B1";
		XLSX.utils.book_append_sheet(wb, ws, "F");
		const result = parseWorkbookDirect(wb);
		if (!result.ok) throw new Error("parse failed");
		const b1 = result.sheets[0].cells.find(([r, c]) => r === 0 && c === 1);
		expect(b1?.[2].noCachedResult).toBe(true);
		expect(b1?.[2].formula).toBe("=A1*2");
		expect(b1?.[2].value).toBe("");
	});

	it("shows distinct error codes for error cells", () => {
		const wb = XLSX.utils.book_new();
		const ws: XLSX.WorkSheet = {};
		// 0x07 = #DIV/0!.
		ws.A1 = { t: "e", v: 0x07 };
		ws["!ref"] = "A1";
		XLSX.utils.book_append_sheet(wb, ws, "E");
		const result = parseWorkbookDirect(wb);
		if (!result.ok) throw new Error("parse failed");
		const a1 = result.sheets[0].cells.find(([r, c]) => r === 0 && c === 0);
		expect(a1?.[2].value).toBe("#DIV/0!");
	});

	it("discloses column truncation with a precise note", () => {
		const wb = XLSX.utils.book_new();
		const rows = [["a"]];
		const ws = XLSX.utils.aoa_to_sheet(rows);
		// Claim a range extending past the 500-column cap.
		ws["!ref"] = "A1:SK1";
		XLSX.utils.book_append_sheet(wb, ws, "L");
		const result = parseWorkbookDirect(wb);
		if (!result.ok) throw new Error("parse failed");
		expect(result.sheets[0].limit).toEqual({ columns: 500 });
	});
});

describe("merge ranges (audit XLS-03)", () => {
	it("retains validated merges as ranges in visible coordinates", () => {
		const result = parseAoa(
			[
				["Title", "", ""],
				["a", "b", "c"],
			],
			{ merges: [{ s: { r: 0, c: 0 }, e: { r: 0, c: 2 } }] },
		);
		if (!result.ok) throw new Error("parse failed");
		expect(result.sheets[0].merges).toEqual([{ r0: 0, c0: 0, r1: 0, c1: 2 }]);
	});

	it("shrinks merges across hidden rows instead of expanding forever", () => {
		const wb = XLSX.utils.book_new();
		const ws = XLSX.utils.aoa_to_sheet([
			["M", ""],
			["", ""],
			["x", "y"],
		]);
		ws["!merges"] = [{ s: { r: 0, c: 0 }, e: { r: 1, c: 1 } }];
		ws["!rows"] = [{}, { hidden: true }, {}];
		XLSX.utils.book_append_sheet(wb, ws, "M");
		const result = parseWorkbookDirect(wb);
		if (!result.ok) throw new Error("parse failed");
		expect(result.sheets[0].merges).toEqual([{ r0: 0, c0: 0, r1: 0, c1: 1 }]);
		// The covered interior of the shrunken merge is suppressed.
		expect(
			result.sheets[0].cells.filter(([r, c]) => r === 0 && c === 1),
		).toHaveLength(0);
	});

	it("shows what a merge holds, and its neighbours, below a hidden row", () => {
		const wb = XLSX.utils.book_new();
		const ws = XLSX.utils.aoa_to_sheet([
			["top", "", ""],
			["hidden", "", ""],
			["above", 21, 22],
			["Merged", "", "beside"],
			["", "", "below"],
		]);
		ws["!rows"] = [{}, { hidden: true }];
		ws["!merges"] = [{ s: { r: 3, c: 0 }, e: { r: 4, c: 1 } }];
		XLSX.utils.book_append_sheet(wb, ws, "S1");
		const result = parseWorkbookDirect(wb);
		if (!result.ok) throw new Error("parse failed");
		const shown = result.sheets[0].cells
			.filter(([, , cell]) => cell.value)
			.map(([r, c, cell]) => `${r},${c} ${cell.value}`);
		expect(shown).toEqual([
			"0,0 top",
			"1,0 above",
			"1,1 21",
			"1,2 22",
			"2,0 Merged",
			"2,2 beside",
			"3,2 below",
		]);
	});

	it("keeps a merge's value when its first row or column is hidden", () => {
		const wb = XLSX.utils.book_new();
		const ws = XLSX.utils.aoa_to_sheet([
			["Title", "", "x"],
			["", "", "y"],
			["", "", "z"],
		]);
		ws["!rows"] = [{ hidden: true }];
		ws["!cols"] = [{ hidden: true }];
		ws["!merges"] = [{ s: { r: 0, c: 0 }, e: { r: 2, c: 1 } }];
		XLSX.utils.book_append_sheet(wb, ws, "S1");
		const result = parseWorkbookDirect(wb);
		if (!result.ok) throw new Error("parse failed");
		const [sheet] = result.sheets;
		expect(sheet.merges).toEqual([{ r0: 0, c0: 0, r1: 1, c1: 0 }]);
		expect(
			sheet.cells
				.filter(([, , cell]) => cell.value)
				.map(([r, c, cell]) => `${r},${c} ${cell.value}`),
		).toEqual(["0,0 Title", "0,1 y", "1,1 z"]);
	});

	it("sets a cell to the side its type goes, not how it reads", () => {
		const wb = XLSX.utils.book_new();
		const ws = XLSX.utils.aoa_to_sheet([[]]);
		ws["!ref"] = "A1:F1";
		ws.A1 = { t: "n", v: 45000, w: "15 Mar 2023" };
		ws.B1 = { t: "n", v: 12.5, w: "12.50 €" };
		ws.C1 = { t: "s", v: "00123", w: "00123" };
		ws.D1 = { t: "b", v: true };
		ws.E1 = { t: "n", v: 7, w: "7" };
		ws.F1 = { t: "s", v: "text", w: "text" };
		XLSX.utils.book_append_sheet(wb, ws, "S1");
		const result = parseWorkbookDirect(wb);
		if (!result.ok) throw new Error("parse failed");
		expect(
			result.sheets[0].cells.map(
				([, , cell]) => result.styles?.[cell.style ?? -1]?.align,
			),
		).toEqual(["right", undefined, "left", "center", undefined, undefined]);
		// Currency now uses the same right alignment as a plain number
		// in the grid, so it needs no style overriding the default.
		expect(NUMERIC.test(result.sheets[0].cells[1][2].value)).toBe(true);
	});

	it("reads the colour a number format gives", () => {
		expect(formatColor("#,##0;[Red]-#,##0", -3)).toBe("#ff0000");
		expect(formatColor("#,##0;[Red]-#,##0", 3)).toBeUndefined();
		expect(formatColor('[Blue]0;[Red]0;"[Green];"0', 0)).toBeUndefined();
		expect(formatColor("[Blue]0", -3)).toBe("#0000ff");
		expect(formatColor("[Red][>100]0;0", 300)).toBeUndefined();
		expect(formatColor("General", 3)).toBeUndefined();
	});

	it("keeps a cell's link and its note, to show beside the cell", () => {
		const wb = XLSX.utils.book_new();
		const ws = XLSX.utils.aoa_to_sheet([
			["Site", "Total"],
			["plain", 5],
		]);
		ws.A1.l = { Target: "https://example.org/report" };
		ws.B1.c = [
			{ a: "Aisha", t: "Checked against the ledger" },
			{ a: "Ravi", t: "Agreed" },
		];
		XLSX.utils.book_append_sheet(wb, ws, "S1");
		const result = parseWorkbookDirect(wb);
		if (!result.ok) throw new Error("parse failed");
		const cell = (r: number, c: number) =>
			result.sheets[0].cells.find(([row, col]) => row === r && col === c)?.[2];
		expect(cell(0, 0)?.link).toBe("https://example.org/report");
		expect(cell(0, 1)?.note).toBe("Checked against the ledger\nAgreed");
		expect(cell(1, 0)?.link).toBeUndefined();
		expect(cell(1, 0)?.note).toBeUndefined();
	});
});

describe("dates as the reader writes them", () => {
	const MARCH_5 = 46086;
	const british = { shortDate: 'dd"/"mm"/"yyyy' };
	/** A real file of the given kind, with one cell for each format. */
	const file = (
		bookType: XLSX.BookType,
		formats: string[],
		value = MARCH_5 + 0.5,
	) => {
		const ws: XLSX.WorkSheet = { "!ref": `A1:A${formats.length}` };
		formats.forEach((z, i) => {
			ws[`A${i + 1}`] = { t: "n", v: value, z };
		});
		const wb = XLSX.utils.book_new();
		XLSX.utils.book_append_sheet(wb, ws, "S");
		return XLSX.write(wb, { type: "array", bookType }) as ArrayBuffer;
	};
	const values = (data: ArrayBuffer | string, options = british) => {
		const result = parseWorkbook(XLSX, data, null, options);
		if (!result.ok) throw new Error("parse failed");
		return result.sheets[0].cells.map(([, , cell]) => cell.value);
	};
	const FORMATS = ["m/d/yy", "m/d/yy h:mm", "h:mm", "yyyy-mm-dd", "d-mmm-yy"];
	const EXPECTED = [
		"05/03/2026",
		"05/03/2026 12:00",
		"12:00",
		"2026-03-05",
		"5-Mar-26",
	];

	for (const kind of ["xlsx", "xlsb", "biff8"] as const)
		it(`writes Excel's short dates again and no others (${kind})`, () => {
			expect(values(file(kind, FORMATS))).toEqual(EXPECTED);
		});

	it("does the same for Excel 2003's XML", () => {
		const xml = new TextDecoder().decode(file("xlml", FORMATS));
		expect(values(xml)).toEqual(EXPECTED);
	});

	it("leaves a date the author wrote the American way", () => {
		// "m/d/yy" as the file's own format, not Excel's number 14.
		const own = {
			...XLSX,
			read: () => ({
				SheetNames: ["S"],
				SSF: { 14: "m/d/yy", 164: "m/d/yy" },
				Sheets: {
					S: {
						"!ref": "A1",
						A1: { t: "n", v: MARCH_5, w: "3/5/26", z: "m/d/yy" },
					},
				},
			}),
		} as unknown as typeof XLSX;
		const result = parseWorkbook(own, new ArrayBuffer(0), null, british);
		expect(result.ok && result.sheets[0].cells[0][2].value).toBe("3/5/26");
	});

	it("shows dd.mm.yyyy as a date, not as the day's number", () => {
		expect(values(file("xlsx", ["dd.mm.yyyy", "dd\\.mm\\.yyyy"]))).toEqual([
			"05.03.2026",
			"05.03.2026",
		]);
	});

	it("counts from 1904 where the workbook does", () => {
		const wb = XLSX.utils.book_new();
		XLSX.utils.book_append_sheet(
			wb,
			{
				"!ref": "A1:A2",
				A1: { t: "n", v: MARCH_5 - 1462, z: "m/d/yy" },
				A2: { t: "n", v: MARCH_5 - 1462, z: "m/d/yy h:mm" },
			},
			"S",
		);
		wb.Workbook = { WBProps: { date1904: true } };
		const data = XLSX.write(wb, { type: "array", bookType: "xlsx" });
		expect(values(data)).toEqual(["05/03/2026", "05/03/2026 0:00"]);
	});

	it("knows which OpenDocument dates follow the reader", () => {
		const styles = `<number:date-style style:name="N1" number:automatic-order="true"><number:month number:style="long"/><number:text>/</number:text><number:day number:style="long"/><number:text>/</number:text><number:year/></number:date-style><number:date-style style:name="N2"><number:day number:style="long"/><number:text>.</number:text><number:month number:style="long"/><number:text>.</number:text><number:year number:style="long"/></number:date-style><style:style style:name="c1" style:family="table-cell" style:data-style-name="N1"/><style:style style:name="c2" style:family="table-cell" style:data-style-name="N2"/>`;
		const date = (style: string, shown: string) =>
			`<table:table-row><table:table-cell table:style-name="${style}" office:value-type="date" office:date-value="2026-03-05"><text:p>${shown}</text:p></table:table-cell></table:table-row>`;
		const names =
			'xmlns:office="urn:oasis:names:tc:opendocument:xmlns:office:1.0" xmlns:style="urn:oasis:names:tc:opendocument:xmlns:style:1.0" xmlns:text="urn:oasis:names:tc:opendocument:xmlns:text:1.0" xmlns:table="urn:oasis:names:tc:opendocument:xmlns:table:1.0" xmlns:number="urn:oasis:names:tc:opendocument:xmlns:datastyle:1.0"';
		const book = zipSync({
			mimetype: strToU8("application/vnd.oasis.opendocument.spreadsheet"),
			"META-INF/manifest.xml": strToU8("<manifest:manifest/>"),
			"styles.xml": strToU8(`<office:document-styles ${names}/>`),
			"settings.xml": strToU8(
				'<config:config-item config:name="ActiveTable" config:type="string">Two &amp; more</config:config-item>',
			),
			"content.xml": strToU8(
				`<office:document-content ${names}><office:automatic-styles>${styles}</office:automatic-styles><office:body><office:spreadsheet><table:table table:name="One">${date("c2", "05.03.2026")}</table:table><table:table table:name="Two &amp; more">${date("c1", "03/05/26")}${date("c2", "05.03.2026")}</table:table></office:spreadsheet></office:body></office:document-content>`,
			),
		});
		const meta = readOdsMeta(book);
		if (!meta) throw new Error("no metadata");
		const result = parseWorkbook(
			XLSX,
			book.slice().buffer as ArrayBuffer,
			null,
			{ ...british, ...meta },
		);
		if (!result.ok) throw new Error("parse failed");
		expect(result.active).toBe(1);
		const sheet = result.sheets[1];
		expect(sheet.name).toBe("Two & more");
		expect(sheet.cells.map(([, , cell]) => cell.value)).toEqual([
			"05/03/2026",
			"05.03.2026",
		]);
	});

	it("gives a narrow column the room its numbers need", () => {
		const wb = XLSX.utils.book_new();
		const ws = XLSX.utils.aoa_to_sheet([[1234567.89, "a long text", 5]]);
		ws["!cols"] = [{ wpx: 50 }, { wpx: 50 }, { wpx: 50 }];
		XLSX.utils.book_append_sheet(wb, ws, "S");
		const result = parseWorkbookDirect(wb);
		if (!result.ok) throw new Error("parse failed");
		const [number, text, small] = result.sheets[0].widths;
		expect(number).toBeGreaterThan(75);
		expect([text, small]).toEqual([50, 50]);
	});
});

describe("text read as a sheet", () => {
	it("works out the decimal marks of a CSV, and keeps its text", () => {
		const result = parseWorkbook(
			XLSX,
			"Datum;Betrag;Nr\n05.03.2026;12,50;007\n06.03.2026;1.234,50;=1+1\n",
		);
		if (!result.ok) throw new Error("parse failed");
		const [sheet] = result.sheets;
		expect(sheet.typed).toBe(false);
		expect(sheet.decimals).toEqual([",", ",", ","]);
		expect(sheet.cells.slice(3).map(([, , cell]) => cell.value)).toEqual([
			"05.03.2026",
			"12,50",
			"007",
			"06.03.2026",
			"1.234,50",
			"=1+1",
		]);
	});

	it("takes a web page's rows, with the cells it joins", () => {
		const result = parseWorkbook(XLSX, {
			rows: [["Title"], ["05/03/2026", "1,234.50"]],
			merges: [{ s: { r: 0, c: 0 }, e: { r: 0, c: 1 } }],
		});
		if (!result.ok) throw new Error("parse failed");
		const [sheet] = result.sheets;
		// A date in a page is text: it is not turned round.
		expect(sheet.cells.map(([, , cell]) => cell.value)).toEqual([
			"Title",
			"05/03/2026",
			"1,234.50",
		]);
		expect(sheet.merges).toEqual([{ r0: 0, c0: 0, r1: 0, c1: 1 }]);
		expect(sheet.decimals?.[1]).toBe(".");
	});
});

describe("the sheet a workbook was saved on", () => {
	const book = (active: number, hidden = -1) => {
		const wb = XLSX.utils.book_new();
		for (const name of ["One", "Two", "Three"])
			XLSX.utils.book_append_sheet(wb, XLSX.utils.aoa_to_sheet([[name]]), name);
		wb.Workbook = {
			Sheets: [0, 1, 2].map((i) => ({
				name: wb.SheetNames[i],
				Hidden: i === hidden ? 1 : 0,
			})),
			WBView: [{ activeTab: active }],
		} as XLSX.WBProps & XLSX.WorkBook["Workbook"];
		return wb;
	};

	it("is told for an .xlsx, hidden or not", () => {
		const one = parseWorkbookDirect(book(2));
		expect(one.ok && one.active).toBe(2);
		// (The viewer does not open on a hidden one.)
		const two = parseWorkbookDirect(book(1, 1));
		expect(two.ok && two.active).toBe(1);
		expect(two.ok && two.sheets[1].hiddenSheet).toBe(true);
		const first = parseWorkbookDirect(book(0));
		expect(first.ok && first.active).toBeUndefined();
	});

	it("is found in an old .xls too", () => {
		const bytes = new Uint8Array(
			XLSX.write(book(0), { type: "array", bookType: "biff8" }),
		);
		// The record of the workbook's window: 18 bytes, its tab at the sixth.
		const at = bytes.findIndex(
			(_, i) =>
				bytes[i] === 0x3d &&
				bytes[i + 1] === 0 &&
				bytes[i + 2] === 18 &&
				bytes[i + 3] === 0,
		);
		bytes[at + 14] = 1;
		const result = parseWorkbook(XLSX, bytes.buffer as ArrayBuffer);
		expect(result.ok && result.active).toBe(1);
	});
});

it("says a locked workbook is locked, not damaged", () => {
	const locked = {
		...XLSX,
		read: () => {
			throw new Error("File is password-protected");
		},
	} as unknown as typeof XLSX;
	expect(parseWorkbook(locked, new ArrayBuffer(0))).toMatchObject({
		ok: false,
		reason: "password",
	});
	const sealed = zipSync({
		"META-INF/manifest.xml": strToU8(
			'<manifest:file-entry manifest:full-path="content.xml"><manifest:encryption-data/></manifest:file-entry>',
		),
	});
	expect(readOdsMeta(sealed)?.locked).toBe(true);
});

it("row arrays keep sparse cells, hidden rows, formulas and merges", () => {
	const book = XLSX.utils.book_new();
	const grid = XLSX.utils.aoa_to_sheet([
		["Item", "Count"],
		["Hidden", 4],
		["Kept", 3],
	]);
	grid["!rows"] = [{}, { hidden: true }];
	grid["!merges"] = [XLSX.utils.decode_range("A5:B5")];
	grid.A5 = { t: "s", v: "Summary" };
	grid.G190 = { t: "n", v: 6, f: "B3*2" };
	grid["!ref"] = "A1:G190";
	XLSX.utils.book_append_sheet(book, grid, "Data");
	const bytes = XLSX.write(book, { type: "array", bookType: "xlsx" });
	const ordinary = parseWorkbook(XLSX, bytes);
	expect(ordinary.ok).toBe(true);
	expect(parseWorkbook(XLSX, bytes, null, { dense: true })).toEqual(ordinary);
});
