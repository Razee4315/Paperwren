/**
 * Text boxes and shapes on an Excel sheet, read from the XML the parse
 * worker hands on (sheetStyles.ts). A box gives its words, its fill and
 * its line; the outline of a named shape is the slides' own
 * (pptx/presets.ts), and the colours are read as in a Word drawing.
 */

import { type Theme, dmlColor } from "./office/docxShapes";
import { path, kid, kids, relId, xmlBool } from "./pptx/xml";

const PX = 9525;
/** A group can hold any number of shapes. */
const MAX_SHAPES = 500;

export interface ShapeRun {
	text: string;
	font?: string;
	/** In px. */
	size: number;
	bold?: boolean;
	italic?: boolean;
	underline?: boolean;
	strike?: boolean;
	color?: string;
}

export interface ShapePara {
	align?: "left" | "center" | "right" | "justify";
	bullet?: string;
	runs: ShapeRun[];
}

/** One shape, its place a share (0 to 1) of the room the whole takes. */
export interface SheetShape {
	x: number;
	y: number;
	w: number;
	h: number;
	/** The outline's name ("rect") and how its handles are set. */
	geometry: string;
	handles: Record<string, number>;
	turned?: number;
	flipH?: boolean;
	flipV?: boolean;
	fill?: string;
	line?: { color: string; width: number; dash?: boolean };
	/** Index into the workbook's media. */
	image?: number;
	paras: ShapePara[];
	/** Where the words stand in the box, and the room round them in px:
	 * top, right, bottom, left. */
	stand: "start" | "center" | "end";
	inset: [number, number, number, number];
	wrap: boolean;
	/** The words as a whole stand in the middle, whatever way they align. */
	middle?: boolean;
	upright?: boolean;
}

const num = (el: Element | null, name: string, usual = 0) => {
	const n = Number(el?.getAttribute(name) ?? Number.NaN);
	return Number.isFinite(n) ? n : usual;
};

/** The workbook's theme ("rrggbb", paper first) by the names a drawing
 * uses. */
const namedTheme = (theme: string[]): Theme =>
	Object.fromEntries(
		["lt1", "dk1", "lt2", "dk2"]
			.concat([1, 2, 3, 4, 5, 6].map((n) => `accent${n}`))
			.map((name, i) => [name, theme[i] ?? ""]),
	);

/** A gradient by its first colour and a pattern by its ground: near
 * enough to read the words on. */
const fillOf = (props: Element | null, theme: Theme) =>
	dmlColor(kid(props, "solidFill"), theme) ??
	dmlColor(path(props, "gradFill", "gsLst", "gs"), theme) ??
	dmlColor(path(props, "pattFill", "bgClr"), theme);

const ALIGN: Record<string, ShapePara["align"]> = {
	l: "left",
	ctr: "center",
	r: "right",
	just: "justify",
	dist: "justify",
};

function readParas(
	body: Element | null,
	ink: string | undefined,
	theme: Theme,
): ShapePara[] {
	let counted = 0;
	return kids(body, "p").map((p) => {
		const set = kid(p, "pPr");
		const numbered = kid(set, "buAutoNum");
		counted = numbered ? counted + 1 : 0;
		const runs: ShapeRun[] = [];
		for (const el of Array.from(p.children)) {
			const name = el.localName;
			if (name !== "r" && name !== "fld" && name !== "br") continue;
			const look = kid(el, "rPr");
			const font = kid(look, "latin")?.getAttribute("typeface");
			const line = look?.getAttribute("strike");
			const under = look?.getAttribute("u");
			runs.push({
				text: name === "br" ? "\n" : (kid(el, "t")?.textContent ?? ""),
				font: font && !font.startsWith("+") ? font : undefined,
				size: (num(look, "sz", 1100) / 100) * (96 / 72),
				bold: xmlBool(look?.getAttribute("b")) || undefined,
				italic: xmlBool(look?.getAttribute("i")) || undefined,
				underline: (!!under && under !== "none") || undefined,
				strike: (!!line && line !== "noStrike") || undefined,
				color: dmlColor(kid(look, "solidFill"), theme) ?? ink,
			});
		}
		return {
			align: ALIGN[set?.getAttribute("algn") ?? ""],
			bullet: kid(set, "buChar")
				? "•"
				: numbered
					? `${counted + num(numbered, "startAt", 1) - 1}.`
					: undefined,
			runs,
		};
	});
}

type Rect = Pick<SheetShape, "x" | "y" | "w" | "h">;

const rectOf = (xfrm: Element | null, off = "off", ext = "ext"): Rect => ({
	x: num(kid(xfrm, off), "x"),
	y: num(kid(xfrm, off), "y"),
	w: num(kid(xfrm, ext), "cx"),
	h: num(kid(xfrm, ext), "cy"),
});

function readShape(el: Element, at: Rect, theme: Theme): SheetShape | null {
	const props = kid(el, "spPr");
	const style = kid(el, "style");
	const xfrm = kid(props, "xfrm");
	const named = kid(props, "prstGeom");
	const handles: Record<string, number> = {};
	for (const guide of kids(kid(named, "avLst"), "gd")) {
		const value = /^val (-?\d+)$/.exec(guide.getAttribute("fmla") ?? "")?.[1];
		if (value) handles[guide.getAttribute("name") ?? ""] = Number(value);
	}
	/** What the shape's ready-made style gives, where it gives one. */
	const styled = (name: string) => {
		const ref = kid(style, name);
		return num(ref, "idx") > 0 ? dmlColor(ref, theme) : undefined;
	};
	const ln = kid(props, "ln");
	const lineColor = kid(ln, "noFill")
		? undefined
		: (dmlColor(kid(ln, "solidFill"), theme) ?? styled("lnRef"));
	const dash = kid(ln, "prstDash")?.getAttribute("val");
	const fill = kid(props, "noFill")
		? undefined
		: (fillOf(props, theme) ?? styled("fillRef"));
	const body = kid(el, "txBody");
	const set = kid(body, "bodyPr");
	const inset = (name: string, usual: number) => num(set, name, usual) / PX;
	const anchor = set?.getAttribute("anchor");
	const paras = readParas(
		body,
		dmlColor(kid(style, "fontRef"), theme) ?? `#${theme.dk1 || "000000"}`,
		theme,
	);
	const worded = paras.some((p) => p.runs.some((run) => run.text.trim()));
	if (!worded && !fill && !lineColor) return null;
	return {
		...at,
		geometry:
			named?.getAttribute("prst") ??
			(el.localName === "cxnSp" ? "line" : "rect"),
		handles,
		turned: num(xfrm, "rot") / 60_000 || undefined,
		flipH: xmlBool(xfrm?.getAttribute("flipH")) || undefined,
		flipV: xmlBool(xfrm?.getAttribute("flipV")) || undefined,
		fill,
		line: lineColor
			? {
					color: lineColor,
					width: Math.max(1, num(ln, "w", PX) / PX),
					dash: (!!dash && dash !== "solid") || undefined,
				}
			: undefined,
		paras: worded ? paras : [],
		stand: anchor === "ctr" ? "center" : anchor === "b" ? "end" : "start",
		inset: [
			inset("tIns", 45720),
			inset("rIns", 91440),
			inset("bIns", 45720),
			inset("lIns", 91440),
		],
		wrap: set?.getAttribute("wrap") !== "none",
		middle: xmlBool(set?.getAttribute("anchorCtr")) || undefined,
		upright:
			/^(vert|vert270|eaVert)$/.test(set?.getAttribute("vert") ?? "") ||
			undefined,
	};
}

/** What one anchored drawing holds. `images` names its pictures. */
export function readShapes(
	xml: string,
	themeColors: string[],
	images: Record<string, number> = {},
): SheetShape[] {
	const doc = new DOMParser().parseFromString(xml, "application/xml");
	if (doc.getElementsByTagName("parsererror").length) return [];
	const theme = namedTheme(themeColors);
	const out: SheetShape[] = [];
	const whole: Rect = { x: 0, y: 0, w: 1, h: 1 };
	/** `place` turns a child's own coordinates into a share of the room. */
	const collect = (
		parent: Element,
		place: ((own: Rect) => Rect) | null,
		depth: number,
	) => {
		if (depth > 8) return;
		for (const el of Array.from(parent.children)) {
			if (out.length >= MAX_SHAPES) return;
			const name = el.localName;
			if (xmlBool(kid(kids(el)[0], "cNvPr")?.getAttribute("hidden"))) continue;
			const own = kid(kid(el, "spPr"), "xfrm");
			const at = place && own ? place(rectOf(own)) : whole;
			if (name === "grpSp") {
				const xfrm = path(el, "grpSpPr", "xfrm");
				const outer = rectOf(xfrm);
				const inner = rectOf(xfrm, "chOff", "chExt");
				if (!inner.w || !inner.h) continue;
				const room = place ? place(outer) : whole;
				collect(
					el,
					(r) => ({
						x: room.x + ((r.x - inner.x) / inner.w) * room.w,
						y: room.y + ((r.y - inner.y) / inner.h) * room.h,
						w: (r.w / inner.w) * room.w,
						h: (r.h / inner.h) * room.h,
					}),
					depth + 1,
				);
			} else if (name === "sp" || name === "cxnSp") {
				const shape = readShape(el, at, theme);
				if (shape) out.push(shape);
			} else if (name === "pic") {
				const image =
					images[relId(path(el, "blipFill", "blip"), "embed") ?? ""];
				if (image !== undefined)
					out.push({
						...at,
						geometry: "rect",
						handles: {},
						image,
						paras: [],
						stand: "start",
						inset: [0, 0, 0, 0],
						wrap: true,
					});
			} else if (/^(shape|AlternateContent|Choice|\w+Anchor)$/.test(name))
				collect(el, place, depth + 1);
		}
	};
	collect(doc.documentElement, null, 0);
	return out;
}
