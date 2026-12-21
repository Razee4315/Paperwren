/**
 * Table styles. A table's cells rarely carry their own look: they name
 * a style, kept in ppt/tableStyles.xml, that says what the header row,
 * the bands and the lines between cells look like. A file written by
 * something other than PowerPoint often names PowerPoint's usual style
 * without including it, so that one is built in.
 */

import { path, attrOf, kid, kids, xmlBool } from "./xml";

type Side = "top" | "right" | "bottom" | "left";

/** What the style gives one cell; the cell's own settings win. */
export interface CellLook {
	/** Holds the fill, as spPr would. */
	fill: Element | null;
	/** Or the theme's fill, by number. */
	fillRef: Element | null;
	/** Holds the text colour. */
	ink: Element | null;
	bold: boolean;
	italic: boolean;
	lines: Record<Side, Element | null>;
}

export interface TableStyles {
	cell(
		tblPr: Element | null,
		row: number,
		col: number,
		rows: number,
		cols: number,
	): CellLook;
}

const A = "http://schemas.openxmlformats.org/drawingml/2006/main";
/** "Medium Style 2" in each accent, then in plain black. */
const MEDIUM_2: Record<string, string> = {
	"{5C22544A-7EE6-4342-B048-85BDC9FD1C3A}": "accent1",
	"{21E4AEA4-8DFA-4A89-87EB-49C32662AFE0}": "accent2",
	"{F5AB1C69-6EDB-4FF4-983F-18BD219EF322}": "accent3",
	"{00A15C55-8517-42AA-B614-E9B94910E393}": "accent4",
	"{7DF18680-E054-41AD-8BC1-D1AEF772440D}": "accent5",
	"{93296810-A885-4BE3-A3E7-6D5BEEA58F35}": "accent6",
	"{073A0DAA-6AF3-43AB-8588-CEC1D06C72B9}": "dk1",
};
const GRID = "{5940675A-B579-460E-94D1-54222C63F5DA}";

function builtIn(id: string): Element | null {
	const accent = MEDIUM_2[id];
	if (!accent && id !== GRID) return null;
	const color = (name: string, tint?: number) =>
		`<a:solidFill><a:schemeClr val="${name}">${tint ? `<a:tint val="${tint}"/>` : ""}</a:schemeClr></a:solidFill>`;
	const lines = (name: string) =>
		`<a:tcBdr>${["left", "right", "top", "bottom", "insideH", "insideV"]
			.map((s) => `<a:${s}><a:ln w="12700">${color(name)}</a:ln></a:${s}>`)
			.join("")}</a:tcBdr>`;
	const part = (name: string, ink: string, body: string) =>
		`<a:${name}><a:tcTxStyle${ink === "lt1" ? ' b="on"' : ""}><a:schemeClr val="${ink}"/></a:tcTxStyle><a:tcStyle>${body}</a:tcStyle></a:${name}>`;
	const fill = (tint?: number) => `<a:fill>${color(accent, tint)}</a:fill>`;
	const xml = accent
		? part("wholeTbl", "dk1", lines("lt1") + fill(20000)) +
			part("band1H", "dk1", fill(40000)) +
			part("band1V", "dk1", fill(40000)) +
			["lastCol", "firstCol", "lastRow", "firstRow"]
				.map((name) => part(name, "lt1", fill()))
				.join("")
		: part("wholeTbl", "tx1", lines("tx1"));
	return new DOMParser().parseFromString(
		`<a:tblStyle xmlns:a="${A}">${xml}</a:tblStyle>`,
		"application/xml",
	).documentElement;
}

export function readTableStyles(root: Element | null): TableStyles {
	const byId = new Map<string, Element | null>();
	for (const style of kids(root, "tblStyle"))
		byId.set(attrOf(style, "styleId") ?? "", style);
	const styleOf = (tblPr: Element | null) => {
		const id = kid(tblPr, "tableStyleId")?.textContent?.trim();
		if (!id) return null;
		if (!byId.has(id)) byId.set(id, builtIn(id));
		return byId.get(id) ?? null;
	};
	return {
		cell(tblPr, row, col, rows, cols) {
			const look: CellLook = {
				fill: null,
				fillRef: null,
				ink: null,
				bold: false,
				italic: false,
				lines: { top: null, right: null, bottom: null, left: null },
			};
			const style = styleOf(tblPr);
			if (!style) return look;
			const on = (flag: string) => xmlBool(attrOf(tblPr, flag));
			const firstRow = on("firstRow") && row === 0;
			const lastRow = on("lastRow") && row === rows - 1;
			const firstCol = on("firstCol") && col === 0;
			const lastCol = on("lastCol") && col === cols - 1;
			// Least particular first; a later part covers an earlier one.
			const parts: Array<[string, inner: boolean]> = [["wholeTbl", true]];
			// Bands are counted from the first row that is not a heading.
			if (on("bandRow") && !firstRow && !lastRow)
				parts.push([
					(row - (on("firstRow") ? 1 : 0)) % 2 ? "band2H" : "band1H",
					false,
				]);
			if (on("bandCol") && !firstCol && !lastCol)
				parts.push([
					(col - (on("firstCol") ? 1 : 0)) % 2 ? "band2V" : "band1V",
					false,
				]);
			if (lastCol) parts.push(["lastCol", false]);
			if (firstCol) parts.push(["firstCol", false]);
			if (lastRow) parts.push(["lastRow", false]);
			if (firstRow) parts.push(["firstRow", false]);
			for (const [name, whole] of parts) {
				const part = kid(style, name);
				if (!part) continue;
				const text = kid(part, "tcTxStyle");
				if (text) {
					if (attrOf(text, "b")) look.bold = attrOf(text, "b") === "on";
					if (attrOf(text, "i")) look.italic = attrOf(text, "i") === "on";
					const holder = kids(text).some((e) => e.localName.endsWith("Clr"))
						? text
						: kid(text, "fontRef");
					if (kids(holder).some((e) => e.localName.endsWith("Clr")))
						look.ink = holder;
				}
				const cell = kid(part, "tcStyle");
				const fill = kid(cell, "fill");
				const fillRef = kid(cell, "fillRef");
				if (fill || fillRef) {
					look.fill = fill;
					look.fillRef = fillRef;
				}
				const lines = kid(cell, "tcBdr");
				const put = (side: Side, from: string) => {
					const line = path(lines, from, "ln") ?? path(lines, from, "lnRef");
					if (line) look.lines[side] = line;
				};
				if (whole) {
					put("top", row === 0 ? "top" : "insideH");
					put("bottom", row === rows - 1 ? "bottom" : "insideH");
					put("left", col === 0 ? "left" : "insideV");
					put("right", col === cols - 1 ? "right" : "insideV");
				} else {
					put("top", "top");
					put("bottom", "bottom");
					put("left", "left");
					put("right", "right");
				}
			}
			return look;
		},
	};
}
