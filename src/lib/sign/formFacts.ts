/**
 * What pdf.js doesn't say about a form's boxes, read from the file itself:
 * which places to sign hold a signature already, which boxes are ticked
 * (pdf.js misses one whose on-state is not in Latin letters), and a
 * description written once for a group of boxes. It reads the whole file,
 * so it runs in the signature check's worker, and only for a form that
 * needs it.
 */

import {
	PDFDict,
	PDFDocument,
	PDFHexString,
	PDFName,
	PDFNull,
	type PDFObject,
	PDFString,
} from "@cantoo/pdf-lib";

/** By the box's id, as pdf.js gives it ("12R"). */
export interface FormFacts {
	/** Places to sign: whether each is signed. One that is not here could
	 * not be read. */
	signed: Record<string, boolean>;
	/** Boxes that are ticked. */
	ticked: Record<string, true>;
	/** What a box is for, in the words of the form's author. */
	described: Record<string, string>;
}

export async function formFacts(
	pdf: Uint8Array,
	password?: string,
): Promise<FormFacts> {
	const doc = await PDFDocument.load(pdf, {
		password: password ?? "",
		updateMetadata: false,
		throwOnInvalidObject: false,
		parseSpeed: Number.POSITIVE_INFINITY,
	});
	const key = (name: string) => PDFName.of(name);
	/** An entry of a box, or of the fields it belongs to. */
	const of = (box: PDFDict, name: string): PDFObject | undefined => {
		let at: PDFDict | undefined = box;
		for (let depth = 0; at && depth < 32; depth++) {
			const value = at.lookup(key(name));
			if (value && value !== PDFNull) return value;
			const parent: PDFObject | undefined = at.lookup(key("Parent"));
			at = parent instanceof PDFDict ? parent : undefined;
		}
		return undefined;
	};
	const facts: FormFacts = { signed: {}, ticked: {}, described: {} };
	for (const [ref, box] of doc.context.enumerateIndirectObjects()) {
		if (!(box instanceof PDFDict)) continue;
		if (box.get(key("Subtype")) !== key("Widget")) continue;
		const id = `${ref.objectNumber}R${ref.generationNumber || ""}`;
		const words = of(box, "TU");
		if (words instanceof PDFString || words instanceof PDFHexString)
			facts.described[id] = words.decodeText();
		const kind = of(box, "FT");
		if (kind === key("Sig")) facts.signed[id] = !!of(box, "V");
		else if (kind === key("Btn")) {
			const state = box.lookup(key("AS")) ?? of(box, "V");
			if (state instanceof PDFName && state !== key("Off"))
				facts.ticked[id] = true;
		}
	}
	return facts;
}
