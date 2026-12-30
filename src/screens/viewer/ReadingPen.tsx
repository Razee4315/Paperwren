import { t } from "@/lib/i18n";
import { IconButton, ownsKeys } from "@/ui";
import { X } from "lucide-react";
import { useEffect, useRef, useSyncExternalStore } from "react";
import s from "./ReadingPen.module.css";

/**
 * The reading pen: ink for following a line or pointing at a word. It
 * stays HOLD_MS after the stroke ends, fades over FADE_MS, and is never
 * saved. Mark up is for marks that stay.
 *
 * One canvas covers the visible part of the pages, not the pages
 * themselves, so its size does not grow with the zoom. Points are kept
 * in the scrolled content's coordinates, so ink moves with the page.
 */
const HOLD_MS = 1500;
const FADE_MS = 1000;
/** About 2,560 × 1,600. A canvas that big is safe in any WebView; the
 * page size × DPR at a high zoom was not. */
const MAX_PIXELS = 4_096_000;
const MAX_POINTS = 8192;
const MAX_STROKES = 128;
/** Points closer than this, in CSS pixels, add nothing to a line. */
const MIN_STEP = 1.5;

type Ink = 0 | 1;
/** A thin line, and a wide see-through one, in the theme's colours. */
const INK_TOKEN = ["--danger", "--highlight"];
const INK_WIDTH = [3, 16];
const INK_ALPHA = [0.9, 1];

/** The ink chosen last, while the app is open. Not stored. */
let ink: Ink = 0;
const inkWatchers = new Set<() => void>();
function setInk(next: Ink) {
	ink = next;
	for (const then of inkWatchers) then();
}
function onInkChange(then: () => void) {
	inkWatchers.add(then);
	return () => {
		inkWatchers.delete(then);
	};
}
const readInk = () => ink;

export function ReadingPen({
	container,
	clearKey,
	onClose,
}: {
	/** The scroll box of the pages. */
	container: HTMLElement;
	/** The ink is wiped when this changes: a zoom, a turn, a new page in
	 * a flow that turns pages. */
	clearKey: string;
	onClose: () => void;
}) {
	const canvasRef = useRef<HTMLCanvasElement>(null);
	const clearRef = useRef(() => {});
	const closeRef = useRef(onClose);
	closeRef.current = onClose;

	useEffect(() => {
		const canvas = canvasRef.current;
		const ctx = canvas?.getContext("2d");
		if (!canvas || !ctx) return;
		const fade = window.matchMedia?.("(prefers-reduced-motion: reduce)").matches
			? 0
			: FADE_MS;
		const life = HOLD_MS + fade;
		// Every stroke's points in one pool, taken once.
		const xs = new Float32Array(MAX_POINTS);
		const ys = new Float32Array(MAX_POINTS);
		const first = new Int32Array(MAX_STROKES);
		const end = new Int32Array(MAX_STROKES);
		const ended = new Float64Array(MAX_STROKES);
		const kind = new Uint8Array(MAX_STROKES);
		const colours = ["", ""];
		let strokes = 0;
		let points = 0;
		let drawing = -1;
		let pointer = -1;
		let drawingByTouch = false;
		let left = 0;
		let top = 0;
		let ratio = 1;
		let frame = 0;
		let dirty = false;

		/** Drop strokes that are gone, and move the rest to the front. */
		const compact = (now: number) => {
			let w = 0;
			let p = 0;
			for (let i = 0; i < strokes; i++) {
				if (i !== drawing && now - ended[i] >= life) continue;
				const n = end[i] - first[i];
				xs.copyWithin(p, first[i], end[i]);
				ys.copyWithin(p, first[i], end[i]);
				first[w] = p;
				end[w] = p + n;
				ended[w] = ended[i];
				kind[w] = kind[i];
				if (i === drawing) drawing = w;
				p += n;
				w++;
			}
			strokes = w;
			points = p;
		};

		const draw = (now: number) => {
			ctx.setTransform(1, 0, 0, 1, 0, 0);
			ctx.clearRect(0, 0, canvas.width, canvas.height);
			ctx.setTransform(
				ratio,
				0,
				0,
				ratio,
				-container.scrollLeft * ratio,
				-container.scrollTop * ratio,
			);
			for (let i = 0; i < strokes; i++) {
				let alpha = 1;
				if (i !== drawing) {
					const age = now - ended[i] - HOLD_MS;
					if (age > 0) alpha = fade > 0 ? 1 - age / fade : 0;
					if (alpha <= 0) continue;
				}
				const k = kind[i];
				ctx.globalAlpha = alpha * INK_ALPHA[k];
				ctx.strokeStyle = colours[k];
				ctx.lineWidth = INK_WIDTH[k];
				ctx.beginPath();
				ctx.moveTo(xs[first[i]], ys[first[i]]);
				// One point is a dot.
				if (end[i] - first[i] === 1)
					ctx.lineTo(xs[first[i]] + 0.01, ys[first[i]]);
				for (let j = first[i] + 1; j < end[i]; j++) ctx.lineTo(xs[j], ys[j]);
				ctx.stroke();
			}
		};

		// Redraw only while there is ink: a stroke in hand, or one not yet
		// gone. The loop stops when the last one has faded.
		const tick = (now: number) => {
			frame = 0;
			let live = drawing >= 0;
			let fading = false;
			for (let i = 0; i < strokes; i++) {
				if (i === drawing) continue;
				const age = now - ended[i];
				if (age < life) {
					live = true;
					if (age > HOLD_MS) fading = true;
				}
			}
			if (dirty || fading || !live) draw(now);
			dirty = false;
			if (live) frame = requestAnimationFrame(tick);
			else strokes = points = 0;
		};
		const kick = () => {
			dirty = true;
			if (!frame) frame = requestAnimationFrame(tick);
		};

		const add = (clientX: number, clientY: number) => {
			const x = clientX - left + container.scrollLeft;
			const y = clientY - top + container.scrollTop;
			const at = end[drawing] - 1;
			if (
				at >= first[drawing] &&
				Math.abs(x - xs[at]) + Math.abs(y - ys[at]) < MIN_STEP
			)
				return;
			if (points >= MAX_POINTS) compact(performance.now());
			if (points >= MAX_POINTS) return;
			xs[points] = x;
			ys[points] = y;
			points++;
			end[drawing] = points;
			kick();
		};

		const finish = () => {
			if (drawing < 0) return;
			ended[drawing] = performance.now();
			drawing = -1;
			pointer = -1;
			kick();
		};

		const onDown = (e: PointerEvent) => {
			if (e.button !== 0 || !e.isPrimary || drawing >= 0) return;
			// Not a link's click, a selection, or a tap that turns the page.
			e.preventDefault();
			e.stopPropagation();
			try {
				container.setPointerCapture(e.pointerId);
			} catch {}
			// Read once a stroke, not on every move.
			const box = container.getBoundingClientRect();
			left = box.left;
			top = box.top;
			const k = ink;
			colours[k] = getComputedStyle(canvas)
				.getPropertyValue(INK_TOKEN[k])
				.trim();
			const now = performance.now();
			compact(now);
			while (
				strokes > 0 &&
				(strokes >= MAX_STROKES || points > MAX_POINTS / 2)
			) {
				ended[0] = Number.NEGATIVE_INFINITY;
				compact(now);
			}
			drawing = strokes++;
			first[drawing] = end[drawing] = points;
			ended[drawing] = Number.POSITIVE_INFINITY;
			kind[drawing] = k;
			pointer = e.pointerId;
			drawingByTouch = e.pointerType === "touch";
			add(e.clientX, e.clientY);
		};
		const onMove = (e: PointerEvent) => {
			if (e.pointerId === pointer) add(e.clientX, e.clientY);
		};
		const onUp = (e: PointerEvent) => {
			// Capturing a touch on the scroller transfers it from the page
			// underneath. That page's lost capture is not the end of the stroke.
			if (e.type === "lostpointercapture" && e.target !== container) return;
			if (e.pointerId === pointer) finish();
		};
		// Two fingers can take over a finger stroke for a pinch. A palm on
		// the page while the stylus is down must not interrupt the pen.
		const onTouchStart = (e: TouchEvent) => {
			if (e.touches.length > 1 && (drawing < 0 || drawingByTouch))
				return finish();
			e.preventDefault();
			e.stopPropagation();
		};
		const onClick = (e: MouseEvent) => {
			// A pointer's click; Enter on a focused link still follows it.
			if (e.detail === 0) return;
			e.preventDefault();
			e.stopPropagation();
		};
		const onMenu = (e: Event) => {
			if (drawing >= 0) e.preventDefault();
		};
		const onScroll = () => {
			if (strokes) kick();
		};

		const ro = new ResizeObserver(([entry]) => {
			const size = entry.borderBoxSize?.[0];
			const w = size ? size.inlineSize : entry.contentRect.width;
			const h = size ? size.blockSize : entry.contentRect.height;
			if (!w || !h) return;
			ratio = Math.min(
				window.devicePixelRatio || 1,
				Math.sqrt(MAX_PIXELS / (w * h)),
			);
			canvas.width = Math.floor(w * ratio);
			canvas.height = Math.floor(h * ratio);
			ctx.lineCap = "round";
			ctx.lineJoin = "round";
			kick();
		});
		ro.observe(container, { box: "border-box" });

		clearRef.current = () => {
			drawing = pointer = -1;
			strokes = points = 0;
			kick();
		};

		const capture = { capture: true };
		const active = { capture: true, passive: false };
		container.setAttribute("data-reading-pen", "");
		container.addEventListener("pointerdown", onDown, capture);
		container.addEventListener("pointermove", onMove, capture);
		container.addEventListener("pointerup", onUp, capture);
		container.addEventListener("pointercancel", onUp, capture);
		container.addEventListener("lostpointercapture", onUp, capture);
		container.addEventListener("touchstart", onTouchStart, active);
		container.addEventListener("click", onClick, capture);
		container.addEventListener("contextmenu", onMenu, capture);
		container.addEventListener("scroll", onScroll, { passive: true });
		return () => {
			ro.disconnect();
			cancelAnimationFrame(frame);
			clearRef.current = () => {};
			container.removeAttribute("data-reading-pen");
			container.removeEventListener("pointerdown", onDown, capture);
			container.removeEventListener("pointermove", onMove, capture);
			container.removeEventListener("pointerup", onUp, capture);
			container.removeEventListener("pointercancel", onUp, capture);
			container.removeEventListener("lostpointercapture", onUp, capture);
			container.removeEventListener("touchstart", onTouchStart, active);
			container.removeEventListener("click", onClick, capture);
			container.removeEventListener("contextmenu", onMenu, capture);
			container.removeEventListener("scroll", onScroll);
			// Give the canvas's memory back now, not when it is collected.
			canvas.width = 0;
			canvas.height = 0;
		};
	}, [container]);

	// biome-ignore lint/correctness/useExhaustiveDependencies: the key is the reason to clear.
	useEffect(() => clearRef.current(), [clearKey]);

	// Escape puts the pen away, unless a dialog over the page has the keys.
	useEffect(() => {
		const onKey = (e: KeyboardEvent) => {
			if (e.key !== "Escape" || e.defaultPrevented || !ownsKeys()) return;
			e.preventDefault();
			closeRef.current();
		};
		window.addEventListener("keydown", onKey, true);
		return () => window.removeEventListener("keydown", onKey, true);
	}, []);

	return <canvas ref={canvasRef} className={s.ink} />;
}

/** The pen's own controls, for the viewer's bar (Shell, `tool`): over
 * the page they covered lines a finger that draws could not scroll out. */
export function PenTools({ onClose }: { onClose: () => void }) {
	const now = useSyncExternalStore(onInkChange, readInk);
	const inks: Array<[Ink, string]> = [
		[0, t("Pen")],
		[1, t("Marker")],
	];
	return (
		<div
			className={s.bar}
			role="toolbar"
			aria-label={t("Reading pen")}
			data-testid="reading-pen-bar"
		>
			<div className={s.inks} role="radiogroup" aria-label={t("Ink")}>
				{inks.map(([value, label]) => (
					<button
						key={value}
						type="button"
						// biome-ignore lint/a11y/useSemanticElements: a pair of buttons with radio semantics, as the inks in Mark up
						role="radio"
						aria-checked={now === value}
						aria-label={label}
						title={label}
						className={s.inkChoice}
						onClick={() => setInk(value)}
						data-testid={`reading-pen-ink-${value}`}
					>
						<span className={s.sample} data-ink={value} aria-hidden="true" />
						<span className={s.inkName}>{label}</span>
					</button>
				))}
			</div>
			<IconButton
				label={t("Close")}
				onClick={onClose}
				data-testid="reading-pen-close"
			>
				<X size={18} />
			</IconButton>
		</div>
	);
}
