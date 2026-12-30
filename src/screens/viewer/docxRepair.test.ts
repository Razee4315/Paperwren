// @vitest-environment jsdom
import { strToU8, zipSync } from "fflate";
import { describe, expect, it } from "vitest";
import { levelFormats, renderDocx } from "./docxRender";
import { printWordCharts } from "./printContent";

const NS = [
	'xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main"',
	'xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships"',
	'xmlns:m="http://schemas.openxmlformats.org/officeDocument/2006/math"',
	'xmlns:mc="http://schemas.openxmlformats.org/markup-compatibility/2006"',
	'xmlns:wp="http://schemas.openxmlformats.org/drawingml/2006/wordprocessingDrawing"',
	'xmlns:a="http://schemas.openxmlformats.org/drawingml/2006/main"',
	'xmlns:wps="http://schemas.microsoft.com/office/word/2010/wordprocessingShape"',
	'xmlns:v="urn:schemas-microsoft-com:vml"',
	'xmlns:c="http://schemas.openxmlformats.org/drawingml/2006/chart"',
	'xmlns:dgm="http://schemas.openxmlformats.org/drawingml/2006/diagram"',
	'xmlns:dsp="http://schemas.microsoft.com/office/drawing/2008/diagram"',
].join(" ");
const REL =
	"http://schemas.openxmlformats.org/officeDocument/2006/relationships/";

const run = (text: string, look = "") =>
	`<w:r>${look && `<w:rPr>${look}</w:rPr>`}<w:t xml:space="preserve">${text}</w:t></w:r>`;
const para = (...inside: string[]) => `<w:p>${inside.join("")}</w:p>`;
const field = (code: string, shown: string) =>
	`<w:r><w:fldChar w:fldCharType="begin"/></w:r><w:r><w:instrText> ${code} </w:instrText></w:r><w:r><w:fldChar w:fldCharType="separate"/></w:r>${run(shown)}<w:r><w:fldChar w:fldCharType="end"/></w:r>`;

/** A .docx of these parts: [name, relation id, relation type, XML]. */
async function render(
	body: string,
	parts: Array<[string, string, string, string]> = [],
	paper = true,
): Promise<{ root: HTMLElement; charts: number }> {
	const zip = zipSync({
		"[Content_Types].xml": strToU8(
			'<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"><Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/><Default Extension="xml" ContentType="application/xml"/><Override PartName="/word/document.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.document.main+xml"/></Types>',
		),
		"_rels/.rels": strToU8(
			`<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="${REL}officeDocument" Target="word/document.xml"/></Relationships>`,
		),
		"word/_rels/document.xml.rels": strToU8(
			`<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">${parts.map(([name, id, type]) => `<Relationship Id="${id}" Type="${type.includes("/") ? type : REL + type}" Target="${name}"/>`).join("")}</Relationships>`,
		),
		"word/document.xml": strToU8(
			`<w:document ${NS}><w:body>${body}</w:body></w:document>`,
		),
		...Object.fromEntries(
			parts.map(([name, , , xml]) => [
				`word/${name}`,
				strToU8(xml.replace(/^<([\w:]+)/, `<$1 ${NS}`)),
			]),
		),
	});
	const root = document.createElement("div");
	const charts = await renderDocx(
		zip.buffer.slice(zip.byteOffset, zip.byteOffset + zip.byteLength),
		root,
		{ breakPages: true, renderFootnotes: true, renderEndnotes: true },
		paper,
	);
	if (paper) await printWordCharts(charts);
	for (const style of root.querySelectorAll("style")) style.remove();
	return { root, charts: charts.length };
}

const said = (root: HTMLElement) =>
	(root.textContent ?? "").replace(/\s+/g, " ").trim();

const drawing = (data: string, anchored = "") =>
	`<w:r><w:drawing><wp:${anchored ? "anchor" : "inline"}>${anchored}<wp:extent cx="1270000" cy="635000"/><a:graphic><a:graphicData uri="x">${data}</a:graphicData></a:graphic></wp:${anchored ? "anchor" : "inline"}></w:drawing></w:r>`;

describe("text docx-preview passes over", () => {
	it("keeps captions, moved text, unbreaking hyphens and form answers", async () => {
		const { root } = await render(
			para(
				run("Figure "),
				`<w:fldSimple w:instr=" SEQ Figure ">${run("7")}</w:fldSimple>`,
			) +
				para(
					`<w:moveTo w:id="1" w:author="a">${run("moved here")}</w:moveTo>`,
				) +
				para(
					"<w:r><w:t>555</w:t><w:noBreakHyphen/><w:t>0100</w:t></w:r>",
					`<w:customXml w:element="x">${run(" wrapped")}</w:customXml>`,
				) +
				para(
					'<w:r><w:fldChar w:fldCharType="begin"><w:ffData><w:checkBox><w:default w:val="0"/><w:checked/></w:checkBox></w:ffData></w:fldChar></w:r><w:r><w:instrText> FORMCHECKBOX </w:instrText></w:r><w:r><w:fldChar w:fldCharType="end"/></w:r>',
					run(" agreed"),
				),
		);
		expect(said(root)).toBe("Figure 7moved here555\u20110100 wrapped☒ agreed");
	});

	it("keeps rows and cells inside content controls, not deleted rows", async () => {
		const cell = (text: string) => `<w:tc>${para(run(text))}</w:tc>`;
		const { root } = await render(
			`<w:tbl><w:tblGrid><w:gridCol w:w="2000"/><w:gridCol w:w="2000"/></w:tblGrid><w:sdt><w:sdtPr/><w:sdtContent><w:tr>${cell("one")}<w:sdt><w:sdtContent>${cell("two")}</w:sdtContent></w:sdt></w:tr></w:sdtContent></w:sdt><w:tr><w:trPr><w:del w:id="1"/></w:trPr>${cell("gone")}</w:tr></w:tbl>`,
		);
		expect(root.querySelectorAll("td")).toHaveLength(2);
		expect(said(root)).toBe("onetwo");
	});

	it("draws a formula, also one that says nothing of its brackets", async () => {
		const part = (name: string, text: string) =>
			`<m:${name}><m:r><m:t>${text}</m:t></m:r></m:${name}>`;
		const { root } = await render(
			para(
				`<m:oMath><m:d>${part("e", "a")}</m:d><m:sSubSup>${part("e", "x")}${part("sub", "i")}${part("sup", "2")}</m:sSubSup></m:oMath>`,
			),
		);
		expect(root.querySelector("math")).not.toBeNull();
		expect(root.querySelector("msup msub")).not.toBeNull();
		for (const text of ["a", "x", "i", "2"])
			expect(root.querySelector("math")?.textContent).toContain(text);
	});
});

describe("numbers a Word file asks for", () => {
	it("preserves each section's own cached page count", async () => {
		const { root } = await render(
			para(field("SECTIONPAGES", "2")) +
				para(`<w:fldSimple w:instr="SECTIONPAGES">${run("3")}</w:fldSimple>`),
		);
		expect(said(root)).toBe("23");
	});
	const breakPage = '<w:r><w:br w:type="page"/></w:r>';
	it("gives each page its own number", async () => {
		const { root } = await render(
			`${para(run("one"), breakPage, run("two"))}<w:sectPr><w:footerReference w:type="default" r:id="rF"/><w:pgNumType w:start="4"/></w:sectPr>`,
			[
				[
					"footer1.xml",
					"rF",
					"footer",
					`<w:ftr>${para(run("Page "), field("PAGE", "1"), run(" of "), field("NUMPAGES", "9"))}</w:ftr>`,
				],
			],
		);
		expect(
			[...root.querySelectorAll("footer")].map((f) => f.textContent),
		).toEqual(["Page 4 of 2", "Page 5 of 2"]);
	});

	it("counts footnotes through the document, each once", async () => {
		const raised = (id: number) =>
			`<w:r><w:rPr><w:vertAlign w:val="superscript"/></w:rPr><w:footnoteReference w:id="${id}"/></w:r>`;
		const note = (id: number) =>
			`<w:footnote w:id="${id}">${para(run(`note ${id}`))}</w:footnote>`;
		const { root } = await render(
			para(run("a"), raised(2), breakPage, run("b"), raised(3)),
			[
				[
					"footnotes.xml",
					"rN",
					"footnotes",
					`<w:footnotes>${note(2)}${note(3)}</w:footnotes>`,
				],
			],
		);
		expect([...root.querySelectorAll("sup")].map((s) => s.textContent)).toEqual(
			["1", "2"],
		);
		expect(
			[...root.querySelectorAll("ol")].map((l) => [l.start, l.children.length]),
		).toEqual([
			[1, 1],
			[2, 1],
		]);
	});

	it("writes each level of a list label in its own way", () => {
		expect(
			levelFormats(
				'content: counter(docx-num-3-0, lower-alpha)"."counter(docx-num-3-1, lower-alpha)")"',
				[
					{ id: "3", level: 0, format: "decimal" },
					{ id: "3", level: 1, format: "lowerLetter" },
				],
				(f) => ({ decimal: "decimal", lowerLetter: "lower-alpha" })[f],
			),
		).toBe(
			'content: counter(docx-num-3-0, decimal)"."counter(docx-num-3-1, lower-alpha)")"',
		);
	});
});

describe("drawings docx-preview leaves out", () => {
	const box = (text: string) =>
		`<wps:wsp><wps:spPr><a:prstGeom prst="rect"/><a:solidFill><a:srgbClr val="FFF2CC"/></a:solidFill></wps:spPr><wps:txbx><w:txbxContent>${para(run(text))}</w:txbxContent></wps:txbx><wps:bodyPr/></wps:wsp>`;

	it("shows a text box once, floated beside the text", async () => {
		const floating = drawing(
			box("In a box"),
			'<wp:positionH relativeFrom="column"><wp:align>right</wp:align></wp:positionH><wp:positionV relativeFrom="paragraph"/><wp:wrapSquare/>',
		);
		const { root } = await render(
			para(
				run("Beside"),
				floating.replace(
					/^<w:r>(.*)<\/w:r>$/,
					`<w:r><mc:AlternateContent><mc:Choice>$1</mc:Choice><mc:Fallback><w:pict><v:rect><v:textbox><w:txbxContent>${para(run("In a box"))}</w:txbxContent></v:textbox></v:rect></w:pict></mc:Fallback></mc:AlternateContent></w:r>`,
				),
			),
		);
		expect(said(root)).toBe("In a boxBeside");
		expect(root.querySelector<HTMLElement>(".pw-shape")?.style.float).toBe(
			"right",
		);
	});

	it("shows an older box, and puts it in line without paper", async () => {
		const old = para(
			`<w:r><w:pict><v:shape style="position:absolute;width:90pt;height:30pt" fillcolor="#fff;x:url(y)"><v:textbox><w:txbxContent>${para(run("Old box"))}</w:txbxContent></v:textbox></v:shape></w:pict></w:r>`,
		);
		const { root } = await render(old, [], false);
		const shape = root.querySelector<HTMLElement>(".pw-shape");
		expect(said(root)).toBe("Old box");
		expect(shape?.style.float).toBe("");
		expect(shape?.style.display).toBe("block");
		expect(root.innerHTML).not.toContain("url(");
	});

	it("draws a chart, and says so where it cannot", async () => {
		const chart = (kind: string) =>
			`<c:chartSpace><c:chart><c:plotArea><c:${kind}><c:barDir val="col"/><c:ser><c:val><c:numLit><c:ptCount val="1"/><c:pt idx="0"><c:v>3</c:v></c:pt></c:numLit></c:val></c:ser></c:${kind}></c:plotArea></c:chart></c:chartSpace>`;
		const { root, charts } = await render(
			para(drawing('<c:chart r:id="rA"/>')) +
				para(drawing('<c:chart r:id="rB"/>')) +
				para(drawing('<c:chart r:id="missing"/>')),
			[
				["charts/chart1.xml", "rA", "chart", chart("barChart")],
				["charts/chart2.xml", "rB", "chart", chart("surfaceChart")],
			],
		);
		expect(charts).toBe(1);
		expect(
			root.querySelectorAll('svg[data-testid="slide-chart"]'),
		).toHaveLength(1);
		expect(
			[...root.querySelectorAll(".pw-unavailable")].map((e) => e.textContent),
		).toEqual(["Chart preview unavailable", "A drawing here can't be shown."]);
	});

	it("shows the words of a diagram as the file last drew it", async () => {
		const { root } = await render(para(drawing('<dgm:relIds r:dm="rD"/>')), [
			[
				"diagrams/data1.xml",
				"rD",
				"diagramData",
				'<dgm:dataModel><a:ext uri="u"><dsp:dataModelExt relId="rW"/></a:ext></dgm:dataModel>',
			],
			[
				"diagrams/drawing1.xml",
				"rW",
				"http://schemas.microsoft.com/office/2007/relationships/diagramDrawing",
				'<dsp:drawing><dsp:spTree><dsp:sp><dsp:spPr><a:xfrm><a:off x="0" y="0"/><a:ext cx="635000" cy="635000"/></a:xfrm><a:prstGeom prst="rect"/></dsp:spPr><dsp:txBody><a:p><a:r><a:t>Step one</a:t></a:r></a:p></dsp:txBody></dsp:sp></dsp:spTree></dsp:drawing>',
			],
		]);
		expect(said(root)).toBe("Step one");
	});
});
