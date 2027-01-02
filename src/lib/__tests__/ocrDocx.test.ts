// @vitest-environment jsdom
import { strFromU8, unzipSync } from "fflate";
import { describe, expect, it } from "vitest";
import { ocrDocx } from "../ocrDocx";

const word = "http://schemas.openxmlformats.org/wordprocessingml/2006/main";

function open(pages: string[]) {
	const files = unzipSync(ocrDocx(pages));
	const part = (name: string) => {
		const xml = new DOMParser().parseFromString(
			strFromU8(files[name]),
			"application/xml",
		);
		expect(xml.querySelector("parsererror")).toBeNull();
		return xml;
	};
	return { files, part };
}

describe("Word export from Read text", () => {
	it("contains just a Word document and its package declarations", () => {
		const { files, part } = open(["Hello"]);
		expect(Object.keys(files).sort()).toEqual([
			"[Content_Types].xml",
			"_rels/.rels",
			"word/document.xml",
		]);
		const type = part("[Content_Types].xml").querySelector("Override");
		expect(type?.getAttribute("PartName")).toBe("/word/document.xml");
		expect(type?.getAttribute("ContentType")).toContain(
			"wordprocessingml.document.main+xml",
		);
		const target = part("_rels/.rels").querySelector("Relationship");
		expect(target?.getAttribute("Type")).toMatch(/\/officeDocument$/);
		expect(target?.getAttribute("Target")).toBe("word/document.xml");
	});

	it("preserves paragraphs, line breaks and a blank page between two reads", () => {
		const xml = open(["One\nTwo\n\nThree", "", "Four"]).part(
			"word/document.xml",
		);
		const paragraphs = Array.from(xml.getElementsByTagNameNS(word, "p"));
		expect(paragraphs.map((p) => p.textContent)).toEqual([
			"OneTwo",
			"Three",
			"",
			"Four",
		]);
		const breaks = Array.from(xml.getElementsByTagNameNS(word, "br"));
		expect(breaks.map((br) => br.getAttributeNS(word, "type"))).toEqual([
			null,
			"page",
			"page",
		]);
	});

	it("keeps markup as text and handles mixed scripts, controls and tabs", () => {
		const literal = '  </w:t><w:drawing/> & "📚" 中文  ';
		const xml = open([`${literal}\t\u0001\ud800\n\nمرحبا بالعالم`]).part(
			"word/document.xml",
		);
		const nodes = (name: string) =>
			Array.from(xml.getElementsByTagNameNS(word, name));
		expect(nodes("drawing")).toHaveLength(0);
		expect(nodes("t").map((node) => node.textContent)).toEqual([
			literal,
			"��",
			"مرحبا بالعالم",
		]);
		expect(nodes("t")[0].getAttribute("xml:space")).toBe("preserve");
		expect(nodes("tab")).toHaveLength(1);
		expect(nodes("bidi")).toHaveLength(1);
		expect(nodes("rtl")).toHaveLength(1);
		expect(nodes("br")).toHaveLength(0);
	});
});
