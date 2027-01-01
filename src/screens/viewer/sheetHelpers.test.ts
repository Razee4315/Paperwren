// @vitest-environment jsdom
import { CELL_STRIDE, cellCoords, cellKey } from "@/lib/cellPack";
import { capturePositions, positionCapture } from "@/lib/positionCapture";
import type { GridCell } from "@/lib/workbookModel";
import { describe, expect, it, vi } from "vitest";
import {
	COPY_BYTES,
	COPY_CELLS,
	type Sheet,
	arrange,
	headerRows,
	key,
	mixHex,
	parseCellAddress,
	printColumns,
	printSheet,
	rangeLabel,
	rangeOf,
	rangeStats,
	rangeText,
	rangeValues,
	sheetPosition,
	stepCell,
	styleCss,
	textWidth,
} from "./sheetHelpers";

function sheetOf(rows: string[][]): Sheet {
	const cells = new Map<number, { value: string }>();
	rows.forEach((row, r) =>
		row.forEach((value, c) => {
			if (value) cells.set(key(r, c), { value });
		}),
	);
	const count = rows.length;
	const cols = Math.max(...rows.map((r) => r.length));
	return {
		name: "S",
		rows: count,
		cols,
		widths: Array(cols).fill(96),
		rowHeights: Array(count).fill(30),
		rowPrefix: Array.from({ length: count + 1 }, (_, i) => i * 30),
		cells,
		merges: [],
		rowOrigins: rows.map((_, i) => i),
		// Column C of the file is hidden: the third visible column is D.
		colOrigins: Array.from({ length: cols }, (_, i) => (i < 2 ? i : i + 1)),
	};
}

const sheet = sheetOf([
	["Item", "Qty", "Price"],
	["Pen", "10", "$1.50"],
	["Book\twith tab", "2", "(4.25)"],
	["", "50%", "n/a"],
]);

describe("spreadsheet ranges", () => {
	it("keeps the last sheet coordinates when the grid disappears before idle", () => {
		const capture = positionCapture();
		const publish = vi.fn();
		const grid = { scrollLeft: 122, scrollTop: 300 };
		const scroll = () => {
			const at = sheetPosition(grid, 2, 1.25);
			capture.schedule(() => publish(at));
		};
		scroll();
		grid.scrollTop = 521;
		scroll();
		grid.scrollTop = grid.scrollLeft = 0;
		expect(publish).not.toHaveBeenCalled();
		capturePositions();
		capturePositions();
		expect(publish).toHaveBeenCalledOnce();
		expect(publish).toHaveBeenCalledWith({
			kind: "sheet",
			sheet: 2,
			top: 521,
			left: 122,
			zoom: 1.25,
		});
	});

	it("moves past a merge from each directional edge", () => {
		const merge = { r0: 1, r1: 3, c0: 1, c1: 2 };
		const start = { r: 1, c: 1 };
		expect(stepCell(start, [0, 1], merge)).toEqual({ r: 1, c: 3 });
		expect(stepCell(start, [1, 0], merge)).toEqual({ r: 4, c: 1 });
		expect(stepCell(start, [0, -1], merge)).toEqual({ r: 1, c: 0 });
		expect(stepCell(start, [-1, 0], merge)).toEqual({ r: 0, c: 1 });
		expect(stepCell(start, [0, 1])).toEqual({ r: 1, c: 2 });
	});

	it("refuses a sparse rectangle before looking at even one cell", () => {
		const sparse = sheetOf([["x"]]);
		const get = vi.spyOn(sparse.cells, "get");
		expect(rangeText(sparse, { r0: 0, c0: 0, r1: 999999, c1: 499 })).toBeNull();
		expect(
			rangeText(sparse, { r0: 0, c0: 0, r1: COPY_CELLS, c1: 0 }),
		).toBeNull();
		expect(get).not.toHaveBeenCalled();
	});

	it("counts UTF-8 bytes and separators without truncating output", () => {
		const data = sheetOf([["界".repeat(Math.floor(COPY_BYTES / 3)), "", ""]]);
		expect(rangeText(data, { r0: 0, c0: 0, r1: 0, c1: 2 })).toBeNull();
		expect(
			rangeText(sheetOf([["a", "", "b"]]), {
				r0: 0,
				r1: 0,
				c0: 0,
				c1: 2,
			}),
		).toBe("a\t\tb");
	});

	it("uses raw numeric values for totals and charts, preserving copy text", () => {
		const data: Sheet = {
			...sheetOf([["1", "1", "0012"]]),
			typed: true,
			cells: new Map<number, GridCell>([
				[key(0, 0), { value: "1", number: 1.4 }],
				[key(0, 1), { value: "1", number: 1.4, formula: "=A1" }],
				[key(0, 2), { value: "0012" }],
			]),
		};
		const range = { r0: 0, c0: 0, r1: 0, c1: 2 };
		expect(rangeStats(data, range)).toEqual({ count: 2, sum: 2.8 });
		expect(rangeStats(data, { ...range, r1: 999999 })?.sum).toBe(2.8);
		expect(rangeText(data, range)).toBe("1\t1\t0012");
		expect(rangeValues([data], "S!A1:B1")).toEqual(["1.4", "1.4"]);
		expect(rangeValues([data], "S!D1", false)).toEqual(["0012"]);
		data.cells = new Map<number, GridCell>([
			[key(0, 0), { value: "1", number: 1.4 }],
			[key(0, 1), { value: "", noCachedResult: true }],
		]);
		expect(rangeStats(data, range)?.unavailable).toBe(true);
	});

	it("sorts equal-looking values by number and keeps text IDs separate", () => {
		const data: Sheet = {
			...sheetOf([["1"], ["1"], ["001"], [""]]),
			typed: true,
			cells: new Map<number, GridCell>([
				[key(0, 0), { value: "1", number: 1.4 }],
				[key(1, 0), { value: "1", number: 1.2 }],
				[key(2, 0), { value: "001" }],
				[key(3, 0), { value: "", number: 0 }],
			]),
		};
		const sorted = arrange(data, { sort: { col: 0, dir: 1 } });
		expect(sorted.rowOrigins).toEqual([3, 1, 0, 2]);
	});

	it("orders a range whichever way it was dragged", () => {
		expect(rangeOf({ r: 3, c: 2 }, { r: 1, c: 0 })).toEqual({
			r0: 1,
			c0: 0,
			r1: 3,
			c1: 2,
		});
	});

	it("labels ranges with the file's own addresses", () => {
		expect(rangeLabel(sheet, { r0: 0, c0: 0, r1: 0, c1: 0 })).toBe("A1");
		// The third visible column is D in the file.
		expect(rangeLabel(sheet, { r0: 1, c0: 1, r1: 3, c1: 2 })).toBe("B2:D4");
	});

	it("copies as tab-separated text that pastes back into a sheet", () => {
		expect(rangeText(sheet, { r0: 0, c0: 0, r1: 2, c1: 2 })).toBe(
			"Item\tQty\tPrice\nPen\t10\t$1.50\nBook with tab\t2\t(4.25)",
		);
	});

	it("adds up a European file by its own decimal mark", () => {
		const bank: Sheet = {
			...sheetOf([["Betrag"], ["12,50"], ["1.234,50"], ["7,50"], ["1.000"]]),
			decimals: [","],
		};
		const column = { r0: 1, c0: 0, r1: 3, c1: 0 };
		expect(rangeStats(bank, column)).toEqual({ count: 3, sum: 1254.5 });
		// A selection read the long way (over 20,000 cells) agrees.
		expect(rangeStats(bank, { r0: 1, c0: 0, r1: 30_000, c1: 0 })).toEqual({
			count: 4,
			sum: 2254.5,
		});
		// So does the order the rows are sorted in.
		const sorted = arrange(bank, { sort: { col: 0, dir: 1 } });
		expect(sorted.rowOrigins).toEqual([0, 3, 1, 4, 2]);
	});

	it("gives no total when a number can be read two ways", () => {
		const unclear = sheetOf([["Amount"], ["1,234"], ["999"], ["12,345"]]);
		expect(
			rangeStats(unclear, { r0: 1, c0: 0, r1: 3, c1: 0 })?.unavailable,
		).toBe(true);
		expect(rangeStats(unclear, { r0: 2, c0: 0, r1: 2, c1: 0 })?.sum).toBe(999);
		// The heading is still one, and the rows sort as thousands.
		expect(headerRows(unclear)).toBe(1);
		const sorted = arrange(unclear, { sort: { col: 0, dir: 1 } });
		expect(sorted.rowOrigins).toEqual([0, 2, 1, 3]);
	});

	it("sums and counts only the numbers in a range", () => {
		const stats = rangeStats(sheet, { r0: 0, c0: 0, r1: 3, c1: 2 });
		expect(stats?.count).toBe(5);
		expect(stats?.sum).toBeCloseTo(10 + 1.5 + 2 - 4.25 + 0.5);
		expect(rangeStats(sheet, { r0: 0, c0: 0, r1: 0, c1: 2 })).toBeNull();
	});
});

describe("cell looks", () => {
	it("gives a filled cell its own ink and an unfilled one the theme's", () => {
		expect(styleCss({ fill: "#fff2cc" }).color).toBe("#1b1b1f");
		const plain = styleCss({ color: "#c62828" }) as Record<string, unknown>;
		expect(plain.color).toBeUndefined();
		expect(plain["--ink"]).toBe("#c62828");
	});

	it("tells the same look in the dark: deep tints, light text, quiet lines", () => {
		// A pale fill becomes a dark tint, and black ink the theme's text.
		const cream = styleCss({ fill: "#fff2cc", color: "#000000" }, true);
		expect(cream.background).not.toBe("#fff2cc");
		expect(cream.color).toBe("#e6e2da");
		// A hue is kept, lifted towards white.
		const red = styleCss({ fill: "#fff2cc", color: "#c62828" }, true);
		expect(red.color).toBe(mixHex("#c62828", "#ffffff", 0.45));
		// White on a deep fill stays white.
		const header = styleCss({ fill: "#1f4e78", color: "#ffffff" }, true);
		expect(header.color).toBe("#ffffff");
		// Authored borders keep their width and style, not their colour.
		const ruled = styleCss({ border: { r: "2px solid #000000" } }, true);
		expect(ruled.borderRight).toBe("2px solid #565d64");
		// The light themes are untouched.
		expect(styleCss({ fill: "#fff2cc" }).background).toBe("#fff2cc");
	});

	it("blends two colours", () => {
		expect(mixHex("#000000", "#ffffff", 0.5)).toBe("#808080");
		expect(mixHex("#ff0000", "#0000ff", 1)).toBe("#ff0000");
	});

	it("draws authored borders on all four sides", () => {
		const css = styleCss({
			border: {
				t: "2px solid #ff0000",
				r: "1px solid #000000",
				b: "1px dashed #00ff00",
				l: "3px double #0000ff",
			},
		});
		expect(css.borderRight).toBe("1px solid #000000");
		expect(css.borderBottom).toBe("1px dashed #00ff00");
		expect(css.boxShadow).toBe(
			"inset 0 2px 0 0 #ff0000, inset 3px 0 0 0 #0000ff",
		);
	});
});

describe("chart ranges read from the sheet", () => {
	it("resolves a formula to the cells it names, numbers normalised", () => {
		expect(rangeValues([sheet], "S!$B$2:$B$4")).toEqual(["10", "2", "0.5"]);
		expect(rangeValues([sheet], "'S'!A1")).toEqual(["Item"]);
		// The file's column D is the third visible column.
		expect(rangeValues([sheet], "S!$D$2:$D$3")).toEqual(["1.5", "-4.25"]);
	});

	it("answers null for other sheets and non-range formulas", () => {
		expect(rangeValues([sheet], "Other!A1:A3")).toBeNull();
		expect(rangeValues([sheet], "SUM(A1:A3)")).toBeNull();
	});

	it("refuses hidden or oversized chart ranges before expanding a sparse grid", () => {
		const sparse = { ...sheet, rows: 1_000_000, cols: 16_384 };
		expect(rangeValues([sparse], "S!XFE1:XFE999999")).toBeNull();
		expect(rangeValues([sparse], "S!A1:XFD1")).toBeNull();
		expect(rangeValues([sheet], "S!C1:C4")).toBeNull();
	});
});

describe("parseCellAddress", () => {
	it("reads a cell as a person types it", () => {
		expect(parseCellAddress("A1")).toEqual({ row: 0, col: 0 });
		expect(parseCellAddress(" b12 ")).toEqual({ row: 11, col: 1 });
		expect(parseCellAddress("$AA$100")).toEqual({ row: 99, col: 26 });
	});

	it("refuses what is not a cell", () => {
		for (const text of ["", "12", "B", "B0", "B2:C3", "Sheet1!A1", "ABCD1"])
			expect(parseCellAddress(text)).toBeNull();
	});
});

describe("arrange", () => {
	const people = sheetOf([
		["Name", "Age", "City"],
		["bea", "41", "Lahore"],
		["Ali", "9", "Karachi"],
		["Cem", "", "Lahore"],
		["dan", "120", "Paris"],
	]);
	const column = (sh: Sheet, c: number) =>
		Array.from(
			{ length: sh.rows },
			(_, r) => sh.cells.get(key(r, c))?.value ?? "",
		);

	it("keeps a first row of labels in place", () => {
		expect(headerRows(people)).toBe(1);
		expect(
			headerRows(
				sheetOf([
					["1", "2"],
					["3", "4"],
				]),
			),
		).toBe(0);
		expect(headerRows({ ...people, freeze: { rows: 2, cols: 0 } })).toBe(2);
	});

	it("sorts numbers as numbers and text as a reader would, empties last", () => {
		const up = arrange(people, { sort: { col: 1, dir: 1 } });
		expect(column(up, 0)).toEqual(["Name", "Ali", "bea", "dan", "Cem"]);
		const down = arrange(people, { sort: { col: 1, dir: -1 } });
		expect(column(down, 0)).toEqual(["Name", "dan", "bea", "Ali", "Cem"]);
		const names = arrange(people, { sort: { col: 0, dir: 1 } });
		expect(column(names, 0)).toEqual(["Name", "Ali", "bea", "Cem", "dan"]);
		// Each row keeps its own address.
		expect(names.rowOrigins).toEqual([0, 2, 1, 3, 4]);
		expect(people.cells.get(key(1, 0))?.value).toBe("bea");
	});

	it("filters, then sorts what is left", () => {
		const lahore = arrange(people, {
			filter: { col: 2, text: " lahore" },
			sort: { col: 0, dir: -1 },
		});
		expect(column(lahore, 0)).toEqual(["Name", "Cem", "bea"]);
		expect(lahore.rowPrefix).toEqual([0, 30, 60, 90]);
		const none = arrange(sheetOf([["1"], ["2"]]), {
			filter: { col: 0, text: "x" },
		});
		expect(none.rows).toBe(1);
		expect(none.cells.size).toBe(0);
		expect(arrange(people, { filter: { col: 0, text: "  " } })).toBe(people);
	});
});

describe("a table's stripes", () => {
	it("stay where they are when the rows are sorted", () => {
		const table: Sheet = {
			...sheetOf([["Name"], ["c"], ["a"], ["b"]]),
			cells: new Map<number, GridCell>([
				[key(0, 0), { value: "Name", style: 0 }],
				[key(1, 0), { value: "c", style: 1 }],
				[key(2, 0), { value: "a", style: 2 }],
				[key(3, 0), { value: "b", style: 1 }],
			]),
			bands: [[1, 2]],
		};
		const sorted = arrange(table, { sort: { col: 0, dir: 1 } });
		const look = (r: number) => sorted.cells.get(key(r, 0));
		expect([0, 1, 2, 3].map((r) => look(r)?.value)).toEqual([
			"Name",
			"a",
			"b",
			"c",
		]);
		expect([0, 1, 2, 3].map((r) => look(r)?.style)).toEqual([0, 1, 2, 1]);
	});
});

describe("printing a sheet", () => {
	it("fills each page with the columns that fit, after the repeated ones", () => {
		const widths = Array(10).fill(100);
		expect(printColumns(widths, 1, 450)).toEqual([
			[0, 1, 2, 3],
			[0, 4, 5, 6],
			[0, 7, 8, 9],
		]);
		expect(printColumns(widths, 0, 450)[1]).toEqual([4, 5, 6, 7]);
		// A column wider than the page still gets one.
		expect(printColumns([100, 900, 100], 1, 450)).toEqual([
			[0],
			[0, 1],
			[0, 2],
		]);
		// A chart over the third and fourth columns is not cut in two.
		expect(printColumns(widths, 1, 450, [{ x: 320, w: 200 }])[0]).toEqual([
			0, 1, 2,
		]);
	});

	const wide = (cols: number, rows: number): Sheet =>
		sheetOf(
			Array.from({ length: rows }, (_, r) =>
				Array.from({ length: cols }, (_, c) => (r ? `${r}-${c}` : `H${c}`)),
			),
		);

	it("keeps a sheet that fits on one page's width as one table", () => {
		const root = document.createElement("div");
		const sheet = wide(6, 4);
		printSheet(root, sheet, sheet.widths, []);
		expect(root.querySelectorAll("table")).toHaveLength(1);
		expect(root.querySelectorAll("tr")).toHaveLength(4);
		expect(root.querySelector("thead")).toBeNull();
	});

	it("runs a wide sheet on over more pages, headings on each", () => {
		const root = document.createElement("div");
		const sheet = wide(40, 3);
		printSheet(root, sheet, sheet.widths, []);
		const tables = [...root.querySelectorAll("table")];
		expect(tables.length).toBeGreaterThan(2);
		const seen = new Set<string>();
		for (const table of tables) {
			const rows = [...table.querySelectorAll("tbody tr")];
			expect(rows).toHaveLength(2);
			// The first column names the rows, the first row the columns.
			expect(rows[0].firstElementChild?.textContent).toBe("1-0");
			expect(table.querySelector("thead")?.textContent).toContain("H0");
			for (const td of rows[0].children) seen.add(td.textContent ?? "");
		}
		expect(seen.size).toBe(40);
		// Never smaller than can be read.
		for (const page of root.children)
			expect(
				Number((page as HTMLElement).style.zoom) || 1,
			).toBeGreaterThanOrEqual(0.66);
	});

	it("marks a formula whose result was never saved", () => {
		const root = document.createElement("div");
		const sheet = wide(2, 2);
		sheet.cells = new Map<number, GridCell>([
			[key(0, 0), { value: "", noCachedResult: true, formula: "=1+1" }],
		]);
		printSheet(root, sheet, sheet.widths, []);
		expect(root.querySelector("td")?.textContent).toBe("?");
	});
});

describe("cellCoords", () => {
	it("round-trips packed cell keys using CELL_STRIDE", () => {
		expect(CELL_STRIDE).toBe(1024);
		for (const [r, c] of [
			[0, 0],
			[1, 5],
			[42, 499],
			[50_000, 123],
		]) {
			const k = cellKey(r, c);
			expect(cellCoords(k)).toEqual({ r, c });
		}
	});
});

describe("textWidth cache", () => {
	it("caches per font and evicts cleanly past 8,000 entries", () => {
		const measureText = vi.fn((text: string) => ({ width: text.length * 8 }));
		const fakeCtx = { font: "", measureText };
		const spy = vi
			.spyOn(HTMLCanvasElement.prototype, "getContext")
			.mockReturnValue(fakeCtx as unknown as CanvasRenderingContext2D);
		try {
			const w1 = textWidth("hello", false, "TestSans", 13);
			const w2 = textWidth("hello", false, "TestSans", 13);
			expect(w1).toBe(40);
			expect(w2).toBe(40);
			const callsAfterHit = measureText.mock.calls.length;
			// Same text in bold uses a distinct font bucket.
			textWidth("hello", true, "TestSans", 13);
			expect(measureText.mock.calls.length).toBe(callsAfterHit + 1);

			// Fill past the 8,000-entry eviction threshold.
			for (let i = 0; i < 8005; i++) {
				textWidth(`evict-probe-${i}`, false, "TestSans", 13);
			}
			const beforeRecheck = measureText.mock.calls.length;
			// Earlier entry was evicted and must be re-measured.
			expect(textWidth("hello", false, "TestSans", 13)).toBe(40);
			expect(measureText.mock.calls.length).toBe(beforeRecheck + 1);
		} finally {
			spy.mockRestore();
		}
	});
});
