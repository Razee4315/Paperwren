// @vitest-environment jsdom
import { strToU8, zipSync } from "fflate";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { parsePptx } from "./parse";

/**
 * A hand-built deck in the shape current PowerPoint and export tools
 * write: no layout, master or theme to lean on, freeform outlines, a
 * cropped round picture and a picture-filled shape.
 */

const NS =
	'xmlns:a="http://schemas.openxmlformats.org/drawingml/2006/main" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships" xmlns:p="http://schemas.openxmlformats.org/presentationml/2006/main"';
const REL =
	"http://schemas.openxmlformats.org/officeDocument/2006/relationships";
const rels = (...items: Array<[string, string, string]>) =>
	`<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">${items
		.map(
			([id, type, target]) =>
				`<Relationship Id="${id}" Type="${REL}/${type}" Target="${target}"/>`,
		)
		.join("")}</Relationships>`;

const SLIDE = `<p:sld ${NS}><p:cSld><p:spTree>
<p:sp><p:nvSpPr><p:cNvPr id="2" name="Freeform"/><p:cNvSpPr/><p:nvPr/></p:nvSpPr>
<p:spPr><a:xfrm><a:off x="0" y="0"/><a:ext cx="952500" cy="952500"/></a:xfrm>
<a:custGeom><a:pathLst><a:path w="100" h="100">
<a:moveTo><a:pt x="0" y="50"/></a:moveTo>
<a:lnTo><a:pt x="50" y="0"/></a:lnTo>
<a:cubicBezTo><a:pt x="60" y="10"/><a:pt x="90" y="40"/><a:pt x="100" y="50"/></a:cubicBezTo>
<a:arcTo wR="50" hR="50" stAng="0" swAng="5400000"/>
<a:close/></a:path></a:pathLst></a:custGeom>
<a:solidFill><a:srgbClr val="FF0000"/></a:solidFill></p:spPr></p:sp>
<p:pic><p:nvPicPr><p:cNvPr id="3" name="Photo"/><p:cNvPicPr/><p:nvPr/></p:nvPicPr>
<p:blipFill><a:blip r:embed="rId1"/><a:srcRect l="25000" r="25000"/><a:stretch><a:fillRect/></a:stretch></p:blipFill>
<p:spPr><a:xfrm><a:off x="0" y="0"/><a:ext cx="952500" cy="952500"/></a:xfrm><a:prstGeom prst="ellipse"><a:avLst/></a:prstGeom></p:spPr></p:pic>
<p:sp><p:nvSpPr><p:cNvPr id="4" name="Filled"/><p:cNvSpPr/><p:nvPr/></p:nvSpPr>
<p:spPr><a:xfrm><a:off x="0" y="0"/><a:ext cx="952500" cy="952500"/></a:xfrm><a:prstGeom prst="rect"><a:avLst/></a:prstGeom>
<a:blipFill><a:blip r:embed="rId1"/><a:stretch><a:fillRect/></a:stretch></a:blipFill></p:spPr>
<p:txBody><a:bodyPr/><a:p><a:r><a:rPr sz="1800"/><a:t>Caption</a:t></a:r></a:p></p:txBody></p:sp>
</p:spTree></p:cSld></p:sld>`;

function deck(slide = SLIDE) {
	return zipSync({
		"ppt/presentation.xml": strToU8(
			`<p:presentation ${NS}><p:sldIdLst><p:sldId id="256" r:id="rId1"/></p:sldIdLst><p:sldSz cx="9144000" cy="5143500"/></p:presentation>`,
		),
		"ppt/_rels/presentation.xml.rels": strToU8(
			rels(["rId1", "slide", "slides/slide1.xml"]),
		),
		"ppt/slides/slide1.xml": strToU8(slide),
		"ppt/slides/_rels/slide1.xml.rels": strToU8(
			rels(["rId1", "image", "../media/image1.png"]),
		),
		"ppt/media/image1.png": new Uint8Array([137, 80, 78, 71]),
	});
}

describe("parsePptx on a modern, master-less deck", () => {
	const original = URL.createObjectURL;
	beforeAll(() => {
		URL.createObjectURL = () => "blob:picture";
	});
	afterAll(() => {
		URL.createObjectURL = original;
	});

	it("shows slides even with no layout, master or theme", () => {
		const p = parsePptx(deck());
		expect(p.slides).toHaveLength(1);
		expect(p.width).toBe(960);
		expect(p.slides[0].elements).toHaveLength(3);
	});

	it("keeps freeform outlines instead of drawing a box", () => {
		const shape = parsePptx(deck()).slides[0].elements[0];
		if (shape.kind !== "shape") throw new Error("shape missing");
		expect(shape.fill).toBe("rgb(255, 0, 0)");
		expect(shape.paths).toHaveLength(1);
		const path = shape.paths?.[0];
		expect(path).toMatchObject({ w: 100, h: 100, fill: true, stroke: true });
		expect(
			path?.d.startsWith("M0 50L50 0C60 10 90 40 100 50A50 50 0 0 1 "),
		).toBe(true);
		// A quarter turn clockwise from (100, 50) around (50, 50) ends at (50, 100).
		const [ex, ey] = (path?.d.match(/A.* ([\d.e-]+) ([\d.e-]+)Z$/) ?? [])
			.slice(1)
			.map(Number);
		expect(ex).toBeCloseTo(50);
		expect(ey).toBeCloseTo(100);
	});

	it("keeps a picture's crop and round frame", () => {
		const pic = parsePptx(deck()).slides[0].elements[1];
		if (pic.kind !== "image") throw new Error("picture missing");
		expect(pic.src).toBe("blob:picture");
		expect(pic.crop).toEqual([0.25, 0, 0.25, 0]);
		expect(pic.round).toBe("ellipse");
		expect(pic.media).toBeUndefined();
	});

	it("knows a video's still and a sound's sign from a picture", () => {
		const media = (file: string) => {
			const pic = parsePptx(
				deck(
					SLIDE.replace(
						'name="Photo"/><p:cNvPicPr/><p:nvPr/>',
						`name="Photo"/><p:cNvPicPr/><p:nvPr><a:${file} r:link="rId9"/></p:nvPr>`,
					),
				),
			).slides[0].elements[1];
			return pic.kind === "image" ? pic.media : pic.kind;
		};
		expect(media("videoFile")).toBe("video");
		expect(media("quickTimeFile")).toBe("video");
		expect(media("audioFile")).toBe("sound");
		expect(media("wavAudioFile")).toBe("sound");
	});

	it("omits hidden pictures without suppressing the visible use of the same media", () => {
		const hidden = SLIDE.replace('name="Photo"', 'name="Photo" hidden="1"');
		const parsed = parsePptx(deck(hidden));
		expect(parsed.slides[0].elements.map((el) => el.kind)).toEqual([
			"shape",
			"shape",
		]);
		expect(parsed.slides[0].elements[1]).toMatchObject({
			image: "blob:picture",
		});
	});

	it("reads picture fills on shapes", () => {
		const shape = parsePptx(deck()).slides[0].elements[2];
		if (shape.kind !== "shape") throw new Error("shape missing");
		expect(shape.image).toBe("blob:picture");
		expect(shape.text?.paras[0].runs[0].text).toBe("Caption");
	});
});

/** A deck with a layout and a master, as PowerPoint numbers them: the
 * master's footer is number 3, and so is a layout's third piece. */
function templated(slide: string, extra: Record<string, string> = {}) {
	const ph = (attrs: string) =>
		`<p:nvSpPr><p:cNvPr id="2" name="x"/><p:cNvSpPr/><p:nvPr><p:ph ${attrs}/></p:nvPr></p:nvSpPr>`;
	const at = (x: number) =>
		`<p:spPr><a:xfrm><a:off x="${x * 9525}" y="0"/><a:ext cx="952500" cy="952500"/></a:xfrm></p:spPr>`;
	const master = `<p:sldMaster ${NS}><p:cSld><p:spTree>
<p:sp>${ph('type="body" idx="1"')}${at(0)}<p:txBody><a:bodyPr anchor="t"/><a:lstStyle/><a:p/></p:txBody></p:sp>
<p:sp>${ph('type="ftr" idx="3"')}${at(0)}<p:txBody><a:bodyPr anchor="ctr"/><a:lstStyle><a:lvl1pPr algn="ctr"><a:defRPr sz="1200"/></a:lvl1pPr></a:lstStyle><a:p/></p:txBody></p:sp>
</p:spTree></p:cSld><p:txStyles><p:bodyStyle><a:lvl1pPr algn="l"><a:spcBef><a:spcPct val="20000"/></a:spcBef><a:defRPr sz="3000"/></a:lvl1pPr></p:bodyStyle><p:otherStyle><a:lvl1pPr><a:defRPr sz="3000"/></a:lvl1pPr></p:otherStyle></p:txStyles></p:sldMaster>`;
	const layout = `<p:sldLayout ${NS}><p:cSld><p:spTree>
<p:sp>${ph('type="body" idx="3"')}${at(200)}<p:txBody><a:bodyPr/><a:lstStyle/><a:p/></p:txBody></p:sp>
</p:spTree></p:cSld></p:sldLayout>`;
	return parsePptx(
		zipSync({
			"ppt/presentation.xml": strToU8(
				`<p:presentation ${NS}><p:sldIdLst><p:sldId id="256" r:id="rId1"/></p:sldIdLst><p:sldSz cx="9144000" cy="5143500"/><p:defaultTextStyle><a:lvl1pPr><a:defRPr sz="1500"/></a:lvl1pPr></p:defaultTextStyle></p:presentation>`,
			),
			"ppt/_rels/presentation.xml.rels": strToU8(
				rels(["rId1", "slide", "slides/slide1.xml"]),
			),
			"ppt/slides/slide1.xml": strToU8(
				`<p:sld ${NS}><p:cSld><p:spTree>${slide}</p:spTree></p:cSld></p:sld>`,
			),
			"ppt/slides/_rels/slide1.xml.rels": strToU8(
				rels(["rId1", "slideLayout", "../slideLayouts/slideLayout1.xml"]),
			),
			"ppt/slideLayouts/slideLayout1.xml": strToU8(layout),
			"ppt/slideLayouts/_rels/slideLayout1.xml.rels": strToU8(
				rels(["rId1", "slideMaster", "../slideMasters/slideMaster1.xml"]),
			),
			"ppt/slideMasters/slideMaster1.xml": strToU8(master),
			...Object.fromEntries(
				Object.entries(extra).map(([name, xml]) => [name, strToU8(xml)]),
			),
		}),
	).slides[0].elements;
}
const box = (spPr: string, body = "") =>
	`<p:sp><p:nvSpPr><p:cNvPr id="9" name="Box"/><p:cNvSpPr/><p:nvPr/></p:nvSpPr><p:spPr>${spPr}</p:spPr>${body && `<p:txBody>${body}</p:txBody>`}</p:sp>`;
const place = (w: number, h: number, attrs = "") =>
	`<a:xfrm ${attrs}><a:off x="0" y="0"/><a:ext cx="${w * 9525}" cy="${h * 9525}"/></a:xfrm>`;
const run = (text: string) => `<a:r><a:t>${text}</a:t></a:r>`;

describe("placing text as PowerPoint does (#137)", () => {
	it("excludes hidden objects, groups and inherited artwork before layout", () => {
		const text = (label: string) =>
			box(place(100, 50), `<a:bodyPr/><a:p>${run(label)}</a:p>`);
		const hide = (xml: string) =>
			xml.replace("<p:cNvPr ", '<p:cNvPr hidden="1" ');
		const group = `<p:grpSp><p:nvGrpSpPr><p:cNvPr hidden="true"/></p:nvGrpSpPr>${text("group")}</p:grpSp>`;
		const result = templated(hide(text("draft")) + group + text("public"), {
			"ppt/slideLayouts/slideLayout1.xml": `<p:sldLayout ${NS}><p:cSld><p:spTree>${hide(text("layout"))}</p:spTree></p:cSld></p:sldLayout>`,
			"ppt/slideMasters/slideMaster1.xml": `<p:sldMaster ${NS}><p:cSld><p:spTree>${hide(text("master"))}</p:spTree></p:cSld></p:sldMaster>`,
		});
		expect(result).toHaveLength(1);
		expect(JSON.stringify(result)).toContain("public");
	});

	it("does not take a footer's look for content with the same number", () => {
		const [el] = templated(
			`<p:sp><p:nvSpPr><p:cNvPr id="2" name="x"/><p:cNvSpPr/><p:nvPr><p:ph sz="half" idx="3"/></p:nvPr></p:nvSpPr><p:spPr/><p:txBody><a:bodyPr/><a:p>${run("one")}</a:p><a:p>${run("two")}</a:p></p:txBody></p:sp>`,
		);
		if (el.kind !== "shape" || !el.text) throw new Error("no text");
		expect(el.x).toBe(200);
		expect(el.text.anchor).toBe("top");
		expect(el.text.paras[0].align).toBe("left");
		expect(el.text.paras[0].runs[0].size).toBe(40);
		// A gap of 20% of a line, and none above the first paragraph.
		expect(el.text.paras[0].spaceBefore).toBe(0);
		expect(el.text.paras[1].spaceBefore).toBeCloseTo(40 * 1.2 * 0.2);
	});

	it("sizes loose text by the deck's default, not the master's", () => {
		const [el] = templated(
			box(place(100, 100), `<a:bodyPr/><a:p>${run("x")}</a:p>`),
		);
		expect(el.kind === "shape" && el.text?.paras[0].runs[0].size).toBe(20);
	});

	it("moves the lines of shrunk text closer", () => {
		const [el] = templated(
			box(
				place(100, 100),
				`<a:bodyPr><a:normAutofit fontScale="50000" lnSpcReduction="20000"/></a:bodyPr><a:p>${run("x")}</a:p>`,
			),
		);
		const para = el.kind === "shape" ? el.text?.paras[0] : undefined;
		expect(para?.runs[0].size).toBe(10);
		expect(para?.lineHeight).toBeCloseTo(0.8);
	});

	it("resizes a group's shapes without stretching what is in them", () => {
		const group = (attrs: string, child: string) =>
			`<p:grpSp><p:nvGrpSpPr/><p:grpSpPr><a:xfrm ${attrs}><a:off x="0" y="0"/><a:ext cx="${200 * 9525}" cy="${100 * 9525}"/><a:chOff x="0" y="0"/><a:chExt cx="${100 * 9525}" cy="${100 * 9525}"/></a:xfrm></p:grpSpPr>${child}</p:grpSp>`;
		const [plain] = templated(group("", box(place(100, 50))));
		expect([plain.w, plain.h]).toEqual([200, 50]);
		plain.matrix?.forEach((v, i) =>
			expect(v).toBeCloseTo([1, 0, 0, 1, 0, 0][i]),
		);
		// On its side, the group's width is the shape's height.
		const [side] = templated(group("", box(place(100, 50, 'rot="5400000"'))));
		expect([side.w, side.h]).toEqual([100, 100]);
	});

	it("mixes tints as light, as Office does", () => {
		const [el] = templated(
			box(
				`${place(10, 10)}<a:solidFill><a:srgbClr val="000000"><a:tint val="75000"/></a:srgbClr></a:solidFill>`,
			),
		);
		expect(el.kind === "shape" && el.fill).toBe("rgb(137, 137, 137)");
	});

	it("draws named shapes and bent connectors as themselves", () => {
		const [arrow, bent] = templated(
			box(
				`${place(100, 50)}<a:prstGeom prst="leftArrow"><a:avLst/></a:prstGeom>`,
			) +
				box(
					`${place(100, 50)}<a:prstGeom prst="bentConnector3"><a:avLst><a:gd name="adj1" fmla="val 25000"/></a:avLst></a:prstGeom><a:ln><a:solidFill><a:srgbClr val="FF0000"/></a:solidFill><a:tailEnd type="triangle"/></a:ln>`,
				),
		);
		expect(arrow.kind === "shape" && arrow.paths?.[0].d).toBe(
			"M100 12.5L25 12.5L25 0L0 25L25 50L25 37.5L100 37.5Z",
		);
		expect(bent.kind === "shape" && bent.paths?.[0]).toMatchObject({
			d: "M0 0L25 0L25 50L100 50",
			fill: false,
		});
		expect(bent.kind === "shape" && bent.line?.tail).toBe(true);
	});

	it("gives a table the look of the style it names", () => {
		const cell = `<a:tc><a:txBody><a:bodyPr/><a:p>${run("c")}</a:p></a:txBody><a:tcPr/></a:tc>`;
		const row = `<a:tr h="100000">${cell}${cell}</a:tr>`;
		const [el] = templated(
			`<p:graphicFrame><p:xfrm><a:off x="0" y="0"/><a:ext cx="952500" cy="952500"/></p:xfrm><a:graphic><a:graphicData uri="t"><a:tbl><a:tblPr firstRow="1" bandRow="1"><a:tableStyleId>{X}</a:tableStyleId></a:tblPr><a:tblGrid><a:gridCol w="1"/><a:gridCol w="1"/></a:tblGrid>${row}${row}${row}</a:tbl></a:graphicData></a:graphic></p:graphicFrame>`,
			{
				"ppt/tableStyles.xml": `<a:tblStyleLst ${NS}><a:tblStyle styleId="{X}"><a:wholeTbl><a:tcStyle><a:tcBdr><a:insideH><a:ln w="9525"><a:solidFill><a:srgbClr val="0000FF"/></a:solidFill></a:ln></a:insideH></a:tcBdr></a:tcStyle></a:wholeTbl><a:band1H><a:tcStyle><a:fill><a:solidFill><a:srgbClr val="00FF00"/></a:solidFill></a:fill></a:tcStyle></a:band1H><a:firstRow><a:tcTxStyle b="on"><a:srgbClr val="FFFFFF"/></a:tcTxStyle><a:tcStyle><a:fill><a:solidFill><a:srgbClr val="FF0000"/></a:solidFill></a:fill></a:tcStyle></a:firstRow></a:tblStyle></a:tblStyleLst>`,
			},
		);
		if (el.kind !== "table") throw new Error("no table");
		const [head, first, second] = el.rows.map((r) => r.cells[0]);
		expect(head.fill).toBe("rgb(255, 0, 0)");
		expect(head.text.paras[0].runs[0]).toMatchObject({
			bold: true,
			color: "rgb(255, 255, 255)",
		});
		expect([first.fill, second.fill]).toEqual(["rgb(0, 255, 0)", undefined]);
		expect(head.borders?.top).toBe("none");
		expect(second.borders?.top).toBe("1px solid rgb(0, 0, 255)");
	});
});
