import { type SavedFile, backend } from "@/lib/backend";
import { startsRtl } from "@/lib/bidi";
import { copyFailure } from "@/lib/copyFailure";
import {
	type DocMark,
	MARKER_COLORS,
	PEN_COLORS,
	newMarkId,
} from "@/lib/docMarks";
import { isDesktop, isTouch } from "@/lib/env";
import { copyName } from "@/lib/fileName";
import { fitWhenSettled } from "@/lib/fullscreen";
import { t } from "@/lib/i18n";
import { UNITS, lengthOf, measureLabel, scaleFrom } from "@/lib/measure";
import {
	type PageTextItem,
	type TextLine,
	textBetween,
	textLines,
} from "@/lib/pageText";
import { NOTE_SIZE, type TextBox } from "@/lib/pdfMarkup";
import type { Protection } from "@/lib/pdfTools";
import { flushMarksForBackup } from "@/lib/storedValue";
import {
	LABEL_LIFT,
	LINE_HEIGHT,
	TextOverflow,
	fitsText,
	labelFont,
	layoutText,
	textFont,
	textHeight,
} from "@/lib/textBox";
import type { Reopen } from "@/lib/types";
import { useMediaQuery } from "@/lib/useMediaQuery";
import { markedCopy } from "@/screens/viewer/markedCopy";
import { whole } from "@/screens/viewer/pdfCrop";
import type { MarkStore } from "@/screens/viewer/useDocMarks";
import { useLeaveGuard } from "@/state/leave";
import { useBackClose } from "@/state/navigation";
import {
	Button,
	Dialog,
	IconButton,
	LeaveDialog,
	NoteField,
	Sheet,
	SheetDivider,
	SheetItem,
	Spinner,
	toast,
} from "@/ui";
import { useModalFocus } from "@/ui/Overlay";
import {
	ArrowLeft,
	Brush,
	Ellipsis,
	Eraser,
	Hand,
	Highlighter,
	Minus,
	PenLine,
	Plus,
	RectangleHorizontal,
	Redo2,
	Ruler,
	StickyNote,
	Strikethrough,
	Trash2,
	Type,
	Underline,
	Undo2,
} from "lucide-react";
import type { PDFDocumentProxy } from "pdfjs-dist";
import {
	Fragment,
	type KeyboardEvent as ReactKeyboardEvent,
	type PointerEvent as ReactPointerEvent,
	memo,
	useCallback,
	useEffect,
	useId,
	useLayoutEffect,
	useMemo,
	useRef,
	useState,
} from "react";
import { createPortal, flushSync } from "react-dom";
import { CopyWarnings } from "./CopyWarnings";
import { ExportSummary } from "./ExportSummary";
import { FillPage, type Press, isTap } from "./PdfPageCanvas";
import s from "./Tools.module.css";
import { curve, markHit, pushPoint } from "./ink";
import { markPointer } from "./markPointer";
import { useRoomy } from "./roomy";
import { usePageZoom } from "./usePageZoom";
import { MAX_ZOOM, MIN_ZOOM } from "./zoomSteps";

export type MarkTool =
	| "move"
	| "pen"
	| "marker"
	| "highlight"
	| "underline"
	| "strike"
	| "note"
	| "text"
	| "measure"
	| "erase"
	| "blackout";
type Item = DocMark;
/** What is put down whole, and can be moved. */
type Placed = Extract<Item, { kind: "note" | "text" | "blackout" }>;
type BlackBox = Extract<Item, { kind: "blackout" }>;

/** A mark in a few of its own words. */
function quoteOf(mark: Item): string {
	const words = "text" in mark ? (mark.text ?? "").trim() : "";
	if (!words) return t("Mark");
	return words.length > 60 ? `“${words.slice(0, 60)}…”` : `“${words}”`;
}
/** What is being drawn or dragged, not yet part of the page. */
type Live =
	| { kind: "ink"; page: number; points: Array<[number, number]> }
	| {
			kind: "text" | "line" | "box";
			page: number;
			from: [number, number];
			to: [number, number];
	  };
/** A mark being moved, or a box being resized, by the pointer on it. */
interface Drag {
	id: number;
	grip: string | undefined;
	x: number;
	y: number;
	page: DOMRect;
	from: Placed;
	/** Where it is now; null until it has moved. */
	to: Placed | null;
}
/** A note or a text box being written: a new one has no id yet. */
type Writing = {
	id?: string;
	kind: "note" | "text";
	page: number;
	x: number;
	y: number;
	text: string;
};

/** Room for every tool with its name in one row. With less, the ones few
 * people use wait in More. */
const ALL_TOOLS = "(min-width: 1200px) and (min-height: 501px)";
const RARE: MarkTool[] = [
	"blackout",
	"move",
	"marker",
	"underline",
	"strike",
	"measure",
];
/** Shorter than this on screen, a measuring line is a slip. */
const MIN_LINE = 8;
/** A new text box: how wide as a share of its page, and how large. */
const TEXT_WIDTH = 0.4;
const TEXT_SIZES = [10, 14, 20, 28];
const EMPTY_ITEMS: Item[] = [];
/** Flatter than this on screen, a black box was drawn as a line along the
 * words: it takes their whole height. */
const FLAT = 10;
/** The least a black box covers, in points, and its first size from the
 * keyboard, as a share of the page's width. */
const BOX_HEIGHT = 12;
const BOX_WIDTH = 0.3;

const within = (value: number, most: number, least = 0) =>
	Math.max(least, Math.min(value, most));

/** A mark moved by a share of its page, and kept on it. */
function shifted(
	item: Placed,
	du: number,
	dv: number,
	[pw, ph]: [number, number],
): Placed {
	if (item.kind === "note") {
		const [u, v] = [NOTE_SIZE / 2 / pw, NOTE_SIZE / 2 / ph];
		return {
			...item,
			x: within(item.x + du, 1 - u, u),
			y: within(item.y + dv, 1 - v, v),
		};
	}
	return {
		...item,
		x: within(item.x + du, 1 - item.w),
		y: within(item.y + dv, 1 - item.h),
	};
}

/** A black box pulled by its corner. */
const pulled = (
	box: BlackBox,
	du: number,
	dv: number,
	[pw, ph]: [number, number],
): BlackBox => ({
	...box,
	w: within(box.w + du, 1 - box.x, 4 / pw),
	h: within(box.h + dv, 1 - box.y, 4 / ph),
});

/** The box a drag makes. Drawn as a line along some words, it covers
 * them: a finger is thicker than small print, and a strip through the
 * middle of a number hides nothing. */
function boxBetween(
	from: [number, number],
	to: [number, number],
	lines: TextLine[],
	[pw, ph]: [number, number],
	scale: number,
): TextBox {
	const x = Math.min(from[0], to[0]);
	const y = Math.min(from[1], to[1]);
	const w = Math.abs(to[0] - from[0]);
	const h = Math.abs(to[1] - from[1]);
	if (h * ph * scale >= FLAT) return { x, y, w, h };
	const middle = y + h / 2;
	// Along one height: a swipe a little aslant is not on two lines.
	const along = textBetween(lines, [x, middle], [x + w, middle]);
	const words = (along?.boxes ?? []).filter(
		(b) => middle > b.y - b.h / 2 && middle < b.y + b.h * 1.5,
	);
	if (!words.length) {
		const tall = Math.max(h, BOX_HEIGHT / ph);
		return { x, y: within(middle - tall / 2, 1 - tall), w, h: tall };
	}
	const left = Math.min(x, ...words.map((b) => b.x - 1 / pw));
	const right = Math.max(x + w, ...words.map((b) => b.x + b.w + 1 / pw));
	const top = Math.min(y, ...words.map((b) => b.y - 1 / ph));
	const foot = Math.max(y + h, ...words.map((b) => b.y + b.h + 1 / ph));
	return {
		x: Math.max(0, left),
		y: Math.max(0, top),
		w: Math.min(1, right) - Math.max(0, left),
		h: Math.min(1, foot) - Math.max(0, top),
	};
}

/** Documents whose reader was told, on leaving, that the marks stay. */
const told = new WeakSet<PDFDocumentProxy>();

/**
 * Write on a PDF: a pen and a felt marker that go anywhere, highlight,
 * underline and strike-out that follow the words, notes, text boxes, and
 * black boxes over what a saved copy must not have. What is made here is
 * the same set of marks the reader shows and keeps: there is nothing to
 * save to go on reading. A saved copy has them as the PDF's own
 * annotations, for other apps; the file that was opened stays as it was.
 */
export function MarkUp({
	doc,
	source,
	name,
	password,
	store,
	start = "highlight",
	startPage = 0,
	startSpot,
	signed = false,
	checkingSignatures = false,
	protection = null,
	onClose,
	onSaved,
}: {
	doc: PDFDocumentProxy;
	source?: Reopen;
	name: string;
	password?: string;
	/** The document's marks. */
	store: MarkStore;
	/** The tool in hand to begin with. */
	start?: MarkTool;
	/** The page to open at, from 0. */
	startPage?: number;
	/** How the reader had that page: its width on the screen, and the share
	 * of it that was off the left and the top. */
	startSpot?: () => { width: number; u: number; v: number } | null;
	/** The file has a digital signature, which a copy will not keep. */
	signed?: boolean;
	checkingSignatures?: boolean;
	/** What a copy will not keep of the file's password or limits. */
	protection?: Protection | null;
	onClose: () => void;
	onSaved?: (saved: SavedFile, size: number, leaving: boolean) => void;
}) {
	// As Fill & sign on a phone or a narrow window: the way out, Undo,
	// Redo and Save on top, the tools at the foot.
	const compact = !useRoomy();
	// A finger needs them larger than a mouse does: on a tablet they wait
	// in More at any width.
	const every = useMediaQuery(ALL_TOOLS) && isDesktop;
	const items = store.list;
	const marks = useRef(items);
	marks.current = items;
	const initial = useRef({
		list: store.list,
		note: store.note,
		scales: store.scales,
	});
	const [tool, setTool] = useState<MarkTool>(start);
	const [penColor, setPenColor] = useState(PEN_COLORS[0]);
	const [markerColor, setMarkerColor] = useState(MARKER_COLORS[0]);
	const [penWidth, setPenWidth] = useState(1.6);
	const [markerWidth, setMarkerWidth] = useState(14);
	const [live, setLive] = useState<Live | null>(null);
	const [pendingSelections, setPendingSelections] = useState(0);
	/** A mark tapped with a tool that marks words: its colour is offered. */
	const [chosen, setChosen] = useState<string | null>(null);
	const cameDown = useRef<[number, number]>([0, 0]);
	/** A note, text or black box where it is being moved to. */
	const [moved, setMoved] = useState<Placed | null>(null);
	const dragging = useRef<Drag | null>(null);
	const nudged = useRef<Placed | null>(null);
	// A drag that ends on a mark is not a tap on it.
	const dragged = useRef(false);
	/** A black box made from the keyboard, which is to have it next. */
	const focusNext = useRef<string | null>(null);
	/** Something was changed while this was open. */
	const changed = useRef(false);
	const [writing, setWriting] = useState<Writing | null>(null);
	const [sizes, setSizes] = useState<Array<[number, number]>>([]);
	const [width, setWidth] = useState(0);
	const [moreOpen, setMoreOpen] = useState(false);
	// On a phone a tool says what to do until it has been done once: the
	// line then goes to the page.
	const [learnt, setLearnt] = useState<ReadonlySet<MarkTool>>(new Set());
	// Once a stylus has touched the page, a finger only scrolls.
	const [stylus, setStylus] = useState(false);
	const [leaving, setLeaving] = useState(false);
	const [saving, setSaving] = useState<"ask" | "busy" | null>(null);
	const [textSize, setTextSize] = useState(TEXT_SIZES[1]);
	// Measuring: a line or an area, the corners of an area so far, and a
	// line drawn to set the scale by.
	const [measuring, setMeasuring] = useState<"line" | "area">("line");
	const [settingScale, setSettingScale] = useState(false);
	const [corners, setCorners] = useState<{
		page: number;
		points: Array<[number, number]>;
	} | null>(null);
	const [askScale, setAskScale] = useState<{
		page: number;
		points: Array<[number, number]>;
	} | null>(null);
	const [scaleText, setScaleText] = useState("");
	const [scaleUnit, setScaleUnit] = useState("m");
	const scroller = useRef<HTMLDivElement>(null);
	const stage = useRef<HTMLDivElement>(null);
	const editor = useRef<HTMLDivElement>(null);
	const textOf = useRef(new Map<number, Promise<TextLine[]>>());
	const lines = useRef<TextLine[]>([]);
	const alive = useRef(true);
	const savingRef = useRef(false);

	useEffect(() => {
		alive.current = true;
		return () => {
			alive.current = false;
		};
	}, []);

	useEffect(() => {
		let live = true;
		(async () => {
			const count = doc.numPages;
			if (count <= 0) {
				if (live) setSizes([]);
				return;
			}
			const first = Math.max(0, Math.min(count - 1, startPage));
			const firstPage = await doc.getPage(first + 1);
			if (!live) return;
			const firstView = whole(firstPage, () =>
				firstPage.getViewport({ scale: 1 }),
			);
			const firstSize: [number, number] = [firstView.width, firstView.height];
			const out: Array<[number, number]> = Array.from(
				{ length: count },
				() => firstSize,
			);
			setSizes(out);
			let changed = false;
			let batch = 0;
			for (let p = 0; p < count; p++) {
				if (!live) return;
				if (p === first) continue;
				const page = await doc.getPage(p + 1);
				if (!live) return;
				// The whole page, whatever the reader has cropped on screen.
				const view = whole(page, () => page.getViewport({ scale: 1 }));
				if (view.width !== firstSize[0] || view.height !== firstSize[1]) {
					out[p] = [view.width, view.height];
					changed = true;
				}
				if (++batch >= 32 && changed) {
					batch = 0;
					changed = false;
					setSizes([...out]);
				}
			}
			if (live && changed) setSizes([...out]);
		})().catch(() => {});
		return () => {
			live = false;
		};
	}, [doc, startPage]);

	const placed = useRef(false);
	const setZoom = useRef<(zoom: number) => void>(() => {});
	useEffect(() => {
		if (placed.current || !sizes.length || !width) return;
		placed.current = true;
		const page = () =>
			scroller.current?.querySelector(`[data-page="${startPage}"]`);
		if (startPage > 0) page()?.scrollIntoView({ block: "start" });
		// Zoomed in to read, it is marked as large, and at the same words.
		const spot = startSpot?.();
		if (!spot) return;
		const zoomed = Math.min(MAX_ZOOM, spot.width / Math.max(200, width));
		if (zoomed > 1.15) setZoom.current(zoomed);
		else if (spot.v < 0.02) return;
		requestAnimationFrame(() => {
			const box = scroller.current?.getBoundingClientRect();
			const r = page()?.getBoundingClientRect();
			if (!box || !r) return;
			scroller.current?.scrollBy(
				r.left - box.left + (zoomed > 1.15 ? spot.u * r.width : 0),
				r.top - box.top + spot.v * r.height,
			);
		});
	}, [sizes, width, startPage, startSpot]);

	useLayoutEffect(() => {
		const el = scroller.current;
		if (!el) return;
		const measure = () => setWidth(Math.min(900, el.clientWidth - 24));
		measure();
		const fit = fitWhenSettled(measure);
		const ro = new ResizeObserver(fit.run);
		ro.observe(el);
		return () => {
			fit.stop();
			ro.disconnect();
		};
	}, []);

	const readLines = (page: number) => {
		let found = textOf.current.get(page);
		if (!found) {
			found = (async () => {
				const proxy = await doc.getPage(page + 1);
				const { items: read } = await proxy.getTextContent();
				return textLines(
					read as PageTextItem[],
					whole(proxy, () => proxy.getViewport({ scale: 1 })),
				);
			})().catch(() => []);
			textOf.current.set(page, found);
		}
		return found;
	};

	// Only a file with a password loses what is not saved as a copy: what
	// was changed here, not what was there when this opened. An unfinished
	// area polygon is also lost on close.
	const atRisk =
		(!store.persist &&
			(items !== initial.current.list ||
				store.note !== initial.current.note ||
				store.scales !== initial.current.scales)) ||
		corners !== null ||
		!!writing?.text.trim() ||
		!!askScale ||
		pendingSelections > 0;
	/** Only a request to leave the whole document has a continuation.
	 * The editor's own close callback can change while a dialog is up. */
	const leaveTo = useRef<(() => void) | null>(null);
	const onward = useRef<(() => void) | null>(null);
	const stay = () => {
		leaveTo.current = null;
		onward.current = null;
		setLeaving(false);
		setSaving(null);
	};
	const stays = store.persist && items.length > 0;
	const close = useCallback(() => {
		if (savingRef.current) return;
		leaveTo.current = null;
		if (atRisk) return setLeaving(true);
		onClose();
		// Said once for a document, and only when it is so.
		if (!stays || !changed.current || told.has(doc)) return;
		void flushMarksForBackup().then((kept) => {
			if (!kept) return;
			told.add(doc);
			toast(
				t(
					"Your marks are kept with this PDF on this device. To send them, save a copy.",
				),
			);
		});
	}, [atRisk, onClose, stays, doc]);
	useLeaveGuard(atRisk || saving === "busy", (go, cancel) => {
		if (savingRef.current) return cancel?.();
		leaveTo.current = go;
		setLeaving(true);
	});
	useBackClose("mark-up", true, close);
	/** The black box picked, to move, resize or remove it. */
	const boxInHand =
		tool === "move" || tool === "blackout"
			? items.find((item) => item.id === chosen && item.kind === "blackout")
			: undefined;
	const ownsKeys = useModalFocus(editor, () =>
		boxInHand ? setChosen(null) : close(),
	);

	/** Change what is on the pages, as one step of undo. */
	const change = (next: Item[]) => {
		changed.current = true;
		store.set(next);
	};
	const stepKeys = useRef(store);
	stepKeys.current = store;
	useEffect(() => {
		const onKey = (e: KeyboardEvent) => {
			if (!(e.ctrlKey || e.metaKey)) return;
			// Not while its Save or Leave question is over it.
			if (!ownsKeys()) return;
			if ((e.target as Element | null)?.closest("input, textarea")) return;
			const key = e.key.toLowerCase();
			if (key === "z" && !e.shiftKey) stepKeys.current.undo();
			else if (key === "y" || (key === "z" && e.shiftKey))
				stepKeys.current.redo();
			else return;
			e.preventDefault();
		};
		document.addEventListener("keydown", onKey);
		return () => document.removeEventListener("keydown", onKey);
	}, [ownsKeys]);

	const draws = tool !== "move";
	// Two quick taps zoom while no tool is in hand, but not on a note,
	// which the first of them opens.
	const {
		zoom,
		setZoom: zoomAt,
		zoomIn,
		zoomOut,
	} = usePageZoom(
		scroller,
		stage,
		(x, y) =>
			!draws && !document.elementFromPoint(x, y)?.closest('[role="button"]'),
	);
	setZoom.current = zoomAt;
	const pageWidth = Math.max(200, width) * zoom;
	/** Tools that follow the words: a finger that goes up or down scrolls
	 * the page instead (touch-action), one that goes along a line marks. */
	const alongWords =
		tool === "highlight" || tool === "underline" || tool === "strike";
	const learn = (kind: MarkTool) =>
		setLearnt((was) => (was.has(kind) ? was : new Set(was).add(kind)));

	// --- the pointers on the pages ---
	const [pointer] = useState(markPointer);
	const stroke = useRef<Live | null>(null);
	// A press of a tool that puts one thing down: done when it ends as a
	// tap, so the first of two fingers puts nothing on the page.
	// Where words go: asked for on the click that ends the tap. Asked for
	// any sooner, that click would fall beside the dialog, and close it.
	const tapped = useRef<Writing | null>(null);
	const press = useRef<(Press & { page: number; u: number; v: number }) | null>(
		null,
	);
	const activeRect = useRef<DOMRect | null>(null);
	const frame = useRef(0);
	const showLive = () => {
		if (frame.current) return;
		frame.current = requestAnimationFrame(() => {
			frame.current = 0;
			const now = stroke.current;
			setLive(now && { ...now });
			setMoved(dragging.current?.to ?? nudged.current);
		});
	};
	useEffect(() => () => cancelAnimationFrame(frame.current), []);

	/** Where the pointer is on a page, as fractions of it. Uses the page
	 * rect cached on pointerdown to avoid layout thrash per coalesced event. */
	const place = (
		e: PointerEvent,
		page: number,
		cached?: DOMRect | null,
	): [number, number] | null => {
		const r =
			cached ??
			activeRect.current ??
			scroller.current
				?.querySelector(`[data-page="${page}"]`)
				?.getBoundingClientRect();
		if (!r || !r.width || !r.height) return null;
		return [
			Math.min(1, Math.max(0, (e.clientX - r.left) / r.width)),
			Math.min(1, Math.max(0, (e.clientY - r.top) / r.height)),
		];
	};

	const markUnder = (page: number, u: number, v: number, kind?: string) => {
		const [pw, ph] = sizes[page] ?? [600, 800];
		// A finger's width, whatever the zoom.
		const reach = (10 * pw) / pageWidth;
		return [...items]
			.reverse()
			.find(
				(item) =>
					item.page === page &&
					(!kind || item.kind === kind) &&
					markHit(item, u, v, pw, ph, reach),
			);
	};
	const eraseAt = (page: number, u: number, v: number) => {
		const hit = markUnder(page, u, v);
		if (hit) change(items.filter((item) => item.id !== hit.id));
	};

	const sizeOf = (page: number): [number, number] => sizes[page] ?? [600, 800];
	/** A moved mark becomes one step of undo. */
	const keepMoved = (to: Placed) =>
		change(marks.current.map((item) => (item.id === to.id ? to : item)));
	/** Two fingers are for the page: what one had begun goes back. */
	const letGo = () => {
		stroke.current = null;
		press.current = null;
		activeRect.current = null;
		dragging.current = null;
		setLive(null);
		setMoved(null);
	};
	/** Take hold of a mark that can be moved. */
	const grab = (e: ReactPointerEvent<HTMLDivElement>): boolean => {
		const grip = (e.target as Element).closest<SVGElement>("[data-grip]");
		const sheet = grip?.closest("[data-page]");
		const item = items.find((mark) => mark.id === grip?.dataset.mark);
		if (!grip || !sheet || !item) return false;
		if (item.kind === "blackout" && item.id !== chosen) {
			// A finger on it may be scrolling the page, and with its tool in
			// hand a box may begin on another. A tap picks it first.
			if (tool === "blackout" || e.pointerType === "touch") return false;
			setChosen(item.id);
		}
		dragging.current = {
			id: e.pointerId,
			grip: grip.dataset.grip,
			x: e.clientX,
			y: e.clientY,
			page: sheet.getBoundingClientRect(),
			from: item as Placed,
			to: null,
		};
		return true;
	};
	const drag = (e: ReactPointerEvent<HTMLDivElement>, now: Drag) => {
		// Let go of outside the pages, before the drag had begun.
		if (!e.buttons) return letGo();
		const [x, y] = [e.clientX - now.x, e.clientY - now.y];
		if (!now.to) {
			if (Math.hypot(x, y) < 4) return;
			try {
				e.currentTarget.setPointerCapture(e.pointerId);
			} catch {
				letGo();
				return;
			}
		}
		const by = [x / now.page.width, y / now.page.height] as const;
		const size = sizeOf(now.from.page);
		now.to =
			now.grip === "size" && now.from.kind === "blackout"
				? pulled(now.from, ...by, size)
				: shifted(now.from, ...by, size);
		showLive();
	};

	const onDown = (e: ReactPointerEvent<HTMLDivElement>) => {
		if (e.pointerType === "mouse" && e.button !== 0) return;
		// A second finger while one holds a mark. Nothing else changes yet:
		// what it came down on has to be there for the pinch to begin.
		if (dragging.current) {
			const second = dragging.current.id !== e.pointerId;
			letGo();
			if (second) return;
		}
		dragged.current = false;
		if ((tool === "move" || tool === "blackout") && grab(e)) return;
		if (!draws) return;
		if (e.pointerType === "touch" && stylus) return;
		const action = pointer.begin(e.pointerId, e.pointerType);
		if (action === "ignore") return;
		if (action === "pinch") {
			letGo();
			return;
		}
		if (e.pointerType === "pen") setStylus(true);
		const sheet = (e.target as Element).closest<HTMLElement>("[data-page]");
		if (!sheet) {
			pointer.end(e.pointerId);
			return;
		}
		const page = Number(sheet.dataset.page);
		const rect = sheet.getBoundingClientRect();
		const at = place(e.nativeEvent, page, rect);
		if (!at) {
			pointer.end(e.pointerId);
			return;
		}
		e.preventDefault();
		try {
			e.currentTarget.setPointerCapture(e.pointerId);
		} catch {
			pointer.end(e.pointerId);
			return;
		}
		if (
			tool === "note" ||
			tool === "text" ||
			// Corners are tapped one at a time, all on one page.
			(tool === "measure" && measuring === "area" && !settingScale)
		) {
			press.current = {
				id: e.pointerId,
				x: e.clientX,
				y: e.clientY,
				at: e.timeStamp,
				page,
				u: at[0],
				v: at[1],
			};
			return;
		}
		activeRect.current = rect;
		cameDown.current = [e.clientX, e.clientY];
		setChosen(null);
		if (tool === "erase") {
			// The mark under a finger goes once it moves or lifts: a second
			// finger may still come down to zoom.
			stroke.current = { kind: "ink", page, points: [at] };
			return;
		}
		if (tool === "pen" || tool === "marker") {
			stroke.current = { kind: "ink", page, points: [at] };
		} else if (tool === "measure") {
			stroke.current = { kind: "line", page, from: at, to: at };
		} else {
			const kind = tool === "blackout" ? "box" : "text";
			stroke.current = { kind, page, from: at, to: at };
			readLines(page)
				.then((found) => {
					if (alive.current && stroke.current?.page === page) {
						lines.current = found;
						showLive();
					}
				})
				.catch(() => {});
			lines.current = [];
		}
		showLive();
	};

	const onMove = (e: ReactPointerEvent<HTMLDivElement>) => {
		if (dragging.current?.id === e.pointerId) return drag(e, dragging.current);
		if (!pointer.owns(e.pointerId)) return;
		const now = stroke.current;
		if (!now) return;
		if (tool === "erase") {
			const at = place(e.nativeEvent, now.page);
			const from = now.kind === "ink" ? now.points.pop() : null;
			// Where it came down first, then under it as it goes.
			const spot = from ?? at;
			if (spot) eraseAt(now.page, spot[0], spot[1]);
			return;
		}
		if (now.kind !== "ink") {
			const at = place(e.nativeEvent, now.page);
			if (at) now.to = at;
		} else {
			// A stylus reports far more points than the screen shows.
			const events = e.nativeEvent.getCoalescedEvents?.() ?? [];
			for (const event of events.length ? events : [e.nativeEvent]) {
				if (!pointer.owns(event.pointerId)) continue;
				const at = place(event, now.page);
				if (at) pushPoint(now.points, at);
			}
		}
		showLive();
	};

	const onUp = async (e: ReactPointerEvent<HTMLDivElement>) => {
		const held = dragging.current;
		if (held?.id === e.pointerId) {
			dragging.current = null;
			dragged.current = !!held.to;
			if (held.to) keepMoved(held.to);
			setMoved(null);
			return;
		}
		if (!pointer.end(e.pointerId)) return;
		const now = stroke.current;
		const pressed = press.current;
		press.current = null;
		stroke.current = null;
		activeRect.current = null;
		setLive(null);
		if (pressed?.id === e.pointerId && isTap(pressed, e)) {
			const { page, u, v } = pressed;
			if (tool === "note" || tool === "text")
				tapped.current = { kind: tool, page, x: u, y: v, text: "" };
			else if (corners && corners.page !== page)
				toast(`${t("Finish shape")} · ${t("Discard")}`);
			else
				setCorners((was) =>
					was?.page === page
						? { page, points: [...was.points, [u, v]] }
						: { page, points: [[u, v]] },
				);
			return;
		}
		if (!now) return;
		if (tool === "erase") {
			if (now.kind === "ink" && now.points.length)
				eraseAt(now.page, now.points[0][0], now.points[0][1]);
			return;
		}
		if (now.kind === "line") {
			const [pw, ph] = sizes[now.page] ?? [600, 800];
			const line = [now.from, now.to];
			// A slip of the finger is not a line.
			if (lengthOf(line, pw, ph) * (pageWidth / pw) < MIN_LINE) return;
			if (settingScale) {
				setScaleText("");
				setAskScale({ page: now.page, points: line });
				return;
			}
			change([
				...items,
				{
					id: newMarkId(),
					createdAt: Date.now(),
					kind: "measure",
					page: now.page,
					points: line,
					color: penColor,
				},
			]);
			learn(tool);
			return;
		}
		if (now.kind === "ink") {
			if (tool !== "pen" && tool !== "marker") return;
			change([
				...items,
				{
					id: newMarkId(),
					createdAt: Date.now(),
					kind: "ink",
					page: now.page,
					points: now.points,
					color: tool === "pen" ? penColor : markerColor,
					width: tool === "pen" ? penWidth : markerWidth,
					marker: tool === "marker" || undefined,
				},
			]);
			learn(tool);
			return;
		}
		const black = tool === "blackout";
		if (!black && !alongWords) return;
		// A tap marks nothing, or one letter would be. On a mark, it picks it.
		const [x, y] = cameDown.current;
		if (Math.hypot(e.clientX - x, e.clientY - y) < 8) {
			const [u, v] = now.from;
			const hit = markUnder(now.page, u, v, black ? "blackout" : undefined);
			if (hit && (black || "color" in hit)) setChosen(hit.id);
			return;
		}
		// A quick first drag can end before the page's text has been read.
		let pageLines: TextLine[];
		setPendingSelections((count) => count + 1);
		try {
			pageLines = await readLines(now.page);
		} catch {
			return;
		} finally {
			if (alive.current) setPendingSelections((count) => count - 1);
		}
		if (!alive.current) return;
		if (black) {
			addBox(
				now.page,
				boxBetween(
					now.from,
					now.to,
					pageLines,
					sizeOf(now.page),
					pageWidth / sizeOf(now.page)[0],
				),
			);
			return;
		}
		const picked = textBetween(pageLines, now.from, now.to);
		if (!picked) {
			toast(t("There's no text to mark here. Use the pen or marker instead."));
			return;
		}
		change([
			...marks.current,
			{
				id: newMarkId(),
				createdAt: Date.now(),
				kind: tool,
				page: now.page,
				color: tool === "highlight" ? markerColor : penColor,
				...picked,
			},
		]);
		learn(tool);
	};

	/** A new black box, picked at once to be moved or resized. */
	const addBox = (page: number, box: TextBox) => {
		const id = newMarkId();
		change([
			...marks.current,
			{ id, createdAt: Date.now(), kind: "blackout", page, ...box },
		]);
		setChosen(id);
		learn("blackout");
		return id;
	};

	const onCancel = (e: ReactPointerEvent<HTMLDivElement>) => {
		if (dragging.current?.id === e.pointerId) return letGo();
		if (!pointer.end(e.pointerId)) return;
		stroke.current = null;
		press.current = null;
		activeRect.current = null;
		setLive(null);
	};

	const keepNote = () => {
		if (!writing) return;
		const { id, kind, page, x, y } = writing;
		const text = writing.text.trim();
		if (!text) {
			setWriting(null);
			return;
		}
		const was = items.find((item) => item.id === id);
		if (was?.kind === "note" && was.text === text) {
			setWriting(null);
			return;
		}
		const base = {
			id: id ?? newMarkId(),
			createdAt: was?.createdAt ?? Date.now(),
			page,
			x,
			y,
			text,
		};
		let made: Item = { ...base, kind: "note" };
		if (kind === "text") {
			const [pw, ph] = sizes[page] ?? [600, 800];
			const box = was?.kind === "text" ? was : null;
			// Begun close to the edge it moves in, not down in single words.
			const w = box?.w ?? TEXT_WIDTH;
			const size = box?.size ?? textSize;
			const h = textHeight(layoutText(text, size, w * pw), size) / ph;
			made = {
				...base,
				x: Math.max(0, Math.min(x, 1 - w - (box ? 0 : 0.02))),
				y: Math.max(0, Math.min(y, 1 - h)),
				kind: "text",
				w,
				h,
				size,
				color: box?.color ?? penColor,
			};
			if (!fitsText(made, pw, ph)) {
				toast(t("Text won’t fit on this page. Shorten it before saving."));
				return;
			}
		}
		setWriting(null);
		change(
			id
				? items.map((item) => (item.id === id ? made : item))
				: [...items, made],
		);
		// One at a time; the page can be read again after it.
		if (tool === "note" || tool === "text") setTool("move");
	};

	const finishArea = () => {
		if (!corners || corners.points.length < 3) return;
		change([
			...items,
			{
				id: newMarkId(),
				createdAt: Date.now(),
				kind: "measure",
				page: corners.page,
				points: corners.points,
				closed: true,
				color: penColor,
			},
		]);
		setCorners(null);
	};

	const keepScale = () => {
		if (!askScale) return;
		const [pw, ph] = sizes[askScale.page] ?? [600, 800];
		const scale = scaleFrom(
			askScale.points,
			pw,
			ph,
			Number(scaleText.replace(",", ".")),
			scaleUnit,
		);
		if (!scale) {
			toast(t("Enter a length above zero."));
			return;
		}
		store.setScales({ ...store.scales, [askScale.page]: scale });
		setAskScale(null);
		setSettingScale(false);
	};

	const labelFor = useCallback(
		(item: Item) => {
			if (item.kind !== "measure") return undefined;
			const [pw, ph] = sizes[item.page] ?? [600, 800];
			return measureLabel(item, pw, ph, store.scales[item.page]);
		},
		[sizes, store.scales],
	);

	// --- the marks that can be picked ---
	const open = (item: Placed) => {
		if (dragged.current) return;
		if (item.kind === "blackout") return setChosen(item.id);
		const { id, kind, page, x, y, text } = item;
		setWriting({ id, kind, page, x, y, text });
	};
	/** The keys of a mark, as in Fill & sign: the arrows move it (Shift:
	 * further), + and - resize a box, Delete removes it. Held down, they
	 * are one step of undo. */
	const onMarkKey = (e: ReactKeyboardEvent, item: Placed) => {
		const now = nudged.current?.id === item.id ? nudged.current : item;
		const size = sizeOf(item.page);
		const step = e.shiftKey ? 0.05 : 0.005;
		const down = step * (size[0] / size[1]);
		const by: Record<string, [number, number]> = {
			ArrowLeft: [-step, 0],
			ArrowRight: [step, 0],
			ArrowUp: [0, -down],
			ArrowDown: [0, down],
		};
		if (e.ctrlKey || e.metaKey || e.altKey) return;
		if (by[e.key]) nudged.current = shifted(now, ...by[e.key], size);
		else if (now.kind === "blackout" && ["+", "=", "-", "_"].includes(e.key)) {
			const grow = e.key === "+" || e.key === "=" ? 0.1 : -0.1;
			nudged.current = pulled(now, now.w * grow, now.h * grow, size);
		} else if (e.key === "Delete" || e.key === "Backspace") {
			nudged.current = null;
			change(items.filter((mark) => mark.id !== item.id));
			editor.current?.focus();
		} else if (e.key === "Enter" || e.key === " ") {
			dragged.current = false;
			open(item);
		} else return;
		e.preventDefault();
		showLive();
	};
	const settle = () => {
		const to = nudged.current;
		nudged.current = null;
		if (to) keepMoved(to);
		if (!dragging.current) setMoved(null);
	};
	const hands = useRef({ open, key: onMarkKey, settle });
	hands.current = { open, key: onMarkKey, settle };
	const [on] = useState<Hands>(() => ({
		open: (item) => hands.current.open(item),
		key: (e, item) => hands.current.key(e, item),
		settle: () => hands.current.settle(),
	}));
	// biome-ignore lint/correctness/useExhaustiveDependencies: once the new box is on its page
	useEffect(() => {
		if (!focusNext.current) return;
		editor.current
			?.querySelector<SVGElement>(`g[data-mark="${focusNext.current}"]`)
			?.focus();
		focusNext.current = null;
	}, [items]);

	// What is attached to the file could say what a box hides, so a copy
	// with one leaves it out.
	const hides = useMemo(
		() => items.some((item) => item.kind === "blackout"),
		[items],
	);
	const [attached, setAttached] = useState(false);
	useEffect(() => {
		if (!hides) return;
		let live = true;
		doc
			.getAttachments()
			.then((found) => live && setAttached(Object.keys(found ?? {}).length > 0))
			.catch(() => {});
		return () => {
			live = false;
		};
	}, [doc, hides]);
	/** Something to say before the copy is made. Otherwise Save saves, as
	 * in Fill & sign. */
	const asks = signed || !!protection || (hides && attached);
	const reviewId = useId();
	const revision = useMemo(
		() => ({
			items,
			scales: store.scales,
			corners,
			live,
			writing,
			askScale,
			pendingSelections,
			moved,
		}),
		[
			items,
			store.scales,
			corners,
			live,
			writing,
			askScale,
			pendingSelections,
			moved,
		],
	);
	const latest = useRef(revision);
	latest.current = revision;
	const unfinished =
		checkingSignatures ||
		!!(corners || writing || live || askScale || pendingSelections || moved);
	// The live preview waits for an animation frame. Check the active
	// pointer as well when saving or returning from the file picker.
	const drawing = () =>
		!!(
			stroke.current ||
			press.current ||
			tapped.current ||
			dragging.current ||
			nudged.current
		);
	const save = async () => {
		if (savingRef.current || unfinished || drawing()) return;
		savingRef.current = true;
		setSaving("busy");
		let writing = false;
		try {
			const bytes = await markedCopy(doc, items, {
				password,
				label: (item, pw, ph) =>
					item.kind === "measure"
						? measureLabel(item, pw, ph, store.scales[item.page])
						: undefined,
			});
			if (!alive.current) return;
			writing = true;
			const saved = await backend.saveFile(
				copyName(name, t("marked up")),
				bytes,
				"application/pdf",
				[source],
			);
			if (!alive.current) return;
			if (!saved) {
				if (asks) setSaving("ask");
				else stay();
				return;
			}
			if (revision !== latest.current || drawing()) {
				stay();
				toast(t("Copy saved. Your latest changes still need saving."));
				return;
			}
			const go = onward.current;
			const finish = () => {
				go?.();
				stay();
				onSaved?.({ ...saved, ofOriginal: true }, bytes.byteLength, !!go);
				onClose();
			};
			// A window close asks the reader next. Publish the saved copy
			// before that question, even when the picker resolved in a later task.
			if (go) flushSync(finish);
			else finish();
		} catch (err) {
			if (!alive.current) return;
			if (asks) setSaving("ask");
			else stay();
			if (err instanceof TextOverflow) {
				toast(t("Text won’t fit on this page. Shorten it before saving."));
				return;
			}
			toast(copyFailure(err, writing));
		} finally {
			savingRef.current = false;
		}
	};

	// The ones most people come for first.
	const tools: Array<[MarkTool, string, JSX.Element]> = [
		["highlight", t("Highlight text"), <Highlighter key="h" size={20} />],
		["pen", t("Pen"), <PenLine key="p" size={20} />],
		["note", t("Note"), <StickyNote key="n" size={20} />],
		["text", t("Text"), <Type key="t" size={20} />],
		["erase", t("Eraser"), <Eraser key="e" size={20} />],
		[
			"blackout",
			t("Black out"),
			<RectangleHorizontal key="b" size={20} fill="currentColor" />,
		],
		["move", t("Move"), <Hand key="m" size={20} />],
		["marker", t("Marker"), <Brush key="k" size={20} />],
		["underline", t("Underline"), <Underline key="u" size={20} />],
		["strike", t("Strike out"), <Strikethrough key="s" size={20} />],
		["measure", t("Measure"), <Ruler key="r" size={20} />],
	];
	const atHand = every ? tools : tools.filter(([kind]) => !RARE.includes(kind));

	const usesPen =
		tool === "pen" ||
		tool === "underline" ||
		tool === "strike" ||
		tool === "text" ||
		tool === "measure";
	const usesMarker = tool === "marker" || tool === "highlight";
	// The mark tapped, while it is still there: its own colours, and its bin.
	const inHand = items.find((item) => item.id === chosen && "color" in item);
	const pale =
		inHand &&
		(inHand.kind === "highlight" || (inHand.kind === "ink" && inHand.marker));
	const colors = inHand
		? pale
			? MARKER_COLORS
			: PEN_COLORS
		: usesPen
			? PEN_COLORS
			: usesMarker
				? MARKER_COLORS
				: null;
	const color =
		inHand && "color" in inHand
			? inHand.color
			: usesPen
				? penColor
				: markerColor;
	const setColor = (next: string) => {
		if (inHand)
			change(
				items.map((item) =>
					item.id === inHand.id ? ({ ...item, color: next } as Item) : item,
				),
			);
		else (usesPen ? setPenColor : setMarkerColor)(next);
	};
	const byPage = useMemo(() => {
		const out = new Map<number, Item[]>();
		for (const item of items) {
			const list = out.get(item.page);
			if (list) list.push(item);
			else out.set(item.page, [item]);
		}
		return out;
	}, [items]);
	const hint = {
		move: isTouch
			? t("Drag a note, text or black box to move it. Tap a note to change it.")
			: t(
					"Drag a note, text or black box to move it. Click a note to change it.",
				),
		pen: isTouch
			? t("One finger draws, two fingers zoom.")
			: t("Draw on the page with the mouse."),
		marker: isTouch
			? t("One finger draws, two fingers zoom.")
			: t("Colour over anything on the page."),
		highlight: t("Drag across the words to highlight them."),
		underline: t("Drag across the words to underline them."),
		strike: t("Drag across the words to strike them out."),
		note: isTouch
			? t("Tap the page where the note goes.")
			: t("Click the page where the note goes."),
		text: isTouch
			? t("Tap the page where the text goes.")
			: t("Click the page where the text goes."),
		measure: settingScale
			? t("Drag along something whose real length you know.")
			: measuring === "area"
				? isTouch
					? t("Tap each corner, then choose Finish shape.")
					: t("Click each corner, then choose Finish shape.")
				: t("Drag from one end to the other to measure it."),
		erase: isTouch
			? t("Tap or drag over a mark to remove it.")
			: t("Click or drag over a mark to remove it."),
		blackout: `${
			learnt.has("blackout") ? "" : `${t("Drag a box over what to hide.")} `
		}${t(
			"In the copy you save, the page becomes a picture and what is under the box is gone for good. The file you opened still has it.",
		)}`,
	}[tool];

	const previewBoxes =
		live?.kind === "text"
			? (textBetween(lines.current, live.from, live.to)?.boxes ?? [])
			: [];

	const steps = (
		<>
			<IconButton
				label={t("Undo")}
				disabled={!store.canUndo}
				onClick={store.undo}
				data-testid="mark-undo"
			>
				<Undo2 size={18} className="pw-flip" />
			</IconButton>
			<IconButton
				label={t("Redo")}
				disabled={!store.canRedo}
				onClick={store.redo}
				data-testid="mark-redo"
			>
				<Redo2 size={18} className="pw-flip" />
			</IconButton>
		</>
	);
	const zoomer = (
		<>
			<IconButton
				label={t("Zoom out")}
				disabled={zoom <= MIN_ZOOM}
				onClick={zoomOut}
			>
				<Minus size={18} />
			</IconButton>
			<span>{Math.round(zoom * 100)}%</span>
			<IconButton
				label={t("Zoom in")}
				disabled={zoom >= MAX_ZOOM}
				onClick={zoomIn}
			>
				<Plus size={18} />
			</IconButton>
		</>
	);
	const saveButton = (
		<Button
			onClick={() => (asks ? setSaving("ask") : void save())}
			disabled={!items.length || unfinished || saving === "busy"}
			aria-busy={saving === "busy" || checkingSignatures || undefined}
			title={
				checkingSignatures
					? t("Checking signatures")
					: t("A new PDF is made; the file you opened stays as it was.")
			}
			data-testid="mark-save"
		>
			{saving === "busy" && !asks
				? t("Saving…")
				: every
					? t("Save a copy with my marks")
					: t("Save a copy")}
		</Button>
	);

	return createPortal(
		<div
			ref={editor}
			tabIndex={-1}
			className={`${s.fill} ${s.markFill}`}
			data-can-mark=""
			data-compact={compact || undefined}
			// biome-ignore lint/a11y/useSemanticElements: a full-screen surface, not a native dialog
			role="dialog"
			aria-modal="true"
			aria-label={t("Mark up")}
			data-testid="mark-up"
			data-toast-foot=""
		>
			<header className={s.fillBar} data-tauri-drag-region="deep">
				<IconButton
					label={t("Close")}
					onClick={close}
					disabled={saving === "busy"}
					data-testid="mark-close"
				>
					<ArrowLeft size={22} className="pw-flip" />
				</IconButton>
				{compact ? (
					// The arrow leaves, as Done does: marks need no saving to stay.
					<>
						<div className={s.markSteps} data-testid="mark-actions">
							{steps}
						</div>
						{saveButton}
					</>
				) : (
					<div className={s.fillTitle} title={name}>
						<strong>{t("Mark up")}</strong>
						<span dir="auto">{name}</span>
					</div>
				)}
			</header>
			<div
				className={`${s.toolbar} ${s.markTools}`}
				role="toolbar"
				aria-label={t("Mark up")}
			>
				{atHand.map(([kind, label, icon]) => (
					<button
						key={kind}
						type="button"
						className={s.tool}
						title={label}
						aria-label={label}
						aria-pressed={tool === kind}
						// The tool in hand, tapped again, is put down.
						onClick={() => setTool(tool === kind ? "move" : kind)}
						data-testid={`mark-tool-${kind}`}
					>
						{icon}
						{/* A phone's foot has room for one word. */}
						<span>
							{compact && kind === "highlight" ? t("Highlight") : label}
						</span>
					</button>
				))}
				{!every && (
					<button
						type="button"
						className={s.tool}
						title={t("More")}
						aria-haspopup="dialog"
						aria-pressed={RARE.includes(tool) && tool !== "move"}
						onClick={() => setMoreOpen(true)}
						data-testid="mark-tool-more"
					>
						<Ellipsis size={20} />
						<span>{t("More")}</span>
					</button>
				)}
			</div>
			{!compact && (
				<div className={s.fillActions} data-testid="mark-actions">
					<div className={s.zoom} role="toolbar" aria-label={t("Tools")}>
						{steps}
						{zoomer}
					</div>
					{saveButton}
				</div>
			)}

			<div
				className={s.markOptions}
				data-beside={boxInHand || tool === "blackout" ? "" : undefined}
				data-testid="mark-options"
			>
				{(inHand || !(compact && colors && learnt.has(tool))) && (
					<p aria-live="polite" data-testid="mark-hint">
						{inHand
							? quoteOf(inHand)
							: boxInHand && tool === "move"
								? t("Drag to move, pull the corner to resize.")
								: hint}
					</p>
				)}
				{/* There before a box is picked, so the words stay as they are. */}
				{(boxInHand || tool === "blackout") && (
					<IconButton
						label={t("Remove")}
						disabled={!boxInHand}
						onClick={() =>
							change(items.filter((item) => item.id !== boxInHand?.id))
						}
						data-testid="mark-box-remove"
					>
						<Trash2 size={18} />
					</IconButton>
				)}
				{colors && (
					<div
						className={s.swatches}
						role="radiogroup"
						aria-label={t("Colour")}
					>
						{colors.map((c, i) => (
							<button
								key={c}
								type="button"
								// biome-ignore lint/a11y/useSemanticElements: buttons with radio semantics
								role="radio"
								aria-checked={color === c}
								aria-label={t("Colour {n}", { n: i + 1 })}
								className={s.swatch}
								onClick={() => setColor(c)}
								data-testid="mark-color"
							>
								<span style={{ background: c }} aria-hidden="true" />
							</button>
						))}
						{inHand && (
							<IconButton
								label={t("Remove")}
								onClick={() =>
									change(items.filter((item) => item.id !== inHand.id))
								}
								data-testid="mark-remove"
							>
								<Trash2 size={18} />
							</IconButton>
						)}
					</div>
				)}
				{(tool === "measure" || corners) && (
					<div className={s.measureRow}>
						<div className={s.segment} role="toolbar" aria-label={t("Measure")}>
							<button
								type="button"
								aria-pressed={measuring === "line"}
								disabled={!!corners}
								onClick={() => {
									setMeasuring("line");
								}}
								data-testid="measure-line"
							>
								{t("Length")}
							</button>
							<button
								type="button"
								aria-pressed={measuring === "area"}
								onClick={() => {
									setMeasuring("area");
									setSettingScale(false);
								}}
								data-testid="measure-area"
							>
								{t("Area")}
							</button>
						</div>
						{corners && (
							<Button
								variant="ghost"
								onClick={() => setCorners(null)}
								data-testid="measure-discard"
							>
								{t("Discard")}
							</Button>
						)}
						{corners && (
							<Button
								variant="secondary"
								disabled={corners.points.length < 3}
								onClick={finishArea}
								data-testid="measure-finish"
							>
								{t("Finish shape")}
							</Button>
						)}
						<Button
							variant="ghost"
							disabled={!!corners}
							onClick={() => {
								setSettingScale((on) => !on);
							}}
							data-testid="measure-scale"
						>
							{settingScale ? t("Cancel") : t("Set the scale")}
						</Button>
					</div>
				)}
				{tool === "text" && (
					<div className={s.segment} role="toolbar" aria-label={t("Size")}>
						{TEXT_SIZES.map((size, i) => (
							<button
								key={size}
								type="button"
								aria-pressed={textSize === size}
								aria-label={t("Size {n}", { n: i + 1 })}
								onClick={() => setTextSize(size)}
								data-testid="mark-text-size"
								style={{ fontSize: 11 + i * 3 }}
							>
								A
							</button>
						))}
					</div>
				)}
				{(tool === "pen" || tool === "marker") && (
					<input
						type="range"
						className={s.markWidth}
						aria-label={t("Thickness")}
						min={tool === "pen" ? 0.6 : 6}
						max={tool === "pen" ? 6 : 28}
						step={tool === "pen" ? 0.2 : 1}
						value={tool === "pen" ? penWidth : markerWidth}
						onChange={(e) =>
							(tool === "pen" ? setPenWidth : setMarkerWidth)(
								Number(e.target.value),
							)
						}
						data-testid="mark-width"
					/>
				)}
			</div>

			{/* biome-ignore lint/a11y/useKeyWithClickEvents: each page takes Enter itself (onKeyPlace) */}
			<div
				ref={scroller}
				className={s.fillPages}
				data-scroller=""
				data-tool={draws ? tool : undefined}
				data-draws={draws && !stylus ? (alongWords ? "words" : "") : undefined}
				data-testid="mark-pages"
				onPointerDown={onDown}
				onPointerMove={onMove}
				onPointerUp={onUp}
				onPointerCancel={onCancel}
				onLostPointerCapture={(e) => {
					if (e.currentTarget === e.target) onCancel(e);
				}}
				onTouchStart={(e) => {
					if (e.touches.length > 1 && dragging.current) letGo();
				}}
				onClick={(e) => {
					if (tapped.current) setWriting(tapped.current);
					tapped.current = null;
					// Beside the box picked: it is put down. The end of a drag is
					// not beside it.
					const on = (e.target as Element).closest("[data-grip]");
					if (!draws && !on && !dragged.current) setChosen(null);
				}}
			>
				{/* Said of each mark as it takes the keyboard. */}
				<span id={`${reviewId}-note`} hidden>
					{t("Move it with the arrow keys, or press Enter to change it.")}
				</span>
				<span id={`${reviewId}-box`} hidden>
					{t(
						"Move it with the arrow keys, change its size with + and −, or remove it with Delete.",
					)}
				</span>
				<div ref={stage} className={s.pageStage}>
					{!sizes.length && <Spinner label={t("Opening")} />}
					{sizes.map(([pw, ph], page) => (
						<FillPage
							key={page}
							doc={doc}
							page={page}
							width={pageWidth}
							height={(pageWidth * ph) / pw}
							placing={
								tool === "note" || tool === "text" || tool === "blackout"
							}
							label={t("Page {n}: place it here", { n: page + 1 })}
							onTap={() => {}}
							onKeyPlace={(u, v) => {
								if (tool === "note" || tool === "text")
									setWriting({ kind: tool, page, x: u, y: v, text: "" });
								else if (tool === "blackout")
									focusNext.current = addBox(page, {
										x: u - BOX_WIDTH / 2,
										y: within(v, 1 - BOX_HEIGHT / ph),
										w: BOX_WIDTH,
										h: BOX_HEIGHT / ph,
									});
							}}
						>
							<Marks
								page={page}
								pw={pw}
								ph={ph}
								items={byPage.get(page) ?? EMPTY_ITEMS}
								moved={moved?.page === page ? moved : null}
								canMove={tool === "move"}
								canBlack={tool === "move" || tool === "blackout"}
								picked={boxInHand?.page === page ? boxInHand.id : null}
								unit={pw / pageWidth}
								labelOf={labelFor}
								on={on}
								keysId={reviewId}
							/>
							{corners?.page === page && (
								<svg
									className={s.markOver}
									viewBox={`0 0 ${pw} ${ph}`}
									aria-hidden="true"
								>
									<polyline
										points={corners.points
											.map(([u, v]) => `${u * pw},${v * ph}`)
											.join(" ")}
										fill="none"
										stroke={penColor}
										strokeWidth={1.2}
									/>
									{corners.points.map(([u, v]) => (
										<circle
											key={`${u}-${v}`}
											cx={u * pw}
											cy={v * ph}
											r={3}
											fill={penColor}
										/>
									))}
								</svg>
							)}
							{live?.page === page && (
								<LiveMark
									live={live}
									pw={pw}
									ph={ph}
									color={tool === "marker" ? markerColor : penColor}
									width={tool === "marker" ? markerWidth : penWidth}
									marker={tool === "marker"}
									boxes={previewBoxes}
									boxColor={tool === "highlight" ? markerColor : penColor}
									black={
										live.kind === "box"
											? boxBetween(
													live.from,
													live.to,
													lines.current,
													[pw, ph],
													pageWidth / pw,
												)
											: undefined
									}
								/>
							)}
						</FillPage>
					))}
				</div>
			</div>

			<Sheet
				open={moreOpen}
				title={t("More")}
				onClose={() => setMoreOpen(false)}
				testId="mark-more"
			>
				{moreOpen && (
					<>
						{tools
							.filter(([kind]) => RARE.includes(kind))
							.map(([kind, label, icon]) => (
								<SheetItem
									key={kind}
									icon={icon}
									hint={
										kind === "marker"
											? t("Colour over anything on the page.")
											: kind === "blackout"
												? t("Hide something for good in a copy")
												: undefined
									}
									checked={tool === kind}
									onClick={() => {
										setMoreOpen(false);
										setTool(kind);
									}}
									testId={`mark-tool-${kind}`}
								>
									{label}
								</SheetItem>
							))}
						{/* The buttons are in the bar where there is room. */}
						{compact && (
							<>
								<SheetDivider />
								<SheetItem
									icon={<Plus size={20} />}
									hint={`${Math.round(zoom * 100)}%`}
									disabled={zoom >= MAX_ZOOM}
									onClick={zoomIn}
									testId="mark-zoom-in"
								>
									{t("Zoom in")}
								</SheetItem>
								<SheetItem
									icon={<Minus size={20} />}
									disabled={zoom <= MIN_ZOOM}
									onClick={zoomOut}
									testId="mark-zoom-out"
								>
									{t("Zoom out")}
								</SheetItem>
							</>
						)}
					</>
				)}
			</Sheet>

			{writing && (
				<Dialog
					open
					title={
						writing.kind === "text"
							? t("Text")
							: writing.id
								? t("Note")
								: t("Add a note")
					}
					// Only Cancel throws words away: Back and Escape keep them.
					onClose={keepNote}
					testId="mark-note"
					actions={
						<>
							{writing.id && (
								<IconButton
									label={t("Delete")}
									onClick={() => {
										change(items.filter((item) => item.id !== writing.id));
										setWriting(null);
									}}
									data-testid="mark-note-delete"
								>
									<Trash2 size={18} />
								</IconButton>
							)}
							<Button variant="ghost" onClick={() => setWriting(null)}>
								{t("Cancel")}
							</Button>
							<Button
								onClick={keepNote}
								disabled={!writing.text.trim()}
								data-testid="mark-note-keep"
							>
								{t("Done")}
							</Button>
						</>
					}
				>
					<NoteField
						label={writing.kind === "text" ? t("Text") : t("Note")}
						value={writing.text}
						onChange={(text) => setWriting({ ...writing, text })}
						onSubmit={() => writing.text.trim() && keepNote()}
						hint={writing.kind === "text" ? t("Type here") : undefined}
						testId="mark-note-text"
					/>
				</Dialog>
			)}
			{askScale && (
				<Dialog
					open
					title={t("How long is that line?")}
					onClose={() => setAskScale(null)}
					testId="measure-ask"
					actions={
						<>
							<Button variant="ghost" onClick={() => setAskScale(null)}>
								{t("Cancel")}
							</Button>
							<Button onClick={keepScale} data-testid="measure-keep">
								{t("Done")}
							</Button>
						</>
					}
				>
					<div className={s.scaleFields}>
						<input
							className={s.field}
							inputMode="decimal"
							// biome-ignore lint/a11y/noAutofocus: the dialog exists to take this number
							autoFocus
							aria-label={t("Length")}
							value={scaleText}
							onChange={(e) => setScaleText(e.target.value)}
							data-testid="measure-length"
						/>
						<select
							className={s.field}
							aria-label={t("Unit")}
							value={scaleUnit}
							onChange={(e) => setScaleUnit(e.target.value)}
							data-testid="measure-unit"
						>
							{UNITS.map((unit) => (
								<option key={unit} value={unit}>
									{unit}
								</option>
							))}
						</select>
					</div>
					<p className={s.hint}>
						{t("Everything measured on this page will use this scale.")}
					</p>
				</Dialog>
			)}
			{saving && asks && (
				<Dialog
					open
					title={t("Save a copy")}
					onClose={() => saving !== "busy" && stay()}
					testId="mark-save-ask"
					actions={
						<>
							<Button
								variant="ghost"
								disabled={saving === "busy"}
								onClick={stay}
							>
								{t("Cancel")}
							</Button>
							<Button
								onClick={save}
								disabled={saving === "busy"}
								aria-busy={saving === "busy" || undefined}
								aria-describedby={reviewId}
								data-testid="mark-save-go"
							>
								{saving === "busy" ? t("Saving…") : t("Save")}
							</Button>
						</>
					}
				>
					<p className={s.hint}>
						{t("A new PDF is made; the file you opened stays as it was.")}
					</p>
					<ExportSummary
						id={reviewId}
						total={doc.numPages}
						marks={items.length}
						annotations
						blackedOut={hides}
					>
						<CopyWarnings signed={signed} protection={protection} />
					</ExportSummary>
				</Dialog>
			)}
			<LeaveDialog
				open={leaving && !(saving && asks)}
				testId="mark-leave"
				discardTestId="mark-discard"
				saveTestId="mark-leave-save"
				onKeep={stay}
				onDiscard={() => {
					(leaveTo.current ?? onClose)();
					setCorners(null);
					if (!store.persist) {
						if (store.list !== initial.current.list)
							store.set(initial.current.list);
						if (store.note !== initial.current.note)
							store.setNote(initial.current.note);
						if (store.scales !== initial.current.scales)
							store.setScales(initial.current.scales);
					}
					stay();
				}}
				saving={saving === "busy"}
				onSave={
					!store.persist && items.length > 0 && !unfinished
						? () => {
								if (savingRef.current || drawing()) return;
								onward.current = leaveTo.current;
								if (asks) setSaving("ask");
								else void save();
							}
						: undefined
				}
			/>
		</div>,
		document.body,
	);
}

/** What can be done to a mark that is picked. */
interface Hands {
	open: (item: Placed) => void;
	key: (e: ReactKeyboardEvent, item: Placed) => void;
	settle: () => void;
}

/** The marks of a page. Felt ink and highlights sit in a layer of their
 * own, blended with the page, so the words stay dark under them. Black
 * boxes lie over everything, as they do in a saved copy. */
const Marks = memo(function Marks({
	page,
	pw,
	ph,
	items: kept = [],
	moved,
	canMove,
	canBlack,
	picked,
	unit,
	labelOf,
	on,
	keysId,
}: {
	page: number;
	pw: number;
	ph: number;
	items?: Item[];
	/** One of them, where it is being moved to. */
	moved: Placed | null;
	/** Notes and text boxes can be moved and opened. */
	canMove: boolean;
	/** Black boxes can be picked. */
	canBlack: boolean;
	/** The black box picked. */
	picked: string | null;
	/** A pixel of the screen, in the page's points. */
	unit: number;
	labelOf: (item: Item) => string | undefined;
	on: Hands;
	keysId: string;
}) {
	const items = moved
		? kept.map((item) => (item.id === moved.id ? moved : item))
		: kept;
	const under = items.filter(
		(i) => i.kind === "highlight" || (i.kind === "ink" && i.marker),
	);
	const black = items.filter((i): i is BlackBox => i.kind === "blackout");
	const over = items.filter((i) => !under.includes(i) && i.kind !== "blackout");
	const view = `0 0 ${pw} ${ph}`;
	/** What lets a mark be taken hold of, by pointer or keyboard. */
	const held = (item: Placed, can: boolean, label: string) => ({
		role: "button",
		tabIndex: can ? 0 : -1,
		"aria-label": label,
		"aria-describedby": can
			? `${keysId}-${item.kind === "blackout" ? "box" : "note"}`
			: undefined,
		"data-grip": can ? "move" : undefined,
		"data-mark": item.id,
		onClick: can ? () => on.open(item) : undefined,
		onKeyDown: can ? (e: ReactKeyboardEvent) => on.key(e, item) : undefined,
		onKeyUp: can ? on.settle : undefined,
		onBlur: can ? on.settle : undefined,
	});
	return (
		<>
			<svg className={s.markUnder} viewBox={view} aria-hidden="true">
				{under.map((item) => (
					<MarkShape key={item.id} item={item} pw={pw} ph={ph} />
				))}
			</svg>
			<svg
				className={s.markOver}
				viewBox={view}
				data-page-marks={page}
				data-testid="mark-layer"
			>
				<title>{t("Page {n}", { n: page + 1 })}</title>
				{over.map((item) =>
					item.kind === "text" ? (
						<g
							key={item.id}
							{...held(item, canMove, item.text)}
							className={canMove ? s.markNote : undefined}
							data-testid="mark-text"
						>
							<rect
								x={item.x * pw}
								y={item.y * ph}
								width={item.w * pw}
								height={item.h * ph}
								fill="transparent"
							/>
							{layoutText(item.text, item.size, item.w * pw).map((line, i) => (
								<text
									key={`${i}-${line}`}
									x={(item.x + (startsRtl(line) ? item.w : 0)) * pw}
									y={item.y * ph + (i + 0.8) * item.size * LINE_HEIGHT}
									fill={item.color}
									direction={startsRtl(line) ? "rtl" : "ltr"}
									style={{ font: textFont(item.size) }}
								>
									{line}
								</text>
							))}
						</g>
					) : item.kind === "note" ? (
						<g
							key={item.id}
							{...held(item, canMove, item.text)}
							className={canMove ? s.markNote : undefined}
							data-testid="mark-note-pin"
						>
							<rect
								x={item.x * pw - NOTE_SIZE / 2}
								y={item.y * ph - NOTE_SIZE / 2}
								width={NOTE_SIZE}
								height={NOTE_SIZE}
								rx={2}
								fill="#ffd93b"
								stroke="#735c0d"
							/>
							{[6, 10, 14].map((at) => (
								<line
									key={at}
									x1={item.x * pw - 6}
									x2={item.x * pw + 6}
									y1={item.y * ph - NOTE_SIZE / 2 + at}
									y2={item.y * ph - NOTE_SIZE / 2 + at}
									stroke="#735c0d"
								/>
							))}
							{/* A finger's width, where the page is small. */}
							{canMove && (
								<circle
									cx={item.x * pw}
									cy={item.y * ph}
									r={Math.max(NOTE_SIZE / 2, 16 * unit)}
									fill="transparent"
								/>
							)}
						</g>
					) : (
						<MarkShape
							key={item.id}
							item={item}
							pw={pw}
							ph={ph}
							label={labelOf(item)}
						/>
					),
				)}
				{black.map((item) => {
					const at = cornerOf(item, pw, ph, unit);
					const isPicked = item.id === picked;
					return (
						<Fragment key={item.id}>
							{isPicked && (
								// Chromium gives a finger to the nearest thing that can
								// be clicked: without a handler of its own, to the box.
								<circle
									{...at}
									onClick={() => {}}
									r={22 * unit}
									fill="transparent"
									className={s.markSize}
									data-grip="size"
									data-mark={item.id}
									data-testid="mark-black-size"
								/>
							)}
							<g
								{...held(item, canBlack, t("Black box"))}
								aria-pressed={canBlack ? isPicked : undefined}
								className={canBlack ? s.markBlack : undefined}
								data-testid="mark-black"
							>
								<BlackShape
									box={item}
									pw={pw}
									ph={ph}
									unit={unit}
									grip={canBlack}
									picked={isPicked}
								/>
							</g>
							{isPicked && (
								<circle
									{...at}
									r={8 * unit}
									strokeWidth={2 * unit}
									className={s.markCorner}
								/>
							)}
						</Fragment>
					);
				})}
			</svg>
		</>
	);
});

/** Where a black box is pulled by: off its corner, so it hides nothing
 * of it, and at the page's edge still on the page. */
const cornerOf = (box: TextBox, pw: number, ph: number, unit: number) => ({
	cx: Math.min((box.x + box.w) * pw + 8 * unit, pw - 9 * unit),
	cy: Math.min((box.y + box.h) * ph + 8 * unit, ph - 9 * unit),
});

function BlackShape({
	box,
	pw,
	ph,
	unit = 1,
	grip = false,
	picked = false,
}: {
	box: TextBox;
	pw: number;
	ph: number;
	/** A pixel of the screen, in the page's points. */
	unit?: number;
	/** With room around it to take hold of one as thin as a line of print. */
	grip?: boolean;
	picked?: boolean;
}) {
	const around = (by: number) => ({
		x: box.x * pw - by,
		y: box.y * ph - by,
		width: box.w * pw + 2 * by,
		height: box.h * ph + 2 * by,
	});
	return (
		<>
			{grip && <rect {...around(6 * unit)} fill="transparent" />}
			{/* The edge shows it on a page shown dark. */}
			<rect {...around(0)} fill="#000" stroke="#808080" strokeWidth={0.5} />
			{picked && (
				<rect
					{...around(2 * unit)}
					strokeWidth={2 * unit}
					className={s.markPicked}
				/>
			)}
		</>
	);
}

function MarkShape({
	item,
	pw,
	ph,
	label,
}: {
	item: Item;
	pw: number;
	ph: number;
	label?: string;
}) {
	if (item.kind === "ink")
		return (
			<path
				d={curve(item.points, pw, ph)}
				className={s.markInk}
				stroke={item.color}
				strokeWidth={item.width}
			/>
		);
	if (item.kind === "note" || item.kind === "text" || item.kind === "blackout")
		return null;
	if (item.kind === "measure") {
		const spots = item.points.map(([u, v]) => [u * pw, v * ph]);
		const middle = spots.reduce(
			(sum, [x, y]) => [sum[0] + x / spots.length, sum[1] + y / spots.length],
			[0, 0],
		);
		const Shape = item.closed ? "polygon" : "polyline";
		return (
			<>
				<Shape
					points={spots.map(([x, y]) => `${x},${y}`).join(" ")}
					fill={item.closed ? `${item.color}22` : "none"}
					stroke={item.color}
					strokeWidth={1.2}
				/>
				{spots.map(([x, y]) => (
					<circle key={`${x}-${y}`} cx={x} cy={y} r={2.4} fill={item.color} />
				))}
				{label && (
					<text
						x={middle[0]}
						y={middle[1] - LABEL_LIFT}
						textAnchor="middle"
						fill={item.color}
						stroke="#fff"
						strokeWidth={3}
						paintOrder="stroke"
						style={{ font: labelFont }}
						data-testid="measure-label"
					>
						{label}
					</text>
				)}
			</>
		);
	}
	return (
		<TextMark
			kind={item.kind}
			boxes={item.boxes}
			color={item.color}
			pw={pw}
			ph={ph}
		/>
	);
}

function TextMark({
	kind,
	boxes,
	color,
	pw,
	ph,
}: {
	kind: "highlight" | "underline" | "strike";
	boxes: Array<{ x: number; y: number; w: number; h: number }>;
	color: string;
	pw: number;
	ph: number;
}) {
	return (
		<>
			{boxes.map((b) => {
				const key = `${b.x}-${b.y}`;
				if (kind === "highlight")
					return (
						<rect
							key={key}
							x={b.x * pw}
							y={b.y * ph}
							width={b.w * pw}
							height={b.h * ph}
							fill={color}
						/>
					);
				const y = (b.y + b.h * (kind === "underline" ? 0.92 : 0.55)) * ph;
				return (
					<line
						key={key}
						x1={b.x * pw}
						x2={(b.x + b.w) * pw}
						y1={y}
						y2={y}
						stroke={color}
						strokeWidth={Math.max(0.6, b.h * ph * 0.07)}
					/>
				);
			})}
		</>
	);
}

/** What is being drawn, over the page's other marks. */
function LiveMark({
	live,
	pw,
	ph,
	color,
	width,
	marker,
	boxes,
	boxColor,
	black,
}: {
	live: Live;
	pw: number;
	ph: number;
	color: string;
	width: number;
	marker: boolean;
	boxes: Array<{ x: number; y: number; w: number; h: number }>;
	boxColor: string;
	/** A black box, as it would be let go now. */
	black?: TextBox;
}) {
	const blended = marker || live.kind === "text";
	if (black)
		return (
			<svg
				className={s.markOver}
				viewBox={`0 0 ${pw} ${ph}`}
				aria-hidden="true"
			>
				<BlackShape box={black} pw={pw} ph={ph} />
			</svg>
		);
	if (live.kind === "line")
		return (
			<svg
				className={s.markOver}
				viewBox={`0 0 ${pw} ${ph}`}
				aria-hidden="true"
			>
				<line
					x1={live.from[0] * pw}
					y1={live.from[1] * ph}
					x2={live.to[0] * pw}
					y2={live.to[1] * ph}
					stroke={color}
					strokeWidth={1.2}
				/>
			</svg>
		);
	return (
		<svg
			className={blended ? s.markUnder : s.markOver}
			viewBox={`0 0 ${pw} ${ph}`}
			aria-hidden="true"
		>
			{live.kind === "ink" ? (
				<path
					d={curve(live.points, pw, ph)}
					className={s.markInk}
					stroke={color}
					strokeWidth={width}
				/>
			) : (
				<TextMark
					kind="highlight"
					boxes={boxes}
					color={boxColor}
					pw={pw}
					ph={ph}
				/>
			)}
		</svg>
	);
}
