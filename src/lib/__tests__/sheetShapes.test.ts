// @vitest-environment jsdom
import { strFromU8, strToU8, unzipSync, zipSync } from "fflate";
import { describe, expect, it } from "vitest";
import * as XLSX from "xlsx";
import { readShapes } from "../sheetShapes";
import { readXlsxStyles } from "../sheetStyles";
import { builtInLook } from "../tableStyles";
import { parseWorkbook } from "../workbookModel";

const NAMES =
	'xmlns:xdr="http://schemas.openxmlformats.org/drawingml/2006/spreadsheetDrawing" xmlns:a="http://schemas.openxmlformats.org/drawingml/2006/main" xmlns:c="http://schemas.openxmlformats.org/drawingml/2006/chart" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships" xmlns:mc="http://schemas.openxmlformats.org/markup-compatibility/2006"';
const RELS = "http://schemas.openxmlformats.org/officeDocument/2006";
const point = (name: string, col: number, row: number) =>
	`<xdr:${name}><xdr:col>${col}</xdr:col><xdr:colOff>0</xdr:colOff><xdr:row>${row}</xdr:row><xdr:rowOff>0</xdr:rowOff></xdr:${name}>`;
/** One thing over the cells from B2 to D4, as Excel places it. */
const placed = (what: string, [from, to] = [1, 4]) =>
	`<xdr:twoCellAnchor>${point("from", 1, from)}${point("to", 3, to)}${what}<xdr:clientData/></xdr:twoCellAnchor>`;
const box = (words: string, looks = "") =>
	`<xdr:sp><xdr:nvSpPr><xdr:cNvPr id="2" name="Box"/></xdr:nvSpPr><xdr:spPr><a:xfrm><a:off x="0" y="0"/><a:ext cx="1905000" cy="571500"/></a:xfrm><a:prstGeom prst="rect"/>${looks}</xdr:spPr><xdr:txBody><a:bodyPr anchor="ctr"/><a:p><a:r><a:rPr sz="1400" b="1"/><a:t>${words}</a:t></a:r></a:p></xdr:txBody></xdr:sp>`;
const frame = (inside: string) =>
	`<xdr:graphicFrame><xdr:nvGraphicFramePr><xdr:cNvPr id="3" name="Chart"/></xdr:nvGraphicFramePr><xdr:xfrm><a:off x="0" y="0"/><a:ext cx="0" cy="0"/></xdr:xfrm><a:graphic><a:graphicData>${inside}</a:graphicData></a:graphic></xdr:graphicFrame>`;

/** A workbook of ten rows with a drawing, a table, or both. */
function book(parts: {
	drawing?: string;
	table?: string;
	hide?: number[];
}): Uint8Array {
	const ws = XLSX.utils.aoa_to_sheet([
		["Item", "Cost", "Left"],
		["Rent", 900],
		["Food", 300],
		["Bus", 60],
		["Sum", 1260],
		...Array(5).fill(["x", 1]),
	]);
	if (parts.hide) {
		ws["!rows"] = [];
		for (const r of parts.hide) ws["!rows"][r] = { hidden: true };
	}
	const wb = XLSX.utils.book_new();
	XLSX.utils.book_append_sheet(wb, ws, "S");
	const files = unzipSync(
		new Uint8Array(XLSX.write(wb, { type: "array", bookType: "xlsx" })),
	);
	const at = "xl/worksheets/sheet1.xml";
	const rel = (id: string, kind: string, target: string) =>
		`<Relationship Id="${id}" Type="${RELS}/relationships/${kind}" Target="${target}"/>`;
	files[at] = strToU8(
		strFromU8(files[at])
			.replace("<worksheet ", `<worksheet xmlns:r="${RELS}/relationships" `)
			.replace(
				"</worksheet>",
				`${parts.drawing ? '<drawing r:id="rId1"/>' : ""}${parts.table ? '<tableParts count="1"><tablePart r:id="rId2"/></tableParts>' : ""}</worksheet>`,
			),
	);
	files["xl/worksheets/_rels/sheet1.xml.rels"] = strToU8(
		`<Relationships>${rel("rId1", "drawing", "../drawings/drawing1.xml")}${rel("rId2", "table", "../tables/table1.xml")}</Relationships>`,
	);
	if (parts.drawing) {
		files["xl/drawings/drawing1.xml"] = strToU8(
			`<xdr:wsDr ${NAMES}>${parts.drawing}</xdr:wsDr>`,
		);
		files["xl/drawings/_rels/drawing1.xml.rels"] = strToU8(
			`<Relationships>${rel("rId1", "chart", "../charts/chart1.xml")}</Relationships>`,
		);
		files["xl/charts/chart1.xml"] = strToU8("<c:chartSpace/>");
	}
	if (parts.table) files["xl/tables/table1.xml"] = strToU8(parts.table);
	return zipSync(files);
}

const open = (bytes: Uint8Array) => {
	const styles = readXlsxStyles(bytes);
	const result = parseWorkbook(
		XLSX,
		bytes.slice().buffer as ArrayBuffer,
		styles,
	);
	if (!result.ok) throw new Error("parse failed");
	return { styles, result, sheet: result.sheets[0] };
};

describe("what floats over an Excel sheet", () => {
	it("is read with its words, its fill and its line", () => {
		const fill =
			'<a:solidFill><a:srgbClr val="FFF2CC"/></a:solidFill><a:ln w="19050"><a:solidFill><a:schemeClr val="accent1"/></a:solidFill></a:ln>';
		const { result, sheet } = open(
			book({ drawing: placed(box("Pay by Friday", fill)) }),
		);
		const [object] = sheet.objects ?? [];
		expect(object).toMatchObject({ col: 1, w: 200, h: 60 });
		const [shape] = readShapes(object.shapeXml ?? "", result.theme ?? []);
		expect(shape).toMatchObject({
			geometry: "rect",
			fill: "#fff2cc",
			stand: "center",
			line: { width: 2, color: result.accents?.[0] },
		});
		expect(shape.paras[0].runs[0]).toMatchObject({
			text: "Pay by Friday",
			bold: true,
		});
	});

	it("keeps each shape of a group in its place", () => {
		const child = (x: number, words: string) =>
			box(words).replace('<a:off x="0"', `<a:off x="${x}"`);
		const group = `<xdr:grpSp><xdr:nvGrpSpPr><xdr:cNvPr id="9" name="Group"/></xdr:nvGrpSpPr><xdr:grpSpPr><a:xfrm><a:off x="0" y="0"/><a:ext cx="3810000" cy="571500"/><a:chOff x="0" y="0"/><a:chExt cx="3810000" cy="571500"/></a:xfrm></xdr:grpSpPr>${child(0, "left")}${child(1905000, "right")}</xdr:grpSp>`;
		const { sheet } = open(book({ drawing: placed(group) }));
		const shapes = readShapes(sheet.objects?.[0].shapeXml ?? "", []);
		expect(shapes.map((s) => [s.x, s.w, s.paras[0].runs[0].text])).toEqual([
			[0, 0.5, "left"],
			[0.5, 0.5, "right"],
		]);
	});

	it("shows a chart placed by its corners, as Excel writes every one", () => {
		const { sheet } = open(
			book({ drawing: placed(frame('<c:chart r:id="rId1"/>')) }),
		);
		expect(sheet.objects).toHaveLength(1);
		expect(sheet.objects?.[0].chartXml).toBeTruthy();
		expect(sheet.objects?.[0].w).toBeGreaterThan(100);
	});

	it("says what it can't draw, and not what older programs are told", () => {
		const newer = `<mc:AlternateContent><mc:Choice Requires="cx1">${frame("<other/>")}</mc:Choice><mc:Fallback>${box("Not available in your version")}</mc:Fallback></mc:AlternateContent>`;
		const { sheet } = open(book({ drawing: placed(newer) }));
		expect(sheet.objects).toHaveLength(1);
		expect(sheet.objects?.[0]).toMatchObject({ missing: "drawing" });
		expect(sheet.objects?.[0].shapeXml).toBeUndefined();
	});

	it("goes with the rows it lies on when they are hidden", () => {
		// (Its foot is some way into the last of them, as Excel has it.)
		const drawing = placed(box("Hidden"), [5, 7]).replace(
			"<xdr:row>7</xdr:row><xdr:rowOff>0<",
			"<xdr:row>7</xdr:row><xdr:rowOff>95250<",
		);
		expect(open(book({ drawing })).sheet.objects).toHaveLength(1);
		const { sheet } = open(book({ drawing, hide: [5, 6, 7] }));
		expect(sheet.objects).toBeUndefined();
	});
});

describe("Excel's table styles", () => {
	const table = (style: string, more = "") =>
		`<table ref="A1:C5" ${more}><tableStyleInfo name="${style}" showRowStripes="1"/></table>`;

	it("colour the headings, every other row and the totals", () => {
		const { result, sheet, styles } = open(
			book({ table: table("TableStyleMedium2", 'totalsRowCount="1"') }),
		);
		const look = (r: number, c: number) => {
			const cell = sheet.cells.find(
				([row, col]) => row === r && col === c,
			)?.[2];
			return result.styles?.[cell?.style ?? -1] ?? {};
		};
		const accent = styles?.accents[0];
		expect(look(0, 0)).toMatchObject({ fill: accent, bold: true });
		expect(look(1, 0).fill).toBeTruthy();
		expect(look(2, 0).fill).toBeUndefined();
		expect(look(3, 0).fill).toBe(look(1, 0).fill);
		expect(look(4, 0)).toMatchObject({ bold: true });
		// The blank third column is striped too, and nothing past the table.
		expect(look(1, 2).fill).toBe(look(1, 0).fill);
		expect(look(6, 0).fill).toBeUndefined();
		expect(sheet.bands?.length).toBeGreaterThan(0);
	});

	it("are only Excel's own sixty", () => {
		const shade = (i: number, tint = 0) => `${i}/${tint}`;
		const kinds = { Light: 21, Medium: 28, Dark: 11 };
		for (const [kind, many] of Object.entries(kinds)) {
			for (let n = 1; n <= many; n++)
				expect(builtInLook(`TableStyle${kind}${n}`, shade)).not.toBeNull();
			expect(builtInLook(`TableStyle${kind}${many + 1}`, shade)).toBeNull();
		}
		expect(builtInLook("", shade)).toBeNull();
	});
});
