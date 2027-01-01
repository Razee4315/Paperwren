import { isDesktop } from "@/lib/env";
import { explainFailure } from "@/lib/errors";
import { fitWhenSettled } from "@/lib/fullscreen";
import { formatNumber, t, uiDir } from "@/lib/i18n";
import { fitPages } from "@/lib/print";
import { hintFor } from "@/lib/shortcuts";
import { useSetting, useUpdateSetting } from "@/state/settings";
import {
	Button,
	ErrorArt,
	IconButton,
	Sheet,
	SheetItem,
	Spinner,
	StateView,
	toast,
} from "@/ui";
import {
	BookOpenText,
	FilePenLine,
	ListTree,
	MessageSquareText,
	Search,
} from "lucide-react";
import {
	type CSSProperties,
	Suspense,
	lazy,
	useCallback,
	useContext,
	useEffect,
	useLayoutEffect,
	useMemo,
	useRef,
	useState,
} from "react";
import { createPortal } from "react-dom";
import "@/styles/office-fonts.css";
import { PageJump } from "./Dialogs";
import s from "./Doc.module.css";
import { Scrubber } from "./Scrubber";
import {
	FindBar,
	Shell,
	type SideTab,
	ZoomControl,
	percentPresets,
	shellStyles,
} from "./Shell";
import { seedListCounters } from "./docxLists";
import { type DocxChart, renderDocx } from "./docxRender";
import { layTabs } from "./docxTabs";
import { type Heading, HeadingList, readHeadings } from "./headings";
import {
	useOfficeDetails,
	useScrollBookmarks,
	useScrollMemory,
	useTapToTurn,
	useZoom,
	useZoomLevel,
} from "./hooks";
import {
	PageCount,
	SidewaysItem,
	goToRatio,
	isPaged,
	jumpTo,
	readRatio,
	shownBand,
	usePaged,
	useSideways,
} from "./paged";
import { PaneContext, onShow } from "./pane";
import { printWordCharts } from "./printContent";
import { domSpeech } from "./speechSources";
import type { ViewerProps } from "./types";
import { useDomFind } from "./useDomFind";

const SlideChart = lazy(() =>
	import("./SlideChart").then((m) => ({ default: m.SlideChart })),
);

/** A page is never opened larger than this: on a wide window it sits
 * at a comfortable reading size instead of being stretched to fill it
 * (the same ceiling a PDF opens at). */
const MAX_FIT = 1.25;
/** Fitted smaller than this, a page made for paper is hard to read. */
const SMALL_PRINT = 0.75;
const MIN_ZOOM = 0.5;
const MAX_ZOOM = 5;
const ZOOM_LEVELS = [50, 75, 100, 125, 150, 200];

/** True when the package carries comments (word/comments.xml): a ZIP
 * lists its entries by name, uncompressed, in its directory. */
function hasComments(data: ArrayBuffer): boolean {
	const bytes = new Uint8Array(data);
	const needle = "word/comments.xml";
	// The directory is at the end of the file; a megabyte of it is ample.
	const from = Math.max(0, bytes.length - 1_000_000);
	outer: for (let i = bytes.length - needle.length; i >= from; i--) {
		for (let j = 0; j < needle.length; j++)
			if (bytes[i + j] !== needle.charCodeAt(j)) continue outer;
		return true;
	}
	return false;
}

/** The width most pages have; of two as common, the narrower. */
function commonest(widths: number[]): number {
	const counts = new Map<number, number>();
	for (const width of widths) counts.set(width, (counts.get(width) ?? 0) + 1);
	return [...counts].sort((a, b) => b[1] - a[1] || a[0] - b[0])[0]?.[0] ?? 0;
}

/** The document's paragraphs, less those only there while comments or
 * tracked changes are on show: the same words have the same place in the
 * list either way. */
const paragraphs = (host: HTMLElement) =>
	[...host.querySelectorAll<HTMLElement>("p")].filter(
		(p) => !p.closest("tr.pw-row-del, [class*='comment']"),
	);

/** Word (.docx) with docx-preview: the document's own page layout,
 * fitted to the screen width, pinch-zoomable. "Reading view" lets the
 * text flow to the width of the screen instead, for a phone. */
export default function DocxView({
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
	const reading = useSetting("readingView");
	const update = useUpdateSetting();
	const details = useOfficeDetails(data, format);
	const brokenRef = useRef(onBroken);
	brokenRef.current = onBroken;
	const shown = onShow(active, useContext(PaneContext));
	const shownRef = useRef(shown);
	shownRef.current = shown;
	const awayResized = useRef(false);
	const remeasure = useRef(() => {});
	const steady = useRef<
		| { kind: "page"; index: number; frac: number }
		| { kind: "ratio"; ratio: number }
		| null
	>(null);
	const resizeAnchor = useRef<
		| { kind: "page"; index: number; frac: number }
		| { kind: "ratio"; ratio: number }
		| null
	>(null);
	const resizing = useRef(false);
	const lastSize = useRef({ w: 0, h: 0 });
	const cancelResize = useRef(() => {});
	const scroller = useRef<HTMLDivElement>(null);
	const stage = useRef<HTMLDivElement>(null);
	const hud = useRef<HTMLDivElement>(null);
	const pages = useRef<HTMLDivElement>(null);
	const host = useRef<HTMLDivElement>(null);
	const [status, setStatus] = useState<"loading" | "ready" | "error">(
		"loading",
	);
	const [fault, setFault] = useState<unknown>(null);
	const [zoom, commit] = useZoomLevel(position);
	const [fit, setFit] = useState(1);
	const [pageCount, setPageCount] = useState(0);
	const [page, setPage] = useState(1);
	const pageRef = useRef(page);
	pageRef.current = page;
	const sheets = useRef<HTMLElement[]>([]);
	const [chromeHidden, setChromeHidden] = useState(false);
	const [headings, setHeadings] = useState<Heading[]>([]);
	const [outlineOpen, setOutlineOpen] = useState(false);
	const [comments, setComments] = useState(false);
	// Tracked changes: off, the page reads as it does once all of them are
	// accepted, which is what Word prints. That it has some is always said.
	const [tracked, setTracked] = useState(false);
	const [changes, setChanges] = useState(false);
	const [charts, setCharts] = useState<DocxChart[]>([]);
	const commented = useMemo(() => hasComments(data), [data]);
	const find = useDomFind(host, scroller);

	// The addresses of the large pictures on show.
	const pictures = useRef<string[]>([]);
	useEffect(
		() => () => {
			for (const url of pictures.current) URL.revokeObjectURL(url);
			pictures.current = [];
		},
		[],
	);

	// Comments or changes turned on or off draw the document anew: the
	// paragraph the reader was at, and how far it was down the screen.
	const drawn = useRef<{ data: ArrayBuffer; reading: boolean } | null>(null);
	const line = useRef<{ index: number; down: number } | null>(null);
	useEffect(() => {
		let cancelled = false;
		const urls: string[] = [];
		const release = (list: string[]) => {
			for (const url of list) URL.revokeObjectURL(url);
		};
		const staging = document.createElement("div");
		setStatus("loading");
		steady.current = null;
		resizeAnchor.current = null;
		resizing.current = false;
		lastSize.current = { w: 0, h: 0 };
		(async () => {
			try {
				const found = await renderDocx(
					data,
					staging,
					{
						inWrapper: true,
						// Reading view: one flowing column, no paper to keep to.
						breakPages: !reading,
						ignoreWidth: reading,
						ignoreHeight: reading,
						ignoreLastRenderedPageBreak: false,
						useBase64URL: true,
						renderComments: comments,
						renderChanges: changes,
						renderAltChunks: false,
					},
					!reading,
					urls,
				);
				if (cancelled || !host.current) return release(urls);
				const count = staging.querySelectorAll("section.docx").length;
				if (!count) throw new Error("empty");
				const el = scroller.current;
				line.current = null;
				if (
					el &&
					el.scrollTop > 1 &&
					!isPaged(el) &&
					drawn.current?.data === data &&
					drawn.current.reading === reading
				) {
					const top = shownBand(el).top;
					const list = paragraphs(host.current);
					let lo = 0;
					let hi = list.length - 1;
					while (lo < hi) {
						const mid = (lo + hi) >> 1;
						if (list[mid].getBoundingClientRect().bottom <= top) lo = mid + 1;
						else hi = mid;
					}
					if (list[lo])
						line.current = {
							index: lo,
							down: list[lo].getBoundingClientRect().top - top,
						};
				}
				drawn.current = { data, reading };
				host.current.replaceChildren(...staging.childNodes);
				release(pictures.current);
				pictures.current = urls;
				seedListCounters(host.current);
				sheets.current = [
					...host.current.querySelectorAll<HTMLElement>("section.docx"),
				];
				setHeadings(readHeadings(host.current));
				setCharts(found.charts);
				setTracked(found.tracked);
				setPageCount(count);
				setStatus("ready");
			} catch (err) {
				release(urls);
				if (cancelled) return;
				setFault(err);
				setStatus("error");
				brokenRef.current?.();
			}
		})();
		return () => {
			cancelled = true;
		};
	}, [data, reading, comments, changes]);

	const captureDocSpot = useCallback(
		(el: HTMLElement, readingMode: boolean) => {
			const list = sheets.current;
			if (!readingMode && list.length > 0) {
				let at = list.length - 1;
				if (el.scrollTop + el.clientHeight < el.scrollHeight - 2) {
					const line = el.getBoundingClientRect().top + el.clientHeight / 3;
					let lo = 0;
					let hi = at;
					while (lo < hi) {
						const mid = (lo + hi + 1) >> 1;
						if (list[mid].getBoundingClientRect().top <= line) lo = mid;
						else hi = mid - 1;
					}
					at = lo;
				}
				const box = list[at].getBoundingClientRect();
				const top = shownBand(el).top;
				const frac =
					el.scrollTop <= 1 || box.height <= 1
						? 0
						: Math.max(0, Math.min(0.99, (top - box.top) / box.height));
				return { kind: "page" as const, index: at, frac };
			}
			return { kind: "ratio" as const, ratio: readRatio(el) };
		},
		[],
	);

	const restoreDocSpot = useCallback(
		(
			el: HTMLElement,
			spot:
				| { kind: "page"; index: number; frac: number }
				| { kind: "ratio"; ratio: number },
		) => {
			if (spot.kind === "page") {
				const list = sheets.current;
				if (!list.length) return;
				const idx = Math.max(0, Math.min(spot.index, list.length - 1));
				const box = list[idx].getBoundingClientRect();
				const top = shownBand(el).top;
				// At the start of the document its notice shows, over page one.
				const target =
					idx || spot.frac
						? el.scrollTop + box.top - top + spot.frac * box.height
						: 0;
				const max = Math.max(0, el.scrollHeight - el.clientHeight);
				el.scrollTop = Math.max(0, Math.min(target, max));
				if (idx + 1 !== pageRef.current) setPage(idx + 1);
			} else if (!isPaged(el)) {
				goToRatio(el, spot.ratio);
			}
		},
		[],
	);

	// Tabs line up by the width of the words, so they are set once those are
	// on screen, and again when that changes: another font, a tab shown for
	// the first time, a turned phone or larger text in Reading view.
	useLayoutEffect(() => {
		const el = host.current;
		if (status !== "ready" || !el) return;
		let laid = 0;
		const lay = () => {
			laid = el.offsetWidth;
			if (laid) layTabs(el);
		};
		lay();
		let live = true;
		document.fonts?.ready.then(() => live && lay());
		const ro = new ResizeObserver(() => {
			if (el.offsetWidth !== laid) lay();
		});
		ro.observe(el);
		return () => {
			live = false;
			ro.disconnect();
		};
	}, [status]);

	// Fit the pages to the viewport; follow rotation/resizes and hold
	// the reader's page or scroll ratio across multi-step Android orientation
	// and inset transitions. In reading view the text takes the width itself.
	useLayoutEffect(() => {
		const el = scroller.current;
		if (status !== "ready" || !el || !host.current) return;
		if (reading) setFit(1);
		let raf = 0;
		let settleTimer = 0;
		const finishSettle = () => {
			const held = resizeAnchor.current;
			resizing.current = false;
			resizeAnchor.current = null;
			if (held) {
				restoreDocSpot(el, held);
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
			// Only width changes refit or reflow a Word document; height-only
			// changes (such as opening the Find bar) keep layout intact.
			const changed = prev.w > 0 && w !== prev.w;
			if (changed && !resizing.current && !isPaged(el)) {
				resizeAnchor.current = steady.current ?? captureDocSpot(el, reading);
				resizing.current = true;
			}
			lastSize.current = { w, h };
			el.style.setProperty("--view", `${w}px`);
			if (!reading) {
				const sheets = [
					...(host.current?.querySelectorAll<HTMLElement>("section.docx") ??
						[]),
				];
				const widths = sheets.map((sheet) => sheet.offsetWidth);
				const usual = commonest(widths);
				// The 12px side padding sits inside the zoomed box and scales too.
				if (usual > 0) {
					const fit = Math.min(
						MAX_FIT,
						Math.floor((w / (usual + 24)) * 1e3) / 1e3,
					);
					// One page turned on its side must not make the rest too small to
					// read: it is drawn smaller itself, where it would not fit.
					const room = Math.max(usual, w / fit - 24);
					sheets.forEach((sheet, i) => {
						sheet.style.zoom = widths[i] > room ? String(room / widths[i]) : "";
					});
					setFit(fit);
				}
			}
			if (resizing.current && resizeAnchor.current) {
				cancelAnimationFrame(raf);
				window.clearTimeout(settleTimer);
				raf = requestAnimationFrame(() => {
					const held = resizeAnchor.current;
					if (held) restoreDocSpot(el, held);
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
			// Capture the reader's spot before the first frame of a rotation
			// clamps scrollTop while fitWhenSettled waits for the burst to end.
			if (
				!isPaged(el) &&
				el.clientWidth > 0 &&
				el.clientHeight > 0 &&
				lastSize.current.w > 0 &&
				el.clientWidth !== lastSize.current.w &&
				!resizing.current
			) {
				resizeAnchor.current = steady.current ?? captureDocSpot(el, reading);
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
	}, [status, reading, captureDocSpot, restoreDocSpot]);
	useLayoutEffect(() => {
		const el = scroller.current;
		const was = line.current;
		if (status !== "ready" || !el || !host.current || !was) return;
		line.current = null;
		const list = paragraphs(host.current);
		const to = list[Math.min(was.index, list.length - 1)];
		const sheet = to?.closest<HTMLElement>("section.docx");
		if (!sheet) return;
		// (A page off the screen has only a guess for a height.)
		sheet.style.contentVisibility = "visible";
		el.scrollTop +=
			to.getBoundingClientRect().top - shownBand(el).top - was.down;
		const raf = requestAnimationFrame(() => {
			sheet.style.contentVisibility = "";
		});
		return () => cancelAnimationFrame(raf);
	}, [status]);
	useLayoutEffect(() => {
		if (!shown || !awayResized.current) return;
		awayResized.current = false;
		remeasure.current();
	}, [shown]);

	// Reading view can be turned page by page, as a book is.
	const [sideways] = useSideways();
	const turning = usePaged({
		scroller,
		paper: () =>
			host.current?.querySelector<HTMLElement>(".docx-wrapper") ?? null,
		on: sideways && reading && status === "ready",
		zoom,
		relayout: `${status}|${comments}|${changes}`,
	});

	// Turned sideways the text has no room for the notice above it: it is
	// said once, as a message.
	const told = useRef<ArrayBuffer | null>(null);
	useEffect(() => {
		if (status !== "ready" || !tracked || !sideways || !reading || !shown)
			return;
		if (told.current === data) return;
		told.current = data;
		toast(t("This document has tracked changes"), {
			label: t("Show changes"),
			run: () => setChanges(true),
		});
	}, [status, tracked, sideways, reading, shown, data]);

	const formatPercent = (ratio: number) =>
		formatNumber(Math.round(ratio * 100) / 100, { style: "percent" });
	const scale = fit * zoom;
	// Fitted to the width, a page's usual 11 point text is under 11 px.
	const small = fit < SMALL_PRINT;
	// Letters are not quite as wide at each zoom: a line filled to its end
	// by tabs broke in two at some.
	// biome-ignore lint/correctness/useExhaustiveDependencies: set again at each zoom
	useLayoutEffect(() => {
		if (status === "ready" && host.current?.offsetWidth) layTabs(host.current);
	}, [scale]);
	// Restore synchronously right after a resize-driven scale commit so
	// rotating between portrait and landscape never flashes back to page 1.
	// biome-ignore lint/correctness/useExhaustiveDependencies: re-runs right after a resize-driven scale commit
	useLayoutEffect(() => {
		const el = scroller.current;
		if (!resizing.current || !resizeAnchor.current || !el) return;
		restoreDocSpot(el, resizeAnchor.current);
	}, [scale, restoreDocSpot]);
	const { zoomBy, zoomTo } = useZoom({
		fromCorner: true,
		scroller,
		content: pages,
		stage,
		zoom,
		commit,
		hud,
		label: (z) => formatPercent(fit * z),
		min: MIN_ZOOM,
		max: MAX_ZOOM,
		active,
		onTap: (target, x) => {
			// Who made a change, and when: a mouse rests on it to see.
			const said =
				changes &&
				!isDesktop &&
				target.closest<HTMLElement>("ins[title], del[title], tr[title]");
			if (said) toast(said.title);
			else if (!tapTurn(x)) setChromeHidden((h) => !h);
		},
	});
	useScrollMemory(
		scroller,
		status === "ready",
		position,
		onPosition,
		zoom,
		() => host.current?.querySelectorAll<HTMLElement>("section.docx") ?? [],
	);
	const marks = useScrollBookmarks(scroller, host);
	const speech = useMemo(() => domSpeech(scroller, host), []);

	// Searching or stepping through Find results scrolls intentionally.
	// biome-ignore lint/correctness/useExhaustiveDependencies: cancel resize-settle whenever Find jumps
	useEffect(() => {
		if (find.open && find.state.query) cancelResize.current();
	}, [find.open, find.state.query, find.state.current]);

	// Which page the reader is on: the one under a line a third of the
	// way down the screen (the last one, at the very end).
	// biome-ignore lint/correctness/useExhaustiveDependencies: a new scale moves every page
	useEffect(() => {
		const el = scroller.current;
		if (status !== "ready" || !el) return;
		let raf = 0;
		const update = () => {
			raf = 0;
			// Do not record a layout-clamped scroll mid-rotation.
			if (
				resizing.current ||
				(lastSize.current.w > 0 && el.clientWidth !== lastSize.current.w)
			) {
				return;
			}
			const spot = captureDocSpot(el, reading);
			steady.current = spot;
			if (spot.kind === "page") setPage(spot.index + 1);
		};
		const onScroll = () => {
			if (!raf) raf = requestAnimationFrame(update);
		};
		update();
		el.addEventListener("scroll", onScroll, { passive: true });
		return () => {
			cancelAnimationFrame(raf);
			el.removeEventListener("scroll", onScroll);
		};
	}, [status, scale, reading, captureDocSpot]);

	const goTo = (n: number) => {
		cancelResize.current();
		const el = scroller.current;
		const target = sheets.current[n - 1];
		if (!el || !target) return;
		el.scrollTop += target.getBoundingClientRect().top - shownBand(el).top - 8;
		steady.current = { kind: "page", index: n - 1, frac: 0 };
		setPage(n);
	};
	const goToHeading = (heading: Heading) => {
		cancelResize.current();
		const el = scroller.current;
		if (!el || !heading.el.isConnected) return;
		jumpTo(el, heading.el);
		steady.current = captureDocSpot(el, reading);
	};

	const paged = !reading && pageCount > 0;
	// A tap on a side turns a page of paper, a page of the flowing text
	// when it is turned sideways, or scrolls it.
	const step = paged
		? (dir: 1 | -1) => goTo(page + dir)
		: turning.pages
			? turning.turn
			: undefined;
	const tapTurn = useTapToTurn(scroller, step);
	const side = useMemo<SideTab[]>(
		() =>
			status === "ready"
				? [
						{
							id: "contents",
							label: t("Contents"),
							icon: <ListTree size={16} />,
							content: (
								<HeadingList
									headings={headings}
									onPick={(h) => {
										cancelResize.current();
										const el = scroller.current;
										if (!el || !h.el.isConnected) return;
										jumpTo(el, h.el);
										steady.current = captureDocSpot(el, reading);
									}}
									compact
								/>
							),
						},
					]
				: [],
		[status, headings, reading, captureDocSpot],
	);

	return (
		<Shell
			name={name}
			format={format}
			onClose={onClose}
			active={active}
			hud={hud}
			progressOf={scroller}
			side={side}
			paper
			bookmarks={status === "ready" && !passwordProtected ? marks : undefined}
			details={details}
			speech={status === "ready" ? speech : undefined}
			onStep={step}
			turnPages={!!turning.pages}
			chromeHidden={chromeHidden && !find.open}
			onFind={status === "ready" ? find.start : undefined}
			menu={
				status === "ready"
					? (close, showSide) => (
							<>
								<SheetItem
									icon={<BookOpenText size={20} />}
									checked={reading}
									hint={t("Text flows to the width of the screen")}
									onClick={() => {
										close();
										update("readingView", !reading);
									}}
									testId="doc-reading"
								>
									{t("Reading view")}
								</SheetItem>
								<SidewaysItem
									close={close}
									disabled={!reading}
									hint={reading ? undefined : t("Turn on Reading view first")}
								/>
								{!isDesktop && (
									<SheetItem
										icon={<ListTree size={20} />}
										disabled={!headings.length}
										hint={
											headings.length
												? undefined
												: t("This document has no headings")
										}
										onClick={() => {
											close();
											if (showSide) showSide("contents");
											else setOutlineOpen(true);
										}}
										testId="doc-contents"
									>
										{t("Contents")}
									</SheetItem>
								)}
								{commented && (
									<SheetItem
										icon={<MessageSquareText size={20} />}
										checked={comments}
										onClick={() => {
											close();
											setComments((v) => !v);
										}}
										testId="doc-comments"
									>
										{t("Show comments")}
									</SheetItem>
								)}
								{tracked && (
									<SheetItem
										icon={<FilePenLine size={20} />}
										checked={changes}
										onClick={() => {
											close();
											setChanges((v) => !v);
										}}
										testId="doc-changes"
									>
										{t("Show changes")}
									</SheetItem>
								)}
							</>
						)
					: undefined
			}
			onPrint={
				status === "ready"
					? async (root) => {
							// A long document takes a moment to lay out again: the
							// reader is told it is coming, as a long PDF tells them.
							if (pageCount > 20)
								toast(t("Preparing {n} pages for printing…", { n: pageCount }));
							// Re-render with the file's paper dimensions even in Reading view.
							const source = document.createElement("div");
							source.className = s.docx;
							root.appendChild(source);
							const { charts: figures } = await renderDocx(
								data,
								source,
								{
									inWrapper: true,
									breakPages: true,
									ignoreWidth: false,
									ignoreHeight: false,
									ignoreLastRenderedPageBreak: false,
									useBase64URL: true,
									renderComments: comments,
									renderChanges: changes,
									renderAltChunks: false,
								},
								true,
							);
							await printWordCharts(figures);
							await fitPages(
								root,
								Array.from(
									source.querySelectorAll<HTMLElement>("section.docx"),
								),
								() => layTabs(source),
							);
						}
					: undefined
			}
			actions={
				<>
					{/* A page made for paper is small print on a phone. */}
					{!isDesktop && (
						<IconButton
							label={t("Reading view")}
							onClick={() => update("readingView", !reading)}
							active={reading}
							disabled={status !== "ready"}
							data-testid="doc-reading-button"
						>
							<BookOpenText size={20} />
						</IconButton>
					)}
					<IconButton
						label={t("Find")}
						shortcut={hintFor("find")}
						onClick={() => find.start()}
						active={find.open}
						disabled={status !== "ready"}
						data-testid="doc-find"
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
				status === "ready" ? (
					<>
						{paged ? (
							<PageJump
								page={Math.min(page, pageCount)}
								pages={pageCount}
								onGo={goTo}
								testId="doc"
							/>
						) : turning.pages ? (
							<PageCount paged={turning} />
						) : (
							<span className={shellStyles.meta}>{t("Reading view")}</span>
						)}
						<ZoomControl
							label={
								Math.abs(zoom - 1) < 0.005 && !reading
									? t("Fit width")
									: formatPercent(scale)
							}
							onOut={() => zoomBy(1 / 1.25)}
							onIn={() => zoomBy(1.25)}
							onReset={() => zoomTo(1)}
							resetLabel={reading ? t("Reset text size") : t("Fit width")}
							presets={[
								...(reading
									? []
									: [
											{
												label: t("Fit width"),
												run: () => zoomTo(1),
												on: Math.abs(zoom - 1) < 0.005,
											},
										]),
								...percentPresets(ZOOM_LEVELS, scale, (to) => zoomTo(to / fit)),
							]}
							testId="doc"
						/>
					</>
				) : undefined
			}
		>
			<div ref={scroller} className={s.scroller} data-testid="doc-scroll">
				{status === "ready" && !reading && (
					<div
						className={`${s.banner} ${small ? s.bannerOffer : ""}`}
						dir={uiDir()}
						data-testid="doc-layout-notice"
					>
						<p>
							{small ? (
								<strong>{t("Too small to read?")}</strong>
							) : (
								t("Page breaks may differ from Word.")
							)}
						</p>
						{small && (
							<Button
								variant="secondary"
								onClick={() => update("readingView", true)}
								data-testid="doc-reading-offer"
							>
								{t("Reading view")}
							</Button>
						)}
					</div>
				)}
				{status === "ready" && tracked && (
					<div
						className={`${s.banner} ${s.bannerOffer}`}
						dir={uiDir()}
						data-testid="doc-changes-notice"
					>
						<div>
							<p>{t("This document has tracked changes")}</p>
							{changes && (
								<p className={s.changeKey}>
									<ins>{t("Added")}</ins> <del>{t("Removed")}</del>
								</p>
							)}
						</div>
						<Button
							variant="secondary"
							onClick={() => setChanges((v) => !v)}
							data-testid="doc-changes-toggle"
						>
							{changes ? t("Hide changes") : t("Show changes")}
						</Button>
					</div>
				)}
				<div ref={stage} className={`${s.stage} ${reading ? s.reflow : ""}`}>
					<div
						ref={pages}
						className={`${s.pages} ${s.docx} ${reading ? `${s.reading} pw-reading` : ""}`}
						style={{ zoom: scale, "--scale": scale } as CSSProperties}
					>
						<div ref={host} />
						{charts.map(({ host: box, chart, w, h }, i) =>
							createPortal(
								<Suspense fallback={null}>
									<SlideChart chart={chart} w={w} h={h} />
								</Suspense>,
								box,
								`chart-${i}`,
							),
						)}
					</div>
				</div>
			</div>
			{paged && (
				<Scrubber
					onScrub={() => cancelResize.current()}
					of={scroller}
					label={`${Math.min(page, pageCount)} / ${pageCount}`}
					enabled={status === "ready"}
				/>
			)}
			{status === "loading" && (
				<StateView>
					<Spinner label={t("Opening document")} />
				</StateView>
			)}
			{status === "error" && (
				<StateView
					icon={<ErrorArt />}
					title={t("Can't open this document")}
					action={<Button onClick={onClose}>{t("Close")}</Button>}
				>
					{explainFailure(
						fault,
						t("The file is damaged or isn't a valid Word document."),
					)}
				</StateView>
			)}
			<Sheet
				open={outlineOpen}
				title={t("Contents")}
				onClose={() => setOutlineOpen(false)}
				wide
			>
				{outlineOpen && (
					<HeadingList
						headings={headings}
						onPick={(h) => {
							setOutlineOpen(false);
							goToHeading(h);
						}}
					/>
				)}
			</Sheet>
		</Shell>
	);
}
