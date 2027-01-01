/**
 * Blacking out, for good. A page with a black box on it becomes a
 * picture with the box drawn in, and the rest of what the file knew of
 * that page goes: its text, its fields and their answers, its comments,
 * its tags, what was attached, the file's own details, and every object
 * only it used. The other pages keep their text.
 *
 * What could still hold the hidden words is taken out rather than looked
 * through: this copy is made to be given away, and a part left out is
 * better than a word left in.
 *
 * pdf-lib is passed in, as in pdfKeep.
 */

import type {
	PDFArray,
	PDFDict,
	PDFDocument,
	PDFObject,
	PDFRef,
} from "@cantoo/pdf-lib";
import {
	arrayOf,
	deref,
	destNames,
	destOf,
	dictOf,
	dropUnreachable,
	embeddedFiles,
	explicitDest,
	nameTree,
	textOf,
	widgetsOn,
} from "./pdfKeep";
import { dropTags } from "./pdfTags";

type Lib = typeof import("@cantoo/pdf-lib");

/** A page as it is in the copy: a picture of it, the boxes drawn in. */
export interface PageCover {
	/** Upright, as the page is shown. */
	jpeg: Uint8Array;
	width: number;
	height: number;
	/** The part of the page it shows: left, bottom, right, top. */
	view: [number, number, number, number];
	/** The words still to be read on it. */
	words: string;
}

/** The parts of the file's catalog that a copy keeps. Anything else
 * (attachments, records about the file, scripts, private data of the
 * app that made it) can hold the words of a page. */
const KEEP = [
	"Type",
	"Version",
	"Extensions",
	"Pages",
	"PageLabels",
	"PageLayout",
	"PageMode",
	"ViewerPreferences",
	"Names",
	"Dests",
	"Outlines",
	"OpenAction",
	"AcroForm",
	"OCProperties",
	"OutputIntents",
	"StructTreeRoot",
	"MarkInfo",
	"Lang",
	"URI",
];

/** Lists of a page's resources whose entries can show words. */
const LISTS = ["XObject", "Pattern", "Properties", "Font", "ExtGState"];

/** Letters and digits only, to compare a title with the words on a page. */
export const squeeze = (text: string) =>
	text
		.normalize("NFKC")
		.toLowerCase()
		.replace(/[^\p{L}\p{N}]+/gu, "");

const table = (chars: string) => {
	const out = new Uint8Array(256);
	for (const char of chars) out[char.charCodeAt(0)] = 1;
	return out;
};
const SPACES = table(" \n\r\t\f\0");
const MARKS = table("()<>[]{}/%");
const isSpace = (c: number) => SPACES[c] === 1;
const isMark = (c: number) => MARKS[c] === 1;

/** The names a page's instructions use ("Im1" in "/Im1 Do"), leaving out
 * what is inside its strings and its inline pictures. */
export function namesIn(bytes: Uint8Array): Set<string> {
	const names = new Set<string>();
	const end = bytes.length;
	const word = (from: number) => {
		let to = from;
		while (to < end && !isSpace(bytes[to]) && !isMark(bytes[to])) to++;
		return to;
	};
	const text = (from: number, to: number) =>
		String.fromCharCode(...bytes.subarray(from, Math.min(to, from + 512)));
	let i = 0;
	while (i < end) {
		const c = bytes[i];
		if (c === 0x25) {
			while (i < end && bytes[i] !== 10 && bytes[i] !== 13) i++;
		} else if (c === 0x28) {
			let depth = 1;
			for (i++; i < end && depth; i++) {
				if (bytes[i] === 0x5c) i++;
				else if (bytes[i] === 0x28) depth++;
				else if (bytes[i] === 0x29) depth--;
			}
		} else if (c === 0x3c && bytes[i + 1] !== 0x3c) {
			while (i < end && bytes[i] !== 0x3e) i++;
		} else if (c === 0x2f) {
			const to = word(i + 1);
			names.add(
				text(i + 1, to).replace(/#([0-9a-f]{2})/gi, (_, hex) =>
					String.fromCharCode(Number.parseInt(hex, 16)),
				),
			);
			i = to;
		} else if (isSpace(c) || isMark(c)) i++;
		else {
			const to = word(i);
			if (to - i === 2 && c === 0x49 && bytes[i + 1] === 0x44) {
				// An inline picture: on to the EI that stands alone.
				i = to + 1;
				while (
					i < end &&
					!(
						bytes[i] === 0x45 &&
						bytes[i + 1] === 0x49 &&
						isSpace(bytes[i - 1]) &&
						(i + 2 >= end || isSpace(bytes[i + 2]) || isMark(bytes[i + 2]))
					)
				)
					i++;
				i += 2;
			} else i = Math.max(to, i + 1);
		}
	}
	return names;
}

/**
 * Turn `covers`' pages into their pictures and take out the rest of what
 * they said. Returns the last step, to run once everything else is
 * written: it drops what nothing reaches any more, and stops when
 * something still leads to a hidden page's content.
 */
export function blackOut(
	L: Lib,
	doc: PDFDocument,
	covers: Map<number, PageCover>,
	/** What a bookmark is called once its title can't be. */
	pageName: (page: number) => string,
): () => void {
	const ctx = doc.context;
	const key = L.PDFName.of;
	const pages = doc.getPages();
	const hidden = new Map<PDFRef, [number, PageCover]>();
	for (const [n, cover] of covers) hidden.set(pages[n].ref, [n, cover]);
	const isHidden = (ref: PDFObject | undefined) =>
		ref instanceof L.PDFRef && hidden.has(ref);
	const live = pages.filter((page) => !isHidden(page.ref));

	embeddedFiles(L, doc, true);

	// What pages inherit is written on each of them, so that no list of
	// resources above them names what only a hidden page showed.
	const Resources = key("Resources");
	for (const { node } of pages) {
		const own = node.getInheritableAttribute(Resources);
		if (own) node.set(Resources, own);
	}
	for (const { node } of pages)
		node.ascend((above) => {
			if (above.get(key("Type")) !== key("Page")) above.delete(Resources);
		});

	// Everything a hidden page draws: its instructions, and what they name.
	const told = new Set<PDFObject>();
	const lists: PDFObject[] = [];
	for (const ref of hidden.keys()) {
		const page = ctx.lookup(ref, L.PDFDict);
		const own = page.get(Resources);
		if (own) lists.push(own);
		for (const part of partsOf(L, ctx, page)) {
			const stream = deref(L, ctx, part);
			if (stream) told.add(stream);
		}
	}
	for (const item of reached(L, ctx, lists))
		if (showsWords(L, ctx, item)) told.add(item);
	dropShared(L, doc, live, told);

	// --- bookmarks and named places ---
	const names = destNames(L, doc);
	const target = (dest: PDFObject | undefined) => {
		const place = explicitDest(L, ctx, names, dest);
		const page = place?.get(0);
		const ref =
			page instanceof L.PDFNumber ? pages[page.asNumber()]?.ref : page;
		return ref instanceof L.PDFRef ? { place: place as PDFArray, ref } : null;
	};
	// A title that is still to be read on its page says nothing new.
	const title = (item: PDFDict) => {
		const { dest } = destOf(L, ctx, item);
		const on = dest && hidden.get(target(dest)?.ref as PDFRef);
		if (!on) return;
		const words = squeeze(
			textOf(L, deref(L, ctx, item.get(key("Title")))) ?? "",
		);
		if (!words || !on[1].words.includes(words))
			item.set(key("Title"), L.PDFHexString.fromText(pageName(on[0])));
	};
	const marks = new Set<PDFDict>();
	const waiting = [
		dictOf(L, ctx, doc.catalog.get(key("Outlines")))?.get(key("First")),
	];
	while (waiting.length) {
		const item = dictOf(L, ctx, waiting.pop());
		if (!item || marks.has(item)) continue;
		marks.add(item);
		title(item);
		waiting.push(item.get(key("Next")), item.get(key("First")));
	}
	// A place is often named after the heading there: what leads to one on
	// a hidden page goes by its page instead, and the name goes.
	const plainly = (dict: PDFDict, name: string) => {
		const dest = dict.get(key(name));
		if (!dest || textOf(L, deref(L, ctx, dest)) === undefined) return;
		const to = target(dest);
		if (to && hidden.has(to.ref)) dict.set(key(name), to.place);
	};
	const seen = new Set<PDFObject>();
	const tidy = (value: PDFObject | undefined) => {
		const dict = value instanceof L.PDFStream ? value.dict : value;
		if (dict instanceof L.PDFArray) {
			if (seen.has(dict)) return;
			seen.add(dict);
			for (const inner of dict.asArray()) tidy(inner);
		}
		if (!(dict instanceof L.PDFDict) || seen.has(dict)) return;
		seen.add(dict);
		for (const name of ["PieceInfo", "Metadata"]) dict.delete(key(name));
		// Where a story runs on, from page to page.
		if (dict.get(key("Type")) === key("Page")) dict.delete(key("B"));
		plainly(dict, "Dest");
		if (dict.get(key("S")) === key("GoTo")) plainly(dict, "D");
		for (const [, inner] of dict.entries()) tidy(inner);
	};
	for (const [, value] of ctx.enumerateIndirectObjects()) tidy(value);
	const { catalog } = doc;
	const opening = catalog.get(key("OpenAction"));
	if (opening) {
		const action = dictOf(L, ctx, opening);
		const to = target(action ? action.get(key("D")) : opening);
		if (to) catalog.set(key("OpenAction"), to.place);
		else catalog.delete(key("OpenAction"));
	}
	const places = dictOf(L, ctx, catalog.get(key("Names")))?.get(key("Dests"));
	const kept: PDFObject[] = [];
	for (const [, place, name] of nameTree(L, ctx, places))
		if (!isHidden(target(place)?.ref)) kept.push(name, place);
	if (kept.length)
		catalog.set(key("Names"), ctx.obj({ Dests: { Names: kept } }));
	else catalog.delete(key("Names"));
	const old = dictOf(L, ctx, catalog.get(key("Dests")));
	if (old)
		for (const [name, place] of old.entries())
			if (isHidden(target(place)?.ref)) old.delete(name);

	// --- tags, fields, and the file's own details ---
	dropTags(L, doc, new Set(hidden.keys()));
	dropFields(L, doc, live);
	for (const [name] of catalog.entries())
		if (!KEEP.includes(name.decodeText())) catalog.delete(name);
	if (catalog.get(key("PageMode")) === key("UseAttachments"))
		catalog.delete(key("PageMode"));
	ctx.trailerInfo.Info = undefined;
	ctx.trailerInfo.ID = undefined;

	// --- the pages themselves ---
	const onLive = new Set<PDFObject>();
	for (const { node } of live)
		for (const ref of arrayOf(L, ctx, node.get(key("Annots")))?.asArray() ?? [])
			onLive.add(ref);
	for (const [n, cover] of hidden.values()) {
		const { node } = pages[n];
		const notes = arrayOf(L, ctx, node.get(key("Annots")))?.asArray() ?? [];
		// Taken out by name: a reply or a window of one on another page
		// would lead back to it.
		for (const note of notes) {
			if (!(note instanceof L.PDFRef) || onLive.has(note)) continue;
			const popup = dictOf(L, ctx, note)?.get(key("Popup"));
			if (popup instanceof L.PDFRef) ctx.delete(popup);
			ctx.delete(note);
		}
		const turn = node.Rotate()?.asNumber() ?? 0;
		const unit = node.get(key("UserUnit"));
		const parent = node.get(key("Parent"));
		for (const [name] of node.entries()) node.delete(name);
		node.set(key("Type"), key("Page"));
		if (parent) node.set(key("Parent"), parent);
		if (unit) node.set(key("UserUnit"), unit);
		// The same space as before, so a link to a place on it still fits.
		const box = ctx.obj([...cover.view]);
		node.set(key("MediaBox"), box);
		node.set(key("CropBox"), box);
		node.set(key("Rotate"), L.PDFNumber.of(turn));
		const picture = ctx.register(
			ctx.stream(cover.jpeg, {
				Type: "XObject",
				Subtype: "Image",
				Width: cover.width,
				Height: cover.height,
				ColorSpace: "DeviceRGB",
				BitsPerComponent: 8,
				Filter: "DCTDecode",
			}),
		);
		node.set(Resources, ctx.obj({ XObject: { Im: picture } }));
		const [x0, y0, x1, y1] = cover.view;
		const [w, h] = [x1 - x0, y1 - y0];
		// The picture's unit square, upright on the page as it is shown.
		const place = {
			0: [w, 0, 0, h, x0, y0],
			90: [0, h, -w, 0, x1, y0],
			180: [-w, 0, 0, -h, x1, y1],
			270: [0, -h, w, 0, x0, y1],
		}[((turn % 360) + 360) % 360] ?? [w, 0, 0, h, x0, y0];
		node.set(
			key("Contents"),
			ctx.register(ctx.stream(`q\n${place.join(" ")} cm\n/Im Do\nQ\n`)),
		);
	}

	return () => {
		dropUnreachable(L, doc);
		// What another page shows too is that page's own.
		const shown = reached(L, ctx, [
			...live.map((page) => page.node),
			...(catalog.has(key("AcroForm"))
				? [catalog.get(key("AcroForm")) as PDFObject]
				: []),
		]);
		for (const [, item] of ctx.enumerateIndirectObjects())
			if (told.has(item) && !shown.has(item))
				throw new Error("Hidden content still referenced");
	};
}

type Context = PDFDocument["context"];
type Pages = ReturnType<PDFDocument["getPages"]>;

/** A page's instructions: one stream, or several read as one. */
function partsOf(L: Lib, ctx: Context, page: PDFDict): PDFObject[] {
	const raw = page.get(L.PDFName.of("Contents"));
	return arrayOf(L, ctx, raw)?.asArray() ?? (raw ? [raw] : []);
}

/** Everything `from` leads to, without going over to another page. */
function reached(L: Lib, ctx: Context, from: PDFObject[]): Set<PDFObject> {
	const seen = new Set<PDFObject>();
	const waiting = [...from];
	while (waiting.length) {
		const item = deref(L, ctx, waiting.pop());
		if (!item || seen.has(item)) continue;
		seen.add(item);
		if (item instanceof L.PDFArray)
			for (const inner of item.asArray()) waiting.push(inner);
		const dict = item instanceof L.PDFStream ? item.dict : item;
		if (!(dict instanceof L.PDFDict)) continue;
		for (const [name, value] of dict.entries())
			if (!["Parent", "P", "Dest"].includes(name.decodeText()))
				waiting.push(value);
	}
	return seen;
}

/** Whether something a page draws with can show words: a drawing of its
 * own, a picture, or words written beside the page's own. A font or a
 * colour can't, and a layer is only a name. */
function showsWords(L: Lib, ctx: Context, item: PDFObject): boolean {
	const key = L.PDFName.of;
	if (item instanceof L.PDFStream) {
		const kind = item.dict.get(key("Subtype"));
		return (
			kind === key("Form") ||
			kind === key("Image") ||
			item.dict.has(key("PatternType"))
		);
	}
	if (!(item instanceof L.PDFDict)) return false;
	return (
		item.has(key("ActualText")) ||
		item.has(key("Alt")) ||
		item.has(key("E")) ||
		item.get(key("Subtype")) === key("Type3") ||
		!!dictOf(L, ctx, item.get(key("SMask")))?.has(key("G"))
	);
}

/**
 * Pages often share one list of everything the file draws, and each uses
 * a part of it: a scan's second page then still names the picture of the
 * first. Take out of the lists the other pages read from whatever a
 * hidden page drew (`told`) and they don't.
 */
function dropShared(
	L: Lib,
	doc: PDFDocument,
	live: Pages,
	told: Set<PDFObject>,
) {
	const ctx = doc.context;
	const key = L.PDFName.of;
	const risky = (value: PDFObject | undefined) => {
		const item = deref(L, ctx, value);
		return !!item && told.has(item);
	};
	// Every such list the other pages, their fields and their comments lead
	// to, whether or not it is read from, and the names read from it.
	const lists = new Map<PDFDict, Set<string>>();
	const form = doc.catalog.get(key("AcroForm"));
	const starts: PDFObject[] = live.map((page) => page.node);
	if (form) starts.push(form);
	for (const item of reached(L, ctx, starts)) {
		const dict = item instanceof L.PDFStream ? item.dict : item;
		if (!(dict instanceof L.PDFDict)) continue;
		for (const from of ["Resources", "DR"]) {
			const resources = dictOf(L, ctx, dict.get(key(from)));
			for (const name of resources ? LISTS : []) {
				const list = dictOf(L, ctx, resources?.get(key(name)));
				if (list) lists.set(list, new Set());
			}
		}
	}
	const shared = [...lists.keys()].some((list) =>
		list.entries().some(([, value]) => risky(value)),
	);
	if (!shared) return;

	const bytesOf = (value: PDFObject | undefined): Uint8Array => {
		const stream = deref(L, ctx, value);
		if (stream instanceof L.PDFRawStream)
			return L.decodePDFRawStream(stream).decode();
		if (stream instanceof L.PDFFlateStream)
			return stream.getUnencodedContents();
		return new Uint8Array();
	};
	const done = new Map<PDFObject, Set<PDFDict | undefined>>();
	const read = (bytes: Uint8Array, resources: PDFDict | undefined) => {
		if (!resources) return;
		const names = namesIn(bytes);
		for (const kind of LISTS) {
			const list = dictOf(L, ctx, resources.get(key(kind)));
			if (!list) continue;
			for (const name of names) {
				const value = list.get(key(name));
				if (!value) continue;
				lists.get(list)?.add(name);
				draw(value, resources);
			}
		}
	};
	const draw = (
		value: PDFObject | undefined,
		resources: PDFDict | undefined,
	) => {
		const item = deref(L, ctx, value);
		if (!item) return;
		const known = done.get(item) ?? new Set();
		if (known.has(resources)) return;
		done.set(item, known.add(resources));
		const dict = item instanceof L.PDFStream ? item.dict : item;
		if (!(dict instanceof L.PDFDict)) return;
		const own = dictOf(L, ctx, dict.get(key("Resources"))) ?? resources;
		if (item instanceof L.PDFStream) {
			if (dict.get(key("Subtype")) !== key("Image")) read(bytesOf(item), own);
			return;
		}
		// See-through by another drawing, and a font whose letters are ones.
		draw(dictOf(L, ctx, dict.get(key("SMask")))?.get(key("G")), resources);
		const letters = dictOf(L, ctx, dict.get(key("CharProcs")));
		for (const [, letter] of letters?.entries() ?? []) draw(letter, own);
	};
	/** How a comment or a field looks: a drawing, or one for each state. */
	const look = (value: PDFObject | undefined, depth = 0) => {
		const item = deref(L, ctx, value);
		if (item instanceof L.PDFStream) draw(item, undefined);
		else if (item instanceof L.PDFDict && depth < 3)
			for (const [, state] of item.entries()) look(state, depth + 1);
	};
	for (const { node } of live) {
		const pieces = partsOf(L, ctx, node).map(bytesOf);
		const all = new Uint8Array(
			pieces.reduce((sum, piece) => sum + piece.length + 1, 0),
		).fill(10);
		let at = 0;
		for (const piece of pieces) {
			all.set(piece, at);
			at += piece.length + 1;
		}
		read(all, dictOf(L, ctx, node.get(key("Resources"))));
		for (const raw of arrayOf(L, ctx, node.get(key("Annots")))?.asArray() ??
			[]) {
			const note = dictOf(L, ctx, raw);
			look(note?.get(key("AP")));
			// The pictures on a button.
			const face = dictOf(L, ctx, note?.get(key("MK")));
			for (const icon of ["I", "RI", "IX"]) look(face?.get(key(icon)));
		}
	}
	for (const [list, taken] of lists)
		for (const [name, value] of list.entries())
			if (!taken.has(name.decodeText()) && risky(value)) list.delete(name);
}

/** Keep only the fields with a box on one of `live`. A field of a hidden
 * page holds its answer apart from the page, and one with no box at all
 * can hold the same words. */
function dropFields(L: Lib, doc: PDFDocument, live: Pages) {
	const ctx = doc.context;
	const key = L.PDFName.of;
	const form = dictOf(L, ctx, doc.catalog.get(key("AcroForm")));
	if (!form) return;
	const boxes = new Set<PDFObject>();
	for (const { node } of live)
		for (const ref of widgetsOn(L, ctx, node)) boxes.add(ref);
	const alive = new Set<PDFObject>();
	const trim = (raw: PDFObject, depth = 0): boolean => {
		const field = dictOf(L, ctx, raw);
		if (!field || depth > 32) return false;
		const kids = arrayOf(L, ctx, field.get(key("Kids")))?.asArray();
		if (kids?.length) {
			const left = kids.filter((kid) => trim(kid, depth + 1));
			if (!left.length) return false;
			if (left.length < kids.length) field.set(key("Kids"), ctx.obj(left));
		} else if (!boxes.has(raw)) return false;
		alive.add(raw);
		return true;
	};
	const fields = arrayOf(L, ctx, form.get(key("Fields")))?.asArray() ?? [];
	const left = fields.filter((field) => trim(field));
	if (!left.length) {
		doc.catalog.delete(key("AcroForm"));
		return;
	}
	form.set(key("Fields"), ctx.obj(left));
	const order = arrayOf(L, ctx, form.get(key("CO")));
	if (order)
		form.set(
			key("CO"),
			ctx.obj(order.asArray().filter((field) => alive.has(field))),
		);
	// The whole form again, every answer in it, as a file of its own.
	form.delete(key("XFA"));
}
