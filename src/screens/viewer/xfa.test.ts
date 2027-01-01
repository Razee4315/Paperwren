import type { PDFDocumentProxy } from "pdfjs-dist";
import { describe, expect, it } from "vitest";
import { madeForAdobe } from "./xfa";

const pdf = (text: string, widget = false, numPages = 1) =>
	({
		numPages,
		getPage: async () => ({
			getAnnotations: async () => (widget ? [{ subtype: "Widget" }] : []),
			getTextContent: async () => ({ items: text ? [{ str: text }] : [] }),
		}),
	}) as unknown as PDFDocumentProxy;

const WAIT =
	"Please wait... If this message is not eventually replaced with the proper contents of the document, your PDF viewer may not be able to display it. You can upgrade to the latest version of Adobe Reader.";

describe("a form made only for Adobe Reader", () => {
	it("is known by the page that waits for it", async () => {
		const info = { IsXFAPresent: true, IsAcroFormPresent: false };
		expect(await madeForAdobe(pdf(WAIT), info)).toBe(true);
		expect(
			await madeForAdobe(pdf(WAIT), { ...info, IsAcroFormPresent: true }),
		).toBe(true);
		expect(await madeForAdobe(pdf(""), info)).toBe(true);
	});

	it("is not one that has ordinary fields or pages of its own", async () => {
		const info = { IsXFAPresent: true, IsAcroFormPresent: true };
		expect(await madeForAdobe(pdf(WAIT, true), info)).toBe(false);
		expect(
			await madeForAdobe(
				pdf("Use Adobe Reader to sign. Fill in page 2.", false, 2),
				info,
			),
		).toBe(false);
		expect(
			await madeForAdobe(
				pdf("A flattened letter about the rent, with enough words to be one."),
				{ ...info, IsAcroFormPresent: false },
			),
		).toBe(false);
		expect(await madeForAdobe(pdf(WAIT), { IsXFAPresent: false })).toBe(false);
	});
});
