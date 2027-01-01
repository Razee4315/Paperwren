/**
 * A PDF's copy with the reader's marks in it, for every way one leaves
 * the app (Mark up's Save, a copy saved or shared from the reader). What
 * the file's library cannot draw is drawn here first: text boxes, the
 * words on measurements, and the pages with a black box on them.
 */

import type { PageCover } from "@/lib/blackout";
import { blackoutsByPage, hidesLine, isCovered } from "@/lib/covered";
import type { DocMark } from "@/lib/docMarks";
import { t } from "@/lib/i18n";
import { drawPage } from "@/lib/pagePicture";
import { type PageTextItem, textLines } from "@/lib/pageText";
import {
	type LabelPicture,
	type TextPicture,
	addMarkup,
} from "@/lib/pdfMarkup";
import { labelPicture, textPicture } from "@/lib/textBox";
import type { PDFDocumentProxy, PDFPageProxy } from "pdfjs-dist";
import { whole } from "./pdfCrop";
import { type MarkLabel, drawMarks, pageMap } from "./pdfMarks";

/** As sharp as good print: small type still reads from paper. */
const DPI = 250;
const QUALITY = 0.9;

/** Draw a page as its picture, with the boxes burned in and under them
 * the marks they touch. The other marks stay marks. */
async function coverOf(
	page: PDFPageProxy,
	boxes: Array<Extract<DocMark, { kind: "blackout" }>>,
	marks: DocMark[],
	label: MarkLabel,
): Promise<PageCover> {
	const shown = whole(page, () => page.getViewport({ scale: 1 }));
	const view = whole(page, () => [...page.view]) as PageCover["view"];
	// A note under a box is gone with its words; the rest is only drawn.
	const under = marks.filter((mark) => mark.kind !== "note");
	const picture = await drawPage(page, {
		dpi: DPI,
		type: "image/jpeg",
		quality: QUALITY,
		viewportOf: (params) => whole(page, () => page.getViewport(params)),
		intent: document.hidden ? "print" : "display",
		after: (ctx, viewport) => {
			// A device short of memory can give a canvas that holds nothing.
			if (ctx.getImageData(0, 0, 1, 1).data[3] !== 255)
				throw new Error("Page not drawn");
			drawMarks(ctx, [...under, ...boxes], pageMap(page, viewport), label);
		},
	});
	// Only to tell which bookmarks say no more than the page still does.
	const { items } = await page.getTextContent();
	const { squeeze } = await import("@/lib/blackout");
	const words = textLines(items as PageTextItem[], shown)
		.flatMap((line) =>
			line.runs
				.filter((run) =>
					boxes.every(
						(box) =>
							!hidesLine([box], {
								x: run.x,
								y: line.top,
								w: run.w,
								h: line.bottom - line.top,
							}),
					),
				)
				.map((run) => run.text),
		)
		.join(" ");
	return {
		jpeg: picture.bytes,
		width: picture.width,
		height: picture.height,
		view,
		words: squeeze(words),
	};
}

/** The bytes of the copy. Fails as a whole: a page that could not be
 * drawn with its boxes never leaves a copy without them. */
export async function markedCopy(
	doc: PDFDocumentProxy,
	marks: DocMark[],
	{
		password,
		label,
	}: {
		password?: string;
		/** What a measurement comes to, on its page as it is. */
		label: MarkLabel;
	},
): Promise<Uint8Array> {
	const pictures: Array<TextPicture | undefined> = [];
	const labels: Array<string | undefined> = [];
	const labelPictures: Array<LabelPicture | undefined> = [];
	const covers = new Map<number, PageCover>();
	for (const [page, boxes] of blackoutsByPage(marks)) {
		const touched = marks.filter((m) => m.page === page && isCovered(m, boxes));
		const cover = coverOf(await doc.getPage(page + 1), boxes, touched, label);
		covers.set(page, await cover);
	}
	for (const mark of marks) {
		if (mark.kind !== "text" && mark.kind !== "measure") continue;
		// An editor starts with placeholder sizes on pages it has not
		// visited. A copy must always use the page's own, as it is turned.
		const page = await doc.getPage(mark.page + 1);
		const { width, height } = whole(page, () => page.getViewport({ scale: 1 }));
		if (mark.kind === "text")
			pictures.push(await textPicture(mark, width, height));
		else {
			const text = label(mark, width, height);
			labels.push(text);
			labelPictures.push(
				text ? await labelPicture(text, mark.color) : undefined,
			);
		}
	}
	// pdf.js holds the file's bytes (the ones read were handed to it).
	return addMarkup(await doc.getData(), {
		password,
		marks,
		pictures,
		labels,
		labelPictures,
		covers,
		pageName: (page) => t("Page {n}", { n: page + 1 }),
	});
}
