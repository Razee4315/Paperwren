/**
 * docx-preview, with what it gets wrong put right between its reading
 * of the file and its drawing of it.
 *
 * - What its reader drops (captions' numbers, controls in tables, moved
 *   text) is rewritten in the file's XML first (lib/office/docxRepair.ts).
 * - Text boxes, shapes, charts and diagrams, which it does not draw, are
 *   boxes of their own (lib/office/docxShapes.ts).
 * - A header or footer showed the page number the file was saved with on
 *   every page; footnotes counted from 1 again on each.
 * - A table's indent (w:tblInd) is looked for under names Word never
 *   writes ("left", "start"; Word writes "w"), so it is lost. Forms
 *   often pull a wide table into the left margin; without the indent it
 *   starts at the margin and runs off the page's right edge.
 * - A picture kept as EMF shows as a broken image. Most are a wrapper
 *   around one bitmap, which is shown instead (lib/office/emf.ts).
 * - The words a file gives for a picture (its alternative text) are
 *   dropped, so a screen reader says nothing there. They are put back.
 * - A file with no page settings (some scripts and web exports write
 *   none) shows as a small box around its text. Word gives it its
 *   default page, and so does this.
 * - Tabs, sections, headers and what floats land in the wrong place
 *   (docxLayout.ts, docxTabs.ts).
 * - Tracked changes are left out without a word. The caller is told the
 *   file has some, and can ask for them to be drawn (`renderChanges`).
 * - A page put into the file whole (w:altChunk, what many websites make)
 *   is left out: its words are read instead (lib/office/altChunk.ts).
 */
import { isolate, locale, t, uiDir } from "@/lib/i18n";
import {
	PAGES_TOKEN,
	PAGE_TOKEN,
	W,
	isTracked,
	repairXml,
	wAttr,
} from "@/lib/office/docxRepair";
import {
	type Leaf,
	type Shape,
	type Theme,
	diagramLeaves,
	knowsPages,
	markShapes,
	shapeMark,
} from "@/lib/office/docxShapes";
import { windowsPicture } from "@/lib/office/emf";
import type { Chart } from "@/lib/pptx/chart";
import { listNumber } from "@/lib/pptx/numbering";
import { validateZipAsync } from "@/lib/safeZip";
import { sniffImageType } from "@/lib/sniff";
import type { Options } from "docx-preview";
import {
	type LayoutNode,
	type StyledDocument,
	closeUp,
	markLists,
	repairLayout,
	writeTabs,
} from "./docxLayout";

const R = "http://schemas.openxmlformats.org/officeDocument/2006/relationships";
const ALT_CLASS = "pw-alt-";
const SAFE_HREF = /^(?:https?:|mailto:|tel:|#)/i;
const WRAPPER_PREFIX = /^\.docx-wrapper(?=$|[\s>.:[])/;
const FORBIDDEN_DOCX_ELEMENTS =
	"iframe, frame, object, embed, script, meta, base, form, input, textarea, select, button, link, audio, video, source, track, svg, area, map";
/** The parts of a formula docx-preview draws. One with anything else in
 * it is not from there, and goes. */
const MATH = "http://www.w3.org/1998/Math/MathML";
const MATH_PARTS = new Set(
	"math mfrac mrow mtable mtr mtd msup msub msubsup munder mover munderover msqrt mroot mn mo ms".split(
		" ",
	),
);
const MAX_CSS_DEPTH = 16;

interface Parsed {
	type?: string;
	className?: string;
	cssStyle?: Record<string, string>;
	children?: Parsed[];
	id?: string;
	text?: string;
	src?: string;
	verticalAlign?: string;
	/** A mark left by docxShapes.ts, on a parsed VML element. */
	cssStyleText?: string;
	sectionProps?: PageProps;
	/** Who made a tracked change, and when. */
	author?: string;
	date?: string;
}

interface PageProps {
	pageNumber?: { start?: number; format?: string };
	pageSize?: { width?: string; height?: string; orientation?: string };
	pageMargins?: Record<string, string | undefined>;
}

/** One part of the file: the body, a header, its notes. */
interface Part {
	body?: Parsed;
	rootElement?: Parsed;
	notes?: Parsed[];
	rels?: Array<{ id: string; type: string; target: string }>;
	path?: string;
	_xmlDocument?: Document;
	parseXml?: (root: Element) => void;
}

interface ParsedDocument {
	documentPart?: Part & { body?: Parsed & { props?: PageProps } };
	parts?: Part[];
	stylesPart?: { _xmlDocument?: Document };
	settingsPart?: { settings?: { autoHyphenation?: boolean } };
	themePart?: { theme?: { colorScheme?: { colors?: Theme } } };
	numberingPart?: Part & {
		domNumberings?: Array<{ id: string; level: number; format?: string }>;
	};
	_parser?: { parseBodyElements(el: Element): Parsed[] };
	_package?: {
		load(
			path: string,
			type?: string,
		): Promise<string | Blob | Uint8Array | null>;
	};
	getPathById?: (part: Part, id: string) => string | null;
	blobToURL?: (blob: Blob | null, path?: string) => unknown;
}

const child = (el: Element, name: string) =>
	Array.from(el.children).find(
		(c) => c.namespaceURI === W && c.localName === name,
	);

/** Each table's indent from the file's own XML, onto the parsed table,
 * matched in document order. Nothing changes if the two lists differ. */
export function indentTables(doc: ParsedDocument): number {
	const xml = doc.documentPart?._xmlDocument;
	const body = doc.documentPart?.body;
	if (!xml || !body) return 0;
	const sources = Array.from(xml.getElementsByTagNameNS(W, "tbl"));
	const tables: Parsed[] = [];
	const walk = (node: Parsed) => {
		if (node.type === "table") tables.push(node);
		for (const c of node.children ?? []) walk(c);
	};
	walk(body);
	if (!sources.length || tables.length !== sources.length) return 0;
	let moved = 0;
	sources.forEach((source, i) => {
		const props = child(source, "tblPr");
		const ind = props && child(props, "tblInd");
		if (!ind) return;
		const kind = ind.getAttributeNS(W, "type") || "dxa";
		const twips = Number(ind.getAttributeNS(W, "w"));
		if (kind !== "dxa" || !Number.isFinite(twips) || !twips) return;
		const style = tables[i].cssStyle ?? {};
		tables[i].cssStyle = style;
		// Centred, right-aligned and floating tables place themselves;
		// Word ignores the indent for those too.
		if (style["margin-left"] || style["margin-inline-start"] || style.float)
			return;
		style["margin-left"] = `${twips / 20}pt`;
		moved++;
	});
	return moved;
}

/** The words the file gives for each picture (Word's "alt text"), left
 * out by docx-preview: each parsed picture that has some is tagged with a
 * class, and `applyAlt` puts them on what was drawn. Pictures are matched
 * in document order by the part they show. */
export function pictureWords(doc: ParsedDocument): string[] {
	const xml = doc.documentPart?._xmlDocument;
	const body = doc.documentPart?.body;
	const words: string[] = [];
	if (!xml || !body) return words;
	const sources = Array.from(xml.getElementsByTagNameNS("*", "docPr")).map(
		(el) => ({
			embed: el.parentElement
				?.getElementsByTagNameNS("*", "blip")[0]
				?.getAttributeNS(R, "embed"),
			alt: (el.getAttribute("descr") || el.getAttribute("title") || "").trim(),
		}),
	);
	let next = 0;
	const walk = (node: Parsed) => {
		if (node.type === "image") {
			const at = sources.findIndex((s, i) => i >= next && s.embed === node.src);
			if (at >= 0) {
				next = at + 1;
				if (sources[at].alt) {
					node.className =
						`${node.className ?? ""} ${ALT_CLASS}${words.length}`.trim();
					words.push(sources[at].alt);
				}
			}
		}
		for (const c of node.children ?? []) walk(c);
	};
	walk(body);
	return words;
}

/** Give the drawn pictures the words `pictureWords` found for them. */
export function applyAlt(root: ParentNode, words: string[]) {
	words.forEach((alt, i) => {
		for (const img of root.querySelectorAll(`img.${ALT_CLASS}${i}`)) {
			img.setAttribute("alt", alt);
			img.classList.remove(`${ALT_CLASS}${i}`);
		}
	});
	// One without words is left out of what a screen reader says, rather
	// than announced as an unnamed picture.
	for (const img of root.querySelectorAll("img:not([alt])"))
		img.setAttribute("alt", "");
}

/** Where people print on Letter paper; everywhere else uses A4. */
const LETTER = /-(US|CA|MX|PH|CL|CO|VE|GT|CR|PA|DO|PR|SV|NI|HN|BO)$/i;

/** Word's own page for a document that names none: Letter or A4, as
 * the reader's region prints, with inch margins. In points. */
export function defaultPage(
	locale: string,
): Required<Pick<PageProps, "pageSize" | "pageMargins">> {
	const letter = LETTER.test(locale);
	return {
		pageSize: {
			width: letter ? "612.00pt" : "595.30pt",
			height: letter ? "792.00pt" : "841.90pt",
		},
		pageMargins: {
			left: "72.00pt",
			right: "72.00pt",
			top: "72.00pt",
			bottom: "72.00pt",
			header: "36.00pt",
			footer: "36.00pt",
		},
	};
}

/** The document's page, where the file gives none (or only part of
 * one): Word's default. Returns whether anything was filled in. */
export function fillPage(doc: ParsedDocument, locale: string): boolean {
	const body = doc.documentPart?.body;
	if (!body) return false;
	const props = body.props ?? {};
	body.props = props;
	const page = defaultPage(locale);
	let filled = false;
	if (!props.pageSize?.width) {
		props.pageSize = { ...page.pageSize, ...props.pageSize };
		props.pageSize.width = page.pageSize.width;
		props.pageSize.height ||= page.pageSize.height;
		filled = true;
	}
	if (!props.pageMargins?.left) {
		props.pageMargins = { ...page.pageMargins, ...props.pageMargins };
		for (const [side, length] of Object.entries(page.pageMargins))
			props.pageMargins[side] ||= length;
		filled = true;
	}
	return filled;
}

/** A picture this large is shown from its bytes. A smaller one is written
 * into the page as text, as docx-preview does. */
const LARGE_PICTURE = 256 * 1024;

/** Large pictures by address instead of as base64 text: 80 MB of photos
 * were over 100 MB of text in the page. Whoever asked lets go of them. */
function showLargePictures(doc: ParsedDocument, urls: string[]) {
	const original = doc.blobToURL;
	if (typeof original !== "function") return;
	doc.blobToURL = async function (blob, path) {
		if (blob && blob.size > LARGE_PICTURE) {
			const head = new Uint8Array(await blob.slice(0, 64).arrayBuffer());
			const type = sniffImageType(head);
			if (type && /^image\/(jpeg|png|gif|webp|bmp)$/.test(type)) {
				const url = URL.createObjectURL(new Blob([blob], { type }));
				urls.push(url);
				return url;
			}
		}
		return original.call(this, blob, path);
	};
}

/** Pictures a webview does not draw, made into ones it does: the
 * bitmap inside an EMF or WMF, where there is one, and a TIFF's first page. */
function showOddPictures(doc: ParsedDocument) {
	const original = doc.blobToURL;
	if (typeof original !== "function") return;
	doc.blobToURL = function (blob, path) {
		if (!blob || !path || !/\.(emf|wmf|tiff?)$/i.test(path))
			return original.call(this, blob, path);
		return blob
			.arrayBuffer()
			.then(async (buffer) => {
				const bytes = new Uint8Array(buffer);
				const picture = windowsPicture(bytes);
				if (picture)
					return new Blob([picture.bytes as BlobPart], { type: picture.type });
				if (sniffImageType(bytes) !== "image/tiff") return blob;
				const { readPictures } = await import("@/lib/pictures");
				return (await readPictures(buffer, "image")).page(0);
			})
			.catch(() => blob)
			.then((shown) =>
				shown === blob
					? original.call(this, blob, path)
					: original.call(this, shown),
			);
	};
}

/** Strip CSS comments outside quoted strings so comment-splitting cannot
 * disguise @import, url(), or position: fixed. */
function stripCssComments(css: string): string {
	let out = "";
	let quote = "";
	for (let i = 0; i < css.length; i++) {
		const ch = css[i];
		if (quote) {
			out += ch;
			if (ch === "\\" && i + 1 < css.length) {
				out += css[++i];
			} else if (ch === quote) {
				quote = "";
			}
			continue;
		}
		if (ch === '"' || ch === "'") {
			quote = ch;
			out += ch;
		} else if (ch === "/" && css[i + 1] === "*") {
			const end = css.indexOf("*/", i + 2);
			if (end < 0) break;
			i = end + 1;
		} else {
			out += ch;
		}
	}
	return out;
}

/** Decode CSS backslash escapes when inspecting identifiers for hidden
 * @import or url() tokens. */
function decodeCssEscapes(text: string): string {
	return text
		.replace(/\\([0-9a-fA-F]{1,6})\s?/g, (_, hex: string) => {
			const code = Number.parseInt(hex, 16);
			return code > 0 && code <= 0x10ffff ? String.fromCodePoint(code) : "";
		})
		.replace(/\\([^\n\r\f0-9a-fA-F])/g, "$1");
}

/** Remove quoted strings so backslash checks do not trip on list bullet
 * escapes such as `content: "\2022"`. */
function stripQuoted(text: string): string {
	return text.replace(/"(?:\\.|[^"\\])*"|'(?:\\.|[^'\\])*'/g, '""');
}

/** Split a CSS list by a top-level delimiter, respecting strings,
 * parentheses, brackets and braces. */
function splitTopLevel(text: string, sep: string): string[] {
	const parts: string[] = [];
	let start = 0;
	let quote = "";
	let parens = 0;
	let brackets = 0;
	let braces = 0;
	for (let i = 0; i < text.length; i++) {
		const ch = text[i];
		if (quote) {
			if (ch === "\\" && i + 1 < text.length) i++;
			else if (ch === quote) quote = "";
			continue;
		}
		if (ch === '"' || ch === "'") quote = ch;
		else if (ch === "(") parens++;
		else if (ch === ")" && parens > 0) parens--;
		else if (ch === "[") brackets++;
		else if (ch === "]" && brackets > 0) brackets--;
		else if (ch === "{") braces++;
		else if (ch === "}" && braces > 0) {
			braces--;
			if (braces === 0 && parens === 0 && brackets === 0 && sep === ";") {
				parts.push(text.slice(start, i + 1));
				start = i + 1;
			}
		} else if (ch === sep && parens === 0 && brackets === 0 && braces === 0) {
			parts.push(text.slice(start, i));
			start = i + 1;
		}
	}
	parts.push(text.slice(start));
	return parts;
}

const FORBIDDEN_DECL_FN = /(?:url|(?:-[a-z]+-)?image-set|expression)\s*\(/i;

/** Sanitize CSS declarations: strip comments first, reject CSS nesting,
 * at-rules, unquoted escapes, url()/image-set()/expression()/behavior:,
 * and strip fixed/sticky positioning. */
function sanitizeDeclarations(decls: string): string {
	const cleanText = stripCssComments(decls);
	const kept: string[] = [];
	for (const raw of splitTopLevel(cleanText, ";")) {
		const decl = raw.trim();
		if (!decl) continue;
		const colon = decl.indexOf(":");
		if (colon <= 0) continue;
		const outside = stripQuoted(decl);
		// Reject CSS Nesting braces, at-rules, and unquoted backslash escapes.
		if (/[{}@\\]/.test(outside)) continue;
		if (FORBIDDEN_DECL_FN.test(outside)) continue;
		const prop = decl.slice(0, colon).trim().toLowerCase();
		if (prop === "behavior" || /\bbehavior\s*:/i.test(outside)) continue;
		if (prop === "position") {
			const val = outside.slice(outside.indexOf(":") + 1);
			if (/\b(?:fixed|sticky)\b/i.test(val)) continue;
		}
		kept.push(decl);
	}
	return kept.join("; ");
}

/** Keep every style selector confined to `.docx-wrapper` so a crafted
 * document cannot restyle the surrounding app. */
function scopeSelectors(selectorList: string): string {
	const kept: string[] = [];
	for (const raw of splitTopLevel(selectorList, ",")) {
		const sel = raw.trim();
		if (!sel) continue;
		const outside = stripQuoted(sel);
		if (/[{}@\\]/.test(outside)) continue;
		if (WRAPPER_PREFIX.test(sel)) {
			const tail = sel.slice(".docx-wrapper".length).trimStart();
			if (tail.startsWith("+") || tail.startsWith("~")) continue;
			kept.push(sel);
		} else {
			kept.push(`.docx-wrapper ${sel}`);
		}
	}
	return kept.join(", ");
}

/** Sanitize `<style>` text generated by docx-preview: strip comments,
 * drop @font-face/@property/@layer/@scope/@import, reject nested rules
 * and unsafe declarations, and keep rules inside `.docx-wrapper`. */
export function sanitizeDocxCss(
	css: string,
	scope = true,
	nestDepth = 0,
): string {
	if (nestDepth > MAX_CSS_DEPTH) return "";
	const text = stripCssComments(css);
	const out: string[] = [];
	let start = 0;
	let quote = "";
	let depth = 0;
	let header = "";
	let bodyStart = 0;

	for (let i = 0; i < text.length; i++) {
		const ch = text[i];
		if (quote) {
			if (ch === "\\" && i + 1 < text.length) i++;
			else if (ch === quote) quote = "";
			continue;
		}
		if (ch === '"' || ch === "'") {
			quote = ch;
			continue;
		}
		if (depth === 0) {
			if (ch === ";") {
				// Top-level statement rules (@import, @charset, @namespace) are
				// dropped so remote stylesheets can never load.
				start = i + 1;
			} else if (ch === "}") {
				// Stray closing brace from a crafted name or value: discard.
				start = i + 1;
			} else if (ch === "{") {
				header = text.slice(start, i).trim();
				bodyStart = i + 1;
				depth = 1;
			}
		} else if (ch === "{") {
			depth++;
		} else if (ch === "}") {
			depth--;
			if (depth === 0) {
				const body = text.slice(bodyStart, i);
				start = i + 1;
				if (!header) continue;
				if (header.startsWith("@")) {
					const atName = decodeCssEscapes(header)
						.slice(1)
						.split(/[\s(]/)[0]
						.toLowerCase();
					// Drop @font-face, @property, @layer, @scope, @import, and unknown
					// at-rules so a DOCX cannot hijack Paperwren's UI fonts or cascade.
					if (atName === "page") {
						const cleanBody = sanitizeDeclarations(body);
						if (cleanBody) out.push(`${header} { ${cleanBody} }`);
					} else if (atName === "media" || atName === "supports") {
						const outsideHeader = stripQuoted(header);
						if (
							/[\\;]/.test(outsideHeader) ||
							FORBIDDEN_DECL_FN.test(outsideHeader)
						)
							continue;
						const inner = sanitizeDocxCss(body, scope, nestDepth + 1);
						if (inner) out.push(`${header} { ${inner} }`);
					}
				} else {
					const selector = scope ? scopeSelectors(header) : header;
					const cleanBody = sanitizeDeclarations(body);
					if (selector && cleanBody) out.push(`${selector} { ${cleanBody} }`);
				}
			}
		}
	}
	return out.join("\n");
}

/** Sanitize generated DOM, `<style>` blocks, inline `style` attributes and
 * `<a href>` links before the rendered DOCX enters the live DOM. */
export function sanitizeDocx(root: ParentNode): void {
	for (const el of root.querySelectorAll(FORBIDDEN_DOCX_ELEMENTS)) {
		el.remove();
	}
	for (const math of root.querySelectorAll("math"))
		if (
			[math, ...math.querySelectorAll("*")].some(
				(el) =>
					el.namespaceURI !== MATH ||
					!MATH_PARTS.has(el.localName) ||
					Array.from(el.attributes).some(
						(a) => !/^(xmlns|class|style|lang)$/.test(a.name),
					),
			)
		)
			math.remove();
	for (const el of root.querySelectorAll("*")) {
		for (const attr of Array.from(el.attributes)) {
			const name = attr.name.toLowerCase();
			if (name.startsWith("on") || name === "srcdoc" || name === "formaction") {
				el.removeAttribute(attr.name);
			}
		}
	}
	const scope = !!root.querySelector(".docx-wrapper");
	for (const style of root.querySelectorAll("style")) {
		style.textContent = sanitizeDocxCss(style.textContent ?? "", scope);
	}
	for (const el of root.querySelectorAll<HTMLElement>("[style]")) {
		const raw = el.getAttribute("style");
		if (!raw) continue;
		const cleaned = sanitizeDeclarations(raw);
		if (!cleaned) el.removeAttribute("style");
		else if (cleaned !== raw) el.setAttribute("style", cleaned);
	}
	for (const a of root.querySelectorAll<HTMLAnchorElement>("a[href]")) {
		const href = (a.getAttribute("href") ?? "").trim();
		if (!SAFE_HREF.test(href)) a.removeAttribute("href");
	}
}

// ---------- What the reader dropped, and what the drawing miscounts ----------

/** Every node of a parsed part, in the order it is read. */
function* nodes(node: Parsed | undefined): Generator<Parsed> {
	if (!node) return;
	yield node;
	for (const c of node.children ?? []) yield* nodes(c);
}

const rootsOf = (part: Part): Parsed[] => [
	...(part.body ? [part.body] : []),
	...(part.rootElement ? [part.rootElement] : []),
	...(part.notes ?? []),
];

/** A chart to be drawn into its box once the page is up. */
export interface DocxChart {
	host: HTMLElement;
	chart: Chart;
	w: number;
	h: number;
}

const pct = (n: number) => `${Math.round(n * 10_000) / 100}%`;
const pt = (n: number) => `${Math.round(n * 100) / 100}pt`;

/** The parsed run a shape is drawn as: a box, and what is in it. */
function shapeRun(
	shape: Shape,
	paper: boolean,
	read: (el: Element) => Parsed[],
	charts: Array<{ xml?: string; w: number; h: number }>,
	chartXml: Map<Leaf, string>,
): Parsed {
	const alone = shape.leaves.length === 1;
	const leafRun = (leaf: Leaf): Parsed => {
		const css: Record<string, string> = {
			display: "block",
			"box-sizing": "border-box",
		};
		if (leaf.watermark) {
			// Across the page, behind the words, as large as its box.
			const size = Math.min(
				shape.h || 120,
				((shape.w || 400) / Math.max(3, leaf.watermark.length)) * 1.6,
			);
			return {
				type: "run",
				className: "pw-watermark",
				cssStyle: {
					position: "absolute",
					left: "50%",
					top: "50%",
					"z-index": "-1",
					"white-space": "nowrap",
					"font-size": pt(size),
					color: leaf.ink ?? "silver",
					opacity: "0.5",
					transform: `translate(-50%, -50%) rotate(${leaf.turned ?? 0}deg)`,
				},
				children: [{ type: "text", text: leaf.watermark }],
			};
		}
		if (alone) {
			// Grows with its words: this may set them wider than Word did.
			if (shape.h && paper) css["min-height"] = pt(shape.h);
		} else if (paper) {
			css.position = "absolute";
			css.left = pct(leaf.x);
			css.top = pct(leaf.y);
			css.width = pct(leaf.w);
			css[leaf.text || leaf.lines ? "min-height" : "height"] = pct(leaf.h);
		}
		if (leaf.round === "line") {
			css[leaf.w >= leaf.h ? "border-top" : "border-left"] = leaf.line ?? "";
			return { type: "run", className: "pw-shape-line", cssStyle: css };
		}
		if (leaf.fill) css["background-color"] = leaf.fill;
		if (leaf.line) css.border = leaf.line;
		if (leaf.round) css["border-radius"] = leaf.round;
		if (leaf.ink) css.color = leaf.ink;
		if (leaf.padding) css.padding = leaf.padding;
		if (leaf.vertical) css["writing-mode"] = "vertical-rl";
		if (leaf.middle) {
			css.display = "flex";
			css["flex-direction"] = "column";
			css["justify-content"] = leaf.middle;
		}
		if (leaf.turned && paper) css.transform = `rotate(${leaf.turned}deg)`;
		const children: Parsed[] = [];
		if (leaf.image)
			children.push({
				type: "image",
				src: leaf.image,
				cssStyle: {
					width: "100%",
					height: paper && (!alone || !!shape.h) ? "100%" : "auto",
					"max-width": "100%",
				},
			});
		if (leaf.image && alone && shape.h && paper) css.height = pt(shape.h);
		if (leaf.text) children.push(...read(leaf.text));
		for (const line of leaf.lines ?? [])
			children.push({
				type: "paragraph",
				cssStyle: {
					"text-align": line.align ?? "center",
					...(line.size ? { "font-size": pt(line.size) } : {}),
				},
				children: [
					{ type: "run", children: [{ type: "text", text: line.text }] },
				],
			});
		let className = "pw-shape-part";
		if (leaf.chart || leaf.unknown || leaf.diagram) {
			className = `pw-chart pw-chart-${charts.length}`;
			charts.push({
				xml: chartXml.get(leaf),
				w: (shape.w * leaf.w) / 0.75,
				h: (shape.h * leaf.h) / 0.75,
			});
		}
		return { type: "run", className, cssStyle: css, children };
	};
	const words = shape.leaves.some((l) => l.text || l.lines);
	return {
		type: "run",
		className: "pw-shape",
		cssStyle: {
			display: "inline-block",
			"box-sizing": "border-box",
			"max-width": "100%",
			// What a box holds starts afresh from the paragraph it is in.
			"text-align": "start",
			"text-indent": "0",
			...(words ? { "vertical-align": "top" } : {}),
			...(shape.w ? { width: pt(shape.w) } : {}),
			...(!alone && paper && shape.h
				? { height: pt(shape.h), position: "relative" }
				: {}),
			...shape.place,
		},
		children: shape.leaves.map(leafRun),
	};
}

const REL_CHART_DRAWING = /\/diagramDrawing$/;

/** Reads again every part that needed a repair, and turns the marks
 * docxShapes.ts left into boxes. Returns the charts to draw later. */
async function restoreLost(
	doc: ParsedDocument,
	paper: boolean,
	changes: boolean,
) {
	const theme = doc.themePart?.theme?.colorScheme?.colors ?? {};
	const charts: Array<{ xml?: string; w: number; h: number }> = [];
	let tracked = false;
	for (const part of doc.parts ?? []) {
		const root = part._xmlDocument?.documentElement;
		if (!root || root.namespaceURI !== W || !part.parseXml) continue;
		if (!/^(document|hdr|ftr|footnotes|endnotes)$/.test(root.localName))
			continue;
		const shapes: Shape[] = [];
		const pagesKnown = root.localName !== "document" || knowsPages(root);
		let marked = 0;
		const changed = isTracked(root);
		tracked ||= changed;
		try {
			const closed = closeUp(root, doc.stylesPart?._xmlDocument);
			const repaired = repairXml(root, changes && changed) || closed;
			marked = markShapes(root, shapes, theme, { paper, pagesKnown });
			if (!repaired && !marked) continue;
			part.parseXml(root);
		} catch {
			// The part as the library first read it is still there: a repair
			// that fails must not keep a document from opening.
			continue;
		}
		if (!marked) continue;

		// The parts a chart or a diagram is kept in.
		const xmlOf = async (id: string | undefined) => {
			const path = id && doc.getPathById?.(part, id);
			const xml = path ? await doc._package?.load(path) : undefined;
			return typeof xml === "string" ? xml : undefined;
		};
		const chartXml = new Map<Leaf, string>();
		const drawings = (part.rels ?? []).filter((r) =>
			REL_CHART_DRAWING.test(r.type),
		);
		for (const shape of shapes) {
			for (const leaf of shape.leaves) {
				const xml = await xmlOf(leaf.chart).catch(() => undefined);
				if (xml) chartXml.set(leaf, xml);
			}
			const [diagram] = shape.leaves;
			if (!diagram?.diagram) continue;
			const data = await xmlOf(diagram.diagram).catch(() => undefined);
			// The data names the drawing Word last made of it.
			const named = /dataModelExt\b[^>]*\brelId="([^"]+)"/.exec(
				data ?? "",
			)?.[1];
			const drawn = await xmlOf(
				named ?? (drawings.length === 1 ? drawings[0].id : undefined),
			).catch(() => undefined);
			if (!drawn) continue;
			const leaves = diagramLeaves(
				new DOMParser().parseFromString(drawn, "application/xml")
					.documentElement,
				shape.w,
				shape.h,
				theme,
			);
			if (leaves.length) shape.leaves = leaves;
		}

		const read = (el: Element): Parsed[] => {
			const inside = doc._parser?.parseBodyElements(el) ?? [];
			for (const node of inside) place(node);
			return inside;
		};
		const place = (node: Parsed, depth = 0) => {
			node.children?.forEach((child, i) => {
				const at =
					child.type === "vmlPicture"
						? shapeMark(child.children?.[0]?.cssStyleText)
						: -1;
				if (at >= 0 && shapes[at] && node.children)
					node.children[i] = shapeRun(
						shapes[at],
						paper,
						read,
						charts,
						chartXml,
					);
				else if (depth < 200) place(child, depth + 1);
			});
		};
		for (const top of rootsOf(part)) place(top);
	}
	return { charts, tracked };
}

/** Who made a change, and when. Word writes the time on the clock of
 * whoever made it, whatever zone it then names, so it is shown as it is. */
function changeWriter() {
	const time = new Intl.DateTimeFormat(locale(), {
		dateStyle: "medium",
		timeStyle: "short",
		timeZone: "UTC",
	});
	return (
		kind: "ins" | "del",
		author: string | null | undefined,
		date: string | null | undefined,
	): string => {
		const at = date ? Date.parse(date) : Number.NaN;
		return [
			kind === "ins" ? t("Added") : t("Removed"),
			author?.trim() && isolate(author.trim()),
			Number.isFinite(at) && time.format(at),
		]
			.filter(Boolean)
			.join(" · ");
	};
}

const CHANGE_CLASS = "pw-change-";

/** What was changed is drawn; who changed it is dropped. Each change is
 * given a number the drawing keeps, and `nameChanges` puts the words on
 * what was drawn. A table's row put in or taken out is marked as one. */
function numberChanges(doc: ParsedDocument): string[] {
	const words: string[] = [];
	const say = changeWriter();
	for (const part of doc.parts ?? []) {
		const rows: Parsed[] = [];
		for (const root of rootsOf(part))
			for (const node of nodes(root)) {
				if (node.type === "row") rows.push(node);
				if (node.type !== "inserted" && node.type !== "deleted") continue;
				const kind = node.type === "inserted" ? "ins" : "del";
				words.push(say(kind, node.author, node.date));
				// (The drawing copies the time over, and nothing else.)
				node.date = String(words.length - 1);
			}
		const sources = Array.from(
			part._xmlDocument?.getElementsByTagNameNS(W, "tr") ?? [],
		);
		if (sources.length !== rows.length) continue;
		sources.forEach((source, i) => {
			const props = child(source, "trPr");
			for (const kind of ["ins", "del"] as const) {
				const mark = props && child(props, kind);
				if (!mark) continue;
				rows[i].className =
					`${rows[i].className ?? ""} pw-row-${kind} ${CHANGE_CLASS}${words.length}`.trim();
				words.push(say(kind, wAttr(mark, "author"), wAttr(mark, "date")));
			}
		});
	}
	return words;
}

function nameChanges(root: ParentNode, words: string[]) {
	if (!words.length) return;
	for (const el of root.querySelectorAll<HTMLModElement>("ins, del")) {
		const said = words[Number(el.dateTime)];
		if (el.dateTime && said) el.title = said;
		el.removeAttribute("datetime");
	}
	for (const row of root.querySelectorAll<HTMLElement>(
		`tr[class*="${CHANGE_CLASS}"]`,
	)) {
		const at = new RegExp(`${CHANGE_CLASS}(\\d+)`).exec(row.className)?.[1];
		if (at) row.title = words[Number(at)];
	}
}

/** Pages put into the file whole (w:altChunk) read as paragraphs of its
 * own. One that cannot be says so in its place. */
async function readChunks(doc: ParsedDocument) {
	for (const part of doc.parts ?? []) {
		const xml = part._xmlDocument;
		if (!xml?.getElementsByTagNameNS(W, "altChunk").length) continue;
		const { chunkNodes } = await import("@/lib/office/altChunk");
		for (const root of rootsOf(part))
			for (const node of [...nodes(root)]) {
				if (!node.children?.some((c) => c.type === "altChunk")) continue;
				const out: Parsed[] = [];
				for (const c of node.children) {
					if (c.type !== "altChunk") {
						out.push(c);
						continue;
					}
					const path = c.id && doc.getPathById?.(part, c.id);
					const bytes = path
						? await doc._package?.load(path, "uint8array").catch(() => null)
						: null;
					const read = bytes instanceof Uint8Array ? chunkNodes(bytes) : null;
					out.push(
						...(read ?? [
							{
								type: "paragraph",
								className: "pw-unavailable",
								cssStyle: { direction: uiDir() },
								children: [
									{
										type: "run",
										children: [
											{
												type: "text",
												text: t("Part of this document can't be shown."),
											},
										],
									},
								],
							},
						]),
					);
				}
				node.children = out;
			}
	}
}

/** Each note's mark in the text is put in a run of its own, so it can be
 * numbered once drawn; and drawn once: the library draws what a raised
 * run holds twice, and counted a note in one twice. */
function wrapNotes(doc: ParsedDocument) {
	// (All of them first: the runs made here must not be walked into.)
	for (const node of [...nodes(doc.documentPart?.body)]) {
		const marks = node.children?.filter((c) =>
			/^(foot|end)noteReference$/.test(c.type ?? ""),
		);
		if (!marks?.length || !node.children) continue;
		node.verticalAlign = undefined;
		node.children = node.children.map((c) =>
			marks.includes(c)
				? {
						type: "run",
						className: c.type === "footnoteReference" ? "pw-foot" : "pw-end",
						children: [c],
					}
				: c,
		);
	}
}

const LIST_FORMAT: Record<string, string> = {
	lowerRoman: "romanLcPlain",
	upperRoman: "romanUcPlain",
	lowerLetter: "alphaLcPlain",
	upperLetter: "alphaUcPlain",
};
/** A page's or a note's number as Word writes it. */
export const wordNumber = (n: number, format: string | undefined) =>
	format && LIST_FORMAT[format] && n > 0
		? listNumber(n, LIST_FORMAT[format])
		: String(n);

/** Notes numbered through the document, as Word does, not from 1 on
 * each page; endnotes in small roman numerals. */
function numberNotes(root: ParentNode) {
	let feet = 0;
	let ends = 0;
	for (const page of root.querySelectorAll("section.docx")) {
		const own = page.querySelectorAll<HTMLElement>(".pw-foot > sup");
		const before = feet;
		for (const mark of own) mark.textContent = String(++feet);
		for (const mark of page.querySelectorAll<HTMLElement>(".pw-end > sup"))
			mark.textContent = wordNumber(++ends, "lowerRoman");
		const lists = [...page.querySelectorAll<HTMLOListElement>(":scope > ol")];
		if (own.length && lists[0]) lists[0].start = before + 1;
		const last = lists[own.length ? 1 : 0];
		if (last) last.style.listStyleType = "lower-roman";
	}
}

/** The page's number, and how many there are, where the file asks for
 * them: each page its own, from where its section starts counting. */
function numberPages(root: ParentNode, props: Array<PageProps | undefined>) {
	const pages = [...root.querySelectorAll<HTMLElement>("section.docx")];
	let n = 0;
	pages.forEach((page, i) => {
		const here = props[i]?.pageNumber;
		n =
			props[i] !== props[i - 1] && Number.isFinite(here?.start)
				? (here?.start as number)
				: n + 1;
		const walker = document.createTreeWalker(page, NodeFilter.SHOW_TEXT);
		for (let at = walker.nextNode(); at; at = walker.nextNode())
			if (at.nodeValue?.includes(PAGE_TOKEN[0]))
				at.nodeValue = at.nodeValue
					.replaceAll(PAGE_TOKEN, wordNumber(n, here?.format))
					.replaceAll(PAGES_TOKEN, String(pages.length));
	});
}

/** "1.a)" and "Section I.2": each number in a list's label is written in
 * its own level's way. The library wrote them all in the last one's. */
export function levelFormats(
	css: string,
	levels: Array<{ id: string; level: number; format?: string }>,
	written: (format: string) => string | undefined,
): string {
	const formats = new Map(
		levels.map((l) => [`${l.id}-${l.level}`, l.format ?? "decimal"]),
	);
	return css.replace(
		/counter\(docx-num-([\w-]+?)-(\d+), [\w-]+\)/g,
		(whole, id: string, level: string) => {
			const format = formats.get(`${id}-${level}`);
			const name = format && written(format);
			return name ? `counter(docx-num-${id}-${level}, ${name})` : whole;
		},
	);
}
const CSS_FORMAT: Record<string, string> = {
	decimal: "decimal",
	decimalZero: "decimal-leading-zero",
	lowerLetter: "lower-alpha",
	upperLetter: "upper-alpha",
	lowerRoman: "lower-roman",
	upperRoman: "upper-roman",
};

/** Charts read from their own parts, to be drawn in the boxes left for
 * them. One that cannot be says so in its place. */
async function readCharts(
	root: ParentNode,
	found: Array<{ xml?: string; w: number; h: number }>,
	theme: Theme,
): Promise<DocxChart[]> {
	if (!found.length) return [];
	const [{ readChart }, { dmlColor }] = await Promise.all([
		import("@/lib/pptx/chart"),
		import("@/lib/office/docxShapes"),
	]);
	const accents = ["4f81bd", "c0504d", "9bbb59", "8064a2", "4bacc6", "f79646"];
	const out: DocxChart[] = [];
	found.forEach(({ xml, w, h }, i) => {
		const hosts = root.querySelectorAll<HTMLElement>(`.pw-chart-${i}`);
		if (!hosts.length) return;
		let chart: Chart | null = null;
		try {
			chart = xml
				? readChart(new DOMParser().parseFromString(xml, "application/xml"), {
						resolve: (holder) =>
							dmlColor(holder, theme) ??
							dmlColor(
								holder?.getElementsByTagNameNS("*", "solidFill")[0],
								theme,
							),
						accent: (n) => `#${theme[`accent${n}`] ?? accents[(n - 1) % 6]}`,
					})
				: null;
		} catch {
			chart = null;
		}
		for (const host of hosts) {
			if (chart && w > 0 && h > 0) out.push({ host, chart, w, h });
			else {
				host.classList.add("pw-unavailable");
				host.dir = uiDir();
				host.textContent = xml
					? t("Chart preview unavailable")
					: t("A drawing here can't be shown.");
			}
		}
	});
	return out;
}

/** docx-preview's renderAsync, with the repairs above. `paper` is false
 * in Reading view, where widths are ignored and an indent would push a
 * table off the screen. Returns the charts for the caller to draw, and
 * whether the file has tracked changes (drawn with `renderChanges`).
 * Given `urls`, large pictures are shown by address and listed there, for
 * the caller to revoke. */
export async function renderDocx(
	data: ArrayBuffer,
	into: HTMLElement,
	options: Partial<Options>,
	paper: boolean,
	urls?: string[],
): Promise<{ charts: DocxChart[]; tracked: boolean }> {
	const unpacked = await validateZipAsync(new Uint8Array(data), {}, (name) =>
		/^word\/media\//i.test(name),
	);
	const docx = await import("docx-preview");
	// Which section each page is of, for its page number: the library
	// looks up the section's paper as it makes the page.
	const pageProps: Array<PageProps | undefined> = [];
	let looked: PageProps | undefined;
	const styledMath = "style" in document.createElementNS(MATH, "mi");
	const make = (docx.defaultOptions as { h?: (el: unknown) => Node }).h;
	const settings = {
		...options,
		keepOrigin: true,
		renderAltChunks: false,
		...(make
			? {
					h: (el: { tagName?: string; ns?: string } | string) => {
						if (typeof el === "string") return make(el);
						if (el.tagName === "section") pageProps.push(looked);
						// An engine without MathML (Android WebView before 109) has
						// no styles on it; giving it some stopped the document.
						return make(
							el.ns === MATH && !styledMath ? { ...el, style: undefined } : el,
						);
					},
				}
			: {}),
	} as Partial<Options>;
	const doc = (await docx.parseAsync(data, settings)) as ParsedDocument;
	const { charts, tracked } = await restoreLost(
		doc,
		paper,
		!!options.renderChanges,
	);
	await readChunks(doc);
	const changes =
		tracked && options.renderChanges ? numberChanges(doc) : undefined;
	wrapNotes(doc);
	const tabs = repairLayout(
		doc as StyledDocument,
		(doc.parts ?? []).flatMap(rootsOf) as LayoutNode[],
		paper,
	);
	if (paper) {
		indentTables(doc);
		fillPage(doc, navigator.language || "en");
	}
	const body = doc.documentPart?.body;
	for (const props of [
		body?.props,
		...(body?.children ?? []).map((p) => p.sectionProps),
	]) {
		if (!props) continue;
		const size = props.pageSize;
		Object.defineProperty(props, "pageSize", {
			configurable: true,
			enumerable: true,
			get: () => {
				looked = props;
				return size;
			},
		});
	}
	const pkg = doc._package;
	if (pkg && unpacked.size) {
		const load = pkg.load;
		pkg.load = function (path, type) {
			const ready =
				type === "blob" ? unpacked.get(path.replace(/^\//, "")) : undefined;
			return ready ? Promise.resolve(ready) : load.call(this, path, type);
		};
	}
	if (urls) showLargePictures(doc, urls);
	showOddPictures(doc);
	const words = pictureWords(doc);
	const drawn = await docx.renderDocument(doc, settings);
	const fragment = document.createDocumentFragment();
	for (const node of drawn) fragment.appendChild(node);
	const levels = doc.numberingPart?.domNumberings;
	if (levels?.length)
		for (const style of fragment.querySelectorAll("style"))
			if (style.textContent?.includes("counter(docx-num-"))
				style.textContent = levelFormats(
					style.textContent,
					levels,
					(format) => CSS_FORMAT[format],
				);
	sanitizeDocx(fragment);
	applyAlt(fragment, words);
	if (changes) nameChanges(fragment, changes);
	writeTabs(fragment, tabs);
	markLists(fragment, doc as StyledDocument);
	numberNotes(fragment);
	numberPages(fragment, pageProps);
	for (const page of fragment.querySelectorAll<HTMLElement>("section.docx")) {
		// Where a drawing fixed to the margins is measured from.
		const { paddingLeft, paddingRight, paddingTop } = page.style;
		if (doc.settingsPart?.settings?.autoHyphenation)
			page.style.hyphens = "auto";
		if (paddingLeft) page.style.setProperty("--pw-left", paddingLeft);
		if (paddingRight) page.style.setProperty("--pw-right", paddingRight);
		if (paddingTop) page.style.setProperty("--pw-top", paddingTop);
	}
	const waiting = await readCharts(
		fragment,
		charts,
		doc.themePart?.theme?.colorScheme?.colors ?? {},
	);
	into.innerHTML = "";
	into.appendChild(fragment);
	return { charts: waiting, tracked };
}
