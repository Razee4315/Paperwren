// @vitest-environment node
import { readFileSync } from "node:fs";
import fontkit from "@cantoo/fontkit";
import { describe, expect, it } from "vitest";
import {
	FACES,
	type HandFace,
	PLAIN_FAMILY,
	faceFamily,
	familyFor,
	handWrites,
} from "../handwriting";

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
		for (const text of ["سلام دنیا", "مرحبا", "नमस्ते", "你好", "Привет"])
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

	it("shows a written line in its face", () => {
		expect(familyFor("neat", "Hello")).toBe(faceFamily("neat"));
		expect(familyFor("plain", "Hello")).toBe(PLAIN_FAMILY);
		expect(faceFamily("quick")).toContain("Caveat");
	});

	it("only claims letters each face's file has", () => {
		for (const [face, path] of Object.entries(FILES) as [HandFace, string][]) {
			const font = fontkit.create(readFileSync(path));
			if (!("hasGlyphForCodePoint" in font)) throw new Error(path);
			const missing: string[] = [];
			for (let code = 0x20; code < 0x2200; code++) {
				const ch = String.fromCodePoint(code);
				if (handWrites(face, ch) && !font.hasGlyphForCodePoint(code))
					missing.push(ch);
			}
			expect(missing, face).toEqual([]);
		}
	});
});
