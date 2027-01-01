/**
 * A web page or the body of an email made safe and calm to read.
 *
 * Both come from strangers. What reaches the app is a new page with only
 * known elements and a handful of attributes: no scripts, no forms,
 * nothing that lies over the app, and nothing that asks the internet for
 * anything. A picture is shown only when it is in the file itself.
 *
 * The page's own style is read, not used: each element keeps the few
 * things that carry meaning (what is hidden, bold, on the right, crossed
 * out, in a row), written out anew. Colours stay only where dark letters
 * on light paper stay readable, so white words never end on white paper.
 */

import DOMPurify from "dompurify";
import type { Picture } from "./mail";
import { sniffImageType } from "./sniff";

export interface WebPage {
	html: string;
	title: string;
	lang?: string;
	dir?: "rtl" | "ltr";
	/** Pictures by the number in `data-pw-src`. */
	pictures: Picture[];
	/** Some pictures are on the internet, or in another file. */
	missing: boolean;
	/** There is nothing in it to read. */
	empty: boolean;
}

/** What a page may be made of. Anything else gives up its words only. */
const TAGS =
	"a abbr address article aside b bdi bdo big blockquote br caption center cite code col colgroup dd del details dfn div dl dt em figcaption figure font footer h1 h2 h3 h4 h5 h6 header hgroup hr i img ins kbd li main mark nav ol p pre q rp rt ruby s samp section small span strike strong sub summary sup table tbody td tfoot th thead time tr tt u ul var wbr".split(
		" ",
	);
const ATTRIBUTES =
	"align alt colspan data-pw-src data-pw-table dir height href id lang reversed rowspan scope span start style title type valign value width".split(
		" ",
	);
/** Gone with all that is in them. */
const GONE =
	"script, style, noscript, template, iframe, frame, object, embed, applet, audio, video, canvas, svg, math, input, select, textarea, button, datalist, link, meta, base, title, [hidden]";

/** The style read from a page, each written out again by `quiet`. */
const READ = [
	"display",
	"flex-direction",
	"justify-content",
	"text-align",
	"font-weight",
	"font-style",
	"font-size",
	"font-family",
	"text-decoration-line",
	"text-transform",
	"vertical-align",
	"white-space",
	"list-style-type",
	"direction",
	"color",
	"background-color",
	"margin-top",
	"margin-bottom",
	"padding-top",
	"padding-bottom",
	"max-height",
	"width",
	...["top", "right", "bottom", "left"].flatMap((side) => [
		`border-${side}-style`,
		`border-${side}-width`,
		`border-${side}-color`,
	]),
] as const;

/** A page of many thousand rules is a whole site's: its first ones, and
 * so many milliseconds of them, tell enough. */
const MAX_RULES = 4000;
const MAX_MS = 1200;

// ---------- the page's own style ----------

interface Rule {
	selector: string;
	style: Array<[name: string, value: string, important: boolean]>;
}

const declarations = (style: CSSStyleDeclaration): Rule["style"] => {
	if (!style.length) return [];
	return READ.flatMap((name) => {
		const value = style.getPropertyValue(name);
		return value
			? [
					[name, value, style.getPropertyPriority(name) === "important"] as [
						string,
						string,
						boolean,
					],
				]
			: [];
	});
};

/** The rules that hold on this screen. */
function readRules(doc: Document): Rule[] {
	const out: Rule[] = [];
	const holds = (media: string) => {
		if (!media) return true;
		try {
			return window.matchMedia(media).matches;
		} catch {
			return false;
		}
	};
	const walk = (rules: CSSRuleList) => {
		for (const rule of Array.from(rules)) {
			if (out.length >= MAX_RULES) return;
			const { selectorText, style, media, cssRules } = rule as CSSStyleRule &
				CSSMediaRule;
			if (selectorText !== undefined) {
				const found = declarations(style);
				if (found.length) out.push({ selector: selectorText, style: found });
			} else if (cssRules && (!media || holds(media.mediaText))) walk(cssRules);
		}
	};
	// Read in a document that is never shown, so nothing a sheet names
	// (another sheet, a font, a picture) is asked for.
	const aside = document.implementation.createHTMLDocument("");
	for (const sheet of doc.querySelectorAll("style")) {
		if (!holds(sheet.getAttribute("media") ?? "")) continue;
		const copy = aside.createElement("style");
		copy.textContent = (sheet.textContent ?? "").replace(
			/@import[^;]*(;|$)/gi,
			"",
		);
		aside.head.append(copy);
		if (copy.sheet) walk(copy.sheet.cssRules);
	}
	return out;
}

/** "a, b:is(c, d)" → "a", "b:is(c, d)". */
function splitSelector(list: string): string[] {
	const out: string[] = [];
	let depth = 0;
	let from = 0;
	for (let i = 0; i < list.length; i++) {
		const c = list[i];
		if (c === "(" || c === "[") depth++;
		else if (c === ")" || c === "]") depth--;
		else if (c === "," && !depth) {
			out.push(list.slice(from, i));
			from = i + 1;
		}
	}
	out.push(list.slice(from));
	return out.map((one) => one.trim());
}

/** How closely a selector names its element: ids, then classes, then
 * elements. */
function weight(selector: string): number {
	const plain = selector.replace(/\[[^\]]*\]/g, ".a");
	const count = (test: RegExp) => plain.match(test)?.length ?? 0;
	return (
		count(/#[\w-]/g) * 10_000 +
		count(/[.:][\w-]/g) * 100 +
		count(/(^|[\s>+~(])[a-z]/gi)
	);
}

type Style = Map<string, { value: string; rank: number }>;

const IMPORTANT = 1e9;
const INLINE = 1e8;

function setAll(into: Style, style: Rule["style"], rank: number) {
	for (const [name, value, important] of style) {
		const mine = rank + (important ? IMPORTANT : 0);
		const held = into.get(name);
		if (!held || mine >= held.rank) into.set(name, { value, rank: mine });
	}
}

/** Each element's style, as the page's rules give it. */
function readStyles(doc: Document): Map<Element, Style> {
	const styles = new Map<Element, Style>();
	const of = (el: Element) => {
		let style = styles.get(el);
		if (!style) {
			style = new Map();
			styles.set(el, style);
		}
		return style;
	};
	const start = performance.now();
	for (const { selector, style } of readRules(doc)) {
		if (performance.now() - start > MAX_MS) break;
		for (const one of splitSelector(selector)) {
			if (one.includes("::")) continue;
			try {
				const rank = weight(one);
				for (const el of doc.querySelectorAll(one)) setAll(of(el), style, rank);
			} catch {
				// A selector this engine does not know.
			}
		}
	}
	for (const el of doc.querySelectorAll<HTMLElement>("[style]"))
		setAll(of(el), declarations(el.style), INLINE);
	return styles;
}

// ---------- written out anew ----------

type Rgb = [number, number, number];

const colors = new Map<string, Rgb | null>();
let canvas: CanvasRenderingContext2D | null | undefined;

/** A colour as three numbers; null for none, or one seen through. */
function readColor(value: string): Rgb | null {
	const text = value.trim().toLowerCase();
	const held = colors.get(text);
	if (held !== undefined) return held;
	let found: Rgb | null = null;
	let numbers = /^rgba?\(([^)]*)\)$/.exec(text)?.[1];
	if (
		!numbers &&
		/^(#[0-9a-f]{3,8}|[a-z]{3,20}|hsla?\([\d\s.,%/deg-]*\))$/.test(text)
	) {
		// The browser knows their names.
		canvas ??= document.createElement("canvas").getContext("2d");
		if (canvas) {
			canvas.fillStyle = "#010203";
			canvas.fillStyle = text;
			const named = String(canvas.fillStyle);
			if (/^#[0-9a-f]{6}$/.test(named) && named !== "#010203")
				numbers = [1, 3, 5]
					.map((i) => Number.parseInt(named.slice(i, i + 2), 16))
					.join(",");
		}
	}
	if (numbers) {
		const [r, g, b, a = 1] = numbers.split(/[\s,/]+/).map(Number);
		if ([r, g, b].every((n) => n >= 0 && n <= 255) && a >= 0.9)
			found = [Math.round(r), Math.round(g), Math.round(b)];
	}
	if (colors.size > 2000) colors.clear();
	colors.set(text, found);
	return found;
}

function luminance([r, g, b]: Rgb): number {
	const part = (v: number) => {
		const c = v / 255;
		return c <= 0.03928 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4;
	};
	return 0.2126 * part(r) + 0.7152 * part(g) + 0.0722 * part(b);
}

const css = ([r, g, b]: Rgb) => `rgb(${r}, ${g}, ${b})`;

/** Letters are kept as dark, and paper as light, as 4.5 to 1 on white
 * asks: any two that are kept can be read together. */
const DARK = 0.18;
const LIGHT = 0.85;

/** A length in pixels, or null when it depends on something else. */
function pixels(value: string): number | null {
	const found = /^(-?[\d.]+)(px|pt|em|rem)?$/.exec(value.trim());
	if (!found) return null;
	const unit = { px: 1, pt: 4 / 3, em: 16, rem: 16 }[found[2] ?? "px"] ?? 1;
	return Number(found[1]) * unit;
}

const between = (n: number, low: number, high: number) =>
	Math.round(Math.min(high, Math.max(low, n)) * 100) / 100;

const WORDS: Record<string, RegExp> = {
	"text-align": /^(left|right|center|justify|start|end)$/,
	"font-weight": /^(normal|bold|bolder|[1-9]00)$/,
	"font-style": /^(normal|italic|oblique)$/,
	"text-transform": /^(none|uppercase|lowercase|capitalize)$/,
	"vertical-align": /^(baseline|top|middle|bottom|sub|super)$/,
	"list-style-type":
		/^(none|disc|circle|square|decimal|lower-alpha|upper-alpha|lower-roman|upper-roman|lower-latin|upper-latin)$/,
};

/** An element's style with only what is kept, safe to put in the app. */
function quiet(style: Style, tag: string): string {
	const out: string[] = [];
	const get = (name: string) => style.get(name)?.value.trim() ?? "";
	for (const [name, test] of Object.entries(WORDS)) {
		const value = get(name);
		if (test.test(value)) out.push(`${name}: ${value}`);
	}
	const line = get("text-decoration-line");
	if (/^(none|underline|line-through)$/.test(line))
		out.push(`text-decoration: ${line}`);

	const display = get("display");
	const flex = /^(inline-)?(flex|grid)$/.test(display);
	if (flex && !get("flex-direction").startsWith("column")) {
		// Side by side as long as there is room, and never stuck together.
		out.push("display: flex", "flex-wrap: wrap", "gap: 2px 14px");
		const spread = /^(space-between|center|flex-end|end)$/.exec(
			get("justify-content"),
		);
		if (spread) out.push(`justify-content: ${spread[0]}`);
	} else if (/^(block|inline|inline-block|list-item)$/.test(display))
		out.push(`display: ${display}`);

	if (/^(pre|pre-wrap|pre-line|break-spaces)$/.test(get("white-space")))
		out.push(
			`white-space: ${get("white-space") === "pre-line" ? "pre-line" : "pre-wrap"}`,
		);
	if (/mono|courier|consolas|menlo/i.test(get("font-family")))
		out.push("font-family: var(--mono)");

	const size = get("font-size");
	const share = /^([\d.]+)(em|rem|%)$/.exec(size);
	if (share) {
		const em = Number(share[1]) / (share[2] === "%" ? 100 : 1);
		out.push(`font-size: ${between(em, 0.75, 2.2)}em`);
	} else {
		const px = pixels(size);
		if (px !== null && px > 2) out.push(`font-size: ${between(px, 12, 34)}px`);
	}

	const color = readColor(get("color"));
	if (color && luminance(color) <= DARK) out.push(`color: ${css(color)}`);
	const paper = readColor(get("background-color"));
	const shaded =
		!!paper && luminance(paper) >= LIGHT && luminance(paper) < 0.99;
	if (shaded) out.push(`background-color: ${css(paper)}`);

	let boxed = shaded;
	for (const side of ["top", "right", "bottom", "left"]) {
		const width = pixels(get(`border-${side}-width`)) ?? 0;
		if (width <= 0 || /^(|none|hidden)$/.test(get(`border-${side}-style`)))
			continue;
		const ink = readColor(get(`border-${side}-color`));
		if (ink && luminance(ink) > 0.95) continue;
		boxed = true;
		out.push(
			`border-${side}: ${between(width, 1, 3)}px solid ${css(ink ?? [201, 201, 201])}`,
		);
	}
	const room = (name: string, high: number) => {
		const px = pixels(get(name));
		if (px !== null && px >= 0) out.push(`${name}: ${between(px, 0, high)}px`);
	};
	room("padding-top", 16);
	room("padding-bottom", 16);
	if (boxed && !/^(table|tr|td|th)$/.test(tag))
		out.push("padding-left: 8px", "padding-right: 8px");
	if (!/^(td|th|tr)$/.test(tag)) {
		room("margin-top", 24);
		room("margin-bottom", 24);
	}
	const wide = get("width");
	if (/^(table|td|th|col)$/.test(tag) && /^[\d.]+%$/.test(wide))
		out.push(`width: ${between(Number.parseFloat(wide), 1, 100)}%`);
	else if (tag === "table" && (pixels(wide) ?? 0) >= 400)
		// As wide as a page was: the sums at its right edge stay there.
		out.push("width: 100%");
	return out.join("; ");
}

/** The only style that may pass the last check: what `quiet` writes. None
 * of it can name an address, or move an element out of its place. */
const QUIET =
	/^(?:(?:text-(?:align|transform|decoration)|font-(?:weight|style|size|family)|vertical-align|list-style-type|display|flex-wrap|gap|justify-content|white-space|color|background-color|width|(?:margin|padding|border)-(?:top|right|bottom|left)): (?:[a-z-]+|[\d.]+(?:px|em|%)?|2px 14px|var\(--mono\)|(?:[\d.]+px solid )?rgb\(\d+, \d+, \d+\))(?:; |$))+$/;

// ---------- the page ----------

const DATA_PICTURE =
	/^data:(image\/(?:png|jpe?g|gif|webp|bmp|avif|svg\+xml|x-icon))((?:;[\w=-]+)*),([\s\S]*)$/i;

function readDataPicture(src: string): Picture | undefined {
	const found = DATA_PICTURE.exec(src.trim());
	if (!found) return undefined;
	try {
		const text = decodeURIComponent(found[3]);
		const bytes = /;base64/i.test(found[2])
			? Uint8Array.from(atob(text.replace(/\s/g, "")), (c) => c.charCodeAt(0))
			: new TextEncoder().encode(text);
		return { type: found[1].toLowerCase(), bytes };
	} catch {
		return undefined;
	}
}

/** A picture one or two dots wide is not there to be seen: it tells the
 * sender that the mail was opened. */
const isDot = (img: Element) =>
	["width", "height"].some((side) => {
		const size = img.getAttribute(side)?.trim();
		return !!size && /^[0-2](px)?$/.test(size);
	}) ||
	/(?:^|;)\s*(?:width|height)\s*:\s*[0-2](?:px)?\s*(?:;|$)/i.test(
		img.getAttribute("style") ?? "",
	);

const FONT_SIZES = [0.75, 0.85, 1, 1.15, 1.5, 2, 2.2];

/** What the old attributes say, as the style that means the same. */
function readAttributes(el: Element, style: Style) {
	const set = (name: string, value: string | null) => {
		if (value && !style.has(name)) style.set(name, { value, rank: -1 });
	};
	set("background-color", el.getAttribute("bgcolor"));
	if (el.localName === "font") {
		set("color", el.getAttribute("color"));
		set("font-family", el.getAttribute("face"));
		const size = el.getAttribute("size") ?? "";
		const step = /^[+-]/.test(size) ? 3 + Number(size) : Number(size);
		if (size && step >= 1)
			set("font-size", `${FONT_SIZES[Math.min(7, step) - 1]}em`);
	}
	const width = el.getAttribute("width") ?? "";
	if (/^\d+(%|px)?$/.test(width))
		set("width", /\d$/.test(width) ? `${width}px` : width);
}

/** Tables are as often a way to lay a page out as a table of something.
 * Only the second kind gets room and lines of its own. */
function tableKind(table: Element): "data" | "lines" | "" {
	if (/^(presentation|none)$/.test(table.getAttribute("role") ?? "")) return "";
	if (table.querySelector("table")) return "";
	const rows = [...table.querySelectorAll("tr")];
	if (!rows.some((row) => row.children.length > 1)) return "";
	const border = table.getAttribute("border");
	return table.querySelector("th") || (border !== null && border !== "0")
		? "lines"
		: "data";
}

/** Without what a browser that runs scripts never shows. Taken out of the
 * text, as such a browser does: read as elements, one left open inside
 * would take the rest of the page with it. */
function dropNoscript(source: string): string {
	const open = /<noscript\b/gi;
	const close = /<\/noscript\s*>/gi;
	let out = "";
	let from = 0;
	for (let m = open.exec(source); m; m = open.exec(source)) {
		close.lastIndex = m.index;
		const end = close.exec(source);
		if (!end) break;
		out += source.slice(from, m.index);
		from = close.lastIndex;
		open.lastIndex = from;
	}
	return out + source.slice(from);
}

/**
 * Clean a page. `prefix` starts every id in it, so that no two documents,
 * nor the app, share one. `find` gives a picture the page points at, when
 * it came with it (an email's "cid:...", a page saved in one file).
 */
export function cleanPage(
	written: string,
	{
		prefix,
		find,
		mail = false,
	}: {
		prefix: string;
		find?: (ref: string) => Picture | undefined;
		mail?: boolean;
	},
): WebPage {
	const source = dropNoscript(written);
	const parser = new DOMParser();
	// Written as XML, a page may close a script with "/>", and read as HTML
	// that one is never closed.
	const strict = /^\s*(?:\uFEFF)?<\?xml/.test(source)
		? parser.parseFromString(source, "application/xhtml+xml")
		: null;
	const doc =
		strict?.body && !strict.getElementsByTagName("parsererror").length
			? strict
			: parser.parseFromString(source, "text/html");
	const title = doc.title.trim();
	const { body } = doc;
	const styles = readStyles(doc);
	for (const el of doc.querySelectorAll(GONE)) el.remove();

	let base = "";
	try {
		const said = /<base\s[^>]*href\s*=\s*["']?([^"'\s>]+)/i.exec(source)?.[1];
		if (said) base = new URL(said).href;
	} catch {
		// No address to go by.
	}

	const pictures: Picture[] = [];
	const numbers = new Map<string, number>();
	let missing = false;
	/** A picture's number, or its words in its place. */
	const picture = (img: Element) => {
		const src = img.getAttribute("src") ?? "";
		let n = numbers.get(src);
		if (n === undefined && src) {
			const found = /^data:/i.test(src) ? readDataPicture(src) : find?.(src);
			// Its bytes say what it is: many senders do not.
			const type = found && sniffImageType(found.bytes);
			if (found && type) {
				n = pictures.push({ type, bytes: found.bytes }) - 1;
				numbers.set(src, n);
			}
		}
		if (n !== undefined) {
			img.setAttribute("data-pw-src", String(n));
			return;
		}
		if (src && !/^data:/i.test(src) && !isDot(img)) missing = true;
		const words = isDot(img) ? "" : (img.getAttribute("alt") ?? "").trim();
		img.replaceWith(doc.createTextNode(words));
	};

	for (const el of Array.from(body.querySelectorAll("*"))) {
		// Inside something that was taken out.
		if (!body.contains(el)) continue;
		const style = styles.get(el) ?? new Map();
		const tag = el.localName;
		const hidden =
			style.get("display")?.value === "none" ||
			// Words for the list of emails, not for the email.
			(mail && /^0(px)?$/.test(style.get("max-height")?.value ?? ""));
		if (hidden) {
			el.remove();
			continue;
		}
		if (tag === "img") {
			picture(el);
			if (!el.isConnected) continue;
			const px = pixels(style.get("width")?.value ?? "");
			if (px && px > 2) {
				el.setAttribute("width", String(Math.round(px)));
				el.removeAttribute("height");
			}
			for (const side of ["width", "height"])
				if (!/^\d+$/.test(el.getAttribute(side) ?? ""))
					el.removeAttribute(side);
		} else {
			readAttributes(el, style);
			el.removeAttribute("width");
			el.removeAttribute("height");
		}
		if (tag === "table") {
			const kind = tableKind(el);
			el.removeAttribute("data-pw-table");
			if (kind) {
				// One wider than the screen moves sideways by itself.
				const box = doc.createElement("div");
				box.setAttribute("data-pw-table", "box");
				el.replaceWith(box);
				box.append(el);
				el.setAttribute("data-pw-table", kind);
			}
		}
		const direction = style.get("direction")?.value;
		if (/^(rtl|ltr)$/.test(direction ?? ""))
			el.setAttribute("dir", direction as string);
		const written = quiet(style, tag);
		if (written) el.setAttribute("style", written);
		else el.removeAttribute("style");

		const id =
			el.getAttribute("id") ?? (tag === "a" && el.getAttribute("name"));
		if (id) el.setAttribute("id", prefix + id);
		if (tag === "a") {
			let href = (el.getAttribute("href") ?? "").trim();
			if (href.startsWith("#") && href.length > 1) {
				try {
					href = `#${prefix}${decodeURIComponent(href.slice(1))}`;
				} catch {
					href = "";
				}
			} else if (base && href && !/^[a-z][a-z0-9+.-]*:/i.test(href)) {
				try {
					href = new URL(href, base).href;
				} catch {
					href = "";
				}
			}
			if (href) el.setAttribute("href", href);
			else el.removeAttribute("href");
		}
	}

	const dir =
		body.getAttribute("dir") ?? doc.documentElement.getAttribute("dir");
	// Written out as HTML, whatever it was read as: as XML an empty cell
	// would be "<td/>", which opens one and never closes it.
	const sheet = document.implementation.createHTMLDocument("");
	sheet.body.append(...Array.from(sheet.importNode(body, true).childNodes));
	const html = sanitize(sheet.body.innerHTML, prefix);
	return {
		html,
		title,
		lang: doc.documentElement.getAttribute("lang") || undefined,
		dir: dir === "rtl" || dir === "ltr" ? dir : undefined,
		pictures,
		missing,
		empty: !body.textContent?.trim() && !pictures.length,
	};
}

/** The last word on what reaches the app, whatever came before it. */
function sanitize(html: string, prefix: string): string {
	DOMPurify.addHook("uponSanitizeAttribute", (_node, data) => {
		const { attrName, attrValue } = data;
		if (
			(attrName === "style" && !QUIET.test(attrValue)) ||
			(attrName === "id" && !attrValue.startsWith(prefix)) ||
			(attrName === "href" && !/^(#|https?:|mailto:|tel:)/i.test(attrValue)) ||
			(attrName === "data-pw-src" && !/^\d+$/.test(attrValue))
		)
			data.keepAttr = false;
	});
	try {
		return DOMPurify.sanitize(html, {
			ALLOWED_TAGS: TAGS,
			ALLOWED_ATTR: ATTRIBUTES,
			ALLOW_DATA_ATTR: false,
			ALLOW_ARIA_ATTR: false,
			// Ids are ours already, each with the document's prefix.
			SANITIZE_DOM: false,
		});
	} finally {
		DOMPurify.removeHook("uponSanitizeAttribute");
	}
}
