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
	renderChanges = false,
): Promise<{
	root: HTMLElement;
	charts: number;
	css: string;
	tracked: boolean;
}> {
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
	const { charts, tracked } = await renderDocx(
		zip.buffer.slice(zip.byteOffset, zip.byteOffset + zip.byteLength),
		root,
		{
			breakPages: true,
			renderFootnotes: true,
			renderEndnotes: true,
			renderChanges,
		},
		paper,
	);
	if (paper) await printWordCharts(charts);
	let css = "";
	for (const style of root.querySelectorAll("style")) {
		css += style.textContent;
		style.remove();
	}
	return { root, charts: charts.length, css, tracked };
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

describe("lists as Word has them", () => {
	const numbering = `<w:numbering>${[
		["1", "\uf0b7", "Symbol", ""],
		["2", "\uf0a7", "Wingdings", ""],
		["3", "%1.", "Symbol", ""],
		["4", "\u2013", "Calibri", '<w:suff w:val="space"/>'],
	]
		.map(
			([id, text, font, more]) =>
				`<w:abstractNum w:abstractNumId="${id}"><w:lvl w:ilvl="0"><w:start w:val="1"/><w:numFmt w:val="${text.includes("%") ? "decimal" : "bullet"}"/>${more}<w:lvlText w:val="${text}"/><w:pPr><w:ind w:left="720" w:hanging="360"/></w:pPr><w:rPr><w:rFonts w:ascii="${font}" w:hAnsi="${font}"/></w:rPr></w:lvl></w:abstractNum>`,
		)
		.join(
			"",
		)}${["1", "2", "3", "4"].map((id) => `<w:num w:numId="${id}"><w:abstractNumId w:val="${id}"/></w:num>`).join("")}</w:numbering>`;
	const styles =
		'<w:styles><w:style w:type="paragraph" w:default="1" w:styleId="Normal"><w:name w:val="Normal"/></w:style><w:style w:type="paragraph" w:styleId="ListParagraph"><w:name w:val="List Paragraph"/><w:basedOn w:val="Normal"/><w:pPr><w:contextualSpacing/></w:pPr></w:style></w:styles>';
	const item = (n: number, text: string, more = "") =>
		`<w:p><w:pPr><w:pStyle w:val="ListParagraph"/>${more}<w:numPr><w:ilvl w:val="0"/><w:numId w:val="${n}"/></w:numPr></w:pPr>${run(text)}</w:p>`;

	it("draws the bullets of fonts a phone does not have", async () => {
		const { css, root } = await render(
			[1, 2, 3, 4].map((n) => item(n, `item ${n}`)).join(""),
			[
				["numbering.xml", "rN", "numbering", numbering],
				["styles.xml", "rS", "styles", styles],
			],
		);
		expect(css).toContain('content: "•\\9"');
		expect(css).toContain('content: "▪\\9"');
		expect(css).not.toMatch(/[\uf000-\uf0ff]/);
		expect(css).not.toMatch(/font-family: (Symbol|Wingdings)/);
		// A tab after the number: the words line up. A space: they follow it.
		expect(
			[...root.querySelectorAll("p")].map((p) => "item" in p.dataset),
		).toEqual([true, true, true, false]);
	});

	it("leaves no space between items of one style, and keeps it around them", async () => {
		const spaced = '<w:spacing w:before="120" w:after="200"/>';
		const { root } = await render(
			para(run("before")) +
				item(1, "one", spaced) +
				item(1, "two", spaced) +
				para(run("after")),
			[
				["numbering.xml", "rN", "numbering", numbering],
				["styles.xml", "rS", "styles", styles],
			],
		);
		const [, one, two] = root.querySelectorAll("p");
		expect([one.style.marginTop, one.style.marginBottom]).toEqual([
			"6pt",
			"0pt",
		]);
		expect([two.style.marginTop, two.style.marginBottom]).toEqual([
			"0pt",
			"10pt",
		]);
	});

	it("gives a paragraph with no style the document's usual one", async () => {
		const { css, root } = await render(para(run("plain")), [
			[
				"styles.xml",
				"rS",
				"styles",
				'<w:styles><w:docDefaults><w:rPrDefault><w:rPr><w:sz w:val="22"/></w:rPr></w:rPrDefault></w:docDefaults><w:style w:type="paragraph" w:default="1" w:styleId="Normal"><w:name w:val="Normal"/><w:rPr><w:sz w:val="28"/></w:rPr></w:style></w:styles>',
			],
		]);
		expect(root.querySelector("p")?.className).toBe("docx_normal");
		expect(css).toMatch(/p\.docx_normal span \{[^}]*font-size: 14\.00pt/);
	});

	it("writes ticks, boxes and signs given in a symbol font", async () => {
		const sym = (font: string, char: string) =>
			`<w:r><w:sym w:font="${font}" w:char="${char}"/></w:r>`;
		const { root } = await render(
			para(
				sym("Wingdings", "F0FE"),
				sym("Wingdings 2", "F050"),
				sym("Symbol", "F061"),
				sym("Symbol", "F0B3"),
				run("\uf0fc", '<w:rFonts w:ascii="Wingdings" w:hAnsi="Wingdings"/>'),
			),
		);
		expect(said(root)).toBe("☑✓α≥✓");
	});
});

describe("tracked changes", () => {
	const who = (name: string, date = "2026-03-04T09:30:00Z") =>
		`w:id="1" w:author="${name}" w:date="${date}"`;
	const gone = (text: string) =>
		`<w:del ${who("Anna")}><w:r><w:delText xml:space="preserve">${text}</w:delText></w:r></w:del>`;
	const added = (text: string) => `<w:ins ${who("Omar")}>${run(text)}</w:ins>`;
	const cell = (...inside: string[]) => `<w:tc>${para(...inside)}</w:tc>`;
	const body = [
		para(run("The fee is "), gone("500"), added("900"), run(".")),
		para(
			`<w:pPr><w:rPr><w:del ${who("Anna")}/></w:rPr></w:pPr>`,
			run("Joined"),
		),
		para(`<w:moveFrom ${who("Anna")}>${run("moved")}</w:moveFrom>`),
		para(`<w:moveTo ${who("Anna")}>${run("moved")}</w:moveTo>`),
		`<w:tbl><w:tr>${cell(run("kept"))}</w:tr><w:tr><w:trPr><w:del ${who("Anna")}/></w:trPr>${cell(gone("row"))}</w:tr></w:tbl>`,
		para(
			`<w:hyperlink w:anchor="a">${run("see ")}${added("this")}${gone("that")}</w:hyperlink>`,
		),
	].join("");

	it("reads as the finished text, and the file is said to have some", async () => {
		const { root, tracked } = await render(body);
		expect(tracked).toBe(true);
		expect(root.querySelector("ins, del")).toBeNull();
		expect(said(root)).toBe("The fee is 900.Joinedmovedkeptsee this");
		expect(root.querySelectorAll("tr")).toHaveLength(1);
	});

	it("draws what went and what came, with who and when", async () => {
		const { root } = await render(body, [], true, true);
		const marks = (name: string) =>
			[...root.querySelectorAll<HTMLElement>(name)].map((el) => el.textContent);
		expect(marks("del")).toEqual(["500", "¶", "moved", "row", "that"]);
		expect(marks("ins")).toEqual(["900", "moved", "this"]);
		// Word writes the author's own clock: it is not moved to another zone.
		const first = root.querySelector<HTMLElement>("del");
		expect(first?.title).toMatch(/^Removed · Anna · .*2026.*9:30/);
		expect(first?.hasAttribute("datetime")).toBe(false);
		expect(root.querySelector<HTMLElement>("ins")?.title).toContain("Omar");
		const rows = root.querySelectorAll<HTMLElement>("tr");
		expect(rows).toHaveLength(2);
		expect(rows[0].title).toBe("");
		expect(rows[1].className).toContain("pw-row-del");
		expect(rows[1].title).toContain("Removed · Anna");
		// What changed in a link is still in one.
		expect(root.querySelector("ins a")?.textContent).toBe("this");
		expect(root.querySelector("del a")?.textContent).toBe("that");
	});

	it("says nothing of a change of looks alone", async () => {
		const { tracked } = await render(
			para(
				run("bold", `<w:b/><w:rPrChange ${who("Anna")}><w:rPr/></w:rPrChange>`),
			),
		);
		expect(tracked).toBe(false);
	});
});

describe("a page put into the file whole", () => {
	const chunk = (name: string, content: string) =>
		render('<w:altChunk r:id="rId9"/>', [[name, "rId9", "aFChunk", content]]);

	it("is read as the document's own words", async () => {
		const { root } = await chunk(
			"page.html",
			'<html><head><script>window.ran = true</script></head><body onload="x()"><h1>Offer letter</h1><p>Dear <b>Sam</b></p><img src="http://example.com/a.png" alt="Logo"></body></html>',
		);
		expect(said(root)).toBe("Offer letterDear SamLogo");
		expect(root.querySelector("script, iframe, img, [onload]")).toBeNull();
		expect(root.querySelector("p")?.className).toContain("docx_heading1");
	});

	it("says so where it cannot be read", async () => {
		const { root } = await chunk("inner.docx", "PK");
		expect(said(root)).toBe("Part of this document can't be shown.");
	});
});
