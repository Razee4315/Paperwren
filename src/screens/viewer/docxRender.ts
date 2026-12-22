/**
 * docx-preview, with two things it gets wrong put right between its
 * reading of the file and its drawing of it.
 *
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
 */
import { emfPicture } from "@/lib/office/emf";
import { validateZip } from "@/lib/safeZip";
import type { Options } from "docx-preview";

const W = "http://schemas.openxmlformats.org/wordprocessingml/2006/main";
const R = "http://schemas.openxmlformats.org/officeDocument/2006/relationships";
const ALT_CLASS = "pw-alt-";
const SAFE_HREF = /^(?:https?:|mailto:|tel:|#)/i;
const WRAPPER_PREFIX = /^\.docx-wrapper(?=$|[\s>.:[])/;
const FORBIDDEN_DOCX_ELEMENTS =
	"iframe, frame, object, embed, script, meta, base, form, input, textarea, select, button, link, audio, video, source, track, svg, math, area, map";
const MAX_CSS_DEPTH = 16;

interface Parsed {
	type?: string;
	/** A picture's relationship id. */
	src?: string;
	className?: string;
	cssStyle?: Record<string, string>;
	children?: Parsed[];
}

interface PageProps {
	pageSize?: { width?: string; height?: string; orientation?: string };
	pageMargins?: Record<string, string | undefined>;
}

interface ParsedDocument {
	documentPart?: {
		body?: Parsed & { props?: PageProps };
		_xmlDocument?: Document;
	};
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
export function defaultPage(locale: string): Required<PageProps> {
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

/** Pictures stored as EMF shown from the bitmap inside, where there
 * is one. */
function showEmf(doc: ParsedDocument) {
	const original = doc.blobToURL;
	if (typeof original !== "function") return;
	doc.blobToURL = function (blob, path) {
		if (!blob || !path || !/\.emf$/i.test(path))
			return original.call(this, blob, path);
		return blob
			.arrayBuffer()
			.then((buffer) => {
				const picture = emfPicture(new Uint8Array(buffer));
				return picture
					? original.call(
							this,
							new Blob([picture.bytes as BlobPart], { type: picture.type }),
						)
					: original.call(this, blob, path);
			})
			.catch(() => original.call(this, blob, path));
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

/** docx-preview's renderAsync, with the repairs above. `paper` is false
 * in Reading view, where widths are ignored and an indent would push a
 * table off the screen. */
export async function renderDocx(
	data: ArrayBuffer,
	into: HTMLElement,
	options: Partial<Options>,
	paper: boolean,
): Promise<void> {
	validateZip(new Uint8Array(data));
	const docx = await import("docx-preview");
	const settings = {
		...options,
		keepOrigin: true,
		renderAltChunks: false,
	} as Partial<Options>;
	const doc = (await docx.parseAsync(data, settings)) as ParsedDocument;
	if (paper) {
		indentTables(doc);
		fillPage(doc, navigator.language || "en");
	}
	showEmf(doc);
	const words = pictureWords(doc);
	const nodes = await docx.renderDocument(doc, settings);
	const fragment = document.createDocumentFragment();
	for (const node of nodes) fragment.appendChild(node);
	sanitizeDocx(fragment);
	applyAlt(fragment, words);
	into.innerHTML = "";
	into.appendChild(fragment);
}
