import type * as XLSXNamespace from "xlsx";

// A big CSV is cut at the cell budget anyway (whole rows, see
// parseWorkbook), but SheetJS parsed every cell first: a 100k-row CSV
// spent about 60% of its open time on cells that were then thrown away.
// This finds the row where the budget runs out without parsing, so the
// parser can stop there with `sheetRows`.
//
// The scan mirrors SheetJS 0.20's delimited-text reader
// (dsv_to_sheet_str and guess_sep in xlsx.mjs): the same separator
// guess, the same quote rule (a quote counts only in a field that starts
// with one), a lone CR ends a line, and an empty field stores no cell.
// It is checked against the real parser on the first rows before it is
// trusted; if the two disagree, nothing is cut early.

const SEP_WEIGHT: Record<number, number> = {
	44: 3, // ,
	9: 2, // tab
	59: 1, // ;
	124: 0, // |
};

/** SheetJS's separator guess over the first 1,024 characters. */
export function guessSeparator(text: string): number {
	const head = text.slice(0, 1024);
	const count = new Map<number, number>();
	let quoted = false;
	for (let i = 0; i < head.length; i++) {
		const c = head.charCodeAt(i);
		if (c === 0x22) quoted = !quoted;
		else if (!quoted && c in SEP_WEIGHT) count.set(c, (count.get(c) ?? 0) + 1);
	}
	let best = 0x2c;
	let bestCount = -1;
	for (const [c, n] of count) {
		if (
			n > bestCount ||
			(n === bestCount && SEP_WEIGHT[c] > SEP_WEIGHT[best])
		) {
			best = c;
			bestCount = n;
		}
	}
	return best;
}

export type DelimitedScan = {
	/** Stored cells per row, for the rows scanned. */
	perRow: number[];
	/** Character offset where each scanned row starts. */
	rowStart: number[];
	/** The row holding the first cell over the budget, if the text has one. */
	cutRow?: number;
};

/**
 * Walk delimited text the way SheetJS does and count the cells it would
 * store. Stops at the first cell over `budget` (counting only columns
 * below `maxCols`, as the grid does), or after `maxRows` rows.
 */
export function scanDelimited(
	text: string,
	sep: number,
	budget: number,
	maxCols: number,
	maxRows: number,
): DelimitedScan {
	const perRow: number[] = [0];
	const rowStart: number[] = [0];
	let row = 0;
	let col = 0;
	let counted = 0;
	let start = 0;
	let quoted = false;
	let startsQuoted = text.charCodeAt(0) === 0x22;
	const n = text.length;

	// One field ends at `end` (exclusive). True when it is over the budget.
	const finish = (end: number): boolean => {
		let len = end - start;
		if (len > 0 && text.charCodeAt(start + len - 1) === 0x0d) len--;
		const wrapped =
			len > 0 &&
			text.charCodeAt(start) === 0x22 &&
			text.charCodeAt(start + len - 1) === 0x22;
		const stored = wrapped ? len - 2 > 0 : len > 0;
		if (stored) {
			perRow[row]++;
			if (col < maxCols) {
				counted++;
				if (counted > budget) return true;
			}
		}
		return false;
	};

	for (let end = 0; end < n; end++) {
		const c = text.charCodeAt(end);
		if (c === 0x22) {
			if (startsQuoted) quoted = !quoted;
			continue;
		}
		let byLine = false;
		let fieldEnd = end;
		if (c === 0x0d) {
			if (quoted) continue;
			// SheetJS keeps the CR in the field text and strips it in
			// finish_cell; skipping the LF here matches its `++end`.
			if (text.charCodeAt(end + 1) === 0x0a) end++;
			fieldEnd = end;
			byLine = true;
		} else if (c === 0x0a) {
			if (quoted) continue;
			byLine = true;
		} else if (c !== sep || quoted) {
			continue;
		}
		if (finish(fieldEnd)) return { perRow, rowStart, cutRow: row };
		start = end + 1;
		startsQuoted = text.charCodeAt(start) === 0x22;
		if (byLine) {
			col = 0;
			row++;
			if (row >= maxRows) return { perRow, rowStart };
			perRow.push(0);
			rowStart.push(start);
		} else {
			col++;
		}
	}
	if (n - start > 0 && finish(n)) {
		return { perRow, rowStart, cutRow: row };
	}
	return { perRow, rowStart };
}

const PROBE_ROWS = 200;

/**
 * How many rows SheetJS needs to read from delimited text for the grid
 * to reach its cell budget: the row with the first cell over the budget,
 * plus one. Undefined when the whole text is needed, or when the scan
 * cannot be trusted for this text.
 */
export function delimitedRowsNeeded(
	XLSX: typeof XLSXNamespace,
	text: string,
	budget: number,
	maxCols: number,
	maxRows: number,
): number | undefined {
	// A "sep=" line picks the separator; rare, so leave it to the parser.
	if (text.slice(0, 4) === "sep=") return undefined;
	const sep = guessSeparator(text);
	const scan = scanDelimited(text, sep, budget, maxCols, maxRows);
	if (scan.cutRow === undefined) return undefined;

	// Check the scan against the real parser on the first rows: the same
	// cells in each row, or no early cut. This also catches text SheetJS
	// reads as something other than delimited text (HTML, SYLK, DIF).
	// The probe must also be long enough for SheetJS to guess the same
	// separator as for the whole text (it looks at 1,024 characters).
	let rows = Math.min(PROBE_ROWS, scan.cutRow);
	while (rows < scan.cutRow && scan.rowStart[rows] < 1024) rows++;
	if (rows < 1) return undefined;
	const probe = text.slice(0, scan.rowStart[rows]);
	if (probe.length < 1024) return undefined;
	let wb: XLSXNamespace.WorkBook;
	try {
		wb = XLSX.read(probe, { type: "string", cellStyles: true });
	} catch {
		return undefined;
	}
	if (wb.SheetNames.length !== 1) return undefined;
	const ws = wb.Sheets[wb.SheetNames[0]];
	const seen = new Array<number>(rows).fill(0);
	for (const key of Object.keys(ws)) {
		if (key.startsWith("!")) continue;
		const r = XLSX.utils.decode_cell(key).r;
		if (r >= rows) return undefined;
		seen[r]++;
	}
	for (let r = 0; r < rows; r++) {
		if (seen[r] !== scan.perRow[r]) return undefined;
	}
	return scan.cutRow + 1;
}
