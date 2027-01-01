/**
 * Notes on paper. On screen a note opens when it is pressed; printed, it
 * was a yellow square without its words. Each note is numbered where it
 * is on the page, and the words are listed on a sheet after the last
 * page, so the page itself stays as it was.
 */

import { hasRtl, startsRtl } from "@/lib/bidi";
import { type DocMark, sortMarks } from "@/lib/docMarks";
import { t, uiDir } from "@/lib/i18n";
import type { TextBox } from "@/lib/pdfMarkup";
import { textFont } from "@/lib/textBox";
import type { PageMap } from "./pdfMarks";

export interface PrintNote {
	number: number;
	/** From 0. */
	page: number;
	/** What the reader wrote. */
	words: string;
	/** What it is about, for a note on a highlight. */
	quote?: string;
	/** Where its number goes: a note's own square, or the end of the
	 * highlighted words. In shares of the page. */
	x: number;
	y: number;
	onWords: boolean;
}

/** In place of words under a black box. */
const HIDDEN = "\u2588".repeat(5);

/** Whether a black box lies on any of these lines: what it hides is said
 * nowhere else. */
function covered(marks: DocMark[], page: number, lines: TextBox[]) {
	return marks.some((mark) => {
		if ((mark.kind as string) !== "blackout" || mark.page !== page)
			return false;
		const box = mark as unknown as TextBox;
		return lines.some(
			(line) =>
				line.x <= box.x + box.w &&
				box.x <= line.x + line.w &&
				line.y + line.h * 0.2 <= box.y + box.h &&
				box.y <= line.y + line.h * 0.8,
		);
	});
}

/** The notes on pages `from` to `to` (from 0), numbered as they are read. */
export function notesToPrint(
	marks: DocMark[],
	from: number,
	to: number,
): PrintNote[] {
	const notes: PrintNote[] = [];
	for (const mark of sortMarks(
		marks.filter((m) => m.kind === "note" || "boxes" in m),
	)) {
		const { page } = mark;
		if (page < from || page > to) continue;
		const number = notes.length + 1;
		if (mark.kind === "note") {
			const { x, y } = mark;
			const words = mark.text.trim();
			if (!words || covered(marks, page, [{ x, y, w: 0, h: 0 }])) continue;
			notes.push({ number, page, words, x, y, onWords: false });
		} else if ("boxes" in mark && mark.note?.trim()) {
			const last = mark.boxes[mark.boxes.length - 1];
			notes.push({
				number,
				page,
				words: mark.note.trim(),
				quote: covered(marks, page, mark.boxes)
					? HIDDEN
					: mark.text.replace(/\s+/g, " ").trim(),
				// Where the words end, in their own direction.
				x: hasRtl(mark.text) ? last.x : last.x + last.w,
				y: last.y,
				onWords: true,
			});
		}
	}
	return notes;
}

/** The paper yellow and brown a note is drawn in (pdfMarks.ts). */
const PAPER = "#ffd93b";
const INK = "#735c0d";
const NUMBER = "#3a2e05";

/** Number the notes of one page on the picture of it. */
export function drawNoteNumbers(
	ctx: CanvasRenderingContext2D,
	notes: PrintNote[],
	page: number,
	{ matrix, pw, ph }: PageMap,
) {
	const here = notes.filter((note) => note.page === page);
	if (!here.length) return;
	ctx.save();
	ctx.transform(...matrix);
	ctx.textAlign = "center";
	ctx.textBaseline = "middle";
	ctx.lineWidth = 0.75;
	for (const note of here) {
		const text = String(note.number);
		let x = note.x * pw;
		const y = note.y * ph;
		let size = text.length > 2 ? 9 : 12;
		if (note.onWords) {
			// Small, beside the words' last line and never off the page.
			const r = 5.5;
			size = text.length > 2 ? 5 : 7;
			x = Math.min(pw - r - 1, Math.max(r + 1, x));
			ctx.fillStyle = PAPER;
			ctx.strokeStyle = INK;
			ctx.beginPath();
			ctx.arc(x, y, r, 0, Math.PI * 2);
			ctx.fill();
			ctx.stroke();
		}
		ctx.fillStyle = NUMBER;
		ctx.font = `700 ${textFont(size)}`;
		ctx.fillText(text, x, y + size * 0.06);
	}
	ctx.restore();
}

function line(tag: string, className: string, text: string) {
	const el = document.createElement(tag);
	el.className = className;
	el.textContent = text;
	return el;
}

/** The sheet the notes are listed on. Each is set in the direction of its
 * own words, whatever the app's language. */
export function notesSheet(
	notes: PrintNote[],
	pageName: (index: number) => string,
): HTMLElement {
	const sheet = document.createElement("section");
	sheet.className = "pw-notes";
	sheet.dir = uiDir();
	sheet.append(line("h1", "", t("Notes")));
	for (const note of notes) {
		const item = document.createElement("div");
		item.className = "pw-note";
		const body = document.createElement("div");
		body.append(
			line("p", "pw-note-page", t("Page {n}", { n: pageName(note.page) })),
		);
		const words = (className: string, text: string) => {
			for (const paragraph of text.split("\n")) {
				const p = line("p", className, paragraph);
				p.dir = startsRtl(paragraph) ? "rtl" : "ltr";
				body.append(p);
			}
		};
		if (note.quote) words("pw-note-quote", note.quote);
		words("", note.words);
		item.append(line("span", "pw-note-number", String(note.number)), body);
		sheet.append(item);
	}
	return sheet;
}
