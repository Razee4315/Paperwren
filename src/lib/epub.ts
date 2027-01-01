/**
 * EPUB books: a zip of XHTML chapters, a package file (OPF) that lists
 * and orders them, and a table of contents (EPUB 3's nav document, or
 * EPUB 2's NCX). The chapters are read in their spine order into one
 * flowing document, sanitised, with their links and ids rewritten so a
 * link from one chapter to another lands in the same page.
 *
 * The book's own style sheets are left out: they can reach the network
 * (url()) and are written for a page, not a phone. The text keeps its
 * structure: headings, emphasis, lists, tables, quotes, pictures.
 */

import DOMPurify from "dompurify";
import { ZipTooLarge, guardedUnzip } from "./safeZip";

export interface TocEntry {
	label: string;
	/** The element id it leads to, in the joined document. */
	target: string;
	items: TocEntry[];
}

export interface EpubBook {
	title?: string;
	author?: string;
	language?: string;
	publisher?: string;
	date?: string;
	/** Each chapter's sanitised HTML; its pictures are named by
	 * data-pw-src (a key of `images`). */
	chapters: Array<{ id: string; html: string; dir?: "rtl" | "ltr" }>;
	toc: TocEntry[];
	images: Map<string, { bytes: Uint8Array; type: string }>;
}

export class EpubError extends Error {
	constructor(readonly reason: "drm" | "corrupt") {
		super(reason);
	}
}

const utf8 = new TextDecoder("utf-8");
const XHTML = "application/xhtml+xml";
const MAX_EPUB_BYTES = 128 * 1024 * 1024;
const MAX_TOC_DEPTH = 32;
/** Font obfuscation (IDPF, Adobe): it hides fonts, which are not used
 * here, and is not a lock on the text. */
const FONT_MANGLING = [
	"http://www.idpf.org/2008/embedding",
	"http://ns.adobe.com/pdf/enc#RC",
];

/** The id a chapter's start has in the joined document. */
export const chapterId = (n: number) => `pw-c${n}`;
const anchorId = (n: number, id: string) => `pw-c${n}-${id}`;

/** "OEBPS/text/../images/a.jpg" → "OEBPS/images/a.jpg". */
export function resolvePath(base: string, href: string): string {
	let path = href;
	try {
		path = decodeURIComponent(href);
	} catch {
		// Keep it as written.
	}
	const parts = (
		path.startsWith("/") ? [] : base.split("/").slice(0, -1)
	) as string[];
	for (const part of path.split("/")) {
		if (part === "..") parts.pop();
		else if (part && part !== ".") parts.push(part);
	}
	return parts.join("/");
}

const parseXml = (
	text: string,
	type: DOMParserSupportedType = "application/xml",
) => new DOMParser().parseFromString(text, type);

const failed = (doc: Document) =>
	doc.getElementsByTagName("parsererror").length > 0;

/** Elements by local name, whatever their namespace prefix. */
const byName = (root: Document | Element, name: string): Element[] => [
	...root.getElementsByTagNameNS("*", name),
];

function text(entries: Record<string, Uint8Array>, path: string): string {
	const bytes = entries[path];
	if (!bytes) throw new EpubError("corrupt");
	return utf8.decode(bytes);
}

/** A book that is locked to a store's reader cannot be read. */
function isLocked(entries: Record<string, Uint8Array>): boolean {
	if (entries["META-INF/rights.xml"]) return true;
	const encryption = entries["META-INF/encryption.xml"];
	if (!encryption) return false;
	const doc = parseXml(utf8.decode(encryption));
	return byName(doc, "EncryptedData").some((data) => {
		const method =
			byName(data, "EncryptionMethod")[0]?.getAttribute("Algorithm") ?? "";
		const target =
			byName(data, "CipherReference")[0]?.getAttribute("URI") ?? "";
		const font = /\.(otf|ttf|woff2?)$/i.test(target);
		return !(font && FONT_MANGLING.includes(method));
	});
}

interface Item {
	id: string;
	path: string;
	type: string;
	properties: string;
}

function chapterDocument(source: string): Document {
	const strict = parseXml(source, XHTML);
	return failed(strict) ? parseXml(source, "text/html") : strict;
}

/** The words a book gives for a picture drawn as SVG: its label, or the
 * title or description inside it. */
function svgWords(svg: Element): string {
	const inside = (name: string) => byName(svg, name)[0]?.textContent;
	return (
		svg.getAttribute("aria-label") ||
		inside("title") ||
		inside("desc") ||
		""
	).trim();
}

/** Links as short as a footnote's mark ("1", "[12]", "*"), told to the
 * style sheet so a finger can hit them. Two with next to nothing between
 * them ("1, 2") are "close": each keeps to its own width. */
function markNotes(doc: Document, body: Element) {
	let last: Element | null = null;
	for (const a of body.querySelectorAll("a[href]")) {
		const label = (a.textContent ?? "").trim();
		if (!label || label.length > 4 || a.querySelector("img")) continue;
		a.setAttribute("data-pw-note", "");
		if (last) {
			const between = doc.createRange();
			between.setStartAfter(last);
			between.setEndBefore(a);
			if (between.toString().trim().length < 3) {
				last.setAttribute("data-pw-note", "close");
				a.setAttribute("data-pw-note", "close");
			}
		}
		last = a;
	}
}

/** What a formula may be made of. */
const MATH_PARTS = new Set(
	"mrow mi mn mo ms mtext mspace mfrac msqrt mroot msup msub msubsup munder mover munderover mmultiscripts mprescripts none mtable mtr mtd mpadded mphantom menclose mstyle merror".split(
		" ",
	),
);
const escaped = (text: string) =>
	text.replace(
		/[&<>"]/g,
		(c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" })[c] ?? c,
	);

/** A formula's markup, made anew: its known parts and their text, and no
 * attributes. "" when there is nothing in it to show. */
function mathMarkup(math: Element): string {
	const write = (el: Element, depth: number): string => {
		if (depth > 64) return "";
		let inside = "";
		for (const child of Array.from(el.childNodes)) {
			if (child.nodeType === Node.TEXT_NODE)
				inside += escaped(child.nodeValue ?? "");
			else if (child instanceof Element) inside += write(child, depth + 1);
		}
		const name = el.localName;
		// The same formula again in another language, for other programs.
		if (/^annotation/.test(name)) return "";
		return MATH_PARTS.has(name) ? `<${name}>${inside}</${name}>` : inside;
	};
	const inside = write(math, 0);
	if (!math.textContent?.trim() || !inside.trim()) return "";
	const block = math.getAttribute("display") === "block";
	return `<math${block ? ' display="block"' : ""}>${inside}</math>`;
}

const PICTURE = /\.(jpe?g|png|gif|webp|svg|avif|bmp)$/i;
/** Never shown here: a book's fonts, recordings and films. */
const UNUSED = /\.(otf|ttf|ttc|woff2?|mp3|m4a|aac|ogg|opus|mp4|m4v|webm)$/i;

/** A book's files: its words first, so no chapter is left out to make
 * room for pictures, and then the pictures there is room for. */
function unpack(bytes: Uint8Array): Record<string, Uint8Array> {
	let words = 0;
	const read = guardedUnzip(bytes, {
		filter: (file) => {
			if (PICTURE.test(file.name) || UNUSED.test(file.name)) return false;
			words += file.originalSize;
			if (words > MAX_EPUB_BYTES)
				throw new ZipTooLarge("a book's words are too much to hold");
			return true;
		},
		limits: { maxBytes: MAX_EPUB_BYTES, maxEntryBytes: MAX_EPUB_BYTES },
	});
	const room = MAX_EPUB_BYTES - words;
	return {
		...read,
		...guardedUnzip(bytes, {
			filter: (file) => PICTURE.test(file.name),
			limits: { maxBytes: room, maxEntryBytes: room },
		}),
	};
}

/** Read an EPUB. Throws EpubError: "drm" for a locked book, "corrupt"
 * for one that is not a readable EPUB. */
export function parseEpub(bytes: Uint8Array, prefix = ""): EpubBook {
	let entries: Record<string, Uint8Array>;
	try {
		entries = unpack(bytes);
	} catch (err) {
		// (One that is only too large is not damaged: it keeps its name.)
		if (err instanceof ZipTooLarge) throw err;
		throw new EpubError("corrupt");
	}
	if (isLocked(entries)) throw new EpubError("drm");

	const container = parseXml(text(entries, "META-INF/container.xml"));
	const opfPath = byName(container, "rootfile")[0]?.getAttribute("full-path");
	if (!opfPath) throw new EpubError("corrupt");
	const opf = parseXml(text(entries, opfPath));
	if (failed(opf)) throw new EpubError("corrupt");

	// --- what the book says about itself ---
	const meta = (name: string) =>
		byName(opf, name)[0]?.textContent?.replace(/\s+/g, " ").trim() || undefined;
	const book: EpubBook = {
		title: meta("title"),
		author: byName(opf, "creator")
			.map((c) => c.textContent?.trim())
			.filter(Boolean)
			.join(", "),
		language: meta("language"),
		publisher: meta("publisher"),
		date: meta("date"),
		chapters: [],
		toc: [],
		images: new Map(),
	};
	if (!book.author) book.author = undefined;

	// --- the files, and the order they are read in ---
	const items = new Map<string, Item>();
	for (const el of byName(opf, "item")) {
		const id = el.getAttribute("id");
		const href = el.getAttribute("href");
		if (!id || !href) continue;
		items.set(id, {
			id,
			path: resolvePath(opfPath, href),
			type: el.getAttribute("media-type") ?? "",
			properties: el.getAttribute("properties") ?? "",
		});
	}
	const spine = byName(opf, "itemref")
		.map((ref) => items.get(ref.getAttribute("idref") ?? ""))
		.filter(
			(item): item is Item =>
				!!item &&
				(item.type === XHTML || item.type === "text/html") &&
				!!entries[item.path],
		);
	if (!spine.length) throw new EpubError("corrupt");
	const pageDir = byName(opf, "spine")[0]?.getAttribute(
		"page-progression-direction",
	);
	const chapterOf = new Map(spine.map((item, n) => [item.path, n]));
	const types = new Map(
		[...items.values()].map((item) => [item.path, item.type]),
	);

	/** Where a link in `from` leads, as an anchor of the joined document. */
	const target = (from: string, href: string): string | null => {
		const hash = href.indexOf("#");
		const file = hash === -1 ? href : href.slice(0, hash);
		const fragment = hash === -1 ? "" : href.slice(hash + 1);
		const n = file
			? chapterOf.get(resolvePath(from, file))
			: chapterOf.get(from);
		if (n === undefined) return null;
		try {
			const id = decodeURIComponent(fragment);
			return prefix + (id ? anchorId(n, id) : chapterId(n));
		} catch {
			return null;
		}
	};

	// --- the chapters ---
	const formulas: string[] = [];
	spine.forEach((item, n) => {
		const doc = chapterDocument(text(entries, item.path));
		const body = doc.body ?? byName(doc, "body")[0];
		if (!body) return;
		// A picture on a page of its own is often an SVG around an image.
		for (const svgImage of byName(body, "image")) {
			const href =
				svgImage.getAttribute("href") ??
				svgImage.getAttributeNS("http://www.w3.org/1999/xlink", "href");
			const svg = svgImage.closest("svg");
			if (!href || !svg) continue;
			const img = doc.createElementNS("http://www.w3.org/1999/xhtml", "img");
			img.setAttribute("src", href);
			img.setAttribute("alt", svgWords(svg));
			svg.replaceWith(img);
		}
		// A formula is written out again from what is known of it, and kept
		// out of the way of the cleaning, which has no safe half measure.
		for (const math of byName(body, "math")) {
			const place = doc.createElementNS("http://www.w3.org/1999/xhtml", "span");
			const drawn = mathMarkup(math);
			// (Never empty: a chapter is XML, which writes an empty one as
			// "<span/>", and read as HTML that one is never closed.)
			place.textContent = drawn ? "=" : math.getAttribute("alttext") || " ";
			if (drawn)
				place.setAttribute("data-pw-math", String(formulas.push(drawn) - 1));
			math.replaceWith(place);
		}
		for (const el of body.querySelectorAll("[id]"))
			el.setAttribute("id", prefix + anchorId(n, el.getAttribute("id") ?? ""));
		for (const a of body.querySelectorAll("a[href]")) {
			const href = a.getAttribute("href") ?? "";
			if (/^[a-z][a-z0-9+.-]*:/i.test(href)) continue;
			const to = target(item.path, href);
			if (to) a.setAttribute("href", `#${to}`);
			else a.removeAttribute("href");
		}
		markNotes(doc, body);
		for (const img of body.querySelectorAll("img[src]")) {
			const path = resolvePath(item.path, img.getAttribute("src") ?? "");
			img.removeAttribute("src");
			const bytes = entries[path];
			if (!bytes) continue;
			img.setAttribute("data-pw-src", path);
			img.setAttribute("loading", "lazy");
			if (!book.images.has(path))
				book.images.set(path, {
					bytes,
					type: types.get(path) || "image/*",
				});
		}
		const html = DOMPurify.sanitize(body.innerHTML, {
			FORBID_TAGS: [
				"style",
				"script",
				"iframe",
				"form",
				"input",
				"button",
				"object",
				"embed",
				"link",
				"meta",
				"base",
				"audio",
				"video",
				"source",
				"canvas",
				// What is left of SVG and MathML after the cover pictures
				// above: neither is drawn, and each can carry links and
				// script-like attributes DOMPurify must otherwise follow.
				"svg",
				"math",
				// Image maps and the rest of a form's controls: nothing in
				// a book should take input or lead somewhere unseen.
				"map",
				"area",
				"select",
				"textarea",
			],
			FORBID_ATTR: ["style", "class"],
		}).replace(
			/<span\b[^>]*\bdata-pw-math="(\d+)"[^>]*>=<\/span>/g,
			(_, i: string) => formulas[Number(i)] ?? "",
		);
		const dir =
			body.getAttribute("dir") ?? doc.documentElement.getAttribute("dir");
		book.chapters.push({
			id: prefix + chapterId(n),
			html,
			dir:
				dir === "rtl" || dir === "ltr"
					? dir
					: pageDir === "rtl"
						? "rtl"
						: undefined,
		});
	});

	// --- the contents ---
	const nav = [...items.values()].find((item) =>
		item.properties.split(/\s+/).includes("nav"),
	);
	if (nav && entries[nav.path]) {
		const doc = chapterDocument(text(entries, nav.path));
		const navs = byName(doc, "nav");
		const toc =
			navs.find((el) =>
				/\btoc\b/.test(
					el.getAttribute("epub:type") ??
						el.getAttributeNS("http://www.idpf.org/2007/ops", "type") ??
						"",
				),
			) ?? navs[0];
		const list = toc ? byName(toc, "ol")[0] : undefined;
		if (list) book.toc = readNavList(list, nav.path, target);
	}
	if (!book.toc.length) {
		const ncxId = byName(opf, "spine")[0]?.getAttribute("toc");
		const ncx =
			(ncxId && items.get(ncxId)) ||
			[...items.values()].find((i) => i.type === "application/x-dtbncx+xml");
		if (ncx && entries[ncx.path]) {
			const doc = parseXml(text(entries, ncx.path));
			const map = byName(doc, "navMap")[0];
			if (map) book.toc = readNavPoints(map, ncx.path, target);
		}
	}
	return book;
}

type Target = (from: string, href: string) => string | null;

function readNavList(
	list: Element,
	from: string,
	target: Target,
	depth = 0,
): TocEntry[] {
	if (depth >= MAX_TOC_DEPTH) return [];
	const out: TocEntry[] = [];
	for (const li of list.children) {
		if (li.localName !== "li") continue;
		const link = [...li.children].find(
			(c) => c.localName === "a" || c.localName === "span",
		);
		const label = link?.textContent?.replace(/\s+/g, " ").trim() ?? "";
		const href = link?.getAttribute("href");
		const nested = [...li.children].find((c) => c.localName === "ol");
		const items = nested ? readNavList(nested, from, target, depth + 1) : [];
		const to = href ? target(from, href) : (items[0]?.target ?? null);
		if (label && to) out.push({ label, target: to, items });
	}
	return out;
}

function readNavPoints(
	parent: Element,
	from: string,
	target: Target,
	depth = 0,
): TocEntry[] {
	if (depth >= MAX_TOC_DEPTH) return [];
	const out: TocEntry[] = [];
	for (const point of parent.children) {
		if (point.localName !== "navPoint") continue;
		const label =
			byName(point, "text")[0]?.textContent?.replace(/\s+/g, " ").trim() ?? "";
		const src = [...point.children]
			.find((c) => c.localName === "content")
			?.getAttribute("src");
		const to = src ? target(from, src) : null;
		const items = readNavPoints(point, from, target, depth + 1);
		if (label && to) out.push({ label, target: to, items });
	}
	return out;
}
