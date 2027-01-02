import { backend } from "@/lib/backend";
import { waitingKey } from "@/lib/bookmarkBackup";
import type { Bookmark as Mark } from "@/lib/bookmarks";
import { isDesktop, isMac } from "@/lib/env";
import type { FindOptions } from "@/lib/find";
import type { FileFormat } from "@/lib/formats";
import { inFullscreen, toggleFullscreen } from "@/lib/fullscreen";
import { msg, t, uiDir } from "@/lib/i18n";
import { FULLSCREEN_KEYS } from "@/lib/keys";
import type { PrintJob } from "@/lib/print";
import { idForReopen, legacyIdForReopen } from "@/lib/recents";
import { screenStop } from "@/lib/screenStep";
import {
	MAX_DIM,
	PAGE_COLORS,
	isDarkTheme,
	resolvePageColor,
} from "@/lib/settings";
import { hintFor, matches } from "@/lib/shortcuts";
import { useSidePanel } from "@/lib/sideRoom";
import { FIND_EVENT, SELECT_ALL_EVENT } from "@/lib/signals";
import { canSpeak } from "@/lib/speech";
import { storeFailed } from "@/lib/storedValue";
import type { PageColor, Position } from "@/lib/types";
import { useWaitingBookmarks } from "@/state/bookmarkBackup";
import { useBookmarks } from "@/state/bookmarks";
import { useBackClose } from "@/state/navigation";
import {
	useSetting,
	useSettingsOf,
	useTheme,
	useUpdateSetting,
} from "@/state/settings";
import {
	Button,
	IconButton,
	Sheet,
	SheetHeading,
	SheetItem,
	SheetTile,
	SheetTiles,
	formatColor,
	ownsKeys,
	toast,
} from "@/ui";
import { watchModals } from "@/ui/Overlay";
import {
	ArrowLeft,
	Bookmark,
	BookmarkPlus,
	ChevronDown,
	ChevronUp,
	Glasses,
	LineSquiggle,
	ListChecks,
	Maximize,
	Minimize,
	Minus,
	PanelLeft,
	Plus,
	ScrollText,
	SunDim,
	SwatchBook,
	Volume2,
	X,
} from "lucide-react";
import {
	type ReactNode,
	type RefObject,
	Suspense,
	createContext,
	lazy,
	useCallback,
	useContext,
	useEffect,
	useId,
	useLayoutEffect,
	useRef,
	useState,
	useSyncExternalStore,
} from "react";
import type { HandOff } from "../files/FileActions";
import { FileMenu, ViewerFileContext } from "./FileMenu";
import { AutoScroll, DimSheet } from "./ReadingControls";
import s from "./Shell.module.css";
import { PaneContext, onShow } from "./pane";
import type { SpeechSource } from "./speechSources";

const ShortcutList = lazy(() =>
	import("../settings/ShortcutList").then((m) => ({
		default: m.ShortcutList,
	})),
);
const ReadAloud = lazy(() =>
	import("./ReadAloud").then((m) => ({ default: m.ReadAloud })),
);

/** Whether the enclosing Shell is the active viewer (default true standalone). */
const ShellActiveContext = createContext(true);

export { s as shellStyles };

/** React 18 has no typed `inert` prop; an empty attribute enables it. */
const inert = (on: boolean) => (on ? ({ inert: "" } as object) : {});

/** Split so the extension stays visible when the name is truncated. */
function Title({ name, format }: { name: string; format: FileFormat }) {
	const dot = name.lastIndexOf(".");
	const hasExt = dot > 0 && name.length - dot <= 6;
	return (
		<span className={s.title} title={name}>
			<span
				className={s.dot}
				style={{ background: formatColor(format) }}
				aria-hidden="true"
			/>
			<span className={s.name} dir="auto">
				<span className={s.stem}>{hasExt ? name.slice(0, dot) : name}</span>
				{hasExt && <span className={s.ext}>{name.slice(dot)}</span>}
			</span>
		</span>
	);
}

/** Pages laid in a row (data-flow="across") are read sideways. */
const across = (el: HTMLElement) => el.dataset.flow === "across";

/** How far through the document the reader is: a hairline under the
 * top bar, driven straight from scroll events (no re-renders), or from
 * `value` where scrolling does not say it (one page shown at a time). */
function Progress({
	of,
	value,
}: { of: RefObject<HTMLElement | null>; value?: number }) {
	const bar = useRef<HTMLDivElement>(null);
	useEffect(() => {
		if (value === undefined || !bar.current) return;
		bar.current.style.transform = `scaleX(${Math.min(1, Math.max(0, value))})`;
	}, [value]);
	const given = value !== undefined;
	useEffect(() => {
		const el = of.current;
		if (!el || given) return;
		let frame = 0;
		const update = () => {
			frame = 0;
			const sideways = across(el);
			const range = sideways
				? el.scrollWidth - el.clientWidth
				: el.scrollHeight - el.clientHeight;
			const at = sideways ? Math.abs(el.scrollLeft) : el.scrollTop;
			const ratio = range > 1 ? Math.min(1, at / range) : 0;
			if (bar.current) bar.current.style.transform = `scaleX(${ratio})`;
		};
		const onScroll = () => {
			if (!frame) frame = requestAnimationFrame(update);
		};
		update();
		el.addEventListener("scroll", onScroll, { passive: true });
		return () => {
			el.removeEventListener("scroll", onScroll);
			if (frame) cancelAnimationFrame(frame);
		};
	}, [of, given]);
	return <div ref={bar} className={s.progress} aria-hidden="true" />;
}

export const PAGE_COLOR_NAMES: Record<PageColor, string> = {
	original: msg("Original"),
	sepia: msg("Sepia"),
	dark: msg("Dark"),
	theme: msg("Match the theme"),
};

/** The paper the reader chose, as drawn: "original", "sepia" or "dark". */
export function usePageColor() {
	return resolvePageColor(useSetting("pageColor"), useTheme());
}

/** Once the page has been seen, which is when it glares. */
const OFFER_DARK_AFTER = 1500;
/** What the page colour is laid on (global.css). Plain text has none: it
 * is in the app's own colours already. */
const PAPER = ".pdfViewer, .pw-paper, .docx-wrapper";

/** In a dark theme a document's pages stay white, as on paper, and few
 * find the page colour in the menu. Offered once, the first time. Leaving
 * it is an answer too; the menu and Settings keep the choice. */
function useDarkPagesOffer(
	main: RefObject<HTMLElement | null>,
	ready: boolean,
) {
	const { pageColor, darkPagesAsked } = useSettingsOf(
		"pageColor",
		"darkPagesAsked",
	);
	const dark = isDarkTheme(useTheme());
	const update = useUpdateSetting();
	const due = ready && dark && pageColor === "original" && !darkPagesAsked;
	useEffect(() => {
		if (!due) return;
		const id = window.setTimeout(() => {
			if (!main.current?.querySelector(PAPER)) return;
			toast(t("Dark pages too?"), {
				label: t("Turn on"),
				// Asked once only, so it may be missed at first.
				lasts: 12_000,
				// Dark with the theme, and white again with a light one.
				run: () => update("pageColor", "theme"),
				onExpire: () => update("darkPagesAsked", true),
			});
		}, OFFER_DARK_AFTER);
		return () => window.clearTimeout(id);
	}, [due, main, update]);
}

/** The choice of paper, from a viewer's menu. It is the same setting
 * as in Settings: a reader who wants dark pages wants them in every
 * document. */
function PageColorSheet({
	open,
	onClose,
}: { open: boolean; onClose: () => void }) {
	const pageColor = useSetting("pageColor");
	const update = useUpdateSetting();
	return (
		<Sheet
			open={open}
			title={t("Page colour")}
			onClose={onClose}
			testId="page-color-menu"
		>
			{open &&
				PAGE_COLORS.map((value) => (
					<SheetItem
						key={value}
						checked={pageColor === value}
						onClick={() => {
							update("pageColor", value);
							onClose();
						}}
						testId={`page-color-${value}`}
					>
						{t(PAGE_COLOR_NAMES[value])}
					</SheetItem>
				))}
		</Sheet>
	);
}

/** To the start or the end of a document, down or along its row. */
function toEnd(el: HTMLElement, end: boolean) {
	if (across(el)) el.scrollLeft = end ? el.scrollWidth : 0;
	else el.scrollTop = end ? el.scrollHeight : 0;
}

/** Where a viewer's reader is, and how to take them back there. */
export interface BookmarkSource {
	/** The place on show now, named ("Page 12", or the words there). */
	here: () => { label: string; position: Position } | null;
	go: (position: Position) => void;
}

function BookmarkList({
	list,
	recover,
	onAdd,
	onPick,
	onRemove,
	compact = false,
}: {
	list: Mark[];
	recover?: () => void;
	/** Mark the place on show: an empty list offers it. */
	onAdd: () => void;
	onPick: (mark: Mark) => void;
	onRemove: (mark: Mark) => void;
	compact?: boolean;
}) {
	return (
		<>
			{!list.length && (
				<div className={s.noMarks}>
					<p>{t("No bookmarks yet")}</p>
					<Button
						variant="secondary"
						onClick={onAdd}
						title={isDesktop ? hintFor("bookmark") : undefined}
						data-testid="bookmark-here"
					>
						<BookmarkPlus size={16} aria-hidden="true" />
						{t("Add a bookmark here")}
					</Button>
				</div>
			)}
			{recover && (
				<button type="button" className={s.listItem} onClick={recover}>
					{t("Assign unmatched older bookmarks to this file")}
				</button>
			)}
			{list.map((mark) => (
				<div key={mark.id} className={s.mark} data-testid="bookmark">
					<button
						type="button"
						className={compact ? s.sideItem : s.listItem}
						onClick={() => onPick(mark)}
						title={compact ? mark.label : undefined}
						dir="auto"
					>
						{mark.label}
					</button>
					<IconButton
						label={t("Remove bookmark")}
						onClick={() => onRemove(mark)}
						data-testid="bookmark-remove"
					>
						<X size={compact ? 14 : 18} />
					</IconButton>
				</div>
			))}
		</>
	);
}

/** One list beside the document: its pages, its contents, its slides. */
export interface SideTab {
	id: string;
	label: string;
	/** Shown in place of the label when more tabs than two share the
	 * panel's narrow head. */
	icon?: ReactNode;
	content: ReactNode;
}

/** A list of the side panel, and when it was asked for. */
type SideFocus = { id: string; at: number };

/** The one asked for last. */
const latest = (...asked: Array<SideFocus | undefined>) =>
	asked.reduce((a, b) => ((b?.at ?? 0) > (a?.at ?? 0) ? b : a), undefined);

/** The panel beside the document on a desktop, and on a tablet with the
 * room. It stays open while reading, and only the tab on show is drawn. */
function SidePanel({
	tabs,
	focus,
	onPick,
	onClose,
}: {
	tabs: SideTab[];
	/** A tab asked for: each new `at` brings it forward. */
	focus?: SideFocus;
	/** A tab picked in the panel's own head. */
	onPick: (id: string) => void;
	onClose: () => void;
}) {
	const panelId = useId();
	const [id, setId] = useState(focus?.id ?? tabs[0]?.id);
	useEffect(() => {
		if (focus) setId(focus.id);
	}, [focus]);
	// The bar over selected words is outside the viewer (Marking.tsx): on a
	// tablet it stands in the middle of the page, not of the window.
	const panel = useRef<HTMLElement>(null);
	useLayoutEffect(() => {
		const el = panel.current;
		if (isDesktop || !el) return;
		const root = document.documentElement;
		const resize = () =>
			root.style.setProperty("--side-width", `${el.offsetWidth}px`);
		resize();
		// The native inset can change without closing the panel.
		const observer = new ResizeObserver(resize);
		observer.observe(el, { box: "border-box" });
		return () => {
			observer.disconnect();
			root.style.removeProperty("--side-width");
		};
	}, []);
	const tab = tabs.find((x) => x.id === id) ?? tabs[0];
	if (!tab) return null;
	const icons = tabs.length > 2 && tabs.every((x) => x.icon);
	return (
		<aside
			ref={panel}
			className={s.side}
			dir={uiDir()}
			data-testid="side-panel"
		>
			<div className={s.sideHead}>
				<div
					className={s.sideTabs}
					role="tablist"
					data-roving-tabs=""
					aria-label={t("Side panel")}
				>
					{tabs.map((x) => (
						<button
							type="button"
							role="tab"
							key={x.id}
							id={`${panelId}-tab-${x.id}`}
							aria-controls={`${panelId}-panel-${x.id}`}
							aria-selected={x.id === tab.id}
							className={`${s.sideTab} ${icons ? s.sideIcon : ""}`}
							onClick={() => {
								setId(x.id);
								onPick(x.id);
							}}
							title={icons ? x.label : undefined}
							aria-label={icons ? x.label : undefined}
							data-testid={`side-tab-${x.id}`}
						>
							{icons ? x.icon : x.label}
						</button>
					))}
				</div>
				<IconButton label={t("Close side panel")} onClick={onClose}>
					<X size={16} />
				</IconButton>
			</div>
			<div
				className={s.sideBody}
				key={tab.id}
				role="tabpanel"
				id={`${panelId}-panel-${tab.id}`}
				aria-labelledby={`${panelId}-tab-${tab.id}`}
			>
				{tab.content}
			</div>
		</aside>
	);
}

/** Full screen on or off, saying how to leave it as it starts. */
function fullscreen() {
	if (!inFullscreen()) toast(t("Press Esc to leave full screen"));
	toggleFullscreen();
}

/** Whether the reader is in full screen (<html data-fullscreen="page">,
 * which lib/fullscreen.ts keeps in step), as a value a render reads. */
function onFullscreenChange(then: () => void) {
	const watch = new MutationObserver(then);
	watch.observe(document.documentElement, {
		attributes: true,
		attributeFilter: ["data-fullscreen"],
	});
	return () => watch.disconnect();
}
const readingFullscreen = () =>
	document.documentElement.dataset.fullscreen === "page";

/** A phone's full screen (⋮, Full screen): the app's bars go and so do
 * the system's, and a tap on the page brings the app's back until the
 * next tap. It lasts the session, so the next document opens in it
 * too, but not past a restart. */
let phoneFull = false;
const phoneFullWatchers = new Set<() => void>();
function setPhoneFull(on: boolean) {
	if (phoneFull === on) return;
	phoneFull = on;
	for (const then of phoneFullWatchers) then();
}
function onPhoneFullChange(then: () => void) {
	phoneFullWatchers.add(then);
	return () => {
		phoneFullWatchers.delete(then);
	};
}
/** Whether a phone's full screen is on (a slide show that ends leaves
 * the system's bars as this says). */
export const inPhoneFull = () => phoneFull;

/** The system's bars over a phone's screen hidden, or shown again. A
 * browser has no shell to ask: there only the app's bars go. */
function systemBars(hidden: boolean) {
	try {
		window.__paperwrenAndroidExtras?.immersive?.(hidden, false);
	} catch {
		// An older shell: the app's bars still go.
	}
}

/** A window (or half of one) too narrow for everything in one bar. Full
 * screen's button goes to the menu, and the page counter and the zoom
 * to a bar at the foot, as on a phone. */
const NARROW = "(max-width: 720px)";
function onNarrowChange(then: () => void) {
	const query = window.matchMedia?.(NARROW);
	query?.addEventListener("change", then);
	return () => query?.removeEventListener("change", then);
}
const narrowWindow = () => !!window.matchMedia?.(NARROW).matches;
function useNarrow() {
	const pane = useContext(PaneContext);
	const narrow = useSyncExternalStore(onNarrowChange, narrowWindow);
	return narrow || !!pane?.narrow;
}
/** Whether the page counter and the zoom are at the foot. */
export function useFootBar() {
	return useNarrow() || !isDesktop;
}

export function Shell({
	name,
	format,
	onClose,
	actions,
	pager,
	tool,
	bottom,
	find,
	onFind,
	lead,
	menu,
	view,
	viewTiles,
	pen,
	onHandOff,
	details,
	onPrint,
	hud,
	progressOf,
	chromeHidden: chromeHiddenGiven,
	children,
	active,
	pageKeys = true,
	onStep,
	turnPages = false,
	onEdge,
	pageTops,
	progress,
	side,
	sideFocus,
	paper = false,
	bookmarks,
	speech,
}: {
	name: string;
	format: FileFormat;
	onClose: () => void;
	actions?: ReactNode;
	/** Where the reader is and how large: the page counter and the zoom
	 * control. A bar at the foot on a phone and in a narrow window; part
	 * of the top bar on a wide desktop. */
	pager?: ReactNode;
	/** The controls of a tool in hand (the reading pen). They sit beside
	 * the page counter, in place of the zoom where there is no room for
	 * both, so they never lie over the document. The bars stay while it
	 * is out. */
	tool?: ReactNode;
	/** What always sits under the document (a workbook's sheet tabs). */
	bottom?: ReactNode;
	find?: ReactNode;
	/** Ctrl/Cmd+F opens the viewer's find bar, at a text when given one. */
	onFind?: (query?: string) => void;
	/** Tiles that open the "more" menu, before Print and Share. */
	lead?: (close: () => void) => ReactNode;
	/** The viewer's own entries in the "more" menu. Where the lists of
	 * the document have a panel beside it, `showSide` opens one there. */
	menu?: (close: () => void, showSide?: (id: string) => void) => ReactNode;
	/** Its entries about how the document is shown, under "View". */
	view?: (close: () => void) => ReactNode;
	/** Those of them short enough to be tiles, with the Shell's own. */
	viewTiles?: (close: () => void) => ReactNode;
	/** The reading pen, where the document can be drawn over. It is listed
	 * with the other reading aids. */
	pen?: { on: boolean; toggle: () => void };
	/** Share and Save a copy ask this first (see FileMenu). */
	onHandOff?: HandOff;
	/** What the viewer knows about the document, for Details. */
	details?: Array<[string, string]> | (() => Array<[string, string]>);
	/** Lay the document out for paper; enables Print. */
	onPrint?: PrintJob;
	/** Where `useZoom` writes the level during a gesture. */
	hud?: RefObject<HTMLDivElement>;
	/** The scroller whose reading progress the top bar shows. */
	progressOf?: RefObject<HTMLElement | null>;
	/** The viewer's own show and hide of the bars, turned over by a tap
	 * on the page. A viewer without it has no phone full screen: nothing
	 * would bring its bars back. */
	chromeHidden?: boolean;
	children: ReactNode;
	active: boolean;
	/** False when the viewer turns pages itself with Page Up / Down. */
	pageKeys?: boolean;
	/** Left and Right turn a whole page, when the page fits the width.
	 * `fromFoot`: show the page turned to from its foot (Page Up at the
	 * top of a page shown on its own). */
	onStep?: (dir: 1 | -1, fromFoot?: boolean) => void;
	/** Space, Page Up and Page Down turn a page too (`onStep`), for
	 * pages laid in a row. */
	turnPages?: boolean;
	/** Home and End (and Ctrl with them) go to the first or the last
	 * page this way, where scrolling does not reach them. */
	onEdge?: (end: boolean) => void;
	/** Where each page begins, in the scroller's positions, in order:
	 * Space and Page Up / Down stop there (`screenStop`). */
	pageTops?: () => readonly number[];
	/** How far through the document the reader is (0 to 1), where the
	 * scroll does not tell (pages shown one at a time). */
	progress?: number;
	/** Lists for the panel beside the document, where there is room for
	 * one (lib/sideRoom.ts). */
	side?: SideTab[];
	/** Open the panel at one of its lists. */
	sideFocus?: SideFocus;
	/** The document is read on paper whose colour the reader picks. */
	paper?: boolean;
	/** Places in the document can be bookmarked and gone back to. */
	bookmarks?: BookmarkSource;
	/** The document's text, to be read aloud from the place on show. */
	speech?: SpeechSource;
}) {
	const settings = useSettingsOf(
		"dim",
		"pageColor",
		"readingBars",
		"sidePanel",
		"volumeKeys",
	);
	const update = useUpdateSetting();
	const chromeHidden = chromeHiddenGiven ?? false;
	const [colorOpen, setColorOpen] = useState(false);
	const [keysOpen, setKeysOpen] = useState(false);
	const full = useSyncExternalStore(onFullscreenChange, readingFullscreen);
	const pane = useContext(PaneContext);
	const narrow = useNarrow();
	const foot = useFootBar();
	const beside = useSidePanel();
	useEffect(() => {
		if (sideFocus) update("sidePanel", true);
	}, [sideFocus, update]);
	// F for full screen and ? for the list of keys, on a keyboard (or
	// whatever keys the reader gave them).
	useEffect(() => {
		if (!active || !isDesktop) return;
		const onKey = (e: KeyboardEvent) => {
			if (!ownsKeys() || e.defaultPrevented) return;
			if (matches(e, "keys")) setKeysOpen(true);
			else if (matches(e, "fullscreen")) fullscreen();
			else return;
			e.preventDefault();
		};
		document.addEventListener("keydown", onKey);
		return () => document.removeEventListener("keydown", onKey);
	}, [active]);
	const paperColor = usePageColor();
	const pageColor = paper ? paperColor : undefined;

	// --- bookmarks ---
	const viewing = useContext(ViewerFileContext);
	const fileId =
		bookmarks && viewing && viewing.file.reopen.kind !== "memory"
			? idForReopen(viewing.file.reopen)
			: null;
	const marks = useBookmarks(
		fileId,
		fileId && viewing ? legacyIdForReopen(viewing.file.reopen) : undefined,
	);
	useWaitingBookmarks(
		fileId,
		viewing ? waitingKey(viewing.file.name, viewing.size) : undefined,
	);
	const [marksOpen, setMarksOpen] = useState(false);
	/** A tab of the side panel asked for here, not by the viewer. */
	const [ownFocus, setOwnFocus] = useState<SideFocus>();
	const showSide = (id: string) => {
		setOwnFocus({ id, at: Date.now() });
		update("sidePanel", true);
	};
	// The list is beside the document where there is room for it.
	const showMarks = () => (beside ? showSide("bookmarks") : setMarksOpen(true));
	const sourceRef = useRef(bookmarks);
	sourceRef.current = bookmarks;
	const savingBookmark = useRef(false);
	const addMark = () => {
		const place = sourceRef.current?.here();
		if (!place || !fileId) return;
		const id = `${Date.now().toString(36)}${Math.random().toString(36).slice(2, 6)}`;
		const mark = { id, ...place, at: Date.now() };
		const save = async () => {
			if (savingBookmark.current) return;
			savingBookmark.current = true;
			try {
				const undo = await marks.add(mark);
				if (!undo) {
					toast(t("This file already has 500 bookmarks"), {
						label: t("Bookmarks"),
						run: showMarks,
					});
					return;
				}
				let undoing = false;
				const restore = async () => {
					if (undoing) return;
					undoing = true;
					try {
						if (!(await undo())) toast(t("Bookmarks changed elsewhere"));
					} catch {
						storeFailed(restore);
					} finally {
						undoing = false;
					}
				};
				toast(t("Bookmark added"), { label: t("Undo"), run: restore });
			} catch {
				storeFailed(save);
			} finally {
				savingBookmark.current = false;
			}
		};
		void save();
	};
	const addRef = useRef(addMark);
	addRef.current = addMark;
	const goMark = (mark: Mark) => {
		setMarksOpen(false);
		sourceRef.current?.go(mark.position);
	};
	// Ctrl+D, as a browser bookmarks a page.
	useEffect(() => {
		if (!active || !fileId) return;
		const onKey = (e: KeyboardEvent) => {
			if (!ownsKeys() || !matches(e, "bookmark")) return;
			e.preventDefault();
			addRef.current();
		};
		document.addEventListener("keydown", onKey);
		return () => document.removeEventListener("keydown", onKey);
	}, [active, fileId]);

	// --- read aloud ---
	const [voiced, setVoiced] = useState(() => canSpeak());
	useEffect(() => {
		// The list of voices can arrive a moment after the page.
		if (!voiced) canSpeak(() => setVoiced(canSpeak()));
	}, [voiced]);
	const [reading, setReading] = useState(false);
	useEffect(() => {
		if (!active) setReading(false);
	}, [active]);
	const canRead = !!speech && voiced;
	useEffect(() => {
		if (!active || !canRead) return;
		// Ctrl+Shift+U, as in Edge.
		const onKey = (e: KeyboardEvent) => {
			if (!ownsKeys() || !matches(e, "readAloud")) return;
			e.preventDefault();
			setReading((r) => !r);
		};
		document.addEventListener("keydown", onKey);
		return () => document.removeEventListener("keydown", onKey);
	}, [active, canRead]);

	// --- reading on a phone: dimmer, scrolling by itself, the volume
	// keys, the bars out of the way ---
	const [dimOpen, setDimOpen] = useState(false);
	const [aidsOpen, setAidsOpen] = useState(false);
	const [scrolling, setScrolling] = useState(false);
	const canScroll = !!progressOf && !turnPages;
	useEffect(() => {
		if (!active || !canScroll) setScrolling(false);
	}, [active, canScroll]);
	// One at a time: reading aloud keeps its own place on the page.
	useEffect(() => {
		if (reading) setScrolling(false);
	}, [reading]);
	useEffect(() => {
		if (scrolling) setReading(false);
	}, [scrolling]);
	/** One of them is on, with its buttons in the bar (in `slot`). */
	const running = active && (scrolling || (reading && !!speech));
	const [slot, setSlot] = useState<HTMLElement | null>(null);
	const stepRef = useRef(onStep);
	stepRef.current = onStep;
	const finding = !!find;
	const canTurn = !!onStep && active && !reading && !finding && !tool;
	useEffect(() => {
		const bridge = window.__paperwrenAndroidExtras;
		if (!canTurn || !settings.volumeKeys || !bridge?.volumeKeys) return;
		const enabled = () => !document.hidden && ownsKeys() && !!stepRef.current;
		const sync = () => bridge.volumeKeys?.(enabled());
		window.__paperwrenVolumeKey = (dir) => {
			if (enabled()) stepRef.current?.(dir < 0 ? -1 : 1);
		};
		const stop = watchModals(sync);
		document.addEventListener("visibilitychange", sync);
		sync();
		return () => {
			stop();
			document.removeEventListener("visibilitychange", sync);
			bridge.volumeKeys?.(false);
			window.__paperwrenVolumeKey = undefined;
		};
	}, [canTurn, settings.volumeKeys]);
	// What the bars do while reading (Settings, "Bars while reading"):
	// stay; go as the reader scrolls on and come back as they scroll
	// back or tap; or go as they scroll on and come back only for a tap.
	// A computer keeps them.
	const barMode =
		isDesktop || chromeHiddenGiven === undefined
			? "always"
			: settings.readingBars;
	// Only where a tap can bring the bars back: a spreadsheet opened in
	// a session in full screen keeps its bars.
	const canFull = !isDesktop && chromeHiddenGiven !== undefined;
	const immersed =
		useSyncExternalStore(onPhoneFullChange, inPhoneFull) && canFull;
	// The viewer's tap turns its own switch over: a tap while the bars
	// went by themselves must bring them back, so then the switch reads
	// the other way round.
	const [autoHidden, setAutoHidden] = useState(false);
	const [tapShows, setTapShows] = useState(false);
	const autoHiddenRef = useRef(autoHidden);
	autoHiddenRef.current = autoHidden;
	const chromeHiddenRef = useRef(chromeHidden);
	chromeHiddenRef.current = chromeHidden;
	useEffect(() => {
		if (!autoHiddenRef.current) return;
		setTapShows(chromeHidden);
		setAutoHidden(false);
	}, [chromeHidden]);
	useEffect(() => {
		const el = progressOf?.current;
		// While the document is moved by itself the bars come and go with a
		// tap alone: its own scrolling would take the buttons away.
		if (barMode === "always" || immersed || !el || !active || running) return;
		const comeBack = barMode === "scroll";
		let last = el.scrollTop;
		let width = el.clientWidth;
		const onScroll = () => {
			const y = el.scrollTop;
			// The panel came or went, or the screen was turned: the page moved
			// to hold its place, not the reader.
			if (el.clientWidth !== width) {
				width = el.clientWidth;
				last = y;
			} else if (y - last > 24) {
				setAutoHidden(true);
				last = y;
			} else if (last - y > 48) {
				// Shown only on a tap: scrolling back leaves them gone.
				if (comeBack) setAutoHidden(false);
				last = y;
			}
		};
		el.addEventListener("scroll", onScroll, { passive: true });
		return () => el.removeEventListener("scroll", onScroll);
	}, [progressOf, barMode, immersed, active, running]);
	// In full screen the bars are gone until a tap turns the viewer's
	// switch over, and back after the next: they show while it reads the
	// other way from where it was on the way in. On the way out they show.
	const [fullFrom, setFullFrom] = useState(chromeHidden);
	const wasImmersed = useRef(immersed);
	useLayoutEffect(() => {
		if (wasImmersed.current === immersed) return;
		wasImmersed.current = immersed;
		if (immersed) setFullFrom(chromeHiddenRef.current);
		else {
			setTapShows(chromeHiddenRef.current);
			setAutoHidden(false);
		}
	}, [immersed]);
	const fullHere = immersed && active;
	useEffect(() => {
		if (!fullHere) return;
		systemBars(true);
		// Leaving the document, or another screen over it, gives the
		// system its bars back; coming back to it takes them again.
		return () => systemBars(false);
	}, [fullHere]);
	// Back leaves full screen before it closes the document.
	useBackClose("phone-fullscreen", fullHere, () => setPhoneFull(false));
	const togglePhoneFull = () => {
		if (!phoneFull) toast(t("Tap the page to show the bars"));
		setPhoneFull(!phoneFull);
	};
	// Bars that go while reading float over the document and slide away,
	// so the document keeps its size and nothing is laid out again as
	// they move (#82). Its scroller keeps room for them, as padding of
	// --bars-top and --bars-bottom, so the first and the last lines are
	// not under them while they show. Bars that are always shown stay
	// in the layout as they were: a tap that hides them gives the
	// document their room.
	const floating =
		!isDesktop && canScroll && (barMode !== "always" || immersed);
	const topBar = useRef<HTMLElement>(null);
	const footBar = useRef<HTMLElement>(null);
	const footed = !!(bottom || ((pager || running) && foot));
	// biome-ignore lint/correctness/useExhaustiveDependencies: watched again when the bottom bar comes or goes
	useLayoutEffect(() => {
		const root = shell.current;
		if (!root || !floating) return;
		const room = () => {
			// Sideways the scrubber clears the floating rail at the side.
			const rail =
				getComputedStyle(root).getPropertyValue("--rail").trim() === "1";
			const top = topBar.current?.offsetHeight ?? 0;
			const bottom = rail ? 0 : (footBar.current?.offsetHeight ?? 0);
			const width = rail ? (footBar.current?.offsetWidth ?? 0) : 0;
			root.style.setProperty("--bars-top", `${top}px`);
			root.style.setProperty("--bars-bottom", `${bottom}px`);
			root.style.setProperty("--rail-width", `${width}px`);
		};
		room();
		// The find bar opens inside the top one and makes it taller.
		const watch =
			typeof ResizeObserver === "function" ? new ResizeObserver(room) : null;
		for (const bar of [topBar.current, footBar.current])
			if (bar) watch?.observe(bar);
		return () => {
			watch?.disconnect();
			root.style.removeProperty("--bars-top");
			root.style.removeProperty("--bars-bottom");
			root.style.removeProperty("--rail-width");
		};
	}, [floating, footed]);

	const goFull = isDesktop
		? narrow
			? { on: full, toggle: fullscreen }
			: null
		: canFull
			? { on: immersed, toggle: togglePhoneFull }
			: null;
	const dimmed =
		settings.dim > 0
			? t("{n}% darker", { n: Math.round((settings.dim / MAX_DIM) * 100) })
			: undefined;
	/** What few people use, behind one tile so the menu stays short. */
	const aids = (
		<>
			{pen && (
				<SheetItem
					icon={<LineSquiggle size={20} />}
					hint={t("Ink fades and is never saved")}
					checked={pen.on}
					onClick={() => {
						setAidsOpen(false);
						pen.toggle();
					}}
					testId="pdf-reading-pen"
				>
					{t("Reading pen")}
				</SheetItem>
			)}
			{canScroll && (
				<SheetItem
					icon={<ScrollText size={20} />}
					checked={scrolling}
					onClick={() => {
						setAidsOpen(false);
						setScrolling((on) => !on);
					}}
					testId="auto-scroll-start"
				>
					{t("Scroll by itself")}
				</SheetItem>
			)}
			<SheetItem
				icon={<SunDim size={20} />}
				hint={dimmed}
				checked={settings.dim > 0}
				onClick={() => {
					setAidsOpen(false);
					setDimOpen(true);
				}}
				testId="dim"
			>
				{t("Dim the screen")}
			</SheetItem>
		</>
	);
	const fileMenu = (close: () => void) => (
		<>
			{menu?.(close, beside && !isDesktop ? showSide : undefined)}
			<SheetHeading>{t("View")}</SheetHeading>
			{view?.(close)}
			{paper && (
				<SheetItem
					icon={<SwatchBook size={20} />}
					hint={t(PAGE_COLOR_NAMES[settings.pageColor])}
					onClick={() => {
						close();
						setColorOpen(true);
					}}
					testId="page-color"
				>
					{t("Page colour")}
				</SheetItem>
			)}
			<SheetTiles>
				{viewTiles?.(close)}
				{fileId && (
					<>
						<SheetTile
							icon={<Bookmark size={20} />}
							onClick={() => {
								close();
								showMarks();
							}}
							testId="bookmarks"
						>
							{marks.list.length
								? `${t("Bookmarks")} (${marks.list.length})`
								: t("Bookmarks")}
						</SheetTile>
						<SheetTile
							icon={<BookmarkPlus size={20} />}
							hint={isDesktop ? hintFor("bookmark") : undefined}
							onClick={() => {
								close();
								addMark();
							}}
							testId="bookmark-add"
						>
							{t("Add bookmark")}
						</SheetTile>
					</>
				)}
				{canRead && (
					<SheetTile
						icon={<Volume2 size={20} />}
						hint={isDesktop ? hintFor("readAloud") : undefined}
						checked={reading}
						onClick={() => {
							close();
							setReading((r) => !r);
						}}
						testId="read-aloud-start"
					>
						{t("Read aloud")}
					</SheetTile>
				)}
				{pen || canScroll ? (
					<SheetTile
						icon={<Glasses size={20} />}
						hint={[
							pen && t("Reading pen"),
							canScroll && t("Scroll by itself"),
							t("Dim the screen"),
						]
							.filter(Boolean)
							.join(" · ")}
						checked={pen?.on || scrolling || settings.dim > 0 || undefined}
						onClick={() => {
							close();
							setAidsOpen(true);
						}}
						testId="reading-aids"
					>
						{t("Reading aids")}
					</SheetTile>
				) : (
					<SheetTile
						icon={<SunDim size={20} />}
						hint={dimmed}
						checked={settings.dim > 0}
						onClick={() => {
							close();
							setDimOpen(true);
						}}
						testId="dim"
					>
						{t("Dim the screen")}
					</SheetTile>
				)}
				{goFull && (
					<SheetTile
						icon={goFull.on ? <Minimize size={20} /> : <Maximize size={20} />}
						hint={isDesktop ? FULLSCREEN_KEYS : undefined}
						checked={goFull.on}
						onClick={() => {
							close();
							goFull.toggle();
						}}
						testId="file-fullscreen"
					>
						{goFull.on ? t("Leave full screen") : t("Full screen")}
					</SheetTile>
				)}
			</SheetTiles>
		</>
	);

	// The window is named after the document, as in every desktop reader.
	useEffect(() => {
		if (!active) return;
		backend.setTitle(`${name} - Paperwren`);
		return () => backend.setTitle("Paperwren");
	}, [active, name]);

	// The button that opened the document (on Home, now underneath) lets
	// go of the keyboard, so the keys below reach the document.
	const shell = useRef<HTMLDivElement>(null);
	const main = useRef<HTMLDivElement>(null);
	useDarkPagesOffer(main, paper && active && !!onPrint);
	useEffect(() => {
		const held = document.activeElement;
		// Loading can finish after a menu has already taken the keyboard.
		if (
			active &&
			ownsKeys() &&
			held instanceof HTMLElement &&
			!shell.current?.contains(held)
		)
			held.blur();
	}, [active]);

	// G goes to a page: the page number in the bar takes the keyboard,
	// to type one and press Enter.
	useEffect(() => {
		if (!active || !isDesktop) return;
		const onKey = (e: KeyboardEvent) => {
			if (!ownsKeys() || e.defaultPrevented || !matches(e, "goToPage")) return;
			const field =
				shell.current?.querySelector<HTMLInputElement>("[data-page-field]");
			if (!field) return;
			e.preventDefault();
			field.focus();
		};
		document.addEventListener("keydown", onKey);
		return () => document.removeEventListener("keydown", onKey);
	}, [active]);

	// The keyboard scrolls the document from the moment it opens, without
	// a click into it first: Space, Page Up / Down, Home, End, the arrows.
	const turnRef = useRef(turnPages);
	turnRef.current = turnPages;
	const edgeRef = useRef(onEdge);
	edgeRef.current = onEdge;
	const stopsRef = useRef(pageTops);
	stopsRef.current = pageTops;
	useEffect(() => {
		if (!active) return;
		const onKey = (e: KeyboardEvent) => {
			if (e.defaultPrevented || !ownsKeys()) return;
			// The next or the previous page, by whatever keys the reader gave
			// them (an arrow, or a Mac's ⌘] that a trackpad swipe sends).
			const step = matches(e, "nextPage") ? 1 : matches(e, "prevPage") ? -1 : 0;
			if (e.altKey && !step) return;
			// Only when nothing else wants the keys: a field does. A button in
			// the bars that was just clicked does not.
			const at = document.activeElement;
			const onBar =
				at instanceof HTMLElement &&
				!!at.closest("header, footer") &&
				!at.matches("input, textarea, select");
			const el = progressOf?.current ?? null;
			// A click on the page leaves the keyboard on it (pdf.js's text
			// layer takes the focus): the keys still turn and scroll, unless
			// a field, a button or a link in the page has them.
			const inPage =
				at instanceof HTMLElement &&
				!!el?.contains(at) &&
				!at.closest(
					'input, textarea, select, button, a[href], [contenteditable]:not([contenteditable="false"])',
				);
			if (at && at !== document.body && !onBar && !inPage) return;

			if (step && !e.key.startsWith("Arrow") && stepRef.current) {
				stepRef.current(step);
				e.preventDefault();
				return;
			}
			if (e.ctrlKey || e.metaKey) {
				// Ctrl+Home and Ctrl+End: the first and the last page. A Mac's
				// keyboard has neither key: there it is ⌘↑ and ⌘↓.
				const end =
					e.key === "End" || (e.metaKey && e.key === "ArrowDown")
						? true
						: e.key === "Home" || (e.metaKey && e.key === "ArrowUp")
							? false
							: null;
				if (!el || end === null || (e.ctrlKey && e.metaKey)) return;
				if (edgeRef.current) edgeRef.current(end);
				else toEnd(el, end);
				e.preventDefault();
				return;
			}
			const turn =
				step !== 0
					? step
					: turnRef.current && e.key === "PageDown"
						? 1
						: turnRef.current && e.key === "PageUp"
							? -1
							: turnRef.current && e.key === " " && !onBar
								? e.shiftKey
									? -1
									: 1
								: 0;
			if (turn && stepRef.current) {
				const arrow = e.key.startsWith("Arrow");
				// Sideways keys pan a page wider than the screen instead
				// (pages in a row turn whatever their size).
				const pans = el && !across(el) && el.scrollWidth > el.clientWidth + 1;
				if (pans && arrow) return;
				// A page shown on its own but taller than the screen (zoomed
				// in) is read to its foot before the next is turned to, and
				// the previous one is shown from its foot.
				if (!arrow && el && el.scrollHeight > el.clientHeight + 8) {
					const room =
						turn > 0
							? el.scrollHeight - el.clientHeight - el.scrollTop
							: el.scrollTop;
					if (room > 1) {
						el.scrollTop += turn * Math.min(room, el.clientHeight * 0.9);
						e.preventDefault();
						return;
					}
					stepRef.current(turn, turn < 0);
				} else stepRef.current(turn);
				e.preventDefault();
				return;
			}
			if (!el) return;
			// Space, Page Up and Page Down: a screen on, stopping at the top
			// of the next page where the viewer says where pages begin.
			const screen =
				e.key === "PageDown"
					? 1
					: e.key === "PageUp"
						? -1
						: e.key === " "
							? e.shiftKey
								? -1
								: 1
							: 0;
			const keyed = screen !== 0 && (e.key === " " ? !onBar : pageKeys);
			if (keyed) {
				const tops = stopsRef.current?.() ?? [];
				el.scrollTop = screenStop(
					el.scrollTop,
					el.clientHeight,
					screen as 1 | -1,
					tops,
				);
			} else if (e.key === "ArrowDown") el.scrollTop += 48;
			else if (e.key === "ArrowUp") el.scrollTop -= 48;
			else if (e.key === "Home" || e.key === "End") {
				const end = e.key === "End";
				if (edgeRef.current) edgeRef.current(end);
				else toEnd(el, end);
			} else return;
			e.preventDefault();
		};
		document.addEventListener("keydown", onKey);
		return () => document.removeEventListener("keydown", onKey);
	}, [active, progressOf, pageKeys]);

	const findRef = useRef(onFind);
	findRef.current = onFind;
	useEffect(() => {
		if (!active) return;
		const onKey = (e: KeyboardEvent) => {
			// ⌃⌘F is a Mac's full screen (App), not a ⌘F.
			if (!ownsKeys() || (e.ctrlKey && e.metaKey)) return;
			const mod = (e.ctrlKey || e.metaKey) && !e.altKey;
			const key = e.key.toLowerCase();
			if (matches(e, "find")) {
				if (!findRef.current) return;
				e.preventDefault();
				findRef.current();
			} else if (!finding && (e.key === "F3" || (mod && key === "g"))) {
				// "Find next" with no search yet opens one (the find bar takes
				// these keys itself once it is open).
				if (!findRef.current) return;
				e.preventDefault();
				findRef.current();
			} else if (isDesktop && mod && key === "a" && !e.defaultPrevented) {
				// Select the document, not the app around it.
				const at = document.activeElement;
				if (at instanceof HTMLElement && at.matches("input, textarea")) return;
				if (!main.current) return;
				e.preventDefault();
				window.getSelection()?.selectAllChildren(main.current);
			}
		};
		// The right-click menu on a selection asks for these two.
		const onAsk = (e: Event) => {
			const text = (e as CustomEvent<string>).detail;
			if (typeof text === "string") findRef.current?.(text);
		};
		const onSelectAll = () => {
			if (main.current) window.getSelection()?.selectAllChildren(main.current);
		};
		document.addEventListener("keydown", onKey);
		window.addEventListener(FIND_EVENT, onAsk);
		window.addEventListener(SELECT_ALL_EVENT, onSelectAll);
		return () => {
			document.removeEventListener("keydown", onKey);
			window.removeEventListener(FIND_EVENT, onAsk);
			window.removeEventListener(SELECT_ALL_EVENT, onSelectAll);
		};
	}, [active, finding]);

	const barsHidden =
		!finding &&
		!tool &&
		(immersed
			? chromeHidden === fullFrom
			: chromeHidden !== tapShows || autoHidden);
	useEffect(() => {
		if (!fullHere || !barsHidden) return;
		const refresh = () => {
			window.__paperwrenAndroidExtras?.refreshImmersive?.();
		};
		refresh();
		window.addEventListener("resize", refresh);
		const orientation = screen.orientation;
		orientation?.addEventListener("change", refresh);
		return () => {
			window.removeEventListener("resize", refresh);
			orientation?.removeEventListener("change", refresh);
		};
	}, [fullHere, barsHidden]);
	const showBars = useCallback(() => {
		if (immersed) setFullFrom(!chromeHiddenRef.current);
		else {
			setAutoHidden(false);
			setTapShows(chromeHiddenRef.current);
		}
	}, [immersed]);
	const showBarsRef = useRef(showBars);
	showBarsRef.current = showBars;
	useEffect(() => {
		if (running) showBarsRef.current();
	}, [running]);
	useEffect(() => {
		if (!active || !barsHidden) return;
		const onKey = (e: KeyboardEvent) => {
			if (e.key !== "Escape" || e.defaultPrevented || !ownsKeys()) return;
			e.preventDefault();
			showBars();
		};
		document.addEventListener("keydown", onKey);
		return () => document.removeEventListener("keydown", onKey);
	}, [active, barsHidden, showBars]);
	const tabs = beside
		? [
				...(side ?? []),
				...(fileId
					? [
							{
								id: "bookmarks",
								label: t("Bookmarks"),
								icon: <Bookmark size={16} />,
								content: (
									<BookmarkList
										list={marks.list}
										recover={marks.recover}
										onAdd={addMark}
										onPick={goMark}
										onRemove={(mark) => marks.remove(mark.id)}
										compact
									/>
								),
							},
						]
					: []),
			]
		: [];
	const shown = onShow(active, pane);
	// A message on a desktop comes up over the bar at the foot, not on it.
	useLayoutEffect(() => {
		const height = footBar.current?.offsetHeight;
		if (!isDesktop || !footed || !shown || !height) return;
		const root = document.documentElement;
		root.style.setProperty("--toast-bottom", `${height + 12}px`);
		return () => {
			root.style.removeProperty("--toast-bottom");
		};
	}, [footed, shown]);
	/** Where the buttons of Read aloud and Scroll by itself are drawn: the
	 * reading itself stays put when the bar moves (a window made narrow). */
	const controls = running && <div ref={setSlot} className={s.controls} />;
	const sideOpen = settings.sidePanel && tabs.length > 0;
	// The tab picked in the panel's own head. Kept here and not in the
	// panel: a tablet turned upright has no room for the panel, and turned
	// back it shows the same list.
	const [picked, setPicked] = useState<SideFocus>();
	const sideKept = settings.sidePanel && shown;
	useEffect(() => {
		if (!sideKept) setPicked(undefined);
	}, [sideKept]);
	// In a narrow window it is at the start of the bar at the foot: the
	// panel goes with the pages, and the top bar keeps room for the name.
	// A tablet with room for the panel has room for it at the top.
	const toggleAtFoot = isDesktop && !!pager && foot;
	const sideToggle = tabs.length > 0 && (
		<IconButton
			label={sideOpen ? t("Hide side panel") : t("Show side panel")}
			active={sideOpen}
			onClick={() => update("sidePanel", !settings.sidePanel)}
			data-testid="side-toggle"
		>
			<PanelLeft size={18} className="pw-flip" />
		</IconButton>
	);

	return (
		<ShellActiveContext.Provider value={active}>
			<div
				ref={shell}
				className={s.shell}
				data-testid="viewer"
				data-floating={floating ? "" : undefined}
				data-immersed={immersed ? "" : undefined}
				// A tab not on show keeps its size, its place and its drawn
				// pages: hidden, not taken out of the layout, so showing it
				// again redraws nothing and replays no entrance (#84). Side by
				// side, the half without the keyboard is still shown.
				data-away={shown ? undefined : ""}
				{...inert(!shown)}
			>
				{barsHidden && (
					<button
						type="button"
						className={`${s.revealBars} ${autoHidden ? "" : s.revealOnFocus}`}
						onClick={showBars}
						data-testid="show-bars"
					>
						<ChevronDown size={18} aria-hidden="true" />
						<span className="visually-hidden">{t("Show bars")}</span>
					</button>
				)}
				<header
					ref={topBar}
					className={`${s.top} ${barsHidden ? s.hiddenTop : ""} ${finding ? s.pinned : ""}`}
					{...inert(barsHidden)}
				>
					{/* The bar is the window's title bar where the app draws its own
					 * frame: a press on it (not on a button) moves the window. */}
					<div className={s.row} data-tauri-drag-region="deep">
						<IconButton
							label={t("Back")}
							shortcut={hintFor("close")}
							onClick={onClose}
							data-testid="viewer-back"
						>
							<ArrowLeft size={isDesktop ? 20 : 22} className="pw-flip" />
						</IconButton>
						<Title name={name} format={format} />
						{(pager || running) && !foot && (
							<div
								className={s.tools}
								data-tool={tool || running ? "" : undefined}
							>
								{pager}
								{tool}
								{controls}
							</div>
						)}
						{!toggleAtFoot && sideToggle}
						{actions}
						{isDesktop && !narrow && (
							<IconButton
								label={full ? t("Leave full screen") : t("Full screen")}
								shortcut={hintFor("fullscreen")}
								active={full}
								onClick={fullscreen}
								data-testid="viewer-fullscreen"
							>
								{full ? <Minimize size={18} /> : <Maximize size={18} />}
							</IconButton>
						)}
						<FileMenu
							lead={lead}
							extra={fileMenu}
							details={details}
							onPrint={onPrint}
							onHandOff={onHandOff}
							active={active}
						/>
					</div>
					{find}
					{progressOf && <Progress of={progressOf} value={progress} />}
				</header>
				<div className={s.body} data-testid="viewer-body">
					{sideOpen && shown && (
						<SidePanel
							tabs={tabs}
							focus={latest(sideFocus, ownFocus, picked)}
							onPick={(id) => setPicked({ id, at: Date.now() })}
							onClose={() => update("sidePanel", false)}
						/>
					)}
					<div
						ref={main}
						className={s.main}
						dir="ltr"
						data-page-color={pageColor}
					>
						{children}
						{settings.dim > 0 && (
							<div
								className={s.dim}
								style={{ opacity: settings.dim }}
								aria-hidden="true"
								data-testid="dim-layer"
							/>
						)}
						{running && scrolling && progressOf && (
							<AutoScroll
								of={progressOf}
								bar={slot}
								held={finding}
								onClose={() => setScrolling(false)}
							/>
						)}
						{running && reading && speech && (
							<Suspense fallback={null}>
								<ReadAloud
									source={speech}
									bar={slot}
									active={active}
									onClose={() => setReading(false)}
								/>
							</Suspense>
						)}
						{hud && (
							<div
								ref={hud}
								className={s.hud}
								dir={uiDir()}
								aria-hidden="true"
							/>
						)}
					</div>
				</div>
				{paper && (
					<PageColorSheet
						open={colorOpen}
						onClose={() => setColorOpen(false)}
					/>
				)}
				<Sheet
					open={keysOpen}
					title={t("Keyboard shortcuts")}
					onClose={() => setKeysOpen(false)}
					wide
					testId="keys-sheet"
				>
					<Suspense fallback={null}>{keysOpen && <ShortcutList />}</Suspense>
				</Sheet>
				<Sheet
					open={aidsOpen}
					title={t("Reading aids")}
					onClose={() => setAidsOpen(false)}
					testId="reading-aids-menu"
				>
					{aidsOpen && aids}
				</Sheet>
				<DimSheet open={dimOpen} onClose={() => setDimOpen(false)} />
				{fileId && (
					<Sheet
						open={marksOpen}
						title={t("Bookmarks")}
						onClose={() => setMarksOpen(false)}
						wide
						testId="bookmark-list"
					>
						{marksOpen && (
							<BookmarkList
								list={marks.list}
								recover={marks.recover}
								onAdd={addMark}
								onPick={goMark}
								onRemove={(mark) => marks.remove(mark.id)}
							/>
						)}
					</Sheet>
				)}
				{footed && (
					<footer
						ref={footBar}
						className={`${s.bottom} ${barsHidden ? s.hiddenBottom : ""}`}
						data-running={running ? "" : undefined}
						{...inert(barsHidden)}
					>
						{bottom}
						{(pager || running) && foot && (
							<div
								className={s.pager}
								data-tool={tool || running ? "" : undefined}
							>
								{toggleAtFoot && sideToggle}
								{pager}
								{tool}
								{controls}
							</div>
						)}
					</footer>
				)}
			</div>
		</ShellActiveContext.Provider>
	);
}

/** A zoom level offered by name in the zoom menu. */
export interface ZoomPreset {
	label: string;
	run: () => void;
	on?: boolean;
}

/** Percentages for a zoom menu. `scale` is the size on screen now,
 * `to` takes the size wanted (1 = 100%). */
export function percentPresets(
	levels: number[],
	scale: number,
	to: (scale: number) => void,
): ZoomPreset[] {
	return levels.map((level) => ({
		label: `${level}%`,
		run: () => to(level / 100),
		on: Math.abs(scale * 100 - level) < 0.5,
	}));
}

/** The one zoom control every viewer shares: out, the current level
 * (tap it to go back to the natural fit), in. On a desktop the level
 * opens a menu of sizes instead. */
export function ZoomControl({
	label,
	onOut,
	onIn,
	onReset,
	resetLabel = t("Reset zoom"),
	presets,
	testId,
}: {
	label: string;
	onOut: () => void;
	onIn: () => void;
	onReset: () => void;
	resetLabel?: string;
	presets?: ZoomPreset[];
	testId: string;
}) {
	const [open, setOpen] = useState(false);
	const menu = isDesktop && !!presets?.length;
	const action = menu ? t("Zoom") : resetLabel;
	// The two longest labels: letters are not all as wide, so the longer
	// of two is very nearly always the widest.
	const sizes = [
		...new Set([label, "888%", ...(presets ?? []).map((p) => p.label)]),
	]
		.sort((a, b) => b.length - a.length)
		.concat("");
	return (
		<div className={s.zoom}>
			<IconButton
				label={t("Zoom out")}
				shortcut={hintFor("zoomOut")}
				onClick={onOut}
				data-testid={`${testId}-zoom-out`}
			>
				<Minus size={18} />
			</IconButton>
			<button
				type="button"
				className={s.zoomValue}
				onClick={menu ? () => setOpen(true) : onReset}
				aria-label={label === action ? label : `${label}. ${action}`}
				title={action}
				aria-haspopup={menu ? "menu" : undefined}
				data-testid={`${testId}-scale`}
				// As wide as the longest things it can say (drawn unseen by the
				// stylesheet), so the bar does not shift when "Whole page"
				// becomes "137%" under a zoom.
				data-size={sizes[0]}
				data-size2={sizes[1]}
			>
				<span className={s.zoomNow}>{label}</span>
			</button>
			<IconButton
				label={t("Zoom in")}
				shortcut={hintFor("zoomIn")}
				onClick={onIn}
				data-testid={`${testId}-zoom-in`}
			>
				<Plus size={18} />
			</IconButton>
			{menu && (
				<Sheet
					open={open}
					title={t("Zoom")}
					onClose={() => setOpen(false)}
					testId={`${testId}-zoom-menu`}
				>
					{open &&
						presets?.map((preset) => (
							<SheetItem
								key={preset.label}
								checked={preset.on}
								onClick={() => {
									setOpen(false);
									preset.run();
								}}
							>
								{preset.label}
							</SheetItem>
						))}
				</Sheet>
			)}
		</div>
	);
}

export interface FindState {
	query: string;
	total: number;
	limited?: boolean;
	current: number; // 0-based, -1 when none
	busy?: boolean;
}

export function FindBar({
	state,
	onQuery,
	onStep,
	onClose,
	options,
	onOptions,
	onList,
	note,
	active,
}: {
	state: FindState;
	onQuery: (q: string) => void;
	onStep: (dir: 1 | -1) => void;
	onClose: () => void;
	/** Match case, whole words: offered when they can be changed. */
	options?: FindOptions;
	onOptions?: (options: FindOptions) => void;
	/** Show every result together. */
	onList?: () => void;
	/** What the search could not look at, said under the bar. */
	note?: ReactNode;
	/** False while this viewer is behind another tab or screen. */
	active?: boolean;
}) {
	const shellActive = useContext(ShellActiveContext);
	const isActive = active ?? shellActive;
	// On a phone the bar stands where the document's name was: Back puts
	// the name back, not the document away.
	const phoneClose = useBackClose("find", isActive && !isDesktop, onClose);
	const close = isDesktop ? onClose : phoneClose;
	const input = useRef<HTMLInputElement>(null);
	const bar = useRef<HTMLDivElement>(null);
	// What had the focus before the bar took it: closing gives it back.
	const opener = useRef<Element | null>(null);
	// biome-ignore lint/correctness/useExhaustiveDependencies: focus only when the bar first opens
	useEffect(() => {
		if (!isActive) return;
		// (A second run, as React's strict mode does, finds the field.)
		if (!bar.current?.contains(document.activeElement))
			opener.current = document.activeElement;
		input.current?.focus();
		input.current?.select();
	}, []);
	// Closing the bar (Esc or its Close button) removes the element that had
	// the focus, which left it on the page body: the next Tab started from
	// the top of the window. Give it back to what opened the bar, else to
	// the viewer's Find button. Read while the bar is still on screen; move
	// the focus once it has gone.
	const giveBack = useRef<HTMLElement[]>([]);
	useLayoutEffect(() => {
		const root = bar.current;
		return () => {
			giveBack.current = [];
			const at = document.activeElement;
			// The focus went somewhere else on purpose: leave it there.
			if (!root || (at && at !== document.body && !root.contains(at))) return;
			const before = opener.current;
			const button = root.parentElement?.querySelector<HTMLElement>(
				'button[data-testid$="-find"]',
			);
			for (const el of [before, button])
				if (el instanceof HTMLElement && el !== document.body)
					giveBack.current.push(el);
		};
	}, []);
	useEffect(
		() => () => {
			const at = document.activeElement;
			if (at && at !== document.body) return;
			const to = giveBack.current.find(
				(el) => el.isConnected && !el.closest("[inert]"),
			);
			to?.focus({ preventScroll: true });
		},
		[],
	);

	// While the bar is open its keys work from anywhere in the window:
	// Escape closes it, F3 and Ctrl+G step through the matches, Ctrl+F
	// goes back to the field.
	const stepRef = useRef(onStep);
	stepRef.current = onStep;
	const closeRef = useRef(close);
	closeRef.current = close;
	useEffect(() => {
		if (!isActive) return;
		const onKey = (e: KeyboardEvent) => {
			if (!ownsKeys() || e.defaultPrevented) return;
			if (e.ctrlKey && e.metaKey) return;
			const mod = (e.ctrlKey || e.metaKey) && !e.altKey;
			const key = e.key.toLowerCase();
			if (e.key === "Escape") closeRef.current();
			else if (e.key === "F3" || (mod && key === "g"))
				stepRef.current(e.shiftKey ? -1 : 1);
			else if (matches(e, "find")) {
				input.current?.focus();
				input.current?.select();
			} else return;
			e.preventDefault();
		};
		document.addEventListener("keydown", onKey);
		return () => document.removeEventListener("keydown", onKey);
	}, [isActive]);

	const label = state.busy
		? "…"
		: state.query
			? state.total
				? state.limited
					? t("{n} of {total}+", { n: state.current + 1, total: state.total })
					: t("{n} of {total}", { n: state.current + 1, total: state.total })
				: t("No results")
			: "";
	const row = (
		<div
			ref={bar}
			className={s.find}
			// biome-ignore lint/a11y/useSemanticElements: <search> is not yet in the React DOM typings
			role="search"
			data-empty={state.query ? undefined : ""}
		>
			<input
				ref={input}
				type="search"
				spellCheck={false}
				autoComplete="off"
				placeholder={t("Find in document")}
				value={state.query}
				onChange={(e) => onQuery(e.target.value)}
				onKeyDown={(e) => {
					if (e.key === "Enter") onStep(e.shiftKey ? -1 : 1);
				}}
				aria-label={t("Find in document")}
				data-testid="find-input"
			/>
			{onList ? (
				<button
					type="button"
					className={s.findCount}
					aria-live="polite"
					aria-label={
						state.total > 0 && !state.busy
							? `${label}. ${t("All results")}`
							: undefined
					}
					disabled={!state.total || !!state.busy}
					style={
						!state.total || state.busy
							? {
									color: "var(--text-3)",
									textDecoration: "none",
									cursor: "default",
								}
							: undefined
					}
					onClick={onList}
					data-testid="find-count"
				>
					{label}
				</button>
			) : (
				<span
					className={s.findCount}
					aria-live="polite"
					data-testid="find-count"
				>
					{label}
				</span>
			)}
			{options && onOptions && (
				<>
					<button
						type="button"
						className={s.findOption}
						aria-pressed={options.matchCase}
						title={t("Match case")}
						aria-label={t("Match case")}
						onClick={() =>
							onOptions({ ...options, matchCase: !options.matchCase })
						}
						data-testid="find-case"
					>
						Aa
					</button>
					<button
						type="button"
						className={s.findOption}
						aria-pressed={options.wholeWords}
						title={t("Whole words")}
						aria-label={t("Whole words")}
						onClick={() =>
							onOptions({ ...options, wholeWords: !options.wholeWords })
						}
						data-testid="find-words"
					>
						“ab”
					</button>
				</>
			)}
			{onList && (
				<IconButton
					label={t("All results")}
					className={`${s.findStep} ${s.findAll}`}
					disabled={!state.total}
					onClick={onList}
					data-testid="find-list"
				>
					<ListChecks size={18} />
				</IconButton>
			)}
			<IconButton
				label={t("Previous match")}
				className={s.findStep}
				shortcut={isMac ? "Ctrl+Shift+G" : "Shift+F3"}
				disabled={!state.total}
				onClick={() => onStep(-1)}
			>
				<ChevronUp size={20} />
			</IconButton>
			<IconButton
				label={t("Next match")}
				className={s.findStep}
				shortcut={isMac ? "Ctrl+G" : "F3"}
				disabled={!state.total}
				onClick={() => onStep(1)}
				data-testid="find-next"
			>
				<ChevronDown size={20} />
			</IconButton>
			<IconButton
				label={t("Close find")}
				className={s.findClose}
				shortcut="Esc"
				onClick={close}
			>
				<X size={20} />
			</IconButton>
		</div>
	);
	return (
		<>
			{row}
			{/* There from the start, so its words are read out as they come. */}
			{note !== undefined && (
				<output className={s.findNote} data-testid="find-note">
					{note}
				</output>
			)}
		</>
	);
}
