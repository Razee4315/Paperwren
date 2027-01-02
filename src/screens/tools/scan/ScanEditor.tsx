import { msg, t, uiDir } from "@/lib/i18n";
import { findPage, warmUp } from "@/lib/scan/detect";
import {
	type Quad,
	clampQuad,
	fullQuad,
	quadGap,
	scaleQuad,
	validCrop,
} from "@/lib/scan/geometry";
import { type Photo, ScanJob, decodePhoto, photoScale } from "@/lib/scan/job";
import { LOOKS, type Look } from "@/lib/scan/pixels";
import { splitSpread } from "@/lib/scan/split";
import { useBackClose } from "@/state/navigation";
import { Button, IconButton, toast } from "@/ui";
import { useModalFocus } from "@/ui/Overlay";
import {
	ArrowLeft,
	ArrowRight,
	BookOpen,
	Check,
	Info,
	Maximize,
	RotateCcw,
	RotateCw,
	ScanSearch,
	TriangleAlert,
} from "lucide-react";
import { useCallback, useEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { Corners, useFit, usePainted } from "./Corners";
import s from "./Scan.module.css";
import splitStyle from "./Split.module.css";

export const LOOK_NAMES: Record<Look, string> = {
	clean: msg("Clean"),
	original: msg("Original"),
	gray: msg("Grey"),
	bw: msg("Black & white"),
};

/** How a page was set up: where it is in its photo (in the kept
 * photo's pixels), how far it is turned, and how it looks. */
export interface PageSetup {
	quad: Quad;
	quarters: number;
	look: Look;
}

export interface EditResult extends PageSetup {
	/** The two page crops in reading order, in kept-photo pixels. */
	split?: [Quad, Quad];
	/** The photo's worker, handed over to make the full-size page. */
	job: ScanJob;
	/** A small picture of the page as it will look. */
	thumb: Blob | null;
	/** Every other page of the scan is to look like this one. */
	every: boolean;
}

type Phase = "opening" | "finding" | "edges" | "looking" | "look" | "failed";

const PREVIEW = 1200;
const reduced = () =>
	typeof window !== "undefined" &&
	window.matchMedia?.("(prefers-reduced-motion: reduce)").matches;

/** A picture of the chosen look, small, turned as the page is. */
function thumbOf(bitmap: ImageBitmap, quarters: number): Promise<Blob | null> {
	const by = Math.min(1, 360 / Math.max(bitmap.width, bitmap.height));
	const w = Math.round(bitmap.width * by);
	const h = Math.round(bitmap.height * by);
	const side = quarters % 2 === 1;
	const canvas = document.createElement("canvas");
	canvas.width = side ? h : w;
	canvas.height = side ? w : h;
	const ctx = canvas.getContext("2d");
	if (!ctx) {
		canvas.width = 0;
		canvas.height = 0;
		return Promise.resolve(null);
	}
	ctx.fillStyle = "#fff";
	ctx.fillRect(0, 0, canvas.width, canvas.height);
	ctx.translate(canvas.width / 2, canvas.height / 2);
	ctx.rotate((quarters * Math.PI) / 2);
	ctx.drawImage(bitmap, -w / 2, -h / 2, w, h);
	return new Promise((done) =>
		canvas.toBlob(
			(blob) => {
				canvas.width = 0;
				canvas.height = 0;
				done(blob);
			},
			"image/jpeg",
			0.82,
		),
	);
}

/**
 * One page of a scan, full screen, in two steps: find the page's edges
 * in the photo (found by themselves where they can be, dragged into
 * place where they cannot), then choose how it looks.
 */
export function ScanEditor({
	source,
	initial,
	startLook = "clean",
	others = false,
	page,
	editing,
	onCancel,
	onDone,
}: {
	source: Blob;
	initial?: PageSetup;
	/** The look a new page starts with. */
	startLook?: Look;
	/** The scan has other pages, which can take this one's look. */
	others?: boolean;
	/** Which page of the scan this is, counting from 1. */
	page: number;
	/** True when an existing page is being changed. */
	editing: boolean;
	onCancel: () => void;
	onDone: (result: EditResult) => void;
}) {
	const root = useRef<HTMLDivElement>(null);
	const [phase, setPhase] = useState<Phase>("opening");
	const [photo, setPhoto] = useState<Photo | null>(null);
	/** In the editor's (view) pixels. */
	const [quad, setQuad] = useState<Quad | null>(null);
	const [found, setFound] = useState(true);
	const [quarters, setQuarters] = useState(initial?.quarters ?? 0);
	const [look, setLook] = useState<Look>(initial?.look ?? startLook);
	const [every, setEvery] = useState(false);
	const [divide, setDivide] = useState(false);
	const [seam, setSeam] = useState(50);
	const [looks, setLooks] = useState<Record<Look, ImageBitmap> | null>(null);
	const looksFor = useRef<Quad | null>(null);
	const job = useRef<ScanJob | null>(null);
	const handedOver = useRef(false);
	const alive = useRef(true);

	useEffect(() => {
		alive.current = true;
		return () => {
			alive.current = false;
		};
	}, []);

	/** The glide under way; a hand on a corner stops it. */
	const gliding = useRef(0);
	/** Where the outline is gliding to, until it gets there. */
	const target = useRef<Quad | null>(null);
	/** Ease the outline from where it is to where it should be. */
	const glide = useCallback((from: Quad, to: Quad) => {
		const run = ++gliding.current;
		if (reduced() || quadGap(from, to) < 0.01) {
			target.current = null;
			setQuad(to);
			return;
		}
		target.current = to;
		const start = performance.now();
		const step = (now: number) => {
			if (!alive.current || gliding.current !== run) return;
			const k = Math.max(0, Math.min(1, (now - start) / 420));
			if (k === 1) {
				setQuad(to);
				target.current = null;
				return;
			}
			const e = 1 - (1 - k) ** 3;
			setQuad(
				from.map((p, i) => ({
					x: p.x + (to[i].x - p.x) * e,
					y: p.y + (to[i].y - p.y) * e,
				})) as Quad,
			);
			requestAnimationFrame(step);
		};
		requestAnimationFrame(step);
	}, []);
	/** Stop any glide where it was going: the outline as it will be. */
	const settle = (): Quad | null => {
		const to = target.current;
		if (!to) return quad;
		gliding.current++;
		target.current = null;
		setQuad(to);
		return to;
	};

	const finding = useRef(false);
	const find = useCallback(
		async (p: Photo, from: Quad) => {
			if (finding.current) return;
			finding.current = true;
			setPhase("finding");
			try {
				const result = await findPage(p.find);
				if (!alive.current) return;
				const scale = photoScale(p);
				const { width, height } = p.view;
				const to = clampQuad(
					scaleQuad(result.quad, scale.find / scale.view),
					width,
					height,
				);
				// On a miss the detector offers the whole photo. Only an explicit
				// reset should replace a hand-adjusted outline with it.
				const usable = result.found && validCrop(to, width, height);
				setFound(usable);
				if (usable) glide(from, to);
			} catch {
				if (alive.current) setFound(false);
			} finally {
				finding.current = false;
				if (alive.current) setPhase("edges");
			}
		},
		[glide],
	);

	// Open the photo, start its worker, look for the page: once, for the
	// editor's whole life.
	// biome-ignore lint/correctness/useExhaustiveDependencies: once per editor
	useEffect(() => {
		warmUp();
		let cancelled = false;
		decodePhoto(source)
			.then((p) => {
				if (cancelled) {
					p.bitmap.close();
					p.view.width = 0;
					p.view.height = 0;
					p.find.width = 0;
					p.find.height = 0;
					return;
				}
				const scale = photoScale(p);
				job.current = new ScanJob(p.bitmap);
				setPhoto(p);
				const whole = fullQuad(p.view.width, p.view.height);
				if (initial) {
					setQuad(
						clampQuad(
							scaleQuad(initial.quad, 1 / scale.view),
							p.view.width,
							p.view.height,
						),
					);
					setPhase("edges");
				} else {
					setQuad(whole);
					find(p, whole);
				}
			})
			.catch(() => {
				if (!cancelled && alive.current) setPhase("failed");
			});
		return () => {
			cancelled = true;
		};
	}, []);

	// Let go of the worker, canvases and previews, unless the page was kept.
	useEffect(
		() => () => {
			if (!handedOver.current) job.current?.close();
		},
		[],
	);
	useEffect(
		() => () => {
			if (photo) {
				photo.view.width = 0;
				photo.view.height = 0;
				photo.find.width = 0;
				photo.find.height = 0;
			}
		},
		[photo],
	);
	useEffect(
		() => () => {
			if (looks) for (const b of Object.values(looks)) b.close();
		},
		[looks],
	);

	const scale = photo ? photoScale(photo) : null;
	const good =
		!!photo && !!quad && validCrop(quad, photo.view.width, photo.view.height);

	const previewRevision = useRef(0);
	const cancelDelay = useRef<(() => void) | null>(null);
	const lookingRef = useRef(false);
	const cancelPreview = useCallback(() => {
		previewRevision.current++;
		lookingRef.current = false;
		cancelDelay.current?.();
		cancelDelay.current = null;
	}, []);
	useEffect(() => cancelPreview, [cancelPreview]);
	const toLooks = async () => {
		if (lookingRef.current || finding.current) return;
		// A tap on Next mid-glide means the outline where it was going.
		const outline = settle();
		if (
			!photo ||
			!outline ||
			!scale ||
			!job.current ||
			!validCrop(outline, photo.view.width, photo.view.height)
		)
			return;
		// The same outline as last time: its looks are ready.
		if (looks && looksFor.current && quadGap(looksFor.current, outline) < 0.5) {
			setPhase("look");
			return;
		}
		lookingRef.current = true;
		const revision = ++previewRevision.current;
		const current = () => alive.current && revision === previewRevision.current;
		setPhase("looking");
		try {
			const started = performance.now();
			const made = await job.current.looks(
				scaleQuad(outline, scale.view),
				0,
				PREVIEW,
			);
			const wait = 450 - (performance.now() - started);
			if (current() && wait > 0) {
				await new Promise<void>((resolve) => {
					const timer = window.setTimeout(resolve, wait);
					cancelDelay.current = () => {
						window.clearTimeout(timer);
						resolve();
					};
				});
			}
			if (!current()) {
				for (const b of Object.values(made)) b.close();
				return;
			}
			looksFor.current = outline;
			setLooks(made);
			setPhase("look");
		} catch {
			// The outline stays as it was: try again, or change it first.
			if (!current()) return;
			setPhase("edges");
			toast(
				t(
					"Something went wrong with this photo. Take it again, or choose another.",
				),
			);
		} finally {
			if (current()) {
				lookingRef.current = false;
				cancelDelay.current = null;
			}
		}
	};

	const [finishing, setFinishing] = useState(false);
	const finished = useRef(false);
	const split =
		divide && phase === "look" && looksFor.current && scale
			? splitSpread(
					scaleQuad(looksFor.current, scale.view),
					quarters,
					seam / 100,
					uiDir() === "rtl",
				)
			: undefined;
	const canSplit =
		!!photo &&
		!!split &&
		split.every((part) => validCrop(part, photo.width, photo.height));
	const finish = async () => {
		// The page is the one the looks were made from, made once.
		const outline = looksFor.current;
		if (
			finished.current ||
			!looks ||
			!outline ||
			!scale ||
			!job.current ||
			(divide && !canSplit)
		)
			return;
		finished.current = true;
		setFinishing(true);
		const thumb = split
			? null
			: await thumbOf(looks[look], quarters).catch(() => null);
		if (!alive.current) return;
		handedOver.current = true;
		onDone({
			quad: scaleQuad(outline, scale.view),
			split,
			quarters,
			look,
			every,
			job: job.current,
			thumb,
		});
	};

	const back = () => {
		if (finished.current) return;
		if (phase === "look" || phase === "looking") {
			cancelPreview();
			setPhase("edges");
		} else onCancel();
	};
	useBackClose("scan-editor", true, back);
	useModalFocus(root, back);

	const onEdges =
		phase === "opening" || phase === "finding" || phase === "edges";
	const stepTitle = onEdges ? t("Check the edges") : t("Choose a look");

	return createPortal(
		<div
			ref={root}
			tabIndex={-1}
			className={s.editor}
			// biome-ignore lint/a11y/useSemanticElements: a full-screen surface, not a native dialog
			role="dialog"
			aria-modal="true"
			aria-label={t("Scan a document")}
			data-testid="scan-editor"
		>
			<header className={s.bar} data-tauri-drag-region="deep">
				<IconButton
					label={t("Back")}
					onClick={back}
					disabled={finishing}
					data-testid="scan-back"
				>
					<ArrowLeft size={22} className="pw-flip" />
				</IconButton>
				<div className={s.title}>
					<strong>{stepTitle}</strong>
					<span>{t("Page {n}", { n: page })}</span>
				</div>
				{!onEdges && (
					<div className={s.turns}>
						<IconButton
							label={t("Split into two pages")}
							active={divide}
							className={splitStyle.toggle}
							onClick={() => setDivide(!divide)}
							disabled={phase !== "look" || finishing}
							data-testid="scan-split"
						>
							<BookOpen size={20} />
						</IconButton>
						<IconButton
							label={t("Turn left")}
							onClick={() => setQuarters((q) => (q + 3) % 4)}
							disabled={phase !== "look" || finishing}
						>
							<RotateCcw size={20} />
						</IconButton>
						<IconButton
							label={t("Turn right")}
							onClick={() => setQuarters((q) => (q + 1) % 4)}
							disabled={phase !== "look" || finishing}
							data-testid="scan-turn-right"
						>
							<RotateCw size={20} />
						</IconButton>
					</div>
				)}
				<ol className={s.stepper} aria-label={t("Steps")}>
					<li
						aria-current={onEdges ? "step" : undefined}
						data-done={!onEdges || undefined}
					>
						<span>{onEdges ? 1 : <Check size={11} />}</span>
						{t("Edges")}
					</li>
					<li aria-current={!onEdges ? "step" : undefined}>
						<span>2</span>
						{t("Look")}
					</li>
				</ol>
			</header>
			<Hint
				phase={phase}
				found={found}
				good={good}
				split={!!split}
				canSplit={canSplit}
			/>
			{phase === "failed" ? (
				<div className={s.stage}>
					<div className={s.failed} role="alert">
						<TriangleAlert size={32} />
						<p>
							{t(
								"This photo couldn't be opened. Take it again, or choose another.",
							)}
						</p>
						<Button variant="secondary" onClick={onCancel}>
							{t("Close")}
						</Button>
					</div>
				</div>
			) : !photo || !quad ? (
				<div className={s.stage}>
					<div className={s.opening}>
						<Busy label={t("Opening your photo…")} />
					</div>
				</div>
			) : onEdges ? (
				<Corners
					image={photo.view}
					quad={quad}
					onChange={(q) => {
						gliding.current++;
						target.current = null;
						if (q !== quad) setFound(true);
						setQuad(q);
					}}
					showHandles={phase === "edges"}
				>
					{phase === "finding" && (
						<div className={s.busy}>
							<div className={s.veil} />
							<div className={s.sweep} />
							<Busy label={t("Finding the page…")} />
						</div>
					)}
				</Corners>
			) : (
				<LookView
					bitmap={phase === "look" ? (looks?.[look] ?? null) : null}
					quarters={quarters}
					busy={phase === "looking"}
					seam={divide ? seam : null}
					onMove={setSeam}
				/>
			)}
			{phase === "failed" ? null : onEdges ? (
				<div className={s.tools}>
					<Button
						variant="ghost"
						disabled={phase !== "edges" || !photo}
						onClick={() => {
							if (!photo || !quad) return;
							setFound(true);
							glide(quad, fullQuad(photo.view.width, photo.view.height));
						}}
						data-testid="scan-whole"
					>
						<Maximize size={18} />
						{t("Whole photo")}
					</Button>
					<Button
						variant="ghost"
						disabled={phase !== "edges" || !photo}
						onClick={() => {
							const from = settle();
							if (photo && from) void find(photo, from);
						}}
						data-testid="scan-find"
					>
						<ScanSearch size={18} />
						{t("Find edges")}
					</Button>
				</div>
			) : (
				<div className={s.looks} role="toolbar" aria-label={t("Looks")}>
					{LOOKS.map((name) => (
						<LookChoice
							key={name}
							name={name}
							bitmap={phase === "look" ? (looks?.[name] ?? null) : null}
							quarters={quarters}
							chosen={look === name}
							onPick={() => setLook(name)}
						/>
					))}
				</div>
			)}
			{!onEdges && phase !== "failed" && others && (
				<label className={s.every}>
					<input
						type="checkbox"
						checked={every}
						onChange={(e) => setEvery(e.target.checked)}
						disabled={phase !== "look" || finishing}
						data-testid="scan-every"
					/>
					{t("Use this look for every page")}
				</label>
			)}
			{phase !== "failed" && (
				<footer className={s.footer}>
					{onEdges ? (
						<>
							<Button variant="ghost" onClick={onCancel} disabled={finishing}>
								{t("Cancel")}
							</Button>
							<Button
								onClick={toLooks}
								disabled={phase !== "edges" || !good}
								data-testid="scan-next"
							>
								{t("Next")}
								<ArrowRight size={18} className="pw-flip" />
							</Button>
						</>
					) : (
						<>
							<Button
								variant="ghost"
								onClick={back}
								data-testid="scan-edges"
								disabled={finishing}
							>
								<ArrowLeft size={18} className="pw-flip" />
								{t("Edges")}
							</Button>
							<Button
								className={divide ? splitStyle.confirm : undefined}
								onClick={finish}
								disabled={
									phase !== "look" || finishing || (divide && !canSplit)
								}
								aria-busy={finishing || undefined}
								data-testid="scan-done"
							>
								<Check size={18} />
								{divide
									? t("Use both pages")
									: editing
										? t("Done")
										: t("Use this page")}
							</Button>
						</>
					)}
				</footer>
			)}
		</div>,
		document.body,
	);
}

function Hint({
	phase,
	found,
	good,
	split,
	canSplit,
}: {
	phase: Phase;
	found: boolean;
	good: boolean;
	split: boolean;
	canSplit: boolean;
}) {
	const warn = (phase === "edges" && (!good || !found)) || (split && !canSplit);
	const text =
		phase === "opening"
			? t("Getting your photo ready.")
			: phase === "finding"
				? t("Looking for the edges of the page.")
				: phase === "edges"
					? !good
						? t(
								"The corners cross over. Move them back into the shape of the page.",
							)
						: found
							? t(
									"Drag the circles onto the corners of the page if they are not quite there.",
								)
							: t(
									"We couldn't find the page by ourselves. Drag the circles onto its corners.",
								)
					: phase === "failed"
						? t(
								"Something went wrong with this photo. Take it again, or choose another.",
							)
						: split
							? canSplit
								? t("Drag the divider between the two pages.")
								: t("Move the divider or choose a larger area.")
							: t(
									"Pick the look you like. Turn the page if it is on its side.",
								);
	return (
		<p
			className={s.hint}
			data-tone={warn ? "warn" : undefined}
			aria-live="polite"
			data-testid="scan-hint"
		>
			{warn ? <TriangleAlert size={17} /> : <Info size={17} />}
			{text}
		</p>
	);
}

function Busy({ label }: { label: string }) {
	return (
		<output className={s.pill} data-testid="scan-busy">
			<span className={s.spinner} aria-hidden="true" />
			{label}
		</output>
	);
}

/** The page as it will look, as large as the stage allows. */
function LookView({
	bitmap,
	quarters,
	busy,
	seam,
	onMove,
}: {
	bitmap: ImageBitmap | null;
	quarters: number;
	busy: boolean;
	seam: number | null;
	onMove: (percent: number) => void;
}) {
	const stage = useRef<HTMLDivElement>(null);
	const side = quarters % 2 === 1;
	const w = bitmap ? (side ? bitmap.height : bitmap.width) : 3;
	const h = bitmap ? (side ? bitmap.width : bitmap.height) : 4;
	const box = useFit(stage, w, h);
	const canvas = usePainted(bitmap, w, h, quarters);
	return (
		<div ref={stage} className={s.stage}>
			{bitmap && box.scale > 0 && (
				<div
					key={`${quarters}`}
					className={s.frame}
					data-settle
					style={{
						left: box.left,
						top: box.top,
						width: w * box.scale,
						height: h * box.scale,
					}}
				>
					<canvas ref={canvas} data-testid="scan-preview" />
					{seam !== null && (
						<>
							<input
								type="range"
								dir="ltr"
								className={splitStyle.slider}
								min={20}
								max={80}
								value={seam}
								aria-label={t("Page divider")}
								aria-valuetext={`${seam}%`}
								onChange={(e) => onMove(e.currentTarget.valueAsNumber)}
								data-testid="scan-divider"
							/>
							<span
								className={splitStyle.seam}
								style={{ left: `${seam}%` }}
								aria-hidden="true"
							>
								<ArrowLeft size={15} />
								<ArrowRight size={15} />
							</span>
						</>
					)}
				</div>
			)}
			{busy && (
				<div className={s.busy}>
					<Busy label={t("Straightening the page…")} />
				</div>
			)}
		</div>
	);
}

function LookChoice({
	name,
	bitmap,
	quarters,
	chosen,
	onPick,
}: {
	name: Look;
	bitmap: ImageBitmap | null;
	quarters: number;
	chosen: boolean;
	onPick: () => void;
}) {
	const side = quarters % 2 === 1;
	const bw = bitmap ? (side ? bitmap.height : bitmap.width) : 56;
	const bh = bitmap ? (side ? bitmap.width : bitmap.height) : 72;
	const by = Math.min(112 / bw, 144 / bh);
	const canvas = usePainted(
		bitmap,
		Math.max(1, Math.round(bw * by)),
		Math.max(1, Math.round(bh * by)),
		quarters,
	);
	return (
		<button
			type="button"
			className={s.look}
			aria-pressed={chosen}
			onClick={onPick}
			disabled={!bitmap}
			data-testid={`scan-look-${name}`}
		>
			<canvas ref={canvas} />
			{t(LOOK_NAMES[name])}
		</button>
	);
}
