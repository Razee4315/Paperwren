// @vitest-environment jsdom
import { readFileSync } from "node:fs";
import { strToU8, zipSync } from "fflate";
import { describe, expect, it } from "vitest";
import {
	applyAlt,
	pictureWords,
	sanitizeDocx,
} from "../../screens/viewer/docxRender";
import { parseEpub } from "../epub";
import { parseOdp, parseOdt } from "../office/odf";
import { parsePptx } from "../pptx/parse";
import { readXlsxStyles } from "../sheetStyles";

const PNG = Uint8Array.from([
	0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0, 0, 0, 0,
]);
const NS =
	'xmlns:office="urn:oasis:names:tc:opendocument:xmlns:office:1.0" xmlns:text="urn:oasis:names:tc:opendocument:xmlns:text:1.0" xmlns:draw="urn:oasis:names:tc:opendocument:xmlns:drawing:1.0" xmlns:svg="urn:oasis:names:tc:opendocument:xmlns:svg-compatible:1.0" xmlns:xlink="http://www.w3.org/1999/xlink"';
const frame = (words: string) =>
	`<draw:frame svg:width="2cm" svg:height="2cm"><draw:image xlink:href="Pictures/a.png"/>${words}</draw:frame>`;
const odf = (body: string) =>
	zipSync({
		"content.xml": strToU8(
			`<?xml version="1.0"?><office:document-content ${NS}><office:body>${body}</office:body></office:document-content>`,
		),
		"Pictures/a.png": PNG,
	});

describe("the words a file gives its pictures", () => {
	it("are kept from an OpenDocument text", () => {
		const doc = parseOdt(
			odf(
				`<office:text><text:p>${frame("<svg:desc>A boat on a lake</svg:desc>")}</text:p></office:text>`,
			),
		);
		expect(JSON.stringify(doc)).toContain('"alt":"A boat on a lake"');
	});

	it("are kept from OpenDocument slides, by title when that is all", () => {
		const deck = parseOdp(
			odf(
				`<office:presentation><draw:page>${frame("<svg:title>Two boats</svg:title>")}</draw:page></office:presentation>`,
			),
		);
		expect(JSON.stringify(deck)).toContain('"alt":"Two boats"');
	});

	it("are kept from PowerPoint, Excel and a book's drawings", () => {
		const read = (name: string) =>
			new Uint8Array(readFileSync(`fixtures/${name}`));
		const deck = parsePptx(read("viewer-regressions/effects.pptx"));
		expect(
			deck.slides[0].elements.some(
				(el) => el.kind === "image" && el.alt === "_effects-picture.png",
			),
		).toBe(true);
		const sheets = readXlsxStyles(read("viewer-regressions/grid.xlsx"));
		const anchors = [...(sheets?.anchors.values() ?? [])].flat();
		expect(anchors.some((a) => a.alt === "Picture")).toBe(true);
		const page =
			'<html xmlns="http://www.w3.org/1999/xhtml"><body><svg xmlns="http://www.w3.org/2000/svg" xmlns:xlink="http://www.w3.org/1999/xlink" viewBox="0 0 3 4"><title>The cover: a wren</title><image xlink:href="a.png"/></svg></body></html>';
		const book = parseEpub(
			zipSync({
				"META-INF/container.xml": strToU8(
					'<container xmlns="urn:oasis:names:tc:opendocument:xmlns:container"><rootfiles><rootfile full-path="b.opf"/></rootfiles></container>',
				),
				"b.opf": strToU8(
					'<package xmlns="http://www.idpf.org/2007/opf"><manifest><item id="c" href="c.xhtml" media-type="application/xhtml+xml"/><item id="p" href="a.png" media-type="image/png"/></manifest><spine><itemref idref="c"/></spine></package>',
				),
				"c.xhtml": strToU8(page),
				"a.png": PNG,
			}),
		);
		expect(JSON.stringify(book)).toContain("The cover: a wren");
	});

	it("reach the right picture of a Word file, past one without words", () => {
		const W = "http://schemas.openxmlformats.org/drawingml/2006";
		const R =
			"http://schemas.openxmlformats.org/officeDocument/2006/relationships";
		const inline = (id: string, descr: string) =>
			`<wp:inline><wp:docPr id="1" name="p"${descr}/><a:blip r:embed="${id}"/></wp:inline>`;
		const xml = new DOMParser().parseFromString(
			`<d xmlns:wp="${W}/wordprocessingDrawing" xmlns:a="${W}/main" xmlns:r="${R}">${inline("r1", "")}${inline("r1", ' descr="A red bus"')}${inline("r2", ' title="A map"')}</d>`,
			"application/xml",
		);
		const image = (src: string) => ({ type: "image", src, children: [] });
		const pictures = [image("r1"), image("r1"), image("r2")];
		const doc = {
			documentPart: {
				_xmlDocument: xml,
				body: { type: "document", children: pictures },
			},
		} as unknown as Parameters<typeof pictureWords>[0];
		const words = pictureWords(doc);
		expect(words).toEqual(["A red bus", "A map"]);
		const root = document.createElement("div");
		for (const p of pictures as { className?: string }[]) {
			const img = document.createElement("img");
			if (p.className) img.className = p.className;
			root.append(img);
		}
		sanitizeDocx(root);
		applyAlt(root, words);
		const drawn = [...root.querySelectorAll("img")];
		expect(drawn.map((i) => i.getAttribute("alt"))).toEqual([
			"",
			"A red bus",
			"A map",
		]);
	});
});
