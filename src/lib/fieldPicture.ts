/**
 * A form's answer drawn as a picture, for text the PDF's own Helvetica
 * has no letters for (Arabic, Urdu, Russian, Chinese, Hindi and more).
 * Every reader then shows it, and it can become part of the page.
 */

import { startsRtl } from "./bidi";
import { PLAIN_FAMILY } from "./handwriting";
import { wrapLine } from "./lineWrap";

/** The box an answer is written in, in points. */
export interface AnswerBox {
	w: number;
	h: number;
	/** The size the file asks for; none: as large as fits. */
	size?: number;
	multiline: boolean;
	align: "left" | "center" | "right";
	/** A CSS colour. */
	color: string;
}

/** Pixels for each point: sharp when printed. */
const SHARPNESS = 4;
/** No picture larger than this a side. */
const MOST = 4000;
const LEAST_SIZE = 4;
const LINE = 1.2;
const PAD = 2;

/** The lines an answer falls into and the size it is written at: as
 * asked, or smaller where it would not all fit. */
export function layAnswer(
	text: string,
	{ w, h, size, multiline }: AnswerBox,
	widthOf: (line: string, size: number) => number,
): { lines: string[]; size: number } {
	const room = Math.max(1, w - PAD * 2);
	const said = multiline
		? text.split(/\r\n|\r|\n/)
		: [text.replace(/[\r\n]+/g, " ")];
	let at = size ?? (multiline ? 12 : Math.min(12, h * 0.7));
	for (;;) {
		const now = at;
		const lines = multiline
			? said.flatMap((line) => wrapLine(line, room, (s) => widthOf(s, now)))
			: said;
		const fits =
			lines.every((line) => widthOf(line, now) <= room) &&
			(lines.length * now * LINE <= h || (!multiline && now <= h));
		if (fits || at <= LEAST_SIZE) return { lines, size: at };
		at = Math.max(LEAST_SIZE, at * 0.92);
	}
}

/** The answer as a PNG with a clear background, the size of its box. */
export async function answerPicture(
	text: string,
	box: AnswerBox,
): Promise<Uint8Array> {
	const scale = Math.min(SHARPNESS, MOST / Math.max(box.w, box.h, 1));
	const canvas = document.createElement("canvas");
	canvas.width = Math.max(1, Math.round(box.w * scale));
	canvas.height = Math.max(1, Math.round(box.h * scale));
	try {
		const ctx = canvas.getContext("2d");
		if (!ctx) throw new Error("no canvas");
		const font = (size: number) => `${size}px ${PLAIN_FAMILY}`;
		const { lines, size } = layAnswer(text, box, (line, at) => {
			ctx.font = font(at);
			return ctx.measureText(line).width;
		});
		const rtl = startsRtl(text);
		// A file that says nothing has it on the left: right to left it
		// begins at the right, beside its label.
		const align = box.align === "left" && rtl ? "right" : box.align;
		ctx.scale(scale, scale);
		ctx.font = font(size);
		ctx.fillStyle = box.color;
		ctx.direction = rtl ? "rtl" : "ltr";
		ctx.textAlign = align;
		ctx.textBaseline = "middle";
		const x =
			align === "left" ? PAD : align === "right" ? box.w - PAD : box.w / 2;
		const tall = size * LINE;
		const top = box.multiline ? PAD : (box.h - tall * lines.length) / 2;
		lines.forEach((line, i) => {
			ctx.fillText(line, x, top + tall * (i + 0.5), box.w - PAD * 2);
		});
		const blob = await new Promise<Blob | null>((done) =>
			canvas.toBlob(done, "image/png"),
		);
		if (!blob) throw new Error("no picture");
		return new Uint8Array(await blob.arrayBuffer());
	} finally {
		canvas.width = 0;
		canvas.height = 0;
	}
}
