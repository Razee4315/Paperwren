/**
 * A note as a PDF. Each page is drawn on a canvas, the way text in a
 * script the PDF fonts lack is drawn in Fill & sign, so Urdu and Chinese
 * notes come out the same as English ones. The words are pictures in
 * the copy: it reads and prints as written, but they cannot be selected.
 */

import { type Note, type NoteStroke, SKETCH_WIDTH } from "@/lib/notes";
import { PAPER } from "@/lib/pdfTools";
import { curve } from "@/screens/tools/ink";

/** A4 at 150 dots to the inch. */
const WIDTH = 1240;
const HEIGHT = 1754;
const MARGIN = 110;
const TITLE = 46;
const BODY = 30;
const LINE = 44;

const RTL = /[֐-ࣿיִ-﷿ﹰ-ﻼ]/;

interface Sheet {
	canvas: HTMLCanvasElement;
	ctx: CanvasRenderingContext2D;
}

function newSheet(): Sheet {
	const canvas = document.createElement("canvas");
	try {
		canvas.width = WIDTH;
		canvas.height = HEIGHT;
		const ctx = canvas.getContext("2d");
		if (!ctx) throw new Error("no canvas");
		ctx.fillStyle = "#fff";
		ctx.fillRect(0, 0, WIDTH, HEIGHT);
		return { canvas, ctx };
	} catch (error) {
		canvas.width = canvas.height = 0;
		throw error;
	}
}

/** A paragraph as lines that fit, broken at spaces, or anywhere in a
 * word (or a script without spaces) too long for a line. */
function* linesOf(
	text: string,
	width: number,
	measure: (text: string) => number,
): Generator<string> {
	if (!text) {
		yield "";
		return;
	}
	let line = "";
	for (const [word] of text.matchAll(/\S*\s|\S+$/gu)) {
		if (measure(line + word) <= width) {
			line += word;
			continue;
		}
		if (line) yield line.trimEnd();
		line = "";
		for (const char of word) {
			if (line && measure(line + char) > width) {
				yield line;
				line = "";
			}
			line += char;
		}
	}
	if (line) yield line.trimEnd();
}

export function wrapText(
	text: string,
	width: number,
	measure: (text: string) => number,
): string[] {
	return Array.from(linesOf(text, width, measure));
}

/** One page's share of a sketch: `top` is how far down the sketch this
 * page begins, on a sheet SKETCH_WIDTH across. */
function drawStrokes(
	ctx: CanvasRenderingContext2D,
	strokes: NoteStroke[],
	y: number,
	top: number,
	tall: number,
) {
	const scale = (WIDTH - MARGIN * 2) / SKETCH_WIDTH;
	ctx.save();
	ctx.beginPath();
	ctx.rect(MARGIN, y, WIDTH - MARGIN * 2, tall * scale);
	ctx.clip();
	ctx.translate(MARGIN, y - top * scale);
	ctx.scale(scale, scale);
	ctx.lineCap = "round";
	ctx.lineJoin = "round";
	for (const stroke of strokes) {
		ctx.strokeStyle = stroke.color;
		ctx.lineWidth = stroke.width;
		ctx.stroke(new Path2D(curve(stroke.points, SKETCH_WIDTH, SKETCH_WIDTH)));
	}
	ctx.restore();
}

/** Finish one page before allocating the next. The PDF itself still grows
 * with every page. Embedding now lets pdf-lib discard the decoded pixels
 * instead of holding every image until save(). */
export async function noteToPdf(
	note: Note,
	{
		signal,
		progress,
	}: {
		signal?: AbortSignal;
		progress?: (pages: number) => void;
	} = {},
): Promise<Uint8Array> {
	const check = () => {
		if (signal?.aborted) throw new DOMException("Cancelled", "AbortError");
	};
	check();
	const { PDFDocument } = await import("@cantoo/pdf-lib");
	check();
	const doc = await PDFDocument.create();
	check();
	const family = getComputedStyle(document.body).fontFamily;
	let sheet = newSheet();
	let y = MARGIN;
	let pages = 0;
	const release = () => {
		sheet.canvas.width = sheet.canvas.height = 0;
	};
	const finish = async () => {
		check();
		const blob = await new Promise<Blob | null>((resolve) =>
			sheet.canvas.toBlob(resolve, "image/png"),
		);
		release();
		check();
		if (!blob) throw new Error("Could not encode page");
		const png = await blob.arrayBuffer();
		check();
		const image = await doc.embedPng(png);
		check();
		await image.embed();
		check();
		// Match the 24-point margins used by imagesToPdf on A4 paper.
		const [pw, ph] = PAPER.a4;
		const ratio = Math.min((pw - 48) / WIDTH, (ph - 48) / HEIGHT);
		const width = WIDTH * ratio;
		const height = HEIGHT * ratio;
		doc.addPage([pw, ph]).drawImage(image, {
			x: (pw - width) / 2,
			y: (ph - height) / 2,
			width,
			height,
		});
		pages++;
		progress?.(pages);
		check();
	};
	const turn = async () => {
		await finish();
		sheet = newSheet();
		y = MARGIN;
	};
	const write = async (
		text: string,
		size: number,
		bold: boolean,
		lead: number,
	) => {
		const font = `${bold ? "700 " : ""}${size}px ${family}`;
		sheet.ctx.font = font;
		const measure = (s: string) => sheet.ctx.measureText(s).width;
		for (const line of linesOf(text, WIDTH - MARGIN * 2, measure)) {
			if (y + lead > HEIGHT - MARGIN) await turn();
			const { ctx } = sheet;
			ctx.font = font;
			ctx.fillStyle = "#111";
			ctx.textBaseline = "top";
			const rtl = RTL.test(line);
			ctx.direction = rtl ? "rtl" : "ltr";
			ctx.textAlign = rtl ? "right" : "left";
			ctx.fillText(line, rtl ? WIDTH - MARGIN : MARGIN, y);
			y += lead;
		}
	};
	try {
		if (note.title.trim()) {
			await write(note.title.trim(), TITLE, true, TITLE * 1.3);
			y += 24;
		}
		const scale = (WIDTH - MARGIN * 2) / SKETCH_WIDTH;
		for (const block of note.blocks) {
			check();
			if (block.kind === "text") {
				for (const paragraph of block.text.trimEnd().split("\n"))
					await write(paragraph, BODY, false, LINE);
				y += 16;
				continue;
			}
			if (!block.strokes.length) continue;
			// Never spread the sketch's points into a function call. A
			// dense note can exceed the engine's argument limit.
			let lowest = Number.NEGATIVE_INFINITY;
			for (const stroke of block.strokes)
				for (const point of stroke.points) lowest = Math.max(lowest, point[1]);
			const end = Math.min(block.height, lowest * SKETCH_WIDTH + 40);
			let done = 0;
			while (done < end) {
				if (HEIGHT - MARGIN - y < 80) await turn();
				const room = (HEIGHT - MARGIN - y) / scale;
				const tall = Math.min(room, end - done);
				drawStrokes(sheet.ctx, block.strokes, y, done, tall);
				done += tall;
				y += tall * scale;
			}
			y += 24;
		}
		await finish();
		const result = await doc.save();
		check();
		return result;
	} finally {
		release();
	}
}
