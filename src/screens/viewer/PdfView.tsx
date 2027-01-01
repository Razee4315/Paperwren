import { type SavedFile, backend, requestForBytes } from "@/lib/backend";
import { type CropChoice, cropOn } from "@/lib/crop";
import { pageNumberIn, westernDigits } from "@/lib/digits";
import { type DocMark, contentKeyAsync, fileSample } from "@/lib/docMarks";
import { isDesktop } from "@/lib/env";
import { explainFailure } from "@/lib/errors";
import { copyName, splitName } from "@/lib/fileName";
import { type FindOptions, sidewaysTo } from "@/lib/find";
import { fitWhenSettled } from "@/lib/fullscreen";
import { locale, subscribe as onLanguageChange, t, tn } from "@/lib/i18n";
import { measureLabel as labelOf } from "@/lib/measure";
import { hasOwnText } from "@/lib/ocr";
import { pageViewName } from "@/lib/pageViews";
import {
	documentOptions,
	documentWorker,
	loadEngine,
	pdfAsset,
} from "@/lib/pdfEngine";
import { type TextPicture, addMarkup } from "@/lib/pdfMarkup";
import { STREAM_OPTIONS, createRangeTransport } from "@/lib/pdfRange";
import { type Protection, digitallySignedSliced } from "@/lib/pdfTools";
import { usePositionCapture } from "@/lib/positionCapture";
import { PrintCancelled, type PrintJob } from "@/lib/print";
import { resolvePageColor } from "@/lib/settings";
import { hintFor, matches } from "@/lib/shortcuts";
import { pageAsksForSignature } from "@/lib/signatureSpots";
import { askingReader } from "@/lib/taskFeedback";
import { TextOverflow, textPicture } from "@/lib/textBox";
import { loadThumb, saveThumb } from "@/lib/thumbs";
import type { PdfFlow, Position } from "@/lib/types";
import { useDelayed } from "@/lib/useDelayed";
import { useLeaveGuard } from "@/state/leave";
import { useBackClose } from "@/state/navigation";
import { useSettingsOf, useTheme } from "@/state/settings";
import {
	Button,
	Dialog,
	ErrorArt,
	IconButton,
	Sheet,
	SheetHeading,
	SheetItem,
	SheetTile,
	SheetTiles,
	Spinner,
	StateView,
	ownsKeys,
	toast,
} from "@/ui";
import {
	ArrowLeft,
	BookOpen,
	BookOpenText,
	Crop,
	FileDown,
	FileSignature,
	Highlighter,
	ImageDown,
	Layers as LayersIcon,
	LayoutGrid,
	LineSquiggle,
	ListChecks,
	ListTree,
	Maximize,
	MessageSquare,
	MessageSquareText,
	MoveVertical,
	Paperclip,
	RotateCcw,
	RotateCw,
	ScanText,
	Search,
	Signature,
	SlidersHorizontal,
	StretchHorizontal,
	Wrench,
} from "lucide-react";
import type {
	PDFDocumentLoadingTask,
	PDFDocumentProxy,
	PDFPageProxy,
} from "pdfjs-dist";
import type {
	EventBus,
	PDFFindController,
	PDFHistory,
	PDFLinkService,
	PDFViewer,
} from "pdfjs-dist/web/pdf_viewer.mjs";
import "pdfjs-dist/web/pdf_viewer.css";
import { drawPage } from "@/lib/pagePicture";

import { CopyWarnings } from "@/screens/tools/CopyWarnings";
import { ExportSummary } from "@/screens/tools/ExportSummary";
import type { MarkTool } from "@/screens/tools/MarkUp";

import { markHit } from "@/screens/tools/ink";
import { pdfSource } from "@/screens/tools/readSource";
import { useAnnounceSaved } from "@/screens/tools/saved";
import {
	Suspense,
	createContext,
	lazy,
	useCallback,
	useContext,
	useEffect,
	useId,
	useMemo,
	useRef,
	useState,
} from "react";
import { PageJump, PasswordDialog } from "./Dialogs";
import { ViewerFileContext } from "./FileMenu";
import { FindResults } from "./FindResults";
import { Marking, type MarkingHandle, type PictureSpot } from "./Marking";
import { MarksPanel } from "./MarksPanel";
import {
	type Attachment,
	AttachmentList,
	type Comment,
	CommentList,
	type Layer,
	type LayerConfig,
	LayerList,
	pageSize,
	readAttachments,
	readLayers,
	useComments,
} from "./PdfExtras";
import { type DrawnPages, PdfThumbs } from "./PdfThumbs";
import s from "./PdfView.module.css";
import { PenTools, ReadingPen } from "./ReadingPen";
import { Scrubber } from "./Scrubber";
import {
	type BookmarkSource,
	FindBar,
	type FindState,
	Shell,
	type SideTab,
	ZoomControl,
	type ZoomPreset,
	percentPresets,
	shellStyles,
} from "./Shell";
import { TurnArrows } from "./TurnArrows";
import {
	type PageNote,
	fieldAt,
	hasFieldsToFill,
	signatureField,
} from "./formFields";
import { useZoom } from "./hooks";
import { PageCopies } from "./pageCopies";
import { PageViewIcon, PageViewSheet } from "./paged";
import { PaneContext, onShow } from "./pane";
import { canCrop, cropPages, whole } from "./pdfCrop";
import {
	type MarkLabel,
	type PageMap,
	drawMarks,
	pageMap,
	paintMarks,
	toDrawn,
	toShown,
} from "./pdfMarks";
import {
	type Box,
	cutPicture,
	findPictures,
	looksScanned,
	placePictures,
} from "./pdfPictures";
import { type PrintMode, pdfPrintMode, renderPrintPages } from "./pdfPrint";
import { pageFileName, savePicture } from "./savePicture";
import { pdfSpeech } from "./speechSources";
import type { ViewerProps } from "./types";
import { useDocMarks } from "./useDocMarks";

const CropPages = lazy(() =>
	import("./CropPages").then((m) => ({ default: m.CropPages })),
);
const FillSign = lazy(() =>
	import("@/screens/tools/FillSign").then((m) => ({ default: m.FillSign })),
);
const MarkUp = lazy(() =>
	import("@/screens/tools/MarkUp").then((m) => ({ default: m.MarkUp })),
);
const Signatures = lazy(() => import("./Signatures"));
const ReadText = lazy(() =>
	import("@/screens/tools/ReadText").then((m) => ({ default: m.ReadText })),
);

/**
 * PDF on pdf.js's own viewer component (the engine behind Firefox's
 * reader): virtualised page rendering, text selection, links and find
 * with highlighting all come from pdf.js. This file adds the chrome,
 * the shared zoom gestures and position memory.
 */

interface Outline {
	title: string;
	dest: unknown;
	items: Outline[];
}

const MIN_SCALE = 0.25;
const MAX_SCALE = 8;
/** pdf.js's AnnotationMode.ENABLE: links and notes work, and a form's
 * fields are drawn as the file saved them. Its default makes them live
 * fields, and what a reader typed there would be neither saved nor
 * printed. A form is filled in with Fill & sign, which saves a copy. */
const ANNOTATIONS_SHOWN = 1;
/** pdf.js's SpreadMode: one page across, or two with odd pages first,
 * or two after a first page on its own (a book's cover). */
const SPREAD_NONE = 0;
const SPREAD_ODD = 1;
const SPREAD_EVEN = 2;
/** pdf.js's ScrollMode: pages down a long scroll, in a row, or one
 * (or one pair) at a time. */
const SCROLL_DOWN = 0;
const SCROLL_ACROSS = 1;
const SCROLL_ONE = 3;
/** pdf.js lays no pairs in a row: pairs are shown one at a time. */
const scrollMode = (flow: PdfFlow, pairs: boolean) =>
	flow === "one" || (flow === "across" && pairs)
		? SCROLL_ONE
		: flow === "across"
			? SCROLL_ACROSS
			: SCROLL_DOWN;
/** Pages read a whole page at a time, in a row or on their own, open at
 * the whole page; pages down a scroll at the zoom the reader chose. */
const turnsPages = (flow: PdfFlow) => flow !== "down";
/** After a scroll to a page's foot, the wheel turns the page only once
 * it has been still this long: a flick's glide stops at the foot. */
const WHEEL_REST = 250;
/** A swipe this long, mostly sideways, turns a page shown on its own. */
const SWIPE = 60;
/** Where a followed link was left from, to go back to. */
type Spot = { page: number; top: number; left: number };
/** The steps kept to go back through. */
const TRAIL_MAX = 50;
/** How long "Back to page 3" stays on show after a link is followed. */
const TRAIL_HINT_MS = 8000;
/** The largest bitmap a page is drawn into before pdf.js stretches a
 * smaller one. A desktop has the memory for sharp pages at high zoom.
 * A phone is held to 2 MP (8 MB a page), which covers native fit-width
 * pixels on a 1080–1170 px wide phone screen while halving canvas + GPU
 * texture pressure on multi-page camera scans (#94, #106). */
const MAX_CANVAS = isDesktop ? 2 ** 25 : 2 ** 21;
/** Quiet window after the last resize/orientation step before releasing
 * the resize anchor: covers Android multi-step rotation + inset updates. */
const SETTLE_RESIZE_MS = 350;
/** Finger drag distance inside the PDF scroller that counts as a deliberate
 * scroll cancelling resize-settle (incidental grip/tap while turning does not). */
const CANCEL_DRAG_PX = 24;
/** Keys that intentionally move the reader's position during resize-settle. */
const RESIZE_CANCEL_KEYS = new Set([
	"ArrowUp",
	"ArrowDown",
	"ArrowLeft",
	"ArrowRight",
	"PageUp",
	"PageDown",
	"Home",
	"End",
	" ",
	"Spacebar",
]);
/** A PDF larger than this is not read back whole after it opens to look
 * for a digital signature: that waits until a tool that changes it is
 * opened. Reading it back held a second copy of the file (#97). */
const SCAN_EAGERLY_UP_TO = 16 * 1024 * 1024;
const ZOOM_LEVELS = [50, 75, 100, 125, 150, 200, 400];
/** A picture on a page at least this big on screen can be opened. */
const MIN_PICTURE = 40;
/** A tap this near a form field, in CSS pixels, is meant for it. */
const FIELD_REACH = 8;
/** A file longer than this asks which pages to print before any are
 * drawn; a short one just prints. */
const ASK_PAGES_OVER = 10;

/** The files already said to restrict copying, this run. */
const toldNoCopy = new Set<string>();
/** The files already said to carry signatures, this run. */
const toldSigned = new Set<string>();

/** pdf.js's RenderingStates.FINISHED. */
const RENDERED = 3;
/** pdf.js's RenderingStates.INITIAL: not drawn, or let go of. */
const UNDRAWN = 0;
/** How long a tab is behind another before its pages are let go of:
 * turning between two documents to compare them draws nothing again. */
const RELEASE_AWAY = 10_000;

/** What this file reads of pdf.js's page view. */
interface DrawnPage {
	id: number;
	div: HTMLElement;
	pdfPage?: PDFPageProxy;
	viewport: ReturnType<PDFPageProxy["getViewport"]>;
	renderingState: number;
	destroy?: () => void;
}

/** Internal pdf.js viewer helpers used on phones to keep active page
 * memory bounded without corrupting the rendering queue (#106). */
interface MobileCacheViewer {
	getCachedPageViews?: () => Set<DrawnPage>;
	_getVisiblePages?: () => {
		first?: { id: number };
		last?: { id: number };
		ids: Set<number>;
	};
}

/** Reader position held across a viewport/orientation resize burst. */
type ResizeAnchor = { page: number; spot: Spot };

/** Which pages a print job takes. */
type PrintChoice = { from: number; to: number };

/** A PDF's own date ("D:20240131120000+05'00'") in the reader's words. */
function pdfDate(raw: unknown): string | null {
	const m =
		typeof raw === "string"
			? /^D:(\d{4})(\d{2})?(\d{2})?(\d{2})?(\d{2})?(?:\d{2})?(?:([Zz+-])(\d{2})?'?(\d{2})?)?/.exec(
					raw,
				)
			: null;
	if (!m) return null;
	const date = new Date(
		Number(m[1]),
		Number(m[2] ?? 1) - 1,
		Number(m[3] ?? 1),
		Number(m[4] ?? 0),
		Number(m[5] ?? 0),
	);
	if (Number.isNaN(date.getTime())) return null;
	// The file says where its clock was: shown as the reader's own time.
	if (m[6]) {
		const away = Number(m[7] ?? 0) * 60 + Number(m[8] ?? 0);
		date.setMinutes(
			date.getMinutes() -
				date.getTimezoneOffset() -
				(m[6] === "-" ? -away : away),
		);
	}
	return date.toLocaleString(locale(), {
		dateStyle: "medium",
		timeStyle: "short",
	});
}

/** Current page number for the side panel's Pages tab, so the side-tabs
 * array stays stable across page turns while PdfThumbs tracks the page. */
const CurrentPageContext = createContext(1);

function SidePdfThumbs({
	doc,
	rotation,
	onPick,
	drawn,
}: {
	doc: PDFDocumentProxy;
	rotation: number;
	onPick: (page: number) => void;
	drawn: DrawnPages;
}) {
	const current = useContext(CurrentPageContext);
	return (
		<PdfThumbs
			doc={doc}
			current={current}
			rotation={rotation}
			onPick={onPick}
			drawn={drawn}
			follow
		/>
	);
}

/** Live find query and options for the side panel's Results tab, so the
 * side-tabs array stays stable across keystrokes while FindResults still
 * updates on every change. */
const FindQueryContext = createContext<{
	query: string;
	options: FindOptions;
}>({ query: "", options: { matchCase: false, wholeWords: false } });

function SideFindResults({
	doc,
	finder,
	bus,
	onPick,
}: {
	doc: PDFDocumentProxy;
	finder: PDFFindController;
	bus: EventBus;
	onPick: (page: number) => void;
}) {
	const { query, options } = useContext(FindQueryContext);
	return (
		<FindResults
			doc={doc}
			finder={finder}
			bus={bus}
			query={query}
			options={options}
			onPick={onPick}
		/>
	);
}

export default function PdfView({
	data,
	stream,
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
	// Only what it reads: a change of another setting (the side panel,
	// in every tab at once) does not draw the whole viewer again.
	const settings = useSettingsOf(
		"rememberPosition",
		"pdfFlow",
		"pdfZoom",
		"pageColor",
		"tapToTurn",
		"keepRecents",
	);
	const theme = useTheme();
	const container = useRef<HTMLDivElement>(null);
	const viewerEl = useRef<HTMLDivElement>(null);
	const hud = useRef<HTMLDivElement>(null);
	const pdfViewer = useRef<PDFViewer | null>(null);
	const bus = useRef<EventBus | null>(null);
	const links = useRef<PDFLinkService | null>(null);

	const [doc, setDoc] = useState<PDFDocumentProxy | null>(null);
	const [status, setStatus] = useState<
		"loading" | "ready" | "password" | "error"
	>("loading");
	/** Why it could not open: shown as the file's fault, or the phone's. */
	const [fault, setFault] = useState<unknown>(null);
	const [passwordWrong, setPasswordWrong] = useState(false);
	const [page, setPage] = useState(1);
	const [pageLabel, setPageLabel] = useState<string | null>(null);
	// The document's own page labels, one per page, as pdf.js took them.
	const pageLabels = useRef<string[] | null>(null);
	const [pages, setPages] = useState(0);
	const [scaleLabel, setScaleLabel] = useState("");
	const [scale, setScale] = useState(1);
	const [preset, setPresetName] = useState("");
	const [rotation, setRotation] = useState(0);
	const [spread, setSpread] = useState(
		() =>
			position?.kind === "pdf" &&
			settings.rememberPosition &&
			position.spread === true,
	);
	const [cover, setCover] = useState(
		() =>
			position?.kind === "pdf" &&
			settings.rememberPosition &&
			position.cover === true,
	);
	const [crop, setCrop] = useState<CropChoice | null>(() =>
		position?.kind === "pdf" && settings.rememberPosition
			? (position.crop ?? null)
			: null,
	);
	// Side lock: scrolling down a zoomed page keeps the column the reader
	// zoomed to. Only for pages down a scroll; a row turns pages sideways.
	const [sideLock, setSideLock] = useState(
		() =>
			position?.kind === "pdf" &&
			settings.rememberPosition &&
			position.sideLock === true,
	);
	const [cropping, setCropping] = useState(false);
	const [cropAvailable, setCropAvailable] = useState(false);
	const flow = settings.pdfFlow;
	// Pages in a row; pages turned a whole page at a time (in a row, or
	// one on its own).
	const across = flow === "across";
	const one = flow === "one";
	const paged = turnsPages(flow);
	// A page that fits the screen snaps into place after a swipe; a
	// zoomed one is panned freely.
	const [fits, setFits] = useState(true);
	const [chromeHidden, setChromeHidden] = useState(false);
	const [outline, setOutline] = useState<Outline[] | null>(null);
	const [outlineOpen, setOutlineOpen] = useState(false);
	const [thumbsOpen, setThumbsOpen] = useState(false);
	const [details, setDetails] = useState<Array<[string, string]>>([]);
	const [attachments, setAttachments] = useState<Attachment[]>([]);
	const [layers, setLayers] = useState<Layer[]>([]);
	// What the file's author allows done to it: marks on its pages,
	// filling in its form.
	const [rights, setRights] = useState({ mark: true, fill: true });
	const [filling, setFilling] = useState(false);
	const [signNow, setSignNow] = useState(false);
	/** The field Fill & sign opens at, as shares of its page. */
	const [fieldStart, setFieldStart] = useState<[number, number]>();
	/** The file says it has a form: only then is a tap looked up in it. */
	const [hasForm, setHasForm] = useState(false);
	const [markingUp, setMarkingUp] = useState<MarkTool | null>(null);
	const [viewOpen, setViewOpen] = useState(false);
	// The password the reader opened it with, held for saving copies.
	const passwordRef = useRef<string | undefined>(undefined);
	const layerConfig = useRef<LayerConfig | null>(null);
	/** The phone's sheets of comments, attachments and layers. */
	const [extra, setExtra] = useState<
		"comments" | "attachments" | "layers" | null
	>(null);
	const file = useContext(ViewerFileContext);
	const announce = useAnnounceSaved(file?.openOver);
	/** The copy Fill & sign saved: opened once that has closed, as until
	 * then it still holds its question about work not saved. */
	const signedCopy = useRef<
		| [
				saved: SavedFile,
				size: number | undefined,
				at: { page: number; top: number; foot: number },
		  ]
		| null
	>(null);
	useEffect(() => {
		if (filling || !signedCopy.current) return;
		const [saved, size, at] = signedCopy.current;
		signedCopy.current = null;
		// At what was signed, as large as the pages are now.
		const v = pdfViewer.current;
		const scale = v?.currentScaleValue ?? "page-width";
		const view = v?.getPageView(at.page) as
			| { viewport?: { viewBox?: number[]; height: number } }
			| undefined;
		const [, low = 0, , high = 842] = view?.viewport?.viewBox ?? [];
		const tall = view?.viewport?.height ?? 0;
		const room = v?.container.clientHeight ?? 0;
		// From the page's top where that shows it, or with it in the middle.
		const from =
			!tall || v?.pagesRotation || at.foot * tall < room - 40
				? 0
				: Math.max(0, (at.top + at.foot) / 2 - (room * 0.45) / tall);
		announce(saved, size, {
			kind: "pdf",
			page: at.page + 1,
			scale: /^[\d.]+$/.test(scale)
				? String(Math.round(Number(scale) * 100))
				: scale,
			top: high - from * (high - low),
			left: 0,
			rotation: v?.pagesRotation ?? 0,
		});
	}, [filling, announce]);
	// On show, or kept behind another tab (pane.ts).
	const shown = onShow(active, useContext(PaneContext));
	const shownRef = useRef(shown);
	shownRef.current = shown;
	const awayResized = useRef(false);
	const remeasure = useRef(() => {});
	// The file's content key, and whether its marks may be kept.
	const [markDoc, setMarkDoc] = useState<{
		key: string;
		persist: boolean;
	} | null>(null);
	const marks = useDocMarks(
		markDoc?.key ?? null,
		name,
		markDoc?.persist ?? false,
	);
	const marksRef = useRef(marks);
	marksRef.current = marks;
	const marking = useRef<MarkingHandle>(null);
	const [scrollBox, setScrollBox] = useState<HTMLDivElement | null>(null);
	const holdScroller = useCallback((el: HTMLDivElement | null) => {
		(container as { current: HTMLDivElement | null }).current = el;
		setScrollBox(el);
	}, []);
	// With a password nothing is kept, so going is worth a question,
	// whichever way the document goes (the close arrow, Back, Ctrl+W, the
	// tab's X, the window): `leaving` is where Discard goes.
	const [leaving, setLeaving] = useState<{ go: () => void } | null>(null);
	useLeaveGuard(
		!marks.persist &&
			marks.ready &&
			(marks.list.length > 0 ||
				marks.note.trim().length > 0 ||
				Object.keys(marks.scales).length > 0),
		(go) => setLeaving({ go }),
	);
	const [marksOpen, setMarksOpen] = useState(false);
	const [marksVisible, setMarksVisible] = useState(true);
	const marksVisibleRef = useRef(marksVisible);
	marksVisibleRef.current = marksVisible;
	const toggleMarksVisible = useCallback(() => setMarksVisible((v) => !v), []);
	const [readingText, setReadingText] = useState(false);
	// The reading pen is out. A tool over the pages puts it away.
	const [penOut, setPenOut] = useState(false);
	const toolOpen = !!markingUp || filling || readingText || cropping;
	useEffect(() => {
		if (toolOpen) setPenOut(false);
	}, [toolOpen]);
	// Back puts it away before it leaves the document, as Escape does.
	const putPenAway = useBackClose("reading-pen", active && penOut, () =>
		setPenOut(false),
	);
	// What a copy will not keep: the password it was opened with, or the
	// limits its author set. Every copy the tools save has neither.
	const [protection, setProtection] = useState<Protection | null>(null);
	const textSource = useMemo(
		() => (doc ? pdfSource(doc, name, passwordRef.current, protection) : null),
		[doc, name, protection],
	);
	// What the page on show suggests: reading a scan, filling in a form,
	// signing.
	const [offer, setOffer] = useState<"scan" | "fill" | "sign" | null>(null);
	const [signed, setSigned] = useState<boolean | null>(null);
	// The file says it holds signatures (its form's SigFlags), so the
	// Signatures check is offered. Nothing is checked until asked.
	const [signedHint, setSignedHint] = useState(false);
	const [signaturesOpen, setSignaturesOpen] = useState(false);
	const signedRef = useRef<boolean | null>(null);
	signedRef.current = signed;
	const docSizeRef = useRef(0);
	const [askSigned, setAskSigned] = useState(false);
	const [fillFrom, setFillFrom] = useState(0);
	const finder = useRef<PDFFindController | null>(null);
	const [resultsOpen, setResultsOpen] = useState(false);
	const [sideFocus, setSideFocus] = useState<{ id: string; at: number }>();
	/** A mark to draw the eye to, once its page is drawn. */
	const pulse = useRef<string | null>(null);
	const [findOpen, setFindOpen] = useState(false);
	const [find, setFind] = useState<FindState>({
		query: "",
		total: 0,
		current: -1,
	});
	const [matchCase, setMatchCase] = useState(false);
	const [wholeWords, setWholeWords] = useState(false);
	const findOptions = useMemo(
		() => ({ matchCase, wholeWords }),
		[matchCase, wholeWords],
	);

	const positionRef = useRef(position);
	const capturePosition = usePositionCapture();
	const onPositionRef = useRef(onPosition);
	onPositionRef.current = onPosition;
	const rememberRef = useRef(settings.rememberPosition);
	rememberRef.current = settings.rememberPosition;
	const defaultZoom = useRef(settings.pdfZoom);
	const fitWidthRef = useRef<() => number>(() => 1);
	const spreadRef = useRef(spread);
	spreadRef.current = spread;
	const coverRef = useRef(cover);
	coverRef.current = cover;
	const cropRef = useRef(crop);
	cropRef.current = crop;
	const sideLockRef = useRef(sideLock);
	sideLockRef.current = sideLock;
	/** Puts the pages' own boxes back (crop margins off). */
	const cropStop = useRef<(() => void) | null>(null);
	const cropVersion = useRef(0);
	/** Lays the pages out again (their boxes changed), where they were,
	 * at a zoom given or the one they had. */
	const relayout = useRef<(scale?: string) => void>(() => {});
	const relaidAt = useRef<{
		page: number;
		scale: string;
		rotation: number;
	} | null>(null);
	const flowRef = useRef(flow);
	flowRef.current = flow;
	/** Where the reader is now, and the places links were followed from
	 * (and, after going back, to). */
	const here = useRef<Spot | null>(null);
	/** Where the reader was while the viewer size held steady, plus
	 * lock/anchor state across multi-step resizes (such as Android
	 * landscape -> portrait rotation followed by bar/inset updates). */
	const steady = useRef<ResizeAnchor | null>(null);
	const resizing = useRef(false);
	const resizeAnchor = useRef<ResizeAnchor | null>(null);
	const lastSize = useRef({ w: 0, h: 0 });
	const lastWinSize = useRef({ w: 0, h: 0 });
	const cancelResize = useRef(() => {});
	const trail = useRef<{ back: Spot[]; forward: Spot[] }>({
		back: [],
		forward: [],
	});
	const [steps, setSteps] = useState({ back: 0, forward: 0 });
	const [trailHint, setTrailHint] = useState(false);
	const tintedRef = useRef(false);
	tintedRef.current =
		resolvePageColor(settings.pageColor, theme) !== "original";
	/** Leave a drawn page's pictures as they are on coloured paper. */
	const keepPictures = useRef<(view: DrawnPage) => void>(() => {});
	/** Draw the reader's marks on a page. */
	const paintPage = useRef<(view: DrawnPage) => void>(() => {});
	/** Small copies of the pages, shown until a page is drawn (phones). */
	/** Told each time a page is drawn: the thumbnails wait for it. */
	const onPageDrawn = useRef(new Set<() => void>());
	const copies = useRef<PageCopies | null>(null);
	/** The pictures of a page, read once. */
	const boxesOf = useRef<(view: DrawnPage) => Promise<Box[]>>(() =>
		Promise.resolve([]),
	);

	// --- open the document ---
	// pdf.js takes the bytes over: they move to its worker rather than
	// being copied, so a large file is held once, not twice. A locked
	// file asks for its password through the same load, so trying a
	// password never reads the file again.
	const signatureScan = useRef<() => Promise<boolean>>(async () => false);
	const firstDraw = useRef<(() => void) | null>(null);
	const unlock = useRef<((password: string) => void) | null>(null);
	const nameRef = useRef(name);
	nameRef.current = name;
	const passwordProtectedRef = useRef(passwordProtected);
	passwordProtectedRef.current = passwordProtected;
	useEffect(() => {
		let alive = true;
		let task: PDFDocumentLoadingTask | null = null;
		let release = () => {};
		setStatus("loading");
		// Drop the old proxy as its loading task is destroyed on replacement.
		setDoc(null);
		setFault(null);
		setPasswordWrong(false);
		passwordRef.current = undefined;
		unlock.current = null;
		setOutline(null);
		setAttachments([]);
		layerConfig.current = null;
		setLayers([]);
		setMarkDoc(null);
		setDetails([]);
		setRights({ mark: true, fill: true });
		setProtection(null);
		setSigned(null);
		setSignedHint(false);
		setHasForm(false);
		setSignaturesOpen(false);
		const drawn = new Promise<void>((resolve) => {
			firstDraw.current = resolve;
		});
		loadEngine()
			.then(({ pdfjs }) => {
				// In development React runs this effect twice; the first run is
				// cancelled before it gets here, so the bytes are given away once.
				if (!alive) return;
				if (!stream && data.byteLength === 0) {
					throw new Error("Empty PDF");
				}
				const size = stream ? stream.size : data.byteLength;
				docSizeRef.current = size;
				// Read before pdf.js takes the bytes away to its worker. For a
				// streamed file, wait until page 1 draws so the 2 MiB sample
				// reads do not compete with page 1 over the IPC pool.
				const sampled = stream
					? drawn.then(() =>
							alive ? stream.readSample() : Promise.reject(new Error("closed")),
						)
					: Promise.resolve(fileSample(new Uint8Array(data)));
				sampled.catch(() => {});
				const started = documentWorker(pdfjs);
				release = started.release;
				// A piece that cannot be read is said, rather than pdf.js
				// waiting for it for ever.
				const unreadable = (err: unknown) => {
					if (!alive) return;
					setFault(err);
					setStatus("error");
					brokenRef.current?.();
				};
				task = pdfjs.getDocument(
					stream
						? {
								...documentOptions(true),
								...STREAM_OPTIONS,
								worker: started.worker,
								range: createRangeTransport(pdfjs, stream, unreadable),
								length: stream.size,
							}
						: {
								...documentOptions(true),
								worker: started.worker,
								data: new Uint8Array(data),
							},
				);
				task.onPassword = (
					update: (password: string) => void,
					reason: number,
				) => {
					if (!alive) return;
					unlock.current = update;
					setPasswordWrong(
						reason === pdfjs.PasswordResponses.INCORRECT_PASSWORD,
					);
					setStatus("password");
				};
				return task.promise.then((pdf) => {
					if (!alive) return;
					let scan: Promise<boolean> | undefined;
					signatureScan.current = () => {
						scan ??= drawn
							.then(async () => {
								if (!alive) return false;
								// The worker owns the original bytes now. Read them back only
								// after a page is visible, then search in bounded slices.
								const bytes = await pdf.getData();
								const found = await digitallySignedSliced(bytes, () => !alive);
								if (alive) setSigned(found);
								return found;
							})
							.catch((err) => {
								scan = undefined;
								throw err;
							});
						return scan;
					};
					// Scan on demand when a page asks for a signature or a tool
					// that rewrites the file opens, avoiding a full pdf.getData()
					// copy and sliced byte scan on ordinary reading opens.
					setDoc(pdf);
					setPages(pdf.numPages);
					setStatus("ready");
					sampled
						.then(async (sample) => {
							const key = await contentKeyAsync(sample);
							if (!alive) return;
							setMarkDoc({
								key,
								persist: !passwordRef.current && !passwordProtectedRef.current,
							});
						})
						.catch(() => {});
					pdf
						.getOutline()
						.then((o) => alive && setOutline((o as unknown as Outline[]) ?? []))
						.catch(() => alive && setOutline([]));
					readAttachments(pdf)
						.then((found) => alive && setAttachments(found))
						.catch(() => {});
					// What the file says about itself, for Details.
					Promise.all([
						pdf.getMetadata(),
						pdf.getPage(1).catch(() => null),
						pdf.getPermissions().catch(() => null),
					])
						.then(([{ info }, first, permissions]) => {
							if (!alive) return;
							const meta = info as Record<string, unknown>;
							const [x0, y0, x1, y1] = first?.view ?? [0, 0, 0, 0];
							const turned = (first?.rotate ?? 0) % 180 !== 0;
							const [w, h] = [Math.abs(x1 - x0), Math.abs(y1 - y0)];
							// Its author may ask that its text not be copied: the
							// reader is told, not stopped.
							const noCopy =
								Array.isArray(permissions) &&
								!permissions.includes(pdfjs.PermissionFlag.COPY);
							// Only an encrypted file has permissions to read: with the
							// password it was opened with, or the limits it sets.
							setProtection(
								passwordRef.current
									? "password"
									: Array.isArray(permissions)
										? "limits"
										: null,
							);
							if (Array.isArray(permissions)) {
								const flag = pdfjs.PermissionFlag;
								const mark =
									permissions.includes(flag.MODIFY_CONTENTS) ||
									permissions.includes(flag.MODIFY_ANNOTATIONS);
								setRights({
									mark,
									fill:
										mark || permissions.includes(flag.FILL_INTERACTIVE_FORMS),
								});
							}
							const text = (key: string) =>
								typeof meta[key] === "string" && (meta[key] as string).trim()
									? (meta[key] as string).trim()
									: null;
							const rows: Array<[string, string | null]> = [
								[t("Pages"), String(pdf.numPages)],
								[t("Title"), text("Title")],
								[t("Author"), text("Author")],
								[t("Created"), pdfDate(meta.CreationDate)],
								[t("Made with"), text("Creator") ?? text("Producer")],
								[
									t("Page size"),
									w && h ? pageSize(turned ? h : w, turned ? w : h) : null,
								],
								[t("PDF version"), text("PDFFormatVersion")],
								[
									t("Copying"),
									noCopy
										? t("The author asks that its text not be copied")
										: null,
								],
							];
							// Said once a run for each file, not at every opening.
							if (noCopy && !toldNoCopy.has(nameRef.current)) {
								toldNoCopy.add(nameRef.current);
								toast(t("This PDF restricts copying"));
							}
							// pdf.js reads the form's SigFlags: a hint, not a check.
							// The notice offers the check; it runs only if asked.
							const hasSignatures = meta.IsSignaturesPresent === true;
							setSignedHint(hasSignatures);
							// A form already signed is read, not filled in again.
							setHasForm(meta.IsAcroFormPresent === true && !hasSignatures);
							if (
								hasSignatures &&
								shownRef.current &&
								!toldSigned.has(nameRef.current)
							) {
								toldSigned.add(nameRef.current);
								toast(t("This PDF is digitally signed"), {
									label: t("Check"),
									run: () => {
										if (alive && shownRef.current) setSignaturesOpen(true);
									},
								});
							}
							setDetails(
								rows.filter((row): row is [string, string] => !!row[1]),
							);
						})
						.catch(() => {});
				});
			})
			.catch((err) => {
				if (!alive) return;
				setFault(err);
				setStatus("error");
				brokenRef.current?.();
			});
		return () => {
			alive = false;
			signatureScan.current = async () => false;
			firstDraw.current?.();
			firstDraw.current = null;
			// Ends the load and frees the document, whichever it reached,
			// then the worker that read it.
			if (task)
				task
					.destroy()
					.catch(() => {})
					.finally(release);
			else release();
		};
	}, [data, stream]);

	// Fill & sign, Mark up and Crop say when a copy loses a signature, so
	// they open once the file has been looked at for one. A large file is
	// looked at only now; until then a spinner shows. If it cannot be
	// read back whole, they stay closed and the reader is told.
	const needsBytes = filling || markingUp !== null || cropping;
	const waitingForBytes = useDelayed(
		needsBytes && !!doc && signed === null && status === "ready",
	);
	useEffect(() => {
		if (!needsBytes || !doc || signed !== null) return;
		let live = true;
		signatureScan.current().catch(() => {
			if (!live) return;
			setFilling(false);
			setMarkingUp(null);
			setCropping(false);
			toast(t("Couldn't open that file. Try choosing it again."));
		});
		return () => {
			live = false;
		};
	}, [needsBytes, doc, signed]);

	// --- mount pdf.js's viewer once the document is ready ---
	useEffect(() => {
		if (!doc || !container.current || !viewerEl.current) return;
		let cancelled = false;
		let cleanup = () => {};
		loadEngine()
			.then(({ pdfjs, viewer }) => {
				if (cancelled || !container.current || !viewerEl.current) return;
				const eventBus = new viewer.EventBus();
				const linkService = new viewer.PDFLinkService({
					eventBus,
					externalLinkTarget: viewer.LinkTarget.BLANK,
					externalLinkRel: "noopener noreferrer nofollow",
				});
				const findController: PDFFindController = new viewer.PDFFindController({
					eventBus,
					linkService,
				});
				finder.current = findController;
				// pdf.js scrolls so that a match is 400 px in from the left: on a
				// zoomed page on a phone that is past the edge of the screen. It
				// keeps the height; sideways the page moves only as far as the
				// match needs.
				const toMatch = findController.scrollMatchIntoView.bind(findController);
				findController.scrollMatchIntoView = (match) => {
					const box = container.current;
					const from = box?.scrollLeft ?? 0;
					const wants = findController as unknown as {
						_scrollMatches: boolean;
					};
					const waiting = wants._scrollMatches;
					toMatch(match);
					if (!box || !waiting || wants._scrollMatches) return;
					// The find bar and the keyboard change the height; the wait for
					// that to end must not put the page back where it was.
					cancelResize.current();
					const words = match.element.querySelector(".highlight.selected");
					if (!words) return;
					const word = words.getBoundingClientRect();
					const view = box.getBoundingClientRect();
					box.scrollLeft = sidewaysTo(
						from,
						word.left - view.left + box.scrollLeft,
						word.width,
						box.clientWidth,
					);
				};
				// Ends the viewer's watch on the scroller (its scroll listener and
				// resize observer) when the document closes.
				const ended = new AbortController();
				const v = new viewer.PDFViewer({
					container: container.current,
					viewer: viewerEl.current,
					// (pdf.js reads it; its types leave it out.)
					...({ abortSignal: ended.signal } as object),
					eventBus,
					linkService,
					findController,
					// Pages run edge to edge: fit width means the width of the
					// screen, with nothing spent on side margins.
					removePageBorders: true,
					maxCanvasPixels: MAX_CANVAS,
					annotationMode: ANNOTATIONS_SHOWN,
					// The icon of a note left on a page.
					imageResourcesPath: pdfAsset("images"),
				});
				linkService.setViewer(v);
				pdfViewer.current = v;
				bus.current = eventBus;
				links.current = linkService;

				// Following a link (or a contents entry) remembers where it was
				// followed from: Back returns there, as in a browser.
				const history = {
					pushCurrentPosition() {
						const spot = here.current;
						if (!spot) return;
						const { back } = trail.current;
						trail.current = {
							back: [...back, spot].slice(-TRAIL_MAX),
							forward: [],
						};
						setSteps({ back: trail.current.back.length, forward: 0 });
						setTrailHint(true);
					},
					push() {},
					pushPage() {},
					back: () => stepRef.current(-1),
					forward: () => stepRef.current(1),
				};
				linkService.setHistory(history as unknown as PDFHistory);

				// pdf.js supplies English region names. Give each page the same
				// localized name as its thumbnail, keeping the PDF's own numbering.
				const namePages = () => {
					for (let i = 0; i < v.pagesCount; i++) {
						const { div } = v.getPageView(i) as DrawnPage;
						div.removeAttribute("data-l10n-id");
						div.setAttribute(
							"aria-label",
							t("Page {n}", {
								n: pageLabels.current?.[i] || i + 1,
							}),
						);
					}
				};
				const stopNaming = onLanguageChange(namePages);
				eventBus.on("pagesinit", () => {
					namePages();
					// Layers the file lets a reader show or hide.
					v.optionalContentConfigPromise
						?.then((config) => {
							if (cancelled) return;
							layerConfig.current = config as unknown as LayerConfig;
							setLayers(readLayers(layerConfig.current));
						})
						.catch(() => {});
					const saved = positionRef.current;
					const again = relaidAt.current;
					relaidAt.current = null;
					v.scrollMode = scrollMode(flowRef.current, spreadRef.current);
					if (spreadRef.current)
						v.spreadMode = coverRef.current ? SPREAD_EVEN : SPREAD_ODD;
					if (again) {
						v.pagesRotation = again.rotation;
						v.currentScaleValue = again.scale;
						v.currentPageNumber = again.page;
					} else if (saved?.kind === "pdf" && rememberRef.current) {
						v.pagesRotation = saved.rotation;
						const numeric = /^[\d.]+$/.test(saved.scale);
						v.currentScaleValue = numeric
							? String(Number(saved.scale) / 100)
							: saved.scale;
						const goBack = () =>
							v.scrollPageIntoView({
								pageNumber: Math.min(saved.page, doc.numPages),
								destArray: [null, { name: "XYZ" }, saved.left, saved.top, null],
								allowNegativeOffset: true,
							});
						goBack();
						// Every page is taken to be the size of the first until its own
						// is read. In a file of mixed sizes the place then moves, by
						// many pages where the engine does not hold the scroll: it is
						// gone back to once they are in, unless the reader has done
						// anything meanwhile.
						const touched = new AbortController();
						const stop = () => touched.abort();
						ended.signal.addEventListener("abort", stop);
						for (const kind of ["pointerdown", "wheel", "keydown"])
							window.addEventListener(kind, stop, {
								capture: true,
								passive: true,
								signal: touched.signal,
							});
						v.pagesPromise
							?.then(() => {
								if (cancelled || touched.signal.aborted || v.hasEqualPageSizes)
									return;
								// "Fit width" was worked out for the first page: a wider one
								// came back running off the screen.
								if (!numeric) {
									v.currentPageNumber = Math.min(saved.page, doc.numPages);
									v.currentScaleValue = saved.scale;
								}
								goBack();
							})
							.catch(() => {})
							.finally(stop);
					} else {
						const jumped = v.currentPageNumber;
						// Pages turned are read a whole page at a time.
						v.currentScaleValue = turnsPages(flowRef.current)
							? "page-fit"
							: defaultZoom.current;
						if (jumped > 1 && jumped <= v.pagesCount)
							v.currentPageNumber = jumped;
					}
					setRotation(v.pagesRotation);
				});
				// The pictures of each page are read once, the first time it is
				// drawn on coloured paper.
				const pictures = new Map<number, Promise<Box[]>>();
				boxesOf.current = (view: DrawnPage) => {
					const page = view.pdfPage;
					if (!page) return Promise.resolve([]);
					let boxes = pictures.get(view.id);
					if (!boxes) {
						boxes = findPictures(page, pdfjs.OPS).catch(() => []);
						pictures.set(view.id, boxes);
					}
					return boxes;
				};
				keepPictures.current = (view: DrawnPage) => {
					const page = view.pdfPage;
					if (!tintedRef.current || !page) return;
					boxesOf
						.current(view)
						.then((found) => {
							if (!cancelled && view.div.isConnected)
								placePictures(page, view.div, found, view.viewport.rotation);
						})
						.catch(() => {})
						.finally(() => {
							if (!isDesktop && !cancelled) page.cleanup();
						});
				};
				if (!isDesktop)
					copies.current = new PageCopies(doc, {
						viewOf: (n) => v.getPageView(n - 1) as DrawnPage | undefined,
						current: () => v.currentPageNumber,
						rotation: () => v.pagesRotation,
						layers: () => v.optionalContentConfigPromise,
						busy: () => {
							const ext = v as unknown as MobileCacheViewer;
							for (const id of ext._getVisiblePages?.().ids ?? []) {
								const view = v.getPageView(id - 1) as DrawnPage | undefined;
								if (view?.renderingState !== RENDERED) return true;
							}
							for (const view of ext.getCachedPageViews?.() ?? [])
								if (![UNDRAWN, RENDERED].includes(view.renderingState))
									return true;
							return false;
						},
						keepsColours: async (page) => {
							if (!tintedRef.current) return false;
							const [x0, y0, x1, y1] = page.view;
							const boxes = await findPictures(page, pdfjs.OPS);
							const covered = boxes.reduce(
								(sum, [ax, ay, bx, by]) =>
									sum + Math.abs((bx - ax) * (by - ay)),
								0,
							);
							return covered > Math.abs((x1 - x0) * (y1 - y0)) / 2;
						},
					});
				// On phones, pdf.js's default 10-page cache holds up to 10 full
				// canvases and decoded bitmaps at once, exhausting Android WebView
				// memory and clogging the worker with offscreen renders during fast
				// scrolling (#106). Keep visible pages plus a tight neighbor window
				// matching pdf.js's pre-render horizon, and release distant pages.
				const trimMobilePages = () => {
					if (isDesktop || resizing.current) return;
					const ext = v as unknown as MobileCacheViewer;
					const cached = ext.getCachedPageViews?.();
					if (!cached || cached.size === 0) return;
					const cur = v.currentPageNumber;
					const margin = v.spreadMode !== SPREAD_NONE ? 2 : 1;
					let hasCandidate = false;
					for (const view of cached) {
						if (
							view.renderingState !== UNDRAWN &&
							(view.id < cur - margin || view.id > cur + margin)
						) {
							hasCandidate = true;
							break;
						}
					}
					if (!hasCandidate) return;
					const visible = ext._getVisiblePages?.();
					const visibleIds = visible?.ids;
					if (!visibleIds || visibleIds.size === 0) return;
					const first = visible.first?.id ?? cur;
					const last = visible.last?.id ?? cur;
					const minKeep = first - margin;
					const maxKeep = last + margin;
					for (const view of cached) {
						if (view.renderingState === UNDRAWN) continue;
						if (visibleIds.has(view.id)) continue;
						if (view.id >= minKeep && view.id <= maxKeep) continue;
						view.destroy?.();
					}
				};
				const onScreen = (id: number) =>
					(v as unknown as MobileCacheViewer)
						._getVisiblePages?.()
						.ids.has(id) ?? true;
				const isSizeSteady = () =>
					!resizing.current &&
					container.current?.clientWidth === lastSize.current.w &&
					container.current?.clientHeight === lastSize.current.h &&
					window.innerWidth === lastWinSize.current.w &&
					window.innerHeight === lastWinSize.current.h;
				// pdf.js clears a page's own layers before it draws it again.
				eventBus.on("pagerender", (e: { source: DrawnPage }) => {
					copies.current?.drawing(e.source);
					paintPage.current(e.source);
					trimMobilePages();
				});
				eventBus.on(
					"pagerendered",
					(e: { source: DrawnPage; cssTransform?: boolean }) => {
						firstDraw.current?.();
						firstDraw.current = null;
						if (tintedRef.current) {
							keepPictures.current(e.source);
						} else if (!isDesktop && !e.cssTransform) {
							// Canvas is painted; release worker-transferred decoded bitmaps
							// right away instead of holding them alongside the canvas (#106).
							e.source.pdfPage?.cleanup();
						} else if (!e.cssTransform && !onScreen(e.source.id)) {
							// Drawn ahead of the reader: its pictures, tens of megabytes
							// each, are not needed again for a zoom any time soon.
							e.source.pdfPage?.cleanup();
						}
						paintPage.current(e.source);
						for (const fn of onPageDrawn.current) fn();
						if (!e.cssTransform) copies.current?.drawn(e.source);
						trimMobilePages();
					},
				);
				eventBus.on(
					"pagechanging",
					(e: { pageNumber: number; pageLabel?: string | null }) => {
						setPage(e.pageNumber);
						setPageLabel(e.pageLabel ?? null);
						if (isSizeSteady() && steady.current?.page !== e.pageNumber) {
							steady.current = {
								page: e.pageNumber,
								spot: {
									page: e.pageNumber,
									top: Number.NaN,
									left: Number.NaN,
								},
							};
						}
					},
				);
				eventBus.on("rotationchanging", (e: { pagesRotation: number }) => {
					copies.current?.clear();
					setRotation(e.pagesRotation);
				});
				eventBus.on(
					"scalechanging",
					(e: { scale: number; presetValue?: string }) => {
						// "Automatic" is fit width until that passes 125%.
						const fitsWidth =
							e.presetValue === "page-width" ||
							(e.presetValue === "auto" &&
								Math.abs(e.scale - fitWidthRef.current()) < 0.01);
						setScale(e.scale);
						setPresetName(fitsWidth ? "page-width" : (e.presetValue ?? ""));
						setScaleLabel(
							fitsWidth
								? t("Fit width")
								: e.presetValue === "page-fit"
									? t("Whole page")
									: `${Math.round(e.scale * 100)}%`,
						);
					},
				);
				/** The place not yet handed on (it waits for a pause). */
				let unsaved: Extract<Position, { kind: "pdf" }> | null = null;
				const savePlace = () => {
					capturePosition.cancel();
					if (!unsaved || !rememberRef.current) return;
					// How the pages are laid out is read now: a change of it moves
					// the pages first, and is only then what these refs say.
					const pos: Position = {
						...unsaved,
						...(spreadRef.current ? { spread: true } : {}),
						...(spreadRef.current && coverRef.current ? { cover: true } : {}),
						...(cropRef.current ? { crop: cropRef.current } : {}),
						...(sideLockRef.current ? { sideLock: true } : {}),
					};
					unsaved = null;
					positionRef.current = pos;
					onPositionRef.current(pos);
				};
				eventBus.on(
					"updateviewarea",
					(e: {
						location?: {
							pageNumber: number;
							scale: number | string;
							top: number;
							left: number;
							rotation: number;
						};
					}) => {
						const loc = e.location;
						const sizeSteady = isSizeSteady();
						copies.current?.moved();
						if (loc) {
							here.current = {
								page: loc.pageNumber,
								top: loc.top,
								left: loc.left,
							};
							// Not while the container or window is changing size or settling:
							// a scroll the layout clamped or reset before refit is not where
							// the reader was.
							if (sizeSteady) {
								steady.current = {
									page: v.currentPageNumber,
									spot: here.current,
								};
							}
						}
						trimMobilePages();
						if (!loc || !rememberRef.current || !sizeSteady) return;
						unsaved = {
							kind: "pdf",
							page: loc.pageNumber,
							scale: String(loc.scale),
							top: loc.top,
							left: loc.left,
							rotation: loc.rotation,
							pages: doc.numPages,
						};
						capturePosition.schedule(savePlace);
					},
				);
				eventBus.on(
					"updatefindmatchescount",
					(e: { matchesCount: { current: number; total: number } }) =>
						setFind((f) => ({
							...f,
							total: e.matchesCount.total,
							current: e.matchesCount.current - 1,
							busy: false,
						})),
				);
				eventBus.on(
					"updatefindcontrolstate",
					(e: {
						state: number;
						matchesCount: { current: number; total: number };
					}) =>
						setFind((f) => ({
							...f,
							busy: e.state === 3, // FindState.PENDING
							total: e.matchesCount?.total ?? f.total,
							current: (e.matchesCount?.current ?? f.current + 1) - 1,
						})),
				);

				relayout.current = (scale) => {
					pictures.clear();
					copies.current?.clear();
					relaidAt.current = {
						page: v.currentPageNumber,
						scale: scale ?? v.currentScaleValue,
						rotation: v.pagesRotation,
					};
					v.setDocument(doc);
				};
				const show = () => {
					v.setDocument(doc);
					linkService.setDocument(doc);
				};
				doc
					.getPage(1)
					.then((first) => !cancelled && setCropAvailable(canCrop(first)))
					.catch(() => {});
				// A document read with its margins cropped opens that way.
				if (cropRef.current) {
					const version = ++cropVersion.current;
					const current = () => !cancelled && cropVersion.current === version;
					cropPages(doc, cropRef.current, current)
						.then(({ stop }) => {
							if (cancelled) return stop();
							if (current()) cropStop.current = stop;
							else stop();
							show();
						})
						.catch(() => {
							if (!cancelled) show();
						});
				} else show();
				// A document that numbers its own pages ("iv", "A-3") is read by
				// those numbers.
				doc
					.getPageLabels()
					.then((labels) => {
						if (cancelled || !labels) return;
						v.setPageLabels(labels);
						// pdf.js drops a list that does not match the page count.
						pageLabels.current = labels.length === doc.numPages ? labels : null;
						namePages();
						setPageLabel(v.currentPageLabel);
					})
					.catch(() => {});
				cleanup = () => {
					// Left within the pause after the last scroll: that place counts.
					savePlace();
					stopNaming();
					pageLabels.current = null;
					copies.current?.end();
					copies.current = null;
					v.cleanup();
					// Letting go of the document is what takes the viewer's own
					// listeners off the page: its "copy" listener on `document`, and
					// each text layer's entry in pdf.js's list of them (TextLayerBuilder
					// keeps one for the whole app). Without it those kept every
					// closed document's pages, thousands of elements, for the rest of
					// the run.
					v.setDocument(null as unknown as PDFDocumentProxy);
					linkService.setDocument(null);
					ended.abort();
					cropVersion.current++;
					cropStop.current?.();
					cropStop.current = null;
				};
			})
			.catch((err) => {
				if (cancelled) return;
				setFault(err);
				setStatus("error");
				brokenRef.current?.();
			});
		return () => {
			cancelled = true;
			cleanup();
			pdfViewer.current = null;
		};
	}, [doc, capturePosition]);

	// --- zoom: the shared engine drives pdf.js's scale ---
	const setPreset = (value: "page-width" | "page-fit") => {
		if (pdfViewer.current) pdfViewer.current.currentScaleValue = value;
	};
	const commit = useCallback((z: number) => {
		const v = pdfViewer.current;
		if (!v) return;
		// Pages resize at once and keep their stretched bitmap until the
		// sharp one is ready, so nothing blanks while it re-renders. The
		// zoom commits once, when a gesture ends: the sharp pages are drawn
		// straight away rather than after a wait.
		v.updateScale({ scaleFactor: z / v.currentScale });
	}, []);
	/** The scale at which the current page (or pair) fills the width. */
	const fitWidthScale = () => {
		const v = pdfViewer.current;
		const box = container.current;
		const view = v?.getPageView(v.currentPageNumber - 1) as
			| { width: number; scale: number }
			| undefined;
		if (!v || !box || !view?.width) return 1;
		const across = v.spreadMode === SPREAD_NONE ? 1 : 2;
		return (box.clientWidth / (view.width * across)) * view.scale;
	};
	fitWidthRef.current = fitWidthScale;
	/** A tap on the page itself: it turns the page, or the bars come and
	 * go. */
	const tapPage = (x: number) => {
		// Pages turned a page at a time turn with a tap on either side,
		// and so do pages down a scroll where the reader asked for it.
		const box = container.current?.getBoundingClientRect();
		if ((turnsPages(flowRef.current) || settings.tapToTurn) && box) {
			const at = (x - box.left) / box.width;
			if (at < 0.25) return turn(-1);
			if (at > 0.75) return turn(1);
		}
		setChromeHidden((h) => !h);
	};
	const { zoomBy, zoomTo, settle } = useZoom({
		fromCorner: true,
		scroller: container,
		content: viewerEl,
		stage: viewerEl,
		zoom: 1,
		get: () => pdfViewer.current?.currentScale ?? 1,
		commit,
		onSettle: () => pdfViewer.current?.update(),
		hud,
		min: MIN_SCALE,
		max: MAX_SCALE,
		// Pages scale; the gaps between them do not. Anchor to the page.
		anchor: (x, y) =>
			document.elementFromPoint(x, y)?.closest<HTMLElement>(".page") ??
			(pdfViewer.current?.getPageView(pdfViewer.current.currentPageNumber - 1)
				?.div as HTMLElement | undefined) ??
			null,
		onTap: (_target, x, y) => {
			if (marksVisibleRef.current && marking.current?.tap(x, y)) return;
			const rest = () => tapPage(x);
			if (hasForm) openField(x, y).then((opened) => opened || rest(), rest);
			else rest();
		},
		onDoubleTap: (x, y) => {
			const v = pdfViewer.current;
			if (!v) return;
			const fitted = ["page-width", "page-fit", "auto"].includes(
				v.currentScaleValue,
			);
			if (fitted) zoomBy(2, [x, y]);
			else zoomTo(fitWidthScale(), [x, y], () => setPreset("page-width"));
		},
		onReset: () =>
			zoomTo(fitWidthScale(), undefined, () => setPreset("page-width")),
		enabled: status === "ready",
		active,
	});

	// --- find ---
	const runFind = useCallback(
		(query: string, again: boolean, previous = false) => {
			bus.current?.dispatch("find", {
				source: null,
				type: again ? "again" : "",
				query,
				caseSensitive: matchCase,
				entireWord: wholeWords,
				highlightAll: true,
				findPrevious: previous,
				matchDiacritics: false,
			});
		},
		[matchCase, wholeWords],
	);
	const pagesRef = useRef(pages);
	pagesRef.current = pages;
	useEffect(() => {
		if (!findOpen) return;
		const delay = pagesRef.current <= 50 ? 0 : 50;
		const t = window.setTimeout(() => runFind(find.query, false), delay);
		return () => window.clearTimeout(t);
	}, [find.query, findOpen, runFind]);
	const openFind = (query?: string) => {
		if (query) setFind((f) => ({ ...f, query, busy: true }));
		setFindOpen(true);
	};
	const closeFind = () => {
		setFindOpen(false);
		setFind({ query: "", total: 0, current: -1 });
		runFind("", false);
	};

	/** How the page read is seen: for Mark up to open the same way. */
	const spotNow = useCallback(() => {
		const v = pdfViewer.current;
		const box = container.current?.getBoundingClientRect();
		const view = v?.getPageView(v.currentPageNumber - 1) as
			| { div?: HTMLElement }
			| undefined;
		const r = view?.div?.getBoundingClientRect();
		if (!box || !r?.width) return null;
		const share = (x: number) => Math.min(0.95, Math.max(0, x));
		return {
			width: r.width,
			u: share((box.left - r.left) / r.width),
			v: share((box.top - r.top) / r.height),
		};
	}, []);

	const goTo = (n: number) => {
		cancelResize.current();
		settle();
		const v = pdfViewer.current;
		if (v && n >= 1 && n <= pages) v.currentPageNumber = n;
	};
	/** The next or the previous page, or pair of pages; `fromFoot` shows
	 * it from its foot (back a page from the top of one zoomed in). */
	const turn = (dir: 1 | -1, fromFoot = false) => {
		cancelResize.current();
		settle();
		const v = pdfViewer.current;
		if (dir > 0) v?.nextPage();
		else v?.previousPage();
		if (fromFoot)
			requestAnimationFrame(() => {
				const box = container.current;
				if (box) box.scrollTop = box.scrollHeight;
			});
	};
	const turnRef = useRef(turn);
	turnRef.current = turn;
	const rotate = (by: 90 | -90) => {
		const v = pdfViewer.current;
		if (v) v.pagesRotation = (v.pagesRotation + by + 360) % 360;
	};
	const toggleSpread = () => {
		const v = pdfViewer.current;
		if (!v) return;
		const next = !spreadRef.current;
		setSpread(next);
		v.scrollMode = scrollMode(flowRef.current, next);
		v.spreadMode = next
			? coverRef.current
				? SPREAD_EVEN
				: SPREAD_ODD
			: SPREAD_NONE;
		// A pair needs the width one page had: fit it again.
		v.currentScaleValue = turnsPages(flowRef.current)
			? "page-fit"
			: "page-width";
	};
	/** Crop the pages as `next` says (null: not at all). */
	const applyCrop = async (next: CropChoice | null) => {
		if (!doc) return;
		const version = ++cropVersion.current;
		const current = () => cropVersion.current === version;
		cropStop.current?.();
		cropStop.current = null;
		cropRef.current = next;
		setCrop(next);
		if (next) {
			try {
				const { stop, trimmed } = await cropPages(doc, next, current);
				if (!current()) return stop();
				if (!trimmed) {
					// Say so, rather than show the switch on and the pages as
					// they were.
					stop();
					cropRef.current = null;
					setCrop(null);
					toast(t("Nothing to crop on these pages"), {
						label: t("Crop by hand"),
						run: () => setCropping(true),
					});
					return;
				}
				cropStop.current = stop;
			} catch {
				if (!current()) return;
				cropRef.current = null;
				setCrop(null);
				return;
			}
		}
		// The point of cropping is a page that fills the screen.
		relayout.current(turnsPages(flowRef.current) ? "page-fit" : "page-width");
	};
	const toggleCrop = () => {
		void applyCrop(cropOn(cropRef.current) ? null : { auto: true });
	};
	/** Nothing is laid out again, so pdf.js says nothing: keep the choice
	 * with the place now. */
	const toggleSideLock = () => {
		const next = !sideLockRef.current;
		sideLockRef.current = next;
		setSideLock(next);
		const p = positionRef.current;
		if (!rememberRef.current || p?.kind !== "pdf") return;
		const { sideLock: _, ...rest } = p;
		const pos: Position = next ? { ...rest, sideLock: true } : rest;
		positionRef.current = pos;
		onPositionRef.current(pos);
	};
	const toggleCover = () => {
		const v = pdfViewer.current;
		if (!v) return;
		const next = !coverRef.current;
		setCover(next);
		v.spreadMode = next ? SPREAD_EVEN : SPREAD_ODD;
	};

	// The pages change from a scroll to a row or to one at a time, or
	// back, while reading.
	const shownFlow = useRef(flow);
	useEffect(() => {
		const v = pdfViewer.current;
		if (!v || shownFlow.current === flow) return;
		const was = shownFlow.current;
		shownFlow.current = flow;
		const at =
			(resizing.current ? resizeAnchor.current?.page : steady.current?.page) ??
			v.currentPageNumber;
		v.scrollMode = scrollMode(flow, spreadRef.current);
		// From a row to one at a time (or back) the whole page stays.
		if (turnsPages(flow) !== turnsPages(was))
			v.currentScaleValue = turnsPages(flow) ? "page-fit" : defaultZoom.current;
		if (at >= 1 && at <= v.pagesCount) {
			v.currentPageNumber = at;
			v.update();
		}
		const frame = requestAnimationFrame(() => {
			const live = pdfViewer.current;
			if (
				live &&
				at >= 1 &&
				at <= live.pagesCount &&
				live.currentPageNumber !== at
			) {
				live.currentPageNumber = at;
				live.update();
			}
		});
		return () => cancelAnimationFrame(frame);
	}, [flow]);

	// Whether the page on show fits the screen (then a swipe snaps to
	// the next one). Skip layout reads on page turns when the page
	// width and spread mode have not changed.
	const lastPageDim = useRef<{ w: number; spread: number } | null>(null);
	const measureFit = useCallback((force = true) => {
		const v = pdfViewer.current;
		const box = container.current;
		const view = v?.getPageView(v.currentPageNumber - 1) as
			| { width: number }
			| undefined;
		if (!v || !box || !view?.width) return;
		if (
			!force &&
			lastPageDim.current &&
			lastPageDim.current.w === view.width &&
			lastPageDim.current.spread === v.spreadMode
		)
			return;
		lastPageDim.current = { w: view.width, spread: v.spreadMode };
		const across = v.spreadMode === SPREAD_NONE ? 1 : 2;
		setFits(view.width * across <= box.clientWidth + 2);
	}, []);

	/** Where each page (or pair) begins down the scroll: Space and Page
	 * Down stop there, so a page is not left part way down the screen. */
	const pageTops = () => {
		const box = container.current;
		const v = pdfViewer.current;
		if (!box || !v) return [];
		const cur = Math.max(0, v.currentPageNumber - 1);
		const from = Math.max(0, cur - 6);
		const to = Math.min(v.pagesCount - 1, cur + 6);
		const tops: number[] = [];
		for (let i = from; i <= to; i++) {
			const page = (v.getPageView(i) as DrawnPage | undefined)?.div;
			if (!page) continue;
			// From the layout, not the screen: a zoom that is still gliding
			// into place moves the pages on screen, not where they are.
			let top = 0;
			for (
				let at: HTMLElement | null = page;
				at && at !== box;
				at = at.offsetParent as HTMLElement | null
			)
				top += at.offsetTop;
			if (top !== tops[tops.length - 1]) tops.push(top);
		}
		return tops;
	};

	// Back through the links followed, and forward again.
	const step = (dir: -1 | 1) => {
		cancelResize.current();
		const v = pdfViewer.current;
		const { back, forward } = trail.current;
		const from = dir < 0 ? back : forward;
		const to = from[from.length - 1];
		if (!v || !to) return;
		const now = here.current;
		trail.current =
			dir < 0
				? {
						back: back.slice(0, -1),
						forward: now ? [...forward, now] : forward,
					}
				: {
						back: now ? [...back, now] : back,
						forward: forward.slice(0, -1),
					};
		setSteps({
			back: trail.current.back.length,
			forward: trail.current.forward.length,
		});
		v.scrollPageIntoView({
			pageNumber: Math.min(Math.max(1, to.page), v.pagesCount),
			destArray: [null, { name: "XYZ" }, to.left, to.top, null],
			allowNegativeOffset: true,
		});
	};
	const stepRef = useRef(step);
	stepRef.current = step;
	// System Back (and Alt+Left, a mouse's back button) retraces a link
	// before it leaves the document; the arrow in the bar still closes it.
	useBackClose("pdf-trail", active && steps.back > 0, () =>
		stepRef.current(-1),
	);
	useEffect(() => {
		if (!trailHint) return;
		const timer = window.setTimeout(() => setTrailHint(false), TRAIL_HINT_MS);
		return () => window.clearTimeout(timer);
	}, [trailHint]);
	// Alt+Right goes forward again, and so does a mouse's forward button
	// (its back button is the browser's Back, above).
	useEffect(() => {
		if (!active || !steps.forward) return;
		const onKey = (e: KeyboardEvent) => {
			if (
				!ownsKeys() ||
				!e.altKey ||
				e.ctrlKey ||
				e.metaKey ||
				e.key !== "ArrowRight"
			)
				return;
			e.preventDefault();
			stepRef.current(1);
		};
		const onMouse = (e: MouseEvent) => {
			if (e.button !== 4 || !ownsKeys()) return;
			e.preventDefault();
			stepRef.current(1);
		};
		document.addEventListener("keydown", onKey);
		window.addEventListener("mouseup", onMouse);
		return () => {
			document.removeEventListener("keydown", onKey);
			window.removeEventListener("mouseup", onMouse);
		};
	}, [active, steps.forward]);

	// A mouse wheel turns pages turned a page at a time when there is
	// nothing to scroll down to; a trackpad's small steps add up to a page.
	useEffect(() => {
		const el = container.current;
		if (!el || !paged || status !== "ready") return;
		let sum = 0;
		let last = 0;
		let scrolled = 0;
		const onWheel = (e: WheelEvent) => {
			if (e.ctrlKey || e.metaKey) return;
			if (Math.abs(e.deltaX) >= Math.abs(e.deltaY)) return;
			// A page taller than the screen scrolls to its foot first; the
			// wheel turns it there once the scroll has come to rest.
			const tall = el.scrollHeight > el.clientHeight + 8;
			if (tall) {
				const room =
					e.deltaY > 0
						? el.scrollHeight - el.clientHeight - el.scrollTop
						: el.scrollTop;
				if (room > 1 || e.timeStamp - scrolled < WHEEL_REST) {
					scrolled = e.timeStamp;
					sum = 0;
					return;
				}
			}
			e.preventDefault();
			if (e.timeStamp - last > 400) sum = 0;
			last = e.timeStamp;
			sum += e.deltaY;
			if (Math.abs(sum) < 60) return;
			const dir = Math.sign(sum) as 1 | -1;
			turnRef.current(dir, tall && dir < 0);
			scrolled = e.timeStamp;
			sum = 0;
		};
		// Pages shown one (or one pair) at a time do not scroll: a swipe
		// across turns them. Pages in a row scroll and snap on their own.
		let start: { x: number; y: number } | null = null;
		const onStart = (e: TouchEvent) => {
			start =
				e.touches.length === 1
					? { x: e.touches[0].clientX, y: e.touches[0].clientY }
					: null;
		};
		const onEnd = (e: TouchEvent) => {
			const from = start;
			start = null;
			const touch = e.changedTouches[0];
			if (!from || !touch || el.scrollWidth > el.clientWidth + 1) return;
			const dx = touch.clientX - from.x;
			const dy = touch.clientY - from.y;
			if (Math.abs(dx) > SWIPE && Math.abs(dx) > 2 * Math.abs(dy))
				turnRef.current(dx < 0 ? 1 : -1);
		};
		el.addEventListener("wheel", onWheel, { passive: false });
		el.addEventListener("touchstart", onStart, { passive: true });
		el.addEventListener("touchend", onEnd);
		return () => {
			el.removeEventListener("wheel", onWheel);
			el.removeEventListener("touchstart", onStart);
			el.removeEventListener("touchend", onEnd);
		};
	}, [paged, status]);

	// The single keys of a reader, on a desktop. By position, not by
	// letter, so they work whatever the keyboard's language.
	const keyRef = useRef({
		rotate,
		toggleSpread,
		canMark: rights.mark,
		roomForTwo: false,
	});
	// Rotate: R and Shift+R, and Ctrl+] and Ctrl+[ as in Edge and Chrome
	// (on a Mac ⌘R and ⌘L, as in Preview: ⌘] and ⌘[ turn the pages
	// there). Whatever keys the reader gave them (lib/shortcuts).
	const rotateRef = useRef(rotate);
	rotateRef.current = rotate;
	useEffect(() => {
		if (!active || status !== "ready") return;
		const onKey = (e: KeyboardEvent) => {
			if (!ownsKeys()) return;
			if (matches(e, "rotate")) rotateRef.current(90);
			else if (matches(e, "rotateLeft")) rotateRef.current(-90);
			else return;
			e.preventDefault();
		};
		document.addEventListener("keydown", onKey);
		return () => document.removeEventListener("keydown", onKey);
	}, [active, status]);

	// Pages already drawn when the paper takes a colour get their
	// pictures back now; the rest as they are drawn.
	const tinted = tintedRef.current;
	const paperColour = resolvePageColor(settings.pageColor, theme);
	// biome-ignore lint/correctness/useExhaustiveDependencies: the copies were made for the last paper
	useEffect(() => copies.current?.clear(), [paperColour]);
	useEffect(() => {
		const v = pdfViewer.current;
		if (!tinted || !v) return;
		for (let i = 0; i < v.pagesCount; i++) {
			const view = v.getPageView(i) as DrawnPage | undefined;
			if (view?.renderingState === RENDERED) keepPictures.current(view);
		}
	}, [tinted]);
	// A small picture of the first page, for Recents. Never of a file
	// with a password, nor one the app isn't keeping a list of.
	const thumbFor = file?.id;
	const thumbFile = file?.file.reopen.kind !== "memory" && !file?.ephemeral;
	useEffect(() => {
		if (!doc || !thumbFor || !markDoc?.persist || !thumbFile) return;
		if (!settings.keepRecents) return;
		let live = true;
		// When the pages on screen are drawn and the reader is reading:
		// it is never worth slowing the first page down for.
		const timer = window.setTimeout(async () => {
			try {
				await new Promise<void>((done) =>
					window.requestIdleCallback
						? window.requestIdleCallback(() => done(), { timeout: 3000 })
						: done(),
				);
				if (!live || (await loadThumb(thumbFor)) || !live) return;
				const first = await doc.getPage(1);
				const { bytes } = await drawPage(first, {
					dpi: 32,
					type: "image/jpeg",
					viewportOf: (params) => whole(first, () => first.getViewport(params)),
				});
				let text = "";
				const step = 0x8000;
				for (let at = 0; at < bytes.length; at += step)
					text += String.fromCharCode(...bytes.subarray(at, at + step));
				if (live) saveThumb(thumbFor, `data:image/jpeg;base64,${btoa(text)}`);
			} catch {
				// Best-effort thumbnail; skip silently on close or render error.
			}
		}, 1500);
		return () => {
			live = false;
			window.clearTimeout(timer);
		};
	}, [doc, thumbFor, thumbFile, markDoc?.persist, settings.keepRecents]);

	// A scan has no words to search or select, and a form wants signing.
	// Asked of the page on show, a moment after it settles, so paging
	// through costs nothing.
	// Once one page was found to be a scan, the others without words are
	// taken for the same: asking reads all the drawing steps of the page,
	// which on a page that is one big photo is costly on a phone.
	const scanned = useRef<PDFDocumentProxy | null>(null);
	useEffect(() => {
		if (!doc || status !== "ready") return;
		let live = true;
		let timer = 0;
		const run = async () => {
			try {
				const proxy = await doc.getPage(page);
				const { items } = await proxy.getTextContent();
				if (!live) return;
				const words = items as Array<{ str?: string }>;
				const notes = rights.fill
					? ((await proxy.getAnnotations()) as PageNote[])
					: [];
				if (!live) return;
				let next: "scan" | "fill" | "sign" | null = null;
				if (hasForm && hasFieldsToFill(notes)) next = "fill";
				if (!next && !hasOwnText(words) && scanned.current === doc) {
					next = "scan";
				} else if (!next && !hasOwnText(words)) {
					const { pdfjs } = await loadEngine();
					try {
						if (await looksScanned(proxy, pdfjs.OPS)) {
							next = "scan";
							scanned.current = doc;
						}
					} finally {
						// Release the extra OPLIST decode on phones right away (#106).
						if (!isDesktop) proxy.cleanup();
					}
				}
				if (!next && rights.fill && signedRef.current !== true) {
					if (notes.some(signatureField) || pageAsksForSignature(words)) {
						if (signedRef.current === false) {
							next = "sign";
						} else if (
							signedRef.current === null &&
							docSizeRef.current <= SCAN_EAGERLY_UP_TO
						) {
							const alreadySigned = await signatureScan.current();
							if (!live) return;
							if (!alreadySigned) next = "sign";
						}
					}
				}
				if (live) setOffer(next);
			} catch {
				if (live) setOffer(null);
			}
		};
		const schedule = () => {
			window.clearTimeout(timer);
			timer = window.setTimeout(() => void run(), 500);
		};
		// Wait until the page has finished drawing before inspecting its
		// operator list, so scan detection never competes with active page
		// rendering in the PDF worker on slow phones (#106).
		const view = pdfViewer.current?.getPageView(page - 1) as
			| DrawnPage
			| undefined;
		let waitBus: EventBus | null = null;
		let onRendered:
			| ((e: { pageNumber?: number; source?: DrawnPage }) => void)
			| null = null;
		if (!view || view.renderingState === RENDERED) {
			schedule();
		} else if (bus.current) {
			waitBus = bus.current;
			onRendered = (e) => {
				if ((e.pageNumber ?? e.source?.id) !== page) return;
				if (onRendered) waitBus?.off("pagerendered", onRendered);
				onRendered = null;
				if (live) schedule();
			};
			waitBus.on("pagerendered", onRendered);
		} else {
			schedule();
		}
		return () => {
			live = false;
			window.clearTimeout(timer);
			if (waitBus && onRendered) waitBus.off("pagerendered", onRendered);
		};
	}, [doc, status, page, rights.fill, hasForm]);

	// --- marks on the pages ---
	const mapOf = (view: DrawnPage): PageMap | null =>
		view.pdfPage ? pageMap(view.pdfPage, view.viewport) : null;
	const measureLabel = useRef<MarkLabel>(() => undefined);
	measureLabel.current = (mark, pw, ph) =>
		mark.kind === "measure"
			? labelOf(mark, pw, ph, marks.scales[mark.page])
			: undefined;
	paintPage.current = (view) => {
		const map = mapOf(view);
		if (!map) return;
		const index = view.id - 1;
		const list = marks.list.filter((mark) => mark.page === index);
		const target = pulse.current;
		paintMarks(view.div, list, map, {
			pulse: target,
			label: measureLabel.current,
		});
		if (target && list.some((mark) => mark.id === target)) pulse.current = null;
	};
	const markList = marks.list;
	// biome-ignore lint/correctness/useExhaustiveDependencies: drawn again whenever the marks change
	useEffect(() => {
		const v = pdfViewer.current;
		if (!v) return;
		for (let i = 0; i < v.pagesCount; i++) {
			const view = v.getPageView(i) as DrawnPage | undefined;
			if (view?.renderingState === RENDERED) paintPage.current(view);
		}
	}, [markList, marks.scales]);

	const spotOf = useCallback((pageNumber: number) => {
		const view = pdfViewer.current?.getPageView(pageNumber - 1) as
			| DrawnPage
			| undefined;
		const map = view?.pdfPage ? pageMap(view.pdfPage, view.viewport) : null;
		return view && map ? { div: view.div, map } : null;
	}, []);

	/** The mark under a point of the screen, the newest on top. */
	const markAt = useCallback(
		(x: number, y: number) => {
			const pageDiv = document
				.elementsFromPoint(x, y)
				.find((el) => el.classList.contains("page")) as HTMLElement | undefined;
			const n = Number(pageDiv?.dataset.pageNumber);
			const spot = n ? spotOf(n) : null;
			if (!spot) return null;
			const box = spot.div.getBoundingClientRect();
			const { map } = spot;
			const [u, v] = toShown(
				map,
				((x - box.left) / box.width) * map.width,
				((y - box.top) / box.height) * map.height,
			);
			// A finger's width, whatever the zoom.
			const reach = (8 * map.pw) / box.width;
			const list = marksRef.current.list;
			for (let i = list.length - 1; i >= 0; i--) {
				const mark = list[i];
				if (mark.page === n - 1 && markHit(mark, u, v, map.pw, map.ph, reach))
					return mark;
			}
			return null;
		},
		[spotOf],
	);

	/** The picture under a point of the screen: too small to be worth
	 * looking at closer is passed over, and the smallest of several wins. */
	const pictureAt = async (
		x: number,
		y: number,
	): Promise<PictureSpot | null> => {
		const v = pdfViewer.current;
		const open = file?.openOver;
		const pageDiv = document
			.elementsFromPoint(x, y)
			.find((el) => el.classList.contains("page")) as HTMLElement | undefined;
		const n = Number(pageDiv?.dataset.pageNumber);
		const view = n
			? (v?.getPageView(n - 1) as DrawnPage | undefined)
			: undefined;
		if (!view?.pdfPage || !open) return null;
		const box = view.div.getBoundingClientRect();
		const [px, py] = view.viewport.convertToPdfPoint(
			((x - box.left) / box.width) * view.viewport.width,
			((y - box.top) / box.height) * view.viewport.height,
		);
		const scale = view.viewport.scale;
		const hits = (await boxesOf.current(view)).filter(
			([x0, y0, x1, y1]) =>
				px >= x0 &&
				px <= x1 &&
				py >= y0 &&
				py <= y1 &&
				(x1 - x0) * scale >= MIN_PICTURE &&
				(y1 - y0) * scale >= MIN_PICTURE,
		);
		if (!hits.length) return null;
		const [smallest] = hits.sort(
			(a, b) => (a[2] - a[0]) * (a[3] - a[1]) - (b[2] - b[0]) * (b[3] - b[1]),
		);
		const page = view.pdfPage;
		return {
			open: () => {
				cutPicture(page, smallest)
					.then((bytes) =>
						open(
							requestForBytes(
								`${splitName(name)[0]} ${t("p. {n}", { n })}.png`,
								bytes,
							),
						),
					)
					.catch(() => toast(t("Couldn't show this picture")));
			},
		};
	};

	const openFieldRef = useRef<(x: number, y: number) => Promise<boolean>>(
		async () => false,
	);
	// A click on a mark, or on a field of a form. A tap on a phone comes
	// through `onTap`.
	useEffect(() => {
		if (!scrollBox) return;
		const onClick = (e: MouseEvent) => {
			if ((e as PointerEvent).pointerType === "touch" || e.button !== 0) return;
			if ((e.target as Element).closest("a, .annotationLayer section")) return;
			if (marksVisibleRef.current && marking.current?.tap(e.clientX, e.clientY))
				return;
			if (!window.getSelection()?.toString())
				openFieldRef.current(e.clientX, e.clientY).catch(() => {});
		};
		scrollBox.addEventListener("click", onClick);
		return () => scrollBox.removeEventListener("click", onClick);
	}, [scrollBox]);

	/** Go to a mark and draw the eye to it. */
	const showMark = (mark: DocMark) => {
		cancelResize.current();
		const v = pdfViewer.current;
		if (!v) return;
		setMarksOpen(false);
		pulse.current = mark.id;
		const spot = spotOf(mark.page + 1);
		const view = v.getPageView(mark.page) as DrawnPage | undefined;
		if (!spot || !view) {
			v.currentPageNumber = mark.page + 1;
			return;
		}
		const place =
			mark.kind === "ink" || mark.kind === "measure"
				? mark.points[0]
				: "boxes" in mark
					? ([mark.boxes[0].x, mark.boxes[0].y] as [number, number])
					: ([mark.x, mark.y] as [number, number]);
		const [x, y] = toDrawn(spot.map, place[0], place[1]);
		// A little room above it, whichever way the page is turned.
		const [left, top] = view.viewport.convertToPdfPoint(x, y - 48);
		v.scrollPageIntoView({
			pageNumber: mark.page + 1,
			destArray: [null, { name: "XYZ" }, left, top, null],
			allowNegativeOffset: true,
		});
		// A page not drawn yet shows it when it is.
		if (view.renderingState === RENDERED) paintPage.current(view);
	};

	const pageName = (index: number) => {
		const view = pdfViewer.current?.getPageView(index) as
			| { pageLabel?: string | null }
			| undefined;
		return t("p. {n}", { n: view?.pageLabel || index + 1 });
	};

	/** A new PDF with what the reader has marked; the file stays as it is. */
	const savingMarks = useRef(false);
	const reviewId = useId();
	const [marksSaving, setMarksSaving] = useState(false);
	const saveWithMarks = async () => {
		if (!doc || savingMarks.current) return;
		savingMarks.current = true;
		setMarksSaving(true);
		const list = marks.list;
		try {
			const pictures: Array<TextPicture | undefined> = [];
			const labels: Array<string | undefined> = [];
			for (const mark of list) {
				if (mark.kind !== "text" && mark.kind !== "measure") continue;
				const page = await doc.getPage(mark.page + 1);
				const shown = whole(page, () => page.getViewport({ scale: 1 }));
				if (mark.kind === "text")
					pictures.push(await textPicture(mark, shown.width, shown.height));
				else labels.push(measureLabel.current(mark, shown.width, shown.height));
			}
			const bytes = await addMarkup(await doc.getData(), {
				password: passwordRef.current,
				marks: list,
				pictures,
				labels,
			});
			const saved = await backend.saveFile(
				copyName(name, t("marked up")),
				bytes,
				"application/pdf",
				[file?.file.reopen],
			);
			if (saved) announce(saved, bytes.byteLength);
		} catch (error) {
			if (error instanceof TextOverflow) {
				toast(t("Text won’t fit on this page. Shorten it before saving."));
				return;
			}
			toast(t("Couldn't save a copy. Try another folder, or free some space."));
		} finally {
			savingMarks.current = false;
			setMarksSaving(false);
		}
	};

	// The look for a signature can take a while on a large file (it is
	// read back whole): a second press meanwhile does not save twice.
	const askingSave = useRef(false);
	const askSaveMarks = async () => {
		if (askingSave.current || savingMarks.current) return;
		askingSave.current = true;
		const scan = signatureScan.current;
		try {
			const found = await scan();
			if (scan !== signatureScan.current) return;
			if (found || protection) setAskSigned(true);
			else void saveWithMarks();
		} catch {
			toast(t("Couldn't save a copy. Try another folder, or free some space."));
		} finally {
			askingSave.current = false;
		}
	};

	// Two pages side by side need the room: a wide window, a tablet or an
	// unfolded phone held sideways.
	const [roomForTwo, setRoomForTwo] = useState(false);
	keyRef.current = {
		rotate,
		toggleSpread,
		canMark: rights.mark,
		roomForTwo: roomForTwo || spread,
	};
	useEffect(() => {
		if (!active || status !== "ready" || !isDesktop) return;
		const onKey = (e: KeyboardEvent) => {
			if (!ownsKeys() || e.defaultPrevented) return;
			const now = keyRef.current;
			if (matches(e, "twoPages") && now.roomForTwo) now.toggleSpread();
			else if (matches(e, "draw") && now.canMark) setMarkingUp("pen");
			else if (matches(e, "addText") && now.canMark) setMarkingUp("text");
			else return;
			e.preventDefault();
		};
		document.addEventListener("keydown", onKey);
		return () => document.removeEventListener("keydown", onKey);
	}, [active, status]);
	useEffect(() => {
		const el = container.current;
		if (!el) return;
		let width = el.clientWidth;
		let height = el.clientHeight;
		lastSize.current = { w: width, h: height };
		lastWinSize.current = { w: window.innerWidth, h: window.innerHeight };
		let frame = 0;
		let settleTimer = 0;
		let pendingWidthChange = false;
		let touchOrigin: { x: number; y: number } | null = null;
		const captureAnchor = (v: PDFViewer): ResizeAnchor => {
			if (steady.current) return steady.current;
			if (here.current) {
				return { page: v.currentPageNumber, spot: here.current };
			}
			return {
				page: v.currentPageNumber,
				spot: {
					page: v.currentPageNumber,
					top: Number.NaN,
					left: Number.NaN,
				},
			};
		};
		const restoreSpot = (v: PDFViewer, anchor: ResizeAnchor) => {
			if (anchor.page < 1 || anchor.page > v.pagesCount) return;
			const { spot } = anchor;
			const useCoords =
				spot.page === anchor.page &&
				Number.isFinite(spot.left) &&
				Number.isFinite(spot.top) &&
				v.scrollMode !== SCROLL_ONE &&
				v.currentScaleValue !== "page-fit";
			if (useCoords) {
				// Clamp negative offsets to the target page's top/left edge: after
				// an orientation change or pinch-zoom-then-rotate, a stale negative
				// offset from the wider/shorter viewport could overshoot onto an
				// earlier page (#106).
				v.scrollPageIntoView({
					pageNumber: spot.page,
					destArray: [null, { name: "XYZ" }, spot.left, spot.top, null],
					allowNegativeOffset: false,
				});
			} else {
				v.currentPageNumber = anchor.page;
			}
			v.update();
			if (v.currentPageNumber !== anchor.page) {
				v.currentPageNumber = anchor.page;
				v.update();
			}
		};
		const finishSettle = () => {
			settleTimer = 0;
			const live = pdfViewer.current;
			const held = resizeAnchor.current;
			lastSize.current = { w: el.clientWidth, h: el.clientHeight };
			lastWinSize.current = { w: window.innerWidth, h: window.innerHeight };
			resizing.current = false;
			resizeAnchor.current = null;
			if (live && held && held.page <= live.pagesCount) {
				if (live.currentPageNumber !== held.page) {
					restoreSpot(live, held);
				} else {
					live.update();
				}
			} else if (live && here.current) {
				steady.current = { page: live.currentPageNumber, spot: here.current };
			}
		};
		const armSettle = () => {
			window.clearTimeout(settleTimer);
			settleTimer = window.setTimeout(finishSettle, SETTLE_RESIZE_MS);
		};
		const cancelSettle = () => {
			if (!resizing.current) return;
			cancelAnimationFrame(frame);
			frame = 0;
			window.clearTimeout(settleTimer);
			settleTimer = 0;
			pendingWidthChange = false;
			touchOrigin = null;
			lastSize.current = { w: el.clientWidth, h: el.clientHeight };
			lastWinSize.current = { w: window.innerWidth, h: window.innerHeight };
			resizing.current = false;
			resizeAnchor.current = null;
		};
		cancelResize.current = cancelSettle;
		const lockResize = () => {
			const v = pdfViewer.current;
			// No pages yet: there is no place to hold (see measure).
			if (!v?.pagesCount) return;
			if (!shownRef.current || !el.clientWidth || !el.clientHeight) return;
			if (!resizing.current) {
				resizeAnchor.current = captureAnchor(v);
				resizing.current = true;
			}
			armSettle();
		};
		const measure = () => {
			// A tab not on show is laid out as if shown, and a window
			// resized meanwhile would fit all its pages again for nothing:
			// that waits until it is shown.
			if (!el.clientWidth || !el.clientHeight) return;
			if (!shownRef.current) {
				awayResized.current = true;
				return;
			}
			setRoomForTwo(el.clientWidth >= 700 && el.clientWidth > el.clientHeight);
			measureFit();
			const widthChanged = el.clientWidth !== width;
			const heightChanged = el.clientHeight !== height;
			lastWinSize.current = { w: window.innerWidth, h: window.innerHeight };
			if (!widthChanged && !heightChanged) return;
			const vNow = pdfViewer.current;
			// Until the pages are in, the viewer says "page 1". The bars that
			// come in as a document opens resize it then, and holding that
			// page put the reader back on it just after the saved place was
			// restored: the slower the file, the surer (#139).
			if (!vNow?.pagesCount || (width === 0 && height === 0)) {
				width = el.clientWidth;
				height = el.clientHeight;
				lastSize.current = { w: width, h: height };
				return;
			}
			// Capture the reader's position once before the first frame of a
			// multi-step resize (e.g. orientation change + Android bar/insets).
			if (!resizing.current) {
				resizeAnchor.current = captureAnchor(vNow);
				resizing.current = true;
			}
			if (widthChanged) pendingWidthChange = true;
			width = el.clientWidth;
			height = el.clientHeight;
			lastSize.current = { w: width, h: height };
			cancelAnimationFrame(frame);
			window.clearTimeout(settleTimer);
			frame = requestAnimationFrame(() => {
				frame = 0;
				const didWidthChange = pendingWidthChange;
				pendingWidthChange = false;
				const v = pdfViewer.current;
				if (!v) return;
				const anchor = resizeAnchor.current;
				const named = v.currentScaleValue;
				if (
					named &&
					Number.isNaN(Number(named)) &&
					(didWidthChange ||
						named === "page-fit" ||
						named === "page-height" ||
						named === "auto")
				) {
					v.currentScaleValue = named;
				}
				if (anchor && anchor.page <= v.pagesCount) {
					restoreSpot(v, anchor);
				}
				armSettle();
			});
		};
		measure();
		remeasure.current = measure;
		// Not at each size a window passes through on its way to full
		// screen or out: once, where it ends up.
		const fit = fitWhenSettled(measure);
		const ro = new ResizeObserver(fit.run);
		ro.observe(el);
		// Lock the anchor as soon as the window or orientation begins changing,
		// before Blink's layout switch (e.g. landscape rail grid <-> portrait
		// flex) can fire a reset scroll event ahead of ResizeObserver (#106).
		const onWindowResize = () => {
			if (
				window.innerWidth === lastWinSize.current.w &&
				window.innerHeight === lastWinSize.current.h
			)
				return;
			lockResize();
		};
		const onOrientationChange = () => {
			lockResize();
			fit.run();
		};
		// Cancel resize-settle only on deliberate user scrolling/navigation,
		// never on incidental pointerdown/touchstart while turning a phone.
		const onWheel = () => {
			if (resizing.current) cancelSettle();
		};
		const onKeyDown = (e: KeyboardEvent) => {
			if (resizing.current && RESIZE_CANCEL_KEYS.has(e.key)) cancelSettle();
		};
		const onTouchStart = (e: TouchEvent) => {
			if (!resizing.current || e.touches.length !== 1) {
				touchOrigin = null;
				return;
			}
			touchOrigin = {
				x: e.touches[0].clientX,
				y: e.touches[0].clientY,
			};
		};
		const onTouchMove = (e: TouchEvent) => {
			if (!resizing.current || !touchOrigin || frame !== 0) return;
			if (e.touches.length !== 1) {
				touchOrigin = null;
				return;
			}
			const dx = e.touches[0].clientX - touchOrigin.x;
			const dy = e.touches[0].clientY - touchOrigin.y;
			if (Math.hypot(dx, dy) > CANCEL_DRAG_PX) {
				cancelSettle();
			}
		};
		const onTouchEnd = () => {
			touchOrigin = null;
		};
		const opts: AddEventListenerOptions = { capture: true, passive: true };
		window.addEventListener("resize", onWindowResize, opts);
		window.addEventListener("orientationchange", onOrientationChange, opts);
		screen.orientation?.addEventListener?.("change", onOrientationChange);
		el.addEventListener("wheel", onWheel, opts);
		el.addEventListener("touchstart", onTouchStart, opts);
		el.addEventListener("touchmove", onTouchMove, opts);
		el.addEventListener("touchend", onTouchEnd, opts);
		el.addEventListener("touchcancel", onTouchEnd, opts);
		window.addEventListener("keydown", onKeyDown, opts);
		return () => {
			ro.disconnect();
			fit.stop();
			window.clearTimeout(settleTimer);
			cancelAnimationFrame(frame);
			cancelResize.current = () => {};
			window.removeEventListener("resize", onWindowResize, opts);
			window.removeEventListener(
				"orientationchange",
				onOrientationChange,
				opts,
			);
			screen.orientation?.removeEventListener?.("change", onOrientationChange);
			el.removeEventListener("wheel", onWheel, opts);
			el.removeEventListener("touchstart", onTouchStart, opts);
			el.removeEventListener("touchmove", onTouchMove, opts);
			el.removeEventListener("touchend", onTouchEnd, opts);
			el.removeEventListener("touchcancel", onTouchEnd, opts);
			window.removeEventListener("keydown", onKeyDown, opts);
		};
	}, [measureFit]);
	useEffect(() => {
		if (!shown || !awayResized.current) return;
		awayResized.current = false;
		remeasure.current();
	}, [shown]);
	const drawnPages = useMemo<DrawnPages>(() => {
		const views = function* () {
			const v = pdfViewer.current;
			for (const n of (v as unknown as MobileCacheViewer)?._getVisiblePages?.()
				.ids ?? [])
				yield v?.getPageView(n - 1) as DrawnPage | undefined;
		};
		return {
			canvas(n) {
				const view = pdfViewer.current?.getPageView(n - 1) as
					| DrawnPage
					| undefined;
				if (view?.renderingState !== RENDERED) return null;
				const canvas = view.div.querySelector<HTMLCanvasElement>(
					".canvasWrapper canvas",
				);
				return canvas?.width ? canvas : null;
			},
			busy() {
				// Opening: the viewer is made after the list of thumbnails.
				if (!pdfViewer.current?.pagesCount) return true;
				for (const view of views())
					if (view && view.renderingState !== RENDERED) return true;
				return false;
			},
			onDrawn(fn) {
				onPageDrawn.current.add(fn);
				return () => onPageDrawn.current.delete(fn);
			},
		};
	}, []);
	// A tab left behind another for a while lets go of its drawn pages
	// (their bitmaps, text and links), as pdf.js does with pages scrolled
	// far away. The document and the place in it stay: shown again, the
	// pages on screen are drawn again.
	const released = useRef(false);
	useEffect(() => {
		if (shown || status !== "ready") return;
		const timer = window.setTimeout(() => {
			const v = pdfViewer.current;
			if (!v) return;
			for (let i = 0; i < v.pagesCount; i++) {
				const view = v.getPageView(i) as
					| (DrawnPage & { destroy: () => void })
					| undefined;
				if (view && view.renderingState !== UNDRAWN) {
					view.destroy();
					released.current = true;
				}
			}
		}, RELEASE_AWAY);
		return () => window.clearTimeout(timer);
	}, [shown, status]);
	useEffect(() => {
		if (!shown || !released.current) return;
		released.current = false;
		pdfViewer.current?.update();
	}, [shown]);
	// biome-ignore lint/correctness/useExhaustiveDependencies: measured again when page dimensions or zoom change
	useEffect(() => {
		measureFit(false);
	}, [page, scale, measureFit]);

	// --- save the page on show as a picture of its own ---
	const savingPage = useRef(false);
	const savePage = async () => {
		if (!doc || savingPage.current) return;
		savingPage.current = true;
		const n = page;
		await savePicture(
			async () => {
				const proxy = await doc.getPage(n);
				const picture = await drawPage(proxy, {
					dpi: 200,
					type: "image/png",
					// Turned as it is on screen; the whole page, cropped or not.
					rotation:
						(proxy.rotate + (pdfViewer.current?.pagesRotation ?? 0)) % 360,
					viewportOf: (params) => whole(proxy, () => proxy.getViewport(params)),
					after: (ctx, viewport) =>
						drawMarks(
							ctx,
							marksVisible
								? marks.list.filter((mark) => mark.page === n - 1)
								: [],
							pageMap(proxy, viewport),
							measureLabel.current,
						),
				});
				return { ...picture, name: pageFileName(name, n, picture.type) };
			},
			file?.openOver,
			file?.file.reopen,
		);
		savingPage.current = false;
	};

	/** Open Fill & sign at this page; `now` asks for the signature too. */
	const fillAndSign = (now = false) => {
		setFillFrom(page - 1);
		setSignNow(now);
		setFieldStart(undefined);
		setFilling(true);
	};
	/** Fill & sign at the form field under a point of the screen; false
	 * when there is none. */
	const openField = async (x: number, y: number) => {
		if (!hasForm || !rights.fill || signedRef.current === true) return false;
		const pageDiv = document
			.elementsFromPoint(x, y)
			.find((el) => el.classList.contains("page")) as HTMLElement | undefined;
		const n = Number(pageDiv?.dataset.pageNumber);
		const view = n
			? (pdfViewer.current?.getPageView(n - 1) as DrawnPage | undefined)
			: undefined;
		const proxy = view?.pdfPage;
		if (!view || !proxy) return false;
		const box = view.div.getBoundingClientRect();
		const [px, py] = view.viewport.convertToPdfPoint(
			((x - box.left) / box.width) * view.viewport.width,
			((y - box.top) / box.height) * view.viewport.height,
		);
		const notes = (await proxy.getAnnotations()) as PageNote[];
		const field = fieldAt(notes, px, py, FIELD_REACH / view.viewport.scale);
		if (!field) return false;
		// Its middle, on the page as Fill & sign shows it.
		const shown = whole(proxy, () => proxy.getViewport({ scale: 1 }));
		const [a, b, c, d] = shown.convertToViewportRectangle(field.rect);
		setFillFrom(n - 1);
		setSignNow(signatureField(field) && rights.mark);
		setFieldStart([(a + c) / 2 / shown.width, (b + d) / 2 / shown.height]);
		setFilling(true);
		return true;
	};
	openFieldRef.current = openField;
	// The "more" menu. First what most people open it for, beside Print
	// and Share; then what is in the document; then the rest.
	const menuLead = (close: () => void) => (
		<>
			<SheetTile
				icon={<Signature size={20} />}
				disabled={!rights.fill}
				hint={
					rights.fill
						? t("Fill in its form, sign it, add text or a date")
						: t("Its author doesn't allow changes")
				}
				onClick={() => {
					close();
					fillAndSign();
				}}
				testId="pdf-fill-sign"
			>
				{t("Fill & sign")}
			</SheetTile>
			<SheetTile
				icon={<Highlighter size={20} />}
				disabled={!rights.mark}
				hint={
					rights.mark
						? t("Write on it, highlight words, add notes")
						: t("Its author doesn't allow changes")
				}
				onClick={() => {
					close();
					setMarkingUp("highlight");
				}}
				testId="pdf-mark-up"
			>
				{t("Mark up")}
			</SheetTile>
		</>
	);
	const pdfMenu = (close: () => void) => {
		const own = (
			<>
				<SheetTile
					icon={<MessageSquareText size={20} />}
					hint={t("Everything you marked, in one list")}
					onClick={() => {
						close();
						setMarksOpen(true);
					}}
					testId="pdf-highlights"
				>
					{marks.list.length
						? `${t("Highlights and notes")} (${marks.list.length})`
						: t("Highlights and notes")}
				</SheetTile>
				{(signedHint || signed === true) && (
					<SheetTile
						icon={<FileSignature size={20} />}
						hint={t("Who signed it, and whether it changed since")}
						onClick={() => {
							close();
							setSignaturesOpen(true);
						}}
						testId="pdf-signatures"
					>
						{t("Signatures")}
					</SheetTile>
				)}
			</>
		);
		return (
			<>
				{/* A phone has no side panel: its lists are here. */}
				{!isDesktop && (
					<>
						<SheetHeading>{t("In this document")}</SheetHeading>
						<SheetTiles>
							<SheetTile
								icon={<LayoutGrid size={20} />}
								onClick={() => {
									close();
									setThumbsOpen(true);
								}}
								testId="pdf-pages"
							>
								{t("Pages")}
							</SheetTile>
							<SheetTile
								icon={<ListTree size={20} />}
								disabled={!outline?.length}
								hint={
									outline && !outline.length
										? t("This PDF has no contents list")
										: undefined
								}
								onClick={() => {
									close();
									setOutlineOpen(true);
								}}
							>
								{t("Contents")}
							</SheetTile>
							<SheetTile
								icon={<MessageSquare size={20} />}
								onClick={() => {
									close();
									setExtra("comments");
								}}
								testId="pdf-comments"
							>
								{t("Comments")}
							</SheetTile>
							{own}
							{attachments.length > 0 && (
								<SheetTile
									icon={<Paperclip size={20} />}
									onClick={() => {
										close();
										setExtra("attachments");
									}}
									testId="pdf-attachments"
								>
									{`${t("Attachments")} (${attachments.length})`}
								</SheetTile>
							)}
							{layers.length > 0 && (
								<SheetTile
									icon={<LayersIcon size={20} />}
									onClick={() => {
										close();
										setExtra("layers");
									}}
									testId="pdf-layers"
								>
									{t("Layers")}
								</SheetTile>
							)}
						</SheetTiles>
					</>
				)}
				<SheetHeading>{t("More")}</SheetHeading>
				<SheetTiles>
					{isDesktop && own}
					<SheetTile
						icon={<ScanText size={20} />}
						hint={t("Copy its words, even from a scan")}
						onClick={() => {
							close();
							setReadingText(true);
						}}
						testId="pdf-read-text"
					>
						{t("Read text")}
					</SheetTile>
					<SheetTile
						icon={<ImageDown size={20} />}
						hint={t("Page {n}, as a picture of its own", { n: page })}
						onClick={() => {
							close();
							void savePage();
						}}
						testId="pdf-save-page"
					>
						{t("Save page as picture")}
					</SheetTile>
					{marks.list.length > 0 && (
						<SheetTile
							icon={<FileDown size={20} />}
							hint={t("A new PDF other apps can show them in")}
							onClick={() => {
								close();
								askSaveMarks();
							}}
							testId="pdf-save-marks"
						>
							{t("Save a copy with my marks")}
						</SheetTile>
					)}
					{file?.openTools && (
						<SheetTile
							icon={<Wrench size={20} />}
							hint={t(
								"Merge, split, organize pages, number them, add a password",
							)}
							onClick={() => {
								close();
								file.openTools?.();
							}}
							testId="pdf-tools"
						>
							{t("More PDF tools")}
						</SheetTile>
					)}
				</SheetTiles>
			</>
		);
	};
	const pdfViewMenu = (close: () => void) => (
		<>
			<SheetItem
				icon={<PageViewIcon flow={flow} />}
				hint={[
					t(pageViewName(flow)),
					spread && t("Two pages side by side"),
					cropAvailable && cropOn(crop) && t("Crop margins"),
					sideLock && !paged && t("Side lock"),
				]
					.filter(Boolean)
					.join(" · ")}
				onClick={() => {
					close();
					setViewOpen(true);
				}}
				testId="pdf-page-view"
			>
				{t("Page view")}
			</SheetItem>
			<SheetItem
				icon={<RotateCw size={20} />}
				shortcut={isDesktop ? hintFor("rotate") : undefined}
				onClick={() => {
					rotate(90);
					close();
				}}
				testId="pdf-rotate"
				extra={
					<IconButton
						label={t("Rotate left")}
						shortcut={hintFor("rotateLeft")}
						onClick={() => {
							rotate(-90);
							close();
						}}
						data-testid="pdf-rotate-left"
					>
						<RotateCcw size={18} />
					</IconButton>
				}
			>
				{t("Rotate")}
			</SheetItem>
			{status === "ready" && (
				<SheetItem
					icon={<LineSquiggle size={20} />}
					hint={t("Ink fades and is never saved")}
					checked={penOut}
					onClick={() => {
						close();
						if (penOut) putPenAway();
						else setPenOut(true);
					}}
					testId="pdf-reading-pen"
				>
					{t("Reading pen")}
				</SheetItem>
			)}
		</>
	);
	/** How the pages lie, under the choice of page view. */
	const closeView = () => setViewOpen(false);
	const pageLayout = (close: () => void) => (
		<>
			{/* A desktop has these two in the zoom menu. */}
			{!isDesktop && (
				<>
					<SheetItem
						icon={<StretchHorizontal size={20} />}
						onClick={() => {
							setPreset("page-width");
							close();
						}}
						testId="pdf-fit-width"
					>
						{t("Fit width")}
					</SheetItem>
					<SheetItem
						icon={<Maximize size={20} />}
						onClick={() => {
							setPreset("page-fit");
							close();
						}}
						testId="pdf-whole-page"
					>
						{t("Whole page")}
					</SheetItem>
				</>
			)}
			{(roomForTwo || spread) && (
				<SheetItem
					icon={<BookOpen size={20} />}
					checked={spread}
					onClick={() => {
						toggleSpread();
						close();
					}}
					testId="pdf-spread"
				>
					{t("Two pages side by side")}
				</SheetItem>
			)}
			{spread && (
				<SheetItem
					icon={<BookOpenText size={20} />}
					checked={cover}
					onClick={() => {
						toggleCover();
						close();
					}}
					testId="pdf-cover"
				>
					{t("First page on its own")}
				</SheetItem>
			)}
			{cropAvailable && (
				<SheetItem
					icon={<Crop size={20} />}
					checked={cropOn(crop)}
					onClick={() => {
						close();
						toggleCrop();
					}}
					testId="pdf-crop"
					extra={
						<IconButton
							label={t("Crop by hand")}
							onClick={() => {
								close();
								setCropping(true);
							}}
							data-testid="pdf-crop-hand"
						>
							<SlidersHorizontal size={18} />
						</IconButton>
					}
				>
					{t("Crop margins")}
				</SheetItem>
			)}
			{!paged && (
				<SheetItem
					icon={<MoveVertical size={20} />}
					hint={t("Keeps the column you zoomed to")}
					checked={sideLock}
					onClick={() => {
						toggleSideLock();
						close();
					}}
					testId="pdf-side-lock"
				>
					{t("Side lock")}
				</SheetItem>
			)}
		</>
	);

	// --- printing ---
	// Which pages: asked first, so a long file is not drawn in full to
	// print two sheets of it.
	const [printAsk, setPrintAsk] = useState<{
		marks: number;
		turn: number;
		answer: (choice: (PrintChoice & { mode: PrintMode }) | null) => void;
	} | null>(null);
	const [printMode, setPrintMode] = useState<PrintMode>("original");
	const [range, setRange] = useState({ from: "1", to: "1" });
	const [preparingPrint, setPreparingPrint] = useState(0);
	const printController = useRef<AbortController | null>(null);
	// biome-ignore lint/correctness/useExhaustiveDependencies: retire the previous document's job
	useEffect(() => () => printController.current?.abort(), [doc, active]);

	const printPages: PrintJob = async (root, original) => {
		if (!doc || !active || document.hidden) throw new PrintCancelled();
		// printDocument serializes jobs. Keep the last controller through
		// layout so closing the reader can still cancel host dispatch.
		printController.current?.abort();
		const controller = new AbortController();
		printController.current = controller;
		const { signal } = controller;
		const turn = pdfViewer.current?.pagesRotation ?? rotation;
		const list = marksRef.current.list;
		const label = measureLabel.current;
		const initial = pdfPrintMode(turn, marksVisibleRef.current, list.length);
		let choice: PrintChoice & { mode: PrintMode } = {
			from: 1,
			to: doc.numPages,
			mode: initial,
		};
		const hide = () => {
			if (document.hidden) controller.abort();
		};
		document.addEventListener("visibilitychange", hide);
		try {
			if (doc.numPages > ASK_PAGES_OVER || turn || list.length) {
				setRange({ from: "1", to: String(doc.numPages) });
				setPrintMode(initial);
				const picked = await askingReader(
					() =>
						new Promise<typeof choice | null>((resolve) => {
							const cancel = () => resolve(null);
							signal.addEventListener("abort", cancel, { once: true });
							setPrintAsk({
								marks: list.length,
								turn,
								answer(result) {
									signal.removeEventListener("abort", cancel);
									resolve(result);
								},
							});
						}),
				);
				setPrintAsk(null);
				if (!picked || signal.aborted) throw new PrintCancelled();
				choice = picked;
			}
			const count = choice.to - choice.from + 1;
			if (
				choice.mode === "original" &&
				count === doc.numPages &&
				(await original())
			)
				return;
			setPreparingPrint(count);
			await askingReader(() =>
				renderPrintPages(
					root,
					doc,
					choice,
					choice.mode,
					turn,
					list,
					label,
					signal,
				),
			);
			return signal;
		} catch (error) {
			if (signal.aborted) throw new PrintCancelled();
			throw error;
		} finally {
			document.removeEventListener("visibilitychange", hide);
			setPreparingPrint(0);
		}
	};
	const answerPrint = (choice: PrintChoice | null) =>
		printAsk?.answer(choice && { ...choice, mode: printMode });
	const typedRange = (): PrintChoice | null => {
		const from = Math.round(Number(range.from));
		const to = Math.round(Number(range.to));
		return from >= 1 && to >= from && to <= pages ? { from, to } : null;
	};

	// --- bookmarks: a page, and the spot on it ---
	const places = useMemo<BookmarkSource>(
		() => ({
			here: () => {
				const v = pdfViewer.current;
				const spot = here.current;
				if (!v || !spot) return null;
				return {
					// Named as the page counter shows it.
					label: t("Page {n}", {
						n: v.currentPageLabel || v.currentPageNumber,
					}),
					position: {
						kind: "pdf",
						page: spot.page,
						top: spot.top,
						left: spot.left,
						scale: String(v.currentScaleValue),
						rotation: v.pagesRotation,
					},
				};
			},
			go: (p) => {
				cancelResize.current();
				const v = pdfViewer.current;
				if (!v || p.kind !== "pdf") return;
				v.scrollPageIntoView({
					pageNumber: Math.min(Math.max(1, p.page), v.pagesCount),
					destArray: [null, { name: "XYZ" }, p.left, p.top, null],
					allowNegativeOffset: true,
				});
			},
		}),
		[],
	);

	// --- read aloud: the text of each page, from the one on show ---
	const speech = useMemo(
		() =>
			doc && status === "ready"
				? pdfSpeech(
						doc,
						() => pdfViewer.current?.currentPageNumber ?? 1,
						(n) => {
							const v = pdfViewer.current;
							if (v) v.currentPageNumber = n;
						},
					)
				: undefined,
		[doc, status],
	);

	// --- comments, attachments and layers ---
	const showComment = (item: Comment) => {
		cancelResize.current();
		const v = pdfViewer.current;
		if (!v) return;
		const [x0, , , y1] = item.rect;
		v.scrollPageIntoView({
			pageNumber: item.page,
			destArray:
				item.rect.length === 4
					? [null, { name: "XYZ" }, x0, y1 + 24, null]
					: undefined,
			allowNegativeOffset: true,
		});
		setExtra(null);
		setMarksOpen(false);
	};
	// The file as it is on disk, for the signature check: read a piece at
	// a time when it is streamed, else copied back from pdf.js's worker.
	const readFile = useCallback(
		() =>
			stream
				? stream.readRange(0, stream.size)
				: doc
					? doc.getData()
					: Promise.reject(new Error("closed")),
		[stream, doc],
	);
	const openAttachment = (item: Attachment) => {
		setExtra(null);
		file?.openOver?.(requestForBytes(item.name, item.bytes));
	};
	const toggleLayer = (layer: Layer) => {
		const v = pdfViewer.current;
		const config = layerConfig.current;
		if (!v || !config) return;
		config.setVisibility(layer.id, !layer.visible);
		copies.current?.clear();
		// Handing the config back makes pdf.js draw the pages again.
		v.optionalContentConfigPromise = Promise.resolve(
			config as unknown as NonNullable<
				Awaited<PDFViewer["optionalContentConfigPromise"]>
			>,
		);
		setLayers(readLayers(config));
	};

	// --- the panel beside the document (desktop) ---
	const hasFindQuery = findOpen && find.query.length > 0;
	const findQueryValue = useMemo(
		() => ({ query: find.query, options: findOptions }),
		[find.query, findOptions],
	);
	// biome-ignore lint/correctness/useExhaustiveDependencies: the handlers only read refs and the viewer
	const side = useMemo<SideTab[]>(() => {
		if (!doc || status !== "ready") return [];
		const pick = (dest: unknown) => {
			cancelResize.current();
			void links.current?.goToDestination(dest as string)?.catch(() => {});
		};
		return [
			...(hasFindQuery && finder.current && bus.current
				? [
						{
							id: "results",
							label: t("All results"),
							icon: <ListChecks size={16} />,
							content: (
								<SideFindResults
									doc={doc}
									finder={finder.current}
									bus={bus.current}
									onPick={(n) => {
										cancelResize.current();
										const v = pdfViewer.current;
										if (v) v.currentPageNumber = n;
									}}
								/>
							),
						},
					]
				: []),
			{
				id: "pages",
				label: t("Pages"),
				icon: <LayoutGrid size={16} />,
				content: (
					<SidePdfThumbs
						doc={doc}
						rotation={rotation}
						drawn={drawnPages}
						onPick={(n) => {
							cancelResize.current();
							const v = pdfViewer.current;
							if (v) v.currentPageNumber = n;
						}}
					/>
				),
			},
			{
				id: "contents",
				label: t("Contents"),
				icon: <ListTree size={16} />,
				content: outline?.length ? (
					<OutlineList items={outline} depth={0} onPick={pick} compact />
				) : (
					<p className={shellStyles.sideEmpty}>
						{t("This PDF has no contents list")}
					</p>
				),
			},
			{
				id: "highlights",
				label: t("Highlights"),
				icon: <Highlighter size={16} />,
				content: (
					<MarksPanel
						store={marks}
						name={name}
						label={pageName}
						onShow={showMark}
						onSaveCopy={askSaveMarks}
						savingCopy={marksSaving}
						marksVisible={marksVisible}
						onToggleMarksVisible={toggleMarksVisible}
						inFile={doc && <InFile doc={doc} onPick={showComment} />}
					/>
				),
			},
			{
				id: "comments",
				label: t("Comments"),
				icon: <MessageSquare size={16} />,
				content: <Comments doc={doc} onPick={showComment} compact />,
			},
			...(attachments.length
				? [
						{
							id: "attachments",
							label: t("Attachments"),
							icon: <Paperclip size={16} />,
							content: (
								<AttachmentList
									items={attachments}
									onOpen={openAttachment}
									compact
								/>
							),
						},
					]
				: []),
			...(layers.length
				? [
						{
							id: "layers",
							label: t("Layers"),
							icon: <LayersIcon size={16} />,
							content: (
								<LayerList items={layers} onToggle={toggleLayer} compact />
							),
						},
					]
				: []),
		];
	}, [
		doc,
		status,
		rotation,
		outline,
		attachments,
		layers,
		marks,
		marksSaving,
		marksVisible,
		toggleMarksVisible,
		name,
		hasFindQuery,
	]);

	const presets: ZoomPreset[] = [
		{
			label: t("Fit width"),
			run: () => setPreset("page-width"),
			on: preset === "page-width",
		},
		{
			label: t("Whole page"),
			run: () => setPreset("page-fit"),
			on: preset === "page-fit",
		},
		...percentPresets(ZOOM_LEVELS, preset ? 0 : scale, (z) => zoomTo(z)),
	];

	// On a page with a form or a place to sign, the button says so in words
	// and starts there: nothing has to lie over the page to offer it.
	// A copy signed here has its signature: signing it again is there, but
	// it is not what the reader is asked to do.
	const signHere =
		offer === "sign" && rights.mark && !name.includes(`(${t("signed")})`);
	const fillHere = offer === "fill";
	const offered = signHere ? t("Sign") : fillHere ? t("Fill in") : null;
	const longNames = t("Fill & sign").length + t("Mark up").length > 22;
	// A file that did not open has nothing to fill in, mark or search.
	const actions =
		status === "error" ? undefined : (
			<>
				{rights.fill && (
					<button
						type="button"
						className={s.signButton}
						data-here={offered ? "true" : undefined}
						data-long={longNames ? "" : undefined}
						aria-label={offered ?? t("Fill & sign")}
						title={
							signHere
								? t("This page has a place to sign.")
								: fillHere
									? t("Fill in its form, sign it, add text or a date")
									: t("Fill & sign")
						}
						onClick={() => fillAndSign(signHere)}
						disabled={status !== "ready"}
						data-testid="pdf-sign"
					>
						<Signature size={20} aria-hidden="true" />
						<span>{offered ?? t("Fill & sign")}</span>
					</button>
				)}
				{offer === "scan" && (
					<button
						type="button"
						className={s.signButton}
						data-here="true"
						data-scan=""
						aria-label={t("Read text")}
						title={t("This page is a scan.")}
						onClick={() => setReadingText(true)}
						disabled={status !== "ready"}
						data-testid="scan-offer-go"
					>
						<ScanText size={20} aria-hidden="true" />
						<span>{t("Read text")}</span>
					</button>
				)}
				{rights.mark && (
					<button
						type="button"
						className={s.signButton}
						data-mark=""
						data-long={longNames ? "" : undefined}
						aria-label={t("Mark up")}
						title={t("Mark up")}
						onClick={() => setMarkingUp("highlight")}
						disabled={status !== "ready"}
						data-testid="pdf-mark-button"
					>
						<Highlighter size={20} aria-hidden="true" />
						<span>{t("Mark up")}</span>
					</button>
				)}
				<IconButton
					label={t("Find")}
					shortcut={hintFor("find")}
					onClick={() => setFindOpen(true)}
					active={findOpen}
					className={offer === "scan" ? s.noWords : undefined}
					data-testid="pdf-find"
				>
					<Search size={20} />
				</IconButton>
			</>
		);

	const pager =
		status === "ready" ? (
			<>
				<PageJump
					page={page}
					pages={pages}
					onGo={goTo}
					label={pageLabel}
					pageFor={(text) => {
						// The document's own label first ("iv"), then a plain
						// number, as pdf.js reads them. Anything else is marked
						// in the field, not quietly put back. "۳" is tried as "3"
						// too, so it finds the same page.
						const labels = pageLabels.current ?? [];
						const typed = text.trim();
						let at = labels.indexOf(typed);
						if (at < 0) at = labels.indexOf(westernDigits(typed));
						return at >= 0 ? at + 1 : pageNumberIn(typed, pages);
					}}
					testId="pdf"
				/>
				<ZoomControl
					label={scaleLabel || t("Fit width")}
					onOut={() => zoomBy(1 / 1.25)}
					onIn={() => zoomBy(1.25)}
					onReset={() =>
						setPreset(
							pdfViewer.current?.currentScaleValue === "page-width"
								? "page-fit"
								: "page-width",
						)
					}
					resetLabel={t("Switch between fit width and whole page")}
					presets={presets}
					testId="pdf"
				/>
			</>
		) : undefined;

	return (
		<CurrentPageContext.Provider value={page}>
			<FindQueryContext.Provider value={findQueryValue}>
				<Shell
					name={name}
					format={format}
					onClose={onClose}
					active={active}
					hud={hud}
					progressOf={container}
					actions={actions}
					pager={pager}
					side={side}
					sideFocus={sideFocus}
					details={details}
					onStep={turn}
					bookmarks={
						status === "ready" && !passwordRef.current && !passwordProtected
							? places
							: undefined
					}
					speech={speech}
					turnPages={paged}
					onEdge={paged ? (end) => goTo(end ? pages : 1) : undefined}
					pageTops={paged ? undefined : pageTops}
					progress={one ? (page - 1) / Math.max(1, pages - 1) : undefined}
					onFind={status === "ready" ? openFind : undefined}
					tool={
						penOut && active && status === "ready" ? (
							<PenTools onClose={putPenAway} />
						) : undefined
					}
					lead={status === "ready" ? menuLead : undefined}
					menu={status === "ready" ? pdfMenu : undefined}
					view={status === "ready" ? pdfViewMenu : undefined}
					onPrint={doc ? printPages : undefined}
					paper
					chromeHidden={chromeHidden && !findOpen}
					find={
						findOpen ? (
							<FindBar
								active={active}
								state={find}
								onQuery={(query) =>
									setFind((f) => ({ ...f, query, busy: !!query }))
								}
								onStep={(dir) => runFind(find.query, true, dir === -1)}
								onClose={closeFind}
								options={{ matchCase, wholeWords }}
								onOptions={(o) => {
									setMatchCase(o.matchCase);
									setWholeWords(o.wholeWords);
								}}
								onList={() => {
									if (isDesktop)
										setSideFocus({ id: "results", at: Date.now() });
									else setResultsOpen(true);
								}}
							/>
						) : undefined
					}
				>
					<div
						ref={holdScroller}
						className={`${s.container} ${across && fits ? s.snap : ""}`}
						data-flow={paged ? flow : undefined}
						data-one={one || (across && spread) ? "" : undefined}
						data-marks-hidden={marksVisible ? undefined : ""}
						data-side-lock={sideLock && !paged ? "" : undefined}
						data-testid="pdf-scroll"
						tabIndex={-1}
					>
						<div ref={viewerEl} className="pdfViewer" />
					</div>
					{penOut && active && status === "ready" && scrollBox && (
						<ReadingPen
							container={scrollBox}
							clearKey={`${scale} ${rotation} ${flow} ${spread} ${paged ? page : 0}`}
							onClose={putPenAway}
						/>
					)}
					<Scrubber
						onScrub={() => cancelResize.current()}
						of={container}
						label={`${page} / ${pages}`}
						enabled={status === "ready" && !paged}
					/>
					{paged && isDesktop && status === "ready" && !markingUp && (
						<TurnArrows
							of={container}
							page={page}
							pages={pages}
							onTurn={turn}
						/>
					)}
					<PageViewSheet open={viewOpen} onClose={closeView}>
						{viewOpen && pageLayout(closeView)}
					</PageViewSheet>
					{steps.back > 0 && trailHint && (
						<button
							type="button"
							className={s.trail}
							onClick={() => step(-1)}
							data-testid="pdf-trail"
						>
							<ArrowLeft size={16} className="pw-flip" />
							{t("Back to page {n}", {
								n: trail.current.back[trail.current.back.length - 1]?.page ?? 1,
							})}
						</button>
					)}

					{status === "ready" && marks.ready && (
						<Marking
							ref={marking}
							container={scrollBox}
							store={marks}
							canMark={rights.mark}
							active={active && !markingUp && !filling && !readingText}
							spotOf={spotOf}
							markAt={markAt}
							pictureAt={pictureAt}
							onFind={openFind}
							onShowMarks={() => {
								if (isDesktop)
									setSideFocus({ id: "highlights", at: Date.now() });
								else setMarksOpen(true);
							}}
						/>
					)}
					{(status === "loading" || waitingForBytes) && (
						<StateView>
							<Spinner label={t("Opening PDF")} />
						</StateView>
					)}
					{status === "error" && (
						<StateView
							icon={<ErrorArt />}
							title={t("Can't open this PDF")}
							action={<Button onClick={onClose}>{t("Close")}</Button>}
							testId="pdf-error"
						>
							{explainFailure(
								fault,
								t(
									"This PDF is damaged or incomplete. Download it again, or ask for a new copy.",
								),
							)}
						</StateView>
					)}

					{markingUp && doc && signed !== null && (
						<Suspense fallback={null}>
							<MarkUp
								doc={doc}
								source={file?.file.reopen}
								name={name}
								password={passwordRef.current}
								store={marks}
								start={markingUp}
								startPage={page - 1}
								startSpot={spotNow}
								signed={signed}
								protection={protection}
								onClose={() => setMarkingUp(null)}
								onSaved={(saved, size) => announce(saved, size)}
							/>
						</Suspense>
					)}

					{readingText && textSource && (
						<Suspense fallback={null}>
							<ReadText
								source={textSource}
								original={file?.file.reopen}
								docKey={markDoc?.persist ? markDoc.key : null}
								start={page - 1}
								onClose={() => setReadingText(false)}
								onSaved={(saved, size) => announce(saved, size)}
							/>
						</Suspense>
					)}

					{filling && doc && signed !== null && (
						<Suspense fallback={null}>
							<FillSign
								doc={doc}
								localMarksExcluded={
									marks.list.length > 0 || !!marks.note.trim()
								}
								source={file?.file.reopen}
								fileSize={docSizeRef.current}
								name={name}
								password={passwordRef.current}
								canMark={rights.mark}
								signed={signed}
								protection={protection}
								startPage={fillFrom}
								signNow={signNow}
								startAt={fieldStart}
								onClose={() => setFilling(false)}
								onSaved={(saved, size, at = { page: 0, top: 0, foot: 0 }) => {
									signedCopy.current = [saved, size, at];
								}}
							/>
						</Suspense>
					)}
					<PasswordDialog
						open={status === "password"}
						name={name}
						wrong={passwordWrong}
						onSubmit={(password) => {
							setStatus("loading");
							passwordRef.current = password;
							unlock.current?.(password);
						}}
						onCancel={() => {
							brokenRef.current?.();
							onClose();
						}}
						testId="pdf"
					/>

					{cropping && doc && signed !== null && (
						<Suspense fallback={null}>
							<CropPages
								doc={doc}
								source={file?.file.reopen}
								name={name}
								password={passwordRef.current}
								signed={signed}
								protection={protection}
								onSaved={(saved) => announce(saved)}
								choice={crop}
								page={page}
								rotation={rotation}
								onClose={() => setCropping(false)}
								onDone={(next) => {
									setCropping(false);
									void applyCrop(next);
								}}
							/>
						</Suspense>
					)}

					<Dialog
						open={preparingPrint > 0}
						title={t("Print")}
						onClose={() => printController.current?.abort()}
						testId="print-preparing"
						actions={
							<Button
								variant="ghost"
								onClick={() => printController.current?.abort()}
							>
								{t("Cancel")}
							</Button>
						}
					>
						{t("Preparing {n} pages for printing…", { n: preparingPrint })}
					</Dialog>
					<Dialog
						open={printAsk !== null}
						title={t("Print")}
						onClose={() => answerPrint(null)}
						testId="print-range"
						actions={
							printAsk !== null ? (
								<Button
									variant="ghost"
									className={s.printCancel}
									onClick={() => answerPrint(null)}
								>
									{t("Cancel")}
								</Button>
							) : undefined
						}
					>
						{printAsk !== null && (
							<form
								className={s.printAsk}
								onSubmit={(e) => {
									e.preventDefault();
									const typed = typedRange();
									if (typed) answerPrint(typed);
								}}
							>
								{(printAsk.marks > 0 || printAsk.turn !== 0) && (
									<fieldset className={s.printMode}>
										<legend>{t("Print")}</legend>
										<label>
											<input
												type="radio"
												name="print-mode"
												checked={printMode === "original"}
												onChange={() => setPrintMode("original")}
												data-testid="print-original"
											/>
											{t("Original PDF")}
										</label>
										{printAsk.turn !== 0 && (
											<label>
												<input
													type="radio"
													name="print-mode"
													checked={printMode === "rotated"}
													onChange={() => setPrintMode("rotated")}
												/>
												{t("Without marks")} · {printAsk.turn}°
											</label>
										)}
										{printAsk.marks > 0 && (
											<label>
												<input
													type="radio"
													name="print-mode"
													checked={printMode === "marked"}
													onChange={() => setPrintMode("marked")}
													data-testid="print-with-marks"
												/>
												{t("With marks")} ({printAsk.marks}) · {printAsk.turn}°
											</label>
										)}
									</fieldset>
								)}
								<Button
									onClick={() => answerPrint({ from: 1, to: pages })}
									data-testid="print-all"
								>
									{tn(pages, "All {n} page", "All {n} pages")}
								</Button>
								<Button
									variant="secondary"
									onClick={() => answerPrint({ from: page, to: page })}
									data-testid="print-current"
								>
									{t("This page")}
								</Button>
								<div className={s.range}>
									<span>{t("Pages")}</span>
									<input
										className={shellStyles.input}
										// A phone's keyboard would cover the choices above.
										data-no-focus={isDesktop ? undefined : ""}
										type="number"
										inputMode="numeric"
										min={1}
										max={pages}
										value={range.from}
										onChange={(e) =>
											setRange((r) => ({ ...r, from: e.target.value }))
										}
										aria-label={t("First page to print")}
										data-testid="print-from"
									/>
									<span>{t("to")}</span>
									<input
										className={shellStyles.input}
										data-no-focus={isDesktop ? undefined : ""}
										type="number"
										inputMode="numeric"
										min={1}
										max={pages}
										value={range.to}
										onChange={(e) =>
											setRange((r) => ({ ...r, to: e.target.value }))
										}
										aria-label={t("Last page to print")}
										data-testid="print-to"
									/>
								</div>
								<Button
									type="submit"
									variant="secondary"
									disabled={!typedRange()}
									data-testid="print-range-go"
								>
									{t("Print these")}
								</Button>
							</form>
						)}
					</Dialog>

					<Dialog
						open={leaving !== null}
						title={t("Leave without saving?")}
						onClose={() => setLeaving(null)}
						alert
						testId="reader-leave"
						actions={
							leaving !== null ? (
								<>
									<Button variant="ghost" onClick={() => setLeaving(null)}>
										{t("Keep editing")}
									</Button>
									<Button
										variant="danger"
										onClick={() => {
											setLeaving(null);
											leaving?.go();
										}}
									>
										{t("Discard")}
									</Button>
								</>
							) : undefined
						}
					>
						{leaving !== null &&
							t("What you added is lost unless you save a copy.")}
					</Dialog>

					<Dialog
						open={askSigned}
						title={t("Save a copy")}
						onClose={() => setAskSigned(false)}
						testId="signed-warning"
						actions={
							askSigned ? (
								<>
									<Button variant="ghost" onClick={() => setAskSigned(false)}>
										{t("Cancel")}
									</Button>
									<Button
										disabled={marksSaving}
										aria-busy={marksSaving}
										aria-describedby={reviewId}
										onClick={() => {
											setAskSigned(false);
											void saveWithMarks();
										}}
									>
										{t("Save")}
									</Button>
								</>
							) : undefined
						}
					>
						{askSigned && doc && (
							<ExportSummary
								id={reviewId}
								total={doc.numPages}
								marks={marks.list.length}
								annotations
							>
								<CopyWarnings
									signed={signed === true}
									protection={protection}
								/>
							</ExportSummary>
						)}
					</Dialog>

					<Sheet
						open={resultsOpen}
						title={t("All results")}
						onClose={() => setResultsOpen(false)}
						wide
						testId="find-sheet"
					>
						{resultsOpen && doc && finder.current && bus.current && (
							<FindResults
								doc={doc}
								finder={finder.current}
								bus={bus.current}
								query={find.query}
								options={findOptions}
								onPick={(n) => {
									goTo(n);
									setResultsOpen(false);
								}}
							/>
						)}
					</Sheet>

					<Sheet
						open={marksOpen}
						title={t("Highlights and notes")}
						onClose={() => setMarksOpen(false)}
						wide
						testId="marks-sheet"
					>
						{marksOpen && (
							<MarksPanel
								store={marks}
								name={name}
								label={pageName}
								onShow={showMark}
								onSaveCopy={askSaveMarks}
								savingCopy={marksSaving}
								marksVisible={marksVisible}
								onToggleMarksVisible={toggleMarksVisible}
								inFile={doc && <InFile doc={doc} onPick={showComment} />}
							/>
						)}
					</Sheet>

					<Sheet
						open={thumbsOpen}
						title={tn(pages, "{n} page", "{n} pages")}
						onClose={() => setThumbsOpen(false)}
						wide
					>
						{thumbsOpen && doc && (
							<PdfThumbs
								doc={doc}
								drawn={drawnPages}
								current={page}
								rotation={rotation}
								onPick={(n) => {
									goTo(n);
									setThumbsOpen(false);
								}}
							/>
						)}
					</Sheet>

					<Sheet
						open={outlineOpen}
						title={t("Contents")}
						onClose={() => setOutlineOpen(false)}
						wide
					>
						{outlineOpen && (
							<OutlineList
								items={outline ?? []}
								depth={0}
								onPick={(dest) => {
									cancelResize.current();
									void links.current
										?.goToDestination(dest as string)
										?.catch(() => {});
									setOutlineOpen(false);
								}}
							/>
						)}
					</Sheet>

					<Sheet
						open={extra !== null}
						title={
							extra === "comments"
								? t("Comments")
								: extra === "attachments"
									? t("Attachments")
									: t("Layers")
						}
						onClose={() => setExtra(null)}
						wide
						testId="pdf-extra"
					>
						{extra === "comments" && doc && (
							<Comments
								doc={doc}
								onPick={showComment}
								own={marks.list.length}
								onOwn={() => {
									setExtra(null);
									setMarksOpen(true);
								}}
							/>
						)}
						{extra === "attachments" && (
							<AttachmentList items={attachments} onOpen={openAttachment} />
						)}
						{extra === "layers" && (
							<LayerList items={layers} onToggle={toggleLayer} />
						)}
					</Sheet>

					<Sheet
						open={signaturesOpen}
						title={t("Signatures")}
						onClose={() => setSignaturesOpen(false)}
						wide
						testId="pdf-signatures-sheet"
					>
						{signaturesOpen && doc && (
							<Suspense fallback={null}>
								<Signatures
									read={readFile}
									size={docSizeRef.current}
									password={passwordRef.current}
								/>
							</Suspense>
						)}
					</Sheet>
				</Shell>
			</FindQueryContext.Provider>
		</CurrentPageContext.Provider>
	);
}

/** What was marked in the file itself, by a copy saved here or in another
 * app: nothing at all when there is none. */
function InFile({
	doc,
	onPick,
}: {
	doc: PDFDocumentProxy;
	onPick: (item: Comment) => void;
}) {
	const { items, done } = useComments(doc, true);
	if (!items.length) return null;
	return (
		<section aria-label={t("Comments")}>
			<h3 className={s.inFile}>{t("Comments")}</h3>
			<CommentList items={items} done={done} onPick={onPick} compact />
		</section>
	);
}

/** The comments of a document, read once this list is first shown. */
function Comments({
	doc,
	onPick,
	...rest
}: {
	doc: PDFDocumentProxy;
	onPick: (item: Comment) => void;
	compact?: boolean;
	own?: number;
	onOwn?: () => void;
}) {
	const { items, done } = useComments(doc, true);
	return <CommentList items={items} done={done} onPick={onPick} {...rest} />;
}

function OutlineList({
	items,
	depth,
	onPick,
	compact = false,
}: {
	items: Outline[];
	depth: number;
	onPick: (dest: unknown) => void;
	/** The narrow list of the side panel. */
	compact?: boolean;
}) {
	return (
		<>
			{items.map((item, i) => (
				<div key={`${depth}-${i}-${item.title}`}>
					<button
						type="button"
						className={compact ? shellStyles.sideItem : s.outline}
						style={{
							paddingInlineStart:
								(compact ? 8 : 12) + depth * (compact ? 12 : 16),
						}}
						title={compact ? item.title : undefined}
						onClick={() => onPick(item.dest)}
					>
						{item.title}
					</button>
					{item.items?.length > 0 && (
						<OutlineList
							items={item.items}
							depth={depth + 1}
							onPick={onPick}
							compact={compact}
						/>
					)}
				</div>
			))}
		</>
	);
}
