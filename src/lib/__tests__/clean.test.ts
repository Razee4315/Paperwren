// @vitest-environment jsdom
import { readFileSync } from "node:fs";
import {
	PDFDocument,
	PDFHexString,
	PDFName,
	PDFRawStream,
	PDFString,
} from "@cantoo/pdf-lib";
import { strToU8, unzipSync, zipSync, zlibSync } from "fflate";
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
			const photo = fixture(`features/${name}`);
			// Adobe's XMP UUID box. Older fixture sets have no metadata,
			// so add the same test marker without moving a picture offset.
			const marker = "PaperwrenPrivacyProbe";
			const box = Buffer.concat([
				Buffer.alloc(4),
				Buffer.from("uuid"),
				Buffer.from("be7acfcb97a942e89c71999491e3afac", "hex"),
				Buffer.from(`<x:xmpmeta>${marker}</x:xmpmeta>`),
			]);
			box.writeUInt32BE(box.length);
			const source = latin(photo).includes(marker)
				? photo
				: new Uint8Array(Buffer.concat([photo, box]));
			expect(latin(source)).toContain(marker);
			const made = await clean(source, "image");
			expect(labels(made)).toContain("Other hidden data");
			expect(made.bytes.length).toBe(source.length);
			expect(latin(made.bytes)).not.toContain(marker);
			expect(latin(made.bytes)).not.toMatch(/Canon|<x:xmpmeta|2024:05/);
			expect(made.bytes.slice(0, -box.length)).toEqual(
				source.slice(0, -box.length),
			);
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
				'<w:document xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main"><w:ins w:id="1" w:author="Olga"/>Text</w:document>',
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

	/** Every name and folder below is one Office really writes there. */
	const rels = (...rows: Array<[id: string, target: string, mode?: string]>) =>
		strToU8(
			`<Relationships>${rows.map(([id, target, mode]) => `<Relationship Id="${id}" Type="x/y" Target="${target}"${mode ? ` TargetMode="${mode}"` : ""}/>`).join("")}</Relationships>`,
		);
	const everything = (bytes: Uint8Array) =>
		Object.entries(unzipSync(bytes))
			.map(([name, part]) => `${name}\n${latin(part)}`)
			.join("\n");

	it("drops who worked on a presentation together", async () => {
		const made = await clean(
			zipSync({
				"[Content_Types].xml": strToU8(
					'<Types><Override PartName="/ppt/presentation.xml" ContentType="p"/><Override PartName="/ppt/changesInfos/changesInfo1.xml" ContentType="c"/></Types>',
				),
				"ppt/presentation.xml": strToU8(
					'<p:presentation xmlns:p="http://schemas.openxmlformats.org/presentationml/2006/main"/>',
				),
				"ppt/_rels/presentation.xml.rels": rels(
					["rId1", "slides/slide1.xml"],
					["rId9", "changesInfos/changesInfo1.xml"],
				),
				"ppt/changesInfos/changesInfo1.xml": strToU8(
					'<pc:chgInfo><pc:chgData name="Maria Lopez" userId="abc"/></pc:chgInfo>',
				),
			}),
			"pptx",
		);
		expect(labels(made)).toContain("Other hidden data");
		expect(everything(made.bytes)).not.toMatch(/Maria|changesInfo/);
		expect(everything(made.bytes)).toContain("slides/slide1.xml");
	});

	it("drops the printer, who locked a workbook and a picture's folder", async () => {
		const made = await clean(
			zipSync({
				"[Content_Types].xml": strToU8("<Types/>"),
				"xl/workbook.xml": strToU8(
					'<workbook><fileSharing readOnlyRecommended="1" userName="Maria Lopez"/></workbook>',
				),
				"xl/worksheets/sheet1.xml": strToU8(
					'<worksheet xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships"><sheetData/><pageSetup paperSize="9" r:id="rId1"/><drawing r:id="rId2"/></worksheet>',
				),
				"xl/worksheets/_rels/sheet1.xml.rels": rels(
					["rId1", "../printerSettings/printerSettings1.bin"],
					["rId2", "../drawings/drawing1.xml"],
				),
				"xl/printerSettings/printerSettings1.bin": strToU8("HOME-PC-HP"),
				"xl/drawings/drawing1.xml": strToU8(
					'<d xmlns:xdr="http://schemas.openxmlformats.org/drawingml/2006/spreadsheetDrawing"><xdr:cNvPr id="2" name="Picture 1" descr="C:\\Users\\maria\\a.jpg"/><xdr:cNvPr id="3" descr="A red bird"/></d>',
				),
			}),
			"xlsx",
		);
		const all = everything(made.bytes);
		expect(all).not.toMatch(/Maria|maria|HOME-PC|printerSettings|rId1/);
		expect(all).toContain('<pageSetup paperSize="9"/>');
		expect(all).toContain('<drawing r:id="rId2"/>');
		expect(all).toContain("A red bird");
	});

	it("drops the names a shared Word file keeps, not the words on the page", async () => {
		const made = await clean(
			zipSync({
				"docProps/core.xml": strToU8(core),
				"word/document.xml": strToU8(
					'<w:document xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main"><w:sdt><w:sdtPr><w:dataBinding w:prefixMappings="xmlns:ns0=\'http://schemas.openxmlformats.org/package/2006/metadata/core-properties\'" w:xpath="/x" w:storeItemID="{6C3C8BC8}"/></w:sdtPr>Offer to you</w:sdt><w:rPrChange w:id="1" w:author="Olga"/></w:document>',
				),
				"word/_rels/document.xml.rels": rels([
					"rId4",
					"file:///D:\\Work\\plan.xlsx",
					"External",
				]),
				"customXml/item1.xml": strToU8(
					'<p:properties xmlns:p="http://schemas.microsoft.com/office/2006/metadata/properties"><SharedWithUsers><DisplayName>Maria Lopez</DisplayName></SharedWithUsers></p:properties>',
				),
				"customXml/item2.xml": strToU8(
					'<b:Sources xmlns:b="b">Books</b:Sources>',
				),
			}),
			"docx",
		);
		const all = everything(made.bytes);
		expect(all).not.toMatch(/Maria|dataBinding/);
		expect(all).toMatch(/Offer to you/);
		expect(all).toContain("Books");
		// What can't go without changing the document is said.
		expect(made.stays).toEqual(
			expect.arrayContaining([
				"Comments and marked changes, with the names on them",
				"Links to other files, with their folders",
			]),
		);
	});

	it("drops the printer an OpenDocument file remembers", async () => {
		const made = await clean(
			zipSync({
				"settings.xml": strToU8(
					'<s xmlns:config="urn:oasis:names:tc:opendocument:xmlns:config:1.0"><config:config-item config:name="PrinterName" config:type="string">HOME-PC-HP</config:config-item><config:config-item config:name="PrinterSetup" config:type="base64Binary">SFA=</config:config-item><config:config-item config:name="Zoom" config:type="int">90</config:config-item></s>',
				),
				"content.xml": strToU8(
					'<office:document-content xmlns:office="urn:oasis:names:tc:opendocument:xmlns:office:1.0"/>',
				),
			}),
			"odt",
		);
		expect(everything(made.bytes)).not.toMatch(/HOME-PC|SFA=/);
		expect(everything(made.bytes)).toContain(">90<");
	});

	it("resolves XML names, entities and quotes and keeps unrelated links", async () => {
		const word = "http://schemas.openxmlformats.org/wordprocessingml/2006/main";
		const source = zipSync({
			"word/document.xml": strToU8(
				`<a:document xmlns:a='${word}'><a:ins a:author='Jo'/><a:dataBinding a:xpath='metadata/properties'/><a:t>Bound text</a:t></a:document>`,
			),
			"word/_rels/settings.xml.rels": strToU8(
				"<r:Relationships xmlns:r='urn:rels'><r:Relationship Type='x/attachedTemplate' Target='f&#105;le:///private/template.dotm'></r:Relationship><r:Relationship Type='x/hyperlink' Target='file:///keep/link'/></r:Relationships>",
			),
			"word/embeddings/inside.xlsx": zipSync({
				"xl/workbook.xml": strToU8(
					"<y:workbook xmlns:y='urn:sheet'><y:fileSharing userName = 'Private'/><y:absPath url='file:///private'/></y:workbook>",
				),
			}),
		});
		const made = await clean(source, "docx");
		const parts = unzipSync(made.bytes);
		expect(everything(made.bytes)).toContain("Bound text");
		expect(everything(made.bytes)).toContain("Normal.dotm");
		expect(everything(made.bytes)).toContain("file:///keep/link");
		expect(everything(made.bytes)).not.toMatch(/dataBinding|private/);
		expect(everything(parts["word/embeddings/inside.xlsx"])).not.toMatch(
			/private/i,
		);
		expect(made.stays).toContain("Links to other files, with their folders");
		expect(made.stays).toContain(
			"Comments and marked changes, with the names on them",
		);
	});

	it("persists nested edits without a label and warns about unsupported attachments", async () => {
		const made = await clean(
			zipSync({
				"docProps/core.xml": strToU8(core),
				"word/embeddings/unsupported.bin": strToU8("keep"),
				"word/embeddings/inside.xlsx": zipSync({
					"xl/workbook.xml": strToU8(
						"<workbook><fileSharing userName=''/></workbook>",
					),
				}),
			}),
			"docx",
		);
		expect(made.stays).toContain("Files kept inside it");
		const inner = unzipSync(made.bytes)["word/embeddings/inside.xlsx"];
		expect(everything(inner)).not.toContain("userName");
	});

	it("follows a renamed properties part and blanks each equal-size picture", async () => {
		const marker = "PrivatePictureData";
		const box = Buffer.concat([
			Buffer.alloc(4),
			Buffer.from("uuid"),
			Buffer.from("be7acfcb97a942e89c71999491e3afac", "hex"),
			Buffer.from(marker),
		]);
		box.writeUInt32BE(box.length);
		const photo = new Uint8Array(
			Buffer.concat([fixture("features/photo.heic"), box]),
		);
		const source = zipSync({
			"_rels/.rels": strToU8(
				"<Relationships><Relationship Type='x/metadata/core-properties' Target='metadata/author%20details.xml'/></Relationships>",
			),
			"metadata/author details.xml": strToU8(core),
			"word/media/a.heic": photo,
			"word/media/b.heic": photo,
		});
		const parts = unzipSync((await clean(source, "docx")).bytes);
		expect(latin(parts["metadata/author details.xml"])).not.toContain("Maria");
		for (const name of ["word/media/a.heic", "word/media/b.heic"]) {
			expect(parts[name]).toHaveLength(photo.length);
			expect(latin(parts[name])).not.toContain(marker);
		}
	});

	it("refuses malformed and signed metadata", async () => {
		await expect(
			cleanFile(
				zipSync({
					"docProps/core.xml": strToU8("<document>Visible text</document>"),
				}),
				"docx",
			),
		).rejects.toMatchObject({ reason: "unreadable" });
		await expect(
			cleanFile(
				zipSync({
					"_rels/.rels": strToU8(
						"<Relationships><Relationship Type='x/metadata/thumbnail' Target='word/media/cover.jpg'/></Relationships>",
					),
					"word/media/cover.jpg": fixture("features/photo.jpg"),
				}),
				"docx",
			),
		).rejects.toMatchObject({ reason: "unreadable" });
		await expect(
			cleanFile(
				zipSync({
					"meta.xml": strToU8(
						"<x:document-meta xmlns:x='urn:unknown'><x:meta/></x:document-meta>",
					),
				}),
				"odt",
			),
		).rejects.toMatchObject({ reason: "unreadable" });
		await expect(
			cleanFile(zipSync({ "word/document.xml": strToU8("<bad>") }), "docx"),
		).rejects.toMatchObject({ reason: "unreadable" });
		await expect(
			cleanFile(
				zipSync({ "_xmlsignatures/sig1.xml": strToU8("<sig/>") }),
				"docx",
			),
		).rejects.toMatchObject({ reason: "signed" });
	});

	it("cleans UTF-16 metadata and reports an unsupported picture", async () => {
		const source = zipSync({
			"docProps/core.xml": new Uint8Array(
				Buffer.from(
					`\ufeff${core.replace("?>", " encoding='UTF-16'?>")}`,
					"utf16le",
				),
			),
			"word/media/unreadable.jpg": strToU8("not a picture"),
		});
		const made = await clean(source, "docx");
		expect(labels(made)).toContain("Author");
		expect(made.stays).toContain("Details in a picture that couldn't be read");
		expect(everything(made.bytes)).not.toContain("Maria");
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
				"Other hidden data",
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

	it("finds a photo however it is packed, and files kept anywhere", async () => {
		const photo = fixture("features/photo.jpg");
		for (const packed of [false, true]) {
			const doc = await PDFDocument.create({ updateMetadata: false });
			const { context } = doc;
			const data = packed ? zlibSync(photo) : photo;
			const ref = context.register(
				PDFRawStream.of(
					context.obj({
						Type: "XObject",
						Subtype: "Image",
						Width: 4,
						Height: 4,
						Length: data.length,
						Filter: packed ? ["FlateDecode", "DCTDecode"] : ["DCTDecode"],
					}),
					data,
				),
			);
			const page = doc.addPage([300, 300]);
			page.node.set(
				PDFName.of("Resources"),
				context.obj({ XObject: { A: ref } }),
			);
			page.node.set(
				PDFName.of("AF"),
				context.obj([{ Type: "Filespec", EF: { F: ref } }]),
			);
			const made = await clean(await doc.save(), "pdf");
			expect(labels(made)).toContain("Details inside its pictures");
			expect(made.stays).toEqual(["Files kept inside it"]);
			const back = await PDFDocument.load(made.bytes, {
				updateMetadata: false,
			});
			const kept = back.context
				.enumerateIndirectObjects()
				.map(([, o]) => o)
				.filter((o) => o instanceof PDFRawStream) as PDFRawStream[];
			const image = kept.find((o) => String(o.dict).includes("/Image"));
			expect(latin(image?.contents ?? photo)).not.toContain("Canon");
			expect(image?.contents.subarray(0, 2)).toEqual(
				new Uint8Array([255, 216]),
			);
		}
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
