import { type SavedFile, backend } from "@/lib/backend";
import { startsRtl } from "@/lib/bidi";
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
import { NOTE_SIZE, type TextPicture, addMarkup } from "@/lib/pdfMarkup";
import { type Protection, ToolError } from "@/lib/pdfTools";
import {
	LINE_HEIGHT,
	TextOverflow,
	fitsText,
	layoutText,
	textFont,
	textHeight,
	textPicture,
} from "@/lib/textBox";
import type { Reopen } from "@/lib/types";
import { useMediaQuery } from "@/lib/useMediaQuery";
import { whole } from "@/screens/viewer/pdfCrop";
import type { MarkStore } from "@/screens/viewer/useDocMarks";
import { useLeaveGuard } from "@/state/leave";
import { useBackClose } from "@/state/navigation";
import {
	Button,
	Dialog,
	IconButton,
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
import { createPortal } from "react-dom";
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
	| "erase";
type Item = DocMark;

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
			kind: "text" | "line";
			page: number;
			from: [number, number];
			to: [number, number];
	  };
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
const RARE: MarkTool[] = ["move", "marker", "underline", "strike", "measure"];
/** Shorter than this on screen, a measuring line is a slip. */
const MIN_LINE = 8;
/** A new text box: how wide as a share of its page, and how large. */
const TEXT_WIDTH = 0.4;
const TEXT_SIZES = [10, 14, 20, 28];
const EMPTY_ITEMS: Item[] = [];

/**
 * Write on a PDF: a pen and a felt marker that go anywhere, highlight,
 * underline and strike-out that follow the words, notes and text
 * boxes. What is made here is the same set of marks the reader shows
 * and keeps: there is nothing to save to go on reading. A saved copy has
 * them as the PDF's own annotations, for other apps; the file that was
 * opened stays as it was.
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
	onSaved?: (saved: SavedFile, size?: number) => void;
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

	// Only a file with a password loses what is not saved as a copy;
	// an unfinished area polygon is also lost on close.
	const atRisk =
		(!store.persist &&
			(items.length > 0 ||
				store.note.trim().length > 0 ||
				Object.keys(store.scales).length > 0)) ||
		corners !== null ||
		!!writing?.text.trim() ||
		!!askScale ||
		pendingSelections > 0;
	/** Where Discard goes: this editor's own close, or a close of the
	 * whole document asked about here (state/leave). */
	const leaveTo = useRef(onClose);
	const close = useCallback(() => {
		if (savingRef.current) return;
		leaveTo.current = onClose;
		if (atRisk) setLeaving(true);
		else onClose();
	}, [atRisk, onClose]);
	useLeaveGuard(atRisk || saving === "busy", (go, cancel) => {
		if (savingRef.current) return cancel?.();
		leaveTo.current = go;
		setLeaving(true);
	});
	useBackClose("mark-up", true, close);
	const ownsKeys = useModalFocus(editor, close);

	/** Change what is on the pages, as one step of undo. */
	const change = store.set;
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

	const markUnder = (page: number, u: number, v: number) => {
		const [pw, ph] = sizes[page] ?? [600, 800];
		// A finger's width, whatever the zoom.
		const reach = (10 * pw) / pageWidth;
		return [...items]
			.reverse()
			.find((item) => item.page === page && markHit(item, u, v, pw, ph, reach));
	};
	const eraseAt = (page: number, u: number, v: number) => {
		const hit = markUnder(page, u, v);
		if (hit) change(items.filter((item) => item.id !== hit.id));
	};

	const onDown = (e: ReactPointerEvent<HTMLDivElement>) => {
		if (!draws || (e.pointerType === "mouse" && e.button !== 0)) return;
		if (e.pointerType === "touch" && stylus) return;
		const action = pointer.begin(e.pointerId, e.pointerType);
		if (action === "ignore") return;
		if (action === "pinch") {
			stroke.current = null;
			press.current = null;
			activeRect.current = null;
			setLive(null);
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
			stroke.current = { kind: "text", page, from: at, to: at };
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
		if (now.kind === "text" || now.kind === "line") {
			const at = place(e.nativeEvent, now.page);
			if (at) now.to = at;
		} else if (now.kind === "ink") {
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
		if (tool !== "highlight" && tool !== "underline" && tool !== "strike")
			return;
		// A tap marks nothing, or one letter would be. On a mark, it picks it.
		const [x, y] = cameDown.current;
		if (Math.hypot(e.clientX - x, e.clientY - y) < 8) {
			const hit = markUnder(now.page, now.from[0], now.from[1]);
			if (hit && "color" in hit) setChosen(hit.id);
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

	const onCancel = (e: ReactPointerEvent<HTMLDivElement>) => {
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
	const openNote = useCallback((note: NoteItem) => {
		setWriting({
			id: note.id,
			kind: note.kind,
			page: note.page,
			x: note.x,
			y: note.y,
			text: note.text,
		});
	}, []);

	/** Something to say before the copy is made. Otherwise Save saves, as
	 * in Fill & sign. */
	const asks = signed || !!protection;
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
		}),
		[items, store.scales, corners, live, writing, askScale, pendingSelections],
	);
	const latest = useRef(revision);
	latest.current = revision;
	const unfinished =
		checkingSignatures ||
		!!(corners || writing || live || askScale || pendingSelections);
	// The live preview waits for an animation frame. Check the active
	// pointer as well when saving or returning from the file picker.
	const drawing = () => !!(stroke.current || press.current || tapped.current);
	const save = async () => {
		if (savingRef.current || unfinished || drawing()) return;
		savingRef.current = true;
		setSaving("busy");
		try {
			const pictures: Array<TextPicture | undefined> = [];
			const labels: Array<string | undefined> = [];
			for (const item of items) {
				if (item.kind !== "text" && item.kind !== "measure") continue;
				// The editor starts with placeholder sizes on pages it has
				// not visited. Export must always use the actual rotated box.
				const page = await doc.getPage(item.page + 1);
				const { width, height } = whole(page, () =>
					page.getViewport({ scale: 1 }),
				);
				if (item.kind === "text")
					pictures.push(await textPicture(item, width, height));
				else
					labels.push(
						measureLabel(item, width, height, store.scales[item.page]),
					);
			}
			// pdf.js holds the file's bytes (the ones read were handed to it).
			const bytes = await addMarkup(await doc.getData(), {
				password,
				marks: items,
				pictures,
				labels,
			});
			if (!alive.current) return;
			const saved = await backend.saveFile(
				copyName(name, t("marked up")),
				bytes,
				"application/pdf",
				[source],
			);
			if (!alive.current) return;
			if (!saved) {
				setSaving(asks ? "ask" : null);
				return;
			}
			setSaving(null);
			if (revision !== latest.current || drawing()) {
				toast(t("Copy saved. Your latest changes still need saving."));
				return;
			}
			onSaved?.({ ...saved, ofOriginal: true }, bytes.byteLength);
			onClose();
		} catch (err) {
			if (!alive.current) return;
			setSaving(asks ? "ask" : null);
			if (err instanceof TextOverflow) {
				toast(t("Text won’t fit on this page. Shorten it before saving."));
				return;
			}
			toast(
				err instanceof ToolError && err.reason === "password"
					? t("This PDF's password is needed to save a copy")
					: t("Couldn't save a copy. Try another folder, or free some space."),
			);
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
			? t("Choose a tool, or tap a note to change it.")
			: t("Choose a tool, or click a note to change it."),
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
				? t("Tap each corner, then choose Finish shape.")
				: t("Drag from one end to the other to measure it."),
		erase: t("Tap or drag over a mark to remove it."),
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
			title={checkingSignatures ? t("Checking signatures") : undefined}
			data-testid="mark-save"
		>
			{saving === "busy" && !asks ? t("Saving…") : t("Save a copy")}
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

			<div className={s.markOptions} data-testid="mark-options">
				{(inHand || !(compact && colors && learnt.has(tool))) && (
					<p aria-live="polite" data-testid="mark-hint">
						{inHand ? quoteOf(inHand) : hint}
					</p>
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
				onClick={() => {
					if (tapped.current) setWriting(tapped.current);
					tapped.current = null;
				}}
			>
				<div ref={stage} className={s.pageStage}>
					{!sizes.length && <Spinner label={t("Opening")} />}
					{sizes.map(([pw, ph], page) => (
						<FillPage
							key={page}
							doc={doc}
							page={page}
							width={pageWidth}
							height={(pageWidth * ph) / pw}
							placing={tool === "note" || tool === "text"}
							label={t("Page {n}: place it here", { n: page + 1 })}
							onTap={() => {}}
							onKeyPlace={(u, v) => {
								if (tool === "note" || tool === "text")
									setWriting({ kind: tool, page, x: u, y: v, text: "" });
							}}
						>
							<Marks
								page={page}
								pw={pw}
								ph={ph}
								items={byPage.get(page) ?? EMPTY_ITEMS}
								canOpen={tool === "move"}
								labelOf={labelFor}
								onOpen={openNote}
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
					onClose={() => saving !== "busy" && setSaving(null)}
					testId="mark-save-ask"
					actions={
						<>
							<Button
								variant="ghost"
								disabled={saving === "busy"}
								onClick={() => setSaving(null)}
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
					>
						<CopyWarnings signed={signed} protection={protection} />
					</ExportSummary>
				</Dialog>
			)}
			{leaving && (
				<Dialog
					open
					title={t("Leave without saving?")}
					onClose={() => setLeaving(false)}
					alert
					testId="mark-leave"
					actions={
						<>
							<Button variant="ghost" onClick={() => setLeaving(false)}>
								{t("Keep editing")}
							</Button>
							<Button
								variant="danger"
								onClick={() => {
									setLeaving(false);
									setCorners(null);
									if (!store.persist) {
										if (store.list !== initial.current.list)
											store.set(initial.current.list);
										if (store.note !== initial.current.note)
											store.setNote(initial.current.note);
										if (store.scales !== initial.current.scales)
											store.setScales(initial.current.scales);
									}
									leaveTo.current();
								}}
								data-testid="mark-discard"
							>
								{t("Discard")}
							</Button>
						</>
					}
				>
					{t("What you added is lost unless you save a copy.")}
				</Dialog>
			)}
		</div>,
		document.body,
	);
}

type NoteItem = Extract<Item, { kind: "note" | "text" }>;

/** The marks of a page. Felt ink and highlights sit in a layer of their
 * own, blended with the page, so the words stay dark under them. */
const Marks = memo(function Marks({
	page,
	pw,
	ph,
	items = [],
	canOpen,
	labelOf,
	onOpen,
}: {
	page: number;
	pw: number;
	ph: number;
	items?: Item[];
	canOpen: boolean;
	labelOf: (item: Item) => string | undefined;
	onOpen: (note: NoteItem) => void;
}) {
	const under = items.filter(
		(i) => i.kind === "highlight" || (i.kind === "ink" && i.marker),
	);
	const over = items.filter((i) => !under.includes(i));
	const view = `0 0 ${pw} ${ph}`;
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
							// biome-ignore lint/a11y/useSemanticElements: a mark inside a drawing, which a button cannot be
							role="button"
							tabIndex={canOpen ? 0 : -1}
							aria-label={item.text}
							className={canOpen ? s.markNote : undefined}
							data-testid="mark-text"
							onClick={() => canOpen && onOpen(item)}
							onKeyDown={(e) => {
								if ((e.key === "Enter" || e.key === " ") && canOpen) {
									e.preventDefault();
									onOpen(item);
								}
							}}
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
							// biome-ignore lint/a11y/useSemanticElements: a mark inside a drawing, which a button cannot be
							role="button"
							tabIndex={canOpen ? 0 : -1}
							aria-label={item.text}
							className={canOpen ? s.markNote : undefined}
							data-testid="mark-note-pin"
							onClick={() => canOpen && onOpen(item)}
							onKeyDown={(e) => {
								if ((e.key === "Enter" || e.key === " ") && canOpen) {
									e.preventDefault();
									onOpen(item);
								}
							}}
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
			</svg>
		</>
	);
});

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
	if (item.kind === "note" || item.kind === "text") return null;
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
						y={middle[1] - 5}
						textAnchor="middle"
						fill={item.color}
						stroke="#fff"
						strokeWidth={3}
						paintOrder="stroke"
						style={{ font: `600 ${textFont(11)}` }}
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
}: {
	live: Live;
	pw: number;
	ph: number;
	color: string;
	width: number;
	marker: boolean;
	boxes: Array<{ x: number; y: number; w: number; h: number }>;
	boxColor: string;
}) {
	const blended = marker || live.kind === "text";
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
