// @vitest-environment jsdom
import { readFileSync } from "node:fs";
import { strToU8, zipSync } from "fflate";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { parsePptx } from "./parse";

/**
 * Pictures a slide lost (#157): known only by an unusual file name, put
 * into a placeholder and so without a place of their own, or given by
 * the theme as the background.
 */

const NS =
	'xmlns:a="http://schemas.openxmlformats.org/drawingml/2006/main" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships" xmlns:p="http://schemas.openxmlformats.org/presentationml/2006/main"';
const REL =
	"http://schemas.openxmlformats.org/officeDocument/2006/relationships";
const rels = (...items: Array<[string, string, string]>) =>
	strToU8(
		`<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">${items
			.map(
				([id, type, target]) =>
					`<Relationship Id="${id}" Type="${REL}/${type}" Target="${target}"/>`,
			)
			.join("")}</Relationships>`,
	);
const PNG = new Uint8Array(readFileSync("fixtures/sample.png"));
const JPEG = new Uint8Array([0xff, 0xd8, 0xff, 0xe0, 0, 16]);

const pic = (spPr: string, ph = "") =>
	`<p:pic><p:nvPicPr><p:cNvPr id="3" name="Photo"/><p:cNvPicPr/><p:nvPr>${ph}</p:nvPr></p:nvPicPr><p:blipFill><a:blip r:embed="rId2"/><a:stretch><a:fillRect/></a:stretch></p:blipFill><p:spPr>${spPr}</p:spPr></p:pic>`;
const AT =
	'<a:xfrm><a:off x="0" y="0"/><a:ext cx="952500" cy="952500"/></a:xfrm>';

function open(
	tree: string,
	media: string,
	bytes: Uint8Array,
	{ layoutPic = "", masterBg = "" } = {},
) {
	return parsePptx(
		zipSync({
			"ppt/presentation.xml": strToU8(
				`<p:presentation ${NS}><p:sldIdLst><p:sldId id="256" r:id="rId1"/></p:sldIdLst><p:sldSz cx="9144000" cy="5143500"/></p:presentation>`,
			),
			"ppt/_rels/presentation.xml.rels": rels([
				"rId1",
				"slide",
				"slides/slide1.xml",
			]),
			"ppt/slides/slide1.xml": strToU8(
				`<p:sld ${NS}><p:cSld><p:spTree>${tree}</p:spTree></p:cSld></p:sld>`,
			),
			"ppt/slides/_rels/slide1.xml.rels": rels(
				["rId1", "slideLayout", "../slideLayouts/slideLayout1.xml"],
				["rId2", "image", `../media/${media}`],
			),
			"ppt/slideLayouts/slideLayout1.xml": strToU8(
				`<p:sldLayout ${NS}><p:cSld><p:spTree>${layoutPic}</p:spTree></p:cSld></p:sldLayout>`,
			),
			"ppt/slideLayouts/_rels/slideLayout1.xml.rels": rels([
				"rId1",
				"slideMaster",
				"../slideMasters/slideMaster1.xml",
			]),
			"ppt/slideMasters/slideMaster1.xml": strToU8(
				`<p:sldMaster ${NS}><p:cSld>${masterBg}<p:spTree/></p:cSld></p:sldMaster>`,
			),
			"ppt/slideMasters/_rels/slideMaster1.xml.rels": rels([
				"rId1",
				"theme",
				"../theme/theme1.xml",
			]),
			"ppt/theme/theme1.xml": strToU8(
				`<a:theme ${NS}><a:themeElements><a:fmtScheme><a:bgFillStyleLst><a:solidFill><a:schemeClr val="phClr"/></a:solidFill><a:blipFill><a:blip r:embed="rId1"/><a:stretch/></a:blipFill></a:bgFillStyleLst></a:fmtScheme></a:themeElements></a:theme>`,
			),
			"ppt/theme/_rels/theme1.xml.rels": rels([
				"rId1",
				"image",
				`../media/${media}`,
			]),
			[`ppt/media/${media}`]: bytes,
		}),
	).slides[0];
}

describe("pictures on slides (#157)", () => {
	const original = URL.createObjectURL;
	let types: string[] = [];
	beforeAll(() => {
		URL.createObjectURL = (blob: Blob | MediaSource) => {
			types.push((blob as Blob).type);
			return "blob:picture";
		};
	});
	beforeEach(() => {
		types = [];
	});
	afterAll(() => {
		URL.createObjectURL = original;
	});

	it.each([
		["photo.jfif", JPEG, "image/jpeg"],
		["photo.jpe", JPEG, "image/jpeg"],
		["image1.dat", PNG, "image/png"],
		// The name says one thing and the bytes another.
		["image1.jpg", PNG, "image/png"],
	])("knows %s by its bytes", (name, bytes, type) => {
		const [el] = open(pic(AT), name, bytes).elements;
		expect(el.kind === "image" && el.src).toBe("blob:picture");
		expect(types).toEqual([type]);
	});

	it("does not offer the webview bytes that are no picture", () => {
		const [el] = open(pic(AT), "image1.wmf", new Uint8Array(200)).elements;
		expect(el.kind === "image" && el.src).toBe(null);
		expect(types).toEqual([]);
	});

	it("says a shape's picture is missing instead of showing its flat colour", () => {
		const shape = `<p:sp><p:nvSpPr><p:cNvPr id="3" name="Card"/><p:cNvSpPr/><p:nvPr/></p:nvSpPr><p:spPr>${AT}<a:prstGeom prst="rect"><a:avLst/></a:prstGeom><a:blipFill><a:blip r:embed="rId2"/><a:stretch/></a:blipFill></p:spPr><p:style><a:fillRef idx="1"><a:srgbClr val="AA5522"/></a:fillRef></p:style><p:txBody><a:bodyPr/><a:p><a:r><a:t>Words</a:t></a:r></a:p></p:txBody></p:sp>`;
		const drawn = open(shape, "photo.jfif", JPEG).elements;
		expect(drawn).toHaveLength(1);
		expect(drawn[0]).toMatchObject({ kind: "shape", image: "blob:picture" });
		const lost = open(shape, "drawing.wmf", new Uint8Array(200)).elements;
		expect(lost).toMatchObject([
			{ kind: "image", src: null, w: 100, h: 100 },
			{ kind: "shape", fill: undefined },
		]);
		expect(lost[1].kind === "shape" && lost[1].text).toBeTruthy();
	});

	it("finds a picture that fills a table's cell", () => {
		const cell = (fill: string) =>
			`<a:tc><a:txBody><a:bodyPr/><a:p/></a:txBody><a:tcPr>${fill}</a:tcPr></a:tc>`;
		const frame = `<p:graphicFrame><p:nvGraphicFramePr><p:cNvPr id="3" name="Table"/><p:cNvGraphicFramePr/><p:nvPr/></p:nvGraphicFramePr><p:xfrm><a:off x="0" y="0"/><a:ext cx="1905000" cy="952500"/></p:xfrm><a:graphic><a:graphicData uri="http://schemas.openxmlformats.org/drawingml/2006/table"><a:tbl><a:tblPr/><a:tblGrid><a:gridCol w="952500"/><a:gridCol w="952500"/></a:tblGrid><a:tr h="952500">${cell('<a:blipFill><a:blip r:embed="rId2"/><a:stretch/></a:blipFill>')}${cell("")}</a:tr></a:tbl></a:graphicData></a:graphic></p:graphicFrame>`;
		const [table] = open(frame, "photo.jfif", JPEG).elements;
		expect(
			table.kind === "table" && table.rows[0].cells.map((c) => c.image),
		).toEqual(["blob:picture", undefined]);
	});

	it("places a picture where its placeholder is", () => {
		const layoutPic = `<p:sp><p:nvSpPr><p:cNvPr id="2" name="Picture"/><p:cNvSpPr/><p:nvPr><p:ph type="pic" idx="13"/></p:nvPr></p:nvSpPr><p:spPr><a:xfrm><a:off x="1905000" y="952500"/><a:ext cx="2857500" cy="952500"/></a:xfrm><a:prstGeom prst="ellipse"><a:avLst/></a:prstGeom></p:spPr></p:sp>`;
		const { elements } = open(
			pic("", '<p:ph type="pic" idx="13"/>'),
			"image1.png",
			PNG,
			{ layoutPic },
		);
		expect(elements).toHaveLength(1);
		expect(elements[0]).toMatchObject({
			kind: "image",
			src: "blob:picture",
			x: 200,
			y: 100,
			w: 300,
			h: 100,
			round: "ellipse",
		});
	});

	it("shows a background picture that comes from the theme", () => {
		const slide = open("", "image1.png", PNG, {
			masterBg:
				'<p:bg><p:bgRef idx="1002"><a:srgbClr val="FFFFFF"/></p:bgRef></p:bg>',
		});
		expect(slide.background).toContain('url("blob:picture")');
	});
});
