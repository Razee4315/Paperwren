import { t } from "@/lib/i18n";
import { PAGE_CANVAS } from "@/lib/pageCanvas";
import type { PDFDocumentProxy } from "pdfjs-dist";
import { useEffect, useRef } from "react";
import s from "./PdfView.module.css";

/** The pages the viewer itself has drawn or is drawing. */
export interface DrawnPages {
	/** The page's finished picture, if it has one. */
	canvas(page: number): HTMLCanvasElement | null;
	/** A page is being drawn: thumbnails wait, so it has the computer. */
	busy(): boolean;
	/** Calls back each time a page is done. Returns the way to stop. */
	onDrawn(fn: () => void): () => void;
}

/** The longest thumbnails wait for the page being read. */
const WAIT = 3000;

/** Width a thumbnail is drawn at, in CSS pixels. */
const WIDTH = 132;

/**
 * Every page as a small picture, to find a page by its look. Pages are
 * drawn one at a time as they scroll into view and dropped again when
 * they leave, so a thousand-page file costs no more than a screenful.
 */
export function PdfThumbs({
	doc,
	current,
	rotation,
	onPick,
	follow = false,
	drawn,
}: {
	doc: PDFDocumentProxy;
	current: number;
	rotation: number;
	onPick: (page: number) => void;
	/** Keep the page being read in view (the list stays open beside
	 * the document). */
	follow?: boolean;
	/** Where a page already drawn is copied from, not drawn again. */
	drawn?: DrawnPages;
}) {
	const grid = useRef<HTMLDivElement>(null);
	const start = useRef(current);
	const followMounted = useRef(false);

	useEffect(() => {
		if (!follow) return;
		// Initial positioning is handled by the mount effect below; running
		// scrollIntoView on mount forces a second synchronous layout.
		if (!followMounted.current) {
			followMounted.current = true;
			return;
		}
		const raf = window.requestAnimationFrame(() => {
			grid.current
				?.querySelector(`[data-page="${current}"]`)
				?.scrollIntoView({ block: "nearest" });
		});
		return () => window.cancelAnimationFrame(raf);
	}, [follow, current]);

	useEffect(() => {
		const root = grid.current;
		if (!root) return;
		let alive = true;
		// A visit, not the canvas pixels, determines whether we have tried
		// a page. A failed context or render can leave no canvas at all.
		const wanted = new Map<HTMLElement, { tried: boolean }>();
		let busy = false;
		let drawing: HTMLElement | null = null;
		let activeRender: { cell: HTMLElement; cancel: () => void } | null = null;
		const density = Math.min(2, window.devicePixelRatio || 1);
		let waiting = 0;
		let waitUntil = Date.now() + WAIT;

		const releaseCanvas = (canvas: HTMLCanvasElement | null) => {
			if (!canvas) return;
			canvas.width = 0;
			canvas.height = 0;
			delete canvas.dataset.drawn;
		};

		const draw = async (cell: HTMLElement, current: () => boolean) => {
			const canvas = cell.querySelector("canvas");
			if (!canvas || canvas.dataset.drawn) return;
			const page = await doc.getPage(Number(cell.dataset.page));
			if (!current()) return;
			const turn = (page.rotate + rotation) % 360;
			const base = page.getViewport({ scale: 1, rotation: turn });
			const viewport = page.getViewport({
				scale: (WIDTH * density) / base.width,
				rotation: turn,
			});
			canvas.width = Math.ceil(viewport.width);
			canvas.height = Math.ceil(viewport.height);
			cell.style.setProperty("--ratio", String(base.width / base.height));
			const context = canvas.getContext("2d", PAGE_CANVAS);
			if (!context) {
				releaseCanvas(canvas);
				return;
			}
			const done = drawn?.canvas(Number(cell.dataset.page));
			// (A page half turned or cropped has another shape.)
			if (
				done &&
				Math.abs(done.width / done.height / (base.width / base.height) - 1) <
					0.02
			) {
				context.imageSmoothingQuality = "high";
				context.drawImage(done, 0, 0, canvas.width, canvas.height);
				canvas.dataset.drawn = "1";
				return;
			}
			const task = page.render({ canvasContext: context, viewport });
			activeRender = { cell, cancel: () => task.cancel() };
			try {
				await task.promise;
			} finally {
				if (activeRender?.cell === cell) activeRender = null;
			}
			if (!current()) return;
			canvas.dataset.drawn = "1";
		};
		const pump = async () => {
			if (busy) return;
			if (drawn?.busy() && Date.now() < waitUntil) {
				window.clearTimeout(waiting);
				waiting = window.setTimeout(pump, waitUntil - Date.now());
				return;
			}
			busy = true;
			while (alive && !document.hidden && wanted.size) {
				let next: [HTMLElement, { tried: boolean }] | undefined;
				for (const entry of wanted) {
					if (!entry[1].tried) {
						next = entry;
						break;
					}
				}
				if (!next) break;
				const [cell, visit] = next;
				drawing = cell;
				visit.tried = true;
				const current = () => alive && wanted.get(cell) === visit;
				try {
					await draw(cell, current);
				} catch {
					if (current()) releaseCanvas(cell.querySelector("canvas"));
				} finally {
					drawing = null;
				}
			}
			busy = false;
		};
		const visibility = () => {
			if (!document.hidden) {
				void pump();
				return;
			}
			if (drawing && wanted.has(drawing)) wanted.set(drawing, { tried: false });
			activeRender?.cancel();
		};
		document.addEventListener("visibilitychange", visibility);
		const stopWatching = drawn?.onDrawn(() => {
			waitUntil = Date.now() + WAIT;
			void pump();
		});
		const seen = new IntersectionObserver(
			(entries) => {
				for (const entry of entries) {
					const cell = entry.target as HTMLElement;
					if (entry.isIntersecting) {
						if (!wanted.has(cell)) wanted.set(cell, { tried: false });
					} else {
						wanted.delete(cell);
						if (activeRender?.cell === cell) activeRender.cancel();
						const canvas = cell.querySelector("canvas");
						if (
							canvas &&
							(canvas.dataset.drawn || canvas.width || canvas.height)
						) {
							releaseCanvas(canvas);
						}
					}
				}
				pump();
			},
			{ root: root.parentElement, rootMargin: "300px 0px" },
		);
		for (const cell of root.children) seen.observe(cell);
		// Page 1 is already at the top of the list; skip forcing layout on open.
		const scrollRaf =
			start.current > 1
				? window.requestAnimationFrame(() => {
						root
							.querySelector(`[data-page="${start.current}"]`)
							?.scrollIntoView({ block: "center" });
					})
				: 0;
		return () => {
			alive = false;
			document.removeEventListener("visibilitychange", visibility);
			stopWatching?.();
			window.clearTimeout(waiting);
			if (scrollRaf) window.cancelAnimationFrame(scrollRaf);
			activeRender?.cancel();
			activeRender = null;
			wanted.clear();
			seen.disconnect();
			for (const canvas of root.querySelectorAll("canvas")) {
				releaseCanvas(canvas);
			}
		};
	}, [doc, rotation, drawn]);

	return (
		<div ref={grid} className={s.thumbs} data-testid="pdf-thumbs">
			{Array.from({ length: doc.numPages }, (_, i) => (
				<button
					type="button"
					key={i}
					data-page={i + 1}
					className={s.thumb}
					aria-current={i + 1 === current ? "page" : undefined}
					aria-label={t("Page {n}", { n: i + 1 })}
					onClick={() => onPick(i + 1)}
				>
					<canvas />
					<span>{i + 1}</span>
				</button>
			))}
		</div>
	);
}
