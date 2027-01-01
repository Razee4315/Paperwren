/**
 * A lean PPTX reader: turns a presentation into positioned shapes,
 * text, pictures and tables that the Slides viewer lays out with
 * plain HTML/SVG. Scope is deliberately bounded (no animations; chart
 * types the viewer cannot draw render as labelled placeholders).
 * Charts come from chart.ts. Freeform shapes keep their own outlines;
 * pictures keep their crop. SmartArt is drawn from the shapes the
 * authoring app saved for it (the diagram's drawing part), not laid
 * out again; a diagram saved without them shows a labelled box.
 *
 * Inheritance follows PowerPoint's order: master -> layout -> slide
 * for backgrounds, decorative shapes and placeholder geometry, and
 * master text styles -> placeholder list styles -> paragraph -> run
 * for text. Coordinates are converted from EMU to CSS px at 96 dpi.
 */

import { hasRtl, startsRtl } from "../bidi";
import { msg } from "../i18n";
import { windowsPicture } from "../office/emf";
import { guardedUnzip, unzipNamed } from "../safeZip";
import { sniffImageType } from "../sniff";
import { bulletGlyph } from "./bullets";
import { type Chart, readChart } from "./chart";
import { path, attrOf, kid, kids, relId, xmlBool } from "./xml";

import { listNumber } from "./numbering";
import { type Crop, pictureCrop, pictureEffects } from "./picture";
import { type Handles, presetName, presetPaths } from "./presets";
import { type TableStyles, readTableStyles } from "./tableStyles";
import { type Matrix, inGroup } from "./transform";

export type { Chart };

export interface Run {
	text: string;
	size: number; // px
	bold: boolean;
	italic: boolean;
	underline: boolean;
	strike: boolean;
	color: string;
	font?: string;
	href?: string;
	baseline?: number;
	tracking?: number;
	caps?: string;
	/** Line break run. */
	br?: boolean;
}

export interface Para {
	runs: Run[];
	align: "left" | "center" | "right" | "justify";
	level: number;
	bullet?: string;
	/** The bullet's own colour and size, when not those of the text. */
	bulletColor?: string;
	bulletSize?: number; // px
	indent: number; // px
	lineHeight?: number; // multiplier
	linePoints?: number;
	hanging?: number;
	spaceBefore: number; // px
	spaceAfter: number; // px
	/** Size used for empty paragraphs so blank lines keep their height. */
	endSize: number;
	/** Right-to-left paragraph (Arabic, Urdu, Hebrew, ...). */
	rtl?: boolean;
}

export interface TextBody {
	paras: Para[];
	anchor: "top" | "middle" | "bottom";
	insets: [number, number, number, number]; // l t r b px
	wrap: boolean;
	vertical: boolean;
	verticalMode?: string;
	rotation?: number;
	columns?: number;
	columnGap?: number;
}

interface Box {
	x: number;
	y: number;
	w: number;
	h: number;
	rot: number;
	flipH: boolean;
	flipV: boolean;
	matrix?: Matrix;
}

/** One outline of a freeform shape, in its own coordinate space. */
export interface GeomPath {
	d: string;
	w: number;
	h: number;
	fill: boolean;
	stroke: boolean;
}

/** A gradient fill, for shapes of any outline. */
export interface Gradient {
	kind: "linear" | "radial";
	/** Degrees clockwise from left-to-right (linear only). */
	angle: number;
	stops: Array<{ at: number; color: string }>;
}

export type SlideElement =
	| (Box & {
			kind: "shape";
			geom: string;
			/** CSS colour; for a gradient, its CSS form (see `gradient`). */
			fill?: string;
			gradient?: Gradient;
			/** Outer shadow as "dx dy blur colour" (CSS drop-shadow). */
			shadow?: string;
			/** Picture fill (blob URL), stretched over the shape. */
			image?: string | null;
			imageOpacity?: number;
			imageFilter?: string;
			imageCrop?: Crop;
			line?: {
				color: string;
				width: number;
				dash: boolean;
				/** Arrowheads where the line starts and ends. */
				head?: boolean;
				tail?: boolean;
			};
			radius?: number;
			/** Freeform outlines (custGeom); replaces the preset `geom`. */
			paths?: GeomPath[];
			text?: TextBody;
	  })
	| (Box & {
			kind: "image";
			src: string | null;
			/** The words the file gives for the picture. */
			alt?: string;
			opacity?: number;
			imageFilter?: string;
			/** Cropped-away fractions of the source: left, top, right, bottom. */
			crop?: [number, number, number, number];
			/** Picture frame: an ellipse, or a corner radius in px. */
			round?: "ellipse" | number;
			shadow?: string;
			/** The still of a video, or the sign of a sound: neither plays. */
			media?: "video" | "sound";
	  })
	| (Box & {
			kind: "table";
			cols: number[];
			rows: Array<{
				h: number;
				cells: Array<{
					text: TextBody;
					fill?: string;
					/** A picture that fills the cell. */
					image?: string;
					borders?: {
						top?: string;
						right?: string;
						bottom?: string;
						left?: string;
					};
					span: number;
					rowSpan: number;
					hidden: boolean;
				}>;
			}>;
			/** Columns run right to left. */
			rtl?: boolean;
	  })
	| (Box & { kind: "chart"; chart: Chart })
	| (Box & { kind: "placeholder"; label: string });

export interface Slide {
	background: string; // CSS background
	elements: SlideElement[];
	notes?: string;
	/** The author hid this slide: a slide show passes over it. */
	hidden?: boolean;
}

export interface Presentation {
	width: number;
	height: number;
	slides: Slide[];
	dispose(): void;
}

const EMU_PER_PX = 9525;
const px = (emu: string | null | undefined) =>
	emu ? Number(emu) / EMU_PER_PX : 0;

// ---------- Colour ----------

type ColorMap = Record<string, string>;

function hexToRgb(hex: string): [number, number, number] {
	const n = Number.parseInt(hex.slice(0, 6), 16);
	return [(n >> 16) & 255, (n >> 8) & 255, n & 255];
}
function rgbToHsl([r, g, b]: [number, number, number]): [
	number,
	number,
	number,
] {
	const rn = r / 255;
	const gn = g / 255;
	const bn = b / 255;
	const max = Math.max(rn, gn, bn);
	const min = Math.min(rn, gn, bn);
	const l = (max + min) / 2;
	if (max === min) return [0, 0, l];
	const d = max - min;
	const s = l > 0.5 ? d / (2 - max - min) : d / (max + min);
	const h =
		max === rn
			? (gn - bn) / d + (gn < bn ? 6 : 0)
			: max === gn
				? (bn - rn) / d + 2
				: (rn - gn) / d + 4;
	return [h / 6, s, l];
}
function hslToRgb([h, s, l]: [number, number, number]): [
	number,
	number,
	number,
] {
	if (s === 0) return [l * 255, l * 255, l * 255];
	const q = l < 0.5 ? l * (1 + s) : l + s - l * s;
	const p = 2 * l - q;
	const f = (t: number) => {
		let x = t;
		if (x < 0) x += 1;
		if (x > 1) x -= 1;
		if (x < 1 / 6) return p + (q - p) * 6 * x;
		if (x < 1 / 2) return q;
		if (x < 2 / 3) return p + (q - p) * (2 / 3 - x) * 6;
		return p;
	};
	return [f(h + 1 / 3) * 255, f(h) * 255, f(h - 1 / 3) * 255];
}

/** sRGB to linear light and back, 0 to 1. */
const toLight = (c: number) =>
	c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4;
const fromLight = (c: number) =>
	c <= 0.0031308 ? 12.92 * c : 1.055 * c ** (1 / 2.4) - 0.055;

const PRESET: Record<string, string> = {
	black: "000000",
	white: "FFFFFF",
	red: "FF0000",
	green: "008000",
	blue: "0000FF",
	yellow: "FFFF00",
	gray: "808080",
	grey: "808080",
	orange: "FFA500",
	purple: "800080",
	aliceBlue: "F0F8FF",
	antiqueWhite: "FAEBD7",
	aqua: "00FFFF",
	aquamarine: "7FFFD4",
	azure: "F0FFFF",
	beige: "F5F5DC",
	bisque: "FFE4C4",
	blanchedAlmond: "FFEBCD",
	blueViolet: "8A2BE2",
	brown: "A52A2A",
	burlyWood: "DEB887",
	cadetBlue: "5F9EA0",
	chartreuse: "7FFF00",
	chocolate: "D2691E",
	coral: "FF7F50",
	cornflowerBlue: "6495ED",
	cornsilk: "FFF8DC",
	crimson: "DC143C",
	cyan: "00FFFF",
	dkBlue: "00008B",
	dkCyan: "008B8B",
	dkGoldenrod: "B8860B",
	dkGray: "A9A9A9",
	dkGreen: "006400",
	dkKhaki: "BDB76B",
	dkMagenta: "8B008B",
	dkOliveGreen: "556B2F",
	dkOrange: "FF8C00",
	dkOrchid: "9932CC",
	dkRed: "8B0000",
	dkSalmon: "E9967A",
	dkSeaGreen: "8FBC8F",
	dkSlateBlue: "483D8B",
	dkSlateGray: "2F4F4F",
	dkTurquoise: "00CED1",
	dkViolet: "9400D3",
	deepPink: "FF1493",
	deepSkyBlue: "00BFFF",
	dimGray: "696969",
	dodgerBlue: "1E90FF",
	firebrick: "B22222",
	floralWhite: "FFFAF0",
	forestGreen: "228B22",
	fuchsia: "FF00FF",
	gainsboro: "DCDCDC",
	ghostWhite: "F8F8FF",
	gold: "FFD700",
	goldenrod: "DAA520",
	greenYellow: "ADFF2F",
	honeydew: "F0FFF0",
	hotPink: "FF69B4",
	indianRed: "CD5C5C",
	indigo: "4B0082",
	ivory: "FFFFF0",
	khaki: "F0E68C",
	lavender: "E6E6FA",
	lavenderBlush: "FFF0F5",
	lawnGreen: "7CFC00",
	lemonChiffon: "FFFACD",
	ltBlue: "ADD8E6",
	ltCoral: "F08080",
	ltCyan: "E0FFFF",
	ltGoldenrodYellow: "FAFAD2",
	ltGray: "D3D3D3",
	ltGreen: "90EE90",
	ltPink: "FFB6C1",
	ltSalmon: "FFA07A",
	ltSeaGreen: "20B2AA",
	ltSkyBlue: "87CEFA",
	ltSlateGray: "778899",
	ltSteelBlue: "B0C4DE",
	ltYellow: "FFFFE0",
	lime: "00FF00",
	limeGreen: "32CD32",
	linen: "FAF0E6",
	magenta: "FF00FF",
	maroon: "800000",
	medAquamarine: "66CDAA",
	medBlue: "0000CD",
	medOrchid: "BA55D3",
	medPurple: "9370DB",
	medSeaGreen: "3CB371",
	medSlateBlue: "7B68EE",
	medSpringGreen: "00FA9A",
	medTurquoise: "48D1CC",
	medVioletRed: "C71585",
	midnightBlue: "191970",
	mintCream: "F5FFFA",
	mistyRose: "FFE4E1",
	moccasin: "FFE4B5",
	navajoWhite: "FFDEAD",
	navy: "000080",
	oldLace: "FDF5E6",
	olive: "808000",
	oliveDrab: "6B8E23",
	orangeRed: "FF4500",
	orchid: "DA70D6",
	paleGoldenrod: "EEE8AA",
	paleGreen: "98FB98",
	paleTurquoise: "AFEEEE",
	paleVioletRed: "DB7093",
	papayaWhip: "FFEFD5",
	peachPuff: "FFDAB9",
	peru: "CD853F",
	pink: "FFC0CB",
	plum: "DDA0DD",
	powderBlue: "B0E0E6",
	rosyBrown: "BC8F8F",
	royalBlue: "4169E1",
	saddleBrown: "8B4513",
	salmon: "FA8072",
	sandyBrown: "F4A460",
	seaGreen: "2E8B57",
	seaShell: "FFF5EE",
	sienna: "A0522D",
	silver: "C0C0C0",
	skyBlue: "87CEEB",
	slateBlue: "6A5ACD",
	slateGray: "708090",
	snow: "FFFAFA",
	springGreen: "00FF7F",
	steelBlue: "4682B4",
	tan: "D2B48C",
	teal: "008080",
	thistle: "D8BFD8",
	tomato: "FF6347",
	turquoise: "40E0D0",
	violet: "EE82EE",
	wheat: "F5DEB3",
	whiteSmoke: "F5F5F5",
	yellowGreen: "9ACD32",
};

class Palette {
	constructor(
		private theme: ColorMap,
		private map: ColorMap,
	) {}

	/** Theme accent 1..6 (wrapping), for chart series without a colour. */
	accent(n: number): string {
		const hex = this.theme[`accent${((n - 1) % 6) + 1}`] ?? "4472C4";
		const [r, g, b] = hexToRgb(hex);
		return `rgb(${r}, ${g}, ${b})`;
	}

	/** Resolve a colour-choice element (solidFill, a:fgClr, ...). */
	resolve(holder: Element | null | undefined): string | undefined {
		if (!holder) return undefined;
		const c = kids(holder).find((e) =>
			[
				"srgbClr",
				"schemeClr",
				"sysClr",
				"prstClr",
				"scrgbClr",
				"hslClr",
			].includes(e.localName),
		);
		if (!c) return undefined;
		let hex = "000000";
		if (c.localName === "srgbClr") hex = attrOf(c, "val") ?? hex;
		else if (c.localName === "sysClr")
			hex =
				attrOf(c, "lastClr") ??
				(attrOf(c, "val") === "window" ? "FFFFFF" : "000000");
		else if (c.localName === "prstClr")
			hex = PRESET[attrOf(c, "val") ?? ""] ?? hex;
		else if (c.localName === "schemeClr") {
			const val = attrOf(c, "val") ?? "tx1";
			const mapped = this.map[val] ?? val;
			hex = this.theme[mapped] ?? this.theme[val] ?? hex;
		}
		let [r, g, b] = hexToRgb(hex);
		if (c.localName === "scrgbClr") {
			const srgb = (n: number) => 255 * fromLight(n);
			[r, g, b] = ["r", "g", "b"].map((n) =>
				srgb(Math.max(0, Math.min(1, Number(attrOf(c, n) ?? 0) / 100000))),
			);
		} else if (c.localName === "hslClr") {
			[r, g, b] = hslToRgb([
				Number(attrOf(c, "hue") ?? 0) / 21600000,
				Number(attrOf(c, "sat") ?? 0) / 100000,
				Number(attrOf(c, "lum") ?? 0) / 100000,
			]);
		}
		let alpha = 1;
		for (const mod of kids(c)) {
			const v = Number(attrOf(mod, "val")) / 100000;
			if (!Number.isFinite(v)) continue;
			if (mod.localName === "alpha") alpha = Math.max(0, Math.min(1, v));
			else if (mod.localName === "alphaMod")
				alpha = Math.max(0, Math.min(1, alpha * v));
			else if (mod.localName === "alphaOff")
				alpha = Math.max(0, Math.min(1, alpha + v));
			else if (mod.localName === "lumMod" || mod.localName === "lumOff") {
				const hsl = rgbToHsl([r, g, b]);
				hsl[2] =
					mod.localName === "lumMod" ? hsl[2] * v : Math.min(1, hsl[2] + v);
				[r, g, b] = hslToRgb(hsl);
			} else if (mod.localName === "satMod" || mod.localName === "satOff") {
				const hsl = rgbToHsl([r, g, b]);
				const sat = mod.localName === "satMod" ? hsl[1] * v : hsl[1] + v;
				hsl[1] = Math.max(0, Math.min(1, sat));
				[r, g, b] = hslToRgb(hsl);
			} else if (mod.localName === "tint" || mod.localName === "shade") {
				// Mixed with white or black as light, not as stored values:
				// Office's own greys (a "75% tint" of black is #898989) come out
				// far too dark otherwise.
				const white = mod.localName === "tint" ? 1 - v : 0;
				[r, g, b] = [r, g, b].map(
					(c) => 255 * fromLight(toLight(c / 255) * v + white),
				);
			}
		}
		alpha = Math.max(0, Math.min(1, alpha));
		const to = (n: number) => Math.round(Math.max(0, Math.min(255, n)));
		return alpha < 1
			? `rgba(${to(r)}, ${to(g)}, ${to(b)}, ${alpha.toFixed(3)})`
			: `rgb(${to(r)}, ${to(g)}, ${to(b)})`;
	}

	/** Fill from spPr/tcPr/bgPr: solid, first gradient stop, or none. */
	fill(props: Element | null | undefined): string | undefined | null {
		if (!props) return undefined;
		if (kid(props, "noFill")) return null;
		const solid = kid(props, "solidFill");
		if (solid) return this.resolve(solid);
		const grad = kid(props, "gradFill");
		if (grad) {
			const stops = kids(kid(grad, "gsLst"), "gs");
			const colors = stops.map(
				(s) => `${this.resolve(s)} ${Number(attrOf(s, "pos") ?? 0) / 1000}%`,
			);
			if (colors.length >= 2) {
				const ang = Number(attrOf(kid(grad, "lin"), "ang") ?? 0) / 60000;
				return `linear-gradient(${ang + 90}deg, ${colors.join(", ")})`;
			}
			return stops[0] ? this.resolve(stops[0]) : undefined;
		}
		return undefined;
	}

	/** The gradient in spPr, stop by stop, when it has at least two. */
	gradient(props: Element | null | undefined): Gradient | undefined {
		const grad = kid(props, "gradFill");
		if (!grad) return undefined;
		const stops = kids(kid(grad, "gsLst"), "gs")
			.map((s) => ({
				at: Number(attrOf(s, "pos") ?? 0) / 1000,
				color: this.resolve(s) ?? "rgb(0, 0, 0)",
			}))
			.sort((a, b) => a.at - b.at);
		if (stops.length < 2) return undefined;
		if (kid(grad, "path")) return { kind: "radial", angle: 0, stops };
		return {
			kind: "linear",
			angle: Number(attrOf(kid(grad, "lin"), "ang") ?? 0) / 60000,
			stops,
		};
	}

	/** The outer shadow in spPr's effect list, as a CSS drop-shadow. */
	shadow(props: Element | null | undefined): string | undefined {
		const sh = path(props, "effectLst", "outerShdw");
		if (!sh) return undefined;
		const color = this.resolve(sh);
		if (!color) return undefined;
		const dist = px(attrOf(sh, "dist"));
		const dir = (Number(attrOf(sh, "dir") ?? 0) / 60000) * (Math.PI / 180);
		const round = (n: number) => Math.round(n * 100) / 100;
		return `${round(dist * Math.cos(dir))}px ${round(dist * Math.sin(dir))}px ${round(px(attrOf(sh, "blurRad")))}px ${color}`;
	}
}

// ---------- Package ----------

class Pkg {
	private xmlCache = new Map<string, Document | null>();
	readonly media = new Map<string, string>();
	private mediaWanted = new Set<string>();
	private mediaLoaded = false;
	/** TIFFs, which few webviews draw: made into PNGs by drawTiffs. */
	tiffs: Array<[string, Uint8Array]> = [];

	constructor(
		private files: Record<string, Uint8Array>,
		private bytes: Uint8Array,
	) {}

	xml(name: string): Document | null {
		if (this.xmlCache.has(name)) return this.xmlCache.get(name) ?? null;
		const raw = this.files[name];
		let doc: Document | null = null;
		if (raw) {
			doc = new DOMParser().parseFromString(
				new TextDecoder().decode(raw),
				"application/xml",
			);
			if (doc.getElementsByTagName("parsererror").length) doc = null;
		}
		this.xmlCache.set(name, doc);
		return doc;
	}

	rels(
		part: string,
	): Map<string, { target: string; type: string; external: boolean }> {
		const slash = part.lastIndexOf("/");
		const dir = part.slice(0, slash);
		const doc = this.xml(`${dir}/_rels/${part.slice(slash + 1)}.rels`);
		const out = new Map<
			string,
			{ target: string; type: string; external: boolean }
		>();
		if (!doc) return out;
		for (const r of Array.from(doc.getElementsByTagName("Relationship"))) {
			const external = r.getAttribute("TargetMode") === "External";
			const target = r.getAttribute("Target") ?? "";
			out.set(r.getAttribute("Id") ?? "", {
				target: external ? target : resolvePath(dir, target),
				type: r.getAttribute("Type") ?? "",
				external,
			});
		}
		return out;
	}

	wantMedia(name: string): string {
		this.mediaWanted.add(name);
		return name;
	}

	/** Inflate every referenced picture once and mint blob URLs. */
	loadMedia() {
		if (this.mediaLoaded || this.mediaWanted.size === 0) return;
		this.keepMedia(
			guardedUnzip(this.bytes, {
				filter: (f) => this.mediaWanted.has(f.name),
			}),
		);
	}

	/** The same, without holding the page. */
	async loadMediaAsync(signal?: AbortSignal) {
		if (this.mediaWanted.size === 0) return;
		this.keepMedia(
			await unzipNamed(
				this.bytes,
				(name) => this.mediaWanted.has(name),
				signal,
			),
		);
	}

	private keepMedia(found: Record<string, Uint8Array>) {
		this.mediaLoaded = true;
		for (const [name, data] of Object.entries(found)) {
			const drawn = windowsPicture(data);
			const type = drawn?.type ?? sniffImageType(data) ?? mimeFor(name);
			if (type === "image/tiff") this.tiffs.push([name, data]);
			else if (type) this.addMedia(name, drawn?.bytes ?? data, type);
		}
	}

	private addMedia(name: string, data: BlobPart | Uint8Array, type: string) {
		this.media.set(
			name,
			URL.createObjectURL(new Blob([data as BlobPart], { type })),
		);
	}

	dispose() {
		for (const url of this.media.values()) URL.revokeObjectURL(url);
		this.media.clear();
	}

	/** Convert one scan at a time so a deck need not hold all the decoded pages. */
	async drawTiffs(signal?: AbortSignal) {
		const { readPictures } = await import("../pictures");
		for (const [name, data] of this.tiffs) {
			if (signal?.aborted) break;
			try {
				const pictures = await readPictures(
					data.slice().buffer as ArrayBuffer,
					"image",
				);
				this.addMedia(name, await pictures.page(0), "image/png");
			} catch {
				// The slide shows a labelled box in its place.
			}
		}
		this.tiffs = [];
	}
}

function resolvePath(dir: string, target: string): string {
	if (target.startsWith("/")) return target.slice(1);
	const parts = dir ? dir.split("/") : [];
	for (const seg of target.split("/")) {
		if (seg === "..") parts.pop();
		else if (seg !== ".") parts.push(seg);
	}
	return parts.join("/");
}

/** A picture's type by its name, for one its bytes do not tell. */
function mimeFor(name: string): string | null {
	const ext = name.slice(name.lastIndexOf(".") + 1).toLowerCase();
	return (
		{
			png: "image/png",
			jpg: "image/jpeg",
			jpeg: "image/jpeg",
			gif: "image/gif",
			bmp: "image/bmp",
			webp: "image/webp",
			svg: "image/svg+xml",
			tif: "image/tiff",
			tiff: "image/tiff",
		}[ext] ?? null
	);
}

// ---------- Text style cascade ----------

interface Level {
	size?: number;
	bold?: boolean;
	italic?: boolean;
	color?: string;
	font?: string;
	/** Complex-script face, used for right-to-left text. */
	csFont?: string;
	align?: Para["align"];
	rtl?: boolean;
	bullet?: string | null;
	numbering?: { scheme: string; start?: number } | null;
	bulletColor?: string;
	/** Of the text's size. */
	bulletScale?: number;
	baseline?: number;
	tracking?: number;
	caps?: string;
	underline?: boolean;
	strike?: boolean;
	linePoints?: number;
	hanging?: number;
	indent?: number;
	lineHeight?: number;
	spaceBefore?: number;
	spaceAfter?: number;
	/** Spacing given in lines rather than points. */
	linesBefore?: number;
	linesAfter?: number;
}

type LevelStyles = Level[]; // index 0..8

/** A share of one, written "90000" or, in strict files, "90%". */
const percent = (value: string) =>
	value.endsWith("%") ? Number.parseFloat(value) / 100 : Number(value) / 100000;

function readLevel(pPr: Element | null, pal: Palette, fonts: Fonts): Level {
	if (!pPr) return {};
	const out: Level = {};
	const algn = attrOf(pPr, "algn");
	if (algn)
		out.align =
			algn === "ctr"
				? "center"
				: algn === "r"
					? "right"
					: algn === "just" || algn === "dist"
						? "justify"
						: "left";
	const rtl = attrOf(pPr, "rtl");
	if (rtl !== null) out.rtl = rtl === "1" || rtl === "true";
	const marL = attrOf(pPr, "marL");
	if (marL) out.indent = px(marL);
	if (kid(pPr, "buNone")) {
		out.bullet = null;
		out.numbering = null;
	}
	if (attrOf(pPr, "indent") !== null) out.hanging = px(attrOf(pPr, "indent"));
	const buChar = kid(pPr, "buChar");
	if (buChar)
		out.bullet = bulletGlyph(
			attrOf(buChar, "char") ?? "•",
			attrOf(kid(pPr, "buFont"), "typeface"),
		);
	if (buChar) out.numbering = null;
	const numbering = kid(pPr, "buAutoNum");
	if (numbering) {
		out.bullet = "#";
		out.numbering = {
			scheme: attrOf(numbering, "type") ?? "arabicPeriod",
			start: numbering.hasAttribute("startAt")
				? Number(attrOf(numbering, "startAt"))
				: undefined,
		};
	}
	const lnPts = attrOf(path(pPr, "lnSpc", "spcPts"), "val");
	if (lnPts !== null) {
		out.linePoints = Number(lnPts) / 75;
		out.lineHeight = undefined;
	}
	const lnPct = attrOf(path(pPr, "lnSpc", "spcPct"), "val");
	if (lnPct !== null) {
		out.lineHeight = percent(lnPct);
		out.linePoints = undefined;
	}
	// In points, or in lines of the text (the usual form in older
	// templates). Either replaces the other when inherited.
	const gap = (name: string) => {
		const points = attrOf(path(pPr, name, "spcPts"), "val");
		if (points) return { px: (Number(points) / 100) * (4 / 3) };
		const lines = attrOf(path(pPr, name, "spcPct"), "val");
		return lines ? { lines: percent(lines) } : null;
	};
	const before = gap("spcBef");
	if (before) {
		out.spaceBefore = before.px;
		out.linesBefore = before.lines;
	}
	const after = gap("spcAft");
	if (after) {
		out.spaceAfter = after.px;
		out.linesAfter = after.lines;
	}
	if (kid(pPr, "buClrTx")) out.bulletColor = undefined;
	const bulletColor = pal.resolve(kid(pPr, "buClr"));
	if (bulletColor) out.bulletColor = bulletColor;
	if (kid(pPr, "buSzTx")) out.bulletScale = undefined;
	const bulletScale = attrOf(kid(pPr, "buSzPct"), "val");
	if (bulletScale) out.bulletScale = percent(bulletScale);
	Object.assign(out, readRun(kid(pPr, "defRPr"), pal, fonts));
	return out;
}

function readRun(rPr: Element | null, pal: Palette, fonts: Fonts): Level {
	if (!rPr) return {};
	const out: Level = {};
	const sz = attrOf(rPr, "sz");
	if (sz) out.size = (Number(sz) / 100) * (4 / 3);
	const b = attrOf(rPr, "b");
	if (b) out.bold = b === "1" || b === "true";
	const i = attrOf(rPr, "i");
	if (i) out.italic = i === "1" || i === "true";
	if (rPr.hasAttribute("baseline"))
		out.baseline = Number(attrOf(rPr, "baseline")) / 100000;
	if (rPr.hasAttribute("spc")) out.tracking = Number(attrOf(rPr, "spc")) / 75;
	if (rPr.hasAttribute("cap")) out.caps = attrOf(rPr, "cap") ?? undefined;
	if (rPr.hasAttribute("u")) out.underline = attrOf(rPr, "u") !== "none";
	if (rPr.hasAttribute("strike"))
		out.strike = attrOf(rPr, "strike") !== "noStrike";
	const color = pal.resolve(kid(rPr, "solidFill"));
	if (color) out.color = color;
	const latin = attrOf(kid(rPr, "latin"), "typeface");
	if (latin) out.font = fonts.map(latin);
	const complex = attrOf(kid(rPr, "cs"), "typeface");
	// Theme references ("+mn-cs") name no face a viewer can load.
	if (complex && !complex.startsWith("+")) out.csFont = complex;
	return out;
}

function readList(
	list: Element | null,
	pal: Palette,
	fonts: Fonts,
): LevelStyles {
	const out: LevelStyles = [];
	if (!list) return out;
	for (let i = 0; i < 9; i++) {
		const lvl = kid(list, `lvl${i + 1}pPr`);
		if (lvl) out[i] = readLevel(lvl, pal, fonts);
	}
	return out;
}

class Fonts {
	constructor(
		private major: string,
		private minor: string,
	) {}
	map(face: string): string {
		if (face === "+mj-lt") return this.major;
		if (face === "+mn-lt") return this.minor;
		return face;
	}
}

// ---------- Shapes ----------

interface Ph {
	type: string;
	idx: string | null;
}

/** Only the object's own nonvisual properties control visibility.
 * A hidden group suppresses its entire subtree and any media lookups. */
function hiddenObject(el: Element) {
	for (let nv = el.firstElementChild; nv; nv = nv.nextElementSibling) {
		if (!nv.localName.startsWith("nv")) continue;
		return xmlBool(attrOf(kid(nv, "cNvPr"), "hidden")?.trim());
	}
	return false;
}

function placeholderOf(sp: Element): Ph | null {
	const nv = kids(sp).find((c) => c.localName.startsWith("nv"));
	const ph = path(nv, "nvPr", "ph");
	if (!ph) return null;
	return { type: attrOf(ph, "type") ?? "body", idx: attrOf(ph, "idx") };
}

/** The master's own kinds of placeholder. Every other kind (a picture,
 * a chart, a subtitle, plain content) follows its body text. */
const masterKind = (type: string) =>
	type === "title" || type === "ctrTitle"
		? "title"
		: ["dt", "ftr", "sldNum", "hdr"].includes(type)
			? type
			: "body";

const placeholders = (tree: Element | null) =>
	tree && !hiddenObject(tree)
		? kids(tree).filter((e) => e.localName === "sp" && !hiddenObject(e))
		: [];

/** The layout's placeholder a slide's one was made from: the same
 * number, else the same kind. */
function layoutPlaceholder(tree: Element | null, ph: Ph): Element | null {
	const candidates = placeholders(tree);
	if (ph.idx !== null) {
		const byIdx = candidates.find((sp) => placeholderOf(sp)?.idx === ph.idx);
		if (byIdx) return byIdx;
	}
	return masterPlaceholder(tree, ph.type);
}

/** The master's placeholder of a kind. Never by number: a master numbers
 * its date, footer and page number 2, 3 and 4, and a layout numbers its
 * second to fourth pieces of content the same. Matched by number, the
 * right-hand column took the look and the side of the footer. */
function masterPlaceholder(tree: Element | null, type: string): Element | null {
	return (
		placeholders(tree).find((sp) => {
			const own = placeholderOf(sp);
			return !!own && masterKind(own.type) === masterKind(type);
		}) ?? null
	);
}

function readXfrm(xfrm: Element | null): Box | null {
	if (!xfrm) return null;
	const off = kid(xfrm, "off");
	const ext = kid(xfrm, "ext");
	if (!off || !ext) return null;
	return {
		x: px(attrOf(off, "x")),
		y: px(attrOf(off, "y")),
		w: px(attrOf(ext, "cx")),
		h: px(attrOf(ext, "cy")),
		rot: Number(attrOf(xfrm, "rot") ?? 0) / 60000,
		flipH: xmlBool(attrOf(xfrm, "flipH")),
		flipV: xmlBool(attrOf(xfrm, "flipV")),
	};
}

/** custGeom path lists as SVG path data. Coordinates stay in each
 * path's own space; the viewer maps that onto the shape's box. */
function readPaths(custGeom: Element | null, box: Box): GeomPath[] {
	const out: GeomPath[] = [];
	for (const p of kids(kid(custGeom, "pathLst"), "path")) {
		let d = "";
		let cx = 0;
		let cy = 0;
		const pts = (el: Element) =>
			kids(el, "pt").map(
				(pt) => [Number(attrOf(pt, "x")), Number(attrOf(pt, "y"))] as const,
			);
		const xy = (list: ReadonlyArray<readonly [number, number]>) =>
			list.map(([x, y]) => `${x} ${y}`).join(" ");
		for (const cmd of kids(p)) {
			const list = pts(cmd);
			const last = list[list.length - 1];
			if (list.some(([x, y]) => !Number.isFinite(x) || !Number.isFinite(y)))
				continue; // guide formulas: not evaluated
			switch (cmd.localName) {
				case "moveTo":
					if (last) d += `M${xy(list)}`;
					break;
				case "lnTo":
					if (last) d += `L${xy(list)}`;
					break;
				case "cubicBezTo":
					if (list.length === 3) d += `C${xy(list)}`;
					break;
				case "quadBezTo":
					if (list.length === 2) d += `Q${xy(list)}`;
					break;
				case "arcTo": {
					const wR = Number(attrOf(cmd, "wR"));
					const hR = Number(attrOf(cmd, "hR"));
					const st = (Number(attrOf(cmd, "stAng")) / 60000) * (Math.PI / 180);
					const sw = (Number(attrOf(cmd, "swAng")) / 60000) * (Math.PI / 180);
					if (![wR, hR, st, sw].every(Number.isFinite)) break;
					const ex = cx - wR * Math.cos(st) + wR * Math.cos(st + sw);
					const ey = cy - hR * Math.sin(st) + hR * Math.sin(st + sw);
					d += `A${wR} ${hR} 0 ${Math.abs(sw) > Math.PI ? 1 : 0} ${sw > 0 ? 1 : 0} ${ex} ${ey}`;
					cx = ex;
					cy = ey;
					break;
				}
				case "close":
					d += "Z";
					break;
			}
			if (last && cmd.localName !== "arcTo") [cx, cy] = last;
		}
		if (!d.startsWith("M")) continue;
		out.push({
			d,
			// Without its own size a path is drawn in the shape's EMU box.
			w: Number(attrOf(p, "w")) || box.w * EMU_PER_PX || 1,
			h: Number(attrOf(p, "h")) || box.h * EMU_PER_PX || 1,
			fill: attrOf(p, "fill") !== "none",
			stroke: xmlBool(attrOf(p, "stroke"), true),
		});
	}
	return out;
}

const MAX_TREE_DEPTH = 64;

interface Context {
	pkg: Pkg;
	pal: Palette;
	fonts: Fonts;
	part: string;
	rels: ReturnType<Pkg["rels"]>;
	/** Placeholder trees of layout and master, for inheritance. */
	layoutTree: Element | null;
	masterTree: Element | null;
	masterStyles: { title: LevelStyles; body: LevelStyles; other: LevelStyles };
	tableStyles: TableStyles;
	formatScheme?: Element | null;
	layoutPart?: string;
	masterPart?: string;
	themePart?: string;
	/** Parts currently on the diagram recursion stack, to stop cycles. */
	visited: Set<string>;
	/** Current nesting depth across groups, diagrams, and AlternateContent. */
	depth: number;
	/** Group transform: child space -> slide space. */
	map: (b: Box) => Box;
}

function styleCategory(kind: string | null): "title" | "body" | "other" {
	if (!kind) return "other";
	const own = masterKind(kind);
	return own === "title" || own === "body" ? own : "other";
}

function readTextBody(
	txBody: Element | null,
	ctx: Context,
	inherited: LevelStyles[],
	inheritedBodyPr: Element[],
): TextBody | undefined {
	if (!txBody) return undefined;
	const bodyPrs = [kid(txBody, "bodyPr"), ...inheritedBodyPr].filter(
		Boolean,
	) as Element[];
	const bodyAttr = (name: string) => {
		for (const b of bodyPrs) {
			const v = attrOf(b, name);
			if (v !== null) return v;
		}
		return null;
	};
	const anchorVal = bodyAttr("anchor");
	const inset = (name: string, fallback: number) => {
		const v = bodyAttr(name);
		return v === null ? fallback : px(v);
	};
	const autofit = bodyPrs
		.map((b) =>
			kids(b).find((e) =>
				["normAutofit", "noAutofit", "spAutoFit"].includes(e.localName),
			),
		)
		.find(Boolean);
	const fontScale = Math.max(
		0.01,
		Math.min(1, percent(attrOf(autofit, "fontScale") ?? "100000")),
	);
	// Text shrunk to fit its box has its lines moved closer as well.
	const tighter = percent(attrOf(autofit, "lnSpcReduction") ?? "0");
	const layers = [
		...inherited,
		readList(kid(txBody, "lstStyle"), ctx.pal, ctx.fonts),
	];

	const counters = new Map<number, { scheme: string; value: number }>();
	const paras: Para[] = kids(txBody, "p").map((p, index) => {
		const pPr = kid(p, "pPr");
		const level = Number(attrOf(pPr, "lvl") ?? 0);
		const merged: Level = {};
		for (const layer of layers) Object.assign(merged, layer[level] ?? {});
		const own = readLevel(pPr, ctx.pal, ctx.fonts);
		// What master and layout say about direction and side, before
		// this paragraph's own settings are layered on top.
		const inheritedRtl = merged.rtl === true;
		const inheritedAlign = merged.align;
		Object.assign(merged, own);
		const baseSize = (merged.size ?? 24) * fontScale;
		const runs: Run[] = [];
		for (const r of kids(p)) {
			if (r.localName === "br") {
				runs.push({ ...runFrom(merged, baseSize), text: "\n", br: true });
				continue;
			}
			if (r.localName !== "r" && r.localName !== "fld") continue;
			const own = readRun(kid(r, "rPr"), ctx.pal, ctx.fonts);
			const style = { ...merged, ...own };
			const link = relId(path(r, "rPr", "hlinkClick"), "id");
			const target = link ? ctx.rels.get(link) : undefined;
			const text = kid(r, "t")?.textContent ?? "";
			runs.push({
				...runFrom(style, own.size ? own.size * fontScale : baseSize),
				text,
				// Right-to-left text is set in the complex-script face.
				font: hasRtl(text) ? (style.csFont ?? style.font) : style.font,

				href:
					target?.external && /^https?:/i.test(target.target)
						? target.target
						: undefined,
			});
		}
		let bullet = merged.bullet ?? undefined;
		if (merged.numbering && runs.some((r) => r.text.trim())) {
			const previous = counters.get(level);
			const numbering = merged.numbering;
			const value =
				own.numbering?.start ??
				(previous?.scheme === numbering.scheme
					? previous.value + 1
					: (numbering.start ?? 1));
			counters.set(level, { scheme: numbering.scheme, value });
			for (const l of counters.keys()) if (l > level) counters.delete(l);
			bullet = listNumber(value, numbering.scheme);
		} else if (!merged.numbering) counters.delete(level);
		const endSize = readRun(kid(p, "endParaRPr"), ctx.pal, ctx.fonts).size;
		const textSize = runs[0]?.size ?? baseSize;
		const lines = (count: number | undefined) =>
			count === undefined ? 0 : count * textSize * 1.2;
		// A flag on the paragraph itself is final. A template's blanket
		// "left-to-right, left-aligned" is not: there the text decides,
		// so Urdu or Arabic typed into an English template still reads
		// from the right.
		const rtl =
			own.rtl ?? (inheritedRtl || startsRtl(runs.map((r) => r.text).join("")));
		const align =
			own.align ??
			(rtl && (!inheritedAlign || inheritedAlign === "left")
				? "right"
				: (inheritedAlign ?? "left"));
		return {
			runs,
			rtl: rtl || undefined,
			align,
			level,
			bullet,
			bulletColor: merged.bulletColor,
			bulletSize: merged.bulletScale
				? textSize * merged.bulletScale
				: undefined,
			indent: merged.indent ?? 0,
			lineHeight: tighter
				? Math.max(0.1, (merged.lineHeight ?? 1) - tighter)
				: merged.lineHeight,
			linePoints: merged.linePoints,
			hanging: merged.hanging,
			// The gap above the first paragraph is not kept: the text starts
			// at the top of its box.
			spaceBefore: index
				? (merged.spaceBefore ?? lines(merged.linesBefore))
				: 0,
			spaceAfter: merged.spaceAfter ?? lines(merged.linesAfter),
			endSize: (endSize ?? baseSize / fontScale) * fontScale,
		};
	});

	return {
		paras,
		anchor:
			anchorVal === "ctr" ? "middle" : anchorVal === "b" ? "bottom" : "top",
		insets: [
			inset("lIns", 9.6),
			inset("tIns", 4.8),
			inset("rIns", 9.6),
			inset("bIns", 4.8),
		],
		wrap: bodyAttr("wrap") !== "none",
		vertical: (bodyAttr("vert") ?? "horz").startsWith("vert"),
		verticalMode: bodyAttr("vert") ?? undefined,
		rotation: Number(bodyAttr("rot") ?? 0) / 60000 || undefined,
		columns: Math.max(1, Math.min(16, Number(bodyAttr("numCol") ?? 1))),
		columnGap: px(bodyAttr("spcCol")),
	};
}

function runFrom(style: Level, size: number): Run {
	return {
		text: "",
		size,
		bold: style.bold ?? false,
		italic: style.italic ?? false,
		underline: style.underline ?? false,
		strike: style.strike ?? false,
		baseline: style.baseline,
		tracking: style.tracking,
		caps: style.caps,
		color: style.color ?? "rgb(0, 0, 0)",
		font: style.font,
	};
}

/** A fill on its own, held the way `Palette.fill` reads one. */
function asProps(fill: Element | null): Element | null {
	if (!fill) return null;
	const props = fill.ownerDocument.createElement("props");
	props.appendChild(fill);
	return props;
}

/** Expand a theme style matrix entry without discarding its geometry/effects. */
function themeStyle(ref: Element | null, ctx: Context): Element | null {
	if (!ref) return null;
	const index = Number(attrOf(ref, "idx") ?? 0);
	const fill = ref.localName === "fillRef" || ref.localName === "bgRef";
	if (index === 0 && fill)
		return ref.ownerDocument.createElementNS(
			"http://schemas.openxmlformats.org/drawingml/2006/main",
			"a:noFill",
		);
	if (index === 0 && ref.localName === "lnRef") {
		const line = ref.ownerDocument.createElementNS(
			"http://schemas.openxmlformats.org/drawingml/2006/main",
			"a:ln",
		);
		line.appendChild(
			ref.ownerDocument.createElementNS(
				"http://schemas.openxmlformats.org/drawingml/2006/main",
				"a:noFill",
			),
		);
		return line;
	}
	const list = fill
		? index >= 1001
			? "bgFillStyleLst"
			: "fillStyleLst"
		: ref.localName === "lnRef"
			? "lnStyleLst"
			: "effectStyleLst";
	const entry = kids(kid(ctx.formatScheme, list))[
		index - (index >= 1001 && fill ? 1001 : 1)
	];
	if (!entry) return null;
	const result = entry.cloneNode(true) as Element;
	const color = kids(ref).find((e) => e.localName.endsWith("Clr"));
	if (color)
		for (const ph of Array.from(
			result.getElementsByTagNameNS("*", "schemeClr"),
		)) {
			if (attrOf(ph, "val") !== "phClr") continue;
			const replacement = color.cloneNode(true) as Element;
			for (const mod of kids(ph)) replacement.appendChild(mod.cloneNode(true));
			ph.replaceWith(replacement);
		}
	return result;
}

function readShape(
	sp: Element,
	ctx: Context,
	out: SlideElement[],
	inheritOnly: boolean,
) {
	const ph = placeholderOf(sp);
	if (inheritOnly && ph) return; // layout/master placeholders are templates, not content
	const layoutPh = ph ? layoutPlaceholder(ctx.layoutTree, ph) : null;
	// A slide often gives only the number; the layout knows the kind.
	const kind = ph && (placeholderOf(layoutPh ?? sp)?.type ?? ph.type);
	const masterPh = kind ? masterPlaceholder(ctx.masterTree, kind) : null;
	const ownProps = kid(sp, "spPr");
	let fillRels = ctx.rels;
	const spPr = (
		ownProps ??
		sp.ownerDocument.createElementNS(
			"http://schemas.openxmlformats.org/presentationml/2006/main",
			"p:spPr",
		)
	).cloneNode(true) as Element;
	const groups = [
		["solidFill", "gradFill", "blipFill", "pattFill", "noFill", "grpFill"],
		["ln"],
		["effectLst", "effectDag"],
		["prstGeom", "custGeom"],
	];
	for (const group of groups) {
		if (kids(spPr).some((e) => group.includes(e.localName))) continue;
		const inherited = [layoutPh, masterPh]
			.flatMap((el) => kids(kid(el, "spPr")))
			.find((e) => group.includes(e.localName));
		if (inherited) {
			spPr.appendChild(inherited.cloneNode(true));
			if (inherited.localName === "blipFill")
				fillRels = ctx.pkg.rels(
					inherited.ownerDocument === layoutPh?.ownerDocument
						? (ctx.layoutPart ?? "")
						: (ctx.masterPart ?? ""),
				);
		}
	}
	const box =
		readXfrm(kid(spPr, "xfrm")) ??
		readXfrm(path(layoutPh, "spPr", "xfrm")) ??
		readXfrm(path(masterPh, "spPr", "xfrm"));
	if (!box) return;

	const category = styleCategory(kind);
	const inheritedLists = [
		ctx.masterStyles[category],
		readList(path(masterPh, "txBody", "lstStyle"), ctx.pal, ctx.fonts),
		readList(path(layoutPh, "txBody", "lstStyle"), ctx.pal, ctx.fonts),
	];
	const inheritedBodyPr = [
		path(layoutPh, "txBody", "bodyPr"),
		path(masterPh, "txBody", "bodyPr"),
	].filter(Boolean) as Element[];

	// Theme style reference (p:style) supplies default fill/line/font colour.
	const style =
		kid(sp, "style") ?? kid(layoutPh, "style") ?? kid(masterPh, "style");
	for (const [name, group] of [
		[
			"fillRef",
			["solidFill", "gradFill", "blipFill", "pattFill", "noFill", "grpFill"],
		],
		["lnRef", ["ln"]],
		["effectRef", ["effectLst", "effectDag"]],
	] as const) {
		if (
			kids(spPr).some((e) => (group as readonly string[]).includes(e.localName))
		)
			continue;
		const entry = themeStyle(kid(style, name), ctx);
		if (entry) {
			if (name === "fillRef" && entry.localName === "blipFill")
				fillRels = ctx.pkg.rels(ctx.themePart ?? "");
			if (name === "effectRef")
				for (const effect of kids(entry))
					spPr.appendChild(effect.cloneNode(true));
			else spPr.appendChild(entry);
		}
	}
	const styleFill = ctx.pal.resolve(kid(style, "fillRef"));
	const styleLine = ctx.pal.resolve(kid(style, "lnRef"));
	const styleFont = ctx.pal.resolve(kid(style, "fontRef"));
	if (styleFont)
		inheritedLists.push([...Array(9)].map(() => ({ color: styleFont })));

	const fill = ctx.pal.fill(spPr);
	const ln = kid(spPr, "ln");
	const lnFill =
		ln && kid(ln, "noFill")
			? null
			: (ctx.pal.resolve(kid(ln, "solidFill")) ?? styleLine);
	const lnW = ln ? px(attrOf(ln, "w") ?? "12700") : 0.75;
	const geom = presetName(attrOf(kid(spPr, "prstGeom"), "prst") ?? "rect");
	const handles: Handles = {};
	for (const gd of kids(path(spPr, "prstGeom", "avLst"), "gd")) {
		const value = Number(attrOf(gd, "fmla")?.split(" ")[1]);
		if (Number.isFinite(value)) handles[attrOf(gd, "name") ?? ""] = value;
	}
	const mapped = ctx.map(box);
	const paths = kid(spPr, "custGeom")
		? readPaths(kid(spPr, "custGeom"), box)
		: (presetPaths(geom, mapped.w, mapped.h, handles) ?? []).map((p) => ({
				...p,
				w: Math.max(1, mapped.w),
				h: Math.max(1, mapped.h),
			}));
	const arrow = (end: string) => {
		const type = attrOf(kid(ln, end), "type");
		return (type && type !== "none") || undefined;
	};
	const blip = relId(path(spPr, "blipFill", "blip"), "embed");
	const blipRel = blip ? fillRels.get(blip) : undefined;

	const text = readTextBody(
		kid(sp, "txBody"),
		ctx,
		inheritedLists,
		inheritedBodyPr,
	);
	// A SmartArt shape says separately where its text sits.
	const textBox = text ? readXfrm(kid(sp, "txXfrm")) : null;

	out.push({
		kind: "shape",
		...mapped,
		geom,
		gradient: ctx.pal.gradient(spPr),
		shadow: ctx.pal.shadow(spPr),
		paths: paths.length ? paths : undefined,
		image:
			blipRel && !blipRel.external
				? ctx.pkg.wantMedia(blipRel.target)
				: undefined,
		fill: fill === null ? undefined : (fill ?? styleFill),
		line:
			lnFill && (ln || style)
				? {
						color: lnFill,
						width: Math.max(0.5, lnW),
						dash:
							!!path(ln, "prstDash") &&
							attrOf(path(ln, "prstDash"), "val") !== "solid",
						head: arrow("headEnd"),
						tail: arrow("tailEnd"),
					}
				: undefined,
		radius:
			geom === "roundRect"
				? Math.min(mapped.w, mapped.h) *
					Math.max(0, Math.min(0.5, (handles.adj ?? 16667) / 100000))
				: undefined,
		imageOpacity: pictureEffects(kid(spPr, "blipFill")).opacity,
		imageFilter: pictureEffects(kid(spPr, "blipFill")).imageFilter,
		imageCrop: pictureCrop(kid(spPr, "blipFill")),
		text: textBox ? undefined : text,
	});
	if (textBox)
		out.push({ kind: "shape", ...ctx.map(textBox), geom: "rect", text });
}

/** What a picture stands for, where it is not only a picture. */
function mediaOf(pic: Element): "video" | "sound" | undefined {
	const names = kids(path(pic, "nvPicPr", "nvPr")).map((c) => c.localName);
	if (names.some((n) => n === "videoFile" || n === "quickTimeFile"))
		return "video";
	return names.some((n) => /^(audioFile|wavAudioFile|audioCd)$/.test(n))
		? "sound"
		: undefined;
}

function readPicture(pic: Element, ctx: Context, out: SlideElement[]) {
	// One put into a placeholder has no place of its own: the layout, or
	// the master, says where it goes and what frame it has.
	const ph = placeholderOf(pic);
	const layoutPh = ph ? layoutPlaceholder(ctx.layoutTree, ph) : null;
	const box =
		readXfrm(path(pic, "spPr", "xfrm")) ??
		readXfrm(path(layoutPh, "spPr", "xfrm")) ??
		(ph
			? readXfrm(
					path(masterPlaceholder(ctx.masterTree, ph.type), "spPr", "xfrm"),
				)
			: null);
	if (!box) return;
	const embed = relId(path(pic, "blipFill", "blip"), "embed");
	const rel = embed ? ctx.rels.get(embed) : undefined;
	const src = rel && !rel.external ? ctx.pkg.wantMedia(rel.target) : null;
	const crop = pictureCrop(kid(pic, "blipFill"));
	const mapped = ctx.map(box);
	const prst =
		attrOf(path(pic, "spPr", "prstGeom"), "prst") ??
		attrOf(path(layoutPh, "spPr", "prstGeom"), "prst");
	out.push({
		kind: "image",
		...mapped,
		src,
		alt: attrOf(path(pic, "nvPicPr", "cNvPr"), "descr") || undefined,
		crop,
		...pictureEffects(kid(pic, "blipFill")),
		shadow: ctx.pal.shadow(kid(pic, "spPr")),
		round:
			prst === "ellipse"
				? "ellipse"
				: prst === "roundRect"
					? Math.min(mapped.w, mapped.h) * 0.1667
					: undefined,
		media: mediaOf(pic),
	});
}

/**
 * SmartArt. The file keeps the diagram as data plus, since Office
 * 2010, the shapes it was last laid out as: a drawing part, named by
 * the data model's `dataModelExt`. Those shapes are drawn as they
 * are, placed inside the frame. False when the file has none.
 */
function readDiagram(
	data: Element | null,
	box: Box,
	ctx: Context,
	out: SlideElement[],
): boolean {
	if (ctx.depth >= MAX_TREE_DEPTH) return false;
	const model = ctx.rels.get(relId(kid(data, "relIds"), "dm") ?? "");
	const modelDoc = model && !model.external ? ctx.pkg.xml(model.target) : null;
	const named = attrOf(
		modelDoc?.getElementsByTagNameNS("*", "dataModelExt")[0],
		"relId",
	);
	const drawings = [...ctx.rels.values()].filter((r) =>
		r.type.endsWith("/diagramDrawing"),
	);
	const rel =
		(named ? ctx.rels.get(named) : undefined) ??
		(drawings.length === 1 ? drawings[0] : undefined);
	if (!rel || rel.external || ctx.visited.has(rel.target)) return false;
	const tree = kid(ctx.pkg.xml(rel.target)?.documentElement, "spTree");
	if (!tree) return false;
	const before = out.length;
	const parent = ctx.map;
	ctx.visited.add(rel.target);
	try {
		readTree(
			tree,
			{
				...ctx,
				part: rel.target,
				rels: ctx.pkg.rels(rel.target),
				layoutTree: null,
				masterTree: null,
				depth: ctx.depth + 1,
				// The drawing's coordinates start at the frame's corner.
				map: (b) => parent({ ...b, x: box.x + b.x, y: box.y + b.y }),
			},
			out,
			false,
		);
	} finally {
		ctx.visited.delete(rel.target);
	}
	return out.length > before;
}

function readFrame(frame: Element, ctx: Context, out: SlideElement[]) {
	if (ctx.depth >= MAX_TREE_DEPTH) return;
	const box = readXfrm(kid(frame, "xfrm"));
	if (!box) return;
	const data = path(frame, "graphic", "graphicData");
	const tbl = kid(data, "tbl");
	if (!tbl) {
		const uri = attrOf(data, "uri") ?? "";
		const chartRel = ctx.rels.get(relId(kid(data, "chart"), "id") ?? "");
		const chartDoc =
			chartRel && !chartRel.external ? ctx.pkg.xml(chartRel.target) : null;
		if (chartDoc) {
			let chart: Chart | null = null;
			try {
				chart = readChart(chartDoc, {
					resolve: (holder) => ctx.pal.resolve(kid(holder, "solidFill")),
					accent: (n) => ctx.pal.accent(n),
				});
			} catch {
				// An odd chart part must not cost the whole deck.
			}
			if (chart) {
				out.push({ kind: "chart", ...ctx.map(box), chart });
				return;
			}
		}
		if (uri.includes("diagram") && readDiagram(data, box, ctx, out)) return;
		const label = uri.includes("chart")
			? msg("Chart preview unavailable")
			: uri.includes("diagram")
				? msg("Diagram")
				: msg("Embedded object");
		out.push({ kind: "placeholder", ...ctx.map(box), label });
		return;
	}
	const cols = kids(kid(tbl, "tblGrid"), "gridCol").map((c) =>
		px(attrOf(c, "w")),
	);
	const tblPr = kid(tbl, "tblPr");
	const trs = kids(tbl, "tr");
	const rows = trs.map((tr, ri) => ({
		h: px(attrOf(tr, "h")),
		cells: kids(tr, "tc").map((tc, ci) => {
			// What the table's style gives a cell in this place.
			const look = ctx.tableStyles.cell(
				tblPr,
				ri,
				ci,
				trs.length,
				Math.max(cols.length, 1),
			);
			const cellText: Level = {};
			if (look.bold) cellText.bold = true;
			if (look.italic) cellText.italic = true;
			const inkColor = ctx.pal.resolve(look.ink);
			if (inkColor) cellText.color = inkColor;
			const text = readTextBody(
				kid(tc, "txBody"),
				ctx,
				[ctx.masterStyles.other, Array(9).fill(cellText)],
				[],
			) ?? {
				paras: [],
				anchor: "top" as const,
				insets: [9.6, 4.8, 9.6, 4.8] as [number, number, number, number],
				wrap: true,
				vertical: false,
			};
			const tcPr = kid(tc, "tcPr");
			const ownFill = ctx.pal.fill(tcPr);
			const fill =
				ownFill === undefined
					? ctx.pal.fill(
							look.fillRef ? asProps(themeStyle(look.fillRef, ctx)) : look.fill,
						)
					: ownFill;
			const filled = relId(path(tcPr, "blipFill", "blip"), "embed");
			const picture = filled ? ctx.rels.get(filled) : undefined;
			text.insets = ["marL", "marT", "marR", "marB"].map((n, i) =>
				tcPr?.hasAttribute(n) ? px(attrOf(tcPr, n)) : text.insets[i],
			) as [number, number, number, number];
			const anchor = attrOf(tcPr, "anchor");
			if (anchor)
				text.anchor =
					anchor === "ctr" ? "middle" : anchor === "b" ? "bottom" : "top";
			const border = (name: string, side: keyof typeof look.lines) => {
				const styled = look.lines[side];
				const line =
					kid(tcPr, name) ??
					(styled?.localName === "lnRef" ? themeStyle(styled, ctx) : styled);
				if (!line || kid(line, "noFill")) return "none";
				const color = ctx.pal.resolve(kid(line, "solidFill")) ?? "#000000";
				const width = px(attrOf(line, "w") ?? "12700");
				const dash = attrOf(kid(line, "prstDash"), "val");
				return `${width}px ${dash && dash !== "solid" ? "dashed" : "solid"} ${color}`;
			};
			const borders = {
				top: border("lnT", "top"),
				right: border("lnR", "right"),
				bottom: border("lnB", "bottom"),
				left: border("lnL", "left"),
			};
			return {
				text,
				fill: fill ?? undefined,
				image:
					picture && !picture.external
						? ctx.pkg.wantMedia(picture.target)
						: undefined,
				borders,
				span: Number(attrOf(tc, "gridSpan") ?? 1),
				rowSpan: Number(attrOf(tc, "rowSpan") ?? 1),
				hidden: xmlBool(attrOf(tc, "hMerge")) || xmlBool(attrOf(tc, "vMerge")),
			};
		}),
	}));
	const tableRtl = attrOf(tblPr, "rtl");
	out.push({
		kind: "table",
		...ctx.map(box),
		cols,
		rows,
		rtl: tableRtl === "1" || tableRtl === "true" || undefined,
	});
}

function readTree(
	tree: Element | null,
	ctx: Context,
	out: SlideElement[],
	inheritOnly: boolean,
) {
	if (!tree || ctx.depth >= MAX_TREE_DEPTH || hiddenObject(tree)) return;
	for (const el of kids(tree)) {
		if (hiddenObject(el)) continue;
		switch (el.localName) {
			case "sp":
			case "cxnSp":
				readShape(el, ctx, out, inheritOnly);
				break;
			case "pic":
				readPicture(el, ctx, out);
				break;
			case "graphicFrame":
				readFrame(el, ctx, out);
				break;
			case "grpSp": {
				const xfrm = path(el, "grpSpPr", "xfrm");
				const outer = readXfrm(xfrm);
				const chOff = kid(xfrm, "chOff");
				const chExt = kid(xfrm, "chExt");
				if (!outer || !chOff || !chExt) {
					readTree(el, { ...ctx, depth: ctx.depth + 1 }, out, inheritOnly);
					break;
				}
				const inner = {
					x: px(attrOf(chOff, "x")),
					y: px(attrOf(chOff, "y")),
					w: px(attrOf(chExt, "cx")) || outer.w || 1,
					h: px(attrOf(chExt, "cy")) || outer.h || 1,
				};
				const parent = ctx.map;
				readTree(
					el,
					{
						...ctx,
						depth: ctx.depth + 1,
						map: (b) => parent(inGroup(outer, inner, b)),
					},
					out,
					inheritOnly,
				);
				break;
			}
			case "AlternateContent": {
				const supported = new Set([
					"http://schemas.openxmlformats.org/presentationml/2006/main",
					"http://schemas.openxmlformats.org/drawingml/2006/main",
				]);
				const choice = kids(el, "Choice").find((c) => {
					const required = (attrOf(c, "Requires") ?? "")
						.trim()
						.split(/\s+/)
						.filter(Boolean);
					return (
						required.length > 0 &&
						required.every((prefix) =>
							supported.has(c.lookupNamespaceURI(prefix) ?? ""),
						)
					);
				});
				const content = choice ?? kid(el, "Fallback");
				if (content)
					readTree(content, { ...ctx, depth: ctx.depth + 1 }, out, inheritOnly);
				break;
			}
		}
	}
}

function backgroundPicture(
	fill: Element | null,
	rels: Context["rels"],
	ctx: Context,
): string | undefined {
	const rel = rels.get(relId(kid(fill, "blip"), "embed") ?? "");
	// A Windows drawing cannot be shown: the background under it is.
	return rel && !rel.external && !/\.[ew]mf$/i.test(rel.target)
		? `media:${ctx.pkg.wantMedia(rel.target)}`
		: undefined;
}

function background(cSld: Element | null, ctx: Context): string | undefined {
	const bg = kid(cSld, "bg");
	if (!bg) return undefined;
	const bgPr = kid(bg, "bgPr");
	if (bgPr) {
		return (
			backgroundPicture(kid(bgPr, "blipFill"), ctx.rels, ctx) ??
			ctx.pal.fill(bgPr) ??
			undefined
		);
	}
	const ref = kid(bg, "bgRef");
	const entry = themeStyle(ref, ctx);
	if (entry?.localName === "blipFill")
		return backgroundPicture(entry, ctx.pkg.rels(ctx.themePart ?? ""), ctx);
	if (entry) return ctx.pal.fill(asProps(entry)) ?? undefined;
	return ref ? ctx.pal.resolve(ref) : undefined;
}

// ---------- Entry ----------

/** The whole deck at once (tests, small files). */
export function parsePptx(bytes: Uint8Array): Presentation {
	const steps = readDeck(bytes);
	for (;;) {
		const step = steps.next();
		if (step.done) return step.value;
	}
}

/** Let the page breathe: a task boundary that timers' background
 * throttling does not stretch. */
const pause = () =>
	new Promise<void>((resolve) => {
		const channel = new MessageChannel();
		channel.port1.onmessage = () => resolve();
		channel.port2.postMessage(0);
	});

/**
 * The same deck, read without freezing the page: parsing needs the
 * DOM, so it cannot move to a worker, but it hands control back
 * between slides so a long deck opens with the spinner turning and
 * the Back button working. Aborting stops it at the next pause.
 */
export async function parsePptxAsync(
	bytes: Uint8Array,
	signal?: AbortSignal,
): Promise<Presentation> {
	const steps = readDeck(bytes);
	let since = performance.now();
	for (;;) {
		const step = steps.next();
		if (step.done) return step.value;
		if (step.value) {
			const pkg = step.value;
			try {
				await pkg.loadMediaAsync(signal);
				await pkg.drawTiffs(signal);
				if (signal?.aborted) throw new DOMException("aborted", "AbortError");
			} catch (error) {
				pkg.dispose();
				throw error;
			}
			continue;
		}
		if (performance.now() - since < 12) continue;
		await pause();
		if (signal?.aborted) throw new DOMException("aborted", "AbortError");
		since = performance.now();
	}
}

/** Reads the deck, yielding after the archive is open and after each
 * slide. Given the package, the async reader loads its pictures. */
function* readDeck(
	bytes: Uint8Array,
): Generator<Pkg | undefined, Presentation> {
	yield;
	const files = guardedUnzip(bytes, {
		filter: (f) => f.name.endsWith(".xml") || f.name.endsWith(".rels"),
	});
	yield;
	const pkg = new Pkg(files, bytes);
	const presentation = pkg.xml("ppt/presentation.xml");
	if (!presentation) throw new Error("corrupt: missing presentation.xml");
	const root = presentation.documentElement;
	const size = kid(root, "sldSz");
	const width = px(attrOf(size, "cx")) || 960;
	const height = px(attrOf(size, "cy")) || 540;
	const presRels = pkg.rels("ppt/presentation.xml");
	const defaultText = kid(root, "defaultTextStyle");
	const tableStyles = readTableStyles(
		pkg.xml("ppt/tableStyles.xml")?.documentElement ?? null,
	);
	const slideParts = kids(kid(root, "sldIdLst"), "sldId")
		.map((s) => presRels.get(relId(s, "id") ?? "")?.target)
		.filter((t): t is string => !!t);

	const slides: Slide[] = [];
	const masterCache = new Map<
		string,
		{
			doc: Document | null;
			theme: ColorMap;
			fonts: Fonts;
			formatScheme: Element | null;
			themePart: string;
		}
	>();

	for (const part of slideParts) {
		const slideDoc = pkg.xml(part);
		if (!slideDoc) continue;
		const rels = pkg.rels(part);
		const layoutPart =
			[...rels.values()].find((r) => r.type.endsWith("/slideLayout"))?.target ??
			"";
		const layoutDoc = pkg.xml(layoutPart);
		const layoutRels = pkg.rels(layoutPart);
		const masterPart =
			[...layoutRels.values()].find((r) => r.type.endsWith("/slideMaster"))
				?.target ?? "";
		let master = masterCache.get(masterPart);
		if (!master) {
			// A deck without a readable master still shows its slides.
			const doc = pkg.xml(masterPart);
			const themePart =
				[...pkg.rels(masterPart).values()].find((r) =>
					r.type.endsWith("/theme"),
				)?.target ?? "";
			const themeDoc = pkg.xml(themePart);
			const theme: ColorMap = {};
			const scheme = themeDoc?.getElementsByTagNameNS("*", "clrScheme")[0];
			for (const c of kids(scheme)) {
				const v = kid(c, "srgbClr") ?? kid(c, "sysClr");
				theme[c.localName] =
					attrOf(v, "val") === "windowText"
						? "000000"
						: (attrOf(v, "lastClr") ?? attrOf(v, "val") ?? "000000");
			}
			const fontScheme = themeDoc?.getElementsByTagNameNS("*", "fontScheme")[0];
			const face = (n: string) =>
				attrOf(path(kid(fontScheme, n), "latin"), "typeface") ?? "Calibri";
			master = {
				doc,
				theme,
				fonts: new Fonts(face("majorFont"), face("minorFont")),
				themePart,
				formatScheme:
					themeDoc?.getElementsByTagNameNS("*", "fmtScheme")[0] ?? null,
			};
			masterCache.set(masterPart, master);
		}
		const masterRoot = master.doc?.documentElement ?? null;
		let clrMap: ColorMap = { bg1: "lt1", tx1: "dk1", bg2: "lt2", tx2: "dk2" };
		for (const a of Array.from(kid(masterRoot, "clrMap")?.attributes ?? []))
			clrMap[a.localName] = a.value;
		const masterMap = { ...clrMap };
		for (const root of [layoutDoc?.documentElement, slideDoc.documentElement]) {
			if (path(root, "clrMapOvr", "masterClrMapping"))
				clrMap = { ...masterMap };
			const override = path(root, "clrMapOvr", "overrideClrMapping");
			for (const a of Array.from(override?.attributes ?? []))
				clrMap[a.localName] = a.value;
		}
		const pal = new Palette(master.theme, clrMap);
		const txStyles = kid(masterRoot, "txStyles");
		const masterStyles = {
			title: readList(kid(txStyles, "titleStyle"), pal, master.fonts),
			body: readList(kid(txStyles, "bodyStyle"), pal, master.fonts),
			// Text outside the placeholders follows the deck's own default;
			// PowerPoint passes over the master's "other" style when it has one.
			other: readList(
				kids(defaultText).length ? defaultText : kid(txStyles, "otherStyle"),
				pal,
				master.fonts,
			),
		};
		const slideRoot = slideDoc.documentElement;
		const layoutRoot = layoutDoc?.documentElement ?? null;
		const masterTree = path(masterRoot, "cSld", "spTree");
		const layoutTree = path(layoutRoot, "cSld", "spTree");
		const base = {
			pkg,
			pal,
			fonts: master.fonts,
			layoutTree,
			masterTree,
			masterStyles,
			tableStyles,
			formatScheme: master.formatScheme,
			layoutPart,
			masterPart,
			themePart: master.themePart,
			map: (b: Box) => b,
		};
		const ctxFor = (p: string, r: Context["rels"]): Context => ({
			...base,
			part: p,
			rels: r,
			visited: new Set(p ? [p] : []),
			depth: 0,
		});

		const elements: SlideElement[] = [];
		const showMaster = (el: Element | null) =>
			xmlBool(attrOf(el, "showMasterSp")?.trim(), true);
		if (showMaster(slideRoot) && showMaster(layoutRoot)) {
			readTree(
				masterTree,
				ctxFor(masterPart, pkg.rels(masterPart)),
				elements,
				true,
			);
		}
		if (showMaster(slideRoot))
			readTree(layoutTree, ctxFor(layoutPart, layoutRels), elements, true);
		const slideCtx = ctxFor(part, rels);
		readTree(path(slideRoot, "cSld", "spTree"), slideCtx, elements, false);

		const bg =
			background(kid(slideRoot, "cSld"), slideCtx) ??
			background(kid(layoutRoot, "cSld"), ctxFor(layoutPart, layoutRels)) ??
			background(
				kid(masterRoot, "cSld"),
				ctxFor(masterPart, pkg.rels(masterPart)),
			) ??
			"#ffffff";

		// Speaker notes, as plain text.
		const notesPart = [...rels.values()].find((r) =>
			r.type.endsWith("/notesSlide"),
		)?.target;
		const notesDoc = notesPart ? pkg.xml(notesPart) : null;
		let notes: string | undefined;
		if (notesDoc) {
			const texts: string[] = [];
			for (const sp of Array.from(notesDoc.getElementsByTagNameNS("*", "sp"))) {
				if (placeholderOf(sp)?.type !== "body" || hiddenObject(sp)) continue;
				let group = sp.parentElement;
				while (group && !hiddenObject(group)) group = group.parentElement;
				if (group) continue;
				for (const p of Array.from(sp.getElementsByTagNameNS("*", "p"))) {
					const line = Array.from(p.getElementsByTagNameNS("*", "t"))
						.map((t) => t.textContent)
						.join("");
					if (line.trim()) texts.push(line);
				}
			}
			notes = texts.join("\n") || undefined;
		}
		slides.push({
			background: bg,
			elements,
			notes,
			// PowerPoint marks a hidden slide show="0" on its root.
			...(!xmlBool(attrOf(slideRoot, "show")?.trim(), true)
				? { hidden: true }
				: {}),
		});
		yield;
	}

	// The async reader unpacks the pictures here, and converts TIFFs.
	yield pkg;
	pkg.loadMedia();
	const resolveSrc = (src: string | null) =>
		src ? (pkg.media.get(src) ?? null) : null;
	for (const slide of slides) {
		if (slide.background.startsWith("media:")) {
			const url = pkg.media.get(slide.background.slice(6));
			slide.background = url
				? `center / 100% 100% no-repeat url("${url}")`
				: "#ffffff";
		}
		slide.elements = slide.elements.flatMap((el): SlideElement[] => {
			if (el.kind === "image") el.src = resolveSrc(el.src);
			if (el.kind === "table")
				for (const { cells } of el.rows)
					for (const cell of cells)
						if (cell.image) cell.image = resolveSrc(cell.image) ?? undefined;
			if (el.kind !== "shape" || !el.image) return [el];
			el.image = resolveSrc(el.image) ?? undefined;
			if (el.image) return [el];
			// Its flat style colour would pass for the slide's own design: the
			// same labelled box as for any other picture says one is missing.
			const { x, y, w, h, rot, flipH, flipV } = el;
			return [
				{ kind: "image", x, y, w, h, rot, flipH, flipV, src: null },
				{ ...el, fill: undefined, gradient: undefined },
			];
		});
	}

	return {
		width,
		height,
		slides,
		dispose() {
			pkg.dispose();
		},
	};
}
