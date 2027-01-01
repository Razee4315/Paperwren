import type { DocMark } from "@/lib/docMarks";
import { isDesktop } from "@/lib/env";
import { PAGE_CANVAS } from "@/lib/pageCanvas";
import { PrintCancelled } from "@/lib/print";
import type { PDFDocumentProxy } from "pdfjs-dist";
import { whole } from "./pdfCrop";
import { type MarkLabel, drawMarks, pageMap } from "./pdfMarks";
import { drawNoteNumbers, notesSheet, notesToPrint } from "./printNotes";

export type PrintMode = "original" | "rotated" | "marked";
export interface PrintRange {
	from: number;
	to: number;
}

export function pdfPrintMode(
	rotation: number,
	visible: boolean,
	marks: number,
): PrintMode {
	if (visible && marks) return "marked";
	return rotation ? "rotated" : "original";
}

/** The sheet a page is drawn for, in points: as wide as Letter and as
 * tall as A4, whichever of them is in the printer. */
const SHEET = { short: 612, long: 842 };
/** What a printer needs for thin lines and small print to come out sharp,
 * and the least a long document is drawn at. */
const BEST_DPI = 300;
const LEAST_DPI = 150;
/** This many pages are drawn at their best. All the drawn pages are held
 * until the printer has them (about 1 MB each at 300 dpi), so those of a
 * longer document share the same room. */
const BEST_PAGES = isDesktop ? 40 : 20;

/** How much a page of this size (in points) is enlarged to be drawn, for
 * a job of `pages`. It is drawn for the sheet it is put on, not for its
 * own size: a plan is shrunk to it, and a receipt fills it. */
export function printScale(
	width: number,
	height: number,
	pages: number,
	best = BEST_PAGES,
): number {
	const dpi = Math.min(
		BEST_DPI,
		Math.max(LEAST_DPI, BEST_DPI * Math.sqrt(best / pages)),
	);
	const fit = Math.min(
		SHEET.long / Math.max(width, height),
		SHEET.short / Math.min(width, height),
	);
	return (fit * dpi) / 72;
}

/** Wider than tall by more than this, a page gains by being turned. */
const WIDE = 1.1;
const isWide = (page: { width: number; height: number }) =>
	page.width > page.height * WIDE;

// pdf.js page lookup and the browser's encoder have no cancel method.
// Release the print dialog immediately even if either one is still busy.
function waitForPrint<T>(signal: AbortSignal, pending: Promise<T>) {
	return new Promise<T>((resolve, reject) => {
		const stop = () => reject(new PrintCancelled());
		if (signal.aborted) stop();
		else signal.addEventListener("abort", stop, { once: true });
		pending
			.then(resolve, reject)
			.finally(() => signal.removeEventListener("abort", stop));
	});
}

function attachImage(root: HTMLElement, blob: Blob, signal: AbortSignal) {
	return new Promise<void>((resolve, reject) => {
		const image = new Image();
		image.className = "pw-page";
		const url = URL.createObjectURL(blob);
		const finish = (error?: Error) => {
			window.clearTimeout(limit);
			image.onload = image.onerror = null;
			signal.removeEventListener("abort", stop);
			URL.revokeObjectURL(url);
			if (error) reject(error);
			else resolve();
		};
		const stop = () => finish(new PrintCancelled());
		const fail = () => finish(new Error("Missing print image"));
		const limit = window.setTimeout(fail, 15_000);
		signal.addEventListener("abort", stop, { once: true });
		image.onload = () => {
			if (!image.naturalWidth || !image.naturalHeight) return fail();
			root.appendChild(image);
			finish();
		};
		image.onerror = fail;
		image.src = url;
	});
}

/** Use one bounded canvas and require every requested page to load before
 * the print service can see the job. */
export async function renderPrintPages(
	root: HTMLElement,
	doc: PDFDocumentProxy,
	range: PrintRange,
	mode: PrintMode,
	rotation: number,
	marks: DocMark[],
	label: MarkLabel,
	signal: AbortSignal,
	/** A page, from 0, as the document numbers it. */
	pageName: (index: number) => string = (index) => String(index + 1),
) {
	const count = range.to - range.from + 1;
	const check = () => {
		if (signal.aborted) throw new PrintCancelled();
	};
	/** A page of the job, and how it is turned. */
	const load = async (n: number) => {
		const page = await waitForPrint(signal, doc.getPage(n));
		check();
		const turn = (page.rotate + (mode === "original" ? 0 : rotation)) % 360;
		const viewportAt = (scale: number, more = 0) =>
			whole(page, () =>
				page.getViewport({ scale, rotation: (turn + more) % 360 }),
			);
		return { page, viewportAt };
	};
	// A wide page among upright ones would take half a sheet: its left edge
	// goes to the foot instead, as a wide table is set in a book. Where the
	// wide pages are most of them, the sheet itself is turned to suit, in
	// the system's print dialog. Only asked once there is a wide page.
	let upright: Promise<boolean> | undefined;
	const mostlyUpright = async () => {
		let wide = 0;
		for (let n = range.from; n <= range.to; n++)
			if (isWide((await load(n)).viewportAt(1))) wide++;
		return wide <= count / 2;
	};
	const notes =
		mode === "marked" ? notesToPrint(marks, range.from - 1, range.to - 1) : [];
	const byPage = new Map<number, DocMark[]>();
	if (mode === "marked") {
		for (const mark of marks) {
			const list = byPage.get(mark.page) ?? [];
			list.push(mark);
			byPage.set(mark.page, list);
		}
	}
	for (let n = range.from; n <= range.to; n++) {
		check();
		const { page, viewportAt } = await load(n);
		const base = viewportAt(1);
		const wide = isWide(base);
		if (wide) upright ??= mostlyUpright();
		const turned = wide && (await upright);
		const viewport = viewportAt(
			printScale(base.width, base.height, count),
			turned ? 270 : 0,
		);
		const canvas = document.createElement("canvas");
		let blob: Blob | null;
		try {
			canvas.width = Math.ceil(viewport.width);
			canvas.height = Math.ceil(viewport.height);
			const context = canvas.getContext("2d", PAGE_CANVAS);
			if (!context || !canvas.width || !canvas.height)
				throw new Error("Cannot draw print page");
			const task = page.render({
				canvasContext: context,
				viewport,
				intent: "print",
			});
			const cancel = () => task.cancel();
			signal.addEventListener("abort", cancel, { once: true });
			try {
				await task.promise;
			} catch (error) {
				check();
				throw error;
			} finally {
				signal.removeEventListener("abort", cancel);
			}
			check();
			const local = byPage.get(n - 1);
			if (local) {
				const map = pageMap(page, viewport);
				drawMarks(context, local, map, label);
				drawNoteNumbers(context, notes, n - 1, map);
			}
			blob = await waitForPrint(
				signal,
				new Promise<Blob | null>((resolve) =>
					canvas.toBlob(resolve, "image/jpeg", 0.92),
				),
			);
		} finally {
			canvas.width = canvas.height = 0;
		}
		check();
		if (!blob?.size) throw new Error("Cannot encode print page");
		await attachImage(root, blob, signal);
	}
	if (notes.length) root.appendChild(notesSheet(notes, pageName));
}
