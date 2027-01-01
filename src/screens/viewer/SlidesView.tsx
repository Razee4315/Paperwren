import { isDesktop } from "@/lib/env";
import { explainFailure } from "@/lib/errors";
import { fitWhenSettled } from "@/lib/fullscreen";
import { t, uiDir } from "@/lib/i18n";
import { materialize, presentationStart } from "@/lib/office/deck";
import type { DeckResult } from "@/lib/parseWorker";
import { usePositionCapture } from "@/lib/positionCapture";
import {
	type Gradient,
	type Para,
	type Presentation,
	type Slide,
	type SlideElement,
	type TextBody,
	parsePptxAsync,
} from "@/lib/pptx/parse";
import { fitPages, fitted, ownIds } from "@/lib/print";
import { hintFor, matches } from "@/lib/shortcuts";
import { textZoom, watchTextZoom } from "@/lib/textZoom";
import { useSetting } from "@/state/settings";
import {
	Button,
	Dialog,
	ErrorArt,
	IconButton,
	Sheet,
	SheetItem,
	Spinner,
	StateView,
	ownsKeys,
} from "@/ui";
import {
	ChevronLeft,
	ChevronRight,
	LayoutGrid,
	Search,
	Presentation as SlideShowIcon,
	StickyNote,
} from "lucide-react";
import {
	type CSSProperties,
	createContext,
	memo,
	useCallback,
	useContext,
	useEffect,
	useId,
	useLayoutEffect,
	useMemo,
	useRef,
	useState,
} from "react";
import "@/styles/office-fonts.css";
import { PageJump } from "./Dialogs";
import d from "./Doc.module.css";
import { Present } from "./Present";
import {
	FindBar,
	Shell,
	type SideTab,
	ZoomControl,
	percentPresets,
	shellStyles,
} from "./Shell";
import { SlideChart } from "./SlideChart";
import s from "./Slides.module.css";
import { useOfficeDetails, useTapToTurn, useZoom, useZoomLevel } from "./hooks";
import { shownBand } from "./paged";
import { PaneContext, onShow } from "./pane";
import { runWorker } from "./runWorker";
import { domSpeech } from "./speechSources";
import type { ViewerProps } from "./types";
import { useDomFind } from "./useDomFind";

// The tail covers right-to-left scripts on phones and desktops.
const FALLBACK_FONTS =
	", Calibri, Carlito, 'Segoe UI', Arial, 'Noto Naskh Arabic', 'Noto Sans Arabic', Tahoma, sans-serif";

/** What the phone multiplies text by (textZoom.ts), taken back out. */
const TextZoom = createContext(1);

function Paragraph({ p, wrap }: { p: Para; wrap: boolean }) {
	const bullet =
		p.bullet && p.runs.some((r) => r.text.trim())
			? p.bullet === "#"
				? "•"
				: p.bullet
			: null;
	const first = p.runs[0];
	const zoom = useContext(TextZoom);
	const own = (size: number | undefined) =>
		size === undefined ? undefined : size / zoom;
	// The line is as tall as its own letters. Left at the page's size, small
	// text (table cells, captions) was spaced out and ran past its box.
	const smallest = p.runs.reduce(
		(least, r) => Math.min(least, r.size),
		Number.POSITIVE_INFINITY,
	);
	// The bullet hangs in the margin the paragraph leaves for it. Decks
	// read without that margin use the usual one.
	const hang = p.hanging !== undefined ? Math.max(0, -p.hanging) : undefined;
	return (
		<p
			dir={p.rtl ? "rtl" : undefined}
			style={{
				textAlign: p.align,
				// Text that does not wrap may be wider than its box: it then
				// sticks out on the side, or both sides, it is aligned from.
				alignSelf: wrap
					? undefined
					: p.align === "center"
						? "center"
						: p.align === "right"
							? "flex-end"
							: "flex-start",
				// Indent and bullet sit on the side the paragraph starts from.
				marginInlineStart: p.indent,
				paddingTop: p.spaceBefore,
				paddingBottom: p.spaceAfter,
				lineHeight:
					p.linePoints !== undefined
						? `${p.linePoints}px`
						: p.lineHeight
							? p.lineHeight * 1.2
							: undefined,
				textIndent: !p.bullet ? p.hanging : undefined,
				fontSize: own(p.runs.length ? smallest : p.endSize),
				minHeight: p.runs.length ? undefined : `${p.endSize * 1.2}px`,
			}}
		>
			{bullet && (
				<span
					className={s.bullet}
					style={{
						fontSize: own(p.bulletSize ?? first?.size),
						color: p.bulletColor ?? first?.color,
						fontWeight: first?.bold ? 700 : undefined,
						fontFamily: first?.font
							? `'${first.font}'${FALLBACK_FONTS}`
							: undefined,
						minWidth: hang,
						marginInlineStart: hang === undefined ? undefined : -hang,
					}}
				>
					{bullet}
				</span>
			)}
			{p.runs.map((r, i) => {
				if (r.br) return <br key={i} />;
				const style: CSSProperties = {
					fontSize: own(r.size),
					fontWeight: r.bold ? 700 : undefined,
					fontStyle: r.italic ? "italic" : undefined,
					textDecoration:
						[r.underline && "underline", r.strike && "line-through"]
							.filter(Boolean)
							.join(" ") || undefined,
					color: r.color,
					position: r.baseline ? "relative" : undefined,
					top: r.baseline ? -r.baseline * r.size : undefined,
					letterSpacing: r.tracking,
					textTransform: r.caps === "all" ? "uppercase" : undefined,
					fontVariant: r.caps === "small" ? "small-caps" : undefined,
					fontFamily: r.font ? `'${r.font}'${FALLBACK_FONTS}` : undefined,
				};
				return r.href ? (
					<a
						key={i}
						href={r.href}
						target="_blank"
						rel="noopener noreferrer nofollow"
						style={style}
					>
						{r.text}
					</a>
				) : (
					<span key={i} style={style}>
						{r.text}
					</span>
				);
			})}
		</p>
	);
}

function Text({ body, flow = false }: { body: TextBody; flow?: boolean }) {
	const [l, t, r, b] = body.insets;
	return (
		<div
			className={s.text}
			style={{
				// Table cells size to their text instead of overlaying it.
				position: flow ? "relative" : undefined,
				height: flow ? "100%" : undefined,
				padding: `${t}px ${r}px ${b}px ${l}px`,
				justifyContent:
					body.anchor === "middle"
						? "center"
						: body.anchor === "bottom"
							? "flex-end"
							: "flex-start",
				whiteSpace: body.wrap ? "pre-wrap" : "pre",
				writingMode:
					body.verticalMode === "vert270"
						? "vertical-lr"
						: body.vertical
							? "vertical-rl"
							: undefined,
				transform:
					[
						body.verticalMode === "vert270" ? "rotate(180deg)" : "",
						body.rotation ? `rotate(${body.rotation}deg)` : "",
					]
						.join(" ")
						.trim() || undefined,
				display: body.columns && body.columns > 1 ? "block" : undefined,
				columnCount:
					body.columns && body.columns > 1 ? body.columns : undefined,
				columnGap: body.columnGap,
				columnFill: "auto",
			}}
		>
			{body.paras.map((p, i) => (
				<Paragraph key={i} p={p} wrap={body.wrap} />
			))}
		</div>
	);
}

/** A gradient as an SVG paint server, so it fills any outline. */
function Paint({ id, gradient }: { id: string; gradient: Gradient }) {
	const stops = gradient.stops.map((stop, i) => (
		<stop key={i} offset={`${stop.at}%`} stopColor={stop.color} />
	));
	return (
		<defs>
			{gradient.kind === "radial" ? (
				<radialGradient id={id} cx="50%" cy="50%" r="71%">
					{stops}
				</radialGradient>
			) : (
				<linearGradient
					id={id}
					x1="0"
					y1="0"
					x2="1"
					y2="0"
					gradientTransform={`rotate(${gradient.angle} 0.5 0.5)`}
				>
					{stops}
				</linearGradient>
			)}
		</defs>
	);
}

function Geometry({ el }: { el: Extract<SlideElement, { kind: "shape" }> }) {
	const paint = `pw${useId().replace(/:/g, "")}`;
	if (!el.fill && !el.line && !el.image) return null;
	const { w, h } = el;
	// A picture fill is painted by the box itself.
	const fill = el.image
		? `url(#${paint}img)`
		: el.gradient
			? `url(#${paint})`
			: el.fill;
	const [cl, ct, cr, cb] = el.imageCrop ?? [0, 0, 0, 0];
	const defs = el.image ? (
		<defs>
			<pattern
				id={`${paint}img`}
				patternUnits="userSpaceOnUse"
				width={w}
				height={h}
			>
				<image
					href={el.image}
					x={(-cl * w) / (1 - cl - cr)}
					y={(-ct * h) / (1 - ct - cb)}
					width={w / (1 - cl - cr)}
					height={h / (1 - ct - cb)}
					preserveAspectRatio="none"
					opacity={el.imageOpacity}
					style={{ filter: el.imageFilter }}
				/>
			</pattern>
		</defs>
	) : el.gradient ? (
		<Paint id={paint} gradient={el.gradient} />
	) : undefined;
	const stroke = el.line?.color;
	const sw = el.line?.width ?? 0;
	const common = {
		fill: fill ?? "none",
		stroke: stroke ?? "none",
		strokeWidth: sw,
		strokeDasharray: el.line?.dash ? `${sw * 3} ${sw * 2}` : undefined,
		vectorEffect: "non-scaling-stroke" as const,
		markerStart: el.line?.head ? `url(#${paint}tip)` : undefined,
		markerEnd: el.line?.tail ? `url(#${paint}tip)` : undefined,
	};
	const tip = (el.line?.head || el.line?.tail) && (
		<defs>
			<marker
				id={`${paint}tip`}
				viewBox="0 0 3 3"
				refX="2.4"
				refY="1.5"
				markerWidth="3"
				markerHeight="3"
				orient="auto-start-reverse"
			>
				<path d="M0 0L3 1.5L0 3Z" fill={stroke} />
			</marker>
		</defs>
	);
	if (el.paths)
		return (
			<>
				{el.paths.map((p, i) => (
					<svg
						key={i}
						viewBox={`0 0 ${p.w} ${p.h}`}
						preserveAspectRatio="none"
						aria-hidden="true"
					>
						{i === 0 && defs}
						{i === 0 && tip}
						<path
							d={p.d}
							{...common}
							fill={p.fill ? common.fill : "none"}
							stroke={p.stroke ? common.stroke : "none"}
						/>
					</svg>
				))}
			</>
		);
	let shape: JSX.Element;
	switch (el.geom) {
		case "ellipse":
			shape = (
				<ellipse cx={w / 2} cy={h / 2} rx={w / 2} ry={h / 2} {...common} />
			);
			break;
		case "line":
		case "straightConnector1":
			shape = (
				<line
					x1={0}
					y1={0}
					x2={w}
					y2={h}
					{...common}
					fill="none"
					stroke={stroke ?? "#000"}
				/>
			);
			break;
		case "triangle":
			shape = <polygon points={`${w / 2},0 ${w},${h} 0,${h}`} {...common} />;
			break;
		case "rtTriangle":
			shape = <polygon points={`0,0 ${w},${h} 0,${h}`} {...common} />;
			break;
		case "diamond":
			shape = (
				<polygon
					points={`${w / 2},0 ${w},${h / 2} ${w / 2},${h} 0,${h / 2}`}
					{...common}
				/>
			);
			break;
		default:
			shape = (
				<rect
					x={0}
					y={0}
					width={w}
					height={h}
					rx={el.radius ?? 0}
					{...common}
				/>
			);
	}
	return (
		<svg
			viewBox={`0 0 ${Math.max(w, 1)} ${Math.max(h, 1)}`}
			preserveAspectRatio="none"
			aria-hidden="true"
		>
			{defs}
			{tip}
			{shape}
		</svg>
	);
}

/** Show only the kept part of a cropped picture, filling its frame. */
function cropStyle([l, t, r, b]: [number, number, number, number]) {
	const kw = 1 - l - r;
	const kh = 1 - t - b;
	return {
		position: "absolute",
		width: `${100 / kw}%`,
		height: `${100 / kh}%`,
		left: `${(-l / kw) * 100}%`,
		top: `${(-t / kh) * 100}%`,
	} satisfies CSSProperties;
}

/** Whether a shape, with the groups around it, shows as in a mirror. */
function isMirrored(el: SlideElement): boolean {
	if (!el.matrix) return el.flipH !== el.flipV;
	const [a, b, c, d] = el.matrix;
	return a * d - b * c < 0;
}

function Element({ el }: { el: SlideElement }) {
	const transform = [
		el.rot ? `rotate(${el.rot}deg)` : "",
		el.flipH ? "scaleX(-1)" : "",
		el.flipV ? "scaleY(-1)" : "",
	]
		.join(" ")
		.trim();
	const style: CSSProperties = {
		left: el.matrix ? 0 : el.x,
		top: el.matrix ? 0 : el.y,
		width: el.w,
		height: el.h,
		transform: el.matrix
			? `matrix(${el.matrix.join(",")})`
			: transform || undefined,
		transformOrigin: el.matrix ? "0 0" : undefined,
	};
	switch (el.kind) {
		case "shape":
			return (
				<div
					className={s.el}
					style={{
						...style,
						filter: el.shadow ? `drop-shadow(${el.shadow})` : undefined,

						borderRadius:
							el.geom === "ellipse"
								? "50%"
								: el.geom === "roundRect"
									? el.radius
									: undefined,
					}}
				>
					<Geometry el={el} />
					{el.text && (
						// Text is never mirrored with its shape: it reads the same
						// after a sideways flip, and stands on its head after an
						// upright one, as in PowerPoint.
						<div
							style={{
								position: "absolute",
								inset: 0,
								transform: isMirrored(el) ? "scaleX(-1)" : undefined,
							}}
						>
							<Text body={el.text} />
						</div>
					)}
				</div>
			);
		case "image":
			return (
				// The shadow is cast by the frame; the clip sits inside it.
				<div
					className={s.el}
					style={{
						...style,
						filter: el.shadow ? `drop-shadow(${el.shadow})` : undefined,
					}}
				>
					<div
						className={s.clip}
						style={{
							borderRadius: el.round === "ellipse" ? "50%" : el.round,
						}}
					>
						{el.src ? (
							<img
								className={s.img}
								src={el.src}
								alt={[el.alt, el.media && unplayed(el.media)]
									.filter(Boolean)
									.join(". ")}
								draggable={false}
								style={{
									...(el.crop ? cropStyle(el.crop) : {}),
									opacity: el.opacity,
									filter: el.imageFilter,
								}}
							/>
						) : (
							<div className={s.missing}>{t("Image")}</div>
						)}
					</div>
				</div>
			);
		case "table":
			return (
				<div className={s.el} style={style}>
					<table className={s.table} dir={el.rtl ? "rtl" : undefined}>
						<colgroup>
							{el.cols.map((w, i) => (
								<col key={i} style={{ width: w }} />
							))}
						</colgroup>
						<tbody>
							{el.rows.map((row, ri) => (
								<tr key={ri} style={{ height: row.h }}>
									{row.cells.map((c, ci) =>
										c.hidden ? null : (
											<td
												key={ci}
												colSpan={c.span}
												rowSpan={c.rowSpan}
												style={{
													background: c.image
														? `url("${c.image}") 0 0 / 100% 100% no-repeat ${c.fill ?? ""}`
														: c.fill,
													borderTop: c.borders?.top,
													borderRight: c.borders?.right,
													borderBottom: c.borders?.bottom,
													borderLeft: c.borders?.left,
												}}
											>
												<Text body={c.text} flow />
											</td>
										),
									)}
								</tr>
							))}
						</tbody>
					</table>
				</div>
			);
		case "chart":
			return (
				<div className={s.el} style={style}>
					<SlideChart chart={el.chart} w={el.w} h={el.h} />
				</div>
			);
		default:
			return (
				<div className={s.el} style={style}>
					<div className={s.placeholder}>{t(el.label)}</div>
				</div>
			);
	}
}

const unplayed = (media: "video" | "sound") =>
	media === "video" ? t("Video, not played here") : t("Sound, not played here");

/** Said on a video's still or a sound's sign, over the slide and not in
 * the picture's own box, which may be tiny or turned. Inside a video's
 * lower corner; centred under a sound's sign, or over it at the slide's
 * foot, and not past the slide's sides.
 * (Not the document's words: Find and Read aloud leave it out, and the
 * picture says it to a screen reader.) */
function Unplayed({
	el,
	width,
	height,
}: {
	el: Extract<SlideElement, { kind: "image" }>;
	width: number;
	height: number;
}) {
	if (!el.media) return null;
	const [a, b, c, d, e, f] = el.matrix ?? [1, 0, 0, 1, el.x, el.y];
	const xs = [e, e + a * el.w, e + c * el.h, e + a * el.w + c * el.h];
	const ys = [f, f + b * el.w, f + d * el.h, f + b * el.w + d * el.h];
	const left = Math.max(0, Math.min(...xs));
	const middle = (Math.min(...xs) + Math.max(...xs)) / 2;
	const top = Math.max(0, Math.min(...ys));
	const foot = Math.min(height, Math.max(...ys));
	return (
		<span
			className={s.unplayed}
			dir={uiDir()}
			aria-hidden="true"
			style={{
				...(el.media === "video"
					? { left, bottom: height - foot }
					: {
							left: `clamp(7.5em, ${middle}px, ${width}px - 7.5em)`,
							transform: "translateX(-50%)",
							...(foot < height * 0.85
								? { top: foot }
								: { bottom: height - top }),
						}),
			}}
			data-testid="slide-unplayed"
		>
			{unplayed(el.media)}
		</span>
	);
}

/** One slide at its own size; the caller scales it. */
const SlideCanvas = memo(function SlideCanvas({
	slide,
	width,
	height,
}: { slide: Slide; width: number; height: number }) {
	// The setting may change while the slides are open.
	const [zoom, setZoom] = useState(textZoom);
	useEffect(() => watchTextZoom(setZoom), []);
	return (
		<TextZoom.Provider value={zoom}>
			<div
				className={s.slide}
				style={{ width, height, background: slide.background }}
			>
				{slide.elements.map((el, j) => (
					<Element key={j} el={el} />
				))}
				{slide.elements.map(
					(el, j) =>
						el.kind === "image" &&
						el.media && (
							<Unplayed key={j} el={el} width={width} height={height} />
						),
				)}
			</div>
		</TextZoom.Provider>
	);
});

/** Width a slide is drawn at in the list of slides, in CSS pixels. */
const THUMB_WIDTH = 150;
/** And in a tablet's wider panel, where they are all there is to see. */
const TABLET_WIDTH = 236;
const ZOOM_LEVELS = [50, 75, 100, 150, 200];

/**
 * Every slide as a small picture, to find one by its look: a strip
 * beside the deck on a desktop, a grid in a sheet on a phone. A slide
 * is only drawn once it has scrolled into view, so a long deck costs
 * no more than the slides looked at.
 */
function SlideThumbs({
	deck,
	current,
	onPick,
	follow = false,
}: {
	deck: Presentation;
	current: number;
	onPick: (index: number) => void;
	/** Keep the slide being read in view (the strip stays open). */
	follow?: boolean;
}) {
	const grid = useRef<HTMLDivElement>(null);
	const start = useRef(current);
	const [drawn, setDrawn] = useState<ReadonlySet<number>>(() => new Set());

	// biome-ignore lint/correctness/useExhaustiveDependencies: the cells are those of this deck
	useEffect(() => {
		const root = grid.current;
		if (!root) return;
		const seen = new IntersectionObserver(
			(entries) => {
				setDrawn((before) => {
					let after: Set<number> | null = null;
					for (const entry of entries) {
						const idx = Number((entry.target as HTMLElement).dataset.index);
						if (entry.isIntersecting) {
							if (!before.has(idx)) {
								after ??= new Set(before);
								after.add(idx);
							}
						} else if (before.has(idx)) {
							after ??= new Set(before);
							after.delete(idx);
						}
					}
					return after ?? before;
				});
			},
			{ root: root.parentElement, rootMargin: "400px 0px" },
		);
		for (const cell of root.children) seen.observe(cell);
		root
			.querySelector(`[data-index="${start.current}"]`)
			?.scrollIntoView({ block: "center" });
		return () => seen.disconnect();
	}, [deck]);

	useEffect(() => {
		if (!follow) return;
		grid.current
			?.querySelector(`[data-index="${current}"]`)
			?.scrollIntoView({ block: "nearest" });
	}, [follow, current]);

	const width = follow && !isDesktop ? TABLET_WIDTH : THUMB_WIDTH;
	const k = width / deck.width;
	return (
		<div ref={grid} className={s.thumbs} data-testid="slide-thumbs">
			{deck.slides.map((slide, i) => (
				<div
					key={i}
					data-index={i}
					className={`${s.thumb} ${slide.hidden ? s.hidden : ""}`}
					aria-current={i === current ? "true" : undefined}
				>
					<button
						type="button"
						className={s.thumbHit}
						aria-label={t("Slide {n}", { n: i + 1 })}
						onClick={() => onPick(i)}
						data-testid="slide-thumb"
					/>
					<span className={s.thumbNumber}>{i + 1}</span>
					<div
						className={s.thumbFrame}
						// As in the deck itself: the slide's bullets and lines do not
						// turn with the app's language.
						dir="ltr"
						style={{ width, height: deck.height * k }}
					>
						{drawn.has(i) && (
							<div style={{ zoom: k }}>
								<SlideCanvas
									slide={slide}
									width={deck.width}
									height={deck.height}
								/>
							</div>
						)}
					</div>
				</div>
			))}
		</div>
	);
}

type Loaded =
	| { deck: Presentation; textOnly: boolean }
	| { failed: "corrupt" | "password"; fault?: unknown };

/** Read a deck in whichever format it is. .pptx and .odp are XML and
 * parse here; binary .ppt parses in the worker and returns pictures
 * as bytes. */
async function loadDeck(
	format: ViewerProps["format"],
	data: ArrayBuffer,
	signal: AbortSignal,
): Promise<Loaded> {
	try {
		if (format === "ppt") {
			const result = await runWorker<DeckResult>(
				{ type: "ppt", buffer: data },
				signal,
			);
			if (!result.ok) return { failed: result.reason };
			return { deck: materialize(result.deck), textOnly: result.textOnly };
		}
		if (format === "odp") {
			const { parseOdp, unpackOdf } = await import("@/lib/office/odf");
			const bytes = new Uint8Array(data);
			const files = await unpackOdf(bytes, signal);
			return {
				deck: materialize(parseOdp(bytes, files)),
				textOnly: false,
			};
		}
		return {
			deck: await parsePptxAsync(new Uint8Array(data), signal),
			textOnly: false,
		};
	} catch (err) {
		if ((err as Error)?.name === "AbortError") throw err;
		return {
			failed: String(err).includes("password") ? "password" : "corrupt",
			fault: err,
		};
	}
}

/** Presentations (.pptx, .ppt, .odp): every slide drawn from the
 * file's own shapes, colours and text styles, scaled to the screen. */
export default function SlidesView({
	data,
	name,
	format,
	position,
	onPosition,
	onClose,
	active,
	onBroken,
	passwordProtected,
}: ViewerProps) {
	const brokenRef = useRef(onBroken);
	brokenRef.current = onBroken;
	const rememberPosition = useSetting("rememberPosition");
	const details = useOfficeDetails(data, format);
	const shown = onShow(active, useContext(PaneContext));
	const shownRef = useRef(shown);
	shownRef.current = shown;
	const awayResized = useRef(false);
	const remeasure = useRef(() => {});
	const restored = useRef(false);
	const steady = useRef<{ index: number; frac: number } | null>(null);
	const resizeAnchor = useRef<{ index: number; frac: number } | null>(null);
	const resizing = useRef(false);
	const lastSize = useRef({ w: 0, h: 0 });
	const cancelResize = useRef(() => {});
	const scroller = useRef<HTMLDivElement>(null);
	const stage = useRef<HTMLDivElement>(null);
	const hud = useRef<HTMLDivElement>(null);
	const list = useRef<HTMLDivElement>(null);
	// Read aloud reads the slides' text, from the slide on show.
	const speech = useMemo(() => domSpeech(scroller, list), []);
	const [deck, setDeck] = useState<Presentation | null>(null);
	const [error, setError] = useState<"corrupt" | "password" | null>(null);
	const [fault, setFault] = useState<unknown>(null);
	const [textOnly, setTextOnly] = useState(false);
	const [fit, setFit] = useState(1);
	// The slides have their real size only once the width was measured.
	const [measured, setMeasured] = useState(false);
	const [zoom, commit] = useZoomLevel();
	const [current, setCurrent] = useState(0);
	const currentRef = useRef(current);
	currentRef.current = current;
	const [notes, setNotes] = useState(false);
	const [chromeHidden, setChromeHidden] = useState(false);
	const [presenting, setPresenting] = useState(false);
	const [allowHidden, setAllowHidden] = useState(false);
	const [thumbsOpen, setThumbsOpen] = useState(false);
	const find = useDomFind(list, scroller);
	const tapTurn = useTapToTurn(scroller, (dir) => stepRef.current(dir));

	useEffect(() => {
		const abort = new AbortController();
		let loaded: Presentation | null = null;
		setError(null);
		setFault(null);
		setDeck(null);
		setPresenting(false);
		setAllowHidden(false);
		setTextOnly(false);
		setMeasured(false);
		setCurrent(0);
		restored.current = false;
		steady.current = null;
		resizeAnchor.current = null;
		resizing.current = false;
		lastSize.current = { w: 0, h: 0 };
		loadDeck(format, data, abort.signal)
			.then((result) => {
				if (abort.signal.aborted) {
					if (!("failed" in result)) result.deck.dispose();
					return;
				}
				if ("failed" in result) {
					setFault(result.fault ?? null);
					setError(result.failed);
					brokenRef.current?.();
					return;
				}
				loaded = result.deck;
				setTextOnly(result.textOnly);
				setDeck(result.deck);
			})
			.catch((err) => {
				if (abort.signal.aborted || err?.name === "AbortError") return;
				setFault(err);
				setError("corrupt");
				brokenRef.current?.();
			});
		return () => {
			abort.abort();
			loaded?.dispose();
		};
	}, [data, format]);

	const restoreSlideSpot = useCallback(
		(
			el: HTMLElement,
			frames: HTMLCollection,
			spot: { index: number; frac: number },
		) => {
			if (!frames.length) return;
			const idx = Math.max(0, Math.min(spot.index, frames.length - 1));
			const frame = frames[idx] as HTMLElement;
			const box = frame.getBoundingClientRect();
			const top = shownBand(el).top;
			const target = el.scrollTop + box.top - top + spot.frac * box.height;
			const max = Math.max(0, el.scrollHeight - el.clientHeight);
			el.scrollTop = Math.max(0, Math.min(target, max));
			if (idx !== currentRef.current) setCurrent(idx);
		},
		[],
	);

	useLayoutEffect(() => {
		const el = scroller.current;
		if (!el || !deck) return;
		let raf = 0;
		let settleTimer = 0;
		const finishSettle = () => {
			const held = resizeAnchor.current;
			const frames = list.current?.children;
			resizing.current = false;
			resizeAnchor.current = null;
			if (held && frames?.length) {
				restoreSlideSpot(el, frames, held);
				steady.current = held;
			}
		};
		const cancelSettle = () => {
			if (!resizing.current) return;
			window.clearTimeout(settleTimer);
			cancelAnimationFrame(raf);
			resizing.current = false;
			resizeAnchor.current = null;
			if (el.clientWidth > 0 && el.clientHeight > 0) {
				lastSize.current = { w: el.clientWidth, h: el.clientHeight };
			}
		};
		cancelResize.current = cancelSettle;
		// A slide is looked at whole: it fits the width on a phone held
		// upright, and the height too on a wide window, where fitting
		// only the width would show half a slide. The list's padding sits
		// inside the zoomed box and scales with it.
		const measure = () => {
			// A tab not on show has no size, or is kept behind another:
			// refitting waits until it is shown.
			if (!el.clientWidth || !el.clientHeight) return;
			if (!shownRef.current) {
				awayResized.current = true;
				return;
			}
			const w = el.clientWidth;
			const h = el.clientHeight;
			const prev = lastSize.current;
			const changed =
				prev.w > 0 && prev.h > 0 && (w !== prev.w || h !== prev.h);
			if (changed && !resizing.current) {
				resizeAnchor.current = steady.current ?? {
					index: currentRef.current,
					frac: 0,
				};
				resizing.current = true;
			}
			lastSize.current = { w, h };
			setFit(
				Math.min(
					2,
					Math.floor((w / (deck.width + 24)) * 1e3) / 1e3,
					Math.floor((h / (deck.height + 32)) * 1e3) / 1e3,
				),
			);
			setMeasured(true);
			if (resizing.current && resizeAnchor.current) {
				cancelAnimationFrame(raf);
				window.clearTimeout(settleTimer);
				raf = requestAnimationFrame(() => {
					const held = resizeAnchor.current;
					const frames = list.current?.children;
					if (held && frames?.length) restoreSlideSpot(el, frames, held);
				});
				settleTimer = window.setTimeout(finishSettle, 350);
			}
		};
		measure();
		remeasure.current = measure;
		const fit = fitWhenSettled(measure);
		const ro = new ResizeObserver(() => {
			if (!shownRef.current) {
				awayResized.current = true;
				return;
			}
			// Lock the current slide immediately on the first resize frame,
			// before browser scroll clamping can overwrite it while settling.
			if (
				el.clientWidth > 0 &&
				el.clientHeight > 0 &&
				lastSize.current.w > 0 &&
				lastSize.current.h > 0 &&
				(el.clientWidth !== lastSize.current.w ||
					el.clientHeight !== lastSize.current.h) &&
				!resizing.current
			) {
				resizeAnchor.current = steady.current ?? {
					index: currentRef.current,
					frac: 0,
				};
				resizing.current = true;
			}
			fit.run();
		});
		ro.observe(el);
		const onWheel = () => cancelSettle();
		let touchStartY = 0;
		let trackingTouch = false;
		const onTouchStart = (e: TouchEvent) => {
			if (!resizing.current) return;
			if (e.touches.length > 1) {
				cancelSettle();
				return;
			}
			touchStartY = e.touches[0]?.clientY ?? 0;
			trackingTouch = true;
		};
		const onTouchMove = (e: TouchEvent) => {
			if (!trackingTouch || !resizing.current) return;
			if (
				e.touches.length > 1 ||
				Math.abs((e.touches[0]?.clientY ?? touchStartY) - touchStartY) > 16
			) {
				trackingTouch = false;
				cancelSettle();
			}
		};
		const onTouchEnd = () => {
			trackingTouch = false;
		};
		el.addEventListener("wheel", onWheel, { passive: true });
		el.addEventListener("touchstart", onTouchStart, { passive: true });
		el.addEventListener("touchmove", onTouchMove, { passive: true });
		el.addEventListener("touchend", onTouchEnd, { passive: true });
		el.addEventListener("touchcancel", onTouchEnd, { passive: true });
		return () => {
			ro.disconnect();
			fit.stop();
			window.clearTimeout(settleTimer);
			cancelAnimationFrame(raf);
			el.removeEventListener("wheel", onWheel);
			el.removeEventListener("touchstart", onTouchStart);
			el.removeEventListener("touchmove", onTouchMove);
			el.removeEventListener("touchend", onTouchEnd);
			el.removeEventListener("touchcancel", onTouchEnd);
			cancelResize.current = () => {};
			remeasure.current = () => {};
		};
	}, [deck, restoreSlideSpot]);
	useLayoutEffect(() => {
		if (!shown || !awayResized.current) return;
		awayResized.current = false;
		remeasure.current();
	}, [shown]);

	const { zoomBy, zoomTo } = useZoom({
		fromCorner: true,
		scroller,
		content: list,
		stage,
		zoom,
		commit,
		hud,
		min: 0.5,
		max: 5,
		enabled: !!deck,
		active,
		onTap: (_target, x) => tapTurn(x) || setChromeHidden((h) => !h),
	});
	const scale = fit * zoom;

	// Re-apply the locked slide synchronously after a resize-driven scale
	// commit so the viewport never flashes back to slide 1 during rotation.
	// biome-ignore lint/correctness/useExhaustiveDependencies: re-runs right after a resize-driven scale commit
	useLayoutEffect(() => {
		const el = scroller.current;
		const frames = list.current?.children;
		if (!resizing.current || !resizeAnchor.current || !el || !frames?.length)
			return;
		restoreSlideSpot(el, frames, resizeAnchor.current);
	}, [scale, restoreSlideSpot]);

	// Searching or stepping through Find results scrolls intentionally.
	// biome-ignore lint/correctness/useExhaustiveDependencies: cancel resize-settle whenever Find jumps
	useEffect(() => {
		if (find.open && find.state.query) cancelResize.current();
	}, [find.open, find.state.query, find.state.current]);

	const capture = usePositionCapture();
	const onPositionRef = useRef(onPosition);
	onPositionRef.current = onPosition;
	const rememberRef = useRef(rememberPosition);
	rememberRef.current = rememberPosition;
	useLayoutEffect(() => {
		if (!rememberPosition) capture.cancel();
	}, [rememberPosition, capture]);
	const goTo = useCallback(
		(i: number) => {
			cancelResize.current();
			const frames = list.current?.children;
			if (!frames?.length) return;
			const idx = Math.max(0, Math.min(i, frames.length - 1));
			const frame = frames[idx] as HTMLElement | undefined;
			frame?.scrollIntoView({ block: "start" });
			steady.current = { index: idx, frac: 0 };
			setCurrent(idx);
			if (rememberRef.current)
				capture.schedule(() =>
					onPositionRef.current({ kind: "slides", slide: idx }),
				);
		},
		[capture],
	);

	// Restore the saved slide once the deck is laid out.
	const positionRef = useRef(position);
	positionRef.current = position;
	useLayoutEffect(() => {
		if (!deck || restored.current || !measured) return;
		restored.current = true;
		const saved = positionRef.current;
		if (!rememberPosition || saved?.kind !== "slides" || saved.slide <= 0)
			return;
		const target = Math.min(saved.slide, deck.slides.length - 1);
		const raf = requestAnimationFrame(() => goTo(target));
		return () => cancelAnimationFrame(raf);
	}, [deck, measured, rememberPosition, goTo]);

	// Current slide = the one crossing the upper third of the viewport.
	const scrollRaf = useRef(0);
	const syncSlide = () => {
		scrollRaf.current = 0;
		const el = scroller.current;
		const frames = list.current?.children;
		if (!el?.clientHeight || !frames?.length) return;
		// Ignore scroll events caused by container clamping during rotation
		// or Android bar/inset transitions until layout has settled.
		if (
			resizing.current ||
			(lastSize.current.w > 0 &&
				(el.clientWidth !== lastSize.current.w ||
					el.clientHeight !== lastSize.current.h))
		) {
			return;
		}
		// The last slide may never climb that high; the end of the list
		// is the last slide.
		let idx = frames.length - 1;
		if (el.scrollTop + el.clientHeight < el.scrollHeight - 2) {
			const probe = el.getBoundingClientRect().top + el.clientHeight / 3;
			let lo = 0;
			let hi = idx;
			while (lo < hi) {
				const mid = (lo + hi + 1) >> 1;
				if ((frames[mid] as HTMLElement).getBoundingClientRect().top <= probe)
					lo = mid;
				else hi = mid - 1;
			}
			idx = lo;
		}
		const box = (frames[idx] as HTMLElement).getBoundingClientRect();
		const bandTop = shownBand(el).top;
		const frac =
			el.scrollTop <= 1 || box.height <= 1
				? 0
				: Math.max(0, Math.min(0.99, (bandTop - box.top) / box.height));
		steady.current = { index: idx, frac };
		if (idx !== currentRef.current) setCurrent(idx);
	};
	const onScroll = () => {
		if (!scrollRaf.current)
			scrollRaf.current = requestAnimationFrame(syncSlide);
		if (!rememberRef.current || resizing.current) return;
		capture.schedule(() => {
			// A close or pagehide can arrive before the next animation frame.
			if (scrollRaf.current) {
				cancelAnimationFrame(scrollRaf.current);
				syncSlide();
			}
			const slide = steady.current?.index;
			if (slide !== undefined && rememberRef.current)
				onPositionRef.current({ kind: "slides", slide });
		});
	};
	useEffect(
		() => () => {
			cancelAnimationFrame(scrollRaf.current);
		},
		[],
	);

	// Shell handles the next/previous shortcuts through onStep. Page Up
	// and Page Down are specific to slides and advance a whole slide.
	const stepRef = useRef((_: number) => {});
	stepRef.current = (dir) => goTo(current + dir);
	useEffect(() => {
		if (!active || presenting || !deck?.slides.length) return;
		const onKey = (e: KeyboardEvent) => {
			if (e.defaultPrevented || !ownsKeys()) return;
			if ((e.target as HTMLElement).closest?.("input, textarea")) return;
			const plain = !e.ctrlKey && !e.metaKey && !e.altKey;
			if (plain && e.key === "PageDown") stepRef.current(1);
			else if (plain && e.key === "PageUp") stepRef.current(-1);
			else if (matches(e, "slideShow")) setPresenting(true);
			else return;
			e.preventDefault();
		};
		document.addEventListener("keydown", onKey);
		return () => document.removeEventListener("keydown", onKey);
	}, [active, presenting, deck]);

	const total = deck?.slides.length ?? 0;
	const hasNotes = deck?.slides.some((sl) => sl.notes) ?? false;
	const start =
		deck && presenting ? presentationStart(deck.slides, current) : null;

	const goToRef = useRef(goTo);
	goToRef.current = goTo;
	const side = useMemo<SideTab[]>(
		() =>
			deck && deck.slides.length > 1
				? [
						{
							id: "slides",
							label: t("Slides"),
							icon: <LayoutGrid size={16} />,
							content: (
								<SlideThumbs
									deck={deck}
									current={current}
									onPick={(i) => goToRef.current(i)}
									follow
								/>
							),
						},
					]
				: [],
		[deck, current],
	);

	return (
		<Shell
			name={name}
			format={format}
			onClose={onClose}
			active={active}
			hud={hud}
			progressOf={scroller}
			// Page Up / Down step through the slides here.
			pageKeys={false}
			onStep={total > 1 ? (dir) => goTo(current + dir) : undefined}
			side={side}
			speech={deck ? speech : undefined}
			details={details}
			bookmarks={
				deck && !passwordProtected
					? {
							here: () => ({
								label: t("Slide {n}", { n: current + 1 }),
								position: { kind: "slides", slide: current },
							}),
							go: (p) => {
								if (p.kind === "slides")
									goToRef.current(Math.min(p.slide, deck.slides.length - 1));
							},
						}
					: undefined
			}
			chromeHidden={chromeHidden && !find.open}
			onFind={deck ? find.start : undefined}
			menu={
				deck && total > 1 && !isDesktop
					? (close, showSide) => (
							<SheetItem
								icon={<LayoutGrid size={20} />}
								onClick={() => {
									close();
									if (showSide) showSide("slides");
									else setThumbsOpen(true);
								}}
								testId="slides-grid"
							>
								{t("All slides")}
							</SheetItem>
						)
					: undefined
			}
			onPrint={
				deck
					? (root) => {
							const clone = list.current?.cloneNode(true) as HTMLElement | null;
							if (!clone) return;
							clone.style.zoom = "";
							ownIds(clone);
							// Upright slides are taller than some paper: each goes on one
							// sheet. Wide ones keep to the paper's width, two to a sheet
							// where there is room.
							if (deck.height > deck.width) {
								const slides = [...clone.children] as HTMLElement[];
								for (const slide of slides)
									slide.style.width = `${deck.width}px`;
								root.append(...slides);
								return fitPages(root, slides);
							}
							root.appendChild(fitted(clone, deck.width + 24));
						}
					: undefined
			}
			actions={
				<>
					{hasNotes && (
						<IconButton
							label={notes ? t("Hide speaker notes") : t("Show speaker notes")}
							active={notes}
							onClick={() => setNotes((n) => !n)}
						>
							<StickyNote size={20} />
						</IconButton>
					)}
					<IconButton
						label={t("Slide show")}
						shortcut={hintFor("slideShow")}
						onClick={() => setPresenting(true)}
						disabled={!total}
						data-testid="slides-present"
					>
						<SlideShowIcon size={20} />
					</IconButton>
					<IconButton
						label={t("Find")}
						shortcut={hintFor("find")}
						onClick={() => find.start()}
						active={find.open}
						disabled={!deck}
						data-testid="slides-find"
					>
						<Search size={20} />
					</IconButton>
				</>
			}
			find={
				find.open ? (
					<FindBar
						state={find.state}
						onQuery={find.setQuery}
						onStep={find.step}
						onClose={find.close}
						options={find.options}
						onOptions={find.setOptions}
					/>
				) : undefined
			}
			pager={
				deck ? (
					<>
						<div className={shellStyles.group}>
							<IconButton
								label={t("Previous slide")}
								disabled={current === 0}
								onClick={() => goTo(current - 1)}
							>
								<ChevronLeft size={22} className="pw-flip" />
							</IconButton>
							<PageJump
								page={Math.min(current + 1, Math.max(1, total))}
								pages={total}
								onGo={(n) => goTo(n - 1)}
								what="slide"
								testId="slide"
								counterTestId="slide-counter"
							/>
							<IconButton
								label={t("Next slide")}
								disabled={current >= total - 1}
								onClick={() => goTo(current + 1)}
							>
								<ChevronRight size={22} className="pw-flip" />
							</IconButton>
						</div>
						<ZoomControl
							label={
								Math.abs(zoom - 1) < 0.005
									? t("Fit")
									: `${Math.round(zoom * 100)}%`
							}
							onOut={() => zoomBy(1 / 1.25)}
							onIn={() => zoomBy(1.25)}
							onReset={() => zoomTo(1)}
							resetLabel={t("Fit to screen")}
							presets={[
								{
									label: t("Fit"),
									run: () => zoomTo(1),
									on: Math.abs(zoom - 1) < 0.005,
								},
								...percentPresets(ZOOM_LEVELS, scale, (to) => zoomTo(to / fit)),
							]}
							testId="slides"
						/>
					</>
				) : undefined
			}
		>
			<div
				ref={scroller}
				className={d.scroller}
				onScroll={onScroll}
				data-testid="slides-scroll"
			>
				{deck && (
					<div ref={stage} className={d.stage}>
						<div
							ref={list}
							className={s.list}
							style={{ zoom: scale, "--unzoom": 1 / scale } as CSSProperties}
						>
							{deck.slides.map((slide, i) => (
								<div
									key={i}
									className={`${s.frame} ${slide.hidden ? s.hidden : ""}`}
									style={{
										containIntrinsicSize: `${deck.width}px ${deck.height}px`,
									}}
									data-testid="slide"
								>
									{slide.hidden && (
										<span className={s.tag} dir={uiDir()}>
											{t("Hidden slide")}
										</span>
									)}
									<SlideCanvas
										slide={slide}
										width={deck.width}
										height={deck.height}
									/>
									{notes && slide.notes && (
										<div
											className={s.notes}
											style={{
												width: deck.width,
												// The slide is shrunk to the screen; its notes
												// are to be read.
												fontSize: `${14 / Math.min(1, scale)}px`,
											}}
										>
											{slide.notes}
										</div>
									)}
								</div>
							))}
						</div>
					</div>
				)}
			</div>
			{deck && presenting && total > 0 && start === null && !allowHidden && (
				<Dialog
					open
					title={t("All slides are hidden")}
					onClose={() => setPresenting(false)}
					actions={
						<>
							<Button variant="ghost" onClick={() => setPresenting(false)}>
								{t("Cancel")}
							</Button>
							<Button onClick={() => setAllowHidden(true)}>
								{t("Show hidden slides")}
							</Button>
						</>
					}
				>
					{t("Presenting will show every hidden slide.")}
				</Dialog>
			)}
			{deck && presenting && (start !== null || allowHidden) && (
				<Present
					active={active}
					width={deck.width}
					height={deck.height}
					total={total}
					start={start ?? current}
					skip={(i) => !allowHidden && !!deck.slides[i]?.hidden}
					notes={hasNotes ? (i) => deck.slides[i]?.notes : undefined}
					render={(i) => (
						<SlideCanvas
							slide={deck.slides[i]}
							width={deck.width}
							height={deck.height}
						/>
					)}
					onClose={(at) => {
						setPresenting(false);
						setAllowHidden(false);
						goTo(at);
					}}
				/>
			)}
			<Sheet
				open={thumbsOpen}
				title={t("All slides")}
				onClose={() => setThumbsOpen(false)}
				wide
			>
				{thumbsOpen && deck && (
					<SlideThumbs
						deck={deck}
						current={current}
						onPick={(i) => {
							setThumbsOpen(false);
							goTo(i);
						}}
					/>
				)}
			</Sheet>
			{!deck && !error && (
				<StateView>
					<Spinner label={t("Opening presentation")} />
				</StateView>
			)}
			{deck && total === 0 && (
				<StateView title={t("This presentation has no slides")} />
			)}
			{deck && textOnly && (
				<div className={shellStyles.note} dir={uiDir()}>
					{t("This deck's layout couldn't be read; showing its text.")}
				</div>
			)}
			{error && (
				<StateView
					icon={<ErrorArt />}
					title={
						error === "password"
							? t("Password protected")
							: t("Can't open this presentation")
					}
					action={<Button onClick={onClose}>{t("Close")}</Button>}
				>
					{error === "password"
						? t(
								"This presentation is locked with a password and can't be opened.",
							)
						: explainFailure(
								fault,
								t("The file is damaged or isn't a valid presentation."),
							)}
				</StateView>
			)}
		</Shell>
	);
}
