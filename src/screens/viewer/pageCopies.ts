/**
 * Small copies of a PDF's pages, for phones.
 *
 * A phone keeps only the pages around the one being read drawn (#106),
 * so scrolling back or far ahead showed white pages and spinners until
 * each was drawn again (#130, #131). A drawn page now leaves a small
 * picture behind, 50 to 100 KB, that shows until the page is sharp. In a
 * document whose pages are slow to draw, the next few get theirs while
 * nothing else is going on.
 *
 * The picture is the page's own ::before (see `.page[data-copy]` in
 * global.css): pdf.js empties a page it lets go of, and leaves that be.
 */

import { PAGE_CANVAS } from "@/lib/pageCanvas";
import type { PDFDocumentProxy, PDFPageProxy } from "pdfjs-dist";
import type { PDFViewer } from "pdfjs-dist/legacy/web/pdf_viewer.mjs";

/** Wide enough to read the text of a page on a phone. */
const WIDTH = 480;
/** At 100 KB each, 6 MB at most. */
export const MOST_COPIES = 60;
/** Pages past pdf.js's own next one that get a copy ahead of time. */
const AHEAD = 3;
/** A page that took this long to draw is worth preparing for. */
const SLOW_MS = 150;
/** Nothing is drawn or scrolled for this long before pages are prepared. */
const QUIET_MS = 500;

/** pdf.js types it as never null, though it takes null too. */
type LayersOf = Parameters<
	PDFPageProxy["render"]
>[0]["optionalContentConfigPromise"];

export interface CopyView {
	id: number;
	div: HTMLElement;
	pdfPage?: PDFPageProxy;
	renderingState: number;
}

/** The copies to let go of: those farthest from the page being read. */
export function tooMany(
	pages: Iterable<number>,
	current: number,
	most = MOST_COPIES,
): number[] {
	return [...pages]
		.sort((a, b) => Math.abs(a - current) - Math.abs(b - current))
		.slice(most);
}

/** The pages to prepare: past the next one, the way the reader goes. */
export function pagesAhead(
	current: number,
	forward: boolean,
	count: number,
): number[] {
	return Array.from(
		{ length: AHEAD },
		(_, i) => current + (forward ? i + 2 : -i - 2),
	).filter((n) => n >= 1 && n <= count);
}

export class PageCopies {
	private urls = new Map<number, string>();
	private started = new Map<number, number>();
	private slow = false;
	private timer = 0;
	private job: { cancel: () => void } | null = null;
	/** Goes up when the copies no longer look like the pages. */
	private round = 0;
	private ended = false;
	private last = 1;
	private forward = true;

	constructor(
		private readonly doc: PDFDocumentProxy,
		private readonly host: {
			viewOf: (page: number) => CopyView | undefined;
			current: () => number;
			/** The reader's turn of the pages, in degrees. */
			rotation: () => number;
			/** pdf.js is drawing, or is about to. */
			busy: () => boolean;
			/** On coloured paper: is the page mostly a picture, which keeps
			 * its own colours there? */
			keepsColours: (page: PDFPageProxy) => Promise<boolean>;
			/** The layers the reader has on. */
			layers: () => PDFViewer["optionalContentConfigPromise"];
		},
	) {}

	/** pdf.js has started to draw a page. */
	drawing(view: CopyView) {
		this.pause();
		this.started.set(view.id, performance.now());
		// The new canvas is white until its picture has arrived. Unless an
		// older one still shows (a zoom), the copy stays in front.
		if (this.urls.has(view.id) && !view.div.querySelector("canvas"))
			view.div.dataset.draft = "";
	}

	/** pdf.js has finished a page. */
	drawn(view: CopyView) {
		delete view.div.dataset.draft;
		const from = this.started.get(view.id);
		this.started.delete(view.id);
		if (from !== undefined) this.slow = performance.now() - from > SLOW_MS;
		if (!this.urls.has(view.id)) {
			const round = this.round;
			whenIdle(() => {
				if (this.ended || round !== this.round || this.urls.has(view.id))
					return;
				const canvas = view.div.querySelector<HTMLCanvasElement>(
					".canvasWrapper canvas",
				);
				if (canvas?.width && view.pdfPage && view.renderingState === 3)
					void this.keep(view, view.pdfPage, canvas, round);
			});
		}
		this.plan();
	}

	/** The reader has moved. */
	moved() {
		const now = this.host.current();
		if (now !== this.last) this.forward = now > this.last;
		this.last = now;
		this.pause();
		this.plan();
	}

	/** The pages look different now (turned, layers, paper colour). */
	clear() {
		this.round++;
		this.pause();
		for (const page of [...this.urls.keys()]) this.drop(page);
		this.plan();
	}

	/** The document closes. */
	end() {
		this.clear();
		this.ended = true;
		this.pause();
	}

	private pause() {
		window.clearTimeout(this.timer);
		this.timer = 0;
		this.job?.cancel();
		this.job = null;
	}

	private plan() {
		window.clearTimeout(this.timer);
		if (this.ended || !this.slow) return;
		this.timer = window.setTimeout(() => {
			this.timer = 0;
			if (document.hidden) return;
			if (this.host.busy()) return this.plan();
			const next = pagesAhead(
				this.host.current(),
				this.forward,
				this.doc.numPages,
			).find((n) => !this.urls.has(n));
			if (next) void this.prepare(next);
		}, QUIET_MS);
	}

	/** Draws a page small, before it is asked for. */
	private async prepare(n: number) {
		const round = this.round;
		let stopped = false;
		const job = {
			cancel: () => {
				stopped = true;
			},
		};
		this.job = job;
		const canvas = document.createElement("canvas");
		try {
			const page = await this.doc.getPage(n);
			if (stopped) return;
			const rotation = (page.rotate + this.host.rotation()) % 360;
			const base = page.getViewport({ scale: 1, rotation });
			const viewport = page.getViewport({
				scale: WIDTH / base.width,
				rotation,
			});
			canvas.width = WIDTH;
			canvas.height = Math.max(1, Math.round(viewport.height));
			const canvasContext = canvas.getContext("2d", {
				alpha: false,
				...PAGE_CANVAS,
			});
			if (!canvasContext) return;
			const task = page.render({
				canvasContext,
				viewport,
				optionalContentConfigPromise: this.host.layers() as LayersOf,
			});
			job.cancel = () => {
				stopped = true;
				task.cancel();
			};
			await task.promise;
			const view = this.host.viewOf(n);
			// (pdf.js keeps the pictures if the page is being drawn as well.)
			page.cleanup();
			if (view && !stopped) await this.keep(view, page, canvas, round);
		} catch {
			// Stopped, or a page that cannot be drawn: it has no copy.
			if (!stopped) this.slow = false;
		} finally {
			canvas.width = canvas.height = 0;
			if (this.job === job) {
				this.job = null;
				this.plan();
			}
		}
	}

	private async keep(
		view: CopyView,
		page: PDFPageProxy,
		from: HTMLCanvasElement,
		round: number,
	) {
		const small = document.createElement("canvas");
		small.width = Math.min(WIDTH, from.width);
		small.height = Math.max(
			1,
			Math.round((from.height * small.width) / from.width),
		);
		const pen = small.getContext("2d", { alpha: false });
		if (!pen) return;
		pen.imageSmoothingQuality = "medium";
		pen.drawImage(from, 0, 0, small.width, small.height);
		const blob = await new Promise<Blob | null>((done) =>
			small.toBlob(done, "image/jpeg", 0.85),
		);
		small.width = small.height = 0;
		const plain = await this.host.keepsColours(page).catch(() => false);
		if (!blob || this.ended || round !== this.round) return;
		this.drop(view.id);
		const url = URL.createObjectURL(blob);
		this.urls.set(view.id, url);
		view.div.style.setProperty("--page-copy", `url("${url}")`);
		view.div.dataset.copy = plain ? "plain" : "";
		for (const far of tooMany(this.urls.keys(), this.host.current()))
			this.drop(far);
	}

	private drop(page: number) {
		const url = this.urls.get(page);
		if (!url) return;
		this.urls.delete(page);
		const div = this.host.viewOf(page)?.div;
		if (div) {
			div.style.removeProperty("--page-copy");
			delete div.dataset.copy;
			delete div.dataset.draft;
		}
		URL.revokeObjectURL(url);
	}
}

function whenIdle(run: () => void) {
	if (typeof requestIdleCallback === "function")
		requestIdleCallback(run, { timeout: 500 });
	else window.setTimeout(run, 100);
}
