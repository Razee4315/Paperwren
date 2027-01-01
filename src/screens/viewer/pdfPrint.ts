import type { DocMark } from "@/lib/docMarks";
import { PAGE_CANVAS } from "@/lib/pageCanvas";
import { PrintCancelled } from "@/lib/print";
import type { PDFDocumentProxy } from "pdfjs-dist";
import { whole } from "./pdfCrop";
import { type MarkLabel, drawMarks, pageMap } from "./pdfMarks";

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
) {
	const short = range.to - range.from + 1 <= 20;
	const check = () => {
		if (signal.aborted) throw new PrintCancelled();
	};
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
		const page = await waitForPrint(signal, doc.getPage(n));
		check();
		const turn = (page.rotate + (mode === "original" ? 0 : rotation)) % 360;
		const viewportAt = (scale: number) =>
			whole(page, () => page.getViewport({ scale, rotation: turn }));
		const base = viewportAt(1);
		const viewport = viewportAt(
			Math.min(
				short ? 3.3 : 2.2,
				(short ? 2480 : 1650) / Math.max(base.width, base.height),
			),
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
			if (local) drawMarks(context, local, pageMap(page, viewport), label);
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
}
