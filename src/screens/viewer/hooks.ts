import type { FileFormat } from "@/lib/formats";
import { locale, t } from "@/lib/i18n";
import { scrollBehavior } from "@/lib/motion";
import { readOfficeMeta } from "@/lib/officeMeta";
import { usePositionCapture } from "@/lib/positionCapture";
import { matches } from "@/lib/shortcuts";
import type { Position } from "@/lib/types";
import { useSetting } from "@/state/settings";
import { ownsKeys } from "@/ui/Overlay";
import {
	type RefObject,
	useCallback,
	useEffect,
	useMemo,
	useRef,
	useState,
} from "react";
import { flushSync } from "react-dom";
import type { BookmarkSource } from "./Shell";
import {
	goToPlace,
	isPaged,
	readPlace,
	readRatio,
	restAt,
	setParts,
	shownBand,
	unrest,
} from "./paged";

export interface ZoomOptions {
	/** The buttons keep the top corner of the page in place, for words;
	 * without it the middle, for a picture. */
	fromCorner?: boolean;
	/** The scrolling viewport. */
	scroller: RefObject<HTMLElement | null>;
	/** The element whose box grows and shrinks with the zoom. */
	content: RefObject<HTMLElement | null>;
	/** Wrapper that is GPU-scaled while a gesture is in flight; the
	 * real layout happens once, when the gesture ends. Leave it out for
	 * layouts cheap enough to re-flow on every frame (the sheet grid). */
	stage?: RefObject<HTMLElement | null>;
	zoom: number;
	/** Apply a zoom. Layout must be up to date when this returns. */
	commit: (zoom: number) => void;
	min: number;
	max: number;
	/** The zoom double-tap and Ctrl+0 return to. */
	home?: number;
	/** Live zoom, when it is not React state (pdf.js owns its scale). */
	get?: () => number;
	/** The box to hold still under a point, when `content` does not
	 * scale uniformly (PDF pages sit between fixed-size gaps). */
	anchor?: (x: number, y: number) => HTMLElement | null;
	/** Runs after the scroll offsets were corrected for a new zoom. */
	onSettle?: () => void;
	/** Badge that shows the level while a gesture is in flight. */
	hud?: RefObject<HTMLElement | null>;
	/** How a zoom reads in the badge (default: a percentage). */
	label?: (zoom: number) => string;
	/** A single tap, and where it landed. */
	onTap?: (target: HTMLElement, x: number, y: number) => void;
	/** Replaces the default double-tap (zoom in / back to `home`). */
	onDoubleTap?: (x: number, y: number) => void;
	/** Replaces the default Ctrl+0 (back to `home`). */
	onReset?: () => void;
	doubleTap?: boolean;
	/** Listen at all (the viewport exists). */
	enabled?: boolean;
	/** Own the keyboard shortcuts (this viewer is on top). */
	active?: boolean;
}

export interface ZoomApi {
	zoomTo(zoom: number, origin?: [number, number], after?: () => void): void;
	zoomBy(factor: number, origin?: [number, number]): void;
	/** Ends a step under way where it was heading. To be called before the
	 * reader is taken elsewhere: ending later, it moved the new place. */
	settle(): void;
}

const ZOOM_MS = 180;
/** How long the document glides to where a zoom really left it. */
const SETTLE_MS = 240;

/** One wheel notch on a mouse is deltaY 100; a trackpad pinch sends
 * single digits. Capping keeps a notch to a gentle step, about 17%, as
 * in other readers (a bigger one feels like a jump). */
const WHEEL_CAP = 16;

type GestureKind = "pinch" | "wheel" | "magnify" | "glide";

/** The fingers on the document in `box`. The hand that holds a tablet
 * rests its thumb on the panel beside it: that is no part of a pinch or
 * a swipe on the page. (A finger whose spot was drawn again under it has
 * lost its element, and still counts.) */
export function fingersOn(box: HTMLElement, e: TouchEvent): Touch[] {
	return Array.from(e.touches).filter(({ target }) => {
		const at = target as Node | null;
		return !at?.isConnected || box.contains(at);
	});
}

/** WebKit's GestureEvent, which the DOM typings do not carry. */
interface MagnifyEvent extends UIEvent {
	scale: number;
	clientX: number;
	clientY: number;
}

interface Gesture {
	kind: GestureKind;
	/** Zoom when the gesture began, and the factor applied since. */
	base: number;
	f: number;
	/** Where it began, where it is now, and (live) was last applied. */
	sx: number;
	sy: number;
	x: number;
	y: number;
	px: number;
	py: number;
	raf: number;
	/** Where an animated step is heading; an interruption lands there. */
	goal?: number;
	after?: () => void;
}

/**
 * Zoom for every viewer: two-finger pinch, Ctrl+wheel / trackpad
 * pinch (a Mac's webview reports that one as a gesture of its own),
 * double-tap, Ctrl +/-/0 and the toolbar buttons.
 *
 * The point under the fingers (or cursor) stays put. While a gesture
 * is in flight the page is only scaled on the compositor, so it tracks
 * the fingers at full frame rate however heavy the document is; the
 * document is laid out again once, when the gesture ends.
 */
export function useZoom(options: ZoomOptions): ZoomApi {
	const o = useRef(options);
	o.current = options;
	const api = useRef<ZoomApi | null>(null);
	const { scroller, content, stage, enabled = true, active = true } = options;

	useEffect(() => {
		const box = scroller.current;
		const body = content.current;
		if (!enabled || !box || !body) return;
		const layer = stage?.current ?? null;
		const get = () => o.current.get?.() ?? o.current.zoom;
		const clamp = (z: number) =>
			Math.min(o.current.max, Math.max(o.current.min, z));
		const calm = () =>
			window.matchMedia?.("(prefers-reduced-motion: reduce)").matches ?? false;

		let settling = 0;
		/** Put the pages back where they are laid out, at once. Only "none",
		 * seen by a layout, ends a transition under way: taking the style
		 * off lets it run to its end, and pdf.js cannot scroll meanwhile. */
		const rest = (el: HTMLElement) => {
			el.style.transition = "none";
			el.style.transform = "";
			el.getBoundingClientRect();
			el.style.transition = "";
		};
		/** Stop a glide that is under way (a new gesture takes over). */
		const unsettle = () => {
			if (!settling || !layer) return;
			window.clearTimeout(settling);
			settling = 0;
			rest(layer);
		};
		/** Set the zoom so the content at (fx, fy) lands on (tx, ty). With
		 * `glide`, what the scroll cannot reach (above the top of the
		 * document, or a page that centres itself once it is narrower than
		 * the screen) glides there from where the gesture left it, instead
		 * of jumping in one frame. */
		const apply = (
			z: number,
			fx: number,
			fy: number,
			tx = fx,
			ty = fy,
			glide = false,
		) => {
			const el = o.current.anchor?.(fx, fy) ?? body;
			const before = el.getBoundingClientRect();
			const u = before.width ? (fx - before.left) / before.width : 0;
			const v = before.height ? (fy - before.top) / before.height : 0;
			unsettle();
			if (layer) {
				rest(layer);
				layer.style.transformOrigin = "";
				layer.style.willChange = "";
			}
			if (Math.abs(z - get()) > 0.0005) o.current.commit(z);
			if (!el.isConnected) return;
			const after = el.getBoundingClientRect();
			box.scrollLeft += after.left + u * after.width - tx;
			box.scrollTop += after.top + v * after.height - ty;
			if (glide && layer && !calm()) {
				const now = el.getBoundingClientRect();
				const ex = now.left + u * now.width - tx;
				const ey = now.top + v * now.height - ty;
				if (Math.hypot(ex, ey) > 1) {
					layer.style.transform = `translate(${-ex}px, ${-ey}px)`;
					layer.getBoundingClientRect(); // start the glide from there
					layer.style.transition = "transform var(--t-slow) var(--ease)";
					layer.style.transform = "";
					settling = window.setTimeout(() => {
						settling = 0;
						layer.style.transition = "";
					}, SETTLE_MS + 30);
				}
			}
			o.current.onSettle?.();
		};

		let g: Gesture | null = null;
		let timer = 0;
		let hudTimer = 0;
		const flash = (z: number) => {
			const el = o.current.hud?.current;
			if (!el) return;
			el.textContent = o.current.label?.(z) ?? `${Math.round(z * 100)}%`;
			el.dataset.on = "";
			window.clearTimeout(hudTimer);
			hudTimer = window.setTimeout(() => delete el.dataset.on, 700);
		};

		const paint = () => {
			if (!g) return;
			g.raf = 0;
			flash(clamp(g.base * g.f));
			if (layer) {
				layer.style.transform = `translate(${g.x - g.sx}px, ${g.y - g.sy}px) scale(${g.f})`;
			} else {
				apply(clamp(g.base * g.f), g.px, g.py, g.x, g.y);
				g.px = g.x;
				g.py = g.y;
			}
		};
		const finish = () => {
			window.clearTimeout(timer);
			if (!g) return;
			cancelAnimationFrame(g.raf);
			const done = g;
			g = null;
			const z = clamp(done.base * (done.goal ?? done.f));
			flash(z);
			if (layer) apply(z, done.x, done.y, done.x, done.y, true);
			else apply(z, done.px, done.py, done.x, done.y);
			done.after?.();
		};
		const begin = (kind: GestureKind, x: number, y: number): Gesture => {
			finish();
			const next: Gesture = {
				kind,
				base: get(),
				f: 1,
				sx: x,
				sy: y,
				x,
				y,
				px: x,
				py: y,
				raf: 0,
			};
			g = next;
			unsettle();
			if (layer) {
				const r = layer.getBoundingClientRect();
				layer.style.transformOrigin = `${x - r.left}px ${y - r.top}px`;
				layer.style.willChange = "transform";
			}
			return next;
		};
		const update = (factor: number, x: number, y: number) => {
			if (!g) return;
			g.f = clamp(g.base * factor) / g.base;
			g.x = x;
			g.y = y;
			if (!g.raf) g.raf = requestAnimationFrame(paint);
		};

		const zoomTo: ZoomApi["zoomTo"] = (zoom, origin, after) => {
			finish();
			const from = get();
			const to = clamp(zoom);
			if (Math.abs(to - from) < 0.0005) {
				after?.();
				return;
			}
			const r = box.getBoundingClientRect();
			const [x, y] = origin ?? [r.left + r.width / 2, r.top + r.height / 2];
			const glide = begin("glide", x, y);
			glide.goal = to / from;
			glide.after = after;
			if (calm()) {
				finish();
			} else if (layer) {
				glide.f = glide.goal;
				layer.style.transition = "transform var(--t-med) var(--ease)";
				layer.getBoundingClientRect(); // start the transition from rest
				layer.style.transform = `scale(${glide.f})`;
				timer = window.setTimeout(finish, ZOOM_MS + 20);
			} else {
				const t0 = performance.now();
				const step = (now: number) => {
					if (g !== glide) return;
					const t = Math.min(1, Math.max(0, (now - t0) / ZOOM_MS));
					glide.f = (to / from) ** (1 - (1 - t) ** 3);
					glide.raf = 0;
					paint();
					if (t < 1) glide.raf = requestAnimationFrame(step);
					else finish();
				};
				glide.raf = requestAnimationFrame(step);
				// Frames can stall (a backgrounded window); still arrive.
				timer = window.setTimeout(finish, ZOOM_MS * 2);
			}
		};
		/** Where a button zooms from: the line being read stays the line at
		 * the top. From the middle, two steps on a phone took the words off
		 * the screen. A page that still fits grows from its middle. */
		const corner = (factor: number): [number, number] | undefined => {
			if (!o.current.fromCorner) return undefined;
			const r = box.getBoundingClientRect();
			const page = o.current
				.anchor?.(r.left + r.width / 2, r.top + r.height / 2)
				?.getBoundingClientRect();
			if (page && page.width * factor <= r.width)
				return [r.left + r.width / 2, r.top];
			const rtl = getComputedStyle(body).direction === "rtl";
			const left = Math.max(r.left, page?.left ?? r.left);
			const right = Math.min(r.right, page?.right ?? r.right);
			return [rtl ? right : left, r.top];
		};
		api.current = {
			zoomTo,
			zoomBy: (factor, origin) => {
				// From where the step under way ends, so quick taps all count.
				finish();
				zoomTo(get() * factor, origin ?? corner(factor));
			},
			settle: () => {
				finish();
				// And the glide that ends it, to its last fraction of a pixel:
				// pdf.js cannot scroll to a page while the pages are moving.
				unsettle();
				if (layer) rest(layer);
			},
		};

		// --- touch: pinch, tap, double tap ---
		const mid = (t: Touch[]): [number, number] => [
			(t[0].clientX + t[1].clientX) / 2,
			(t[0].clientY + t[1].clientY) / 2,
		];
		const spread = (t: Touch[]) =>
			Math.hypot(t[0].clientX - t[1].clientX, t[0].clientY - t[1].clientY);
		let spread0 = 1;
		let tap: { x: number; y: number; t: number; moved: boolean } | null = null;
		// Far in the past: event times start at zero when the page loads,
		// so zero would make the first tap of all look like a second one.
		let lastTap = Number.NEGATIVE_INFINITY;
		let tapTimer = 0;

		const onStart = (e: TouchEvent) => {
			const on = fingersOn(box, e);
			if (on.length === 2) {
				e.preventDefault();
				tap = null;
				window.clearTimeout(tapTimer);
				begin("pinch", ...mid(on));
				spread0 = spread(on) || 1;
			} else if (on.length === 1) {
				tap = {
					x: on[0].clientX,
					y: on[0].clientY,
					t: e.timeStamp,
					moved: false,
				};
			}
		};
		const onMove = (e: TouchEvent) => {
			const on = fingersOn(box, e);
			if (tap && on.length === 1) {
				const dx = on[0].clientX - tap.x;
				const dy = on[0].clientY - tap.y;
				if (Math.hypot(dx, dy) > 10) tap.moved = true;
			}
			if (g?.kind !== "pinch" || on.length !== 2) return;
			e.preventDefault();
			update(spread(on) / spread0, ...mid(on));
		};
		const onEnd = (e: TouchEvent) => {
			const on = fingersOn(box, e);
			if (g?.kind === "pinch") {
				if (on.length < 2) finish();
				return;
			}
			const done = tap;
			tap = null;
			if (!done || done.moved || on.length > 0 || e.timeStamp - done.t > 300)
				return;
			const target = e.target as HTMLElement;
			if (target.closest("a, button, input, .annotationLayer section")) return;
			const twice = o.current.doubleTap !== false;
			if (twice && e.timeStamp - lastTap < 300) {
				window.clearTimeout(tapTimer);
				lastTap = Number.NEGATIVE_INFINITY;
				if (o.current.onDoubleTap) o.current.onDoubleTap(done.x, done.y);
				else {
					const home = o.current.home ?? 1;
					const near = Math.abs(get() / home - 1) < 0.02;
					zoomTo(near ? home * 2.5 : home, [done.x, done.y]);
				}
				return;
			}
			lastTap = e.timeStamp;
			if (!o.current.onTap || window.getSelection()?.toString()) return;
			// Wait out a possible second tap before acting on the first.
			tapTimer = window.setTimeout(
				() => o.current.onTap?.(target, done.x, done.y),
				twice ? 280 : 0,
			);
		};

		// --- Ctrl+wheel, which is also how a trackpad pinch arrives ---
		const onWheel = (e: WheelEvent) => {
			if (!e.ctrlKey && !e.metaKey) return;
			e.preventDefault();
			const wheel =
				g?.kind === "wheel" ? g : begin("wheel", e.clientX, e.clientY);
			if (layer)
				layer.style.transition = "transform var(--t-instant) var(--ease)";
			const delta = Math.max(-WHEEL_CAP, Math.min(WHEEL_CAP, e.deltaY));
			update(wheel.f * Math.exp(-delta * 0.01), wheel.x, wheel.y);
			window.clearTimeout(timer);
			timer = window.setTimeout(finish, 180);
		};

		// --- a trackpad pinch on a Mac: WebKit sends it as gesture events
		// that carry the scale since the fingers came down, not as a wheel ---
		const onMagnify = (e: Event) => {
			const { scale, clientX, clientY } = e as MagnifyEvent;
			e.preventDefault();
			if (e.type === "gesturestart") begin("magnify", clientX, clientY);
			else if (g?.kind !== "magnify") return;
			else if (e.type === "gesturechange") update(scale || 1, clientX, clientY);
			else finish();
		};

		box.addEventListener("gesturestart", onMagnify);
		box.addEventListener("gesturechange", onMagnify);
		box.addEventListener("gestureend", onMagnify);
		box.addEventListener("touchstart", onStart, { passive: false });
		box.addEventListener("touchmove", onMove, { passive: false });
		box.addEventListener("touchend", onEnd);
		box.addEventListener("touchcancel", onEnd);
		box.addEventListener("wheel", onWheel, { passive: false });
		return () => {
			finish();
			unsettle();
			window.clearTimeout(tapTimer);
			window.clearTimeout(hudTimer);
			api.current = null;
			box.removeEventListener("gesturestart", onMagnify);
			box.removeEventListener("gesturechange", onMagnify);
			box.removeEventListener("gestureend", onMagnify);
			box.removeEventListener("touchstart", onStart);
			box.removeEventListener("touchmove", onMove);
			box.removeEventListener("touchend", onEnd);
			box.removeEventListener("touchcancel", onEnd);
			box.removeEventListener("wheel", onWheel);
		};
	}, [scroller, content, stage, enabled]);

	// --- Ctrl/Cmd with + - 0, as in every desktop reader ---
	useEffect(() => {
		if (!enabled || !active) return;
		const onKey = (e: KeyboardEvent) => {
			const z = api.current;
			// A tool or dialog over the document has the keys (Fill and
			// sign has no zoom of its own: the page under it stays as it is).
			if (!z || !ownsKeys()) return;
			if (matches(e, "zoomIn")) z.zoomBy(1.25);
			else if (matches(e, "zoomOut")) z.zoomBy(1 / 1.25);
			else if (matches(e, "zoomReset")) {
				if (o.current.onReset) o.current.onReset();
				else z.zoomTo(o.current.home ?? 1);
			} else return;
			e.preventDefault();
		};
		document.addEventListener("keydown", onKey);
		return () => document.removeEventListener("keydown", onKey);
	}, [enabled, active]);

	return useMemo<ZoomApi>(
		() => ({
			zoomTo: (...args) => api.current?.zoomTo(...args),
			zoomBy: (...args) => api.current?.zoomBy(...args),
			settle: () => api.current?.settle(),
		}),
		[],
	);
}

/**
 * A viewer's zoom level as React state, starting from the one saved
 * with the reading position. `commit` applies a zoom at once: `useZoom`
 * measures the page straight after calling it.
 */
export function useZoomLevel(
	position?: Position,
): [zoom: number, commit: (zoom: number) => void] {
	const [zoom, setZoom] = useState(1);
	useEffect(() => {
		if (position?.kind === "scroll" && position.zoom) setZoom(position.zoom);
	}, [position]);
	const commit = useCallback((z: number) => flushSync(() => setZoom(z)), []);
	return [zoom, commit];
}

/**
 * Restore and persist a scroll ratio (plus zoom) for reflowing
 * viewers. Restores once `ready` turns true; saves debounced.
 */
export function useScrollMemory(
	scroller: RefObject<HTMLElement | null>,
	ready: boolean,
	position: Position | undefined,
	onPosition: (p: Position) => void,
	zoom?: number,
	/** The document's parts, where those off the screen are not laid
	 * out (paged.tsx, setParts). */
	parts?: () => ArrayLike<HTMLElement>,
) {
	const partsRef = useRef(parts);
	const capture = usePositionCapture();
	partsRef.current = parts;
	const remember = useSetting("rememberPosition");
	const restored = useRef(false);
	const onPositionRef = useRef(onPosition);
	onPositionRef.current = onPosition;
	const zoomRef = useRef(zoom);
	zoomRef.current = zoom;

	useEffect(() => {
		const el = scroller.current;
		if (!ready || !el || restored.current) return;
		restored.current = true;
		if (partsRef.current) setParts(el, () => partsRef.current?.() ?? []);
		if (remember && position?.kind === "scroll") {
			requestAnimationFrame(() => goToPlace(el, position));
		}
	}, [ready, scroller, position, remember]);

	useEffect(() => {
		const el = scroller.current;
		if (!ready || !el) return;
		const onScroll = () => {
			if (!el.clientHeight) return;
			unrest(el);
			// A tab may have lost its layout before cleanup. Keep a cheap
			// fallback and inspect individual chapters only when at rest.
			const ratio = remember ? readRatio(el) : 0;
			capture.schedule(() => {
				const place = el.clientHeight ? restAt(el) : { ratio };
				if (remember)
					onPositionRef.current({
						kind: "scroll",
						...place,
						zoom: zoomRef.current,
					});
			});
		};
		el.addEventListener("scroll", onScroll, { passive: true });
		return () => {
			capture.cancel();
			el.removeEventListener("scroll", onScroll);
		};
	}, [ready, scroller, remember, capture]);
}

/** A bookmark's name: the words at the top of the screen. */
const WORDS = 80;
/** What reads as a line or a paragraph of a document. */
const BLOCKS = "p, li, h1, h2, h3, h4, h5, h6, pre, td, th, blockquote, dt, dd";

/**
 * The first words at the top of the screen. Found by halving the
 * document's paragraphs (in order, so the first one still showing is
 * found in a few steps however long it is), not by asking what is under
 * a point: a menu that is still closing would answer that instead.
 */
function wordsAtTop(scroller: HTMLElement, content: HTMLElement): string {
	const top = shownBand(scroller).top + 8;
	const blocks = content.querySelectorAll<HTMLElement>(BLOCKS);
	let lo = 0;
	let hi = blocks.length;
	while (lo < hi) {
		const mid = (lo + hi) >> 1;
		if (blocks[mid].getBoundingClientRect().bottom <= top) lo = mid + 1;
		else hi = mid;
	}
	for (let i = lo; i < Math.min(blocks.length, lo + 20); i++) {
		const block = blocks[i];
		let text = block.textContent ?? "";
		if (block.tagName === "PRE") {
			// A whole text file is one block: its line at the top.
			const box = block.getBoundingClientRect();
			const line = Number.parseFloat(getComputedStyle(block).lineHeight) || 20;
			const lines = text.split("\n");
			const from = Math.max(0, Math.floor((top - box.top) / line));
			text = lines.slice(from).find((l) => l.trim()) ?? "";
		}
		const words = text.replace(/\s+/g, " ").trim();
		if (words) return words.slice(0, WORDS);
	}
	return "";
}

/**
 * Bookmarks for a document that scrolls (Word, text, flowing documents):
 * a place is how far down it is, named after the words found there.
 */
export function useScrollBookmarks(
	scroller: RefObject<HTMLElement | null>,
	content: RefObject<HTMLElement | null>,
): BookmarkSource {
	return useMemo(
		() => ({
			here: () => {
				const el = scroller.current;
				if (!el) return null;
				const place = readPlace(el);
				const words = content.current ? wordsAtTop(el, content.current) : "";
				return {
					label:
						words || t("{n}% through", { n: Math.round(place.ratio * 100) }),
					position: { kind: "scroll", ...place },
				};
			},
			go: (position) => {
				const el = scroller.current;
				if (!el || position.kind !== "scroll") return;
				goToPlace(el, position);
			},
		}),
		[scroller, content],
	);
}

/**
 * A tap on a side of the screen turns the page, where the reader asked
 * for that (Settings, Reading): the left quarter back, the right quarter
 * on. `onStep` turns a page; without it the document scrolls a screen.
 * The returned handler says whether it turned (else the tap is the
 * viewer's, to show or hide the bars).
 */
export function useTapToTurn(
	scroller: RefObject<HTMLElement | null>,
	onStep?: (dir: 1 | -1) => void,
): (x: number) => boolean {
	const tapToTurn = useSetting("tapToTurn");
	const on = useRef(tapToTurn);
	on.current = tapToTurn;
	const step = useRef(onStep);
	step.current = onStep;
	return useCallback(
		(x: number) => {
			const el = scroller.current;
			if (!on.current || !el) return false;
			const box = el.getBoundingClientRect();
			const at = (x - box.left) / box.width;
			const dir = at < 0.25 ? -1 : at > 0.75 ? 1 : 0;
			if (!dir) return false;
			if (step.current) step.current(dir);
			else if (isPaged(el))
				el.scrollTo({
					left:
						(Math.round(el.scrollLeft / el.clientWidth) + dir) * el.clientWidth,
					behavior: scrollBehavior(),
				});
			else el.scrollTop += dir * el.clientHeight * 0.9;
			return true;
		},
		[scroller],
	);
}

/** What an Office or OpenDocument file says about itself, as a lazy
 * Details getter (parsed only if the reader opens Details). */
export function useOfficeDetails(
	data: ArrayBuffer,
	format: FileFormat,
): () => Array<[string, string]> {
	const cached = useRef<{
		data: ArrayBuffer;
		format: FileFormat;
		meta: ReturnType<typeof readOfficeMeta>;
	} | null>(null);
	return useCallback(() => {
		let meta: ReturnType<typeof readOfficeMeta>;
		if (
			cached.current &&
			cached.current.data === data &&
			cached.current.format === format
		) {
			meta = cached.current.meta;
		} else {
			meta = readOfficeMeta(data, format);
			cached.current = { data, format, meta };
		}
		const when = (d: Date | undefined) =>
			d?.toLocaleString(locale(), { dateStyle: "medium", timeStyle: "short" });
		const rows: Array<[string, string | undefined]> = [
			[t("Title"), meta.title],
			[t("Subject"), meta.subject],
			[t("Author"), meta.author],
			[t("Created"), when(meta.created)],
			[t("Last changed"), when(meta.modified)],
			[
				t("Last changed by"),
				meta.lastAuthor !== meta.author ? meta.lastAuthor : undefined,
			],
			[t("Pages"), meta.pages?.toLocaleString(locale())],
			[t("Words"), meta.words?.toLocaleString(locale())],
			[t("Made with"), meta.application],
		];
		return rows.filter((row): row is [string, string] => !!row[1]);
	}, [data, format]);
}
