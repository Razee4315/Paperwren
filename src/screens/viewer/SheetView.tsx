import { hasRtl } from "@/lib/bidi";
import { explainFailure } from "@/lib/errors";
import { ANY_MATCH, type FindOptions, matches } from "@/lib/find";
import { fitWhenSettled } from "@/lib/fullscreen";
import { formatNumber, t, tn } from "@/lib/i18n";
import { type Chart, readChart } from "@/lib/pptx/chart";
import { hintFor } from "@/lib/shortcuts";

import { CellStore, cellCoords } from "@/lib/cellPack";
import { readHtmlTables } from "@/lib/htmlTable";
import type { PackedParseResult, WorkerRequest } from "@/lib/parseWorker";
import { usePositionCapture } from "@/lib/positionCapture";
import { shortDateFormat } from "@/lib/sheetDates";
import {
	DEFAULT_COL_WIDTH,
	HEADER_HEIGHT,
	ROW_LABEL_WIDTH,
	colName,
	columnOffsets,
	computeVisibleWindow,
} from "@/lib/sheetLayout";
import type { SheetShape } from "@/lib/sheetShapes";
import { decodeSheetText, isPage } from "@/lib/sheetText";
import { ENCODINGS } from "@/lib/text";
import type { CellStyle, GridObject, MergeRange } from "@/lib/workbookModel";
import { useSetting } from "@/state/settings";
import {
	Button,
	Dialog,
	ErrorArt,
	IconButton,
	SheetItem,
	Sheet as SheetPanel,
	Spinner,
	StateView,
	toast,
} from "@/ui";
import {
	ArrowDownAZ,
	ArrowUpZA,
	Copy,
	Filter,
	FilterX,
	Grid3x3,
	Languages,
	LocateFixed,
	Search,
} from "lucide-react";
import {
	type CSSProperties,
	type Dispatch,
	type MutableRefObject,
	type RefObject,
	type SetStateAction,
	memo,
	useCallback,
	useContext,
	useEffect,
	useId,
	useImperativeHandle,
	useLayoutEffect,
	useMemo,
	useRef,
	useState,
} from "react";
import { flushSync } from "react-dom";
import "@/styles/office-fonts.css";
import s from "./Sheet.module.css";
import {
	FindBar,
	type FindState,
	Shell,
	ZoomControl,
	percentPresets,
	shellStyles,
	useFootBar,
} from "./Shell";
import { SlideChart } from "./SlideChart";
import { useOfficeDetails, useZoom } from "./hooks";
import { PaneContext, onShow } from "./pane";
import { runWorker } from "./runWorker";
import {
	type Arrangement,
	NUMERIC,
	type Range,
	type Sheet,
	arrange,
	cellTextCss,
	chartColors,
	key,
	parseCellAddress,
	printSheet,
	rangeLabel,
	rangeOf,
	rangeStats,
	rangeText,
	rangeValues,
	sheetPosition,
	stepCell,
	styleCss,
	textWidth,
} from "./sheetHelpers";
import type { ViewerProps } from "./types";

/** Room kept under a cell gone to: the strip with its value opens there. */
const STRIP_ROOM = 140;
const MIN_ZOOM = 0.4;
const MAX_ZOOM = 3;
const MIN_COL = 24;
const MAX_COL = 800;
/** Text may run over this many empty neighbours, as in Excel. */
const MAX_SPILL = 16;
/** The grid's font, for measuring text (see global.css --font). */
const FACE = '"Manrope Variable", Manrope, system-ui, sans-serif';
/** A frozen pane may not take more than this share of the screen. */
const MAX_FROZEN = 0.6;
/** Only links with these schemes render as anchors. */
const SAFE_LINK = /^(?:https?:|mailto:|tel:|#)/i;
/** Cap on pre-indexed merge coordinates so hostile giant merges stay bounded. */
const MAX_INDEXED_MERGE_CELLS = 50_000;

interface Point {
	r: number;
	c: number;
}

const ZOOM_LEVELS = [50, 75, 100, 125, 150, 200];
const EMPTY_MERGES: MergeRange[] = [];

interface LookMeta {
	css: CSSProperties;
	textCss?: CSSProperties;
	bold: boolean;
	family: string;
	size: number;
	hasFontSize: boolean;
	wrap: boolean;
	hasInk: boolean;
	hasBg: boolean;
	align?: CSSProperties["textAlign"];
}

interface MergeIndex {
	map: Map<number, MergeRange>;
	large: MergeRange[];
	any: boolean;
}

/** What draws the text boxes and shapes, fetched with the first sheet
 * that has any. */
interface ShapeKit {
	read: (object: GridObject) => SheetShape[];
	Shapes: typeof import("./SheetShape").SheetShapes;
}

interface PlacedObject {
	object: GridObject;
	left: number;
	w: number;
}

interface SheetGridHandle {
	reveal: (r: number, c: number, below?: number) => void;
	zoomBy: (factor: number) => void;
	zoomTo: (scale: number) => void;
}

/** A sum or an average, written the way the reader's language writes
 * numbers. */
const format = (n: number) => formatNumber(n, { maximumFractionDigits: 4 });

/** A file that is text inside: a CSV, or a page or columns named .xls. */
function isText(data: ArrayBuffer): boolean {
	const [a, b] = new Uint8Array(data.slice(0, 2));
	return !(a === 0x50 && b === 0x4b) && !(a === 0xd0 && b === 0xcf);
}

/** What the parse worker is given to read. */
function workbookRequest(
	data: ArrayBuffer,
	encoding: string,
): Extract<WorkerRequest, { type: "workbook" }> {
	const shortDate = shortDateFormat();
	if (!isText(data)) return { type: "workbook", buffer: data, shortDate };
	const text = decodeSheetText(data, encoding);
	return isPage(text)
		? { type: "workbook", buffer: "", table: readHtmlTables(text) }
		: { type: "workbook", buffer: text, shortDate };
}

/** Spreadsheets (xlsx/xls/ods/csv): parsed in a worker, drawn as a
 * virtualised grid. Frozen rows and columns stay pinned, long text
 * runs over empty neighbours, and a range can be selected and copied.
 * Values are the cached results the file stores; nothing is
 * recalculated. */
export default function SheetView({
	data,
	name,
	format: fileFormat,
	position,
	onPosition,
	onClose,
	active,
	onBroken,
}: ViewerProps) {
	const brokenRef = useRef(onBroken);
	brokenRef.current = onBroken;
	const rememberPosition = useSetting("rememberPosition");
	const details = useOfficeDetails(data, fileFormat);
	const shown = onShow(active, useContext(PaneContext));
	const [parsed, setSheets] = useState<Sheet[] | null>(null);
	// Rows sorted and filtered by the reader, per sheet; the file is not
	// changed, and Find and the grid see the rows as they are shown.
	const [arranged, setArranged] = useState<Record<number, Arrangement>>({});
	const sheets = useMemo(
		() =>
			parsed?.map((sh, i) => (arranged[i] ? arrange(sh, arranged[i]) : sh)) ??
			null,
		[parsed, arranged],
	);
	// The filter being typed: its column and text, or null when closed.
	const [filtering, setFiltering] = useState<{
		col: number;
		text: string;
	} | null>(null);
	// Gridlines as the file draws them, unless the reader says otherwise.
	const [gridShown, setGridShown] = useState<Record<number, boolean>>({});
	// A text file's encoding (a CSV, a web page named .xls).
	const textual = useMemo(
		() => fileFormat === "csv" || isText(data),
		[data, fileFormat],
	);
	const [encoding, setEncoding] = useState("auto");
	const [encodingOpen, setEncodingOpen] = useState(false);
	// The file's cell styles, and how each is drawn in this theme.
	const [styles, setStyles] = useState<CellStyle[]>([]);

	const lookMeta = useMemo<LookMeta[]>(
		() =>
			styles.map((st) => {
				const css = styleCss(st);
				return {
					css,
					textCss: st.rotation ? cellTextCss(st.rotation) : undefined,
					bold: css.fontWeight === 700,
					family: String(css.fontFamily ?? FACE),
					size: Number(css.fontSize ?? 13),
					hasFontSize: css.fontSize !== undefined,
					wrap: css.whiteSpace === "pre-wrap",
					hasInk: !!(css as Record<string, unknown>)["--ink"],
					hasBg: !!css.background,
					align: css.textAlign,
				};
			}),
		[styles],
	);
	const looks = useMemo<CSSProperties[]>(
		() => lookMeta.map((m) => m.css),
		[lookMeta],
	);
	const [mediaUrls, setMediaUrls] = useState<string[]>([]);
	const [accents, setAccents] = useState<string[]>([]);
	const [theme, setTheme] = useState<string[]>([]);
	const [shapeKit, setShapeKit] = useState<ShapeKit | null>(null);
	const [error, setError] = useState<string | null>(null);
	const [locked, setLocked] = useState(false);
	const [index, setIndex] = useState(0);
	// The selection: where it started and (for a range) where it reaches.
	const [anchor, setAnchor] = useState<Point | null>(null);
	const [focus, setFocus] = useState<Point | null>(null);
	const hintId = useId();
	const tabsId = useId();
	// Column widths the reader dragged, per sheet.
	const [resized, setResized] = useState<Record<number, number[]>>({});
	// Zoom is CSS zoom on the grid surface: cell geometry stays in sheet
	// pixels, and only the scroll offsets convert between the two.
	const [zoom, setZoom] = useState(() =>
		position?.kind === "sheet" && rememberPosition && position.zoom
			? Math.min(MAX_ZOOM, Math.max(MIN_ZOOM, position.zoom))
			: 1,
	);
	const [findOpen, setFindOpen] = useState(false);
	const [findOptions, setFindOptions] = useState<FindOptions>(ANY_MATCH);
	const [find, setFind] = useState<FindState>({
		query: "",
		total: 0,
		current: -1,
	});
	// "Go to cell": the address being typed, or null when closed.
	const [jump, setJump] = useState<string | null>(null);
	const hits = useRef<Array<Point & { sheet: number }>>([]);
	/** A cell to show once the sheet it is on has been switched to. */
	const pending = useRef<Point | null>(null);
	const gridRef = useRef<SheetGridHandle>(null);
	const hud = useRef<HTMLDivElement>(null);

	// Parse once per document; position/settings are read at that moment.
	// biome-ignore lint/correctness/useExhaustiveDependencies: parse only when the bytes change
	useEffect(() => {
		const abort = new AbortController();
		let urls: string[] = [];
		setError(null);
		setLocked(false);
		setSheets(null);
		setMediaUrls([]);
		new Promise<PackedParseResult>((resolve) =>
			resolve(runWorker(workbookRequest(data, encoding), abort.signal)),
		)
			.then((result) => {
				if (abort.signal.aborted) return;
				if (!result.ok) {
					setLocked(result.reason === "password");
					setError(
						result.reason === "password"
							? t(
									"This spreadsheet is locked with a password and can't be opened.",
								)
							: t("The file is damaged or isn't a valid spreadsheet."),
					);
					brokenRef.current?.();
					return;
				}
				const list: Sheet[] = result.sheets.map(({ packed, ...sh }) => ({
					...sh,
					cells: new CellStore(packed),
				}));
				if (!list.length) {
					setError(t("This workbook has no sheets."));
					brokenRef.current?.();
					return;
				}
				const saved =
					position?.kind === "sheet" && rememberPosition ? position.sheet : -1;
				const firstVisible = Math.max(
					0,
					list.findIndex((sh) => !sh.hiddenSheet),
				);
				urls = (result.media ?? []).map((m) =>
					m.bytes.length
						? URL.createObjectURL(
								new Blob([m.bytes as BlobPart], { type: m.type }),
							)
						: "",
				);
				setMediaUrls(urls);
				setAccents(result.accents ?? []);
				setTheme(result.theme ?? []);
				// Where the reader left it, else where its author did. A sheet
				// the file hides is not one to open on.
				const at = saved >= 0 && saved < list.length ? saved : result.active;
				setIndex(
					at !== undefined && list[at] && !list[at].hiddenSheet
						? at
						: firstVisible,
				);
				setStyles(result.styles ?? []);
				setArranged({});
				setSheets(list);
			})
			.catch((e) => {
				if (abort.signal.aborted || e?.name === "AbortError") return;
				setError(
					explainFailure(
						e,
						t("The file is damaged or isn't a valid spreadsheet."),
					),
				);
				brokenRef.current?.();
			});
		return () => {
			abort.abort();
			for (const url of urls) if (url) URL.revokeObjectURL(url);
		};
	}, [data, fileFormat, encoding]);

	const sheet = sheets?.[index];
	const how = arranged[index];
	const gridlines = gridShown[index] ?? sheet?.gridlines !== false;
	const rearrange = (change: Arrangement | undefined) =>
		setArranged((all) => {
			const next = { ...all };
			if (change?.sort || change?.filter?.text.trim()) next[index] = change;
			else delete next[index];
			return next;
		});
	// Sheets the file hides are left out, as Excel and Google Sheets
	// leave them out: no tab, and find does not lead into them. (A
	// workbook with nothing but hidden sheets still shows them; their
	// cells keep feeding the charts that read from them.)
	const anyVisible = sheets?.some((sh) => !sh.hiddenSheet) ?? false;
	const offered = useCallback(
		(sh: Sheet) => !sh.hiddenSheet || !anyVisible,
		[anyVisible],
	);
	const widths = useMemo(
		() => (sheet && resized[index]) || sheet?.widths || [],
		[sheet, resized, index],
	);
	const colX = useMemo(() => columnOffsets(widths), [widths]);
	const width = colX[colX.length - 1] ?? 0;
	const height = sheet?.rowPrefix[sheet.rows] ?? 0;

	const mergeIndex = useMemo<MergeIndex>(() => {
		const map = new Map<number, MergeRange>();
		const large: MergeRange[] = [];
		if (!sheet || !sheet.merges.length) return { map, large, any: false };
		let budget = MAX_INDEXED_MERGE_CELLS;
		for (const m of sheet.merges) {
			const area = (m.r1 - m.r0 + 1) * (m.c1 - m.c0 + 1);
			if (area > budget) {
				large.push(m);
				continue;
			}
			budget -= area;
			for (let r = m.r0; r <= m.r1; r++) {
				for (let c = m.c0; c <= m.c1; c++) {
					map.set(key(r, c), m);
				}
			}
		}
		return { map, large, any: true };
	}, [sheet]);

	const mergeAt = useCallback(
		(r: number, c: number) => {
			if (!mergeIndex.any) return undefined;
			return (
				mergeIndex.map.get(key(r, c)) ??
				(mergeIndex.large.length
					? mergeIndex.large.find(
							(m) => r >= m.r0 && r <= m.r1 && c >= m.c0 && c <= m.c1,
						)
					: undefined)
			);
		},
		[mergeIndex],
	);

	const select = useCallback(
		(r: number, c: number, extend = false) => {
			if (extend && anchor) {
				setFocus({ r, c });
				return;
			}
			const m = mergeAt(r, c);
			setAnchor(m ? { r: m.r0, c: m.c0 } : { r, c });
			setFocus(null);
		},
		[anchor, mergeAt],
	);

	const range: Range | null = useMemo(
		() => (anchor ? rangeOf(anchor, focus ?? anchor) : null),
		[anchor, focus],
	);
	const single = !!range && range.r0 === range.r1 && range.c0 === range.c1;

	const copy = useCallback((value: string, what = t("Copied")) => {
		navigator.clipboard
			?.writeText(value)
			.then(() => toast(what))
			.catch(() => toast(t("Couldn't copy. Please try again.")));
	}, []);
	const copySelection = useCallback(() => {
		if (!sheet || !range) return;
		const text = rangeText(sheet, range);
		if (text === null) {
			toast(t("Select a smaller range to copy."));
			return;
		}
		if (single) {
			if (text) copy(text);
			return;
		}
		const rows = range.r1 - range.r0 + 1;
		const cols = range.c1 - range.c0 + 1;
		copy(text, t("Copied {rows} × {cols} cells", { rows, cols }));
	}, [sheet, range, single, copy]);

	const setWidth = useCallback(
		(c: number, w: number) =>
			setResized((all) => {
				const next = [...(all[index] ?? sheet?.widths ?? [])];
				next[c] = Math.round(Math.min(MAX_COL, Math.max(MIN_COL, w)));
				return { ...all, [index]: next };
			}),
		[index, sheet],
	);

	// --- find, across every sheet ---
	// biome-ignore lint/correctness/useExhaustiveDependencies: a new query or workbook restarts the search; switching sheets must not
	useEffect(() => {
		if (!findOpen || !sheets) return;
		const q = find.query.trim();
		const t = window.setTimeout(() => {
			const found: Array<Point & { sheet: number }> = [];
			if (q) {
				sheets.forEach((sh, si) => {
					if (!offered(sh)) return;
					const here: Point[] = [];
					for (const [k, cell] of sh.cells)
						if (matches(cell.value, q, findOptions)) here.push(cellCoords(k));
					here.sort((a, b) => a.r - b.r || a.c - b.c);
					for (const hit of here) found.push({ ...hit, sheet: si });
				});
			}
			hits.current = found;
			// Start with the first match on the sheet being looked at.
			const start = Math.max(
				0,
				found.findIndex((h) => h.sheet === index),
			);
			setFind((f) => ({
				...f,
				total: found.length,
				current: found.length ? start : -1,
			}));
			const first = found[start];
			if (first) go(first);
		}, 150);
		return () => window.clearTimeout(t);
	}, [find.query, findOptions, findOpen, sheets]);

	const go = (hit: Point & { sheet: number }) => {
		if (hit.sheet !== index) {
			pending.current = { r: hit.r, c: hit.c };
			setIndex(hit.sheet);
			return;
		}
		setAnchor({ r: hit.r, c: hit.c });
		setFocus(null);
		gridRef.current?.reveal(hit.r, hit.c, STRIP_ROOM);
	};
	const stepFind = (dir: 1 | -1) => {
		if (!find.total) return;
		const current = (find.current + dir + find.total) % find.total;
		setFind((f) => ({ ...f, current }));
		go(hits.current[current]);
	};

	/** Select the cell at a typed address ("B12") and bring it into view. */
	const goToCell = () => {
		const typed = jump ?? "";
		setJump(null);
		const at = parseCellAddress(typed);
		// Addresses are the file's; hidden rows and columns are not shown.
		const r = at && sheet ? sheet.rowOrigins.indexOf(at.row) : -1;
		const c = at && sheet ? sheet.colOrigins.indexOf(at.col) : -1;
		if (r < 0 || c < 0) {
			toast(t("No cell {cell} on this sheet", { cell: typed.trim() || "?" }));
			return;
		}
		select(r, c);
		gridRef.current?.reveal(r, c, STRIP_ROOM);
	};

	// --- charts on the sheet, parsed where there is a DOM ---
	const charts = useMemo(() => {
		const out = new Map<GridObject, Chart>();
		if (!sheet?.objects) return out;
		const colors = chartColors(accents);
		for (const object of sheet.objects) {
			if (!object.chartXml) continue;
			try {
				const doc = new DOMParser().parseFromString(
					object.chartXml,
					"application/xml",
				);
				if (doc.getElementsByTagName("parsererror").length) continue;
				// A chart with no stored values reads its ranges from the sheets.
				const chart = readChart(doc, colors, (formula, numeric) =>
					rangeValues(parsed ?? [], formula, numeric ?? false),
				);
				if (chart) out.set(object, chart);
			} catch {
				// An odd chart part: the grid still shows.
			}
		}
		return out;
	}, [sheet, parsed, accents]);

	// --- text boxes and shapes on the sheet, likewise ---
	const shaped = sheet?.objects?.some((object) => object.shapeXml) ?? false;
	useEffect(() => {
		if (!shaped || shapeKit) return;
		let alive = true;
		Promise.all([import("@/lib/sheetShapes"), import("./SheetShape")])
			.then(([{ readShapes }, { SheetShapes }]) => {
				if (alive)
					setShapeKit({
						read: (object) =>
							readShapes(object.shapeXml ?? "", theme, object.images),
						Shapes: SheetShapes,
					});
			})
			.catch(() => {
				// The sheet still shows, without them.
			});
		return () => {
			alive = false;
		};
	}, [shaped, shapeKit, theme]);
	const shapes = useMemo(() => {
		const out = new Map<GridObject, SheetShape[]>();
		if (shapeKit)
			for (const object of sheet?.objects ?? [])
				if (object.shapeXml) out.set(object, shapeKit.read(object));
		return out;
	}, [sheet, shapeKit]);

	// Objects hang from their columns, so they move (and stretch, when
	// anchored at both ends) as columns are resized. They may sit beyond
	// the last cell; the grid must reach them.
	const { placed, extentW, extentH } = useMemo(() => {
		const items: PlacedObject[] = (sheet?.objects ?? []).map((object) => {
			const edge = (col: number, dx: number) =>
				(col < colX.length
					? colX[col]
					: width + (col - (colX.length - 1)) * DEFAULT_COL_WIDTH) + dx;
			const left = edge(object.col, object.dx);
			const w =
				object.endCol !== undefined
					? Math.max(8, edge(object.endCol, object.endDx ?? 0) - left)
					: object.w;
			return { object, left, w };
		});
		let maxW = width;
		let maxH = height;
		for (const p of items) {
			const right = p.left + p.w + 16;
			const bottom = p.object.y + p.object.h + 16;
			if (right > maxW) maxW = right;
			if (bottom > maxH) maxH = bottom;
		}
		return { placed: items, extentW: maxW, extentH: maxH };
	}, [sheet, colX, width, height]);

	const cell =
		single && range && sheet
			? sheet.cells.get(key(range.r0, range.c0))
			: undefined;
	const stats = useMemo(
		() => (sheet && range && !single ? rangeStats(sheet, range) : null),
		[sheet, range, single],
	);
	const totals = stats?.unavailable
		? t("Total unavailable")
		: stats &&
			t("Sum {sum} · Average {average} · Count {count}", {
				sum: format(stats.sum),
				average: format(stats.sum / stats.count),
				count: stats.count,
			});
	// What a screen reader says as the selection moves. The grid is drawn
	// a window at a time, so its cells can't be walked one by one: the
	// cell (or range) the keys reach is said instead, as the bar shows it.
	const spoken =
		!range || !sheet
			? ""
			: single
				? [
						rangeLabel(sheet, range),
						cell?.noCachedResult
							? t("No saved result")
							: cell?.value || t("Empty"),
						cell?.formula,
						cell?.note,
					]
						.filter(Boolean)
						.join(", ")
				: [
						rangeLabel(sheet, range),
						t("{rows} × {cols} cells", {
							rows: range.r1 - range.r0 + 1,
							cols: range.c1 - range.c0 + 1,
						}),
						totals,
					]
						.filter(Boolean)
						.join(", ");

	// What the sheet has more of than is shown, said where it is seen.
	const limited = [
		sheet?.limit?.rows !== undefined &&
			t("Only the first {n} rows are shown.", {
				n: sheet.limit.rows,
			}),
		sheet?.limit?.columns !== undefined &&
			t("Only the first {n} columns are shown.", {
				n: sheet.limit.columns,
			}),
	]
		.filter(Boolean)
		.join(" ");

	const zoomToGrid = useCallback((z: number) => gridRef.current?.zoomTo(z), []);
	const foot = useFootBar();
	const zoomControl = (
		<ZoomControl
			label={`${Math.round(zoom * 100)}%`}
			onOut={() => gridRef.current?.zoomBy(1 / 1.2)}
			onIn={() => gridRef.current?.zoomBy(1.2)}
			onReset={() => zoomToGrid(1)}
			resetLabel={t("Reset zoom to 100%")}
			presets={percentPresets(ZOOM_LEVELS, zoom, zoomToGrid)}
			testId="sheet"
		/>
	);

	const multiSheet = (sheets?.filter(offered).length ?? 0) > 1;
	const bottom = sheets ? (
		<>
			{/* What the rows and the chosen cell are: strips over the tabs,
			 * or a card beside the rail on a phone held sideways. */}
			<div className={s.notes}>
				{how && sheet && parsed && (
					<div className={s.arranged} data-testid="sheet-arranged">
						<span>
							{[
								how.sort &&
									t("Sorted by column {col}", {
										col: colName(
											sheet.colOrigins[how.sort.col] ?? how.sort.col,
										),
									}),
								how.filter?.text.trim() &&
									t("Showing {shown} of {total} rows", {
										shown: sheet.cells.size ? sheet.rows : 0,
										total: parsed[index].rows,
									}),
							]
								.filter(Boolean)
								.join(" · ")}
						</span>
						<Button
							variant="ghost"
							onClick={() => rearrange(undefined)}
							data-testid="sheet-arranged-clear"
						>
							{t("Show every row")}
						</Button>
					</div>
				)}
				{limited && (
					<p className={s.limit} data-testid="sheet-limit">
						{limited}
					</p>
				)}
				{range && sheet && (
					<div className={s.detail} data-testid="cell-detail">
						<span className={s.addr}>{rangeLabel(sheet, range)}</span>
						<span className={s.value}>
							{single ? (
								<>
									{cell?.noCachedResult
										? t("No saved result")
										: cell?.value || t("Empty")}
									{cell?.formula && (
										<span className={s.formula}>{cell.formula}</span>
									)}
									{cell?.link &&
										(SAFE_LINK.test(cell.link.trim()) ? (
											// Shown to copy: the app follows no link (LinkGuard).
											<a
												className={s.link}
												href={cell.link}
												dir="ltr"
												data-testid="cell-link"
											>
												{cell.link}
											</a>
										) : (
											<span
												className={s.link}
												dir="ltr"
												data-testid="cell-link"
											>
												{cell.link}
											</span>
										))}
									{cell?.note && (
										<span
											className={s.note}
											dir="auto"
											title={cell.note}
											data-testid="cell-note"
										>
											{cell.note}
										</span>
									)}
								</>
							) : (
								<>
									{t("{rows} × {cols} cells", {
										rows: range.r1 - range.r0 + 1,
										cols: range.c1 - range.c0 + 1,
									})}
									{stats && (
										<span className={s.formula} data-testid="range-stats">
											{totals}
										</span>
									)}
								</>
							)}
						</span>
						<IconButton
							label={single ? t("Copy value") : t("Copy cells")}
							disabled={single && !cell?.value}
							onClick={copySelection}
							data-testid="sheet-copy"
						>
							<Copy size={18} />
						</IconButton>
					</div>
				)}
			</div>
			<div className={s.bar}>
				{multiSheet ? (
					<div
						className={s.tabs}
						role="tablist"
						data-roving-tabs=""
						aria-label={t("Sheets")}
					>
						{sheets.map((sh, i) =>
							offered(sh) ? (
								<button
									type="button"
									role="tab"
									key={sh.name}
									id={`${tabsId}-tab-${i}`}
									aria-controls={`${tabsId}-panel`}
									aria-selected={i === index}
									className={s.tab}
									onClick={() => setIndex(i)}
									data-testid={`sheet-tab-${i}`}
								>
									{sh.name}
								</button>
							) : null,
						)}
					</div>
				) : (
					<span className={s.size}>
						{sheet
							? [
									tn(sheet.rows, "{n} row", "{n} rows"),
									tn(sheet.cols, "{n} column", "{n} columns"),
								].join(" · ")
							: ""}
					</span>
				)}
				{/* A wide desktop has the zoom control in the top bar. */}
				{foot && zoomControl}
			</div>
		</>
	) : undefined;

	return (
		<Shell
			name={name}
			format={fileFormat}
			onClose={onClose}
			active={active}
			hud={hud}
			pager={sheets && !foot ? zoomControl : undefined}
			details={details}
			onFind={
				sheets
					? (query) => {
							if (query) setFind((f) => ({ ...f, query }));
							setFindOpen(true);
						}
					: undefined
			}
			menu={
				sheet
					? (close) => {
							// Sorting and filtering go by the column of the cell picked.
							const col = anchor?.c;
							const where =
								col === undefined
									? t("Pick a cell in the column first")
									: t("Column {col}", {
											col: colName(sheet.colOrigins[col] ?? col),
										});
							const sortBy = (dir: 1 | -1) => {
								close();
								if (col !== undefined)
									rearrange({ ...how, sort: { col, dir } });
							};
							return (
								<>
									<SheetItem
										icon={<LocateFixed size={20} />}
										onClick={() => {
											close();
											setJump("");
										}}
										testId="sheet-go-to"
									>
										{t("Go to cell")}
									</SheetItem>
									<SheetItem
										icon={<ArrowDownAZ size={20} />}
										disabled={col === undefined}
										hint={where}
										checked={how?.sort?.col === col && how?.sort?.dir === 1}
										onClick={() => sortBy(1)}
										testId="sheet-sort-up"
									>
										{t("Sort A to Z")}
									</SheetItem>
									<SheetItem
										icon={<ArrowUpZA size={20} />}
										disabled={col === undefined}
										hint={where}
										checked={how?.sort?.col === col && how?.sort?.dir === -1}
										onClick={() => sortBy(-1)}
										testId="sheet-sort-down"
									>
										{t("Sort Z to A")}
									</SheetItem>
									<SheetItem
										icon={<Filter size={20} />}
										disabled={col === undefined}
										hint={where}
										onClick={() => {
											close();
											if (col !== undefined)
												setFiltering({
													col,
													text: how?.filter?.col === col ? how.filter.text : "",
												});
										}}
										testId="sheet-filter"
									>
										{t("Filter by this column")}
									</SheetItem>
									{how && (
										<SheetItem
											icon={<FilterX size={20} />}
											onClick={() => {
												close();
												rearrange(undefined);
											}}
											testId="sheet-unarrange"
										>
											{t("Show every row")}
										</SheetItem>
									)}
									<SheetItem
										icon={<Grid3x3 size={20} />}
										checked={gridlines}
										onClick={() => {
											close();
											setGridShown((all) => ({ ...all, [index]: !gridlines }));
										}}
										testId="sheet-gridlines"
									>
										{t("Gridlines")}
									</SheetItem>
									{textual && (
										<SheetItem
											icon={<Languages size={20} />}
											onClick={() => {
												close();
												setEncodingOpen(true);
											}}
											testId="sheet-encoding"
										>
											{t("Text encoding")}
										</SheetItem>
									)}
								</>
							);
						}
					: undefined
			}
			onPrint={
				sheet
					? async (root) => {
							const { renderToStaticMarkup } = await import("react-dom/server");
							const objects = placed.map(({ object, left, w }, index) => {
								const node = document.createElement("div");
								if (object.shapeXml) node.className = s.shapes;
								node.innerHTML = renderToStaticMarkup(
									<SheetObject
										object={object}
										w={w}
										chart={charts.get(object)}
										shapes={shapes.get(object)}
										kit={shapeKit}
										mediaUrls={mediaUrls}
									/>,
									{ identifierPrefix: `print-chart-${index}-` },
								);
								return { node, x: left, y: object.y, w, h: object.h };
							});
							printSheet(root, sheet, widths, looks, objects, styles);
						}
					: undefined
			}
			actions={
				<IconButton
					label={t("Find")}
					shortcut={hintFor("find")}
					onClick={() => setFindOpen(true)}
					active={findOpen}
					disabled={!sheets}
					data-testid="sheet-find"
				>
					<Search size={20} />
				</IconButton>
			}
			find={
				findOpen ? (
					<FindBar
						state={find}
						onQuery={(query) => setFind((f) => ({ ...f, query }))}
						onStep={stepFind}
						options={findOptions}
						onOptions={setFindOptions}
						onClose={() => {
							setFindOpen(false);
							setFind({ query: "", total: 0, current: -1 });
						}}
					/>
				) : undefined
			}
			bottom={bottom}
		>
			<p id={hintId} className="visually-hidden">
				{t(
					"Use the arrow keys to move between cells, and Shift to select several.",
				)}
			</p>
			<p
				className="visually-hidden"
				aria-live="polite"
				data-testid="sheet-said"
			>
				{spoken}
			</p>
			{sheet && sheets && (
				<div
					role={multiSheet ? "tabpanel" : undefined}
					id={multiSheet ? `${tabsId}-panel` : undefined}
					aria-labelledby={multiSheet ? `${tabsId}-tab-${index}` : undefined}
					style={{ display: "contents" }}
				>
					<SheetGrid
						gridRef={gridRef}
						sheet={sheet}
						sheets={sheets}
						index={index}
						setIndex={setIndex}
						offered={offered}
						widths={widths}
						colX={colX}
						extentW={extentW}
						extentH={extentH}
						placed={placed}
						charts={charts}
						shapes={shapes}
						shapeKit={shapeKit}
						mediaUrls={mediaUrls}
						gridlines={gridlines}
						lookMeta={lookMeta}
						mergeIndex={mergeIndex}
						mergeAt={mergeAt}
						anchor={anchor}
						focus={focus}
						range={range}
						single={single}
						setAnchor={setAnchor}
						setFocus={setFocus}
						select={select}
						copySelection={copySelection}
						setWidth={setWidth}
						zoom={zoom}
						setZoom={setZoom}
						hud={hud}
						active={active}
						shown={shown}
						rememberPosition={rememberPosition}
						position={position}
						onPosition={onPosition}
						pendingRef={pending}
						hintId={hintId}
					/>
				</div>
			)}
			{!sheets && !error && (
				<StateView>
					<Spinner label={t("Opening spreadsheet")} />
				</StateView>
			)}
			<Dialog
				open={jump !== null}
				title={t("Go to cell")}
				onClose={() => setJump(null)}
				actions={
					jump !== null ? (
						<>
							<Button variant="ghost" onClick={() => setJump(null)}>
								{t("Cancel")}
							</Button>
							<Button onClick={goToCell} data-testid="sheet-go-to-go">
								{t("Go")}
							</Button>
						</>
					) : undefined
				}
			>
				{jump !== null && (
					<form
						onSubmit={(e) => {
							e.preventDefault();
							goToCell();
						}}
					>
						<input
							className={shellStyles.input}
							dir="ltr"
							autoCapitalize="characters"
							autoComplete="off"
							spellCheck={false}
							placeholder="B12"
							value={jump}
							onChange={(e) => setJump(e.target.value)}
							aria-label={t("Cell, for example B12")}
							data-testid="sheet-go-to-input"
						/>
					</form>
				)}
			</Dialog>
			<Dialog
				open={filtering !== null}
				title={t("Filter by this column")}
				onClose={() => setFiltering(null)}
				actions={
					filtering !== null ? (
						<>
							<Button variant="ghost" onClick={() => setFiltering(null)}>
								{t("Cancel")}
							</Button>
							<Button
								onClick={() => {
									rearrange({ ...how, filter: filtering });
									setFiltering(null);
								}}
								data-testid="sheet-filter-go"
							>
								{t("Filter")}
							</Button>
						</>
					) : undefined
				}
			>
				{filtering !== null && (
					<form
						onSubmit={(e) => {
							e.preventDefault();
							rearrange({ ...how, filter: filtering });
							setFiltering(null);
						}}
					>
						<p className={shellStyles.meta}>
							{t("Show only the rows whose cell in column {col} holds:", {
								col: colName(sheet?.colOrigins[filtering.col] ?? filtering.col),
							})}
						</p>
						<input
							className={shellStyles.input}
							dir="auto"
							autoComplete="off"
							spellCheck={false}
							value={filtering.text}
							onChange={(e) =>
								setFiltering((f) => (f ? { ...f, text: e.target.value } : f))
							}
							aria-label={t("Filter by this column")}
							data-testid="sheet-filter-input"
						/>
					</form>
				)}
			</Dialog>
			<SheetPanel
				open={encodingOpen}
				title={t("Text encoding")}
				onClose={() => setEncodingOpen(false)}
			>
				{encodingOpen &&
					ENCODINGS.map((value) => (
						<SheetItem
							key={value}
							checked={encoding === value}
							onClick={() => {
								setEncoding(value);
								setEncodingOpen(false);
							}}
						>
							{value === "auto" ? t("Automatic") : value.toUpperCase()}
						</SheetItem>
					))}
			</SheetPanel>
			{error && (
				<StateView
					icon={<ErrorArt />}
					title={
						locked ? t("Password protected") : t("Can't show this spreadsheet")
					}
					action={<Button onClick={onClose}>{t("Close")}</Button>}
				>
					{error}
				</StateView>
			)}
		</Shell>
	);
}

/** A picture, chart, text box or shape of a sheet, in the room its
 * holder gives it; or a few words in place of one that can't be drawn. */
function SheetObject({
	object,
	w,
	chart,
	shapes,
	kit,
	mediaUrls,
}: {
	object: GridObject;
	w: number;
	chart?: Chart;
	shapes?: SheetShape[];
	kit: ShapeKit | null;
	mediaUrls: string[];
}) {
	const src = object.image === undefined ? "" : mediaUrls[object.image];
	if (chart) return <SlideChart chart={chart} w={w} h={object.h} />;
	if (src) return <img src={src} alt={object.alt ?? ""} draggable={false} />;
	if (object.shapeXml)
		return kit && shapes ? (
			<kit.Shapes shapes={shapes} w={w} h={object.h} mediaUrls={mediaUrls} />
		) : null;
	return (
		<div className={s.unavailable}>
			{object.chartXml
				? t("Chart preview unavailable")
				: object.missing === "drawing"
					? t("A drawing here can't be shown.")
					: t("Image")}
		</div>
	);
}

/**
 * The virtualised scrolling grid, isolated from SheetView so scroll
 * updates never re-render Shell, toolbars, tabs, or dialogs.
 */
const SheetGrid = memo(function SheetGrid({
	gridRef,
	sheet,
	sheets,
	index,
	setIndex,
	offered,
	widths,
	colX,
	extentW,
	extentH,
	placed,
	charts,
	shapes,
	shapeKit,
	mediaUrls,
	gridlines,
	lookMeta,
	mergeIndex,
	mergeAt,
	anchor,
	focus,
	range,
	single,
	setAnchor,
	setFocus,
	select,
	copySelection,
	setWidth,
	zoom,
	setZoom,
	hud,
	active,
	shown,
	rememberPosition,
	position,
	onPosition,
	pendingRef,
	hintId,
}: {
	gridRef: MutableRefObject<SheetGridHandle | null>;
	sheet: Sheet;
	sheets: Sheet[];
	index: number;
	setIndex: Dispatch<SetStateAction<number>>;
	offered: (sh: Sheet) => boolean;
	widths: number[];
	colX: number[];
	extentW: number;
	extentH: number;
	placed: PlacedObject[];
	charts: Map<GridObject, Chart>;
	shapes: Map<GridObject, SheetShape[]>;
	shapeKit: ShapeKit | null;
	mediaUrls: string[];
	gridlines: boolean;
	lookMeta: LookMeta[];
	mergeIndex: MergeIndex;
	mergeAt: (r: number, c: number) => MergeRange | undefined;
	anchor: Point | null;
	focus: Point | null;
	range: Range | null;
	single: boolean;
	setAnchor: Dispatch<SetStateAction<Point | null>>;
	setFocus: Dispatch<SetStateAction<Point | null>>;
	select: (r: number, c: number, extend?: boolean) => void;
	copySelection: () => void;
	setWidth: (c: number, w: number) => void;
	zoom: number;
	setZoom: Dispatch<SetStateAction<number>>;
	hud: RefObject<HTMLDivElement>;
	active: boolean;
	shown: boolean;
	rememberPosition: boolean;
	position: ViewerProps["position"];
	onPosition: ViewerProps["onPosition"];
	pendingRef: MutableRefObject<Point | null>;
	hintId: string;
}) {
	const [view, setView] = useState({ top: 0, left: 0, w: 400, h: 600 });
	const scroller = useRef<HTMLDivElement>(null);
	const surface = useRef<HTMLDivElement>(null);
	const restored = useRef<Sheet | null>(null);
	const shownRef = useRef(shown);
	shownRef.current = shown;
	const awayResized = useRef(false);
	const remeasure = useRef(() => {});
	const zoomRef = useRef(zoom);
	zoomRef.current = zoom;

	// Frozen panes, unless they would swallow the screen (a phone
	// showing a sheet frozen for a wide monitor).
	const frozenRows =
		sheet.freeze &&
		sheet.rowPrefix[sheet.freeze.rows] * zoom <= view.h * MAX_FROZEN
			? sheet.freeze.rows
			: 0;
	const frozenCols =
		sheet.freeze && (colX[sheet.freeze.cols] ?? 0) * zoom <= view.w * MAX_FROZEN
			? sheet.freeze.cols
			: 0;
	const frozenH = sheet.rowPrefix[frozenRows];
	const frozenW = colX[frozenCols] ?? 0;

	// Track the viewport for windowing.
	useLayoutEffect(() => {
		const el = scroller.current;
		if (!el) return;
		const measure = () => {
			if (!el.clientWidth) return;
			if (!shownRef.current) {
				awayResized.current = true;
				return;
			}
			const w = el.clientWidth;
			const h = el.clientHeight;
			setView((v) => (v.w === w && v.h === h ? v : { ...v, w, h }));
		};
		measure();
		remeasure.current = measure;
		const fit = fitWhenSettled(measure);
		const ro = new ResizeObserver(() => {
			if (!shownRef.current) {
				awayResized.current = true;
				return;
			}
			fit.run();
		});
		ro.observe(el);
		return () => {
			ro.disconnect();
			fit.stop();
			remeasure.current = () => {};
		};
	}, []);
	useLayoutEffect(() => {
		if (!shown || !awayResized.current) return;
		awayResized.current = false;
		remeasure.current();
	}, [shown]);

	// The grid has the keyboard from the moment the sheet is shown, so
	// the arrows move through cells without a click into it first.
	useEffect(() => {
		if (active && document.activeElement === document.body)
			scroller.current?.focus({ preventScroll: true });
	}, [active]);

	const capture = usePositionCapture();
	const queuePosition = useCallback(
		(el: HTMLElement) => {
			if (!rememberPosition) return;
			const at = sheetPosition(el, index, zoomRef.current);
			capture.schedule(() => onPosition(at));
		},
		[rememberPosition, index, onPosition, capture],
	);
	useLayoutEffect(() => {
		if (!rememberPosition) capture.cancel();
	}, [rememberPosition, capture]);
	const viewRef = useRef(view);
	viewRef.current = view;
	const scrollFrame = useRef(0);
	const syncView = useCallback(() => {
		const el = scroller.current;
		if (!el) return;
		const previous = viewRef.current;
		const next = { ...previous, top: el.scrollTop, left: el.scrollLeft };
		const windowFor = (v: typeof view) =>
			computeVisibleWindow({
				rows: sheet.rows,
				cols: sheet.cols,
				colOffsets: colX,
				rowOffsets: sheet.rowPrefix,
				scrollTop: v.top / zoomRef.current,
				scrollLeft: v.left / zoomRef.current,
				viewportWidth: v.w / zoomRef.current,
				viewportHeight: v.h / zoomRef.current,
			});
		const before = windowFor(previous);
		const after = windowFor(next);
		if (
			before.r0 === after.r0 &&
			before.r1 === after.r1 &&
			before.c0 === after.c0 &&
			before.c1 === after.c1
		)
			return;
		viewRef.current = next;
		setView(next);
	}, [sheet, colX]);
	const onScroll = () => {
		const el = scroller.current;
		if (!el) return;
		if (!scrollFrame.current)
			scrollFrame.current = requestAnimationFrame(() => {
				scrollFrame.current = 0;
				syncView();
			});
		queuePosition(el);
	};
	useEffect(
		() => () => {
			cancelAnimationFrame(scrollFrame.current);
		},
		[],
	);
	// biome-ignore lint/correctness/useExhaustiveDependencies: discard a queued frame when sheet geometry changes
	useEffect(
		() => () => {
			cancelAnimationFrame(scrollFrame.current);
			scrollFrame.current = 0;
		},
		[syncView],
	);

	// The grid is windowed, so it re-flows on every frame of a pinch:
	// the cells stay sharp and the headers stay put while zooming.
	const commit = useCallback(
		(z: number) => flushSync(() => setZoom(z)),
		[setZoom],
	);
	const settle = useCallback(() => flushSync(syncView), [syncView]);
	const { zoomBy, zoomTo } = useZoom({
		fromCorner: true,
		scroller,
		content: surface,
		zoom,
		commit,
		hud,
		min: MIN_ZOOM,
		max: MAX_ZOOM,
		onSettle: settle,
		doubleTap: false,
		enabled: true,
		active,
	});

	/** Scroll just enough to bring a cell out from under the headers
	 * and frozen panes. Offsets are in surface (zoomed) pixels. */
	const reveal = useCallback(
		(r: number, c: number, below = 0) => {
			const el = scroller.current;
			if (!el) return;
			const z = zoomRef.current;
			if (r >= frozenRows) {
				const pinned = (HEADER_HEIGHT + frozenH) * z;
				const top = (HEADER_HEIGHT + sheet.rowPrefix[r]) * z;
				const bottom = (HEADER_HEIGHT + sheet.rowPrefix[r + 1]) * z;
				if (top < el.scrollTop + pinned) el.scrollTop = top - pinned;
				else if (bottom > el.scrollTop + el.clientHeight - below)
					// Well clear of the foot, where the strip with the
					// cell's value is about to open.
					el.scrollTop = below
						? Math.max(0, top - Math.max(pinned, el.clientHeight / 3))
						: bottom - el.clientHeight;
			}
			if (c >= frozenCols) {
				const pinned = (ROW_LABEL_WIDTH + frozenW) * z;
				const left = (ROW_LABEL_WIDTH + colX[c]) * z;
				const right = (ROW_LABEL_WIDTH + colX[c + 1]) * z;
				if (left < el.scrollLeft + pinned) el.scrollLeft = left - pinned;
				else if (right > el.scrollLeft + el.clientWidth)
					el.scrollLeft = right - el.clientWidth;
			}
		},
		[sheet, colX, frozenRows, frozenCols, frozenH, frozenW],
	);

	useImperativeHandle(gridRef, () => ({ reveal, zoomBy, zoomTo }), [
		reveal,
		zoomBy,
		zoomTo,
	]);

	// Restore the saved scroll offset once, then start fresh per sheet
	// (or at the cell a cross-sheet find is heading for).
	// biome-ignore lint/correctness/useExhaustiveDependencies: runs per sheet switch only
	useLayoutEffect(() => {
		if (restored.current === sheet) return;
		capture.cancel();
		const el = scroller.current;
		if (!el) return;
		if (!restored.current && position?.kind === "sheet" && rememberPosition) {
			el.scrollTop = position.top;
			el.scrollLeft = position.left;
		} else {
			el.scrollTop = 0;
			el.scrollLeft = 0;
		}
		restored.current = sheet;
		const target = pendingRef.current;
		pendingRef.current = null;
		setAnchor(target);
		setFocus(null);
		if (target) reveal(target.r, target.c, STRIP_ROOM);
		setView((v) => ({ ...v, top: el.scrollTop, left: el.scrollLeft }));
	}, [sheet]);

	// Switching between two sheets at the origin or zooming there need
	// not produce a scroll event. Capture after the grid has been reset.
	const lastView = useRef({ index, zoom });
	useLayoutEffect(() => {
		if (lastView.current.index === index && lastView.current.zoom === zoom)
			return;
		lastView.current = { index, zoom };
		if (scroller.current) queuePosition(scroller.current);
	}, [index, zoom, queuePosition]);

	const win = computeVisibleWindow({
		rows: sheet.rows,
		cols: sheet.cols,
		colOffsets: colX,
		rowOffsets: sheet.rowPrefix,
		scrollTop: view.top / zoom,
		scrollLeft: view.left / zoom,
		viewportWidth: view.w / zoom,
		viewportHeight: view.h / zoom,
	});

	// Filter overflow merges once per scroll window instead of scanning all
	// large merges for every visible cell.
	const visibleLargeMerges = useMemo(() => {
		if (!mergeIndex.large.length) return EMPTY_MERGES;
		const out: MergeRange[] = [];
		for (const m of mergeIndex.large) {
			const inRow =
				(m.r1 >= win.r0 && m.r0 < win.r1) ||
				(frozenRows > 0 && m.r0 < frozenRows);
			if (!inRow) continue;
			const inCol =
				(m.c1 >= win.c0 && m.c0 < win.c1) ||
				(frozenCols > 0 && m.c0 < frozenCols);
			if (inCol) out.push(m);
		}
		return out;
	}, [
		mergeIndex.large,
		win.r0,
		win.r1,
		win.c0,
		win.c1,
		frozenRows,
		frozenCols,
	]);

	const mergeAtVisible = (r: number, c: number) => {
		if (!mergeIndex.any) return undefined;
		const direct = mergeIndex.map.get(key(r, c));
		if (direct) return direct;
		if (!visibleLargeMerges.length) return undefined;
		for (const m of visibleLargeMerges)
			if (r >= m.r0 && r <= m.r1 && c >= m.c0 && c <= m.c1) return m;
		return undefined;
	};

	/** Where Ctrl+arrow lands: the far end of the run of filled cells
	 * the cell is in, else the next filled cell, else the sheet's edge. */
	const dataEdge = (from: Point, dr: number, dc: number): Point => {
		const inside = (r: number, c: number) =>
			r >= 0 && r < sheet.rows && c >= 0 && c < sheet.cols;
		const filled = (r: number, c: number) =>
			!!sheet.cells.get(key(r, c))?.value;
		let { r, c } = from;
		if (!inside(r + dr, c + dc)) return from;
		if (filled(r, c) && filled(r + dr, c + dc)) {
			while (inside(r + dr, c + dc) && filled(r + dr, c + dc)) {
				r += dr;
				c += dc;
			}
		} else {
			do {
				r += dr;
				c += dc;
			} while (!filled(r, c) && inside(r + dr, c + dc));
		}
		return { r, c };
	};
	/** The row a screenful above or below a row. */
	const pageFrom = (r: number, dir: 1 | -1): number => {
		const el = scroller.current;
		if (!el) return r;
		const tall = Math.max(
			sheet.rowHeights[r] ?? 0,
			el.clientHeight / zoomRef.current - HEADER_HEIGHT - frozenH,
		);
		let to = r;
		while (
			to + dir >= 0 &&
			to + dir < sheet.rows &&
			Math.abs(sheet.rowPrefix[to + dir] - sheet.rowPrefix[r]) < tall
		)
			to += dir;
		return to === r ? Math.min(sheet.rows - 1, Math.max(0, r + dir)) : to;
	};

	const onKey = (e: React.KeyboardEvent) => {
		const mod = e.ctrlKey || e.metaKey;
		if (mod && e.key.toLowerCase() === "c") {
			if (range && !window.getSelection()?.toString()) {
				e.preventDefault();
				copySelection();
			}
			return;
		}
		if (mod && e.key.toLowerCase() === "a") {
			e.preventDefault();
			setAnchor({ r: 0, c: 0 });
			setFocus({ r: sheet.rows - 1, c: sheet.cols - 1 });
			return;
		}
		const paging = e.key === "PageDown" || e.key === "PageUp";
		// With Shift they move the window's tab instead (App.tsx).
		if (mod && paging && !e.shiftKey) {
			// Ctrl+Page Down and Up: the next and the previous sheet.
			const shown = sheets.map((sh, i) => (offered(sh) ? i : -1));
			const tabs = shown.filter((i) => i >= 0);
			const next = tabs[tabs.indexOf(index) + (e.key === "PageDown" ? 1 : -1)];
			e.preventDefault();
			if (next !== undefined) setIndex(next);
			return;
		}
		const d: Record<string, [number, number]> = {
			ArrowUp: [-1, 0],
			ArrowDown: [1, 0],
			ArrowLeft: [0, -1],
			ArrowRight: [0, 1],
		};
		// Shift moves the far corner of the range; plain keys move the cell.
		const base = (e.shiftKey ? (focus ?? anchor) : anchor) ?? { r: 0, c: 0 };
		const delta = d[e.key];
		let to: Point;
		if (delta)
			to = mod
				? dataEdge(base, delta[0], delta[1])
				: stepCell(base, delta, mergeAt(base.r, base.c));
		else if (e.altKey) return;
		else if (e.key === "Home") to = mod ? { r: 0, c: 0 } : { r: base.r, c: 0 };
		else if (e.key === "End")
			to = mod
				? { r: sheet.rows - 1, c: sheet.cols - 1 }
				: { r: base.r, c: sheet.cols - 1 };
		else if (paging)
			to = { r: pageFrom(base.r, e.key === "PageDown" ? 1 : -1), c: base.c };
		else if (e.key === "Enter")
			// Enter goes down a cell and Shift+Enter up, as when reading
			// down a column in a spreadsheet program.
			to = stepCell(
				anchor ?? { r: 0, c: 0 },
				[e.shiftKey ? -1 : 1, 0],
				anchor ? mergeAt(anchor.r, anchor.c) : undefined,
			);
		else return;
		e.preventDefault();
		const r = Math.min(sheet.rows - 1, Math.max(0, to.r));
		const c = Math.min(sheet.cols - 1, Math.max(0, to.c));
		const extend = e.shiftKey && e.key !== "Enter";
		const destination = extend ? undefined : mergeAt(r, c);
		select(r, c, extend);
		reveal(destination?.r0 ?? r, destination?.c0 ?? c);
	};

	// --- pointer: click, shift-click, drag a range, drag its handle ---
	const dragging = useRef(false);
	const cellUnder = (target: EventTarget | null, x: number, y: number) => {
		const el =
			(dragging.current ? document.elementFromPoint(x, y) : target) ?? null;
		const cell = (el as HTMLElement | null)?.closest?.<HTMLElement>("[data-r]");
		if (!cell) return null;
		return { r: Number(cell.dataset.r), c: Number(cell.dataset.c) };
	};
	const onPointerDown = (e: React.PointerEvent) => {
		const handle = (e.target as HTMLElement).closest(`.${s.grip}`);
		if (handle) {
			dragging.current = true;
			e.currentTarget.setPointerCapture(e.pointerId);
			e.preventDefault();
			return;
		}
		if (e.pointerType !== "mouse" || e.button !== 0) return;
		const cell = cellUnder(e.target, e.clientX, e.clientY);
		if (!cell) return;
		select(cell.r, cell.c, e.shiftKey);
		dragging.current = true;
		e.currentTarget.setPointerCapture(e.pointerId);
	};
	const onPointerMove = (e: React.PointerEvent) => {
		if (!dragging.current) return;
		const cell = cellUnder(e.target, e.clientX, e.clientY);
		if (
			cell &&
			(cell.r !== (focus ?? anchor)?.r || cell.c !== (focus ?? anchor)?.c)
		)
			setFocus(cell);
	};
	const onPointerUp = () => {
		dragging.current = false;
	};
	/** Taps (touch, pen): mouse clicks were handled on pointer down. */
	const onClick = (e: React.MouseEvent) => {
		const native = e.nativeEvent as PointerEvent;
		if (native.pointerType === "mouse") return;
		const cell = cellUnder(e.target, e.clientX, e.clientY);
		if (cell) select(cell.r, cell.c, e.shiftKey);
	};

	// --- column resizing ---
	const resizing = useRef<{ c: number; x: number; w: number } | null>(null);
	/** Double-click or Enter on a column edge: fit the widest text on screen. */
	const autoFit = (c: number) => {
		let widest = MIN_COL;
		for (let r = Math.min(win.r0, frozenRows ? 0 : win.r0); r < win.r1; r++) {
			const cell = sheet.cells.get(key(r, c));
			if (!cell?.value) continue;
			const meta = cell.style !== undefined ? lookMeta[cell.style] : undefined;
			widest = Math.max(
				widest,
				textWidth(
					cell.value,
					meta?.bold ?? false,
					meta?.family ?? FACE,
					meta?.size ?? 13,
				) + 16,
			);
		}
		setWidth(c, widest);
	};

	/** The cells of rows [r0, r1) x columns [c0, c1), `shift` px to the
	 * right (panes that include the row rail). With `ghosts`, only the
	 * text that runs out of a frozen column past the freeze line. */
	const cellsFor = (
		r0: number,
		r1: number,
		c0: number,
		c1: number,
		shift: number,
		ghosts = false,
	): JSX.Element[] => {
		const out: JSX.Element[] = [];
		if (r1 <= r0 || c1 <= c0) return out;
		const drawn = mergeIndex.any ? new Set<number>() : null;
		for (let r = r0; r < r1; r++) {
			for (let c = c0; c < c1; c++) {
				const m = mergeIndex.any ? mergeAtVisible(r, c) : undefined;
				const ar = m ? m.r0 : r;
				const ac = m ? m.c0 : c;
				const k = key(ar, ac);
				if (drawn) {
					if (drawn.has(k)) continue;
					drawn.add(k);
				}
				const cell = sheet.cells.get(k);
				const value = cell?.value ?? "";
				const meta =
					cell?.style !== undefined ? lookMeta[cell.style] : undefined;
				const numeric = value ? NUMERIC.test(value) : false;
				const rtl = value ? hasRtl(value) : false;
				let w = m ? colX[m.c1 + 1] - colX[ac] : widths[ac];
				// Long text runs over the empty cells to its right, as in Excel.
				let spilled = false;
				if (
					value &&
					!m &&
					!numeric &&
					!meta?.wrap &&
					meta?.align !== "center" &&
					meta?.align !== "right" &&
					!rtl
				) {
					const need =
						textWidth(
							value,
							meta?.bold ?? false,
							meta?.family ?? FACE,
							meta?.size ?? 13,
						) + 14;
					if (need > w) {
						let room = w;
						for (
							let next = ac + 1;
							next < sheet.cols && room < need && next - ac <= MAX_SPILL;
							next++
						) {
							const beside = sheet.cells.get(key(ar, next));
							if (
								beside?.value ||
								beside?.noCachedResult ||
								(beside?.style !== undefined &&
									lookMeta[beside.style]?.hasBg) ||
								(mergeIndex.any && mergeAtVisible(ar, next))
							)
								break;
							room += widths[next];
						}
						if (room > w) {
							w = Math.min(room, need);
							spilled = true;
						}
					}
				}
				if (ghosts && !(spilled && colX[ac] + w > frozenW)) continue;
				const top = sheet.rowPrefix[ar];
				const hh = m ? sheet.rowPrefix[m.r1 + 1] - top : sheet.rowHeights[ar];
				// Merged text the file does not wrap is wrapped to show more of
				// it, but only when every line fits.
				let oneLine = false;
				if (m && value && !meta?.wrap) {
					const size = meta?.size ?? 13;
					const lines = Math.ceil(
						textWidth(value, meta?.bold ?? false, meta?.family ?? FACE, size) /
							Math.max(1, w - 12),
					);
					oneLine =
						lines > 1 && lines * (meta?.hasFontSize ? size * 1.2 : 18) > hh;
				}
				out.push(
					<div
						key={k}
						data-r={ghosts ? undefined : ar}
						data-c={ghosts ? undefined : ac}
						aria-hidden={ghosts || undefined}
						className={`${s.cell} ${m ? s.merged : numeric ? s.num : ""} ${oneLine ? s.oneLine : ""} ${spilled ? s.spill : ""} ${meta?.wrap ? s.wrap : ""} ${ghosts ? s.ghost : ""} ${meta?.hasInk ? s.ink : ""} ${cell?.link ? s.linked : ""} ${cell?.note ? s.noted : ""}`}
						style={{
							left: shift + colX[ac],
							top,
							width: w,
							height: hh,
							...meta?.css,
						}}
						// Right-to-left text starts from the right edge, as in Excel.
						dir={rtl ? "rtl" : undefined}
						title={value.length > 20 ? value : undefined}
					>
						{meta?.textCss ? <span style={meta.textCss}>{value}</span> : value}
						{cell?.noCachedResult && !value && !ghosts && (
							<span
								className={s.unsaved}
								role="img"
								aria-label={t("No saved result")}
								title={t("No saved result")}
							>
								?
							</span>
						)}
					</div>,
				);
			}
		}
		return out;
	};

	const rowLabels = (r0: number, r1: number): JSX.Element[] => {
		const out: JSX.Element[] = [];
		for (let r = r0; r < r1; r++)
			out.push(
				<button
					type="button"
					key={r}
					tabIndex={-1}
					className={`${s.rowHead} ${range && r >= range.r0 && r <= range.r1 ? s.hot : ""}`}
					style={{ top: sheet.rowPrefix[r], height: sheet.rowHeights[r] }}
					onClick={() => {
						setAnchor({ r, c: 0 });
						setFocus({ r, c: sheet.cols - 1 });
					}}
					aria-label={t("Select row {n}", {
						n: (sheet.rowOrigins[r] ?? r) + 1,
					})}
				>
					{(sheet.rowOrigins[r] ?? r) + 1}
				</button>,
			);
		return out;
	};

	const colHeads = (c0: number, c1: number): JSX.Element[] => {
		const out: JSX.Element[] = [];
		for (let c = c0; c < c1; c++) {
			const letter = colName(sheet.colOrigins[c] ?? c);
			out.push(
				<button
					type="button"
					key={c}
					tabIndex={-1}
					className={`${s.colHead} ${range && c >= range.c0 && c <= range.c1 ? s.hot : ""}`}
					style={{ left: ROW_LABEL_WIDTH + colX[c], width: widths[c] }}
					onClick={() => {
						setAnchor({ r: 0, c });
						setFocus({ r: sheet.rows - 1, c });
					}}
					aria-label={t("Select column {letter}", { letter })}
				>
					{letter}
				</button>,
				<div
					key={`w${c}`}
					role="separator"
					aria-orientation="vertical"
					aria-label={t("Column {col}", { col: letter })}
					aria-valuenow={Math.round(widths[c])}
					aria-valuemin={MIN_COL}
					aria-valuemax={MAX_COL}
					tabIndex={0}
					className={s.resizer}
					style={{ left: ROW_LABEL_WIDTH + colX[c + 1] }}
					title={t("Drag to resize; double-click to fit")}
					onKeyDown={(e) => {
						if (e.key === "ArrowLeft" || e.key === "ArrowRight") {
							e.preventDefault();
							e.stopPropagation();
							const step = e.shiftKey ? 32 : 8;
							setWidth(c, widths[c] + (e.key === "ArrowRight" ? step : -step));
						} else if (e.key === "Enter" || e.key === " ") {
							e.preventDefault();
							e.stopPropagation();
							autoFit(c);
						}
					}}
					onPointerDown={(e) => {
						resizing.current = { c, x: e.clientX, w: widths[c] };
						e.currentTarget.setPointerCapture(e.pointerId);
						e.stopPropagation();
					}}
					onPointerMove={(e) => {
						const drag = resizing.current;
						if (drag?.c === c)
							setWidth(c, drag.w + (e.clientX - drag.x) / zoomRef.current);
					}}
					onPointerUp={() => {
						resizing.current = null;
					}}
					onPointerCancel={() => {
						resizing.current = null;
					}}
					onDoubleClick={() => autoFit(c)}
					data-testid={`col-resize-${c}`}
				/>,
			);
		}
		return out;
	};

	/** The selection outline, for a pane whose origin sits `shift` px
	 * left of the body's (the pane clips whatever lies outside it). */
	const selection = (shift: number, withGrip: boolean) => {
		if (!range) return null;
		const m = single ? mergeAt(range.r0, range.c0) : undefined;
		const r1 = m ? m.r1 : range.r1;
		const c1 = m ? m.c1 : range.c1;
		return (
			<div
				className={s.selected}
				style={{
					left: shift + colX[range.c0],
					top: sheet.rowPrefix[range.r0],
					width: colX[c1 + 1] - colX[range.c0],
					height: sheet.rowPrefix[r1 + 1] - sheet.rowPrefix[range.r0],
				}}
			>
				{withGrip && <span className={s.grip} aria-hidden="true" />}
			</div>
		);
	};

	/** What floats over the cells, in a pane whose origin sits `shift` px
	 * left of the body's. A frozen pane draws what reaches into it again:
	 * it lies over the body, and hid a logo or a note beside the title. */
	const objectsFor = (shift: number, rows = false, cols = false) =>
		placed.map(({ object, left, w }, i) => {
			if ((rows && object.y >= frozenH) || (cols && left >= frozenW))
				return null;
			const again = rows || cols;
			return (
				<div
					key={i}
					className={`${s.object} ${object.shapeXml ? s.shapes : ""}`}
					style={{
						left: shift + left,
						top: object.y,
						width: w,
						height: object.h,
					}}
					aria-hidden={again || undefined}
					data-testid={again ? undefined : "sheet-object"}
				>
					<SheetObject
						object={object}
						w={w}
						chart={charts.get(object)}
						shapes={shapes.get(object)}
						kit={shapeKit}
						mediaUrls={mediaUrls}
					/>
				</div>
			);
		});

	const bodyRows: [number, number] = [Math.max(win.r0, frozenRows), win.r1];
	const bodyCols: [number, number] = [Math.max(win.c0, frozenCols), win.c1];
	const pinnedWidth = ROW_LABEL_WIDTH + frozenW;

	return (
		<div
			ref={scroller}
			className={`${s.scroller} ${gridlines ? "" : s.gridless}`}
			onScroll={onScroll}
			onKeyDown={onKey}
			onPointerDown={onPointerDown}
			onPointerMove={onPointerMove}
			onPointerUp={onPointerUp}
			onPointerCancel={onPointerUp}
			onClick={onClick}
			// biome-ignore lint/a11y/noNoninteractiveTabindex: role=application is focusable for arrow-key navigation
			tabIndex={0}
			// A virtualised grid has no cells to hand a screen reader:
			// an application takes the arrow keys itself, and the cell
			// they reach is said by the live region below.
			role="application"
			aria-roledescription={t("Spreadsheet")}
			aria-label={sheet.name}
			aria-describedby={hintId}
			data-testid="sheet-grid"
		>
			<div
				ref={surface}
				className={s.surface}
				style={{
					width: extentW + ROW_LABEL_WIDTH,
					height: extentH + HEADER_HEIGHT,
					zoom,
				}}
			>
				{/* Column letters; those of frozen columns stay pinned. */}
				<div className={s.head} style={{ height: HEADER_HEIGHT }}>
					{colHeads(bodyCols[0], bodyCols[1])}
					<div className={s.pin} style={{ width: pinnedWidth }}>
						<div className={s.corner} style={{ width: ROW_LABEL_WIDTH }} />
						{colHeads(0, frozenCols)}
					</div>
				</div>

				{/* Frozen rows: pinned under the letters. */}
				{frozenRows > 0 && (
					<div
						className={s.topPane}
						style={{ height: frozenH, marginBottom: -frozenH }}
						data-testid="frozen-rows"
					>
						{cellsFor(0, frozenRows, bodyCols[0], bodyCols[1], ROW_LABEL_WIDTH)}
						{cellsFor(0, frozenRows, 0, frozenCols, ROW_LABEL_WIDTH, true)}
						{objectsFor(ROW_LABEL_WIDTH, true)}
						{selection(ROW_LABEL_WIDTH, false)}
						<div className={s.pin} style={{ width: pinnedWidth }}>
							<div className={s.rail} style={{ width: ROW_LABEL_WIDTH }}>
								{rowLabels(0, frozenRows)}
							</div>
							{cellsFor(0, frozenRows, 0, frozenCols, ROW_LABEL_WIDTH)}
							{frozenCols > 0 && objectsFor(ROW_LABEL_WIDTH, true, true)}
							{selection(ROW_LABEL_WIDTH, false)}
						</div>
					</div>
				)}

				{/* Row numbers and frozen columns: pinned at the left. */}
				<div
					className={s.side}
					style={{ width: pinnedWidth, height: extentH }}
					data-testid={frozenCols > 0 ? "frozen-cols" : undefined}
				>
					<div className={s.rail} style={{ width: ROW_LABEL_WIDTH }}>
						{rowLabels(bodyRows[0], bodyRows[1])}
					</div>
					{cellsFor(bodyRows[0], bodyRows[1], 0, frozenCols, ROW_LABEL_WIDTH)}
					{frozenCols > 0 && objectsFor(ROW_LABEL_WIDTH, false, true)}
					{frozenCols > 0 && selection(ROW_LABEL_WIDTH, false)}
				</div>

				<div
					className={s.body}
					style={{
						left: ROW_LABEL_WIDTH,
						top: HEADER_HEIGHT,
						width: extentW,
						height: extentH,
					}}
				>
					{cellsFor(bodyRows[0], bodyRows[1], bodyCols[0], bodyCols[1], 0)}
					{cellsFor(bodyRows[0], bodyRows[1], 0, frozenCols, 0, true)}
					{objectsFor(0)}
					{selection(0, true)}
				</div>
			</div>
		</div>
	);
});
