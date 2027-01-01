import { isDesktop } from "@/lib/env";
import { PAGE_CANVAS } from "@/lib/pageCanvas";
import type { PDFDocumentProxy } from "pdfjs-dist";
import { type ReactNode, useEffect, useRef, useState } from "react";
import { whole } from "../viewer/pdfCrop";
import s from "./Tools.module.css";

/** pdf.js's `AnnotationMode.ENABLE_FORMS`: the page is drawn without the
 * form's fields, which are laid over it here instead. (pdf.js is loaded
 * later, on its own; only its types are imported here.) */
const ENABLE_FORMS = 2;

interface PageObserverBucket {
	io: IntersectionObserver;
	listeners: Map<Element, (near: boolean) => void>;
}

const pageObservers = new WeakMap<Element, PageObserverBucket>();
let viewportPageObserver: PageObserverBucket | null = null;

/** One shared IntersectionObserver per scrolling container (or viewport).
 * The pages sit in a layer of their own inside it, scaled as they are
 * zoomed, so the container says that it is one (`data-scroller`). */
export function observePageNear(
	el: Element,
	onChange: (near: boolean) => void,
): () => void {
	const root = el.closest("[data-scroller]");
	let bucket = root ? pageObservers.get(root) : viewportPageObserver;
	if (!bucket) {
		const listeners = new Map<Element, (near: boolean) => void>();
		const io = new IntersectionObserver(
			(entries) => {
				for (const entry of entries) {
					listeners.get(entry.target)?.(entry.isIntersecting);
				}
			},
			{ root: root ?? null, rootMargin: "800px 0px" },
		);
		bucket = { io, listeners };
		if (root) pageObservers.set(root, bucket);
		else viewportPageObserver = bucket;
	}
	bucket.listeners.set(el, onChange);
	bucket.io.observe(el);
	return () => {
		bucket.io.unobserve(el);
		bucket.listeners.delete(el);
		if (bucket.listeners.size === 0) {
			bucket.io.disconnect();
			if (root) pageObservers.delete(root);
			else viewportPageObserver = null;
		}
	};
}

/** Where and when a press on a page began. */
export interface Press {
	id: number;
	x: number;
	y: number;
	at: number;
}

/** Whether a press that ended here was a tap: it hardly moved and was
 * short. A press that scrolled ends in `pointercancel` instead, or moves
 * further than this. */
export function isTap(
	from: Press,
	to: { clientX: number; clientY: number; timeStamp: number },
): boolean {
	return (
		Math.hypot(to.clientX - from.x, to.clientY - from.y) < 8 &&
		to.timeStamp - from.at < 500
	);
}

/** One page: its picture, drawn once it is near the screen, under the
 * fields and marks laid over it. */
export function FillPage({
	doc,
	page,
	width,
	height,
	onTap,
	onKeyPlace,
	placing,
	forms,
	label,
	children,
}: {
	doc: PDFDocumentProxy;
	page: number;
	width: number;
	height: number;
	/** A tool is chosen: a tap or keyboard Enter puts something here. */
	placing: boolean;
	/** The form's fields are laid over the page, so it is drawn without
	 * them; null: not known yet, so not drawn yet. Left out, the page is
	 * drawn as the file shows it. */
	forms?: boolean | null;
	/** What Enter does on the page while placing, said aloud. */
	label?: string;
	onTap: (u: number, v: number) => void;
	/** Optional separate handler for keyboard Enter/Space placement when
	 * pointer clicks are handled by an outer surface (e.g. MarkUp). */
	onKeyPlace?: (u: number, v: number) => void;
	children: ReactNode;
}) {
	const box = useRef<HTMLDivElement>(null);
	const canvas = useRef<HTMLCanvasElement>(null);
	const [near, setNear] = useState(false);
	// Where a press began: a mark is placed when it ends as a tap, so a
	// finger that scrolls the page puts nothing on it.
	const down = useRef<Press | null>(null);

	useEffect(() => {
		const el = box.current;
		if (!el) return;
		return observePageNear(el, setNear);
	}, []);

	useEffect(() => {
		const el = canvas.current;
		if (!near || width < 50 || forms === null) {
			if (el && (el.width || el.height)) {
				el.width = 0;
				el.height = 0;
				delete el.dataset.drawn;
			}
			return;
		}
		let alive = true;
		let task: { cancel(): void; promise: Promise<void> } | null = null;
		const timer = window.setTimeout(async () => {
			try {
				const proxy = await doc.getPage(page + 1);
				const target = canvas.current;
				const ctx = target?.getContext("2d", PAGE_CANVAS);
				if (!alive || !target || !ctx) return;
				const dpr = Math.min(2, window.devicePixelRatio || 1);
				// The whole page, whatever the reader has cropped on screen.
				const base = whole(proxy, () => proxy.getViewport({ scale: 1 }));
				// Cap canvas backing store so tall or high-res pages never hit
				// WebView texture limits and turn blank (#104).
				const maxPixels = isDesktop ? 2 ** 25 : 2 ** 22;
				const maxEdge = isDesktop ? 16384 : 4096;
				const rawW = width * dpr;
				const rawH = rawW * (base.height / Math.max(1, base.width));
				const pixelCap =
					rawW * rawH > maxPixels ? Math.sqrt(maxPixels / (rawW * rawH)) : 1;
				const edgeCap =
					Math.max(rawW, rawH) > maxEdge ? maxEdge / Math.max(rawW, rawH) : 1;
				const scale = (rawW * Math.min(pixelCap, edgeCap)) / base.width;
				const viewport = whole(proxy, () => proxy.getViewport({ scale }));
				const w = Math.ceil(viewport.width);
				const h = Math.ceil(viewport.height);
				const annotationMode = forms ? ENABLE_FORMS : undefined;
				if (target.dataset.drawn) {
					// Zoomed: what is there stays until the sharper drawing of it
					// is done, so the page is never blank after two fingers.
					const next = document.createElement("canvas");
					next.width = w;
					next.height = h;
					const to = next.getContext("2d", PAGE_CANVAS);
					let done = false;
					if (to) {
						task = proxy.render({
							canvasContext: to,
							viewport,
							annotationMode,
						});
						done = await task.promise.then(
							() => true,
							() => false,
						);
					}
					if (alive && done) {
						target.width = w;
						target.height = h;
						ctx.drawImage(next, 0, 0);
					}
					next.width = 0;
					next.height = 0;
					return;
				}
				target.width = w;
				target.height = h;
				task = proxy.render({ canvasContext: ctx, viewport, annotationMode });
				await task.promise.catch(() => {});
				if (alive) target.dataset.drawn = "1";
			} catch {
				// Page could not be drawn or was cancelled.
			}
		}, 60);
		return () => {
			alive = false;
			window.clearTimeout(timer);
			task?.cancel();
		};
	}, [doc, page, near, width, forms]);

	// Release GPU/RAM backing store on unmount.
	useEffect(() => {
		const el = canvas.current;
		return () => {
			if (el) {
				el.width = 0;
				el.height = 0;
				delete el.dataset.drawn;
			}
		};
	}, []);

	return (
		<div
			ref={box}
			className={s.fillPage}
			style={{ width, height }}
			data-testid="fill-page"
			data-page={page}
			// The file's own fields show under ours: ours hide them.
			data-ghosts={forms === false || undefined}
			// While a tool is in hand, Enter puts it on the page, in the
			// middle of what is seen of it.
			tabIndex={placing ? 0 : undefined}
			role={placing ? "button" : undefined}
			aria-label={placing ? label : undefined}
			onKeyDown={(e) => {
				if (!placing || e.target !== e.currentTarget) return;
				if (e.key !== "Enter" && e.key !== " ") return;
				e.preventDefault();
				const r = e.currentTarget.getBoundingClientRect();
				const top = Math.max(r.top, 0);
				const bottom = Math.min(r.bottom, window.innerHeight);
				(onKeyPlace ?? onTap)(0.5, ((top + bottom) / 2 - r.top) / r.height);
			}}
			onPointerDown={(e) => {
				// A second finger: the two of them scroll, nothing is placed.
				if (
					down.current &&
					down.current.id !== e.pointerId &&
					e.timeStamp - down.current.at < 500
				) {
					down.current = null;
					return;
				}
				if (e.target !== e.currentTarget && e.target !== canvas.current) return;
				if (e.pointerType === "mouse" && e.button !== 0) return;
				// The text placed here takes the keyboard: the tap must not
				// take it back to the page.
				if (placing) e.preventDefault();
				down.current = {
					id: e.pointerId,
					x: e.clientX,
					y: e.clientY,
					at: e.timeStamp,
				};
			}}
			onPointerUp={(e) => {
				const d = down.current;
				if (!d || d.id !== e.pointerId) return;
				down.current = null;
				if (!isTap(d, e)) return;
				const r = e.currentTarget.getBoundingClientRect();
				onTap((e.clientX - r.left) / r.width, (e.clientY - r.top) / r.height);
			}}
			// The browser took the touch over to scroll.
			onPointerCancel={() => {
				down.current = null;
			}}
		>
			{/* The page's own text is drawn left to right whatever the app's
			 * language: pdf.js places each letter, and a right-to-left
			 * canvas would anchor each one at its right edge. */}
			<canvas ref={canvas} dir="ltr" className={s.fillCanvas} />
			{children}
		</div>
	);
}
