import { scrollBehavior } from "@/lib/motion";
/**
 * Pages turned sideways, for documents whose text flows (a book, a
 * text file, a reflowed Word or OpenDocument file): the text is laid out
 * in columns as tall as the screen, one page to a screen (two, side by
 * side, on a wide one), and a swipe settles on the next page as it
 * would in a book. The scroller is marked `data-flow="across"`, which
 * the Shell already reads for its progress bar and Home/End.
 *
 * Where the reader is stays a share of the chapter (or of the whole)
 * either way, so a remembered place, a bookmark or a jump from the
 * contents lands on the same text in both layouts.
 */

import { isDesktop } from "@/lib/env";
import { fitWhenSettled } from "@/lib/fullscreen";
import { t } from "@/lib/i18n";
import { PAGE_VIEWS } from "@/lib/pageViews";
import { watchTextZoom } from "@/lib/textZoom";
import type { PdfFlow } from "@/lib/types";
import { useSetting, useUpdateSetting } from "@/state/settings";
import { Sheet, SheetDivider, SheetItem, toast } from "@/ui";
import {
	GalleryHorizontal,
	GalleryVertical,
	RectangleVertical,
} from "lucide-react";
import {
	type ReactNode,
	type RefObject,
	useCallback,
	useContext,
	useEffect,
	useLayoutEffect,
	useRef,
	useState,
} from "react";
import { shellStyles } from "./Shell";
import { PaneContext, onShow } from "./pane";

/** Whether a scroller shows its document as pages turned sideways. */
export const isPaged = (el: HTMLElement | null | undefined): boolean =>
	el?.dataset.flow === "across";

/** How far through its document a scroller is, 0 to 1. */
export function readRatio(el: HTMLElement): number {
	const range = isPaged(el)
		? el.scrollWidth - el.clientWidth
		: el.scrollHeight - el.clientHeight;
	const at = isPaged(el) ? el.scrollLeft : el.scrollTop;
	return range > 1 ? Math.min(1, Math.max(0, at / range)) : 0;
}

/** Put a scroller at a ratio through its document: on the page that
 * holds that place, when it is turned page by page. */
export function goToRatio(el: HTMLElement, ratio: number) {
	if (isPaged(el)) {
		const pages = Math.max(1, Math.round(el.scrollWidth / el.clientWidth));
		el.scrollLeft = Math.round(ratio * (pages - 1)) * el.clientWidth;
	} else el.scrollTop = ratio * (el.scrollHeight - el.clientHeight);
}

/** A place in a document: how far through the whole, and where it is
 * made of parts (a book's chapters), which one and how far through it. */
export interface Place {
	ratio: number;
	part?: number;
	within?: number;
}

/** The parts of the document in a scroller, in order. Parts off the
 * screen are not laid out, and their heights are guesses: a share of the
 * whole is another chapter each time a book is opened. A share of a part
 * is the same words. */
const partsOf = new WeakMap<HTMLElement, () => ArrayLike<HTMLElement>>();
export const setParts = (
	el: HTMLElement,
	parts: () => ArrayLike<HTMLElement>,
) => {
	partsOf.set(el, parts);
};

const share = (n: number) => Math.min(1, Math.max(0, n || 0));

/** Where the reader is. */
export function readPlace(el: HTMLElement): Place {
	const ratio = readRatio(el);
	const parts = partsOf.get(el)?.();
	if (!parts || parts.length < 2) return { ratio };
	const paged = isPaged(el);
	const view = el.getBoundingClientRect();
	// The first part that ends past the edge the reading starts from.
	let lo = 0;
	let hi = parts.length - 1;
	while (lo < hi) {
		const mid = (lo + hi) >> 1;
		const box = parts[mid].getBoundingClientRect();
		if (paged ? box.right <= view.left + 1 : box.bottom <= view.top + 1)
			lo = mid + 1;
		else hi = mid;
	}
	const box = parts[lo].getBoundingClientRect();
	const within = paged
		? (view.left - box.left) / box.width
		: (view.top - box.top) / box.height;
	return { ratio, part: lo, within: share(within) };
}

/** The place a scroller was last put at, and its offsets then. Laid out
 * again (a font arrived, the window changed) before the reader moved,
 * that is still the place meant: where it landed is only near it, a
 * page's start, and each reading would drift. */
const meant = new WeakMap<
	HTMLElement,
	{ place: Place; top: number; left: number }
>();
const mean = (el: HTMLElement, place: Place) => {
	meant.set(el, { place, top: el.scrollTop, left: el.scrollLeft });
};
/** The place meant, if the reader has not moved since, or null. */
function stillMeant(el: HTMLElement): Place | null {
	const at = meant.get(el);
	return at &&
		Math.abs(at.top - el.scrollTop) <= 1 &&
		Math.abs(at.left - el.scrollLeft) <= 1
		? at.place
		: null;
}

/** What still holds a scroller at a place it was put at. */
const holding = new WeakMap<HTMLElement, () => void>();
/** How many frames a place is held while what is around it is drawn. */
const HOLD_FRAMES = 20;

/** Put a scroller at a place: its part first, then inside it. The parts
 * near it are laid out only once they are on the screen, so it is held
 * there for a moment, unless the reader moves. */
export function goToPlace(el: HTMLElement, place: Place) {
	holding.get(el)?.();
	const part =
		place.part === undefined ? undefined : partsOf.get(el)?.()[place.part];
	if (!part || (place.part === 0 && !place.within)) {
		goToRatio(el, place.part === 0 ? 0 : place.ratio);
		mean(el, place);
		return;
	}
	const within = share(place.within ?? 0);
	if (isPaged(el)) {
		const box = part.getBoundingClientRect();
		el.scrollLeft =
			pageAt(el, box.left + Math.min(box.width - 4, within * box.width + 2)) *
			el.clientWidth;
		mean(el, place);
		return;
	}
	holdPart(el, part, () => {
		const box = part.getBoundingClientRect();
		const off = box.top + within * box.height - el.getBoundingClientRect().top;
		if (Math.abs(off) > 1) el.scrollTop += off;
		mean(el, place);
	});
}

/** Lay out the destination before measuring it. As nearby chapters
 * replace their estimated heights, follow the same spot until the
 * reader takes over. */
function holdPart(el: HTMLElement, part: HTMLElement, pin: () => void) {
	const was = part.style.contentVisibility;
	part.style.contentVisibility = "visible";
	pin();
	let left = HOLD_FRAMES;
	let frame = 0;
	const stop = () => {
		cancelAnimationFrame(frame);
		holding.delete(el);
		if (part.style.contentVisibility === "visible")
			part.style.contentVisibility = was;
		for (const kind of MOVES) el.removeEventListener(kind, stop);
	};
	const hold = () => {
		if (isPaged(el) || !el.clientHeight || !el.contains(part)) return stop();
		pin();
		if (--left > 0) frame = requestAnimationFrame(hold);
		else stop();
	};
	for (const kind of MOVES)
		el.addEventListener(kind, stop, { passive: true, once: true });
	holding.set(el, stop);
	frame = requestAnimationFrame(hold);
}
/** What a reader does to move on their own. */
const MOVES = ["wheel", "touchstart", "pointerdown", "keydown"] as const;

/** The last place each scroller came to rest at, until it is scrolled
 * again: a change of layout moves the text before it can be asked. */
const rested = new WeakMap<HTMLElement, Place>();
export const unrest = (el: HTMLElement) => {
	rested.delete(el);
};
export function restAt(el: HTMLElement): Place {
	const asked = stillMeant(el);
	const place =
		asked?.part === undefined
			? readPlace(el)
			: { ...asked, ratio: readRatio(el) };
	rested.set(el, place);
	return place;
}
/** Where the reader was before a change of layout. */
function placeBefore(el: HTMLElement): Place {
	return stillMeant(el) ?? rested.get(el) ?? readPlace(el);
}

/** The page (0-based) a spot on screen is on. */
function pageAt(el: HTMLElement, x: number): number {
	const left = x - el.getBoundingClientRect().left + el.scrollLeft;
	return Math.max(0, Math.floor((left + 1) / el.clientWidth));
}

/** Bring a found word or a spoken sentence into view: its page, or a
 * third of the way down the screen. */
export function reveal(el: HTMLElement, rect: DOMRect, margin = 40) {
	const view = el.getBoundingClientRect();
	if (isPaged(el)) {
		if (rect.left >= view.left - 1 && rect.right <= view.right + 1) return;
		el.scrollLeft = pageAt(el, rect.left) * el.clientWidth;
		return;
	}
	const shown = shownBand(el);
	if (rect.top < shown.top + margin || rect.bottom > shown.bottom - margin)
		el.scrollTop += rect.top - view.top - view.height / 3;
}

/** The part of a scroller the reader sees: all of it, less what bars
 * floating over it cover (its scroll-padding, Shell.module.css). */
export function shownBand(el: HTMLElement) {
	const view = el.getBoundingClientRect();
	const style = getComputedStyle(el);
	return {
		top: view.top + (Number.parseFloat(style.scrollPaddingTop) || 0),
		bottom: view.bottom - (Number.parseFloat(style.scrollPaddingBottom) || 0),
	};
}

/** Go to where an element begins (a heading, a chapter): its top just
 * under the bar, or the page it starts on. */
export function jumpTo(el: HTMLElement, target: Element, offset = 12) {
	holding.get(el)?.();
	if (isPaged(el)) {
		const rect = target.getBoundingClientRect();
		el.scrollLeft = pageAt(el, rect.left) * el.clientWidth;
		return;
	}
	const pin = () => {
		const off = target.getBoundingClientRect().top - shownBand(el).top - offset;
		if (Math.abs(off) > 1) el.scrollTop += off;
	};
	// An EPUB link can point deep inside a skipped chapter. Find the
	// direct child of this book even if the chapter has nested sections.
	const book = partsOf.get(el)?.()[0]?.parentElement;
	if (book) {
		let part: Element | null = target;
		while (part && part.parentElement !== book) part = part.parentElement;
		if (
			part instanceof HTMLElement &&
			part.style.contentVisibility === "auto"
		) {
			holdPart(el, part, pin);
			return;
		}
	}
	pin();
}

/** Where a layout that was just taken down had its reader. */
const handover = new WeakMap<HTMLElement, { place: Place; top: number }>();

/** The widest a page's column of text is drawn, at 100%. */
const MEASURE = 680;
/** From this wide a screen shows two pages, as an open book does. */
const SPREAD = 1000;
/** Space between the two pages of a spread, and at a page's sides. */
const GUTTER = 56;
/** Scroll that adds up to a turn of the page (a wheel's notch is ~100). */
const WHEEL_TURN = 60;

/** What a paged layout sets on its paper, to take back when it ends. */
const PROPS = [
	"width",
	"height",
	"max-width",
	"margin",
	"padding-left",
	"padding-right",
	"box-sizing",
	"column-width",
	"column-gap",
	"column-count",
	"column-fill",
	"--page-h",
	"--page-side",
] as const;

export interface Paged {
	/** The page on show (0-based) and how many there are: 0 when the
	 * document scrolls instead. */
	page: number;
	pages: number;
	/** Turn a page; false when there is none that way. */
	turn: (dir: 1 | -1) => boolean;
}

/**
 * Lay `paper` out as pages turned sideways inside `scroller` while `on`.
 * `zoom` is the text size the viewer draws at (CSS zoom on a parent of
 * the paper); `relayout` changes whenever the text changes.
 */
export function usePaged({
	scroller,
	paper,
	on,
	zoom = 1,
	relayout,
	active,
}: {
	scroller: RefObject<HTMLElement | null>;
	paper: () => HTMLElement | null;
	on: boolean;
	zoom?: number;
	relayout?: unknown;
	/** False while this viewer is behind another tab or screen. */
	active?: boolean;
}): Paged {
	const [state, setState] = useState({ page: 0, pages: 0 });
	const paperRef = useRef(paper);
	paperRef.current = paper;
	const pane = useContext(PaneContext);
	const shown =
		active !== undefined ? onShow(active, pane) : (pane?.visible ?? true);
	const shownRef = useRef(shown);
	shownRef.current = shown;
	const awayResized = useRef(false);
	const checkSize = useRef<(() => void) | null>(null);

	// biome-ignore lint/correctness/useExhaustiveDependencies: new text (relayout) is laid out again
	useLayoutEffect(() => {
		const el = scroller.current;
		const sheet = paperRef.current();
		if (!on || !el || !sheet) return;
		let alive = true;
		// Where the reader was, to be found again in the new layout: the
		// exact place a layout just taken down left, while the reader has
		// not moved since (a new text size lays the pages out afresh).
		const left = handover.get(el);
		let place =
			left && el.scrollTop === left.top ? left.place : placeBefore(el);
		handover.delete(el);
		const marks = document.createElement("div");
		marks.setAttribute("aria-hidden", "true");
		marks.className = "pw-page-marks";
		el.appendChild(marks);

		let width = 0;
		let height = 0;
		const layout = () => {
			const screen = el.clientWidth;
			const tall = el.clientHeight;
			if (!screen || !tall) return;
			if (isPaged(el) && screen === width && tall === height) {
				place = stillMeant(el) ?? readPlace(el);
			}
			width = screen;
			height = tall;
			el.dataset.flow = "across";
			el.classList.add("pw-paged");
			sheet.classList.add("pw-paged-paper");
			const z = zoom || 1;
			const across = screen / z;
			const perScreen = screen >= SPREAD ? 2 : 1;
			const side = across < 500 ? 22 : GUTTER / 2;
			const stride = across / perScreen;
			const column = Math.max(
				120,
				Math.min(MEASURE, stride - (perScreen > 1 ? GUTTER : 2 * side)),
			);
			const gap = stride - column;
			const set = (prop: string, value: string) =>
				sheet.style.setProperty(prop, value);
			set("box-sizing", "border-box");
			set("max-width", "none");
			set("margin", "0");
			set("height", `${tall / z}px`);
			set("--page-h", `${tall / z}px`);
			set("padding-left", `${gap / 2}px`);
			set("padding-right", `${gap / 2}px`);
			set("--page-side", `${gap / 2}px`);
			set("column-width", `${column}px`);
			set("column-gap", `${gap}px`);
			set("column-fill", "auto");
			// One column's width first, so the text overflows into as many
			// columns as it needs; then room for exactly those, so the
			// paper's own colour runs under every page.
			set("column-count", "auto");
			set("width", `${stride}px`);
			const columns = Math.max(
				1,
				Math.round((sheet.scrollWidth + gap / 2) / stride),
			);
			const pages = Math.ceil(columns / perScreen);
			set("column-count", String(pages * perScreen));
			set("width", `${pages * perScreen * stride}px`);
			// Where a swipe may come to rest: the start of each page.
			if (marks.childElementCount !== pages) {
				marks.replaceChildren(
					...Array.from({ length: pages }, (_, i) => {
						const mark = document.createElement("span");
						mark.style.left = `${i * screen}px`;
						return mark;
					}),
				);
			} else {
				Array.from(marks.children).forEach((mark, i) => {
					(mark as HTMLElement).style.left = `${i * screen}px`;
				});
			}
			goToPlace(el, place);
			setState({ page: Math.round(el.scrollLeft / screen), pages });
		};
		layout();

		let frame = 0;
		const later = () => {
			if (!alive) return;
			cancelAnimationFrame(frame);
			frame = requestAnimationFrame(() => {
				if (!alive) return;
				place = stillMeant(el) ?? readPlace(el);
				width = 0;
				layout();
			});
		};
		const recheck = () => {
			// A tab not on show has no size or is hidden behind another: its pages
			// stay as they are until it is shown again.
			if (!alive || !el.clientWidth) return;
			if (!shownRef.current) {
				awayResized.current = true;
				return;
			}
			if (el.clientWidth !== width || el.clientHeight !== height) later();
		};
		checkSize.current = recheck;
		// Laid out again once a window going to full screen or out has
		// settled, not at each size on the way.
		const fit = fitWhenSettled(recheck);
		const resized = new ResizeObserver(fit.run);
		resized.observe(el);
		// Pictures and fonts that arrive late change how much fits a page.
		sheet.addEventListener("load", later, true);
		// So does a new text size on the phone.
		const stopZoom = watchTextZoom(later);
		document.fonts?.ready
			.then(() => {
				if (alive) later();
			})
			.catch(() => {});

		const onScroll = () =>
			setState((now) => {
				const page = Math.round(el.scrollLeft / Math.max(1, el.clientWidth));
				return page === now.page ? now : { ...now, page };
			});
		el.addEventListener("scroll", onScroll, { passive: true });

		// A mouse wheel turns the page; a trackpad's small steps add up.
		let sum = 0;
		let last = 0;
		const onWheel = (e: WheelEvent) => {
			if (e.ctrlKey || e.metaKey) return;
			if (Math.abs(e.deltaX) > Math.abs(e.deltaY)) return;
			e.preventDefault();
			if (e.timeStamp - last > 350) sum = 0;
			last = e.timeStamp;
			sum += e.deltaY;
			if (Math.abs(sum) < WHEEL_TURN) return;
			const dir = Math.sign(sum);
			sum = 0;
			el.scrollTo({
				left:
					(Math.round(el.scrollLeft / el.clientWidth) + dir) * el.clientWidth,
				behavior: scrollBehavior(),
			});
		};
		el.addEventListener("wheel", onWheel, { passive: false });

		return () => {
			alive = false;
			checkSize.current = null;
			cancelAnimationFrame(frame);
			resized.disconnect();
			fit.stop();
			stopZoom();
			sheet.removeEventListener("load", later, true);
			el.removeEventListener("scroll", onScroll);
			el.removeEventListener("wheel", onWheel);
			const at = placeBefore(el);
			for (const prop of PROPS) sheet.style.removeProperty(prop);
			sheet.classList.remove("pw-paged-paper");
			el.classList.remove("pw-paged");
			delete el.dataset.flow;
			marks.remove();
			el.scrollLeft = 0;
			goToPlace(el, at);
			handover.set(el, { place: at, top: el.scrollTop });
			setState({ page: 0, pages: 0 });
		};
	}, [on, zoom, relayout, scroller]);

	useEffect(() => {
		if (!shown || !awayResized.current) return;
		awayResized.current = false;
		checkSize.current?.();
	}, [shown]);

	const turn = useCallback(
		(dir: 1 | -1) => {
			const el = scroller.current;
			if (!el || !isPaged(el)) return false;
			const page = Math.round(el.scrollLeft / el.clientWidth) + dir;
			const pages = Math.round(el.scrollWidth / el.clientWidth);
			if (page < 0 || page >= pages) return false;
			el.scrollTo({ left: page * el.clientWidth, behavior: scrollBehavior() });
			return true;
		},
		[scroller],
	);

	return { ...state, turn };
}

/** Whether the reader turns pages sideways: one choice for every
 * document, a PDF's too (Settings, Reading: "Page view"). A PDF's
 * "One page" turns these a page at a time as well. */
export function useSideways(): [on: boolean, set: (on: boolean) => void] {
	const pdfFlow = useSetting("pdfFlow");
	const update = useUpdateSetting();
	return [
		pdfFlow !== "down",
		(on) => update("pdfFlow", on ? "across" : "down"),
	];
}

/** The viewer menu's switch between scrolling down and turning pages. */
export function SidewaysItem({
	close,
	disabled,
	hint,
}: {
	close: () => void;
	disabled?: boolean;
	hint?: string;
}) {
	const [on, set] = useSideways();
	return (
		<SheetItem
			icon={<GalleryHorizontal size={20} />}
			checked={on && !disabled}
			disabled={disabled}
			hint={hint}
			onClick={() => {
				close();
				set(!on);
			}}
			testId="pages-sideways"
		>
			{t("Scroll pages sideways")}
		</SheetItem>
	);
}

/** "3 / 12": the page on show, while pages are turned. */
export function PageCount({ paged }: { paged: Paged }) {
	if (!paged.pages) return null;
	return (
		<span
			className={shellStyles.meta}
			aria-live="polite"
			data-testid="paged-count"
		>
			{t("{n} of {total}", { n: paged.page + 1, total: paged.pages })}
		</span>
	);
}

const VIEW_ICONS = {
	down: GalleryVertical,
	across: GalleryHorizontal,
	one: RectangleVertical,
} as const;

/** The picture of a page view: a column, a row or a single page. */
export function PageViewIcon({
	flow,
	size = 20,
}: { flow: PdfFlow; size?: number }) {
	const Icon = VIEW_ICONS[flow];
	return <Icon size={size} />;
}

/** How to turn pages, said once a reader picks a view that turns them:
 * a mouse and keyboard on a computer, a finger on a phone. */
export function sayHowToTurn() {
	toast(
		isDesktop
			? t(
					"Turn pages with the arrow keys, the mouse wheel or the arrows beside the page.",
				)
			: t("Swipe, or tap either side of the page, to turn it."),
	);
}

/** The choice of page view, from a PDF's menu. It is the same setting
 * as in Settings (Reading, "Page view"). */
export function PageViewSheet({
	open,
	onClose,
	children,
}: {
	open: boolean;
	onClose: () => void;
	/** What else the viewer can do about how its pages lie. */
	children?: ReactNode;
}) {
	const pdfFlow = useSetting("pdfFlow");
	const update = useUpdateSetting();
	return (
		<Sheet
			open={open}
			title={t("Page view")}
			onClose={onClose}
			testId="page-view-menu"
		>
			{PAGE_VIEWS.map(({ value, name, hint }) => (
				<SheetItem
					key={value}
					icon={<PageViewIcon flow={value} />}
					hint={t(hint)}
					checked={pdfFlow === value}
					onClick={() => {
						onClose();
						if (value === pdfFlow) return;
						update("pdfFlow", value);
						if (value !== "down") sayHowToTurn();
					}}
					testId={`page-view-${value}`}
				>
					{t(name)}
				</SheetItem>
			))}
			{children && <SheetDivider />}
			{children}
		</Sheet>
	);
}
