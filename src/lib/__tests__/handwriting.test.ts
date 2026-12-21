// @vitest-environment node
import { readFileSync } from "node:fs";
import fontkit from "@cantoo/fontkit";
import { PDFDocument } from "@cantoo/pdf-lib";
import * as pdfjs from "pdfjs-dist/legacy/build/pdf.mjs";
import { describe, expect, it } from "vitest";
import {
	FACES,
	type HandFace,
	PLAIN_FAMILY,
	faceFamily,
	familyFor,
	handWrites,
} from "../handwriting";
import { type MarkFont, fillAndSign, fontRuns } from "../pdfTools";

pdfjs.GlobalWorkerOptions.workerSrc = new URL(
	"../../../node_modules/pdfjs-dist/legacy/build/pdf.worker.mjs",
	import.meta.url,
).href;

const FILES: Record<HandFace, string> = {
	neat: "node_modules/@fontsource/patrick-hand/files/patrick-hand-latin-400-normal.woff",
	cursive:
		"node_modules/@fontsource/dancing-script/files/dancing-script-latin-400-normal.woff",
	quick: "node_modules/@fontsource/caveat/files/caveat-latin-400-normal.woff",
};

describe("handwriting faces", () => {
	it("writes Latin text in a face, and nothing in Plain", () => {
		expect(handWrites("neat", "Ayesha Khan, 5 Dec 2026")).toBe(true);
		expect(handWrites("cursive", "Größe: 12 € — “ok”…")).toBe(true);
		expect(handWrites("quick", "Ça va? Sí, señor.")).toBe(true);
		expect(handWrites("plain", "Ayesha Khan")).toBe(false);
	});

	it("leaves a line in Plain when the face lacks one of its letters", () => {
		// Urdu, Arabic, Hindi, Chinese, Russian: not in a Latin file.
		for (const text of ["سلام دنیا", "مرحبا", "नमस्ते", "你好"])
			for (const face of FACES) {
				expect(handWrites(face, text), `${face} ${text}`).toBe(false);
				expect(familyFor(face, text)).toBe(PLAIN_FAMILY);
			}
		// A Latin line with one letter from elsewhere stays whole in Plain.
		expect(handWrites("neat", "Ayesha خان")).toBe(false);
		// Łódź: Latin Extended, outside the Latin part of each file.
		expect(handWrites("cursive", "Łódź")).toBe(false);
		// Patrick Hand has no micro sign; the others have.
		expect(handWrites("neat", "5 µm")).toBe(false);
		expect(handWrites("quick", "5 µm")).toBe(true);
	});

	it("writes Cyrillic in the face that has it", () => {
		for (const text of ["Привіт, Ґанно! 5 €", "Ђорђе Њ. № 7"]) {
			expect(handWrites("quick", text)).toBe(true);
			expect(handWrites("neat", text)).toBe(false);
			expect(handWrites("cursive", text)).toBe(false);
		}
		expect(handWrites("quick", "Иван 你好")).toBe(false);
	});

	it("saves a line of two scripts as text, each piece in its own file", async () => {
		const read = (name: string, part: string): MarkFont => {
			const bytes = readFileSync(
				`node_modules/@fontsource/caveat/files/caveat-${part}-400-normal.woff`,
			);
			const font = fontkit.create(bytes);
			if (!("hasGlyphForCodePoint" in font)) throw new Error(part);
			return {
				name,
				bytes: new Uint8Array(bytes),
				ascent: font.ascent / font.unitsPerEm,
				descent: Math.abs(font.descent) / font.unitsPerEm,
				writes: (text) =>
					[...text].every((ch) =>
						font.hasGlyphForCodePoint(ch.codePointAt(0) ?? 0),
					),
			};
		};
		const font = {
			...read("quick", "latin"),
			more: read("quick-cyrillic", "cyrillic"),
		};
		// Every letter claimed for Cyrillic is in its file.
		for (let code = 0x400; code < 0x530; code++) {
			const ch = String.fromCodePoint(code);
			if (handWrites("quick", ch))
				expect(font.more.writes?.(ch), ch).toBe(true);
		}
		expect(fontRuns("Иван K. № 7", font).map(([text]) => text)).toEqual([
			"Иван",
			" K. ",
			"№",
			" 7",
		]);
		expect(fontRuns("Иван")).toEqual([["Иван", undefined]]);

		const doc = await PDFDocument.create();
		doc.addPage([400, 400]);
		const saved = await fillAndSign(await doc.save(), {
			marks: [
				{
					page: 0,
					x: 0.1,
					y: 0.1,
					w: 0.5,
					h: 0.05,
					kind: "text",
					text: "Іван Kovalenko",
					color: "#111111",
					font,
				},
			],
		});
		const pdf = await pdfjs.getDocument({ data: saved, verbosity: 0 }).promise;
		const { items } = await (await pdf.getPage(1)).getTextContent();
		const words = items.map((i) => ("str" in i ? i.str : "")).join("");
		expect(words.replace(/\s+/g, " ").trim()).toBe("Іван Kovalenko");
		await pdf.destroy();
	});

	it("shows a written line in its face", () => {
		expect(familyFor("neat", "Hello")).toBe(faceFamily("neat"));
		expect(familyFor("plain", "Hello")).toBe(PLAIN_FAMILY);
		expect(faceFamily("quick")).toContain("Caveat");
	});

	it("only claims letters each face's file has", () => {
		for (const [face, path] of Object.entries(FILES) as [HandFace, string][]) {
			const font = fontkit.create(readFileSync(path));
			if (!("hasGlyphForCodePoint" in font)) throw new Error(path);
			// Caveat's Cyrillic is a file of its own, checked below.
			const second = face === "quick" ? /[\u0400-\u04ff\u2116]/ : null;
			const missing: string[] = [];
			for (let code = 0x20; code < 0x2200; code++) {
				const ch = String.fromCodePoint(code);
				if (second?.test(ch)) continue;
				if (handWrites(face, ch) && !font.hasGlyphForCodePoint(code))
					missing.push(ch);
			}
			expect(missing, face).toEqual([]);
		}
	});
});
