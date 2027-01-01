/**
 * The tags of a PDF (its structure tree) without what they say about
 * some of its pages. A tag can hold the very words of a page: the text
 * to read in place of what is drawn, a picture's description, a
 * heading's title. Each also names its page, so a page taken out of a
 * file would still be written for as long as a tag is.
 */

import type {
	PDFArray,
	PDFDict,
	PDFDocument,
	PDFObject,
	PDFRef,
} from "@cantoo/pdf-lib";
import { arrayOf, deref, dictOf, nameTree } from "./pdfKeep";

type Lib = typeof import("@cantoo/pdf-lib");

/** What a tag keeps once part of what it covers has gone: nothing that
 * could hold that part's words. */
const PLAIN = ["Type", "S", "P", "K", "Pg", "Lang", "ID", "R", "C", "NS"];
/** Where a tag says words of its own. */
const WORDS = ["ActualText", "Alt", "E", "T"];

/** Drop the tags of `pages`, and the words on tags that reach over both
 * them and other pages. Returns whether any tag is left. */
export function dropTags(
	L: Lib,
	doc: PDFDocument,
	pages: Set<PDFRef>,
): boolean {
	const ctx = doc.context;
	const key = L.PDFName.of;
	const root = dictOf(L, ctx, doc.catalog.get(key("StructTreeRoot")));
	if (!root) return false;
	const gone = new Set<PDFRef>();
	const seen = new Set<PDFDict>();
	const pageOf = (dict: PDFDict, above?: PDFRef) => {
		const page = dict.get(key("Pg"));
		return page instanceof L.PDFRef ? page : above;
	};

	/** Trim one child: what is left of it. */
	const trim = (
		raw: PDFObject,
		above: PDFRef | undefined,
		depth: number,
	): "whole" | "cut" | "gone" => {
		const item = deref(L, ctx, raw);
		// A number is a piece of the page the tag over it names. Without
		// one it can't be told whose words they are.
		if (item instanceof L.PDFNumber)
			return above && !pages.has(above) ? "whole" : "gone";
		if (depth > 200) return "gone";
		if (!(item instanceof L.PDFDict) || seen.has(item)) return "whole";
		seen.add(item);
		const page = pageOf(item, above);
		const type = deref(L, ctx, item.get(key("Type")));
		if (type === key("MCR") || type === key("OBJR"))
			return page && !pages.has(page) ? "whole" : "gone";
		const state = trimKids(item, page, depth + 1);
		if (state === "gone") {
			if (raw instanceof L.PDFRef) gone.add(raw);
			for (const [name] of item.entries()) item.delete(name);
		} else if (state === "cut")
			for (const [name] of item.entries())
				if (!PLAIN.includes(name.decodeText())) item.delete(name);
		return state;
	};

	const trimKids = (
		tag: PDFDict,
		page: PDFRef | undefined,
		depth: number,
	): "whole" | "cut" | "gone" => {
		const K = key("K");
		const raw = tag.get(K);
		const many = arrayOf(L, ctx, raw);
		const kids: PDFObject[] = many ? many.asArray() : raw ? [raw] : [];
		if (!kids.length) {
			if (page) return pages.has(page) ? "gone" : "whole";
			// An empty cell of a table names no page. It has no need of words.
			for (const name of WORDS) tag.delete(key(name));
			return "whole";
		}
		let cut = false;
		const left: PDFObject[] = [];
		for (const kid of kids) {
			const state = trim(kid, page, depth);
			if (state !== "whole") cut = true;
			if (state !== "gone") left.push(kid);
		}
		if (!left.length) return "gone";
		if (left.length !== kids.length) tag.set(K, ctx.obj(left) as PDFArray);
		return cut ? "cut" : "whole";
	};

	if (trimKids(root, undefined, 0) === "gone") {
		doc.catalog.delete(key("StructTreeRoot"));
		doc.catalog.delete(key("MarkInfo"));
		for (const ref of gone) ctx.delete(ref);
		return false;
	}
	// Names of tags: only those still there.
	const ids = root.get(key("IDTree"));
	if (ids) {
		const left: PDFObject[] = [];
		for (const [, tag, name] of nameTree(L, ctx, ids))
			if (!(tag instanceof L.PDFRef) || !gone.has(tag)) left.push(name, tag);
		root.set(key("IDTree"), ctx.obj({ Names: left }));
	}
	// The list from pages back to tags still names the ones taken out: a
	// name for nothing, which a reader skips.
	for (const ref of gone) ctx.delete(ref);
	return true;
}
