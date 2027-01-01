// @vitest-environment jsdom
import { describe, expect, it } from "vitest";
import * as XLSX from "xlsx";
import { readHtmlTables } from "../htmlTable";
import { oleTop } from "../oleTop";
import { decodeSheetText, isPage, isSheetText } from "../sheetText";
import { sniffFormat } from "../sniff";

const utf8 = (text: string) => new TextEncoder().encode(text);
const PAGE =
	"<html><head><style>td{color:red}</style></head><body><table><tr><td>Date</td></tr></table></body></html>";
const XML =
	'<?xml version="1.0"?><?mso-application progid="Excel.Sheet"?><Workbook xmlns="urn:schemas-microsoft-com:office:spreadsheet"/>';

describe("files named .xls that are text", () => {
	it("are sheets when they hold a table, columns or Excel's XML", () => {
		for (const text of [PAGE, XML, "Date\tAmount\n05/03/2026\t12\n"]) {
			expect(isSheetText(utf8(text))).toBe(true);
			expect(sniffFormat(utf8(text).buffer, "statement.xls")).toBe("xls");
		}
	});

	it("are not when there is nothing to show as one", () => {
		for (const text of [
			"<!DOCTYPE html><html><body>Your session has expired</body></html>",
			'{"error":"not found","code":404}',
			"MIME-Version: 1.0; x",
			"Just a sentence",
		])
			expect(isSheetText(utf8(text))).toBe(false);
	});

	it("keep their own kind under any other name", () => {
		expect(sniffFormat(utf8("a\tb").buffer, "notes.txt")).toBe("txt");
		expect(sniffFormat(utf8("a\tb").buffer, "data.csv")).toBe("csv");
	});

	it("go by the encoding a page says it is in", () => {
		// "Şule" in Turkish Windows-1254: the S with a cedilla is 0xDE.
		const head = utf8('<meta charset="windows-1254"><table><td>');
		const page = new Uint8Array([...head, 0xde, 0x75, 0x6c, 0x65]);
		expect(decodeSheetText(page.buffer)).toContain("Şule");
		expect(decodeSheetText(utf8("Şule").buffer)).toBe("Şule");
		expect(isPage(PAGE)).toBe(true);
		expect(isPage(XML)).toBe(false);
	});
});

describe("readHtmlTables", () => {
	it("reads a page from top to bottom, joined cells and all", () => {
		const { rows, merges } = readHtmlTables(
			`<h2>Konto &uuml;bersicht</h2>
			<table><tr><th colspan="2">Umsätze</th></tr>
			<tr><td rowspan="2">05.03.2026</td><td>Miete<br>März</td></tr>
			<tr><td>12,50&nbsp;€</td></tr></table>
			<p>Ende</p>`,
		);
		expect(rows).toEqual([
			["Konto übersicht"],
			[],
			["Umsätze"],
			["05.03.2026", "Miete\nMärz"],
			["", "12,50 €"],
			["Ende"],
		]);
		expect(merges).toEqual([
			{ s: { r: 2, c: 0 }, e: { r: 2, c: 1 } },
			{ s: { r: 3, c: 0 }, e: { r: 4, c: 0 } },
		]);
	});

	it("looks through a table that only lays the page out", () => {
		const { rows } = readHtmlTables(
			"<table><tr><td><table><tr><td>a</td><td>b</td></tr></table></td></tr></table>",
		);
		expect(rows).toEqual([["a", "b"]]);
	});

	it("leaves out scripts and what the page hides", () => {
		const { rows } = readHtmlTables(
			'<script>alert(1)</script><table><tr style="display:none"><td>x</td></tr><tr><td>seen<span hidden>not</span></td></tr></table>',
		);
		expect(rows).toEqual([["seen"]]);
	});

	it("does not let a cell reach past its own table", () => {
		const { merges } = readHtmlTables(
			'<table><tr><td rowspan="900">a</td><td>b</td></tr></table><table><tr><td>c</td></tr></table>',
		);
		expect(merges).toEqual([{ s: { r: 0, c: 0 }, e: { r: 0, c: 0 } }]);
	});
});

describe("old Office files with others inside", () => {
	const container = (paths: string[]) => {
		const cfb = XLSX.CFB.utils.cfb_new();
		for (const path of paths)
			XLSX.CFB.utils.cfb_add(cfb, path, new Uint8Array(600));
		return new Uint8Array(XLSX.CFB.write(cfb, { type: "array" }) as number[]);
	};

	it("are what lies at the top of the container", () => {
		const book = container(["/Workbook", "/MBD001/WordDocument"]);
		expect(oleTop(book)).toContain("Workbook");
		expect(oleTop(book)).not.toContain("WordDocument");
		expect(sniffFormat(book.buffer as ArrayBuffer, "old.xls")).toBe("xls");
		const letter = container(["/WordDocument", "/ObjectPool/Workbook"]);
		expect(sniffFormat(letter.buffer as ArrayBuffer, "old.doc")).toBe("doc");
	});

	it("say nothing when the container is cut short", () => {
		expect(oleTop(new Uint8Array(100))).toEqual([]);
		expect(oleTop(container(["/Workbook"]).slice(0, 1100))).toEqual([]);
	});
});
