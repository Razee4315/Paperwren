import {
	PDFArray,
	PDFDict,
	PDFDocument,
	PDFHexString,
	PDFName,
	PDFNumber,
	type PDFObject,
	PDFRawStream,
	type PDFRef,
	PDFString,
	decodePDFRawStream,
	degrees,
} from "@cantoo/pdf-lib";
import { describe, expect, it } from "vitest";
import { type PageCover, namesIn, squeeze } from "../blackout";
import { type Markup, addMarkup } from "../pdfMarkup";
import { organizePdf } from "../pdfTools";

const key = (name: string) => PDFName.of(name);

/** Every string, name and unpacked stream a PDF holds. */
function everything(doc: PDFDocument): string {
	const said: string[] = [];
	const walk = (value: PDFObject | undefined) => {
		if (value instanceof PDFString || value instanceof PDFHexString)
			said.push(value.decodeText());
		else if (value instanceof PDFDict)
			for (const [name, inner] of value.entries()) {
				said.push(name.decodeText());
				walk(inner);
			}
		else if (value instanceof PDFArray) value.asArray().forEach(walk);
		else if (value instanceof PDFRawStream) {
			walk(value.dict);
			const photo = value.dict.get(key("Filter")) === key("DCTDecode");
			const bytes = photo ? value.contents : decodePDFRawStream(value).decode();
			said.push(new TextDecoder("latin1").decode(bytes));
		}
	};
	for (const [, object] of doc.context.enumerateIndirectObjects()) walk(object);
	return said.join("\n");
}

const load = (bytes: Uint8Array) =>
	PDFDocument.load(bytes, { updateMetadata: false });

/** Two pages, with the word SECRET wherever a file can keep a word of the
 * first, and KEPT beside it for the second. */
async function statement(turn = 0) {
	const doc = await PDFDocument.create();
	const { context, catalog } = doc;
	const stream = (text: string, dict = {}) =>
		context.register(context.flateStream(text, dict));
	const drawing = (text: string) =>
		stream(`(${text}) Tj`, {
			Type: "XObject",
			Subtype: "Form",
			BBox: [0, 0, 9, 9],
		});
	const one = doc.addPage([600, 800]);
	const two = doc.addPage([600, 800]);
	if (turn) one.setRotation(degrees(turn));
	// One list of what both pages draw, as a scanner's file has.
	const shared = context.register(
		context.obj({
			XObject: { A: drawing("SECRET drawing"), B: drawing("KEPT drawing") },
		}),
	);
	for (const [page, text] of [
		[one, "(SECRET words) Tj /A Do"],
		[two, "(KEPT words \\(/A\\)) Tj /B Do"],
	] as const) {
		page.node.set(key("Resources"), shared);
		page.node.set(key("Contents"), stream(text));
	}
	const form = doc.getForm();
	for (const [name, page, text] of [
		["SECRETname", one, "SECRET answer"],
		["other", two, "KEPT answer"],
	] as const) {
		const field = form.createTextField(name);
		field.setText(text);
		field.addToPage(page, { x: 50, y: 50, width: 200, height: 20 });
	}
	const outline = context.nextRef();
	const marks = [context.nextRef(), context.nextRef(), context.nextRef()];
	const bookmark = (
		i: number,
		title: string,
		page: PDFRef,
		links: Record<string, PDFRef>,
	) => {
		const item = context.obj({ Parent: outline, ...links });
		item.set(key("Title"), PDFHexString.fromText(title));
		item.set(key("Dest"), context.obj([page, "Fit"]));
		context.assign(marks[i], item);
	};
	bookmark(0, "SECRET heading", one.ref, { Next: marks[1] });
	bookmark(1, "Statement", one.ref, { Prev: marks[0], Next: marks[2] });
	bookmark(2, "KEPT heading", two.ref, { Prev: marks[1] });
	context.assign(
		outline,
		context.obj({
			Type: "Outlines",
			First: marks[0],
			Last: marks[2],
			Count: 3,
		}),
	);
	catalog.set(key("Outlines"), outline);
	const tags = context.nextRef();
	const tag = (page: PDFRef, words: string) => {
		const item = context.obj({ S: "P", P: tags, Pg: page, K: 0 });
		item.set(key("ActualText"), PDFHexString.fromText(words));
		return context.register(item);
	};
	context.assign(
		tags,
		context.obj({
			Type: "StructTreeRoot",
			K: [tag(one.ref, "SECRET reading"), tag(two.ref, "KEPT reading")],
		}),
	);
	catalog.set(key("StructTreeRoot"), tags);
	doc.setTitle("SECRET title");
	await doc.attach(new TextEncoder().encode("SECRET file"), "note.txt");
	return doc.save({ updateFieldAppearances: false });
}

const box: Markup = {
	kind: "blackout",
	page: 0,
	x: 0.1,
	y: 0.1,
	w: 0.5,
	h: 0.05,
};
const cover: PageCover = {
	jpeg: new TextEncoder().encode("the picture"),
	width: 600,
	height: 800,
	view: [0, 0, 600, 800],
	words: squeeze("Statement of account"),
};
const covers = new Map([[0, cover]]);
const pageName = (page: number) => `Page ${page + 1}`;

describe("blacking out", () => {
	it("leaves nothing of a hidden page, and the other page as it was", async () => {
		const source = await statement();
		expect(everything(await load(source))).toContain("SECRET words");
		const highlight = (y: number, text: string): Markup => ({
			kind: "highlight",
			page: 0,
			color: "#ffd93b",
			boxes: [{ x: 0.2, y, w: 0.3, h: 0.02 }],
			text,
			note: `${text} note`,
		});
		const doc = await load(
			await addMarkup(source, {
				marks: [
					box,
					highlight(0.11, "SECRET quote"),
					highlight(0.5, "KEPT quote"),
				],
				covers,
				pageName,
			}),
		);
		const said = everything(doc);
		expect(said).not.toContain("SECRET");
		expect(said).toContain("the picture");
		for (const words of [
			"KEPT words",
			"KEPT drawing",
			"KEPT answer",
			"KEPT heading",
			"KEPT reading",
			"KEPT quote note",
		])
			expect(said).toContain(words);
		expect(doc.getPageCount()).toBe(2);
		expect(
			doc
				.getForm()
				.getFields()
				.map((field) => field.getName()),
		).toEqual(["other"]);
	});

	it("names a bookmark by its page when its title is not to be read there", async () => {
		const doc = await load(
			await addMarkup(await statement(), { marks: [box], covers, pageName }),
		);
		const titles: string[] = [];
		let item = doc.catalog
			.lookup(key("Outlines"), PDFDict)
			.lookupMaybe(key("First"), PDFDict);
		while (item) {
			titles.push(item.lookup(key("Title"), PDFHexString).decodeText());
			item = item.lookupMaybe(key("Next"), PDFDict);
		}
		expect(titles).toEqual(["Page 1", "Statement", "KEPT heading"]);
	});

	it("lays the picture upright on a page the file turns", async () => {
		const doc = await load(
			await addMarkup(await statement(90), { marks: [box], covers, pageName }),
		);
		const { node } = doc.getPage(0);
		const turn = node.lookup(key("Rotate"), PDFNumber);
		expect(turn.asNumber()).toBe(90);
		expect(everything(doc)).toContain("0 800 -600 0 600 0 cm");
	});

	it("makes no copy without a picture of the page", async () => {
		await expect(
			addMarkup(await statement(), { marks: [box] }),
		).rejects.toThrow("No picture of a blacked-out page");
	});
});

it("reads the names a page uses, not those in its words or pictures", () => {
	const text =
		"/F1 9 Tf (not /No \\) /No) Tj <2f4e6f> Tj % /No\n/A#20B Do " +
		"BI /W 1 /CS /Gr ID /No EI /Im2 Do";
	expect([...namesIn(new TextEncoder().encode(text))]).toEqual([
		"F1",
		"A B",
		"W",
		"CS",
		"Gr",
		"Im2",
	]);
});

it("taking a tagged page out of a file takes its words out too", async () => {
	const doc = await load(
		await organizePdf({ bytes: await statement() }, [{ page: 1 }]),
	);
	const said = everything(doc);
	for (const words of ["SECRET words", "SECRET answer", "SECRET reading"])
		expect(said).not.toContain(words);
	expect(said).toContain("KEPT reading");
});
