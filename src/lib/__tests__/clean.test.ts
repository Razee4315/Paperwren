import { readFileSync } from "node:fs";
import { PDFDocument, PDFHexString, PDFName, PDFString } from "@cantoo/pdf-lib";
import { strToU8, unzipSync, zipSync } from "fflate";
import { describe, expect, it } from "vitest";
import { cleanFile } from "../clean";
import type { Cleaned } from "../clean/types";
import { readExif } from "../exif";
import type { FileFormat } from "../formats";
import { validateZip } from "../safeZip";

const fixture = (name: string) =>
	new Uint8Array(readFileSync(`fixtures/${name}`));
const latin = (bytes: Uint8Array) => Buffer.from(bytes).toString("latin1");
const labels = (c: Cleaned) => c.found.map((f) => f.label);
/** Nothing is left for a second look to find. */
async function clean(bytes: Uint8Array, format: FileFormat) {
	const once = await cleanFile(bytes, format);
	expect((await cleanFile(once.bytes, format)).found).toEqual([]);
	return once;
}

describe("a picture without its details", () => {
	it("takes the place, the camera and the time out of a photo", async () => {
		const source = fixture("features/photo.jpg");
		const made = await clean(source, "image");
		expect(labels(made)).toEqual(
			expect.arrayContaining(["Place", "Camera", "Lens", "Taken"]),
		);
		expect(readExif(made.bytes)).toEqual({});
		expect(latin(made.bytes)).not.toMatch(/Canon|Exif|2024:05/);
		// The picture's own data is the same bytes.
		const scan = (b: Uint8Array) =>
			latin(b).slice(latin(b).indexOf("\xff\xdb"));
		expect(scan(made.bytes)).toBe(scan(source));
	});

	it("keeps which way up a photo is, and nothing else", async () => {
		const tiff = Buffer.alloc(80);
		tiff.write("MM\0*", 0, "latin1");
		tiff.writeUInt32BE(8, 4);
		tiff.writeUInt16BE(2, 8);
		tiff.writeUInt16BE(0x010f, 10); // the maker's name
		tiff.writeUInt16BE(2, 12);
		tiff.writeUInt32BE(9, 14);
		tiff.writeUInt32BE(60, 18);
		tiff.writeUInt16BE(0x0112, 22);
		tiff.writeUInt16BE(3, 24);
		tiff.writeUInt32BE(1, 26);
		tiff.writeUInt16BE(6, 30);
		tiff.write("SecretCam", 60, "latin1");
		const plain = (await cleanFile(fixture("features/photo.jpg"), "image"))
			.bytes;
		const film = strToU8("ftypmp4 a short film with a place in it");
		const source = Buffer.concat([
			plain.subarray(0, 2),
			Buffer.from([0xff, 0xe1, 0, 88]),
			Buffer.from("Exif\0\0", "latin1"),
			tiff,
			Buffer.from([0xff, 0xfe, 0, 7]),
			Buffer.from("hello"),
			plain.subarray(2),
			film,
		]);
		const made = await clean(new Uint8Array(source), "image");
		expect(readExif(made.bytes)).toEqual({ turn: 6 });
		expect(latin(made.bytes)).not.toMatch(/SecretCam|hello|short film/);
	});

	it("blanks a HEIC's and an AVIF's details where they lie", async () => {
		for (const name of ["photo.heic", "photo.avif"]) {
			const source = fixture(`features/${name}`);
			const made = await clean(source, "image");
			expect(made.bytes.length).toBe(source.length);
			expect(latin(made.bytes)).not.toMatch(/Canon|<x:xmpmeta|2024:05/);
		}
	});

	it("drops a PNG's notes and keeps its pixels", async () => {
		const source = fixture("sample.png");
		const note = Buffer.from("tEXtAuthor\0Maria Lopez", "latin1");
		const chunk = Buffer.concat([
			Buffer.from([0, 0, 0, note.length - 4]),
			note,
			Buffer.alloc(4),
		]);
		const made = await clean(
			new Uint8Array(
				Buffer.concat([source.subarray(0, 33), chunk, source.subarray(33)]),
			),
			"image",
		);
		expect(made.found).toContainEqual({
			label: "Author",
			value: "Maria Lopez",
		});
		expect(latin(made.bytes)).not.toContain("Maria");
		expect(latin(made.bytes)).toContain("IDAT");
	});
});

describe("an Office file without its details", () => {
	const core =
		'<?xml version="1.0"?><cp:coreProperties xmlns:cp="c" xmlns:dc="d" xmlns:dcterms="t"><dc:title>Offer</dc:title><dc:creator>Maria Lopez</dc:creator><cp:lastModifiedBy>Ivan P.</cp:lastModifiedBy><dcterms:created>2024-05-01T10:00:00Z</dcterms:created></cp:coreProperties>';
	const app =
		'<Properties xmlns="p"><Application>Microsoft Office Word</Application><Company>Acme Ltd</Company></Properties>';

	it("empties its properties and carries the rest over untouched", async () => {
		const photo = fixture("features/photo.jpg");
		const source = zipSync({
			"[Content_Types].xml": strToU8("<Types/>"),
			"_rels/.rels": strToU8(
				'<Relationships><Relationship Id="rId1" Type="x/officeDocument" Target="word/document.xml"/><Relationship Id="rId2" Type="x/metadata/thumbnail" Target="docProps/thumbnail.jpeg"/></Relationships>',
			),
			"docProps/core.xml": strToU8(core),
			"docProps/app.xml": strToU8(app),
			"docProps/thumbnail.jpeg": photo,
			"word/document.xml": strToU8(
				'<w:document><w:ins w:id="1" w:author="Olga"/>Text</w:document>',
			),
			"word/_rels/settings.xml.rels": strToU8(
				'<Relationships><Relationship Id="rId1" Type="x/attachedTemplate" Target="file:///C:\\Users\\maria\\Offer.dotm" TargetMode="External"/></Relationships>',
			),
			"word/media/image1.jpg": [photo, { level: 0 }],
			"word/embeddings/book.xlsx": zipSync({
				"docProps/core.xml": strToU8(core.replace("Maria Lopez", "Inner Name")),
				"xl/workbook.xml": strToU8(
					'<workbook><x15ac:absPath url="C:\\Users\\maria\\Desk\\" xmlns:x15ac="x"/></workbook>',
				),
			}),
		});
		const made = await clean(source, "docx");
		expect(labels(made)).toEqual(
			expect.arrayContaining([
				"Title",
				"Author",
				"Last changed by",
				"Created",
				"Organisation",
				"Made with",
				"Folder path",
				"Details inside its pictures",
			]),
		);
		// Said, not hidden: the name on a marked change is still there.
		expect(made.stays).toEqual([
			"Comments and marked changes, with the names on them",
		]);
		validateZip(made.bytes);
		const parts = unzipSync(made.bytes);
		const inner = unzipSync(parts["word/embeddings/book.xlsx"]);
		const all = [...Object.values(parts), ...Object.values(inner)]
			.map(latin)
			.join("\n");
		expect(all).not.toMatch(
			/Maria|Inner Name|Ivan|Acme|2024-05|Microsoft|Canon|Users/,
		);
		expect(parts["docProps/thumbnail.jpeg"]).toBeUndefined();
		expect(latin(parts["_rels/.rels"])).not.toContain("thumbnail");
		expect(latin(parts["word/document.xml"])).toContain("Text");
	});

	it("cleans the real files and leaves their pages as they were", async () => {
		for (const [name, format] of [
			["sample.docx", "docx"],
			["sample.xlsx", "xlsx"],
			["sample.pptx", "pptx"],
			["features/birds.xlsx", "xlsx"],
			["odf/MadeByLO7.odt", "odt"],
			["odf/document_with_two_images.odp", "odp"],
			["sample.ods", "ods"],
		] as const) {
			const source = fixture(name);
			const made = await clean(source, format);
			validateZip(made.bytes);
			const before = unzipSync(source);
			const after = unzipSync(made.bytes);
			expect(Object.keys(after)[0]).toBe(Object.keys(before)[0]);
			for (const part of [
				"word/document.xml",
				"xl/worksheets/sheet1.xml",
				"ppt/slides/slide1.xml",
				"content.xml",
				"mimetype",
			])
				expect(after[part]).toEqual(before[part]);
		}
	});

	it("leaves a locked file alone and says why", async () => {
		await expect(
			cleanFile(fixture("viewer-regressions/locked-standard.docx"), "docx"),
		).rejects.toMatchObject({ reason: "locked" });
	});
});

describe("a PDF without its details", () => {
	it("drops its information, its records and its photos' details", async () => {
		const doc = await PDFDocument.create();
		doc.setTitle("Offer");
		doc.setAuthor("Maria Lopez");
		doc.setProducer("Acme Writer");
		const { context } = doc;
		const xmp = context.register(
			context.stream("<x:xmpmeta>Maria Lopez</x:xmpmeta>", {
				Type: "Metadata",
				Subtype: "XML",
			}),
		);
		doc.catalog.set(PDFName.of("Metadata"), xmp);
		const page = doc.addPage([300, 300]);
		page.drawImage(await doc.embedJpg(fixture("features/photo.jpg")));
		page.node.set(
			PDFName.of("PieceInfo"),
			context.obj({ App: { Private: PDFString.of("Maria's folder") } }),
		);
		page.node.set(
			PDFName.of("Annots"),
			context.obj([
				{
					Type: "Annot",
					Subtype: "Text",
					Rect: [0, 0, 9, 9],
					T: PDFHexString.fromText("Olga"),
				},
			]),
		);
		const source = await doc.save({ useObjectStreams: false });
		expect(latin(source)).toContain("Canon");
		const made = await clean(source, "pdf");
		expect(labels(made)).toEqual(
			expect.arrayContaining([
				"Title",
				"Author",
				"Made with",
				"Created",
				"Other details",
				"Details inside its pictures",
			]),
		);
		expect(made.stays).toEqual([
			"Comments and marked changes, with the names on them",
		]);
		const back = await PDFDocument.load(made.bytes, { updateMetadata: false });
		expect(back.getPageCount()).toBe(1);
		expect(back.getAuthor()).toBeUndefined();
		expect(back.getProducer()).toBeUndefined();
		// Written out plainly, so nothing hides in a packed stream.
		const flat = latin(await back.save({ useObjectStreams: false }));
		expect(flat).not.toMatch(/Maria|Lopez|Acme|xmpmeta|PieceInfo|Canon/);
	});

	it("refuses a signed or a locked PDF", async () => {
		await expect(
			cleanFile(strToU8("%" + "PDF-1.7 /ByteRange [0 1 2 3]"), "pdf"),
		).rejects.toMatchObject({ reason: "signed" });
		await expect(
			cleanFile(fixture("viewer-regressions/locked.pdf"), "pdf"),
		).rejects.toMatchObject({ reason: "locked" });
	});

	it("refuses a damaged PDF that could say something else in a copy", async () => {
		await expect(
			cleanFile(fixture("digital-id/shadow-unsigned.pdf"), "pdf"),
		).rejects.toMatchObject({ reason: "unreadable" });
	});
});
