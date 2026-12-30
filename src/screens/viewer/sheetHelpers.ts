import { type Cells, NUMERIC, cellCoords, cellKey } from "@/lib/cellPack";
import { t } from "@/lib/i18n";
import type { ChartColors } from "@/lib/pptx/chart";
import { attrOf, kid } from "@/lib/pptx/xml";
import { fitted } from "@/lib/print";
import { colName } from "@/lib/sheetLayout";
import type { CellStyle, GridCell, GridSheet } from "@/lib/workbookModel";
import type { CSSProperties } from "react";
import s from "./Sheet.module.css";

/** A parsed sheet with its cells indexed for the grid: packed as they
 * came from the worker, or a Map once sorted or filtered. */
export interface Sheet extends Omit<GridSheet, "cells"> {
	cells: Cells;
}

export const key = cellKey;

export { NUMERIC };

/** Snapshot at scroll time. The grid may be reset or gone when a close
 * or a pagehide event publishes the last position. */
export function sheetPosition(
	el: Pick<HTMLElement, "scrollTop" | "scrollLeft">,
	sheet: number,
	zoom: number,
) {
	return {
		kind: "sheet" as const,
		sheet,
		top: el.scrollTop,
		left: el.scrollLeft,
		zoom,
	};
}

/** A cell range, corners included. */
export interface Range {
	r0: number;
	c0: number;
	r1: number;
	c1: number;
}

export const rangeOf = (
	a: { r: number; c: number },
	b: { r: number; c: number },
): Range => ({
	r0: Math.min(a.r, b.r),
	c0: Math.min(a.c, b.c),
	r1: Math.max(a.r, b.r),
	c1: Math.max(a.c, b.c),
});

/** "B2" or "B2:D9", in the file's own addresses. */
export function rangeLabel(sheet: Sheet, range: Range): string {
	const at = (r: number, c: number) =>
		`${colName(sheet.colOrigins[c] ?? c)}${(sheet.rowOrigins[r] ?? r) + 1}`;
	const from = at(range.r0, range.c0);
	return range.r0 === range.r1 && range.c0 === range.c1
		? from
		: `${from}:${at(range.r1, range.c1)}`;
}

/** Bound rectangular work independently of the populated-cell limit.
 * A sparse selection still needs a separator for each empty place. */
export const COPY_CELLS = 100_000;
export const COPY_BYTES = 4 * 1024 * 1024;

function fitsClipboard(value: string, budget: number): number {
	let remaining = budget;
	if (value.length > remaining) return -1;
	for (const ch of value) {
		const n = ch.codePointAt(0) ?? 0;
		remaining -= n < 0x80 ? 1 : n < 0x800 ? 2 : n < 0x10000 ? 3 : 4;
		if (remaining < 0) break;
	}
	return remaining;
}

/** Null means no clipboard write. Never silently truncate a selection. */
export function rangeText(sheet: Sheet, range: Range): string | null {
	const rows = range.r1 - range.r0 + 1;
	const cols = range.c1 - range.c0 + 1;
	const cells = rows * cols;
	if (
		![range.r0, range.r1, range.c0, range.c1].every(Number.isSafeInteger) ||
		rows <= 0 ||
		cols <= 0 ||
		!Number.isSafeInteger(cells) ||
		cells > COPY_CELLS ||
		cells - 1 > COPY_BYTES
	)
		return null;
	let remaining = COPY_BYTES - (cells - 1);
	const lines: string[] = [];
	for (let r = range.r0; r <= range.r1; r++) {
		const row: string[] = [];
		for (let c = range.c0; c <= range.c1; c++) {
			const raw = sheet.cells.get(key(r, c))?.value ?? "";
			if (raw.length > COPY_BYTES) return null;
			const value = cells === 1 ? raw : raw.replace(/[\t\r\n]+/g, " ");
			remaining = fitsClipboard(value, remaining);
			if (remaining < 0) return null;
			row.push(value);
		}
		lines.push(row.join("\t"));
	}
	return lines.join("\n");
}

/** Step from the edge of a merged cell before resolving the next anchor. */
export function stepCell(
	base: { r: number; c: number },
	[dr, dc]: [number, number],
	merge?: Range,
) {
	return {
		r: (merge && dr ? (dr < 0 ? merge.r0 : merge.r1) : base.r) + dr,
		c: (merge && dc ? (dc < 0 ? merge.c0 : merge.c1) : base.c) + dc,
	};
}

/** A displayed value as a number, or null when it is not one.
 * Percentages and "(1,234)" negatives are understood. */
export function toNumber(value: string): number | null {
	if (!NUMERIC.test(value)) return null;
	const negative = value.startsWith("(") || value.startsWith("-");
	const percent = value.includes("%");
	const digits = value.replace(/[^\d.,]/g, "").replace(/,/g, "");
	if (!digits || digits.split(".").length > 2) return null;
	const n = Number(digits);
	if (!Number.isFinite(n)) return null;
	return (negative ? -n : n) / (percent ? 100 : 1);
}

function numberOf(sheet: Sheet, cell?: GridCell): number | null {
	if (!cell) return null;
	if (!sheet.typed) return toNumber(cell.value);
	return typeof cell.number === "number" && Number.isFinite(cell.number)
		? cell.number
		: null;
}

/** Use cached numeric results only. An unknown result means there is
 * no reliable total, even if other cells in the selection have values. */
export function rangeStats(
	sheet: Sheet,
	range: Range,
): { count: number; sum: number; unavailable?: boolean } | null {
	const cells = (range.r1 - range.r0 + 1) * (range.c1 - range.c0 + 1);
	let count = 0;
	let sum = 0;
	const add = (cell?: GridCell) => {
		if (cell?.noCachedResult) return false;
		const n = numberOf(sheet, cell);
		if (n !== null) {
			count++;
			sum += n;
		}
		return Number.isFinite(sum);
	};
	const unavailable = { count: 0, sum: 0, unavailable: true };
	if (cells <= 20_000) {
		for (let r = range.r0; r <= range.r1; r++)
			for (let c = range.c0; c <= range.c1; c++)
				if (!add(sheet.cells.get(key(r, c)))) return unavailable;
	} else {
		for (const [k, cell] of sheet.cells) {
			const { r, c } = cellCoords(k);
			if (r < range.r0 || r > range.r1 || c < range.c0 || c > range.c1)
				continue;
			if (!add(cell)) return unavailable;
		}
	}
	return count ? { count, sum } : null;
}

/** A border value ("2px solid #000") as an inset shadow on one side,
 * for the top and left edges the grid does not draw itself. */
function insetLine(border: string, side: "t" | "l"): string {
	const width = Number.parseInt(border, 10) || 1;
	const color = border.slice(border.lastIndexOf(" ") + 1);
	return side === "t"
		? `inset 0 ${width}px 0 0 ${color}`
		: `inset ${width}px 0 0 0 ${color}`;
}

// The Ink theme's own surface, text and a line that shows on it.
const INK_SURFACE = "#1f2226";
const INK_TEXT = "#e6e2da";
const INK_LINE = "#565d64";

/** Blend two "#rrggbb" colours: `share` of `a`, the rest `b`. */
export function mixHex(a: string, b: string, share: number): string {
	const from = channels(a);
	const to = channels(b);
	return `#${from
		.map((v, i) =>
			Math.round(v * share + to[i] * (1 - share))
				.toString(16)
				.padStart(2, "0"),
		)
		.join("")}`;
}

const channels = (hex: string) =>
	[0, 1, 2].map((i) => Number.parseInt(hex.slice(1 + i * 2, 3 + i * 2), 16));

/** How light a colour is, 0 (black) to 1 (white). */
function lightness(hex: string): number {
	const [r, g, b] = channels(hex);
	return (0.299 * r + 0.587 * g + 0.114 * b) / 255;
}

/** A fill as the dark theme shows it: its hue, as a tint of the
 * surface. A pale fill (most are) gives a little, a deep one more, so
 * every tint ends up dark enough for light text. */
const inkFill = (fill: string) =>
	mixHex(fill, INK_SURFACE, 0.5 - 0.3 * lightness(fill));

/** Text colour on the dark theme: a dark neutral (black, the usual
 * "automatic" ink) becomes the theme's text; anything with a hue
 * keeps it, lifted towards white. */
function inkText(color: string | undefined): string {
	if (!color) return INK_TEXT;
	const [r, g, b] = channels(color);
	const grey = Math.max(r, g, b) - Math.min(r, g, b) < 40;
	if (grey && lightness(color) < 0.6) return INK_TEXT;
	return mixHex(color, "#ffffff", 0.45);
}

/** A border value with its colour replaced. */
const recolor = (border: string, color: string) =>
	`${border.slice(0, border.lastIndexOf(" "))} ${color}`;

/**
 * A cell's authored look as inline CSS. On the light themes a filled
 * cell is drawn as the file has it, with its own ink (dark unless the
 * file says otherwise); an unfilled one keeps the theme's ink.
 *
 * On the dark theme a sheet full of white, cream and yellow blocks
 * with black rules would glare, so the same look is told in the dark:
 * a fill keeps its hue as a deep tint of the surface, text on it is
 * light, and authored borders become one quiet line.
 */
export function styleCss(st: CellStyle, dark = false): CSSProperties {
	const decoration = [st.underline && "underline", st.strike && "line-through"]
		.filter(Boolean)
		.join(" ");
	const border =
		dark && st.border
			? {
					t: st.border.t && recolor(st.border.t, INK_LINE),
					r: st.border.r && recolor(st.border.r, INK_LINE),
					b: st.border.b && recolor(st.border.b, INK_LINE),
					l: st.border.l && recolor(st.border.l, INK_LINE),
				}
			: st.border;
	const inset = [
		border?.t && insetLine(border.t, "t"),
		border?.l && insetLine(border.l, "l"),
	]
		.filter(Boolean)
		.join(", ");
	const fill = st.fill && dark ? inkFill(st.fill) : st.fill;
	const ink = st.fill
		? dark
			? inkText(st.color)
			: (st.color ?? "#1b1b1f")
		: undefined;
	return {
		fontFamily: st.font
			? `'${st.font.replace(/[\\']/g, "")}', Calibri, Arial, sans-serif`
			: undefined,
		fontSize: st.fontSize,
		lineHeight: st.fontSize ? 1.2 : undefined,
		alignItems:
			st.vertical === "top"
				? "flex-start"
				: st.vertical === "bottom"
					? "flex-end"
					: st.vertical === "center"
						? "center"
						: undefined,
		verticalAlign: st.vertical === "center" ? "middle" : st.vertical,
		paddingInlineStart: st.indent ? `${st.indent * 3}ch` : undefined,
		fontWeight: st.bold ? 700 : undefined,
		fontStyle: st.italic ? "italic" : undefined,
		textDecoration: decoration || undefined,
		background: fill,
		color: ink,
		["--ink" as string]: st.fill ? undefined : st.color,
		justifyContent:
			st.align === "center"
				? "center"
				: st.align === "right"
					? "flex-end"
					: st.align === "left"
						? "flex-start"
						: undefined,
		textAlign: st.align,
		// Wrapped text keeps the line breaks typed into the cell.
		whiteSpace: st.wrap ? "pre-wrap" : undefined,
		borderRight: border?.r,
		borderBottom: border?.b,
		boxShadow: inset || undefined,
	};
}

/** Excel's 0..180 angle encoding, or 255 for vertically stacked text. */
export function cellTextCss(rotation?: number): CSSProperties {
	if (!rotation) return {};
	return {
		display: "inline-block",
		transform:
			rotation === 255
				? undefined
				: `rotate(${rotation <= 90 ? -rotation : rotation - 90}deg)`,
		writingMode: rotation === 255 ? "vertical-rl" : undefined,
		textOrientation: rotation === 255 ? "upright" : undefined,
	};
}

// ---------- Text measuring (for spill and auto-fit) ----------

let ruler: CanvasRenderingContext2D | null = null;
let rulerFont = "";
let measuredCount = 0;
const measuredByFont = new Map<string, Map<string, number>>();
let lastFamily = "";
let lastSize = -1;
let lastBold = false;
let lastFont = "";
let lastFontMap: Map<string, number> | null = null;

/** Width of `text` in the grid's font, in sheet pixels. */
export function textWidth(
	text: string,
	bold: boolean,
	family: string,
	size = 13,
): number {
	let map: Map<string, number> | undefined;
	let font: string;
	if (
		lastFontMap &&
		family === lastFamily &&
		size === lastSize &&
		bold === lastBold
	) {
		map = lastFontMap;
		font = lastFont;
	} else {
		font = `${bold ? 700 : 400} ${size}px ${family}`;
		map = measuredByFont.get(font);
		if (!map) {
			map = new Map<string, number>();
			measuredByFont.set(font, map);
		}
		lastFamily = family;
		lastSize = size;
		lastBold = bold;
		lastFont = font;
		lastFontMap = map;
	}
	const hit = map.get(text);
	if (hit !== undefined) return hit;
	if (!ruler) ruler = document.createElement("canvas").getContext("2d");
	if (!ruler) return text.length * 7;
	if (rulerFont !== font) {
		ruler.font = font;
		rulerFont = font;
	}
	const width = ruler.measureText(text).width;
	if (measuredCount >= 8000) {
		measuredByFont.clear();
		measuredCount = 0;
		map = new Map<string, number>();
		measuredByFont.set(font, map);
		lastFontMap = map;
	}
	map.set(text, width);
	measuredCount++;
	return width;
}

// ---------- Charts on sheets ----------

/** Column letters to a zero-based index: A -> 0, AA -> 26. */
function colIndex(letters: string): number {
	let n = 0;
	for (const ch of letters.toUpperCase()) n = n * 26 + (ch.charCodeAt(0) - 64);
	return n - 1;
}

/** "B12" (or "$b$12") as zero-based file coordinates, or null. */
export function parseCellAddress(
	text: string,
): { row: number; col: number } | null {
	const m = /^([A-Za-z]{1,3})([0-9]{1,7})$/.exec(
		text.trim().split("$").join(""),
	);
	if (!m || Number(m[2]) < 1) return null;
	return { row: Number(m[2]) - 1, col: colIndex(m[1]) };
}

/**
 * The values of a range formula such as 'Sales'!$B$2:$B$9, read from
 * the workbook's own cells: for charts whose writer stored no cached
 * values. Addresses are the file's; hidden rows and columns are
 * skipped, as a chart skips them.
 */
export function rangeValues(
	sheets: Sheet[],
	formula: string,
	numeric = true,
): string[] | null {
	const m =
		/^(?:'((?:[^']|'')+)'|([^'!]+))!\$?([A-Za-z]{1,3})\$?(\d+)(?::\$?([A-Za-z]{1,3})\$?(\d+))?$/.exec(
			formula.trim(),
		);
	if (!m) return null;
	const name = (m[1] ?? m[2]).replace(/''/g, "'");
	const sheet = sheets.find((sh) => sh.name === name);
	if (!sheet) return null;
	const c0 = colIndex(m[3]);
	const r0 = Number(m[4]) - 1;
	const c1 = m[5] ? colIndex(m[5]) : c0;
	const r1 = m[6] ? Number(m[6]) - 1 : r0;
	// A sparse sheet may have no visible columns in this range. Find
	// them once instead of scanning its entire rectangle on every row.
	const columns: number[] = [];
	for (let c = 0; c < sheet.cols; c++) {
		const col = sheet.colOrigins[c] ?? c;
		if (col >= Math.min(c0, c1) && col <= Math.max(c0, c1)) columns.push(c);
	}
	if (!columns.length) return null;
	const out: string[] = [];
	for (let r = 0; r < sheet.rows; r++) {
		const row = sheet.rowOrigins[r] ?? r;
		if (row < Math.min(r0, r1) || row > Math.max(r0, r1)) continue;
		for (const c of columns) {
			if (out.length >= 4000) return null;
			const cell = sheet.cells.get(key(r, c));
			if (cell?.noCachedResult) return null;
			const n = numberOf(sheet, cell);
			if (numeric && sheet.typed && n === null && cell?.value) return null;
			out.push(numeric && n !== null ? String(n) : (cell?.value ?? ""));
		}
	}
	return out.length ? out : null;
}

/** Colours for a sheet chart: literal RGB, or a theme accent. */
export function chartColors(accents: string[]): ChartColors {
	const fallback = [
		"#4472c4",
		"#ed7d31",
		"#a5a5a5",
		"#ffc000",
		"#5b9bd5",
		"#70ad47",
	];
	const accent = (n: number) => accents[(n - 1) % 6] ?? fallback[(n - 1) % 6];
	return {
		accent,
		resolve(holder) {
			const fill = kid(holder, "solidFill");
			const rgb = attrOf(kid(fill, "srgbClr"), "val");
			if (rgb && /^[0-9a-f]{6}$/i.test(rgb)) return `#${rgb}`;
			const scheme = /^accent([1-6])$/.exec(
				attrOf(kid(fill, "schemeClr"), "val") ?? "",
			);
			return scheme ? accent(Number(scheme[1])) : undefined;
		},
	};
}

// ---------- Printing ----------

/** Rows printed per sheet; beyond this the printout says so. */
const PRINT_ROWS = 4000;

/** The grid is windowed, so paper gets a real table of the sheet. */
/** A printed sheet's two 12 mm margins, in CSS pixels. */
const SHEET_MARGINS = ((2 * 12) / 25.4) * 96;

export function printSheet(
	root: HTMLElement,
	sheet: Sheet,
	widths: number[],
	looks: CSSProperties[],
	objects: Array<{
		node: HTMLElement;
		x: number;
		y: number;
		w: number;
		h: number;
	}> = [],
	cellStyles: CellStyle[] = [],
) {
	const table = document.createElement("table");
	table.className = s.printTable;
	const group = document.createElement("colgroup");
	let total = 0;
	for (const width of widths) {
		const col = document.createElement("col");
		col.style.width = `${width}px`;
		group.appendChild(col);
		total += width;
	}
	table.appendChild(group);
	table.style.width = `${total}px`;
	const covered = new Set<number>();
	const anchors = new Map<number, { rows: number; cols: number }>();
	for (const m of sheet.merges) {
		anchors.set(key(m.r0, m.c0), {
			rows: m.r1 - m.r0 + 1,
			cols: m.c1 - m.c0 + 1,
		});
		for (let r = m.r0; r <= Math.min(m.r1, PRINT_ROWS); r++)
			for (let c = m.c0; c <= m.c1; c++)
				if (r !== m.r0 || c !== m.c0) covered.add(key(r, c));
	}
	const rows = Math.min(sheet.rows, PRINT_ROWS);
	for (let r = 0; r < rows; r++) {
		const tr = document.createElement("tr");
		tr.style.height = `${sheet.rowHeights[r]}px`;
		for (let c = 0; c < sheet.cols; c++) {
			if (covered.has(key(r, c))) continue;
			const td = document.createElement("td");
			const cell = sheet.cells.get(key(r, c));
			const span = anchors.get(key(r, c));
			if (span) {
				td.rowSpan = span.rows;
				td.colSpan = span.cols;
			}
			if (cell) {
				const rotation =
					cell.style !== undefined
						? cellStyles[cell.style]?.rotation
						: undefined;
				if (rotation) {
					const text = document.createElement("span");
					text.textContent = cell.value;
					Object.assign(text.style, cellTextCss(rotation));
					td.appendChild(text);
				} else td.textContent = cell.value;
				const look = cell.style !== undefined ? looks[cell.style] : undefined;
				if (look) {
					Object.assign(td.style, {
						fontWeight: look.fontWeight ?? "",
						fontStyle: look.fontStyle ?? "",
						fontFamily: look.fontFamily ?? "",
						fontSize:
							typeof look.fontSize === "number"
								? `${look.fontSize}px`
								: (look.fontSize ?? ""),
						verticalAlign: look.verticalAlign ?? "",
						whiteSpace: look.whiteSpace ?? "",
						borderRight: look.borderRight ?? "",
						borderBottom: look.borderBottom ?? "",
						boxShadow: look.boxShadow ?? "",
						textDecoration: look.textDecoration ?? "",
						background: look.background ?? "",
						color:
							look.color ??
							(look as Record<string, string | undefined>)["--ink"] ??
							"",
						textAlign:
							look.textAlign ?? (NUMERIC.test(cell.value) ? "right" : ""),
						paddingInlineStart: look.paddingInlineStart ?? "",
						lineHeight: look.lineHeight ?? "",
					});
				} else if (NUMERIC.test(cell.value)) td.style.textAlign = "right";
			}
			tr.appendChild(td);
		}
		table.appendChild(tr);
	}
	const content = document.createElement("div");
	content.style.position = "relative";
	content.appendChild(table);
	const cutoff = sheet.rowPrefix[rows] ?? 0;
	let extent = cutoff;
	for (const object of objects) {
		if (sheet.rows > rows && object.y >= cutoff) continue;
		Object.assign(object.node.style, {
			position: "absolute",
			left: `${object.x}px`,
			top: `${object.y}px`,
			width: `${object.w}px`,
			height: `${object.h}px`,
		});
		content.appendChild(object.node);
		total = Math.max(total, object.x + object.w);
		extent = Math.max(extent, object.y + object.h);
	}
	content.style.minHeight = `${extent}px`;
	// The sheet's paper margins (12 mm a side, global.css) are scaled
	// with it, so they count in the width that has to fit.
	const wrap = fitted(content, total + 2 + SHEET_MARGINS, "pw-sheet", 1);
	const title = document.createElement("p");
	title.className = s.printTitle;
	title.textContent =
		sheet.rows > rows
			? t("{name} (first {shown} of {total} rows)", {
					name: sheet.name,
					shown: rows,
					total: sheet.rows,
				})
			: sheet.name;
	wrap.prepend(title);
	root.appendChild(wrap);
}

/** How the reader has the rows of a sheet laid out, without changing
 * the file: sorted by a column, and showing only the rows whose value
 * in a column holds some text. */
export interface Arrangement {
	sort?: { col: number; dir: 1 | -1 };
	filter?: { col: number; text: string };
}

/**
 * The rows that stay put above sorted or filtered ones: the frozen
 * rows, or else a first row of labels (text over data, as a header is
 * written).
 */
export function headerRows(sheet: Sheet): number {
	if (sheet.freeze?.rows) return sheet.freeze.rows;
	if (sheet.rows < 2) return 0;
	let labels = 0;
	for (let c = 0; c < sheet.cols; c++) {
		const cell = sheet.cells.get(key(0, c));
		if (numberOf(sheet, cell) !== null) return 0;
		if (cell?.value) labels++;
	}
	return labels ? 1 : 0;
}

const collator = new Intl.Collator(undefined, {
	numeric: true,
	sensitivity: "base",
});

/**
 * The sheet with its rows sorted and filtered as `how` says. Rows keep
 * their own addresses (`rowOrigins`), so the cell detail still names
 * the cell as the file has it. Merged cells below the header cannot
 * travel with a sort and are drawn apart; pictures and charts, which
 * sit over particular rows, are left out while the rows are moved.
 */
export function arrange(sheet: Sheet, how: Arrangement): Sheet {
	const { sort, filter } = how;
	const needle = filter?.text.trim().toLocaleLowerCase();
	if (!sort && !needle) return sheet;
	const top = headerRows(sheet);
	const valueAt = (r: number, c: number) =>
		sheet.cells.get(key(r, c))?.value ?? "";
	let rows: number[] = [];
	for (let r = top; r < sheet.rows; r++) rows.push(r);
	if (needle && filter)
		rows = rows.filter((r) =>
			valueAt(r, filter.col).toLocaleLowerCase().includes(needle),
		);
	if (sort) {
		const keys = new Map<number, { n: number | null; text: string }>();
		for (const r of rows) {
			const cell = sheet.cells.get(key(r, sort.col));
			keys.set(r, { n: numberOf(sheet, cell), text: cell?.value ?? "" });
		}
		rows.sort((a, b) => {
			const x = keys.get(a);
			const y = keys.get(b);
			if (!x || !y) return 0;
			// Empty cells go last whichever way the column is sorted.
			const emptyX = !x.text && x.n === null;
			const emptyY = !y.text && y.n === null;
			if (emptyX || emptyY) return emptyX === emptyY ? a - b : emptyX ? 1 : -1;
			// Numbers come before text, as in a spreadsheet.
			const order =
				x.n !== null && y.n !== null
					? x.n - y.n
					: x.n !== null
						? -1
						: y.n !== null
							? 1
							: collator.compare(x.text, y.text);
			return order * sort.dir || a - b;
		});
	}
	const order = [...Array(top).keys(), ...rows];
	// A filter that leaves nothing still leaves one empty row to draw.
	const blank = !order.length;
	if (blank) order.push(0);
	const at = new Map<number, number>();
	order.forEach((r, i) => at.set(r, i));
	const cells = new Map<number, GridCell>();
	if (!blank)
		for (const [k, cell] of sheet.cells) {
			const { r: origR, c } = cellCoords(k);
			const r = at.get(origR);
			if (r !== undefined) cells.set(key(r, c), cell);
		}
	const rowHeights = order.map((r) => sheet.rowHeights[r]);
	const rowPrefix = [0];
	for (const h of rowHeights)
		rowPrefix.push(rowPrefix[rowPrefix.length - 1] + h);
	return {
		...sheet,
		rows: order.length,
		rowHeights,
		rowPrefix,
		cells,
		rowOrigins: order.map((r) => sheet.rowOrigins[r] ?? r),
		merges: sheet.merges.filter((m) => m.r1 < top),
		objects: undefined,
	};
}
