import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import * as XLSX from "xlsx";
import { cleanWordText, extractDoc, extractPpt } from "./legacy";
import type { Block } from "./model";
import { extractRtf, rtfToText } from "./rtf";

const bytes = (name: string) =>
	new Uint8Array(readFileSync(`fixtures/${name}`));

function lookup(name: string) {
	const cfb = XLSX.CFB.read(bytes(name), { type: "array" });
	return (stream: string) => {
		const e = XLSX.CFB.find(cfb, stream);
		return e?.content ? Uint8Array.from(e.content as ArrayLike<number>) : null;
	};
}

/** The plain-text readers: what a file falls back to when its
 * formatting cannot be read. */
const allText = (doc: { blocks: Block[] } | { slides: Block[][] }) =>
	("blocks" in doc ? doc.blocks : doc.slides.flat())
		.map((b) => b.text)
		.join("\n");
const plain = <T extends { kind: string }>(doc: T) => {
	if (doc.kind === "rich") throw new Error("expected plain text");
	return doc as Exclude<T, { kind: "rich" }>;
};

describe("legacy Word (.doc)", () => {
	it("extracts paragraphs including non-ASCII text", () => {
		const doc = plain(extractDoc(lookup("sample.doc")));
		const text = allText(doc);
		expect(text).toContain("Paperwren Legacy Fixture");
		expect(text).toContain("The quick brown fox jumps over the lazy dog.");
		expect(text).toContain("ünïcödé");
	});
	it("shows field results, not field codes", () => {
		expect(cleanWordText("a\u0013 HYPERLINK x \u0014link\u0015b\r")).toBe(
			"alinkb\n",
		);
	});
});

describe("legacy PowerPoint (.ppt)", () => {
	it("groups text by slide in order", () => {
		const doc = extractPpt(lookup("sample.ppt"));
		expect(doc.kind).toBe("slides");
		if (doc.kind !== "slides") return;
		expect(doc.slides).toHaveLength(3);
		expect(doc.slides[0][0].text).toBe("Quarterly Review");
		expect(doc.slides[1].map((b) => b.text).join(" ")).toContain(
			"Revenue up 12%",
		);
		expect(allText(doc)).not.toContain("Speaker note text");
	});
	it("reads Word 6/95 files as text instead of refusing them", () => {
		const text = allText(plain(extractDoc(lookup("legacy/Word95.doc"))));
		expect(text.length).toBeGreaterThan(100);
	});
});

describe("RTF", () => {
	it("extracts text from a real file", () => {
		const text = allText(plain(extractRtf(bytes("sample.rtf"))));
		expect(text).toContain("The quick brown fox");
		expect(text).toContain("ünïcödé");
		expect(text).not.toMatch(/\\|fonttbl|Times New Roman;/);
	});
	it("handles escapes, unicode and ignorable groups", () => {
		expect(rtfToText("{\\rtf1{\\*\\gen x}A\\'e9\\u8212?B\\par C\\{\\}}")).toBe(
			"Aé—B\nC{}",
		);
	});
	it("reads each alphabet by the code page of the file", () => {
		for (const [page, letters, text] of [
			[1250, "Za\\'bf\\'f3\\'b3\\'e6", "Zażółć"],
			[1251, "\\'cf\\'f0\\'e8\\'e2\\'e5\\'f2 \\'ec\\'e8\\'f0", "Привет мир"],
			[1253, "\\'ca\\'e1\\'eb\\'e7\\'ec\\'dd\\'f1\\'e1", "Καλημέρα"],
			[1254, "\\'dd\\'f0ne, \\'fe\\'fd\\'fek", "İğne, şışk"],
			[1255, "\\'f9\\'ec\\'e5\\'ed", "שלום"],
			[1256, "\\'e3\\'d1\\'cd\\'c8\\'c7", "مرحبا"],
			[874, "\\'ca\\'c7\\'d1\\'ca\\'b4\\'d5", "สวัสดี"],
			[936, "\\'d6\\'d0\\'ce\\'c4\\'ba\\'cf\\'cd\\'ac", "中文合同"],
			[949, "\\'c7\\'d1\\'b1\\'b9\\'be\\'ee", "한국어"],
			[950, "\\'c1\\'63\\'c5\\'e9\\'a4\\'a4\\'a4\\'e5", "繁體中文"],
		] as const)
			expect(
				rtfToText(`{\\rtf1\\ansi\\ansicpg${page}\\deff0 ${letters}}`),
				String(page),
			).toBe(text);
	});
	it("reads each stretch by the alphabet of its font", () => {
		const fonts =
			"{\\fonttbl{\\f0\\fnil\\fcharset0 Arial;}{\\f1\\fnil\\fcharset204{\\*\\fname Arial;}Arial Cyr;}{\\f2\\fnil\\fcharset178 Arial;}{\\f3\\fcharset1 X;}}";
		expect(
			rtfToText(
				`{\\rtf1\\ansi\\ansicpg1254\\deff0${fonts}caf\\'e9 {\\f1 \\'ec\\'e8\\'f0} {\\f2\\'e3\\'d1}\\f3 \\'fe\\plain  \\'fe}`,
			),
		).toBe("café мир مرş þ");
	});
	it("keeps the two halves of a letter together", () => {
		// The second half of each may be a plain letter, and a line of the
		// file may end between them.
		expect(
			rtfToText(
				"{\\rtf1\\ansicpg932 \\'93\\'fa\\'83\\'5c\\'83A\\'83\r\n\\'41}",
			),
		).toBe("日ソアア");
		expect(rtfToText("{\\rtf1\\ansicpg936 \xd6\xd0\xce\xc4}")).toBe("中文");
	});
	it("drops only the stand-in of an escaped letter", () => {
		expect(
			rtfToText(
				"{\\rtf1\\ansicpg936{\\uc2\\u20013\\'d6\\'d0}{\\uc1\\u8364}ab\\uc0\\u8364 c\\uc1\\u-10179?\\u-8704?}",
			),
		).toBe("中€ab€c😀");
	});
	it("falls back where a browser has no such code page", () => {
		expect(rtfToText("{\\rtf1\\ansicpg437 plain \\'e9}")).toBe("plain é");
	});
	it("leaves out words deleted with Track Changes", () => {
		expect(
			rtfToText(
				"{\\rtf1 The fee is {\\deleted\\revauthdel1\\revdttmdel7 500}{\\revised\\revauth1 900} euro.\\par {\\deleted a\\deleted0 b}\\deleted c\\plain d}",
			),
		).toBe("The fee is 900 euro.\nbd");
	});
	it("steps over a picture's own bytes", () => {
		expect(rtfToText("{\\rtf1 a{\\pict\\wmetafile8\\bin5 }}{{\\}b}")).toBe(
			"ab",
		);
	});
});
