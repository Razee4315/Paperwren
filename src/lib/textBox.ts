/**
 * A text box on a page: its words laid out to its width, the same way
 * on screen and in a saved copy, and drawn as a picture for the copy.
 */

import { startsRtl } from "./bidi";
import type { LabelPicture, Markup, TextPicture } from "./pdfMarkup";

type TextMark = Extract<Markup, { kind: "text" }>;

const FONT = 'system-ui, "Segoe UI", Roboto, "Noto Sans", Arial, sans-serif';
export const LINE_HEIGHT = 1.3;
/** Pixels in a saved text box for each point: sharp when zoomed. */
const SHARPNESS = 3;

export const textFont = (size: number) => `${size}px ${FONT}`;

let measurer: CanvasRenderingContext2D | null = null;

function measure(): CanvasRenderingContext2D | null {
	measurer ??= document.createElement("canvas").getContext("2d");
	return measurer;
}

let segmenter: Intl.Segmenter | undefined;

/** Keep combining marks, emoji modifiers and joined emoji together, even
 * on older readers without Intl.Segmenter. */
function* graphemes(word: string): Generator<string> {
	if (typeof Intl.Segmenter === "function") {
		segmenter ??= new Intl.Segmenter(undefined, { granularity: "grapheme" });
		for (const part of segmenter.segment(word)) yield part.segment;
		return;
	}
	let cluster = "";
	for (const char of word) {
		if (
			cluster &&
			!/[\p{Mark}\p{Emoji_Modifier}\u200d]/u.test(char) &&
			!cluster.endsWith("\u200d") &&
			!(
				/^\p{Regional_Indicator}$/u.test(cluster) &&
				/\p{Regional_Indicator}/u.test(char)
			)
		) {
			yield cluster;
			cluster = "";
		}
		cluster += char;
	}
	if (cluster) yield cluster;
}

/** The lines `text` falls into at `size` points, `width` points wide. */
export function layoutText(
	text: string,
	size: number,
	width: number,
	widthOf?: (line: string) => number,
): string[] {
	const ctx = widthOf ? null : measure();
	if (ctx) ctx.font = textFont(size);
	const wide = (line: string) =>
		widthOf?.(line) ?? ctx?.measureText(line).width ?? line.length * size * 0.5;
	const lines: string[] = [];
	for (const paragraph of text.split("\n")) {
		let line = "";
		for (const word of paragraph.split(/\s+/).filter(Boolean)) {
			const next = line ? `${line} ${word}` : word;
			if (wide(next) <= width) {
				line = next;
				continue;
			}
			if (line) lines.push(line);
			if (wide(word) <= width) {
				line = word;
				continue;
			}
			line = "";
			for (const part of graphemes(word)) {
				if (line && wide(line + part) > width) {
					lines.push(line);
					line = "";
				}
				line += part;
			}
		}
		lines.push(line);
	}
	return lines;
}

/** How tall a text box is, in points. */
export const textHeight = (lines: string[], size: number) =>
	Math.max(1, lines.length) * size * LINE_HEIGHT;

export class TextOverflow extends Error {}

/** Old boxes may predate wrapping. Never export a clipped picture. */
export function fitsText(mark: TextMark, pw: number, ph: number): boolean {
	const width = mark.w * pw;
	const lines = layoutText(mark.text, mark.size, width);
	const ctx = measure();
	return (
		mark.x >= 0 &&
		mark.y >= 0 &&
		mark.x + mark.w <= 1.000001 &&
		mark.y + mark.h <= 1.000001 &&
		textHeight(lines, mark.size) <= mark.h * ph + 0.01 &&
		lines.every((line) => (ctx?.measureText(line).width ?? 0) <= width + 0.01)
	);
}

/** Write a text box's lines from the top left of (0, 0), `width` wide. */
export function paintText(
	ctx: CanvasRenderingContext2D,
	lines: string[],
	size: number,
	width: number,
	color: string,
) {
	ctx.font = textFont(size);
	ctx.fillStyle = color;
	ctx.textBaseline = "top";
	lines.forEach((line, i) => {
		const rtl = startsRtl(line);
		ctx.direction = rtl ? "rtl" : "ltr";
		ctx.textAlign = rtl ? "right" : "left";
		ctx.fillText(line, rtl ? width : 0, i * size * LINE_HEIGHT);
	});
}

/** The words on a measurement: their size, and how far over the middle
 * of what was measured they stand, in points. */
export const LABEL_SIZE = 11;
export const LABEL_LIFT = 5;
export const labelFont = `600 ${textFont(LABEL_SIZE)}`;

/** Write a measurement's words with their middle at `x` and their foot
 * on `y`, with white around the letters so a line under them does not
 * run through them. */
export function paintLabel(
	ctx: CanvasRenderingContext2D,
	text: string,
	x: number,
	y: number,
	color: string,
) {
	ctx.font = labelFont;
	ctx.textAlign = "center";
	ctx.textBaseline = "alphabetic";
	ctx.lineJoin = "round";
	ctx.lineWidth = 3;
	ctx.strokeStyle = "#fff";
	ctx.strokeText(text, x, y);
	ctx.fillStyle = color;
	ctx.fillText(text, x, y);
}

const pngOf = async (canvas: HTMLCanvasElement) => {
	const blob = await new Promise<Blob | null>((done) =>
		canvas.toBlob(done, "image/png"),
	);
	if (!blob) throw new Error("text picture");
	return new Uint8Array(await blob.arrayBuffer());
};

/** A measurement's words as a PNG: a picture, as a text box is, so that
 * any script and its digits can be written. On white of its own: a clear
 * edge around the white would be drawn grey by most PDF readers. */
export async function labelPicture(
	text: string,
	color: string,
): Promise<LabelPicture> {
	const canvas = document.createElement("canvas");
	const ctx = canvas.getContext("2d");
	if (!ctx) throw new Error("text canvas");
	ctx.font = labelFont;
	const width = Math.ceil(ctx.measureText(text).width) + 6;
	const below = 3;
	const height = LABEL_SIZE + 1 + below;
	canvas.width = width * SHARPNESS;
	canvas.height = height * SHARPNESS;
	ctx.scale(SHARPNESS, SHARPNESS);
	ctx.fillStyle = "#fff";
	ctx.fillRect(0, 0, width, height);
	paintLabel(ctx, text, width / 2, height - below, color);
	const lift = LABEL_LIFT - below;
	return { png: await pngOf(canvas), width, height, lift };
}

/** A text box as a PNG with a clear background. `pw` and `ph` are the
 * page's size in points. */
export async function textPicture(
	mark: TextMark,
	pw: number,
	ph: number,
): Promise<TextPicture | undefined> {
	if (!fitsText(mark, pw, ph)) throw new TextOverflow();
	const width = mark.w * pw;
	const height = mark.h * ph;
	const canvas = document.createElement("canvas");
	canvas.width = Math.max(1, Math.ceil(width * SHARPNESS));
	canvas.height = Math.max(1, Math.ceil(height * SHARPNESS));
	const ctx = canvas.getContext("2d");
	if (!ctx) throw new Error("text canvas");
	ctx.scale(SHARPNESS, SHARPNESS);
	paintText(
		ctx,
		layoutText(mark.text, mark.size, width),
		mark.size,
		width,
		mark.color,
	);
	return { png: await pngOf(canvas) };
}
