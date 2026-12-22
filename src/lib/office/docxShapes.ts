/**
 * Text boxes, shapes, charts and diagrams in a Word file.
 *
 * docx-preview draws a picture and nothing else a drawing can hold: the
 * words in a text box were simply missing (a letterhead, a résumé's side
 * column, a form's instructions). Here each such drawing is read from
 * the file (DrawingML, or the older VML), and its place in the text is
 * marked. The marks come through the library's reading, and are then
 * exchanged for boxes it draws like any other run (docxRender.ts), with
 * the paragraphs inside read by the library itself.
 */
import { path, kid, kids, relId } from "@/lib/pptx/xml";
import { W } from "./docxRepair";

const V = "urn:schemas-microsoft-com:vml";
const EMU = 12700;
/** A file can name any number of shapes; a page holds only so many. */
const MAX_SHAPES = 2000;

/** One thing drawn in a box. Its place is a share of the box, 0 to 1. */
export interface Leaf {
	x: number;
	y: number;
	w: number;
	h: number;
	fill?: string;
	line?: string;
	round?: string;
	ink?: string;
	/** The paragraphs of a Word text box (w:txbxContent). */
	text?: Element;
	/** The lines of a diagram's shape, with their size in points. */
	lines?: Array<{ text: string; size?: number; align?: string }>;
	/** Text drawn across the page behind the words: DRAFT. */
	watermark?: string;
	image?: string;
	chart?: string;
	/** The relation that holds a SmartArt diagram's data. */
	diagram?: string;
	/** Read, but nothing here can draw it: it is said so. */
	unknown?: boolean;
	padding?: string;
	middle?: "center" | "flex-end";
	turned?: number;
	vertical?: boolean;
}

export interface Shape {
	/** In points; 0 when the file gives none. */
	w: number;
	h: number;
	place: Record<string, string>;
	inline: boolean;
	leaves: Leaf[];
}

export type Theme = Record<string, string>;

const pt = (n: number) => `${Math.round(n * 100) / 100}pt`;
const num = (v: string | null | undefined) => {
	const n = Number(v);
	return Number.isFinite(n) ? n : 0;
};
const deep = (el: Element, name: string) =>
	el.getElementsByTagNameNS("*", name)[0] as Element | undefined;

// ---------- Colours ----------

const ALIAS: Record<string, string> = {
	tx1: "dk1",
	bg1: "lt1",
	tx2: "dk2",
	bg2: "lt2",
};
const hex6 = /^[0-9a-f]{6}$/i;

/** The colour a fill or line names, with the theme's shades of it. */
export function dmlColor(
	holder: Element | null | undefined,
	theme: Theme,
): string | undefined {
	const el = Array.from(holder?.children ?? []).find((c) =>
		/Clr$/.test(c.localName),
	);
	if (!el) return undefined;
	const val = el.getAttribute("val") ?? "";
	const base =
		el.localName === "srgbClr"
			? val
			: el.localName === "sysClr"
				? el.getAttribute("lastClr")
				: el.localName === "schemeClr"
					? theme[ALIAS[val] ?? val]
					: null;
	if (!base || !hex6.test(base))
		return el.localName === "prstClr" && /^[a-z]+$/i.test(val)
			? val.toLowerCase()
			: undefined;
	let rgb = [0, 2, 4].map((i) => Number.parseInt(base.slice(i, i + 2), 16));
	const change = (name: string) => {
		const c = kid(el, name);
		return c ? num(c.getAttribute("val")) / 100_000 : null;
	};
	const [mod, off] = [change("lumMod"), change("lumOff")];
	// Mixing toward white by the offset is what a lighter tint of the
	// theme (lumMod 20, lumOff 80) comes to.
	if (mod !== null || off !== null)
		rgb = rgb.map((c) => c * (mod ?? 1) + 255 * (off ?? 0));
	const shade = change("shade");
	if (shade !== null) rgb = rgb.map((c) => c * shade);
	const tint = change("tint");
	if (tint !== null) rgb = rgb.map((c) => c * tint + 255 * (1 - tint));
	const parts = rgb.map((c) => Math.max(0, Math.min(255, Math.round(c))));
	const alpha = change("alpha");
	return alpha !== null && alpha < 1
		? `rgba(${parts.join(", ")}, ${alpha})`
		: `#${parts.map((c) => c.toString(16).padStart(2, "0")).join("")}`;
}

/** A gradient by its first colour: near enough to read text on. */
const fillOf = (props: Element | null, theme: Theme) =>
	dmlColor(kid(props, "solidFill"), theme) ??
	dmlColor(path(props, "gradFill", "gsLst", "gs"), theme);

// ---------- DrawingML ----------

type Rect = { x: number; y: number; w: number; h: number };
type Map2 = (r: Rect) => Rect;

const rectOf = (xfrm: Element | null, off = "off", ext = "ext"): Rect | null =>
	xfrm && kid(xfrm, ext)
		? {
				x: num(kid(xfrm, off)?.getAttribute("x")),
				y: num(kid(xfrm, off)?.getAttribute("y")),
				w: num(kid(xfrm, ext)?.getAttribute("cx")),
				h: num(kid(xfrm, ext)?.getAttribute("cy")),
			}
		: null;

/** Drawn without words, these are what they look like; any other shape
 * without words (an arrow, a callout) would be wrong as a plain box. */
const BOXES = /^(rect|roundRect|ellipse|flowChartProcess|round\w*Rect)$/;
const LINES = /^(line|straightConnector1)$/;

function shapeLeaf(el: Element, at: Rect, theme: Theme): Leaf | null {
	const props = kid(el, "spPr");
	const style = kid(el, "style");
	const geometry = kid(props, "prstGeom")?.getAttribute("prst") ?? "";
	const text = path(el, "txbx", "txbxContent") ?? undefined;
	const body = kid(el, "txBody");
	const lines = kids(body, "p")
		.map((p) => ({
			text: Array.from(p.getElementsByTagNameNS("*", "t"))
				.map((t) => t.textContent ?? "")
				.join(""),
			size: num(deep(p, "rPr")?.getAttribute("sz")) / 100 || undefined,
			align: kid(p, "pPr")?.getAttribute("algn") === "l" ? "left" : "center",
		}))
		.filter((l) => l.text.trim());
	const worded = !!text || lines.length > 0;
	const ln = kid(props, "ln");
	const lineRef = kid(style, "lnRef");
	const lineColor = kid(ln, "noFill")
		? undefined
		: (dmlColor(kid(ln, "solidFill"), theme) ??
			(num(lineRef?.getAttribute("idx")) > 0
				? dmlColor(lineRef, theme)
				: undefined));
	const line =
		lineColor &&
		`${pt(Math.max(0.5, num(ln?.getAttribute("w")) / EMU || 0.75))} solid ${lineColor}`;
	if (LINES.test(geometry) && !worded) {
		// Straight across or straight down; a slanted one is left out.
		if (!line || (at.w > 0.02 && at.h > 0.02 && at.w < 1 && at.h < 1))
			return null;
		return { ...at, line, round: "line" };
	}
	const fillRef = kid(style, "fillRef");
	const fill = kid(props, "noFill")
		? undefined
		: (fillOf(props, theme) ??
			(num(fillRef?.getAttribute("idx")) > 0
				? dmlColor(fillRef, theme)
				: undefined));
	if (!worded && (!BOXES.test(geometry) || !(fill || line))) return null;
	const set = kid(el, "bodyPr") ?? kid(body, "bodyPr");
	const inset = (name: string, usual: number) =>
		pt((set?.hasAttribute(name) ? num(set.getAttribute(name)) : usual) / EMU);
	const anchor = set?.getAttribute("anchor");
	return {
		...at,
		fill,
		line,
		round:
			geometry === "ellipse"
				? "50%"
				: /^round/.test(geometry)
					? "8pt"
					: undefined,
		ink: dmlColor(kid(style, "fontRef"), theme),
		text,
		lines: lines.length ? lines : undefined,
		padding: worded
			? `${inset("tIns", 45720)} ${inset("rIns", 91440)} ${inset("bIns", 45720)} ${inset("lIns", 91440)}`
			: undefined,
		middle:
			anchor === "ctr" || (lines.length && !anchor)
				? "center"
				: anchor === "b"
					? "flex-end"
					: undefined,
		turned: num(kid(props, "xfrm")?.getAttribute("rot")) / 60_000 || undefined,
		vertical: /^(vert|vert270|eaVert)$/.test(set?.getAttribute("vert") ?? ""),
	};
}

/** What a drawing (or a group in it) holds, each with its share of the
 * whole. `frame` turns a child's own coordinates into that share. */
function collect(
	parent: Element,
	frame: Map2,
	theme: Theme,
	out: Leaf[],
	depth = 0,
) {
	if (depth > 8) return;
	for (const el of Array.from(parent.children)) {
		if (out.length >= MAX_SHAPES) return;
		const name = el.localName;
		if (name === "wgp" || name === "grpSp") {
			const xfrm = path(el, "grpSpPr", "xfrm");
			const outer = rectOf(xfrm);
			const inner = rectOf(xfrm, "chOff", "chExt");
			const inside: Map2 =
				outer && inner?.w && inner.h
					? (r) =>
							frame({
								x: outer.x + ((r.x - inner.x) * outer.w) / inner.w,
								y: outer.y + ((r.y - inner.y) * outer.h) / inner.h,
								w: (r.w * outer.w) / inner.w,
								h: (r.h * outer.h) / inner.h,
							})
					: frame;
			collect(el, inside, theme, out, depth + 1);
		} else if (name === "wsp" || name === "sp" || name === "cxnSp") {
			const own = rectOf(path(el, "spPr", "xfrm"));
			const leaf = shapeLeaf(
				el,
				own ? frame(own) : { x: 0, y: 0, w: 1, h: 1 },
				theme,
			);
			if (leaf) out.push(leaf);
		} else if (name === "pic") {
			const own = rectOf(path(el, "spPr", "xfrm"));
			const image = relId(path(el, "blipFill", "blip"), "embed");
			if (image)
				out.push({
					...(own ? frame(own) : { x: 0, y: 0, w: 1, h: 1 }),
					image,
				});
		} else if (name === "chart" && relId(el, "id")) {
			out.push({
				x: 0,
				y: 0,
				w: 1,
				h: 1,
				// (A chart of the newer kinds is another namespace.)
				...(/drawingml\/2006\/chart$/.test(el.namespaceURI ?? "")
					? { chart: relId(el, "id") ?? undefined }
					: { unknown: true }),
			});
		} else if (name === "relIds") {
			out.push({
				x: 0,
				y: 0,
				w: 1,
				h: 1,
				diagram: relId(el, "dm") ?? undefined,
			});
		} else if (name === "wpc" || name === "spTree" || name === "graphicFrame")
			collect(el, frame, theme, out, depth + 1);
	}
}

/** The shapes of a SmartArt diagram, as the file last drew them. */
export function diagramLeaves(
	root: Element,
	w: number,
	h: number,
	theme: Theme,
): Leaf[] {
	const out: Leaf[] = [];
	const [cx, cy] = [Math.max(1, w * EMU), Math.max(1, h * EMU)];
	collect(
		root,
		(r) => ({ x: r.x / cx, y: r.y / cy, w: r.w / cx, h: r.h / cy }),
		theme,
		out,
	);
	return out;
}

/** Whether a drawing is fixed to a page that can be told: Word marks
 * where its pages ended, other writers do not. */
export interface Where {
	/** False in Reading view, which has no paper to place things on. */
	paper: boolean;
	pagesKnown: boolean;
}

/** Without paper, a box set beside the text comes before it instead. */
const ON_ITS_OWN = { display: "block", margin: "6pt 0" };

/** Where an anchored drawing goes, as styles. Text runs round a box in
 * Word; here it floats to the side it is nearer. One over or under the
 * text keeps its own place. */
function anchorPlace(anchor: Element, w: number, where: Where) {
	const place: Record<string, string> = {};
	const horizontal = kid(anchor, "positionH");
	const vertical = kid(anchor, "positionV");
	const side = kid(horizontal, "align")?.textContent?.trim();
	const x = num(kid(horizontal, "posOffset")?.textContent) / EMU;
	const y = num(kid(vertical, "posOffset")?.textContent) / EMU;
	const wrap = Array.from(anchor.children).find((c) =>
		c.localName.startsWith("wrap"),
	)?.localName;
	const fromH = horizontal?.getAttribute("relativeFrom") ?? "column";
	const fromV = vertical?.getAttribute("relativeFrom") ?? "paragraph";
	if (wrap === "wrapTopAndBottom") {
		place.display = "block";
		place.margin =
			side === "center"
				? "4pt auto"
				: side === "right"
					? "4pt 0 4pt auto"
					: `4pt 0 4pt ${pt(Math.max(0, x))}`;
		return place;
	}
	if (wrap && wrap !== "wrapNone") {
		place.display = "block";
		if (side === "center") place.margin = "4pt auto";
		else {
			// Which half of a usual page (6.5 inches of text) it lies in.
			const inset = fromH === "page" ? 72 : 0;
			const right =
				side === "right" || side === "outside" || x - inset + w / 2 > 234;
			place.float = right ? "right" : "left";
			place.margin = right ? "4pt 0 4pt 9pt" : "4pt 9pt 4pt 0";
		}
		return place;
	}
	place.display = "block";
	place.position = "absolute";
	place["z-index"] =
		anchor.getAttribute("behindDoc") === "1" ||
		anchor.getAttribute("behindDoc") === "true"
			? "-1"
			: "1";
	const left = "var(--pw-left, 72pt)";
	const right = "var(--pw-right, 72pt)";
	const edge = fromH === "page";
	if (side === "center")
		place.left = edge
			? `calc(50% - ${pt(w / 2)})`
			: `calc(${left} + (100% - ${left} - ${right}) / 2 - ${pt(w / 2)})`;
	else if (side === "right" || side === "outside")
		place.right = edge ? "0" : right;
	else if (side) place.left = edge ? "0" : left;
	else if (edge) place.left = pt(x);
	else if (/argin$/.test(fromH)) place.left = `calc(${left} + ${pt(x)})`;
	else place["margin-left"] = pt(x);
	const top = "var(--pw-top, 72pt)";
	const upright = kid(vertical, "align")?.textContent?.trim();
	const ofPage = fromV === "page" || /argin$/i.test(fromV);
	if (!ofPage) place["margin-top"] = pt(y);
	else if (where.pagesKnown) {
		if (upright === "bottom") place.bottom = fromV === "page" ? "0" : top;
		else if (upright === "center") {
			place.top = "50%";
			place.transform = "translateY(-50%)";
		} else place.top = fromV === "page" ? pt(y) : `calc(${top} + ${pt(y)})`;
	}
	return place;
}

function drawingShape(
	drawing: Element,
	theme: Theme,
	where: Where,
): Shape | null {
	const holder = kid(drawing, "inline") ?? kid(drawing, "anchor");
	const data = path(holder, "graphic", "graphicData");
	if (!holder || !data) return null;
	// A picture by itself is what the library does draw.
	if (kid(data, "pic")) return null;
	const cx = num(kid(holder, "extent")?.getAttribute("cx"));
	const cy = num(kid(holder, "extent")?.getAttribute("cy"));
	const leaves: Leaf[] = [];
	// One shape fills its box; a group's own frame says how it does.
	const group = path(data, "wgp", "grpSpPr", "xfrm");
	const whole = rectOf(group) ?? { x: 0, y: 0, w: cx, h: cy };
	const single = !!kid(data, "wsp");
	collect(
		data,
		single
			? () => ({ x: 0, y: 0, w: 1, h: 1 })
			: (r) => ({
					x: (r.x - whole.x) / (whole.w || 1),
					y: (r.y - whole.y) / (whole.h || 1),
					w: r.w / (whole.w || 1),
					h: r.h / (whole.h || 1),
				}),
		theme,
		leaves,
	);
	if (!leaves.length) return null;
	const inline = holder.localName === "inline";
	const w = cx / EMU;
	return {
		w,
		h: cy / EMU,
		inline,
		place: inline
			? {}
			: where.paper
				? anchorPlace(holder, w, where)
				: { ...ON_ITS_OWN },
		leaves,
	};
}

// ---------- VML (the older drawings, and what Word falls back on) ----------

const UNIT: Record<string, number> = {
	pt: 1,
	px: 0.75,
	in: 72,
	cm: 72 / 2.54,
	mm: 72 / 25.4,
	pc: 12,
};
/** A VML length in points. */
function length(value: string | undefined, plain = 0.75): number {
	const m = /^\s*(-?[\d.]+)\s*(pt|px|in|cm|mm|pc)?\s*$/i.exec(value ?? "");
	return m ? num(m[1]) * (m[2] ? UNIT[m[2].toLowerCase()] : plain) : 0;
}
function styleOf(el: Element): Record<string, string> {
	const out: Record<string, string> = {};
	for (const part of (el.getAttribute("style") ?? "").split(";")) {
		const colon = part.indexOf(":");
		if (colon > 0)
			out[part.slice(0, colon).trim().toLowerCase()] = part
				.slice(colon + 1)
				.trim();
	}
	return out;
}
/** "#fff2cc", "silver", "#4472c4 [3204]"; nothing else is let by. */
const vmlColor = (value: string | null) =>
	/^(#[0-9a-f]{3}(?:[0-9a-f]{3})?|[a-z]+)\b/i.exec(value?.trim() ?? "")?.[1];
const isOff = (value: string | null) => /^(f|false|0)$/i.test(value ?? "");

function vmlLeaf(el: Element, at: Rect): Leaf | null {
	const words = kid(el, "textpath");
	const said = words?.getAttribute("string")?.trim();
	const fill = isOff(el.getAttribute("filled"))
		? undefined
		: vmlColor(el.getAttribute("fillcolor"));
	const turned = num(styleOf(el).rotation) || undefined;
	if (said) return { ...at, watermark: said, ink: fill ?? "silver", turned };
	const image = relId(kid(el, "imagedata"), "id");
	if (image) return { ...at, image };
	const box = kid(el, "textbox");
	const text = kid(box, "txbxContent") ?? undefined;
	const line = isOff(el.getAttribute("stroked"))
		? undefined
		: `${pt(length(el.getAttribute("strokeweight") ?? "", 1) || 0.75)} solid ${vmlColor(el.getAttribute("strokecolor")) ?? "black"}`;
	if (!text && !(fill && /^(rect|roundrect|oval)$/.test(el.localName)))
		return null;
	const inset = (box?.getAttribute("inset") ?? "").split(",");
	const side = (i: number, usual: number) =>
		pt(inset[i]?.trim() ? length(inset[i]) : usual);
	return {
		...at,
		// (A text box is white unless it says it is clear.)
		fill,
		line,
		round:
			el.localName === "oval"
				? "50%"
				: el.localName === "roundrect"
					? "8pt"
					: undefined,
		text,
		padding: text
			? `${side(1, 3.6)} ${side(2, 7.2)} ${side(3, 3.6)} ${side(0, 7.2)}`
			: undefined,
	};
}

function vmlCollect(parent: Element, frame: Map2, out: Leaf[], depth = 0) {
	if (depth > 8) return;
	for (const el of Array.from(parent.children)) {
		if (el.namespaceURI !== V || out.length >= MAX_SHAPES) continue;
		if (/^(shapetype|formulas|path|lock)$/.test(el.localName)) continue;
		const css = styleOf(el);
		const at = frame({
			x: num(css.left),
			y: num(css.top),
			w: num(css.width),
			h: num(css.height),
		});
		if (el.localName === "group") {
			const [w, h] = (el.getAttribute("coordsize") ?? "1000,1000")
				.split(",")
				.map(num);
			const [x, y] = (el.getAttribute("coordorigin") ?? "0,0")
				.split(",")
				.map(num);
			vmlCollect(
				el,
				(r) => ({
					x: at.x + ((r.x - x) / (w || 1)) * at.w,
					y: at.y + ((r.y - (y || 0)) / (h || 1)) * at.h,
					w: (r.w / (w || 1)) * at.w,
					h: (r.h / (h || 1)) * at.h,
				}),
				out,
				depth + 1,
			);
		} else {
			const leaf = vmlLeaf(el, at);
			if (leaf) out.push(leaf);
		}
	}
}

function vmlShape(pict: Element, where: Where): Shape | null {
	const first = Array.from(pict.children).find(
		(c) => c.namespaceURI === V && c.localName !== "shapetype",
	);
	if (!first) return null;
	const css = styleOf(first);
	const w = length(css.width);
	const h = length(css.height);
	// A ruled line across the text (Insert, Horizontal line).
	if (
		Array.from(first.attributes).some(
			(a) => a.localName === "hr" && !isOff(a.value),
		)
	)
		return {
			w: 0,
			h: 0,
			inline: false,
			place: {
				display: "block",
				margin: "3pt 0",
				"border-top": `${pt(Math.max(0.75, h))} solid ${vmlColor(first.getAttribute("fillcolor")) ?? "#a0a0a0"}`,
			},
			leaves: [],
		};
	const leaves: Leaf[] = [];
	const own = first.localName === "group" ? first : null;
	if (own) vmlCollect(pict, () => ({ x: 0, y: 0, w: 1, h: 1 }), leaves);
	else {
		const leaf = vmlLeaf(first, { x: 0, y: 0, w: 1, h: 1 });
		if (leaf) leaves.push(leaf);
	}
	if (!leaves.length) return null;
	const place: Record<string, string> = {};
	const inline = css.position !== "absolute";
	const mark = leaves[0].watermark;
	if (mark) {
		if (!where.paper) return null;
	} else if (!inline && !where.paper) Object.assign(place, ON_ITS_OWN);
	else if (!inline) {
		const x = length(css["margin-left"]);
		place.display = "block";
		const side = css["mso-position-horizontal"];
		const right = side === "right" || x + w / 2 > 234;
		if (side === "center") place.margin = "4pt auto";
		else {
			place.float = right ? "right" : "left";
			place.margin = right ? "4pt 0 4pt 9pt" : "4pt 9pt 4pt 0";
		}
	}
	return { w, h, inline, place, leaves };
}

// ---------- Marking them in the text ----------

const MARK = "pw-shape-";

/** The number of the shape a parsed VML element stands for, or -1. */
export function shapeMark(style: unknown): number {
	return typeof style === "string" && style.startsWith(MARK)
		? Number(style.slice(MARK.length))
		: -1;
}

/** Takes every drawing docx-preview cannot draw out of `root`, adds it
 * to `shapes` and leaves a mark the reader keeps. Returns how many. */
export function markShapes(
	root: Element,
	shapes: Shape[],
	theme: Theme,
	where: Where,
): number {
	let marked = 0;
	const found = Array.from(root.getElementsByTagNameNS("*", "*")).filter(
		(el) =>
			/^(AlternateContent|drawing|pict|object)$/.test(el.localName) &&
			// (What an AlternateContent holds is judged with it.)
			!/^(Choice|Fallback)$/.test(el.parentElement?.localName ?? ""),
	);
	for (const el of found) {
		if (shapes.length >= MAX_SHAPES) break;
		if (el.parentElement?.localName !== "r") continue;
		let shape: Shape | null = null;
		if (el.localName === "drawing") shape = drawingShape(el, theme, where);
		else if (el.localName !== "AlternateContent") shape = vmlShape(el, where);
		else {
			const drawing = path(el, "Choice", "drawing");
			const older = path(el, "Fallback", "pict");
			shape =
				(drawing && drawingShape(drawing, theme, where)) ??
				(older && vmlShape(older, where));
		}
		if (!shape) continue;
		const doc = el.ownerDocument;
		const pict = doc.createElementNS(W, "w:pict");
		const mark = doc.createElementNS(V, "v:rect");
		mark.setAttribute("style", `${MARK}${shapes.length}`);
		pict.append(mark);
		shapes.push(shape);
		marked++;
		const paragraph = el.parentElement.parentElement;
		if (!shape.inline && paragraph?.localName === "p") {
			// Beside the paragraph it is anchored to, from its first line,
			// wherever in the text its anchor was typed.
			const run = doc.createElementNS(W, "w:r");
			run.append(pict);
			const props = kid(paragraph, "pPr");
			if (props) props.after(run);
			else paragraph.prepend(run);
			el.remove();
		} else el.replaceWith(pict);
	}
	return marked;
}

/** Whether Word left marks of where its pages ended. */
export const knowsPages = (root: Element) =>
	root.getElementsByTagNameNS(W, "lastRenderedPageBreak").length > 0 ||
	Array.from(root.getElementsByTagNameNS(W, "p")).length < 40;
