import { t } from "@/lib/i18n";
import type { PDFDocumentProxy } from "pdfjs-dist";
import type { PageNote } from "./formFields";

/**
 * Whether a PDF is a form in Adobe's own form language (XFA) and nothing
 * else. Its pages are not in the file as pages: there is one that says
 * "Please wait…" until Adobe Reader draws the form, and here it would say
 * so for ever. Many a good form carries XFA beside ordinary fields, and a
 * flattened one may keep what is left of it: those are shown as they are.
 */
export async function madeForAdobe(
	doc: PDFDocumentProxy,
	info: Record<string, unknown>,
): Promise<boolean> {
	// Ordinary instructions can also mention Adobe Reader, with the
	// fields on later pages. Only the lone placeholder blocks opening.
	if (info.IsXFAPresent !== true || doc.numPages !== 1) return false;
	const page = await doc.getPage(1);
	const notes = (await page.getAnnotations()) as PageNote[];
	if (notes.some((note) => note.subtype === "Widget")) return false;
	const { items } = await page.getTextContent();
	const text = (items as Array<{ str?: string }>)
		.map((item) => item.str ?? "")
		.join(" ");
	// The page that waits names Adobe in every language, and says little.
	if (text.trim()) return /adobe|acrobat/i.test(text) && text.length < 2000;
	return info.IsAcroFormPresent !== true;
}

export const adobeFormMessage = () =>
	t(
		"This form was made only for Adobe Reader and can't be shown here. Open it in Adobe Reader on a computer, or ask for an ordinary PDF.",
	);
