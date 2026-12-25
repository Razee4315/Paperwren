// @vitest-environment jsdom
import { strToU8, zipSync } from "fflate";
import { describe, expect, it } from "vitest";
import {
	indentTables,
	renderDocx,
	sanitizeDocx,
	sanitizeDocxCss,
} from "./docxRender";

const W =
	'xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main"';

/** A one-part .docx whose body is `body`. */
function docx(body: string): ArrayBuffer {
	const zip = zipSync({
		"[Content_Types].xml": strToU8(
			'<?xml version="1.0"?><Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"><Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/><Default Extension="xml" ContentType="application/xml"/><Override PartName="/word/document.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.document.main+xml"/></Types>',
		),
		"_rels/.rels": strToU8(
			'<?xml version="1.0"?><Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" Target="word/document.xml"/></Relationships>',
		),
		"word/document.xml": strToU8(
			`<?xml version="1.0"?><w:document ${W}><w:body>${body}</w:body></w:document>`,
		),
	});
	return zip.buffer.slice(zip.byteOffset, zip.byteOffset + zip.byteLength);
}

const table = (props: string) =>
	`<w:tbl><w:tblPr>${props}</w:tblPr><w:tblGrid><w:gridCol w:w="2000"/></w:tblGrid><w:tr><w:tc><w:p><w:r><w:t>x</w:t></w:r></w:p></w:tc></w:tr></w:tbl>`;

async function parsed(body: string) {
	const { parseAsync } = await import("docx-preview");
	const doc = await parseAsync(docx(body), { keepOrigin: true } as never);
	const tables: Array<{ cssStyle?: Record<string, string> }> = [];
	const walk = (n: { type?: string; children?: unknown[] }) => {
		if (n.type === "table") tables.push(n as never);
		for (const c of n.children ?? []) walk(c as never);
	};
	walk(doc.documentPart.body);
	return { doc, tables };
}

describe("a Word table's indent", () => {
	it("pulls a table into the margin as Word does", async () => {
		const { doc, tables } = await parsed(
			`${table('<w:tblW w:w="9000" w:type="dxa"/><w:tblInd w:w="-1026" w:type="dxa"/>')}<w:p/>${table("")}`,
		);
		expect(indentTables(doc)).toBe(1);
		expect(tables[0].cssStyle?.["margin-left"]).toBe("-51.3pt");
		expect(tables[1].cssStyle?.["margin-left"]).toBeUndefined();
	});

	it("leaves a centred table where it centres itself", async () => {
		const { doc, tables } = await parsed(
			table('<w:jc w:val="center"/><w:tblInd w:w="400" w:type="dxa"/>'),
		);
		indentTables(doc);
		expect(tables[0].cssStyle?.["margin-left"]).toBe("auto");
	});
});

describe("DOCX sanitization", () => {
	it("refuses altChunk iframes during renderDocx and strips dangerous elements", async () => {
		const zip = zipSync({
			"[Content_Types].xml": strToU8(
				'<?xml version="1.0"?><Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"><Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/><Default Extension="xml" ContentType="application/xml"/><Default Extension="html" ContentType="text/html"/><Override PartName="/word/document.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.document.main+xml"/></Types>',
			),
			"_rels/.rels": strToU8(
				'<?xml version="1.0"?><Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" Target="word/document.xml"/></Relationships>',
			),
			"word/_rels/document.xml.rels": strToU8(
				'<?xml version="1.0"?><Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rIdChunk" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/aFChunk" Target="chunk.html"/></Relationships>',
			),
			"word/chunk.html": strToU8(
				"<html><body><script>window.pwned=1</script><p>chunk</p></body></html>",
			),
			"word/document.xml": strToU8(
				`<?xml version="1.0"?><w:document ${W} xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships"><w:body><w:p><w:r><w:t>Hello</w:t></w:r></w:p><w:altChunk r:id="rIdChunk"/></w:body></w:document>`,
			),
		});
		const into = document.createElement("div");
		await renderDocx(
			zip.buffer.slice(zip.byteOffset, zip.byteOffset + zip.byteLength),
			into,
			{ inWrapper: true },
			false,
		);
		expect(into.querySelector("iframe")).toBeNull();
		expect(into.querySelector("script")).toBeNull();
		expect(into.textContent).toContain("Hello");

		const host = document.createElement("div");
		host.innerHTML =
			'<div class="docx-wrapper"><iframe srcdoc="<script>1</script>"></iframe><svg><a href="javascript:alert(1)">x</a></svg><form><button formaction="https://evil.test" onclick="alert(1)">Go</button></form><p onclick="bad()" onmouseover="bad()">Safe</p></div>';
		sanitizeDocx(host);
		expect(host.querySelector("iframe, svg, form, button")).toBeNull();
		const p = host.querySelector("p");
		expect(p?.getAttribute("onclick")).toBeNull();
		expect(p?.getAttribute("onmouseover")).toBeNull();
		expect(p?.textContent).toBe("Safe");
	});

	it("blocks CSS Nesting escapes inside declarations", () => {
		const css =
			".docx-wrapper p { color: red; & body { display: none; background: black; } :root { --bg: red; } font-weight: bold; }";
		const out = sanitizeDocxCss(css);
		expect(out).toContain("color: red");
		expect(out).toContain("font-weight: bold");
		expect(out).not.toContain("display: none");
		expect(out).not.toContain("background: black");
		expect(out).not.toContain("--bg");
		expect(out).not.toContain(":root");
	});

	it("strips @font-face, @property, @layer, @scope, and @import rules", () => {
		const css = `
			@import url("https://evil.test/a.css");
			@font-face { font-family: "Manrope"; src: url("https://evil.test/f.woff2"); }
			@property --bg { syntax: "*"; inherits: true; initial-value: red; }
			@layer base { body { display: none; } }
			@scope (.docx-wrapper) { p { color: green; } }
			.docx-wrapper p { color: navy; content: "\\2022"; }
		`;
		const out = sanitizeDocxCss(css);
		expect(out).not.toContain("@import");
		expect(out).not.toContain("@font-face");
		expect(out).not.toContain("@property");
		expect(out).not.toContain("@layer");
		expect(out).not.toContain("@scope");
		expect(out).not.toContain("evil.test");
		expect(out).toContain("color: navy");
		expect(out).toContain('content: "\\2022"');
	});

	it("blocks comment-split url() bypasses in stylesheets and inline styles", () => {
		const css =
			".docx-wrapper p { background: u/**/rl(https://evil.test/a.png); color: blue; }";
		const out = sanitizeDocxCss(css);
		expect(out).not.toContain("evil.test");
		expect(out).not.toContain("background");
		expect(out).toContain("color: blue");

		const host = document.createElement("div");
		host.innerHTML =
			'<div class="docx-wrapper"><p style="background: u/**/rl(https://evil.test/b.png); color: green">Hi</p></div>';
		sanitizeDocx(host);
		const style = host.querySelector("p")?.getAttribute("style") ?? "";
		expect(style).not.toContain("evil.test");
		expect(style).not.toContain("background");
		expect(style).toContain("color: green");
	});

	it("strips position: fixed and position: sticky in styles and inline attributes", () => {
		const css =
			".docx-wrapper .box { position: fixed; top: 0; } .docx-wrapper .bar { position:/**/sticky; left: 0; }";
		const out = sanitizeDocxCss(css);
		expect(out).not.toContain("fixed");
		expect(out).not.toContain("sticky");
		expect(out).toContain("top: 0");
		expect(out).toContain("left: 0");

		const host = document.createElement("div");
		host.innerHTML =
			'<div class="docx-wrapper"><div style="position: fixed; inset: 0; color: black">Overlay</div></div>';
		sanitizeDocx(host);
		const style =
			host.querySelector(".docx-wrapper > div")?.getAttribute("style") ?? "";
		expect(style).not.toContain("fixed");
		expect(style).toContain("color: black");
	});
});
