import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import {
	PICKER_EXTENSIONS,
	SCRIPT_EXTENSIONS,
	formatFromName,
	isLargeFile,
	kindOf,
	largeFileLimit,
	mimeOf,
} from "../formats";
import { sniffFormat } from "../sniff";

const fixture = (name: string) => {
	const b = readFileSync(`fixtures/${name}`);
	return b.buffer.slice(
		b.byteOffset,
		b.byteOffset + b.byteLength,
	) as ArrayBuffer;
};

describe("sniffFormat", () => {
	it("recognises vCards only at the first non-blank line", () => {
		const encode = (text: string) => new TextEncoder().encode(text).buffer;
		expect(
			sniffFormat(
				encode("# Example\n```vcf\nBEGIN:VCARD\nEND:VCARD\n```"),
				"notes.md",
			),
		).toBe("md");
		expect(
			sniffFormat(
				encode("\uFEFF\r\n \t\r\nbegin:vcard\r\nEND:VCARD"),
				"contacts.txt",
			),
		).toBe("vcf");
	});

	it("recognises a binary glTF by its first bytes, not its name", () => {
		expect(sniffFormat(fixture("model.glb"))).toBe("glb");
		expect(sniffFormat(fixture("model.glb"), "model.bin")).toBe("glb");
		expect(sniffFormat(fixture("model-truncated.glb"), "m.txt")).toBe("glb");
		// Named a model, but only text: the viewer says what is wrong.
		const text = new TextEncoder().encode('{"asset":{"version":"2.0"}}');
		expect(sniffFormat(text.buffer as ArrayBuffer, "scene.glb")).toBe("glb");
		expect(sniffFormat(text.buffer as ArrayBuffer, "scene.json")).toBe("txt");
		expect(formatFromName("Duck.GLB")).toBe("glb");
		expect(PICKER_EXTENSIONS).toContain("glb");
		expect(kindOf("glb")).toBe("other");
	});

	it.each([
		["sample.pdf", "pdf"],
		["sample.docx", "docx"],
		["sample.xlsx", "xlsx"],
		["sample.pptx", "pptx"],
		["sample.doc", "doc"],
		["sample.xls", "xls"],
		["sample.ppt", "ppt"],
		["sample.odt", "odt"],
		["sample.ods", "ods"],
		["sample.odp", "odp"],
		["sample.rtf", "rtf"],
		["sample.txt", "txt"],
		["sample.csv", "csv"],
		["features/book.epub", "epub"],
	])("%s is %s even without a name", (file, expected) => {
		const hint = expected === "csv" ? file : "";
		expect(sniffFormat(fixture(file), hint)).toBe(expected);
	});

	it("ignores a lying extension", () => {
		expect(sniffFormat(fixture("sample.pdf"), "photo.docx")).toBe("pdf");
	});

	it("rejects binary junk and damaged containers", () => {
		expect(sniffFormat(new Uint8Array([0, 1, 2, 3, 250, 0]).buffer)).toBe(
			"unknown",
		);
		expect(sniffFormat(fixture("archive.xyz"))).not.toBe("pdf");
	});

	it("treats UTF-16 text as text", () => {
		const bytes = new Uint8Array([0xff, 0xfe, 0x68, 0, 0x69, 0]);
		expect(sniffFormat(bytes.buffer)).toBe("txt");
	});

	it("knows a web page, whatever it is called", () => {
		const as = (text: string, name: string) =>
			sniffFormat(new TextEncoder().encode(text).buffer as ArrayBuffer, name);
		const page = "<!-- saved from x -->\n<!DOCTYPE html><html><body>Sign in";
		for (const name of ["a.html", "a.htm", "invoice.pdf", "letter.doc", "a"])
			expect(as(page, name)).toBe("html");
		// Part of one, under a document's name only.
		expect(as("<table><tr><td>1</td></tr></table>", "letter.doc")).toBe("html");
		expect(as("<table><tr><td>1</td></tr></table>", "a")).toBe("txt");
		// Text and code are shown as they were written.
		for (const name of ["a.txt", "a.vue", "a.php", "a.xml"])
			expect(as(page, name)).toBe("txt");
		expect(
			as(
				"MIME-Version: 1.0\r\nContent-Type: multipart/related; boundary=x\r\n\r\n--x",
				"export.doc",
			),
		).toBe("html");
	});

	it("knows an email and a calendar", () => {
		const as = (text: string, name: string) =>
			sniffFormat(new TextEncoder().encode(text).buffer as ArrayBuffer, name);
		const mail = "From: a@example.com\nMessage-ID: <1>\nSubject: Hi\n\nHello";
		expect(as(mail, "mail.eml")).toBe("eml");
		expect(as(mail, "")).toBe("eml");
		expect(as(`From a@example.com Thu Mar 5\n${mail}`, "mail.eml")).toBe("eml");
		expect(as(mail, "mail.txt")).toBe("txt");
		// A memo is not one.
		expect(as("From: Anna\nTo: Bob\n\nHello", "")).toBe("txt");
		expect(as("BEGIN:VCALENDAR\r\nEND:VCALENDAR", "a.txt")).toBe("ics");
		expect(as("-----BEGIN PRIVATE KEY-----", "server.key")).toBe("txt");
	});

	it("uses the name only to refine text", () => {
		const text = new TextEncoder().encode("# Title\n").buffer as ArrayBuffer;
		expect(sniffFormat(text, "notes.md")).toBe("md");
		expect(sniffFormat(text, "")).toBe("txt");
	});
});

describe("formatFromName / kindOf", () => {
	it("maps extensions case-insensitively", () => {
		expect(formatFromName("Report.PDF")).toBe("pdf");
		expect(formatFromName("a.tar.gz")).toBe("unknown");
		expect(formatFromName("noext")).toBe("unknown");
	});
	it("knows a photo saved by a browser, and templates", () => {
		expect(formatFromName("download.jfif")).toBe("image");
		expect(mimeOf("image", "download.jfif")).toBe("image/jpeg");
		for (const [name, format] of [
			["letter.dotm", "docx"],
			["letter.dot", "doc"],
			["budget.xltm", "xlsx"],
			["budget.xlt", "xls"],
			["theme.potx", "pptx"],
			["theme.potm", "pptx"],
			["show.ppsm", "pptx"],
			["theme.pot", "ppt"],
			["letter.ott", "odt"],
			["budget.ots", "ods"],
			["theme.otp", "odp"],
		])
			expect(formatFromName(name)).toBe(format);
	});
	it("groups formats into families", () => {
		expect(kindOf("doc")).toBe("doc");
		expect(kindOf("ods")).toBe("sheet");
		expect(kindOf("ppt")).toBe("slides");
		expect(kindOf("md")).toBe("text");
	});
});

import { friendlyName, isOpaqueName } from "../formats";

describe("friendlyName", () => {
	it("never shows a provider id", () => {
		expect(isOpaqueName("1234")).toBe(true);
		expect(isOpaqueName("msf:1234")).toBe(true);
		expect(isOpaqueName("document%3A5521")).toBe(true);
		expect(isOpaqueName("Tax return 2026.pdf")).toBe(false);
		expect(isOpaqueName("image%3A88")).toBe(true);
	});

	it("keeps a real name in any script", () => {
		expect(isOpaqueName("договор.pdf")).toBe(false);
		expect(isOpaqueName("报告.docx")).toBe(false);
		expect(isOpaqueName("表.xlsx")).toBe(false);
		expect(isOpaqueName("عقد 2026.pdf")).toBe(false);
		expect(isOpaqueName("Relatório.pdf")).toBe(false);
		expect(friendlyName("договор", "pdf")).toBe("договор.pdf");
		expect(friendlyName("msf:1234", "pdf")).toBe("PDF document.pdf");
		expect(friendlyName("1234", "xlsx")).toBe("Spreadsheet.xlsx");
		expect(friendlyName("Budget", "xlsx")).toBe("Budget.xlsx");
		expect(friendlyName("Report.docx", "docx")).toBe("Report.docx");
	});
});

import { strToU8, zipSync } from "fflate";
import { ooxmlFamily } from "../sniff";

describe("Office packages with embedded parts", () => {
	const OOXML = "application/vnd.openxmlformats-officedocument";
	const types = (...parts: string[]) =>
		`<?xml version="1.0"?><Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types">${parts.join("")}</Types>`;
	const xlsxDefault = `<Default Extension="xlsx" ContentType="${OOXML}.spreadsheetml.sheet"/>`;
	const docxDefault = `<Default Extension="docx" ContentType="${OOXML}.wordprocessingml.document"/>`;

	it("a deck with a chart's embedded workbook is still a deck", () => {
		const xml = types(
			xlsxDefault,
			docxDefault,
			`<Override PartName="/ppt/presentation.xml" ContentType="${OOXML}.presentationml.presentation.main+xml"/>`,
		);
		expect(ooxmlFamily(xml)).toBe("pptx");
		const zip = zipSync({ "[Content_Types].xml": strToU8(xml) });
		expect(sniffFormat(zip.buffer as ArrayBuffer, "1234")).toBe("pptx");
	});

	it("a workbook or document embedding other files keeps its family", () => {
		expect(
			ooxmlFamily(
				types(
					docxDefault,
					`<Default Extension="pptx" ContentType="${OOXML}.presentationml.presentation"/>`,
					`<Override PartName="/xl/workbook.xml" ContentType="${OOXML}.spreadsheetml.sheet.main+xml"/>`,
				),
			),
		).toBe("xlsx");
		expect(
			ooxmlFamily(
				types(
					xlsxDefault,
					`<Override PartName="/word/document.xml" ContentType="application/vnd.ms-word.document.macroEnabled.main+xml"/>`,
				),
			),
		).toBe("docx");
	});

	it("recognises slide shows, templates and macro decks", () => {
		for (const t of [
			`${OOXML}.presentationml.slideshow.main+xml`,
			`${OOXML}.presentationml.template.main+xml`,
			"application/vnd.ms-powerpoint.presentation.macroEnabled.main+xml",
		])
			expect(
				ooxmlFamily(
					types(
						xlsxDefault,
						`<Override PartName="/ppt/presentation.xml" ContentType="${t}"/>`,
					),
				),
			).toBe("pptx");
	});

	it("falls back to the main part's name, then to any mention", () => {
		expect(
			ooxmlFamily(
				types(
					xlsxDefault,
					`<Override PartName="/ppt/presentation.xml" ContentType="application/xml"/>`,
				),
			),
		).toBe("pptx");
		expect(ooxmlFamily(types(xlsxDefault))).toBe("xlsx");
		expect(ooxmlFamily(types())).toBe("unknown");
	});
});

describe("large files", () => {
	const MB = 1024 * 1024;
	it("allows a PDF far more room than an Office file", () => {
		expect(largeFileLimit("pdf")).toBeGreaterThan(largeFileLimit("xlsx"));
		expect(isLargeFile("scan.pdf", 150 * MB)).toBe(false);
		expect(isLargeFile("scan.pdf", 201 * MB)).toBe(true);
		expect(isLargeFile("ledger.xlsx", 39 * MB)).toBe(false);
		expect(isLargeFile("ledger.XLSX", 41 * MB)).toBe(true);
		expect(isLargeFile("photo.jpg", 61 * MB)).toBe(true);
	});
	it("never calls an unknown size large", () => {
		expect(isLargeFile("ledger.xlsx", 0)).toBe(false);
		expect(isLargeFile("no-extension", 99 * MB)).toBe(false);
		expect(isLargeFile("no-extension", 101 * MB)).toBe(true);
	});
});

describe("the desktop's own list of documents", () => {
	/** The extensions listed in a Rust constant of src-tauri/src/open.rs. */
	const rustList = (name: string) => {
		const source = readFileSync("src-tauri/src/open.rs", "utf-8");
		const body = new RegExp(`${name}: &\\[&str\\] = &\\[([^\\]]*)\\]`).exec(
			source,
		)?.[1];
		return [...(body ?? "").matchAll(/"([a-z0-9]+)"/g)].map((m) => m[1]);
	};

	it("opens the same files as the app", () => {
		const desktop = [
			...rustList("DOCUMENT_EXTENSIONS"),
			...rustList("SCRIPT_EXTENSIONS"),
		].sort();
		expect(desktop).toEqual([...PICKER_EXTENSIONS].sort());
	});

	it("offers the same files in both Windows installers as elsewhere", () => {
		const config = JSON.parse(
			readFileSync("src-tauri/tauri.conf.json", "utf-8"),
		) as {
			bundle: { fileAssociations: Array<{ ext: string[]; name: string }> };
		};
		const offered = config.bundle.fileAssociations.flatMap(({ ext, name }) =>
			ext.map((e) => `${e} ${name}`),
		);
		for (const entry of offered)
			expect(PICKER_EXTENSIONS).toContain(entry.split(" ")[0]);
		// The setup .exe: the name matters too, as the class that older
		// versions registered and an update has to clear away.
		const setup = readFileSync("src-tauri/windows/installer.nsh", "utf-8");
		expect(
			[
				...setup.matchAll(/insertmacro \$\{ACTION\} "([a-z0-9]+)" "([^"]+)"/g),
			].map((m) => `${m[1]} ${m[2]}`),
		).toEqual(expect.arrayContaining(offered));
		const msi = readFileSync("src-tauri/windows/file-types.wxs", "utf-8");
		expect(/Types = "([^"]+)"/.exec(msi)?.[1].split(";").sort()).toEqual(
			offered.map((entry) => entry.split(" ")[0]).sort(),
		);
		// Tauri's own registration would take each type over.
		const windows = JSON.parse(
			readFileSync("src-tauri/tauri.windows.conf.json", "utf-8"),
		);
		expect(windows.bundle.fileAssociations).toEqual([]);
	});

	it("never hands on the same scripts the app keeps to itself", () => {
		expect(rustList("SCRIPT_EXTENSIONS").sort()).toEqual(
			[...SCRIPT_EXTENSIONS].sort(),
		);
		for (const script of SCRIPT_EXTENSIONS)
			expect(rustList("DOCUMENT_EXTENSIONS")).not.toContain(script);
	});
});
