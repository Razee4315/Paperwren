import { isDesktop } from "@/lib/env";
import { msg, t } from "@/lib/i18n";
import { type PixelImage, type ReadPhoto, inkRgb } from "@/lib/inkFromPhoto";
import { BLACK_INK, BLUE_INK } from "@/lib/inks";
import {
	MAX_NAME,
	type Signature,
	inkBounds,
	inkFromPicture,
	readPicture,
} from "@/lib/signatures";
import { Button, Dialog, IconButton, toast } from "@/ui";
import {
	Check,
	ImageUp,
	Info,
	Maximize,
	Minimize,
	Minus,
	Plus,
	Redo2,
	Undo2,
} from "lucide-react";
import {
	type CSSProperties,
	useEffect,
	useId,
	useLayoutEffect,
	useMemo,
	useRef,
	useState,
} from "react";
import "@/styles/signature-fonts.css";
import { InkChoice } from "./InkChoice";
import s from "./Tools.module.css";
import { markPointer } from "./markPointer";
import {
	type PenSample,
	type PenStroke,
	WIDEST,
	addSample,
	drawPieces,
	drawStrokes,
	drawTail,
} from "./penStroke";
import { MAX_WIDTH, canvasOf, cut, pickPicture, pixelsOf } from "./pictures";

type Way = "draw" | "type" | "photo";
/** A part of a photo: left, top, right, bottom, as fractions of it. */
type Trim = [number, number, number, number];
/** How tall the photo is shown, at most. */
const FRAME_HEIGHT = 220;

/** Faces for a typed signature: bundled (styles/signature-fonts.css),
 * so every system shows the same three. Letters they lack (Urdu,
 * Arabic, Chinese) come from the system's own. */
const HANDS = [
	'"Dancing Script", cursive',
	'"Great Vibes", cursive',
	'"Caveat", cursive',
];
/** A typed name's preview, at most and at least, in pixels. */
const HAND_SIZE = 38;
const HAND_MIN = 18;
const INKS = [BLACK_INK, BLUE_INK];
const PICTURE_NOT_CERTIFICATE = msg(
	"This adds a picture of your signature, not a digital certificate.",
);
/** Canvas pixels per CSS pixel: the screen's own, so the line is as
 * sharp as the words round it; at least 2, at most 3. */
const density = () => between(2, window.devicePixelRatio || 1, 3);
const between = (low: number, n: number, high: number) =>
	Math.max(low, Math.min(high, n));

/**
 * Make a signature: draw it with a finger, a pen or the mouse; type it
 * in a handwriting face; or take it from a photo of one signed on
 * paper, whose paper is made clear. It can be kept on this device for
 * the next form.
 */
export function SignaturePad({
	initials = false,
	full,
	ink: startInk = INKS[1],
	onInk,
	onDone,
	onClose,
}: {
	initials?: boolean;
	/** Said when as many of its kind are kept as can be: it is used, not
	 * kept, and this says how to make room. */
	full?: string;
	/** The ink it starts with: the one for all that is added. */
	ink?: string;
	/** The ink picked here becomes that one too. */
	onInk?: (ink: string) => void;
	/** The signature made, and whether to keep it on this device: the
	 * caller keeps it, and says so if that fails. */
	onDone: (signature: Signature, keep: boolean) => void;
	onClose: () => void;
}) {
	const [way, setWay] = useState<Way>("draw");
	const [ink, pickInk] = useState(startInk);
	const setInk = (next: string) => {
		pickInk(next);
		onInk?.(next);
	};
	const [penWidth, setPenWidth] = useState(2.6);
	const [typed, setTyped] = useState("");
	const [hand, setHand] = useState(0);
	const [keep, setKeep] = useState(false);
	const [name, setName] = useState("");
	const nameId = useId();
	const [drawn, setDrawn] = useState(false);
	const [canRedo, setCanRedo] = useState(false);
	const [fullScreen, setFullScreen] = useState(false);
	// The picture as it was picked, the part of it kept (read against its
	// paper once), how dark its ink reads, its colours, and what that
	// makes.
	const [raw, setRaw] = useState<HTMLCanvasElement | null>(null);
	const [trim, setTrim] = useState<Trim | null>(null);
	const [read, setRead] = useState<PixelImage | ReadPhoto | null>(null);
	const [depth, setDepth] = useState(0);
	const [oneInk, setOneInk] = useState(false);
	const photo = useMemo(() => {
		if (!read) return null;
		const out = inkFromPicture(read, {
			depth,
			ink: oneInk ? inkRgb(ink) : null,
		});
		return inkBounds(out.data, out.width, out.height, 0) ? canvasOf(out) : null;
	}, [read, depth, oneInk, ink]);
	const photoPreview = useMemo(
		() => (photo ? photo.toDataURL("image/png") : null),
		[photo],
	);
	const trimTo = (next: Trim | null) => {
		if (!raw) return;
		setTrim(next);
		const [x0, y0, x1, y1] = next ?? [0, 0, 1, 1];
		const out = document.createElement("canvas");
		out.width = Math.max(1, Math.round((x1 - x0) * raw.width));
		out.height = Math.max(1, Math.round((y1 - y0) * raw.height));
		out
			.getContext("2d", { willReadFrequently: true })
			?.drawImage(raw, -x0 * raw.width, -y0 * raw.height);
		setRead(readPicture(pixelsOf(out)));
	};
	const pad = useRef<HTMLCanvasElement>(null);
	/** Over the pad: the end of the line being drawn, a frame at a time. */
	const wet = useRef<HTMLCanvasElement>(null);
	const strokes = useRef<PenStroke[]>([]);
	const undone = useRef<PenStroke[]>([]);
	// The stroke in hand: where the pad is (read once, as it begins), the
	// last thing the pointer said, how much of it is on the pad, and the
	// frame asked for.
	const drawing = useRef<{
		box: DOMRect;
		last: PenSample | null;
		next: number;
		ahead: Array<[number, number]>;
		frame: number;
		tail: [number, number, number, number] | null;
	} | null>(null);
	const [pointer] = useState(markPointer);
	const [inking, setInking] = useState(false);
	const baseSize = useRef<{ w: number; h: number } | null>(null);
	const view = useRef({ scale: 1, x: 0, y: 0 });
	const expandButton = useRef<HTMLButtonElement>(null);
	const finishDrawing = () => {
		setFullScreen(false);
		requestAnimationFrame(() => expandButton.current?.focus());
	};

	// The pad draws at a density of its own, whatever its size on screen.
	// biome-ignore lint/correctness/useExhaustiveDependencies: redrawn when the ink changes
	useEffect(() => {
		const canvas = pad.current;
		if (!canvas || way !== "draw") return;
		const fit = () => {
			const box = canvas.getBoundingClientRect();
			if (!box.width || !box.height) return;
			baseSize.current ??= { w: box.width, h: box.height };
			// Fit a stable drawing plane uniformly. Points outside its original
			// bounds (drawn on the expanded pad) also fit when returning to it.
			let left = 0;
			let top = 0;
			let right = baseSize.current.w;
			let bottom = baseSize.current.h;
			for (const line of [...strokes.current, ...undone.current]) {
				const margin = (line.width * WIDEST) / 2 + 2;
				for (const [x, y] of line.points) {
					left = Math.min(left, x - margin);
					top = Math.min(top, y - margin);
					right = Math.max(right, x + margin);
					bottom = Math.max(bottom, y + margin);
				}
			}
			const scale = Math.min(
				box.width / (right - left),
				box.height / (bottom - top),
			);
			view.current = {
				scale,
				x: (box.width - (right - left) * scale) / 2 - left * scale,
				y: (box.height - (bottom - top) * scale) / 2 - top * scale,
			};
			dense.current = density();
			for (const each of [canvas, wet.current]) {
				if (!each) continue;
				each.width = Math.round(box.width * dense.current);
				each.height = Math.round(box.height * dense.current);
			}
			if (drawing.current) {
				drawing.current.box = box;
				drawing.current.tail = null;
			}
			redraw();
		};
		fit();
		const ro = new ResizeObserver(fit);
		ro.observe(canvas);
		return () => ro.disconnect();
	}, [way, ink]);

	/** Canvas pixels per CSS pixel the pad was last sized at. */
	const dense = useRef(2);
	const onCanvas = () => ({
		scale: view.current.scale * dense.current,
		x: view.current.x * dense.current,
		y: view.current.y * dense.current,
	});
	const dryTail = () => {
		const d = drawing.current;
		if (!d?.tail) return;
		wet.current?.getContext("2d")?.clearRect(...d.tail);
		d.tail = null;
	};
	const redraw = () => {
		const canvas = pad.current;
		if (!canvas) return;
		dryTail();
		drawStrokes(canvas, strokes.current, ink, onCanvas());
		if (drawing.current)
			drawing.current.next = Math.max(
				1,
				(strokes.current.at(-1)?.points.length ?? 0) - 1,
			);
	};

	const sampleOf = (e: PointerEvent): PenSample => ({
		x: e.clientX,
		y: e.clientY,
		at: e.timeStamp,
		pressure: e.pressure,
		kind: e.pointerType,
	});
	/** Where on the drawing plane a spot of the screen is. */
	const place = ({ x, y }: { x: number; y: number }): [number, number] => {
		const box = drawing.current?.box;
		if (!box) return [0, 0];
		return [
			(between(0, x - box.left, box.width) - view.current.x) /
				view.current.scale,
			(between(0, y - box.top, box.height) - view.current.y) /
				view.current.scale,
		];
	};
	/** Add everything the pointer did since the last event: a screen reads
	 * a finger more often than it is redrawn. */
	const follow = (e: PointerEvent) => {
		const d = drawing.current;
		const stroke = strokes.current.at(-1);
		if (!d || !stroke) return;
		const all = e.getCoalescedEvents?.() ?? [];
		for (const event of all.length ? all : [e]) {
			const sample = sampleOf(event);
			if (addSample(stroke, sample, d.last, place)) d.last = sample;
		}
	};
	/** Once a frame: the pieces that are new, and the end of the line up to
	 * where the pen will be when the frame is seen. */
	const drawFrame = () => {
		const d = drawing.current;
		const stroke = strokes.current.at(-1);
		const ctx = pad.current?.getContext("2d");
		const over = wet.current?.getContext("2d");
		if (!d) return;
		d.frame = 0;
		if (!stroke || !ctx || !over) return;
		d.next = drawPieces(ctx, stroke, ink, onCanvas(), d.next);
		dryTail();
		d.tail = drawTail(over, stroke, ink, onCanvas(), d.ahead);
		// A pen that stops is not ahead of itself: drawn again without.
		if (d.ahead.length) {
			d.ahead = [];
			d.frame = requestAnimationFrame(drawFrame);
		}
	};
	const askFrame = () => {
		const d = drawing.current;
		if (d && !d.frame) d.frame = requestAnimationFrame(drawFrame);
	};
	/** The pen lifted, or was taken away: the line drawn whole. */
	const lift = () => {
		const d = drawing.current;
		if (!d) return;
		cancelAnimationFrame(d.frame);
		redraw();
		drawing.current = null;
		setInking(false);
	};
	const discardStroke = () => {
		if (!drawing.current) return;
		strokes.current.pop();
		setDrawn(strokes.current.length > 0);
		lift();
	};
	useEffect(
		() => () => {
			if (drawing.current) cancelAnimationFrame(drawing.current.frame);
			drawing.current = null;
		},
		[],
	);

	const tabsId = useId();
	const pickingPhoto = useRef(false);
	const [picking, setPicking] = useState(false);

	const fromPhoto = async () => {
		if (pickingPhoto.current) return;
		pickingPhoto.current = true;
		setPicking(true);
		try {
			let canvas: HTMLCanvasElement | null;
			try {
				canvas = await pickPicture();
			} catch {
				if (alive.current)
					toast(t("That picture couldn't be read. Try a JPEG or PNG picture."));
				return;
			}
			if (!alive.current || !canvas) return;
			// A PNG with a clear background is used as it is; a photo of
			// paper has its paper made clear.
			const picture = readPicture(pixelsOf(canvas));
			const trial = inkFromPicture(picture);
			if (!inkBounds(trial.data, trial.width, trial.height, 0)) {
				toast(t("No signature was found in that picture"));
				return;
			}
			setTrim(null);
			setDepth(0);
			setRaw(canvas);
			setRead(picture);
		} finally {
			pickingPhoto.current = false;
			if (alive.current) setPicking(false);
		}
	};

	/** The signature as made, drawn on a canvas of its own. */
	const made = (): HTMLCanvasElement | null => {
		if (way === "draw") {
			if (!drawn) return null;
			let left = Number.POSITIVE_INFINITY;
			let top = Number.POSITIVE_INFINITY;
			let right = Number.NEGATIVE_INFINITY;
			let bottom = Number.NEGATIVE_INFINITY;
			for (const { points, width } of strokes.current) {
				for (const [x, y] of points) {
					left = Math.min(left, x - width);
					top = Math.min(top, y - width);
					right = Math.max(right, x + width);
					bottom = Math.max(bottom, y + width);
				}
			}
			// Render the original strokes at export resolution, never enlarge
			// a small preview bitmap. Bound both dimensions for tall initials.
			const scale = MAX_WIDTH / Math.max(right - left, bottom - top);
			const canvas = document.createElement("canvas");
			canvas.width = Math.max(1, Math.ceil((right - left) * scale));
			canvas.height = Math.max(1, Math.ceil((bottom - top) * scale));
			drawStrokes(canvas, strokes.current, ink, {
				scale,
				x: -left * scale,
				y: -top * scale,
			});
			return canvas;
		}
		if (way === "photo") return photo;
		if (!typed.trim()) return null;
		const canvas = document.createElement("canvas");
		const size = 120;
		const ctx = canvas.getContext("2d");
		if (!ctx) return null;
		const font = `${size}px ${HANDS[hand]}`;
		ctx.font = font;
		canvas.width = Math.ceil(ctx.measureText(typed).width + size);
		canvas.height = Math.ceil(size * 1.8);
		ctx.font = font;
		ctx.fillStyle = ink;
		ctx.textBaseline = "middle";
		ctx.fillText(typed, size / 2, canvas.height / 2);
		return canvas;
	};

	const finishing = useRef(false);
	const alive = useRef(true);
	const [busy, setBusy] = useState(false);
	useEffect(() => {
		alive.current = true;
		return () => {
			alive.current = false;
		};
	}, []);
	const done = async () => {
		if (finishing.current || drawing.current) return;
		finishing.current = true;
		setBusy(true);
		try {
			// The face is drawn only once it is read.
			if (way === "type")
				await document.fonts
					?.load(`120px ${HANDS[hand]}`, typed)
					.catch(() => {});
			const canvas = made();
			const picture = canvas ? cut(canvas) : null;
			if (!picture) {
				toast(t("No signature was found in that picture"));
				return;
			}
			const signature = {
				...picture,
				initials: initials || undefined,
				name: name.trim() || undefined,
			};
			if (alive.current) onDone(signature, keep && !full);
		} catch {
			toast(t("Couldn't save a copy. Try another folder, or free some space."));
		} finally {
			finishing.current = false;
			if (alive.current) setBusy(false);
		}
	};
	const ready =
		way === "draw" ? drawn : way === "photo" ? !!photo : !!typed.trim();
	// Each preview shows the whole name: its face shrinks to fit, once
	// the face is read, and again as the name changes.
	const hands = useRef(new Set<HTMLElement>());
	const fitHand = (el: HTMLButtonElement | null) => {
		if (el) hands.current.add(el);
	};
	// biome-ignore lint/correctness/useExhaustiveDependencies: the previews change width with these
	useLayoutEffect(() => {
		let live = true;
		// Measured as drawn, swashes and all: a script face's ink reaches
		// past the width its letters take.
		const ctx = document.createElement("canvas").getContext("2d");
		const fit = () => {
			for (const el of hands.current) {
				if (!el.isConnected) {
					hands.current.delete(el);
					continue;
				}
				if (!ctx) continue;
				const style = getComputedStyle(el);
				const room =
					el.clientWidth -
					Number.parseFloat(style.paddingLeft) -
					Number.parseFloat(style.paddingRight);
				ctx.font = `${HAND_SIZE}px ${el.style.fontFamily}`;
				const m = ctx.measureText(el.textContent ?? "");
				const wide = Math.max(
					m.width,
					m.actualBoundingBoxLeft + m.actualBoundingBoxRight,
				);
				const size =
					wide > 0 ? Math.floor((HAND_SIZE * room) / wide) : HAND_SIZE;
				el.style.fontSize = `${Math.max(HAND_MIN, Math.min(HAND_SIZE, size))}px`;
			}
		};
		fit();
		// A face read only now, once shown, is wider or narrower.
		const again = () => live && fit();
		document.fonts?.addEventListener("loadingdone", again);
		document.fonts?.ready.then(again).catch(() => {});
		return () => {
			live = false;
			document.fonts?.removeEventListener("loadingdone", again);
		};
	}, [typed, way, initials]);
	// On a phone, drawing takes the whole screen, with every control in
	// view: nothing has to be scrolled to, so no swipe lands on the pad.
	const surface = !isDesktop && way === "draw" && !fullScreen;

	return (
		<Dialog
			open
			wide
			title={initials ? t("Your initials") : t("Your signature")}
			onClose={() => {
				if (busy) return;
				if (fullScreen) finishDrawing();
				else onClose();
			}}
			fullScreen={fullScreen || surface}
			holds={ready}
			testId="signature-pad"
			actions={
				fullScreen ? (
					<Button
						onClick={finishDrawing}
						data-testid="signature-fullscreen-done"
					>
						<Check size={18} /> {t("Done")}
					</Button>
				) : (
					<>
						<Button variant="ghost" disabled={busy} onClick={onClose}>
							{t("Cancel")}
						</Button>
						<Button
							onClick={done}
							disabled={busy || inking || !ready}
							aria-busy={busy}
							data-testid="signature-done"
						>
							{t("Use it")}
						</Button>
					</>
				)
			}
		>
			<div className={surface ? s.drawSheet : s.padFrame}>
				{!fullScreen && (
					<div
						className={s.ways}
						role="tablist"
						data-roving-tabs=""
						aria-label={t("How")}
						style={
							{
								"--n": 3,
								"--i": ["draw", "type", "photo"].indexOf(way),
							} as CSSProperties
						}
					>
						{(
							[
								["draw", t("Draw")],
								["type", t("Type")],
								["photo", t("Photo")],
							] as const
						).map(([value, label]) => (
							<button
								key={value}
								id={`${tabsId}-tab-${value}`}
								type="button"
								role="tab"
								aria-selected={way === value}
								aria-controls={`${tabsId}-panel`}
								className={s.way}
								disabled={busy || inking}
								onClick={() => setWay(value)}
								data-testid={`signature-${value}`}
							>
								{label}
							</button>
						))}
					</div>
				)}

				{way === "draw" && (
					<div
						id={`${tabsId}-panel`}
						role={!fullScreen ? "tabpanel" : undefined}
						aria-labelledby={!fullScreen ? `${tabsId}-tab-draw` : undefined}
						className={`${s.padBox} ${fullScreen || surface ? s.expandedPad : ""}`}
					>
						<div className={s.padHeading}>
							<div
								className={s.inkChoices}
								role="toolbar"
								aria-label={t("Ink")}
							>
								{INKS.map((colour) => (
									<button
										key={colour}
										type="button"
										className={s.inkDot}
										aria-pressed={ink === colour}
										aria-label={
											colour === INKS[0] ? t("Black ink") : t("Blue ink")
										}
										onClick={() => setInk(colour)}
									>
										<span style={{ background: colour }} aria-hidden="true">
											{ink === colour && <Check size={14} strokeWidth={2.5} />}
										</span>
									</button>
								))}
							</div>
							<fieldset
								className={s.penWidths}
								role="toolbar"
								aria-label={t("Pen thickness")}
							>
								<legend className="visually-hidden">
									{t("Pen thickness")}
								</legend>
								{[
									{ width: 1.4, label: t("Thin pen") },
									{ width: 2.6, label: t("Medium pen") },
									{ width: 4.5, label: t("Thick pen") },
								].map(({ width, label }) => (
									<button
										key={width}
										type="button"
										className={s.penWidth}
										aria-label={label}
										title={label}
										aria-pressed={penWidth === width}
										onClick={() => setPenWidth(width)}
									>
										<span style={{ height: width }} aria-hidden="true" />
									</button>
								))}
							</fieldset>
							{!surface && (
								<button
									ref={expandButton}
									type="button"
									className={s.expandPad}
									onClick={() =>
										fullScreen ? finishDrawing() : setFullScreen(true)
									}
									data-testid="signature-fullscreen"
									aria-expanded={fullScreen}
								>
									{fullScreen ? <Minimize size={16} /> : <Maximize size={16} />}
									{fullScreen ? t("Exit full screen") : t("Full screen")}
								</button>
							)}
						</div>
						<div className={s.padSurface}>
							<canvas
								ref={pad}
								className={s.pad}
								aria-label={t("Sign here")}
								onPointerDown={(e) => {
									if (e.button !== 0 || busy) return;
									const action = pointer.begin(e.pointerId, e.pointerType);
									if (action === "ignore") return;
									if (action === "pinch") return discardStroke();
									try {
										e.currentTarget.setPointerCapture(e.pointerId);
									} catch {
										pointer.end(e.pointerId);
										return;
									}
									undone.current = [];
									setInking(true);
									setCanRedo(false);
									drawing.current = {
										box: e.currentTarget.getBoundingClientRect(),
										last: null,
										next: 1,
										ahead: [],
										frame: 0,
										tail: null,
									};
									// Width lives in the same drawing plane as the points:
									// expanding the pad must not make new strokes thinner.
									strokes.current.push({ points: [], width: penWidth });
									follow(e.nativeEvent);
									setDrawn(true);
									askFrame();
								}}
								onPointerMove={(e) => {
									const d = drawing.current;
									if (!d || !pointer.owns(e.pointerId)) return;
									follow(e.nativeEvent);
									// One step ahead only: further is a guess that shows.
									d.ahead = (e.nativeEvent.getPredictedEvents?.() ?? [])
										.slice(0, 1)
										.map((next) => place({ x: next.clientX, y: next.clientY }));
									askFrame();
								}}
								onPointerUp={(e) => {
									if (!pointer.end(e.pointerId)) return;
									follow(e.nativeEvent);
									lift();
								}}
								onPointerCancel={(e) => {
									if (pointer.end(e.pointerId)) discardStroke();
								}}
								onLostPointerCapture={(e) => {
									if (pointer.end(e.pointerId)) discardStroke();
								}}
								data-testid="signature-canvas"
							/>
							<canvas ref={wet} className={s.padWet} />
							<span className={s.padLine} aria-hidden="true" />
							{!drawn && (
								<span className={s.padHint} aria-hidden="true">
									{initials ? t("Your initials") : t("Sign here")}
								</span>
							)}
						</div>
						<div
							className={s.padTools}
							role="toolbar"
							aria-label={t("Drawing")}
						>
							<Button
								variant="ghost"
								disabled={inking || !drawn}
								onClick={() => {
									const line = strokes.current.pop();
									if (line) undone.current.push(line);
									setCanRedo(undone.current.length > 0);
									setDrawn(strokes.current.length > 0);
									redraw();
								}}
								data-testid="signature-undo"
								aria-label={t("Undo")}
								title={t("Undo")}
							>
								<Undo2 size={18} className="pw-flip" />
							</Button>
							<Button
								variant="ghost"
								disabled={inking || !canRedo}
								data-testid="signature-redo"
								aria-label={t("Redo")}
								title={t("Redo")}
								onClick={() => {
									const line = undone.current.pop();
									if (line) strokes.current.push(line);
									setCanRedo(undone.current.length > 0);
									setDrawn(strokes.current.length > 0);
									redraw();
								}}
							>
								<Redo2 size={18} className="pw-flip" />
							</Button>
							<Button
								variant="ghost"
								disabled={inking || !drawn}
								onClick={() => {
									strokes.current = [];
									undone.current = [];
									setCanRedo(false);
									setDrawn(false);
									redraw();
								}}
								data-testid="signature-clear"
							>
								{t("Clear")}
							</Button>
						</div>
					</div>
				)}

				{way === "type" && (
					<div
						id={`${tabsId}-panel`}
						role="tabpanel"
						aria-labelledby={`${tabsId}-tab-type`}
						className={s.typed}
					>
						<input
							className={s.field}
							value={typed}
							disabled={busy}
							onChange={(e) => setTyped(e.target.value)}
							placeholder={initials ? t("Your initials") : t("Your name")}
							aria-label={initials ? t("Your initials") : t("Your name")}
							autoComplete="name"
							data-testid="signature-name"
						/>
						<div
							className={s.typed}
							role="toolbar"
							aria-orientation="vertical"
							aria-label={initials ? t("Initials") : t("Signature")}
						>
							{HANDS.map((family, i) => (
								<button
									key={family}
									ref={fitHand}
									type="button"
									className={s.hand}
									aria-pressed={hand === i}
									// Grey until it is a name: the sample is not a signature.
									style={{
										fontFamily: family,
										color: typed ? ink : "var(--text-3)",
									}}
									onClick={() => setHand(i)}
									data-testid="signature-hand"
								>
									{typed || (initials ? "A.K." : t("Your name"))}
								</button>
							))}
						</div>
					</div>
				)}

				{way === "photo" && (
					<div
						id={`${tabsId}-panel`}
						role="tabpanel"
						aria-labelledby={`${tabsId}-tab-photo`}
						className={s.photo}
					>
						{raw && <PhotoTrim source={raw} trim={trim} onTrim={trimTo} />}
						{raw && (
							// As tall with a signature or without: the dialog must not
							// move under a finger still dragging on the photo.
							<div className={s.photoResult}>
								{photoPreview ? (
									<img
										className={s.photoPreview}
										src={photoPreview}
										alt={t("Your signature")}
										data-testid="signature-preview"
									/>
								) : (
									<p className={s.hint} data-testid="signature-missed">
										{t("No signature was found in that picture")}
									</p>
								)}
							</div>
						)}
						{read && "amount" in read && (
							<label className={s.inkDepth}>
								<span>{t("Lighter")}</span>
								<input
									type="range"
									aria-label={t("How dark the ink reads")}
									min={-1}
									max={1}
									step={0.1}
									value={depth}
									onChange={(e) => setDepth(Number(e.target.value))}
									data-testid="signature-depth"
								/>
								<span>{t("Darker")}</span>
							</label>
						)}
						{raw && (
							<InkChoice
								oneInk={oneInk}
								onOneInk={setOneInk}
								inks={INKS.map((colour) => [
									colour,
									colour === INKS[0] ? t("Black ink") : t("Blue ink"),
								])}
								ink={ink}
								onInk={setInk}
								testId="signature"
							/>
						)}
						{!raw && (
							<p className={s.hint}>
								{t(
									"Pick a picture of your signature on white paper. The paper is removed.",
								)}
							</p>
						)}
						<Button
							variant="secondary"
							onClick={fromPhoto}
							disabled={picking || busy}
							aria-busy={picking || undefined}
							data-testid="signature-pick"
						>
							<ImageUp size={18} />{" "}
							{raw ? t("Pick another") : t("Pick a picture")}
						</Button>
					</div>
				)}

				{!fullScreen && (
					<div className={s.keepRow}>
						<label className={s.keep}>
							<input
								type="checkbox"
								checked={keep && !full}
								disabled={busy || !!full}
								aria-describedby={full ? `${nameId}-full` : undefined}
								onChange={(e) => setKeep(e.target.checked)}
								data-testid="signature-keep"
							/>
							{t("Keep it on this device for next time")}
						</label>
						{/* What this is, a tap away rather than said every time. */}
						<IconButton
							label={t(PICTURE_NOT_CERTIFICATE)}
							onClick={() => toast(t(PICTURE_NOT_CERTIFICATE))}
							data-testid="signature-about"
						>
							<Info size={18} />
						</IconButton>
						{full ? (
							<p
								id={`${nameId}-full`}
								className={s.keepFull}
								data-testid="signature-full"
							>
								{full}
							</p>
						) : (
							keep && (
								// Its label in the list, and what a screen reader says.
								<label className={s.keepName} htmlFor={nameId}>
									<span>{t("A name to find it by (optional)")}</span>
									<input
										id={nameId}
										type="text"
										value={name}
										maxLength={MAX_NAME}
										placeholder={t("A name to find it by (optional)")}
										spellCheck={false}
										autoComplete="off"
										data-no-focus=""
										onChange={(e) => setName(e.target.value)}
										data-testid="signature-label"
									/>
								</label>
							)
						)}
					</div>
				)}
			</div>
		</Dialog>
	);
}

/**
 * A photo to drag a box on, to leave out its edges and shadows. Places
 * are fractions of the picture.
 */
function PhotoTrim({
	source,
	trim,
	onTrim,
}: {
	source: HTMLCanvasElement;
	trim: Trim | null;
	onTrim: (trim: Trim | null) => void;
}) {
	const box = useRef<HTMLDivElement>(null);
	const from = useRef<{ id: number; point: [number, number] } | null>(null);
	// The box being dragged: the picture is only worked on once it is let go.
	const [dragging, setDragging] = useState<Trim | null>(null);
	const url = useMemo(() => source.toDataURL("image/jpeg", 0.7), [source]);
	const place = (e: React.PointerEvent): [number, number] => {
		const r = box.current?.getBoundingClientRect();
		if (!r) return [0, 0];
		return [
			Math.min(1, Math.max(0, (e.clientX - r.left) / r.width)),
			Math.min(1, Math.max(0, (e.clientY - r.top) / r.height)),
		];
	};
	const [x0, y0, x1, y1] = dragging ?? trim ?? [0, 0, 1, 1];
	const edges: Trim = [x0, y0, x1, y1];
	const labels = [
		t("Left edge"),
		t("Top edge"),
		t("Right edge"),
		t("Bottom edge"),
	];
	const adjust = (edge: number, step: number) => {
		const next: Trim = [...edges];
		const low = edge < 2 ? 0 : edges[edge - 2] + 0.02;
		const high = edge < 2 ? edges[edge + 2] - 0.02 : 1;
		next[edge] = Math.min(high, Math.max(low, edges[edge] + step));
		return next;
	};
	const letGo = (id: number, keep: boolean) => {
		if (from.current?.id !== id) return;
		from.current = null;
		if (keep && dragging) onTrim(dragging);
		setDragging(null);
	};
	return (
		<div className={s.photoTrim}>
			<div
				ref={box}
				className={s.photoFrame}
				style={{
					aspectRatio: `${source.width} / ${source.height}`,
					width: `min(100%, ${(FRAME_HEIGHT * source.width) / source.height}px)`,
				}}
				data-testid="signature-trim"
				onPointerDown={(e) => {
					if (e.button !== 0 || from.current) return;
					e.preventDefault();
					try {
						e.currentTarget.setPointerCapture(e.pointerId);
						from.current = { id: e.pointerId, point: place(e) };
					} catch {
						from.current = null;
					}
				}}
				onPointerMove={(e) => {
					if (from.current?.id !== e.pointerId) return;
					const start = from.current.point;
					const [x, y] = place(e);
					const wide = Math.abs(x - start[0]) > 0.02;
					const tall = Math.abs(y - start[1]) > 0.02;
					if (wide && tall)
						setDragging([
							Math.min(x, start[0]),
							Math.min(y, start[1]),
							Math.max(x, start[0]),
							Math.max(y, start[1]),
						]);
				}}
				onPointerUp={(e) => letGo(e.pointerId, true)}
				onPointerCancel={(e) => letGo(e.pointerId, false)}
				onLostPointerCapture={(e) => letGo(e.pointerId, false)}
			>
				<img src={url} alt="" draggable={false} />
				<span
					className={s.photoKeep}
					style={{
						left: `${x0 * 100}%`,
						top: `${y0 * 100}%`,
						width: `${(x1 - x0) * 100}%`,
						height: `${(y1 - y0) * 100}%`,
					}}
				/>
			</div>
			<p className={s.hint}>
				{t("Drag around your signature to leave out the rest.")}
			</p>
			<details className={s.trimSteps} data-testid="signature-trim-steps">
				<summary>{t("Check the edges")}</summary>
				{labels.map((label, i) => (
					<div key={label}>
						<span>{label}</span>
						<IconButton
							label={`${label} − 1%`}
							disabled={!!dragging || adjust(i, -0.01)[i] >= edges[i]}
							onClick={() => onTrim(adjust(i, -0.01))}
						>
							<Minus size={16} />
						</IconButton>
						<output aria-label={label} aria-live="polite" dir="ltr">
							{Math.round(edges[i] * 100)}%
						</output>
						<IconButton
							label={`${label} + 1%`}
							disabled={!!dragging || adjust(i, 0.01)[i] <= edges[i]}
							onClick={() => onTrim(adjust(i, 0.01))}
						>
							<Plus size={16} />
						</IconButton>
					</div>
				))}
				<Button
					variant="secondary"
					disabled={!trim}
					onClick={() => onTrim(null)}
				>
					{t("No crop")}
				</Button>
			</details>
		</div>
	);
}
