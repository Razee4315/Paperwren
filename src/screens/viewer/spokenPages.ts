/**
 * The sentence being read aloud, marked on a PDF's pages and kept in
 * view. Word files and books mark the words themselves (markRanges.ts);
 * a PDF's page is a picture, which may not be drawn yet, may be zoomed,
 * turned or cropped, and is drawn again at any time. So the boxes round
 * the sentence are kept in shares of the page, and laid over it whenever
 * it is there.
 */

import type { PageTextItem } from "@/lib/pageText";
import type { TextBox } from "@/lib/pdfMarkup";
import type { PDFPageProxy } from "pdfjs-dist";
import type { EventBus, PDFViewer } from "pdfjs-dist/web/pdf_viewer.mjs";
import { clearView } from "./clearView";
import { type PageWords, pageWords } from "./pageWords";
import { whole } from "./pdfCrop";
import { toDrawn, toShown } from "./pdfMarks";
import type { PageSpot } from "./pdfSelection";

/** A PDF's pages on the screen, for a reading to begin and show itself
 * on. Pages are numbered from 1. */
export interface SpokenPages {
	/** A page's words, from the items of text pdf.js read of it. */
	words: (page: PDFPageProxy, items: unknown[]) => PageWords;
	/** The part of a page that is on show, in shares of it. */
	seen: (page: number) => TextBox | null;
	/** Mark these lines of a page, and bring them into view. */
	show: (page: number, boxes: TextBox[], rtl: boolean) => void;
	clear: () => void;
}

const LAYER = "pw-spoken";
/** Room left round the sentence. */
const ROOM = 24;

const around = (boxes: TextBox[]): TextBox => {
	const x = Math.min(...boxes.map((b) => b.x));
	const y = Math.min(...boxes.map((b) => b.y));
	return {
		x,
		y,
		w: Math.max(...boxes.map((b) => b.x + b.w)) - x,
		h: Math.max(...boxes.map((b) => b.y + b.h)) - y,
	};
};

/** A box of a page as it is drawn now, in shares of that. */
function drawn({ map }: PageSpot, { x, y, w, h }: TextBox): TextBox {
	const [ax, ay] = toDrawn(map, x, y);
	const [bx, by] = toDrawn(map, x + w, y + h);
	return {
		x: Math.min(ax, bx) / map.width,
		y: Math.min(ay, by) / map.height,
		w: Math.abs(bx - ax) / map.width,
		h: Math.abs(by - ay) / map.height,
	};
}

export function spokenPages({
	viewer,
	bus,
	scroller,
	spotOf,
	moving,
}: {
	viewer: () => PDFViewer | null;
	bus: () => EventBus | null;
	scroller: () => HTMLElement | null;
	spotOf: (page: number) => PageSpot | null;
	/** The pages are about to be scrolled. */
	moving: () => void;
}): SpokenPages {
	let now: { page: number; boxes: TextBox[]; rtl: boolean } | null = null;
	let layer: HTMLElement | null = null;
	let heard: EventBus | null = null;
	/** The page was not there to scroll to its sentence. */
	let waiting = false;

	const paint = (spot: PageSpot) => {
		layer?.remove();
		layer = document.createElement("div");
		layer.className = LAYER;
		layer.setAttribute("aria-hidden", "true");
		for (const box of now?.boxes ?? []) {
			const { x, y, w, h } = drawn(spot, box);
			const mark = document.createElement("div");
			mark.style.cssText = `left:${x * 100}%;top:${y * 100}%;width:${w * 100}%;height:${h * 100}%`;
			layer.append(mark);
		}
		spot.div.append(layer);
	};

	/** Scroll to the sentence, on a page that is laid out. */
	const reveal = (spot: PageSpot) => {
		const box = scroller();
		if (!now || !box) return;
		const view = clearView(box);
		const page = spot.div.getBoundingClientRect();
		const place = (part: TextBox) => {
			const { x, y, w, h } = drawn(spot, part);
			const left = page.left + x * page.width;
			const top = page.top + y * page.height;
			return {
				left,
				top,
				right: left + w * page.width,
				bottom: top + h * page.height,
			};
		};
		// A sentence over two columns, or larger than the screen, is shown
		// from its first line.
		const tall = view.bottom - view.top;
		const wide = view.right - view.left - ROOM * 2;
		let at = place(around(now.boxes));
		if (at.bottom - at.top > tall * 0.6 || at.right - at.left > wide)
			at = place(now.boxes[0]);
		if (at.top < view.top + ROOM || at.bottom > view.bottom - ROOM)
			box.scrollTop += at.top - view.top - tall / 3;
		if (at.left < view.left || at.right > view.right)
			box.scrollLeft +=
				now.rtl && at.right - at.left > wide
					? at.right - view.right + ROOM
					: at.left - view.left - ROOM;
	};

	const onDrawn = (e: { pageNumber: number }) => {
		const spot = now?.page === e.pageNumber ? spotOf(e.pageNumber) : null;
		if (!spot) return;
		paint(spot);
		if (waiting && spot.div.isConnected) {
			waiting = false;
			reveal(spot);
		}
	};

	/** Whether any of a page is on show. */
	const onScreen = (spot: PageSpot | null, box: HTMLElement) => {
		if (!spot?.div.isConnected) return false;
		const page = spot.div.getBoundingClientRect();
		const view = box.getBoundingClientRect();
		return (
			page.right > view.left + 1 &&
			page.left < view.right - 1 &&
			page.bottom > view.top + 1 &&
			page.top < view.bottom - 1
		);
	};

	return {
		words: (page, items) =>
			pageWords(
				items as PageTextItem[],
				whole(page, () => page.getViewport({ scale: 1 })),
			),
		seen(n) {
			const box = scroller();
			const spot = spotOf(n);
			if (!box || !spot?.div.isConnected) return null;
			const view = clearView(box);
			const page = spot.div.getBoundingClientRect();
			if (!page.width || !page.height) return null;
			const at = (x: number, y: number) =>
				toShown(
					spot.map,
					((Math.min(page.right, Math.max(page.left, x)) - page.left) /
						page.width) *
						spot.map.width,
					((Math.min(page.bottom, Math.max(page.top, y)) - page.top) /
						page.height) *
						spot.map.height,
				);
			const [ax, ay] = at(view.left, view.top);
			const [bx, by] = at(view.right, view.bottom);
			return {
				x: Math.min(ax, bx),
				y: Math.min(ay, by),
				w: Math.abs(bx - ax),
				h: Math.abs(by - ay),
			};
		},
		show(page, boxes, rtl) {
			const v = viewer();
			const box = scroller();
			if (!v || !box) return;
			const events = bus();
			if (heard !== events) {
				heard?.off("pagerender", onDrawn);
				heard?.off("pagerendered", onDrawn);
				heard = events;
				heard?.on("pagerender", onDrawn);
				heard?.on("pagerendered", onDrawn);
			}
			now = { page, boxes, rtl };
			layer?.remove();
			moving();
			if (!onScreen(spotOf(page), box)) v.currentPageNumber = page;
			const spot = spotOf(page);
			waiting = !spot?.div.isConnected;
			if (!spot || waiting || !boxes.length) return;
			paint(spot);
			reveal(spot);
		},
		clear() {
			now = null;
			waiting = false;
			layer?.remove();
			layer = null;
			heard?.off("pagerender", onDrawn);
			heard?.off("pagerendered", onDrawn);
			heard = null;
		},
	};
}
