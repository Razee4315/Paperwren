import { type SavedFile, backend } from "@/lib/backend";
import { startsRtl } from "@/lib/bidi";
import { copyFailure } from "@/lib/copyFailure";
import { isDesktop, isTouch } from "@/lib/env";
import { answerPicture } from "@/lib/fieldPicture";
import { copyName } from "@/lib/fileName";
import type { DraftPictures, FillDraft } from "@/lib/fillDrafts";
import { fitWhenSettled } from "@/lib/fullscreen";
import {
	FACES,
	type Face,
	type HandFont,
	PLAIN_FAMILY,
	faceFamily,
	familyFor,
	handHas,
	handWrites,
	loadHand,
} from "@/lib/handwriting";
import { formatDate, formatNumber, msg, t, tn } from "@/lib/i18n";
import { INKS, type Ink } from "@/lib/inks";
import { keys } from "@/lib/keys";
import { placeText } from "@/lib/lineWrap";
import { scrollBehavior } from "@/lib/motion";
import { labelOnRight, textLines } from "@/lib/pageText";
import {
	type FieldValue,
	type Mark,
	type Protection,
	ToolError,
	fillAndSign,
	standardText,
} from "@/lib/pdfTools";
import type { SignBlocker } from "@/lib/sign";
import type { FormFacts } from "@/lib/sign/formFacts";
import {
	asksForSignature,
	drawnRules,
	signatureLines,
} from "@/lib/signatureSpots";
import {
	type KeptEntry,
	KeptFullError,
	type Signature,
	forgetSignature,
	forgetStamp,
	hasRoom,
	keepSignature,
	keepStamp,
	loadSignaturePicture,
	loadSignatures,
	loadStampPicture,
	loadStamps,
	pngBytes,
	releaseSignatures,
	releaseStamps,
	restoreSignatures,
	restoreStamps,
} from "@/lib/signatures";
import type { Reopen } from "@/lib/types";
import { useLeaveGuard } from "@/state/leave";
import { useBackClose } from "@/state/navigation";
import {
	Button,
	Dialog,
	IconButton,
	LeaveDialog,
	Sheet,
	SheetItem,
	Spinner,
	toast,
} from "@/ui";
import { useModalFocus } from "@/ui/Overlay";
import {
	ArrowLeft,
	CalendarDays,
	CaseUpper,
	Check,
	CopyPlus,
	Ellipsis,
	FileKey,
	Files,
	Info,
	Minus,
	PenLine,
	Plus,
	Redo2,
	RefreshCw,
	Signature as SignatureIcon,
	Stamp,
	Trash2,
	Type,
	Undo2,
	X,
} from "lucide-react";
import type { PDFDocumentProxy } from "pdfjs-dist";
import {
	type CSSProperties,
	Suspense,
	lazy,
	useCallback,
	useEffect,
	useId,
	useLayoutEffect,
	useMemo,
	useRef,
	useState,
} from "react";
import { createPortal } from "react-dom";
import { whole } from "../viewer/pdfCrop";
import { CopyWarnings } from "./CopyWarnings";
import {
	type Chosen,
	DigitalIdFlow,
	PICTURE_SHARE,
	signatureAppearance,
} from "./DigitalId";
import { ExportSummary } from "./ExportSummary";
import { KeptPicker } from "./KeptPicker";
import { FillPage, type Press, isTap } from "./PdfPageCanvas";
import { SignaturePad } from "./SignaturePad";
import { StampPad } from "./StampPad";
import s from "./Tools.module.css";
import { blockerMessage, signatureCaption } from "./certificate";
import { fieldLabel, oddState, stateLabel } from "./fieldNames";
import { type FieldBox, fieldReach } from "./fieldReach";
import { besideSpot, samePlace, useItemSteps } from "./itemSteps";
import { fullWords } from "./keptWords";
import { useRoomy } from "./roomy";
import { useFillDraft } from "./useFillDraft";
import { usePageZoom } from "./usePageZoom";
import { MAX_ZOOM, MIN_ZOOM } from "./zoomSteps";

export { FillPage, isTap, type Press };

/** `digital`: the place of a digital signature (a digital ID's), with
 * the picture it shows. */
type Tool =
	| "sign"
	| "initials"
	| "stamp"
	| "text"
	| "date"
	| "check"
	| "cross"
	| "digital";
/** What is put on a page as a picture the reader made or picked. */
type Kept = "sign" | "initials" | "stamp";
/** What a signature's picture is chosen or made for. */
type Signing = "sign" | "initials" | "digital";

/** A box on a page as shown: fractions of its width and height. */
interface Box {
	page: number;
	x: number;
	y: number;
	w: number;
	h: number;
}

const Signatures = lazy(() => import("../viewer/Signatures"));

function stepRadio(event: React.KeyboardEvent<HTMLDivElement>) {
	const step =
		event.key === "ArrowRight" || event.key === "ArrowDown"
			? 1
			: event.key === "ArrowLeft" || event.key === "ArrowUp"
				? -1
				: 0;
	if (!step) return;
	event.preventDefault();
	const choices = Array.from(
		event.currentTarget.querySelectorAll<HTMLButtonElement>(
			'[role="radio"]:enabled',
		),
	);
	const at = choices.indexOf(event.target as HTMLButtonElement);
	if (at < 0 || choices.length < 2) return;
	const next = choices[(at + step + choices.length) % choices.length];
	next.focus();
	if (next.getAttribute("aria-checked") !== "true") next.click();
}

/** A form field of the file, where it sits. */
interface Field extends Box {
	/** pdf.js's id for it. */
	id: string;
	name: string;
	/** Its name in words (fieldNames.ts); "" when the file has none. */
	label: string;
	kind: "text" | "check" | "radio" | "choice" | "signature";
	multiline?: boolean;
	/** A check box's or radio button's own value when it is on. */
	on?: string;
	options?: Array<[value: string, label: string]>;
	maxLength?: number;
	/** The size the file asks its text to be written at, as a share of
	 * the page's height; none: fitted to the box. */
	size?: number;
	/** What it asks for is written on its right. */
	labelRight?: boolean;
	initial: FieldValue["value"];
	required: boolean;
	canClear: boolean;
}

/** A check box whose tick pdf.js can miss. */
const odd = (f: Field) => f.kind === "check" && oddState(f.on ?? "");

/** Something the reader put on a page. */
interface Item extends Box {
	id: string;
	kind: Tool;
	/** A signature's or a stamp's picture. */
	src?: string;
	text?: string;
	/** Typed text as it is broken to stay on the page: one to a line. */
	lines?: string[];
	/** A digital signature put in the form's own signature field: its
	 * full name. */
	field?: string;
	/** The place a picture was first put in: another picked instead is
	 * fitted into this, not into the last one, which would make it smaller
	 * each time. Gone once the reader moves or sizes it. */
	slot?: FieldBox;
}

/** The height of a line of text placed on a page, as a share of the
 * page's height (about 12 points on A4). */
const LINE = 0.021;
/** How large the last tick or cross, and the last line of text, were made,
 * in points: the next ones are too, until the app is closed. A printed box
 * is 10 to 14 points, so a tick starts at that. */
const lastSize: { tick: number; line: number | null } = {
	tick: 12,
	line: null,
};
/** Tools that stay in hand: a form has many boxes to tick in a row. */
const STAYS: Tool[] = ["check", "cross"];
/** The faces typed text can take, by name. */
const FACE_NAMES: Record<Face, string> = {
	plain: msg("Plain"),
	neat: msg("Neat print"),
	cursive: msg("Cursive"),
	quick: msg("Quick note"),
};
/** Typing on a phone is at least this size, in CSS pixels (a phone
 * also zooms in on a field any smaller). */
const READABLE = 16;
/** The file could not be asked about its boxes. */
const NO_FACTS: FormFacts = { signed: {}, ticked: {}, described: {} };
/** A larger file is not read again only for the names of its boxes. */
const NAMES_LIMIT = 16 * 1024 * 1024;
/** Smaller than this, what is typed can't be read, label or not. */
const LEAST_TYPED = 11;
/** The part of a narrow screen kept, at most, for the words before a
 * field that is typed in. */
const LABEL_ROOM = 0.52;

/** How far before a form field its label may begin: at the field before
 * it on the same line, or at the page's margin. */
function labelBefore(el: HTMLElement): { rtl: boolean; lead: number } {
	const rtl = el.dataset.label === "right";
	const sheet = el.closest("[data-page]");
	const field = el.getBoundingClientRect();
	if (!sheet) return { rtl, lead: 0 };
	const page = sheet.getBoundingClientRect();
	const margin = page.width * 0.05;
	let lead = (rtl ? page.right - field.right : field.left - page.left) - margin;
	for (const other of sheet.querySelectorAll("[data-testid=fill-field]")) {
		const r = other.getBoundingClientRect();
		const mid = (r.top + r.bottom) / 2;
		if (other === el || mid < field.top || mid > field.bottom) continue;
		const gap = rtl ? r.left - field.right : field.left - r.right;
		if (gap >= 0) lead = Math.min(lead, gap);
	}
	return { rtl, lead: Math.max(0, lead) };
}

/** A field narrowed to the screen while it was typed in (showTyped). */
function wholeAgain(el: HTMLElement) {
	el.style.maxWidth = "";
	el.style.marginLeft = "";
}

/** The form's next box to fill in after this one, on any page. */
function nextField(el: HTMLElement): HTMLElement | undefined {
	const all = [
		...(el
			.closest("[data-testid=fill-pages]")
			?.querySelectorAll<HTMLElement>("[data-testid=fill-field]") ?? []),
	];
	return all[all.indexOf(el) + 1];
}

let made = 0;
const newId = () => `m${++made}`;

/** pdf.js's widget annotations, as far as they are read here. */
interface Widget {
	id?: string;
	subtype: string;
	fieldType?: string;
	fieldName?: string;
	/** The form's own description of it. */
	alternativeText?: string;
	/** The file's scripts, by what starts them. None is ever run. */
	actions?: { Calculate?: unknown } | null;
	fieldValue?: unknown;
	rect: number[];
	readOnly?: boolean;
	required?: boolean;
	fieldFlags?: number;
	hidden?: boolean;
	multiLine?: boolean;
	multiSelect?: boolean;
	checkBox?: boolean;
	radioButton?: boolean;
	pushButton?: boolean;
	exportValue?: string;
	buttonValue?: string;
	options?: Array<{ exportValue: string; displayValue: string }>;
	maxLen?: number;
	defaultAppearanceData?: { fontSize?: number };
}

/** The fields of every page, the pages with fields the file locks
 * (only seen as the file draws them), and which pages have been scanned. */
interface Form {
	fields: Field[];
	locked: Set<number>;
	scanned: Set<number>;
	partial: boolean;
	/** It has boxes that a script of the file adds up. */
	sums: boolean;
}

/** Read one page's viewport size and editable form fields. */
export async function readPageForm(
	doc: PDFDocumentProxy,
	pageIndex: number,
	budget: number,
): Promise<{
	size: [number, number];
	fields: Field[];
	locked: boolean;
	partial: boolean;
	sums: boolean;
}> {
	const page = await doc.getPage(pageIndex + 1);
	const view = whole(page, () => page.getViewport({ scale: 1 }));
	const size: [number, number] = [view.width, view.height];
	const widgets = (await page
		.getAnnotations({ intent: "display" })
		.catch(() => null)) as Widget[] | null;
	if (!widgets)
		return { size, fields: [], locked: true, partial: true, sums: false };
	const out: Field[] = [];
	let locked = false;
	let partial = false;
	let sums = false;
	for (const w of widgets) {
		if (w.subtype !== "Widget") continue;
		if (w.actions?.Calculate && !w.hidden) sums = true;
		// Fields the file locks, or hides, are shown as it drew them: the
		// page keeps its fields in the picture.
		if (w.readOnly || w.pushButton || !w.fieldName) {
			if (!w.hidden) locked = true;
			continue;
		}
		if (w.hidden) continue;
		// A single select cannot faithfully show or edit a set of values.
		// Leave the PDF's own drawing visible for unsupported controls.
		if (
			(w.fieldType === "Ch" &&
				(w.multiSelect ||
					(w.fieldFlags ?? 0) & (1 << 21) ||
					(Array.isArray(w.fieldValue) && w.fieldValue.length > 1))) ||
			(w.radioButton && !w.buttonValue)
		) {
			locked = true;
			partial = true;
			continue;
		}
		const [a, b, c, d] = view.convertToViewportRectangle(w.rect);
		const box = {
			page: pageIndex,
			x: Math.min(a, c) / view.width,
			y: Math.min(b, d) / view.height,
			w: Math.abs(c - a) / view.width,
			h: Math.abs(d - b) / view.height,
		};
		if (box.w <= 0 || box.h <= 0) continue;
		if (out.length >= budget) {
			partial = true;
			locked = true;
			break;
		}
		const pt = w.defaultAppearanceData?.fontSize ?? 0;
		const flags = w.fieldFlags ?? 0;
		const required = !!w.required || !!(flags & 2);
		const base = {
			...box,
			id: w.id ?? "",
			name: w.fieldName,
			label: fieldLabel(w.fieldName, w.alternativeText),
			required,
			canClear: !required && !(w.radioButton && flags & (1 << 14)),
			size: pt > 0 ? pt / view.height : undefined,
		};
		if (w.fieldType === "Tx")
			out.push({
				...base,
				kind: "text",
				multiline: w.multiLine,
				maxLength: w.maxLen || undefined,
				initial: typeof w.fieldValue === "string" ? w.fieldValue : "",
			});
		else if (w.fieldType === "Btn" && w.checkBox) {
			const ticked =
				typeof w.fieldValue === "string" && w.fieldValue !== "Off"
					? w.fieldValue
					: null;
			// As a radio button: which box is ticked, not that one is. Boxes
			// of one name can each have a value of their own (Yes and No).
			const on = w.exportValue ?? ticked ?? "Yes";
			out.push({ ...base, kind: "check", on, initial: ticked && on });
		} else if (w.fieldType === "Btn" && w.radioButton)
			out.push({
				...base,
				kind: "radio",
				on: w.buttonValue ?? "",
				initial:
					typeof w.fieldValue === "string" && w.fieldValue !== "Off"
						? w.fieldValue
						: null,
			});
		else if (w.fieldType === "Ch") {
			const initial = Array.isArray(w.fieldValue)
				? w.fieldValue[0]
				: w.fieldValue;
			out.push({
				...base,
				kind: "choice",
				options: (w.options ?? []).map((o) => [o.exportValue, o.displayValue]),
				initial: typeof initial === "string" ? initial : null,
			});
		} else if (w.fieldType === "Sig")
			out.push({ ...base, kind: "signature", initial: "" });
		// A kind not filled in here is left to the picture too.
		else {
			locked = true;
			partial = true;
		}
	}
	if (out.some((field) => field.kind === "text")) {
		// Which side a label is on, to keep it in sight while its box is
		// typed in. A page whose words cannot be read has them on the left.
		const words = await page.getTextContent().catch(() => null);
		const lines = words
			? textLines(words.items as Parameters<typeof textLines>[0], view)
			: [];
		for (const field of out)
			if (field.kind === "text") field.labelRight = labelOnRight(lines, field);
	}
	return { size, fields: out, locked, partial, sums };
}

/** A picture of a mark the PDF's standard font cannot write (a tick,
 * text in another script), drawn at a size that prints sharply. */
async function picture(
	item: Item,
	pageW: number,
	pageH: number,
	ink: string,
): Promise<Uint8Array> {
	const scale = 4;
	const w = Math.max(8, Math.round(item.w * pageW * scale));
	const h = Math.max(8, Math.round(item.h * pageH * scale));
	const canvas = document.createElement("canvas");
	canvas.width = w;
	canvas.height = h;
	try {
		const ctx = canvas.getContext("2d");
		if (!ctx) throw new Error("no canvas");
		ctx.strokeStyle = ink;
		ctx.fillStyle = ink;
		ctx.lineCap = "round";
		ctx.lineJoin = "round";
		if (item.kind === "check" || item.kind === "cross") {
			ctx.lineWidth = Math.max(2, Math.min(w, h) * 0.12);
			ctx.beginPath();
			if (item.kind === "check") {
				ctx.moveTo(w * 0.16, h * 0.55);
				ctx.lineTo(w * 0.42, h * 0.8);
				ctx.lineTo(w * 0.86, h * 0.2);
			} else {
				ctx.moveTo(w * 0.2, h * 0.2);
				ctx.lineTo(w * 0.8, h * 0.8);
				ctx.moveTo(w * 0.8, h * 0.2);
				ctx.lineTo(w * 0.2, h * 0.8);
			}
			ctx.stroke();
		} else {
			// As the screen shows a line no face writes: in Plain.
			ctx.font = `${h / 1.2}px ${PLAIN_FAMILY}`;
			ctx.textBaseline = "middle";
			ctx.direction = startsRtl(item.text ?? "") ? "rtl" : "ltr";
			ctx.textAlign = "left";
			ctx.fillText(item.text ?? "", 0, h / 2, w);
		}
		return pngBytes(canvas.toDataURL("image/png"));
	} finally {
		canvas.width = 0;
		canvas.height = 0;
	}
}

/**
 * Fill in a PDF's form and sign it. The form's own fields can be typed
 * into, ticked and chosen; anywhere on a page the reader can put a
 * signature or initials, a line of text, the date, a tick or a cross,
 * and move, resize or remove them. Saving makes a new copy: the file
 * that was opened is left as it was.
 */
export function FillSign({
	doc,
	fileSize,
	docKey = null,
	source,
	name,
	password,
	signed = false,
	checkingSignatures = false,
	protection = null,
	localMarksExcluded = false,
	startPage = 0,
	signNow = false,
	startAt,
	onClose,
	onSaved,
}: {
	doc: PDFDocumentProxy;
	fileSize?: number;
	/** What the file contains (docMarks), to find the form left unfinished:
	 * undefined while it is worked out, null to keep nothing of it (a file
	 * opened with a password). */
	docKey?: string | null;
	source?: Reopen;
	name: string;
	password?: string;
	/** The file has a digital signature, which a copy will not keep. */
	signed?: boolean;
	checkingSignatures?: boolean;
	/** Viewer highlights and notes are separate from this editor's additions. */
	localMarksExcluded?: boolean | "boxes";
	/** What a copy will not keep of the file's password or limits. */
	protection?: Protection | null;
	/** The page to open at, from 0. */
	startPage?: number;
	/** Opened to sign: the signature is asked for at once, or the one kept
	 * is put on the page. */
	signNow?: boolean;
	/** Opened at a form field: a point in it, as shares of the page. */
	startAt?: [u: number, v: number];
	onClose: () => void;
	/** `at`: what was signed: its page, from 0, and its top and foot as
	 * shares of the page. Left out when the reader saved on the way
	 * somewhere else: the copy is said, not shown. */
	onSaved?: (
		saved: SavedFile,
		size?: number,
		at?: { page: number; top: number; foot: number },
	) => void;
}) {
	const [form, setForm] = useState<Form | null>(null);
	// pdf.js doesn't say which places are signed already, reads some ticks
	// wrong, and leaves out a description written for a group of boxes. The
	// file itself is asked, and only about a form with boxes like that.
	const [facts, setFacts] = useState<FormFacts | null>(null);
	const asksFile = !!form?.fields.some(
		(f) =>
			(f.kind === "signature" && signed) ||
			odd(f) ||
			(!f.label && (fileSize ?? 0) <= NAMES_LIMIT),
	);
	useEffect(() => {
		if (!asksFile) return;
		const control = new AbortController();
		(async () => {
			const { CHECK_LIMIT, formInWorker } = await import("@/lib/sign/check");
			if ((fileSize ?? 0) > CHECK_LIMIT) throw new Error("too large");
			const bytes = await doc.getData();
			const read = await formInWorker(bytes, password, control.signal);
			if (!control.signal.aborted) setFacts(read);
		})().catch(() => {
			if (!control.signal.aborted) setFacts(NO_FACTS);
		});
		return () => control.abort();
	}, [asksFile, doc, password, fileSize]);
	/** The boxes to fill in; and the places to sign that are not offered:
	 * signed already, or not known to be free. */
	const { fields, closed } = useMemo(() => {
		const open: Field[] = [];
		const shut: Field[] = [];
		for (const f of form?.fields ?? []) {
			if (
				f.kind === "signature" &&
				(signed || checkingSignatures) &&
				facts?.signed[f.id] !== false
			) {
				shut.push(f);
				continue;
			}
			const label = f.label || fieldLabel("", facts?.described[f.id]);
			if (odd(f) && facts?.ticked[f.id])
				open.push({ ...f, label, initial: f.on ?? null });
			else open.push(label === f.label ? f : { ...f, label });
		}
		return { fields: form && open, closed: shut };
	}, [form, facts, signed, checkingSignatures]);
	const waiting = closed.length > 0 && !facts;
	const partial =
		form?.partial ||
		(facts === NO_FACTS && fields?.some(odd)) ||
		(!!facts && closed.some((f) => facts.signed[f.id] === undefined));
	const [values, setValues] = useState<Record<string, FieldValue["value"]>>({});
	const [checking, setChecking] = useState(false);
	// What was put on the pages, with Undo and Redo. A digital signature is
	// left out of them: it goes with the ID it signs with.
	const {
		items,
		edit: setItems,
		settle: settleItems,
		reset: resetItems,
		undo,
		redo,
		canUndo,
		canRedo,
	} = useItemSteps<Item>((item) => item.kind === "digital");
	const [moving, setMoving] = useState<string | null>(null);
	const [loadingPicture, setLoadingPicture] = useState(false);
	const [tool, setTool] = useState<Tool | null>(null);
	// The mark just put on the page for the reader to place: a tap on the
	// page moves it there, once.
	const [floating, setFloating] = useState<string | null>(null);
	// The placed mark another picture is being chosen for.
	const changing = useRef<string | null>(null);
	const [selected, setSelected] = useState<string | null>(null);
	const [editing, setEditing] = useState<string | null>(null);
	// What is kept on this device: the lists only; each picture is read
	// when it is shown or picked.
	const [signatures, setSignatures] = useState<KeptEntry[]>([]);
	const [stamps, setStamps] = useState<KeptEntry[]>([]);
	/** The kept signatures have been read (or could not be). */
	const [listed, setListed] = useState(false);
	const [chooser, setChooser] = useState<Kept | "digital" | null>(null);
	const [padFor, setPadFor] = useState<Signing | null>(null);
	// The digital ID chosen to sign with: held here only, for this
	// session, and forgotten when it is saved, dropped or left.
	const [digital, setDigital] = useState<Chosen | null>(null);
	const heldId = useRef<Chosen | null>(null);
	const [idFlow, setIdFlow] = useState<"new" | "held" | null>(null);
	// Why this PDF can't be signed with a digital ID; one opened with a
	// password is known to be locked from the start.
	const [blocker, setBlocker] = useState<SignBlocker | null>(
		password ? "encrypted" : null,
	);
	const [stampPad, setStampPad] = useState(false);
	const [chosen, setChosen] = useState<Signature | null>(null);
	const [chosenStamp, setChosenStamp] = useState<Signature | null>(null);
	// A signature field tapped: the signature chosen next goes into it.
	const target = useRef<Field | null>(null);
	const [leaving, setLeaving] = useState(false);
	const [saving, setSaving] = useState<"ask" | "busy" | null>(null);
	const [flattenRequested, setFlatten] = useState(false);
	const [ink, setInk] = useState<Ink>("blue");
	// The face of typed text and dates, for the whole document as the ink
	// is. A line the face cannot write stays in Plain.
	const [face, setFace] = useState<Face>("plain");
	const [moreOpen, setMoreOpen] = useState(false);
	// A phone's narrow screen: Save on top, four tools at the foot.
	const compact = !useRoomy();
	const [width, setWidth] = useState(0);
	const [sizes, setSizes] = useState<Array<[number, number]>>([]);
	const scroller = useRef<HTMLDivElement>(null);
	const stage = useRef<HTMLDivElement>(null);
	// Two quick taps zoom where nothing else is done with a tap.
	const { zoom, zoomTo, zoomIn, zoomOut } = usePageZoom(
		scroller,
		stage,
		(x, y) =>
			!tool &&
			!floating &&
			!document
				.elementFromPoint(x, y)
				?.closest('label, select, textarea, [data-testid="fill-item"]'),
	);
	const editor = useRef<HTMLDivElement>(null);
	const alive = useRef(true);
	const savingRef = useRef(false);
	const forgettingRef = useRef(false);
	const [forgetting, setForgetting] = useState<string | null>(null);

	useEffect(() => {
		alive.current = true;
		return () => {
			alive.current = false;
		};
	}, []);

	useEffect(() => {
		let live = true;
		// Load the requested page first so large PDFs render immediately,
		// then scan remaining pages in a single pass with cancellation checks.
		(async () => {
			const count = doc.numPages;
			if (count <= 0) {
				if (live) {
					setSizes([]);
					setForm({
						fields: [],
						locked: new Set(),
						scanned: new Set(),
						partial: false,
						sums: false,
					});
				}
				return;
			}
			const first = Math.max(0, Math.min(count - 1, startPage));
			const foundFields: Field[] = [];
			const locked = new Set<number>();
			const scanned = new Set<number>();
			const firstInfo = await readPageForm(doc, first, 2000).catch(() => ({
				size: [600, 800] as [number, number],
				fields: [] as Field[],
				locked: true,
				partial: true,
				sums: false,
			}));
			if (!live) return;
			let partial = firstInfo.partial;
			let sums = firstInfo.sums;
			foundFields.push(...firstInfo.fields);
			if (firstInfo.locked) locked.add(first);
			scanned.add(first);
			const out: Array<[number, number]> = Array.from(
				{ length: count },
				() => firstInfo.size,
			);
			setSizes(out);
			setForm({
				fields: [...foundFields],
				partial,
				sums,
				locked: new Set(locked),
				scanned: new Set(scanned),
			});
			let dirtyBatch = false;
			let batchCount = 0;
			const flush = () => {
				if (!live || !dirtyBatch) return;
				dirtyBatch = false;
				setSizes([...out]);
				setForm({
					fields: [...foundFields],
					partial,
					sums,
					locked: new Set(locked),
					scanned: new Set(scanned),
				});
			};
			for (let p = 0; p < count; p++) {
				if (!live) return;
				if (p === first) continue;
				const info = await readPageForm(
					doc,
					p,
					2000 - foundFields.length,
				).catch(() => ({
					size: firstInfo.size,
					fields: [] as Field[],
					locked: true,
					partial: true,
					sums: false,
				}));
				if (!live) return;
				out[p] = info.size;
				partial ||= info.partial;
				sums ||= info.sums;
				if (info.fields.length) foundFields.push(...info.fields);
				if (info.locked) locked.add(p);
				scanned.add(p);
				dirtyBatch = true;
				if (++batchCount >= 16) {
					batchCount = 0;
					flush();
				}
			}
			flush();
		})().catch(() => {
			if (!live) return;
			const pages = new Set(Array.from({ length: doc.numPages }, (_, i) => i));
			setForm({
				fields: [],
				locked: pages,
				scanned: pages,
				partial: true,
				sums: false,
			});
		});
		loadSignatures()
			.then((list) => live && setSignatures(list))
			.catch(() => {})
			.finally(() => live && setListed(true));
		loadStamps()
			.then((list) => live && setStamps(list))
			.catch(() => {});
		return () => {
			live = false;
		};
	}, [doc, startPage]);

	// Another face: the text already placed is shown in it, so each box
	// is measured again once the face is read.
	const measuredFace = useRef<Face>("plain");
	useEffect(() => {
		if (measuredFace.current === face) return;
		let live = true;
		const ready =
			face === "plain"
				? Promise.resolve()
				: (document.fonts
						?.load(
							`20px ${faceFamily(face)}`,
							// The file each letter is in is read only once one is asked
							// for.
							`Aa${itemsNow.current.map((item) => item.text ?? "").join("")}`,
						)
						.then(
							() => {},
							() => {},
						) ?? Promise.resolve());
		void ready.then(() => {
			if (!live) return;
			measuredFace.current = face;
			settleItems((list) =>
				list.some((item) => item.kind === "text" || item.kind === "date")
					? list.map((item) => {
							if (item.kind !== "text" && item.kind !== "date") return item;
							const [pw, ph] = sizes[item.page] ?? [600, 800];
							const text = item.text ?? "";
							return { ...item, ...laid(item, text, pw, ph, face) };
						})
					: list,
			);
		});
		return () => {
			live = false;
		};
	}, [face, sizes, settleItems]);

	// Opened from a page: that page, once the pages are laid out.
	const placed = useRef(false);
	useEffect(() => {
		if (placed.current || !sizes.length || !width) return;
		placed.current = true;
		if (startPage > 0)
			scroller.current
				?.querySelector(`[data-page="${startPage}"]`)
				?.scrollIntoView({ block: "start" });
	}, [sizes, width, startPage]);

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

	const fieldsByPage = useMemo(() => {
		const map = new Map<number, Field[]>();
		if (!fields) return map;
		for (const f of fields) {
			const list = map.get(f.page);
			if (list) list.push(f);
			else map.set(f.page, [f]);
		}
		return map;
	}, [fields]);
	const itemsByPage = useMemo(() => {
		const map = new Map<number, Item[]>();
		for (const item of items) {
			const list = map.get(item.page);
			if (list) list.push(item);
			else map.set(item.page, [item]);
		}
		return map;
	}, [items]);

	const pageWidth = Math.max(200, width) * zoom;
	/** The area around each small field that answers a finger. */
	const reachByPage = useMemo(() => {
		const map = new Map<number, ReturnType<typeof fieldReach>>();
		if (!isTouch) return map;
		for (const [page, list] of fieldsByPage) {
			const [pw, ph] = sizes[page] ?? [600, 800];
			map.set(page, fieldReach(list, pageWidth, (pageWidth * ph) / pw));
		}
		return map;
	}, [fieldsByPage, sizes, pageWidth]);

	const hasAnswer = (name: string) =>
		Object.prototype.hasOwnProperty.call(values, name);
	/** What the file has in each field. Boxes of one name are one field: the
	 * one ticked is its answer, whichever of them is read first. */
	const initials = useMemo(() => {
		const map = new Map<string, FieldValue["value"]>();
		for (const f of fields ?? [])
			if ((map.get(f.name) ?? null) === null) map.set(f.name, f.initial);
		return map;
	}, [fields]);
	const value = (f: Field) =>
		hasAnswer(f.name) ? values[f.name] : (initials.get(f.name) ?? null);
	const changedFields = useMemo<FieldValue[]>(() => {
		if (!fields) return [];
		const seen = new Set<string>();
		const out: FieldValue[] = [];
		for (const f of fields) {
			if (
				seen.has(f.name) ||
				!Object.prototype.hasOwnProperty.call(values, f.name)
			)
				continue;
			seen.add(f.name);
			if (values[f.name] !== initials.get(f.name))
				out.push({ name: f.name, value: values[f.name] });
		}
		return out;
	}, [fields, values, initials]);
	const digitalItem = items.find((item) => item.kind === "digital");
	// A digital signature to add when saving: one that shows has its
	// place on a page.
	const signing = !!digital && (!digital.visible || !!digitalItem);
	// Append only. This does not verify any earlier signatures.
	const onlyDigital = !!digital && (digital.signed || signed);
	// A canceled dialog can be followed by reverting every field and
	// saving just a mark. Never apply an option the reader can no longer see.
	const canFlatten = changedFields.length > 0 && !onlyDigital && !partial;
	const flatten = canFlatten && flattenRequested;
	const othersPending =
		onlyDigital &&
		(items.some((item) => item.kind !== "digital") || changedFields.length > 0);
	const dirty = items.length > 0 || changedFields.length > 0 || signing;
	/** The names with boxes of their own value each (Yes and No): each says
	 * which one it is. */
	const choices = useMemo(() => {
		const first = new Map<string, string | undefined>();
		const out = new Set<string>();
		for (const f of fields ?? []) {
			if (f.kind !== "check") continue;
			if (!first.has(f.name)) first.set(f.name, f.on);
			else if (first.get(f.name) !== f.on) out.add(f.name);
		}
		return out;
	}, [fields]);
	/** The boxes the form says must be filled in and are still empty. */
	const needed = useMemo(() => {
		const out = new Set<string>();
		if (onlyDigital) return out;
		const required = (fields ?? []).filter((f) => f.required);
		for (const f of required) {
			const answer = Object.prototype.hasOwnProperty.call(values, f.name)
				? values[f.name]
				: initials.get(f.name);
			if (f.kind === "signature" || !String(answer ?? "").trim())
				out.add(f.name);
		}
		// Signed, or written on with a tool, it is filled in too.
		for (const f of required)
			if (out.has(f.name) && items.some((item) => within(f, item)))
				out.delete(f.name);
		return out;
	}, [fields, values, initials, items, onlyDigital]);

	/** Hold this digital ID, letting go of the one held before. */
	const holdDigital = useCallback((next: Chosen | null) => {
		if (heldId.current && heldId.current.id !== next?.id)
			heldId.current.id.forget();
		heldId.current = next;
		setDigital(next);
	}, []);
	// Fill & sign closing lets go of it too.
	useEffect(
		() => () => {
			heldId.current?.id.forget();
			heldId.current = null;
		},
		[],
	);
	const dropDigital = () => {
		holdDigital(null);
		settleItems((list) => list.filter((item) => item.kind !== "digital"));
	};

	/** Put back the form left unfinished here, and say so once. */
	const restoreDraft = (draft: FillDraft, pictures: DraftPictures) => {
		let missing = false;
		const back: Item[] = [];
		for (const { picture, ...mark } of draft.marks) {
			if (mark.page >= doc.numPages) continue;
			const drawn = ["sign", "initials", "stamp"].includes(mark.kind);
			const src = picture && pictures[picture];
			if (drawn && !src) missing = true;
			else back.push({ ...mark, id: newId(), src: src || undefined });
		}
		if (!back.length && !Object.keys(draft.values).length) return;
		resetItems(back);
		setValues(draft.values);
		setInk(draft.ink);
		setFace(draft.face);
		toast(
			missing
				? t(
						"Your unsaved work is back, without some pictures. Add those again.",
					)
				: t("Your unsaved work is back."),
			{ label: t("Start over"), run: startOver },
		);
	};
	/** Everything the draft brought back goes, and can come back. */
	const startOver = () => {
		if (!alive.current || savingRef.current) return;
		const had = { items: itemsNow.current, values: valuesNow.current };
		const show = (items: Item[], values: typeof had.values) => {
			if (!alive.current || savingRef.current) return;
			resetItems(items);
			setValues(values);
			setSelected(null);
			setEditing(null);
			setFloating(null);
		};
		show(
			had.items.filter((item) => item.kind === "digital"),
			{},
		);
		toast(t("Started over"), {
			label: t("Undo"),
			run: () => show(had.items, had.values),
		});
	};
	const { looked, forget } = useFillDraft({
		docKey: password ? null : docKey,
		name,
		marks: items,
		values,
		ink,
		face,
		dirty:
			items.some((item) => item.kind !== "digital") ||
			changedFields.length > 0 ||
			// Answers put back to pages not read yet.
			(form?.scanned.size !== doc.numPages && Object.keys(values).length > 0),
		restore: restoreDraft,
	});

	/** Where Discard goes: this editor's own close, or a close of the
	 * whole document asked about here (state/leave). */
	const leaveTo = useRef(onClose);
	/** Where to go once the copy is saved, when it is saved on the way out. */
	const onward = useRef<(() => void) | null>(null);
	// A digital ID read and held is work too: leaving lets go of it, and
	// its password would be asked for again.
	const unsaved = dirty || !!digital;
	const close = useCallback(() => {
		if (savingRef.current) return;
		leaveTo.current = onClose;
		if (unsaved) setLeaving(true);
		else onClose();
	}, [unsaved, onClose]);
	/** Thrown away: the draft is gone before the leaving goes on, which can
	 * end the app. The question stays up meanwhile: closing it is taken for
	 * "Keep editing" (LeaveDialog). */
	const discarding = useRef(false);
	const discard = () => {
		if (discarding.current) return;
		discarding.current = true;
		void forget().then(() => {
			discarding.current = false;
			if (!alive.current) return;
			leaveTo.current();
			setLeaving(false);
		});
	};
	useLeaveGuard(unsaved || saving === "busy", (go, cancel) => {
		if (savingRef.current) return cancel?.();
		leaveTo.current = go;
		setLeaving(true);
	});
	useBackClose("fill-sign", true, close);
	const owns = useModalFocus(editor, () => {
		if (tool === "digital" && !items.some((item) => item.kind === "digital"))
			holdDigital(null);
		if (tool || selected) {
			setTool(null);
			setSelected(null);
			setEditing(null);
			setFloating(null);
		} else close();
	});

	// The list as it is now, for a callback that keeps one identity.
	const itemsNow = useRef(items);
	itemsNow.current = items;
	const valuesNow = useRef(values);
	valuesNow.current = values;
	/** Counts the times text was opened to be typed in: what is typed in
	 * one go is one step of Undo. */
	const typedIn = useRef(0);
	const update = (
		id: string,
		change: Partial<Item>,
		as?: string,
		lasting?: boolean,
	) => {
		const changed = (list: Item[]) =>
			list.map((item) =>
				item.id === id ? { ...item, slot: undefined, ...change } : item,
			);
		// A digital signature moved is not a step (see useItemSteps).
		if (itemsNow.current.find((item) => item.id === id)?.kind === "digital")
			settleItems(changed);
		else setItems(changed, as, lasting);
	};
	/** What had the keyboard may be gone: the mark it was in has it now, or
	 * the editor, so the arrows and Undo still work. */
	const keepKeys = useCallback(
		(id?: string) =>
			requestAnimationFrame(() => {
				if (document.activeElement !== document.body) return;
				const mark =
					id &&
					scroller.current?.querySelector<HTMLElement>(`[data-item="${id}"]`);
				(mark || editor.current)?.focus({ preventScroll: true });
			}),
		[],
	);
	const remove = useCallback(
		(id: string) => {
			// Without its mark, a digital signature that shows is not wanted.
			const signs = itemsNow.current.some(
				(item) => item.id === id && item.kind === "digital",
			);
			if (signs) holdDigital(null);
			(signs ? settleItems : setItems)((list) =>
				list.filter((item) => item.id !== id),
			);
			setSelected(null);
			setEditing(null);
			setFloating(null);
			keepKeys();
		},
		[holdDigital, setItems, settleItems, keepKeys],
	);
	/** The same mark again, beside it, to be changed or moved on its own.
	 * Never a digital signature: a picture of one would vouch for nothing. */
	const duplicate = (id: string) => {
		const from = itemsNow.current.find((item) => item.id === id);
		if (!from || from.kind === "digital" || onlyDigital || savingRef.current)
			return;
		if (from.kind === "text" && !from.text?.trim()) return;
		const copy: Item = {
			...from,
			id: newId(),
			// The form's own box holds the first one.
			slot: undefined,
			...besideSpot(from, itemsNow.current, sizes[from.page] ?? [600, 800]),
		};
		setItems((list) => [...list, copy]);
		setSelected(copy.id);
		setEditing(null);
		// As a signature just put on: a tap says where it goes, on any page.
		setFloating(copy.id);
		requestAnimationFrame(() => {
			const made = scroller.current?.querySelector<HTMLElement>(
				`[data-item="${copy.id}"]`,
			);
			made?.scrollIntoView({ block: "nearest", behavior: scrollBehavior() });
			// The arrow keys move the copy, not the one it was made from.
			made?.focus({ preventScroll: true });
		});
	};
	const everyone = form?.scanned.size === doc.numPages;
	const marked = items.find((item) => item.id === selected);
	/** Where the signature, initials or stamp picked would go on the other
	 * pages: not where it is already, nor over somebody's signature. */
	const elsewhere = useMemo(() => {
		if (!marked || !everyone) return [];
		if (!["sign", "initials", "stamp"].includes(marked.kind)) return [];
		const from = sizes[marked.page];
		if (!from) return [];
		return sizes.flatMap((size, page) => {
			if (page === marked.page) return [];
			const spot = { page, ...samePlace(marked, from, size) };
			const there = itemsByPage
				.get(page)
				?.some((item) => item.src === marked.src && within(spot, item));
			const signedThere = closed.some(
				(f) =>
					f.page === page &&
					f.x < spot.x + spot.w &&
					f.x + f.w > spot.x &&
					f.y < spot.y + spot.h &&
					f.y + f.h > spot.y,
			);
			return there || signedThere ? [] : [spot];
		});
	}, [marked, everyone, sizes, itemsByPage, closed]);
	/** The mark picked on every other page too, as one step of Undo. Each
	 * is its own mark from then on. */
	const putEverywhere = () => {
		if (!marked || !elsewhere.length || savingRef.current) return;
		const copies = elsewhere.map((spot) => ({
			...marked,
			...spot,
			id: newId(),
			slot: undefined,
		}));
		setItems((list) => [...list, ...copies]);
		setFloating(null);
		toast(
			tn(
				copies.length,
				"Also put on {n} other page",
				"Also put on {n} other pages",
			),
		);
	};
	const stepTo = (go: () => void) => {
		if (savingRef.current || onlyDigital) return;
		go();
		setSelected(null);
		setEditing(null);
		setFloating(null);
		keepKeys();
	};

	// Delete takes away what is picked, Ctrl+D makes another; Escape lets go
	// of it. Ctrl+Z and Ctrl+Y step through what was put on.
	const keyState = useRef({ editing, selected, remove, duplicate, stepTo });
	keyState.current = { editing, selected, remove, duplicate, stepTo };
	useEffect(() => {
		const onKey = (e: KeyboardEvent) => {
			if (!owns()) return;
			// (With nothing picked, no one has the keyboard: it is the page's.)
			if (
				e.target !== document.body &&
				!editor.current?.contains(e.target as Node)
			)
				return;
			if (
				(e.target as Element | null)?.closest(
					"input, textarea, select, [contenteditable='true']",
				)
			)
				return;
			const {
				editing: isEditing,
				selected: picked,
				remove: drop,
				duplicate: copy,
				stepTo: step,
			} = keyState.current;
			if (isEditing) return;
			if ((e.ctrlKey || e.metaKey) && !e.altKey) {
				const key = e.key.toLowerCase();
				if (key === "z") step(e.shiftKey ? redo : undo);
				else if (key === "y" && !e.shiftKey) step(redo);
				else if (key === "d" && !e.shiftKey && picked) copy(picked);
				else return;
				e.preventDefault();
				e.stopPropagation();
				return;
			}
			if (!picked) return;
			if (e.key === "Delete" || e.key === "Backspace") {
				e.preventDefault();
				drop(picked);
			} else if (e.key === "Escape") {
				e.stopPropagation();
				setSelected(null);
				setFloating(null);
			}
		};
		window.addEventListener("keydown", onKey, true);
		return () => window.removeEventListener("keydown", onKey, true);
	}, [owns, undo, redo]);

	// A tool chosen from the keyboard has no spot tapped for it: it is put
	// in the middle of the page on screen, to be moved with the arrows.
	const byKeys = useRef(false);
	const moreByKeys = useRef(false);
	/** The page most in view, and the middle of what is seen of it. */
	const spotInView = () => {
		const box = scroller.current;
		if (!box) return null;
		const view = box.getBoundingClientRect();
		let best: { page: number; v: number } | null = null;
		let most = 0;
		for (const el of box.querySelectorAll<HTMLElement>("[data-page]")) {
			const r = el.getBoundingClientRect();
			const top = Math.max(r.top, view.top);
			const bottom = Math.min(r.bottom, view.bottom);
			if (bottom - top <= most || !r.height) continue;
			most = bottom - top;
			best = {
				page: Number(el.dataset.page),
				v: ((top + bottom) / 2 - r.top) / r.height,
			};
		}
		return best;
	};
	// biome-ignore lint/correctness/useExhaustiveDependencies: placed once, when the tool chosen from the keyboard is ready
	useEffect(() => {
		if (!tool || !byKeys.current) return;
		byKeys.current = false;
		const spot = spotInView();
		if (spot) place(spot.page, tool === "text" ? 0.3 : 0.5, spot.v, true);
	}, [tool]);

	/** What was used last here, or the only one kept: put on the page
	 * straight away, with "Change" for another one. */
	const opening = useRef(false);
	const pickKept = async (kind: Kept, into: Field | null = null) => {
		if (opening.current || savingRef.current) return;
		opening.current = true;
		setLoadingPicture(true);
		try {
			await choosePicture(kind, into);
		} finally {
			opening.current = false;
			if (alive.current) setLoadingPicture(false);
		}
	};
	const choosePicture = async (kind: Kept, into: Field | null) => {
		const stamp = kind === "stamp";
		if (kind === "sign" && !into) {
			const shown = spotInView()?.page;
			await readSignLines(shown);
			await findSignPage(shown);
			if (!alive.current) return;
		}
		const used = lastUsed.current[kind];
		const kept = stamp
			? stamps
			: signatures.filter((sig) => !!sig.initials === (kind === "initials"));
		// One forgotten since is not used again.
		if (used && !forgotten.current.has(used.id)) {
			putOn(used, kind, into);
			return;
		}
		if (kept.length === 1) {
			const [only] = kept;
			const src = await (stamp ? loadStampPicture : loadSignaturePicture)(
				only.id,
			).catch(() => null);
			if (!alive.current) return;
			if (src) {
				const picture = { ...only, src };
				if (stamp) setChosenStamp(picture);
				else setChosen(picture);
				putOn(picture, kind, into);
				return;
			}
		}
		target.current = into;
		if (kept.length) setChooser(kind);
		else if (stamp) setStampPad(true);
		else setPadFor(kind);
	};
	const lastUsed = useRef<Partial<Record<Kept, Signature>>>({});
	const forgotten = useRef(new Set<string>());

	const pick = (next: Tool, keyboard = false) => {
		target.current = null;
		changing.current = null;
		byKeys.current = keyboard;
		// The one just put on the page still waits for its place.
		if (items.some((item) => item.id === floating && item.kind === next)) {
			setSelected(floating);
			return;
		}
		setFloating(null);
		setSelected(null);
		setEditing(null);
		if (next === "sign" || next === "initials" || next === "stamp") {
			byKeys.current = false;
			setTool(null);
			void pickKept(next);
			return;
		}
		setTool(tool === next ? null : next);
	};
	/** The form's own place to sign on this page, empty and in view. */
	const emptyField = (page: number): Field | null => {
		const view = scroller.current?.getBoundingClientRect();
		const box = scroller.current
			?.querySelector(`[data-page="${page}"]`)
			?.getBoundingClientRect();
		if (!view || !box) return null;
		return (
			fieldsByPage
				.get(page)
				?.find(
					(f) =>
						f.kind === "signature" &&
						!signedIn(f, itemsByPage.get(page) ?? []) &&
						box.top + f.y * box.height >= view.top &&
						box.top + (f.y + f.h) * box.height <= view.bottom,
				) ?? null
		);
	};
	/** As large as fits a box, keeping its shape, in its middle. */
	const fitted = (picture: Signature, into: Box): Box => {
		const [pw, ph] = sizes[into.page] ?? [600, 800];
		const ratio = picture.w / picture.h;
		let w = into.w;
		let h = (w * pw) / ratio / ph;
		if (h > into.h) {
			h = into.h;
			w = (h * ph * ratio) / pw;
		}
		return {
			page: into.page,
			w,
			h,
			x: into.x + (into.w - w) / 2,
			y: into.y + (into.h - h) / 2,
		};
	};
	/** A signature, initials or stamp at the size it is first put at,
	 * centred on a spot of the page. */
	const sized = (
		picture: Signature,
		kind: Kept,
		page: number,
		u: number,
		v: number,
	): Box => {
		const [pw, ph] = sizes[page] ?? [600, 800];
		const ratio = picture.w / picture.h;
		// A stamp is about 5 cm across on A4; a tall one no taller than that.
		// A tall signature is no taller than three lines of writing.
		const [wide, tall] =
			kind === "stamp"
				? [0.26, 0.2]
				: kind === "sign"
					? [0.3, 0.12]
					: [0.12, 0.08];
		const w = Math.min(wide, (tall * ph * ratio) / pw);
		const h = (w * pw) / ratio / ph;
		return {
			page,
			w,
			h,
			x: Math.min(1 - w, Math.max(0, u - w / 2)),
			y: Math.min(1 - h, Math.max(0, v - h / 2)),
		};
	};
	/** Put it on the page at once: in the field asked for, in the form's
	 * own place to sign, or in the middle of what is seen, for the reader
	 * to move. */
	/** Lines to sign on, read from a page's words when first asked for. */
	const signLines = useRef(new Map<number, Box[]>());
	const readSignLines = async (page: number | undefined) => {
		if (page === undefined || signLines.current.has(page)) return;
		try {
			const proxy = await doc.getPage(page + 1);
			const { items: words } = await proxy.getTextContent();
			const view = whole(proxy, () => proxy.getViewport({ scale: 1 }));
			// A turned page has its lines the other way: the middle does.
			const pieces = words as Parameters<typeof signatureLines>[0];
			const asked =
				!view.rotation && pieces.some((it) => asksForSignature(it.str ?? ""));
			const lines = asked
				? signatureLines(
						pieces,
						view.width,
						drawnRules(await proxy.getOperatorList()),
					)
				: [];
			signLines.current.set(
				page,
				lines.map((line) => {
					const [x, y] = view.convertToViewportPoint(line.x, line.y);
					const w = Math.min(0.3, (line.width ?? view.width) / view.width);
					return { page, x: x / view.width, y: y / view.height, w, h: 0 };
				}),
			);
		} catch {
			signLines.current.set(page, []);
		}
	};
	/** The page that asks to be signed when the first one, where a file
	 * opens, does not: the last that does. Read once. */
	const signPage = useRef<number | null | undefined>(undefined);
	const findSignPage = async (shown: number | undefined) => {
		if (shown !== 0 || signPage.current !== undefined || waiting) return;
		if (signLines.current.get(0)?.length) return;
		const asks = (page: number) =>
			fieldsByPage.get(page)?.some((f) => f.kind === "signature");
		signPage.current = null;
		if (asks(0)) return;
		const last = sizes.length - 1;
		for (let page = last; page > Math.max(0, last - 30); page--) {
			await readSignLines(page);
			if (!alive.current) return;
			if (asks(page) || signLines.current.get(page)?.length) {
				signPage.current = page;
				return;
			}
		}
	};
	/** The first line of a page still to be signed, with a signature
	 * standing on it. */
	const onLine = (picture: Signature, page: number): Box | null => {
		const [pw, ph] = sizes[page] ?? [600, 800];
		for (const line of signLines.current.get(page) ?? []) {
			// A short line is signed past its end, not in small print.
			let w = Math.max(0.18, line.w);
			let h = (w * pw) / (picture.w / picture.h) / ph;
			const most = 0.09;
			if (h > most) {
				w *= most / h;
				h = most;
			}
			const box = {
				page,
				w,
				h,
				x: Math.min(1 - w, Math.max(0, line.x)),
				// Its foot a little under the line, as a hand writes.
				y: Math.max(0, line.y - h * 0.85),
			};
			const taken =
				items.some(
					(item) =>
						item.page === page &&
						item.x < box.x + box.w &&
						item.x + item.w > box.x &&
						item.y < line.y &&
						item.y + item.h > line.y - 0.01,
				) ||
				// Nor where someone has signed already.
				closed.some(
					(f) =>
						f.page === page &&
						f.x < box.x + box.w &&
						f.x + f.w > box.x &&
						f.y < box.y + box.h &&
						f.y + f.h > box.y,
				);
			if (!taken) return box;
		}
		return null;
	};
	const putOn = (picture: Signature, kind: Kept, into: Field | null) => {
		lastUsed.current[kind] = picture;
		const swap = changing.current;
		changing.current = null;
		const old = swap && items.find((item) => item.id === swap);
		if (old) {
			// Another picture in the same place, as large as fits there: but a
			// wide one is not made a speck where a tall one was.
			const slot = old.slot ?? { x: old.x, y: old.y, w: old.w, h: old.h };
			const same = fitted(picture, { page: old.page, ...slot });
			const [pw, ph] = sizes[old.page] ?? [600, 800];
			let box = same;
			// A form's own box holds whatever is put in it.
			const inField = fieldsByPage
				.get(old.page)
				?.some(
					(f) => f.kind === "signature" && f.x === slot.x && f.y === slot.y,
				);
			if (!inField && Math.max(same.w * pw, same.h * ph) < 60) {
				box = sized(picture, kind, old.page, slot.x + slot.w / 2, slot.y);
				// On the line the first one stood on, from where it began.
				box.x = Math.min(1 - box.w, slot.x);
				box.y = Math.min(1 - box.h, Math.max(0, slot.y + slot.h - box.h));
			}
			setItems((list) =>
				list.map((item) =>
					item.id === old.id
						? { ...item, ...box, slot, src: picture.src }
						: item,
				),
			);
			setSelected(old.id);
			return;
		}
		const spot = into ? null : spotInView();
		if (!into && !spot) {
			setTool(kind);
			return;
		}
		const other =
			kind === "sign" && spot?.page === 0 ? (signPage.current ?? null) : null;
		const there =
			other === null
				? null
				: (fieldsByPage
						.get(other)
						?.find((f) => f.kind === "signature" && !signedIn(f, items)) ??
					null);
		const elsewhere =
			other === null
				? null
				: there
					? fitted(picture, there)
					: onLine(picture, other);
		if (elsewhere)
			toast(
				t("Placed on page {n}, on the line to sign", {
					n: formatNumber(elsewhere.page + 1),
				}),
			);
		const field =
			into ??
			(kind === "sign" && spot && !elsewhere ? emptyField(spot.page) : null);
		const box = elsewhere
			? elsewhere
			: field
				? fitted(picture, field)
				: spot &&
					((kind === "sign" && onLine(picture, spot.page)) ||
						sized(picture, kind, spot.page, 0.5, spot.v));
		if (!box) return;
		// Not on top of what was put there just before.
		if (!into && !elsewhere)
			while (
				items.some(
					(other) =>
						other.page === box.page &&
						Math.abs(other.x + other.w / 2 - box.x - box.w / 2) < 0.04 &&
						Math.abs(other.y + other.h / 2 - box.y - box.h / 2) < 0.03,
				) &&
				box.y + box.h * 2 <= 1
			)
				box.y += Math.max(0.04, box.h * 0.8);
		// In a form's box, all of the box is its place.
		const { x, y, w, h } = (elsewhere ? there : field) ?? box;
		const item: Item = {
			id: newId(),
			kind,
			src: picture.src,
			...box,
			slot: { x, y, w, h },
		};
		setItems((list) => [...list, item]);
		setSelected(item.id);
		setTool(null);
		// Tapped "Sign here": it is where it was asked for.
		setFloating(into ? null : item.id);
		// The line can be further down than what is seen of the page.
		requestAnimationFrame(() =>
			scroller.current
				?.querySelector(`[data-item="${item.id}"]`)
				?.scrollIntoView({
					block: elsewhere ? "center" : "nearest",
					// Pages away, a smooth scroll is a long blur.
					behavior: elsewhere ? "auto" : scrollBehavior(),
				}),
		);
	};
	const stampWith = (stamp: Signature) => {
		setChosenStamp(stamp);
		setChooser(null);
		setStampPad(false);
		putOn(stamp, "stamp", null);
	};
	const signWith = (signature: Signature, kind: Signing) => {
		setChosen(signature);
		setChooser(null);
		setPadFor(null);
		const into = target.current;
		target.current = null;
		if (kind !== "digital") {
			putOn(signature, kind, into);
			return;
		}
		if (into) {
			// The field itself is its place: the picture and its caption
			// share the box.
			const item: Item = {
				id: newId(),
				page: into.page,
				kind,
				src: signature.src,
				x: into.x,
				y: into.y,
				w: into.w,
				h: into.h,
				field: into.name,
			};
			settleItems((list) => [
				...list.filter((other) => other.kind !== "digital"),
				item,
			]);
			setSelected(item.id);
			setTool(null);
			return;
		}
		setTool(kind);
	};
	const signInto = (field: Field) => {
		target.current = field;
		changing.current = null;
		setSelected(null);
		setFloating(null);
		// The digital signature in hand goes into the field tapped.
		if (tool === "digital" && chosen) {
			signWith(chosen, "digital");
			return;
		}
		setTool(null);
		void pickKept("sign", field);
	};
	/** Another picture for a mark on the page: one kept, or a new one. */
	const change = (item: Item) => {
		if (
			item.kind !== "sign" &&
			item.kind !== "initials" &&
			item.kind !== "stamp"
		)
			return;
		target.current = null;
		changing.current = item.id;
		const kept =
			item.kind === "stamp"
				? stamps
				: signatures.filter(
						(sig) => !!sig.initials === (item.kind === "initials"),
					);
		if (kept.length) setChooser(item.kind);
		else if (item.kind === "stamp") setStampPad(true);
		else setPadFor(item.kind);
	};

	// Opened to sign: once the page, its fields and what is kept are read.
	const signedNow = useRef(!signNow);
	// biome-ignore lint/correctness/useExhaustiveDependencies: once, when all of it is ready
	useEffect(() => {
		if (signedNow.current || !fields || !listed || !width) return;
		if (waiting || !looked) return;
		signedNow.current = true;
		// What came back is signed already.
		if (items.some((item) => item.kind === "sign")) return;
		const field = fields.find(
			(f) => f.kind === "signature" && f.page === startPage,
		);
		if (field) signInto(field);
		else pick("sign");
	}, [fields, listed, width, waiting, looked]);

	// Opened at a field: it is in view and has the keyboard.
	const atField = useRef(!startAt);
	useEffect(() => {
		if (atField.current || !startAt || !form || !width) return;
		atField.current = true;
		const sheet = scroller.current?.querySelector(`[data-page="${startPage}"]`);
		const box = sheet?.getBoundingClientRect();
		if (!sheet || !box) return;
		const x = box.left + startAt[0] * box.width;
		const y = box.top + startAt[1] * box.height;
		for (const el of sheet.querySelectorAll<HTMLElement>(
			"[data-testid=fill-field]",
		)) {
			const r = el.getBoundingClientRect();
			if (x < r.left || x > r.right || y < r.top || y > r.bottom) continue;
			el.scrollIntoView({ block: "center", inline: "nearest" });
			el.focus({ preventScroll: true });
			return;
		}
	}, [form, width, startAt, startPage]);

	/** Sign with a digital ID: chosen, or its summary again. */
	const startDigital = () => {
		if (blocker) {
			toast(blockerMessage(blocker));
			return;
		}
		setTool(null);
		setFloating(null);
		setSelected(null);
		setEditing(null);
		setIdFlow(digital ? "held" : "new");
	};
	/** A digital ID was chosen; one that shows needs its picture. */
	const chooseDigital = (next: Chosen) => {
		holdDigital(next);
		if (!next.visible) {
			settleItems((list) => list.filter((item) => item.kind !== "digital"));
			return;
		}
		// Its mark is already on the page: the new ID signs there.
		if (items.some((item) => item.kind === "digital")) return;
		if (signatures.some((sig) => !sig.initials)) setChooser("digital");
		else setPadFor("digital");
	};

	/** A digital signature can't go where one is already. */
	const refused = (kind: Tool, page: number, u: number, v: number) => {
		const spot = { page, x: u, y: v, w: 0, h: 0 };
		if (
			kind !== "digital" ||
			!closed.some((f) => facts?.signed[f.id] && within(f, spot))
		)
			return false;
		toast(t("This place is already signed"));
		return true;
	};
	/** The tick just placed, and when. */
	const ticked = useRef<{ id?: string; at: number }>({ at: 0 });
	/** Put the chosen thing where the page was tapped. `once`: from the
	 * keyboard, which puts it in the middle: it is picked, to be moved. */
	const place = (page: number, u: number, v: number, once = false) => {
		if (!tool || refused(tool, page, u, v)) return;
		const [pw, ph] = sizes[page] ?? [600, 800];
		let w = lastSize.tick / pw;
		let h = lastSize.tick / ph;
		const stays = !once && STAYS.includes(tool);
		// A box ticked already: another tap takes the tick out, as in any
		// form, and a cross takes its place. Two quick taps tick it once.
		const there = stays
			? items.find(
					(item) =>
						STAYS.includes(item.kind) &&
						item.page === page &&
						Math.hypot(
							(item.x + item.w / 2 - u) * pw,
							(item.y + item.h / 2 - v) * ph,
						) <
							(item.h * ph) / 2,
				)
			: undefined;
		const now = Date.now();
		const quick =
			there?.id === ticked.current.id && now - ticked.current.at < 400;
		if (quick) return;
		if (there?.kind === tool) {
			setItems((list) => list.filter((item) => item !== there));
			return;
		}
		let text: string | undefined;
		let src: string | undefined;
		if (tool === "sign" || tool === "initials" || tool === "stamp") {
			const picture = tool === "stamp" ? chosenStamp : chosen;
			if (!picture) return;
			src = picture.src;
			({ w, h } = sized(picture, tool, page, u, v));
		} else if (tool === "digital") {
			if (!chosen) return;
			src = chosen.src;
			// The picture as a signature's, with room for the caption under
			// it.
			w = 0.3;
			h = Math.min(0.5, (w * pw) / (chosen.w / chosen.h) / ph / PICTURE_SHARE);
		} else if (tool === "text" || tool === "date") {
			text =
				tool === "date" ? formatDate(new Date(), { dateStyle: "medium" }) : "";
			h = lastSize.line ? lastSize.line / ph : LINE;
			w = Math.max(0.12, textWidth(text, h, pw, ph, familyFor(face, text)));
		}
		const item: Item = {
			id: newId(),
			page,
			kind: tool,
			src,
			text,
			w,
			h,
			// Centred on the tap, inside the page.
			x: Math.min(1 - w, Math.max(0, u - (tool === "text" ? 0 : w / 2))),
			y: Math.min(1 - h, Math.max(0, v - h / 2)),
		};
		// One digital signature at most, and no step of Undo.
		if (tool === "digital")
			settleItems((list) => [
				...list.filter((other) => other.kind !== "digital"),
				item,
			]);
		else
			setItems(
				(list) => [...list.filter((other) => other !== there), item],
				// The words typed into it next belong to the same step.
				tool === "text" ? `text:${item.id}:${++typedIn.current}` : undefined,
				true,
			);
		// A tick stays in hand for the next box, and its buttons out of the
		// way. Only a tap places one: a finger that scrolls never does.
		if (stays) {
			ticked.current = { id: item.id, at: now };
			return;
		}
		setSelected(item.id);
		if (tool === "text") setEditing(item.id);
		// One at a time, so a later touch on the page can't add another by
		// mistake; signing more pages is one tap on the tool again.
		setTool(null);
	};
	/** A mark goes where the page was tapped, as large as it is:
	 * onto the line to sign there, if there is one, or centred on the tap. */
	const moveTo = async (item: Item, page: number, u: number, v: number) => {
		if (item.kind === "sign") {
			await readSignLines(page);
			// An Undo, edit or save can overtake the line lookup.
			if (!itemsNow.current.includes(item) || savingRef.current) return;
		}
		if (!alive.current) return;
		const [pw, ph] = sizes[page] ?? [600, 800];
		const [ow, oh] = sizes[item.page] ?? [pw, ph];
		const w = Math.min(1, (item.w * ow) / pw);
		const h = Math.min(1, (item.h * oh) / ph);
		const line =
			item.kind === "sign"
				? signLines.current
						.get(page)
						?.find(
							(one) =>
								Math.abs(v - one.y) < 0.05 &&
								u > one.x - 0.04 &&
								u < one.x + Math.max(0.18, one.w),
						)
				: undefined;
		// (Words begin where the page was tapped, as when they were put on.)
		const x = line ? line.x : item.kind === "text" ? u : u - w / 2;
		const y = line ? line.y - h * 0.85 : v - h / 2;
		update(item.id, {
			page,
			w,
			h,
			x: Math.min(1 - w, Math.max(0, x)),
			y: Math.min(1 - h, Math.max(0, y)),
		});
	};

	/** A tap on the page with no tool in hand: the mark waiting for its
	 * place goes there; otherwise what is picked is let go of. */
	const tapped = (page: number, u: number, v: number) => {
		const item =
			floating === selected
				? items.find((other) => other.id === floating)
				: undefined;
		if (item && refused(item.kind, page, u, v)) return;
		setFloating(null);
		if (item) {
			void moveTo(item, page, u, v);
			return;
		}
		setSelected(null);
		setEditing(null);
	};

	/** What was put on the pages, as the PDF tools take it. */
	const marksOf = async (placed: Item[]): Promise<Mark[]> => {
		const marks: Mark[] = [];
		// The same picture, on however many pages, is the same bytes: it goes
		// into the file once (fillAndSign).
		const drawn = new Map<string, Uint8Array>();
		const once = async (
			key: string,
			make: () => Uint8Array | Promise<Uint8Array>,
		) => {
			const png = drawn.get(key) ?? (await make());
			drawn.set(key, png);
			return png;
		};
		// Each line of typed text is written where it is seen.
		const list = placed.flatMap((item) => {
			const { lines } = item;
			if (!lines || lines.length < 2) return [item];
			const h = item.h / lines.length;
			const [pw, ph] = sizes[item.page] ?? [600, 800];
			// Right to left, the lines meet at the right.
			const rtl = startsRtl(item.text ?? "");
			return lines.map((text, i) => {
				const w = rtl
					? Math.min(
							item.w,
							textWidth(text, h, pw, ph, familyFor(face, item.text ?? "")),
						)
					: item.w;
				return {
					...item,
					text,
					w,
					h,
					x: item.x + item.w - w,
					y: item.y + i * h,
				};
			});
		});
		// The face is read only when a line is written in it.
		const written = list
			.filter((item) => item.kind === "text" || item.kind === "date")
			.map((item) => item.text ?? "")
			.filter((text) => text && handWrites(face, text));
		const hand: HandFont | null =
			face !== "plain" && written.length
				? await loadHand(face, written.join(""))
				: null;
		for (const item of list) {
			const [pw, ph] = sizes[item.page] ?? [600, 800];
			const box = {
				page: item.page,
				x: item.x,
				y: item.y,
				w: item.w,
				h: item.h,
			};
			const { src } = item;
			if (src)
				marks.push({
					...box,
					kind: "image",
					png: await once(src, () => pngBytes(src)),
				});
			else if (
				(item.kind === "text" || item.kind === "date") &&
				hand &&
				handWrites(face, item.text ?? "") &&
				handHas(hand, item.text ?? "")
			)
				marks.push({
					...box,
					kind: "text",
					text: item.text ?? "",
					color: INKS[ink],
					font: hand,
				});
			else if (
				(item.kind === "text" || item.kind === "date") &&
				standardText(item.text ?? "")
			)
				marks.push({
					...box,
					kind: "text",
					text: item.text ?? "",
					color: INKS[ink],
				});
			else if (
				item.text?.trim() ||
				item.kind === "check" ||
				item.kind === "cross"
			)
				marks.push({
					...box,
					kind: "image",
					png: await once(
						[
							item.kind,
							Math.round(item.w * pw * 4),
							Math.round(item.h * ph * 4),
							item.text,
						].join(),
						() => picture(item, pw, ph, INKS[ink]),
					),
				});
		}
		return marks;
	};

	/** The copy signed with the digital ID. A PDF not signed yet is
	 * filled in and marked as usual first; one already signed keeps its
	 * bytes as they are, and the signature is appended. */
	const signCopy = async (held: Chosen, original: Uint8Array) => {
		const { signPdf, prepareSigningCopy } = await import("@/lib/sign");
		// One time for the caption and the signature.
		const now = new Date();
		let appearance = null;
		if (held.visible && digitalItem?.src) {
			const [pw, ph] = sizes[digitalItem.page] ?? [600, 800];
			const look = await signatureAppearance(
				digitalItem.src,
				signatureCaption(held.id.summary.name, now),
				digitalItem.w * pw,
				digitalItem.h * ph,
				INKS[ink],
			);
			appearance = {
				placement: {
					page: digitalItem.page,
					x: digitalItem.x,
					y: digitalItem.y,
					w: digitalItem.w,
					h: digitalItem.h,
				},
				png: pngBytes(look),
			};
		}
		const earlier = held.signed || signed;
		const preparedMarks = earlier
			? []
			: await marksOf(items.filter((item) => item.kind !== "digital"));
		const base = earlier
			? original
			: await prepareSigningCopy(original, () =>
					fillAndSign(original, {
						password,
						fields: changedFields,
						marks: preparedMarks,
						flatten,
						paint: answerPicture,
					}),
				);
		return signPdf(base, held.id, {
			appearance,
			// A form made flat has no fields left to sign in.
			field: earlier || !flatten ? digitalItem?.field : undefined,
			now,
		});
	};

	/** Forget one. Undo holds the picture only in memory, and puts it
	 * back where it was. The digital signature's
	 * chooser lists signatures, as "sign" does. */
	const forgetKept = async (kind: Kept | "digital", id: string) => {
		if (forgettingRef.current) return;
		forgettingRef.current = true;
		setForgetting(id);
		try {
			const stamp = kind === "stamp";
			const { list, gone, at } = stamp
				? await forgetStamp(id)
				: await forgetSignature(id);
			if (alive.current) {
				if (stamp) setStamps(list);
				else setSignatures(list);
				if (
					!list.some((x) => stamp || !!x.initials === (kind === "initials"))
				) {
					target.current = null;
					setChooser(null);
				}
			}
			if (!gone) return;
			forgotten.current.add(id);
			const release = () =>
				void (stamp ? releaseStamps([gone]) : releaseSignatures([gone]));
			toast(
				stamp
					? t("Stamp deleted")
					: kind === "initials"
						? t("Initials deleted")
						: t("Signature deleted"),
				{
					label: t("Undo"),
					run: () =>
						void (
							stamp ? restoreStamps([gone], at) : restoreSignatures([gone], at)
						)
							.then((back) => {
								if (!alive.current) return;
								forgotten.current.delete(id);
								if (stamp) setStamps(back);
								else setSignatures(back);
							})
							.catch(() => {
								toast(t("Couldn't save that change on this device"));
								release();
							}),
					onExpire: release,
				},
			);
		} catch {
			if (alive.current) toast(t("Couldn't save that change on this device"));
		} finally {
			forgettingRef.current = false;
			if (alive.current) setForgetting(null);
		}
	};

	/** Keep a new one on this device. The chooser shows the list as the
	 * store returns it, so it never shows one that was not kept; when it
	 * cannot be written that is said at once, with Try again. It is
	 * used for this page either way. */
	const keepNew = async (kind: Kept, picture: Signature) => {
		try {
			if (kind === "stamp") {
				const list = await keepStamp(picture);
				if (alive.current) setStamps(list);
			} else {
				const list = await keepSignature(picture);
				if (alive.current) setSignatures(list);
			}
		} catch (err) {
			// Full: never one dropped to make room; say how to make it.
			if (err instanceof KeptFullError) toast(fullWords(err.kind));
			else
				toast(t("Couldn't keep it on this device"), {
					label: t("Try again"),
					run: () => void keepNew(kind, picture),
				});
		}
	};

	/** Something to say or ask before the copy is made. Otherwise Save
	 * saves: the file's name is asked for by the system, or said after. */
	const asks =
		signing ||
		signed ||
		!!protection ||
		changedFields.length > 0 ||
		needed.size > 0 ||
		partial ||
		!!localMarksExcluded;
	const reviewId = useId();
	const discovering = checkingSignatures || form?.scanned.size !== doc.numPages;
	const placing = !!(moving || loadingPicture || (digital && !signing));
	const revision = useMemo(
		() => ({ items, values, ink, face, digital, flatten }),
		[items, values, ink, face, digital, flatten],
	);
	const latest = useRef(revision);
	latest.current = revision;
	/** Not saved after all: nowhere is gone to, either. */
	const stay = () => {
		onward.current = null;
		setLeaving(false);
	};
	/** Saved first, then on to where the reader was going. */
	const saveAndLeave = () => {
		if (savingRef.current) return;
		onward.current = leaveTo.current;
		if (!asks) return void save();
		// What a copy changes is said first, in this question's place.
		setLeaving(false);
		setSaving("ask");
	};
	const save = async () => {
		if (
			savingRef.current ||
			opening.current ||
			discovering ||
			placing ||
			othersPending
		)
			return;
		if (signing && !heldId.current) return;
		savingRef.current = true;
		setSaving("busy");
		const held = signing ? heldId.current : null;
		setChecking(false);
		let writing = false;
		try {
			// pdf.js holds the file's bytes (the ones read were handed to it).
			const original = await doc.getData();
			const bytes = held
				? await signCopy(held, original)
				: await fillAndSign(original, {
						password,
						fields: changedFields,
						marks: await marksOf(items),
						flatten,
						paint: answerPicture,
					});
			if (!alive.current) return;
			const signedCopy =
				!!held || items.some((i) => i.kind === "sign" || i.kind === "initials");
			writing = true;
			const saved = await backend.saveFile(
				copyName(name, signedCopy ? t("signed") : t("filled in")),
				bytes,
				"application/pdf",
				[source],
			);
			if (!alive.current) return;
			if (!saved) {
				setSaving(asks ? "ask" : null);
				if (!asks) stay();
				return;
			}
			if (revision !== latest.current) {
				setSaving(null);
				stay();
				toast(t("Copy saved. Your latest changes still need saving."));
				return;
			}
			await forget();
			if (!alive.current) return;
			// The leaving goes on before its question closes (LeaveDialog).
			const go = onward.current === onClose ? null : onward.current;
			go?.();
			stay();
			// Signed: the ID is let go at once.
			if (held) holdDigital(null);
			setSaving(null);
			const seen = items.find((i) => i.kind === "sign") ?? items[0];
			onSaved?.(
				{ ...saved, ofOriginal: true },
				bytes.byteLength,
				go
					? undefined
					: {
							page: seen?.page ?? startPage ?? 0,
							top: seen?.y ?? 0,
							foot: seen ? seen.y + seen.h : 0,
						},
			);
			onClose();
		} catch (err) {
			if (!alive.current) return;
			if (held) {
				const { PdfSignError } = await import("@/lib/sign");
				if (err instanceof PdfSignError) {
					setSaving(null);
					stay();
					toast(blockerMessage(err.reason));
					if (err.reason === "certified-visible") setIdFlow("held");
					return;
				}
			}
			setSaving(asks ? "ask" : null);
			if (!asks) stay();
			if (err instanceof ToolError && err.reason === "fields") {
				const field = fields?.find((f) => f.name === err.message);
				const which = field && nameOf(field);
				toast(
					[t("Some fields couldn't be filled in, so no copy was saved"), which]
						.filter(Boolean)
						.join(" · "),
				);
				return;
			}
			toast(
				held && !writing && !(err instanceof ToolError)
					? t("Couldn't sign the copy")
					: copyFailure(err, writing),
			);
		} finally {
			savingRef.current = false;
		}
	};

	// Typing in one of the form's own fields. On a small screen the page
	// gets room under it, so the last fields can come above the keyboard.
	const typing = useRef<HTMLElement | null>(null);
	const [typingRoom, setTypingRoom] = useState(false);
	/** The zoom before a field came closer, and the one it came to. */
	const cameCloser = useRef<{ from: number; to: number } | null>(null);
	const zoomNow = useRef(zoom);
	zoomNow.current = zoom;
	/** The field typed in, brought to the upper part of what is seen: the
	 * keyboard takes the lower. */
	const showTyped = useCallback(() => {
		const el = typing.current;
		const box = scroller.current;
		if (!el || !box) return;
		const view = box.getBoundingClientRect();
		const field = el.getBoundingClientRect();
		const seen = window.visualViewport;
		const foot = Math.min(
			view.bottom,
			seen ? seen.offsetTop + seen.height : view.bottom,
		);
		const height = foot - view.top;
		// Where it already reads and is clear of the keyboard, it stays.
		const clear =
			field.top >= view.top + 8 && field.bottom <= view.top + height * 0.45;
		// What it asks for is written before it: that stays in sight too, or
		// it is a box with no name.
		const { rtl, lead } = labelBefore(el);
		const to = Math.max(8, Math.min(view.width * LABEL_ROOM, lead));
		const at = rtl ? view.right - field.right : field.left - view.left;
		const whole = field.left >= view.left && field.right <= view.right;
		const inside = at >= to - 8 && (whole || at <= to + 8);
		// Wider than what is left of the screen, it ends at the screen's edge
		// while it is typed in: its words move in it. Or the browser moves
		// the page to show the cursor, and its label is gone.
		const room = view.width - (inside ? at : to) - 8;
		if (field.width > room && room > 120) {
			el.style.maxWidth = `${room}px`;
			if (rtl) el.style.marginLeft = `${field.width - room}px`;
		}
		if (clear && inside) return;
		const left = inside ? 0 : rtl ? to - at : at - to;
		box.scrollBy({
			left,
			top: clear ? 0 : field.top - view.top - Math.min(96, height * 0.2),
			behavior: scrollBehavior(),
		});
	}, []);
	/** The cursor is in a field too small to read: closer, until it reads. */
	const startTyping = (el: HTMLElement, font: number) => {
		if (!compact && !isTouch) return;
		if (typing.current) wholeAgain(typing.current);
		typing.current = el;
		setTypingRoom(true);
		if (font >= READABLE - 1) {
			requestAnimationFrame(showTyped);
			return;
		}
		const r = el.getBoundingClientRect();
		// No closer than leaves room for its label, but never so small that
		// what is typed can't be read.
		const view = scroller.current?.clientWidth ?? 0;
		const { lead } = labelBefore(el);
		const by = Math.max(
			LEAST_TYPED / font,
			Math.min(READABLE / font, (view * LABEL_ROOM) / Math.max(1, lead)),
		);
		const to = Math.min(MAX_ZOOM, zoom * by);
		if (to < zoom * 1.05) {
			requestAnimationFrame(showTyped);
			return;
		}
		cameCloser.current = { from: cameCloser.current?.from ?? zoom, to };
		zoomTo(to, [r.left, r.top + r.height / 2], showTyped);
	};
	const stopTyping = () => {
		const el = typing.current;
		typing.current = null;
		if (el) wholeAgain(el);
		// Not between one field and the next, which would move the page.
		window.setTimeout(() => {
			if (!alive.current || typing.current) return;
			setTypingRoom(false);
			// Back to the zoom the reader had, unless they chose another since.
			const came = cameCloser.current;
			cameCloser.current = null;
			if (!came || !el || Math.abs(zoomNow.current - came.to) > 0.02) return;
			// A box ticked next is still filling in: the boxes after it are
			// as small, so the page stays close.
			if (document.activeElement?.closest("[data-testid=fill-field]")) return;
			const r = el.getBoundingClientRect();
			zoomTo(came.from, [r.left, r.top + r.height / 2]);
		}, 200);
	};
	// The keyboard came up, or another took its place.
	useEffect(() => {
		const seen = window.visualViewport;
		seen?.addEventListener("resize", showTyped);
		return () => seen?.removeEventListener("resize", showTyped);
	}, [showTyped]);

	const shownKind = chooser ?? padFor;
	const keptForChooser =
		chooser === "stamp"
			? stamps
			: signatures.filter((sig) => !!sig.initials === (chooser === "initials"));
	const tools: Array<[Tool, string, JSX.Element]> = [
		["sign", t("Signature"), <SignatureIcon key="s" size={20} />],
		["initials", t("Initials"), <CaseUpper key="i" size={20} />],
		["stamp", t("Stamp"), <Stamp key="st" size={20} />],
		["text", t("Text"), <Type key="t" size={20} />],
		["date", t("Date"), <CalendarDays key="d" size={20} />],
		["check", t("Tick"), <Check key="c" size={20} />],
		["cross", t("Cross"), <X key="x" size={20} />],
	];
	/** On a phone, the tools few forms need wait in More. */
	const rare: Tool[] = ["initials", "stamp", "cross"];
	const atHand = compact
		? tools.filter(([kind]) => !rare.includes(kind))
		: tools;
	const keysHint = useId();
	const picked = items.find((item) => item.id === selected);
	const changeable =
		!!picked &&
		!onlyDigital &&
		(picked.kind === "sign" ||
			picked.kind === "initials" ||
			picked.kind === "stamp");
	const copyable =
		!!picked &&
		picked.kind !== "digital" &&
		// (Words not typed yet are not in the saved copy either.)
		(picked.kind !== "text" || !!picked.text?.trim()) &&
		!onlyDigital;
	const placingHint = t("Drag it into place, or tap where it should go.");
	// In the bar on any screen: over the page it would cover words, or
	// slide under the bar.
	const pickedButtons = picked && !tool && !compact && (
		<>
			{changeable && (
				<button
					type="button"
					className={s.cancelTool}
					onClick={() => change(picked)}
					data-testid="fill-change"
				>
					{t("Change")}
				</button>
			)}
			{copyable && (
				<button
					type="button"
					className={s.cancelTool}
					title={
						isDesktop ? `${t("Duplicate")} (${keys("Ctrl+D")})` : undefined
					}
					onClick={() => duplicate(picked.id)}
					data-testid="fill-duplicate"
				>
					{t("Duplicate")}
				</button>
			)}
			{elsewhere.length > 0 && (
				<button
					type="button"
					className={s.cancelTool}
					onClick={putEverywhere}
					data-testid="fill-everywhere"
				>
					{t("Put on every page")}
				</button>
			)}
			<button
				type="button"
				className={s.cancelTool}
				onClick={() => remove(picked.id)}
				data-testid="fill-item-remove"
			>
				{t("Remove")}
			</button>
		</>
	);
	const stays = !!tool && STAYS.includes(tool);
	// The ink, and the lettering, belong to what is written or ticked: they
	// are there while that is in hand or picked, and not before.
	const styled = tool ?? picked?.kind;
	const lettered = styled === "text" || styled === "date";
	const inked = lettered || styled === "check" || styled === "cross";
	const inkChoice = (
		<div className={s.fillInk} role="radiogroup" aria-label={t("Ink")}>
			{(["blue", "black"] as const).map((colour) => (
				<button
					key={colour}
					type="button"
					// biome-ignore lint/a11y/useSemanticElements: a pair of buttons with radio semantics
					role="radio"
					aria-checked={ink === colour}
					aria-label={colour === "blue" ? t("Blue ink") : t("Black ink")}
					title={colour === "blue" ? t("Blue ink") : t("Black ink")}
					// One stop for the pair; the arrows switch between
					// them (KeyboardGroups).
					onClick={() => setInk(colour)}
					data-testid={`fill-ink-${colour}`}
				>
					<span style={{ background: INKS[colour] }} aria-hidden="true" />
				</button>
			))}
		</div>
	);
	/** The face of typed text, each in its own face: by name, or on a phone
	 * as a sample that is as wide in every language. */
	const faceChoice = (
		<div
			className={s.fillFaces}
			role="radiogroup"
			aria-label={t("Handwriting")}
		>
			{FACES.map((f) => (
				<button
					key={f}
					type="button"
					// biome-ignore lint/a11y/useSemanticElements: buttons with radio semantics, as the inks
					role="radio"
					aria-checked={face === f}
					aria-label={compact ? t(FACE_NAMES[f]) : undefined}
					onClick={() => setFace(f)}
					style={{ fontFamily: faceFamily(f) }}
					data-testid={`fill-face-${f}`}
				>
					{compact ? "Aa" : t(FACE_NAMES[f])}
				</button>
			))}
		</div>
	);
	/** Put down the tool in hand. */
	const cancelTool = () => {
		// A digital signature that shows is not wanted without its place.
		if (tool === "digital" && !digitalItem) holdDigital(null);
		setTool(null);
		// The button pressed goes with the tool.
		keepKeys();
	};
	/** What a tap does with the tool in hand. */
	const whereHint = (kind: Tool) => {
		if (kind === "date")
			return isTouch
				? t("Tap the page where the date goes.")
				: t("Click the page where the date goes.");
		if (kind === "text")
			return isTouch
				? t("Tap the page where the text goes.")
				: t("Click the page where the text goes.");
		if (kind === "check")
			return isTouch
				? t("Tap the page where the tick goes.")
				: t("Click the page where the tick goes.");
		if (kind === "cross")
			return isTouch
				? t("Tap the page where the cross goes.")
				: t("Click the page where the cross goes.");
		if (kind === "sign" || kind === "digital")
			return isTouch
				? t("Tap the page where the signature goes.")
				: t("Click the page where the signature goes.");
		return isTouch
			? t("Tap the page where it goes.")
			: t("Click the page where it goes.");
	};
	const toolName = (kind: Tool) =>
		kind === "digital"
			? t("Digital ID")
			: (tools.find(([other]) => other === kind)?.[1] ?? "");
	// On a phone, what the tool in hand or the mark picked needs takes the
	// tools' own place: nothing lies over the page, and it stays as large.
	const markBar = compact && (tool || picked) && (
		<div
			className={`${s.toolbar} ${s.markBar}`}
			role="toolbar"
			aria-label={picked ? toolName(picked.kind) : t("Add to the page")}
			data-full={(!tool && changeable && copyable) || undefined}
			data-copy={(!tool && copyable) || undefined}
			data-testid="fill-guidance"
		>
			{picked && !tool && (
				<button
					type="button"
					className={s.tool}
					onClick={() => remove(picked.id)}
					data-testid="fill-item-remove"
				>
					<Trash2 size={20} />
					<span>{t("Remove")}</span>
				</button>
			)}
			<p aria-live="polite" data-testid="fill-hint">
				{tool
					? whereHint(tool)
					: picked?.id === floating
						? placingHint
						: picked && !picked.field && editing !== picked.id
							? t("Drag to move, pull the corner to resize.")
							: null}
			</p>
			{!tool && changeable && (
				<button
					type="button"
					className={s.tool}
					onClick={() => change(picked)}
					data-testid="fill-change"
				>
					<RefreshCw size={20} />
					<span>{t("Change")}</span>
				</button>
			)}
			{!tool && copyable && (
				<button
					type="button"
					className={s.tool}
					onClick={() => duplicate(picked.id)}
					data-testid="fill-duplicate"
				>
					<CopyPlus size={20} />
					<span>{t("Duplicate")}</span>
				</button>
			)}
			{!tool && elsewhere.length > 0 && (
				<button
					type="button"
					className={`${s.tool} ${s.everywhere}`}
					onClick={putEverywhere}
					data-testid="fill-everywhere"
				>
					<Files size={20} />
					<span>{t("Every page")}</span>
				</button>
			)}
			<button
				type="button"
				className={s.tool}
				onClick={() => {
					if (tool) {
						cancelTool();
						return;
					}
					setSelected(null);
					setEditing(null);
					setFloating(null);
				}}
				data-testid={tool ? "fill-tool-done" : "fill-item-done"}
			>
				{tool && !stays ? <X size={20} /> : <Check size={20} />}
				<span>{tool && !stays ? t("Cancel") : t("Done")}</span>
			</button>
		</div>
	);
	const steps = (
		<>
			<IconButton
				label={t("Undo")}
				shortcut="Ctrl+Z"
				disabled={!canUndo || onlyDigital || saving === "busy"}
				onClick={() => stepTo(undo)}
				data-testid="fill-undo"
			>
				<Undo2 size={18} className="pw-flip" />
			</IconButton>
			<IconButton
				label={t("Redo")}
				shortcut="Ctrl+Y"
				disabled={!canRedo || onlyDigital || saving === "busy"}
				onClick={() => stepTo(redo)}
				data-testid="fill-redo"
			>
				<Redo2 size={18} className="pw-flip" />
			</IconButton>
		</>
	);
	const cancelSave = () => {
		if (savingRef.current) return;
		stay();
		setChecking(false);
		setSaving(null);
	};
	/** From the save dialog to the first required box that is still empty. */
	const showNeeded = () => {
		cancelSave();
		// Once the dialog is gone, and has given the keyboard back.
		requestAnimationFrame(() => {
			let first: HTMLElement | undefined;
			let top = Number.POSITIVE_INFINITY;
			for (const el of scroller.current?.querySelectorAll<HTMLElement>(
				"[data-needed]",
			) ?? []) {
				const at = el.getBoundingClientRect().top;
				// Boxes on one line keep the form's own order.
				if (at >= top - 4) continue;
				first = el;
				top = at;
			}
			first?.scrollIntoView({ block: "center", inline: "nearest" });
			first?.focus({ preventScroll: true });
		});
	};
	const saveWord = signing ? t("Save a signed copy") : t("Save a copy");
	const saveButton = (
		<Button
			onClick={() => (asks ? setSaving("ask") : void save())}
			disabled={!dirty || discovering || placing || saving === "busy"}
			aria-busy={
				saving === "busy" || discovering || loadingPicture || undefined
			}
			title={checkingSignatures ? t("Checking signatures") : undefined}
			data-testid="fill-save"
		>
			{/* A phone's bar beside the title has no room for the longer
			 * words in most languages; the hint, the mark and the save
			 * dialog's title say that it signs. */}
			{saving === "busy" && !asks
				? t("Saving…")
				: compact && signing
					? t("Save")
					: saveWord}
		</Button>
	);
	// Signing with a digital ID: a rare tool, in More on a phone.
	const digitalHint = blocker ? blockerMessage(blocker) : undefined;
	const digitalTool = (
		<button
			type="button"
			className={s.tool}
			title={digitalHint ?? t("Sign with a digital ID")}
			aria-pressed={!!digital || tool === "digital"}
			aria-disabled={!!blocker || undefined}
			data-blocked={blocker ?? undefined}
			onClick={startDigital}
			data-testid="fill-tool-digital"
		>
			<FileKey size={20} />
			<span>{t("Digital ID")}</span>
		</button>
	);

	return createPortal(
		<div
			ref={editor}
			tabIndex={-1}
			className={`${s.fill} ${s.signFill}`}
			// biome-ignore lint/a11y/useSemanticElements: a full-screen surface, not a native dialog
			role="dialog"
			aria-modal="true"
			aria-label={t("Fill & sign")}
			data-testid="fill-sign"
			data-can-mark=""
			data-compact={compact || undefined}
			data-toast-foot=""
		>
			<header className={s.fillBar} data-tauri-drag-region="deep">
				<IconButton
					label={t("Close")}
					onClick={close}
					disabled={saving === "busy"}
					data-testid="fill-close"
				>
					<ArrowLeft size={22} className="pw-flip" />
				</IconButton>
				<div className={s.fillHead}>
					<div className={s.fillTitle} title={name}>
						<strong>{t("Fill & sign")}</strong>
						<span dir="auto">{name}</span>
					</div>
					{compact && <div className={s.fillSteps}>{steps}</div>}
				</div>
				{compact && saveButton}
			</header>
			{markBar}
			{!markBar && (
				<div
					className={s.toolbar}
					role="toolbar"
					aria-label={t("Add to the page")}
				>
					{atHand.map(([kind, label, icon]) => (
						<button
							key={kind}
							type="button"
							className={s.tool}
							title={label}
							aria-pressed={tool === kind}
							// An already signed PDF takes the digital signature alone.
							disabled={onlyDigital}
							// From the keyboard (no pointer: detail 0) it is placed at once.
							onClick={(e) => pick(kind, e.detail === 0)}
							data-testid={`fill-tool-${kind}`}
						>
							{icon}
							<span>{label}</span>
						</button>
					))}
					{!compact && digitalTool}
					{compact && (
						<button
							type="button"
							className={s.tool}
							title={t("More")}
							aria-haspopup="dialog"
							aria-pressed={
								(!!tool && rare.includes(tool)) ||
								tool === "digital" ||
								!!digital
							}
							onClick={() => setMoreOpen(true)}
							data-testid="fill-tool-more"
						>
							<Ellipsis size={20} />
							<span>{t("More")}</span>
						</button>
					)}
				</div>
			)}
			{!compact && (
				<div className={s.fillActions} data-testid="fill-actions">
					<div className={s.zoom}>
						{steps}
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
					</div>
					{saveButton}
				</div>
			)}

			<p id={keysHint} className="visually-hidden">
				{t(
					"Move it with the arrow keys, change its size with + and −, or remove it with Delete.",
				)}
			</p>
			{(partial ||
				!compact ||
				(!markBar && (othersPending || (digital && !digital.visible)))) && (
				<div
					className={s.fillHint}
					data-testid="fill-guidance"
					data-warning={othersPending || partial || undefined}
				>
					<Info size={17} aria-hidden="true" />
					<p aria-live="polite" data-testid="fill-hint">
						{partial && (
							<span data-testid="fill-partial">
								{t(
									"Some form fields couldn’t be read. Check every page before saving.",
								)}{" "}
							</span>
						)}
						{othersPending
							? t(
									"Only a digital signature can be appended. Remove your other changes first.",
								)
							: floating && floating === selected
								? placingHint
								: selected && !editing && isDesktop
									? t(
											"Move it with the arrow keys, change its size with + and −, or remove it with Delete.",
										)
									: tool
										? whereHint(tool)
										: digital && !digital.visible
											? t("Your digital signature will be added when you save.")
											: fields?.length
												? t(
														"Type into the form's fields, or add to the page from the tools",
													)
												: isTouch
													? t(
															"Choose what to add above, then tap the page where it goes.",
														)
													: t(
															"Choose what to add above, then click the page where it goes.",
														)}
					</p>
					{/* Their place is kept, so the page never moves under the
					 * pointer as a text is picked. A phone has them in a row of
					 * their own. */}
					{!compact && (
						<div className={s.styleSlot} data-off={!inked || undefined}>
							{inkChoice}
						</div>
					)}
					{!compact && (
						<div className={s.styleSlot} data-off={!lettered || undefined}>
							{faceChoice}
						</div>
					)}
					{pickedButtons}
					{tool && (
						<button
							type="button"
							className={s.cancelTool}
							onClick={cancelTool}
							data-testid="fill-tool-done"
						>
							{stays ? t("Done") : t("Cancel")}
						</button>
					)}
					{!tool && digital && !compact && (
						<button
							type="button"
							className={s.cancelTool}
							onClick={() => {
								// The mark stays where it is, for the next ID to sign.
								holdDigital(null);
								setIdFlow("new");
							}}
							data-testid="fill-digital-other"
						>
							{t("Use a different digital ID")}
						</button>
					)}
					{!tool && digital && !digital.visible && (
						<button
							type="button"
							className={s.cancelTool}
							onClick={dropDigital}
							data-testid="fill-digital-remove"
						>
							{t("Remove")}
						</button>
					)}
					{!compact && (
						<p className={s.saveStatus} aria-live="polite">
							{dirty && t("Changes ready to save")}
						</p>
					)}
				</div>
			)}
			{compact && inked && !editing && (
				<div className={s.fillStyle} data-testid="fill-style">
					{inkChoice}
					{lettered && faceChoice}
				</div>
			)}
			{/* Two fingers, or two quick taps, zoom. For who has neither (a
			 * keyboard, a switch) the buttons come out when they are reached. */}
			{compact && (
				<div className={s.zoomKeys}>
					<IconButton
						label={t("Zoom out")}
						disabled={zoom <= MIN_ZOOM}
						onClick={zoomOut}
						data-testid="fill-zoom-out"
					>
						<Minus size={18} />
					</IconButton>
					<IconButton
						label={t("Zoom in")}
						disabled={zoom >= MAX_ZOOM}
						onClick={zoomIn}
						data-testid="fill-zoom-in"
					>
						<Plus size={18} />
					</IconButton>
				</div>
			)}
			<div
				ref={scroller}
				className={s.fillPages}
				data-scroller=""
				data-typing={typingRoom || undefined}
				data-tool={tool ?? undefined}
				data-testid="fill-pages"
			>
				<div ref={stage} className={s.pageStage}>
					{!sizes.length && <Spinner label={t("Opening")} />}
					{sizes.map(([pw, ph], page) => {
						const pageFields = fieldsByPage.get(page);
						const pageItems = itemsByPage.get(page) ?? [];
						// With a tool in hand a tap puts it down, by a field too.
						const reach = tool ? undefined : reachByPage.get(page);
						const pageHeight = (pageWidth * ph) / pw;
						const orderedSlots: Array<
							| { kind: "field"; f: Field; i: number }
							| {
									kind: "radiogroup";
									name: string;
									group: Array<{ f: Field; i: number }>;
							  }
						> = [];
						const radioGroups = new Map<
							string,
							Array<{ f: Field; i: number }>
						>();
						const radioTab = new Map<string, number>();
						if (pageFields) {
							for (let i = 0; i < pageFields.length; i++) {
								const f = pageFields[i];
								if (f.kind === "radio") {
									const existing = radioGroups.get(f.name);
									if (!existing || f.on === value(f)) radioTab.set(f.name, i);
									if (existing) existing.push({ f, i });
									else {
										const group = [{ f, i }];
										radioGroups.set(f.name, group);
										orderedSlots.push({
											kind: "radiogroup",
											name: f.name,
											group,
										});
									}
								} else {
									orderedSlots.push({ kind: "field", f, i });
								}
							}
						}
						return (
							<FillPage
								key={page}
								doc={doc}
								page={page}
								width={pageWidth}
								height={pageHeight}
								placing={!!tool}
								forms={form?.scanned.has(page) ? !form.locked.has(page) : null}
								label={t("Page {n}: place it here", { n: page + 1 })}
								onTap={(u, v) => (tool ? place : tapped)(page, u, v)}
								onKeyPlace={(u, v) => place(page, u, v, true)}
							>
								{orderedSlots.map((slot) =>
									slot.kind === "field" ? (
										<FieldInput
											key={`${slot.f.name}-${slot.i}`}
											onSign={
												!signedIn(slot.f, pageItems) &&
												(!onlyDigital || tool === "digital")
													? () => signInto(slot.f)
													: undefined
											}
											locked={onlyDigital}
											field={slot.f}
											label={
												choices.has(slot.f.name)
													? `${nameOf(slot.f)} · ${stateLabel(slot.f.on ?? "")}`
													: nameOf(slot.f)
											}
											needed={needed.has(slot.f.name)}
											value={value(slot.f)}
											reach={reach?.[slot.i]}
											onTyping={startTyping}
											onTyped={stopTyping}
											pageHeight={pageHeight}
											onChange={(v) =>
												setValues((all) => ({ ...all, [slot.f.name]: v }))
											}
										/>
									) : (
										<div
											key={`radio-${slot.name}`}
											role="radiogroup"
											aria-label={nameOf(slot.group[0].f)}
											aria-required={slot.group.some(({ f }) => f.required)}
											data-radio-group={slot.name}
											style={{ display: "contents" }}
											onKeyDown={onlyDigital ? undefined : stepRadio}
										>
											{slot.group.map(({ f, i }) => (
												<FieldInput
													key={`${f.name}-${i}`}
													locked={onlyDigital}
													field={f}
													label={`${nameOf(f)} · ${f.on}`}
													needed={needed.has(f.name)}
													value={value(f)}
													tabIndex={radioTab.get(f.name) === i ? 0 : -1}
													reach={reach?.[i]}
													pageHeight={pageHeight}
													onChange={(v) =>
														setValues((all) => ({ ...all, [f.name]: v }))
													}
												/>
											))}
										</div>
									),
								)}
								{closed.map(
									(f) =>
										f.page === page &&
										facts?.signed[f.id] && (
											<span
												key={f.id}
												role="img"
												className={s.fieldSigned}
												style={at(f)}
												aria-label={t("This place is already signed")}
												data-testid="fill-signed"
											/>
										),
								)}
								{pageItems.map((item) => (
									<PlacedItem
										key={item.id}
										item={item}
										canDrag={
											saving !== "busy" && (!moving || moving === item.id)
										}
										setMoving={setMoving}
										pageWidth={pageWidth}
										pageHeight={pageHeight}
										ink={INKS[ink]}
										family={familyFor(face, item.text ?? "")}
										label={
											item.kind === "text"
												? item.text || t("Text")
												: toolName(item.kind)
										}
										caption={
											item.kind === "digital" && digital
												? signatureCaption(digital.id.summary.name, new Date())
												: undefined
										}
										describedBy={keysHint}
										selected={selected === item.id}
										editing={editing === item.id}
										readable={compact}
										onSelect={() => {
											// Tapped while a tool was in hand: the buttons are
											// this mark's now, not the tool's.
											setTool(null);
											setSelected(item.id);
											if (floating !== item.id) setFloating(null);
											if (editing !== item.id) setEditing(null);
										}}
										onEdit={() => {
											if (editing !== item.id) typedIn.current++;
											setEditing(item.id);
										}}
										onEdited={() => {
											setEditing(null);
											keepKeys(item.id);
										}}
										onChange={(change, keys) => {
											setFloating(null);
											if (change.h) keepSize(item, change.h * ph);
											update(
												item.id,
												change,
												keys ? `keys:${item.id}` : undefined,
											);
										}}
										onText={(typed) => {
											const text = typed.replace(/[\r\n]+/g, " ");
											update(
												item.id,
												{ text, ...laid(item, text, pw, ph, face) },
												`text:${item.id}:${typedIn.current}`,
												true,
											);
										}}
									/>
								))}
							</FillPage>
						);
					})}
				</div>
			</div>

			<Sheet
				open={moreOpen}
				title={t("More")}
				onClose={() => setMoreOpen(false)}
				testId="fill-more"
			>
				{moreOpen && (
					<div
						onKeyDownCapture={() => {
							moreByKeys.current = true;
						}}
						onPointerDownCapture={() => {
							moreByKeys.current = false;
						}}
					>
						{tools
							.filter(([kind]) => rare.includes(kind))
							.map(([kind, label, icon]) => (
								<SheetItem
									key={kind}
									icon={icon}
									checked={tool === kind}
									disabled={onlyDigital}
									onClick={() => {
										setMoreOpen(false);
										pick(kind, moreByKeys.current);
									}}
									testId={`fill-tool-${kind}`}
								>
									{label}
								</SheetItem>
							))}
						<SheetItem
							icon={<FileKey size={20} />}
							hint={digitalHint}
							checked={!!digital || tool === "digital"}
							onClick={() => {
								setMoreOpen(false);
								startDigital();
							}}
							testId="fill-tool-digital"
						>
							{t("Sign with a digital ID")}
						</SheetItem>
					</div>
				)}
			</Sheet>

			{chooser && (
				<Sheet
					open
					wide
					title={
						chooser === "stamp"
							? t("Your stamp")
							: chooser === "initials"
								? t("Your initials")
								: t("Your signature")
					}
					onClose={() => {
						target.current = null;
						changing.current = null;
						// No picture for the digital signature: it is not wanted.
						if (chooser === "digital" && !digitalItem) holdDigital(null);
						setChooser(null);
					}}
					testId="signature-chooser"
				>
					<KeptPicker
						kind={
							chooser === "stamp" || chooser === "initials"
								? chooser
								: "signature"
						}
						list={keptForChooser}
						current={chooser === "stamp" ? chosenStamp?.id : chosen?.id}
						forgetting={forgetting}
						load={chooser === "stamp" ? loadStampPicture : loadSignaturePicture}
						onPick={(entry, src) =>
							chooser === "stamp"
								? stampWith({ ...entry, src })
								: signWith({ ...entry, src }, chooser)
						}
						onForget={(entry) => void forgetKept(chooser, entry.id)}
					/>
					<SheetItem
						icon={<Plus size={20} />}
						onClick={() => {
							// The field waits for the new signature.
							if (chooser === "stamp") setStampPad(true);
							else setPadFor(chooser);
							setChooser(null);
						}}
						testId={chooser === "stamp" ? "stamp-new" : "signature-new"}
					>
						{chooser === "stamp"
							? t("New stamp")
							: chooser === "initials"
								? t("New initials")
								: t("New signature")}
					</SheetItem>
				</Sheet>
			)}
			{padFor && (
				<SignaturePad
					initials={shownKind === "initials"}
					full={
						hasRoom(
							signatures,
							padFor === "initials" ? "initials" : "signature",
						)
							? undefined
							: fullWords(padFor === "initials" ? "initials" : "signature")
					}
					ink={INKS[ink]}
					onInk={(hex) => setInk(hex === INKS.black ? "black" : "blue")}
					onClose={() => {
						target.current = null;
						changing.current = null;
						if (padFor === "digital" && !digitalItem) holdDigital(null);
						setPadFor(null);
					}}
					onDone={(sig, keepIt) => {
						if (keepIt)
							void keepNew(padFor === "digital" ? "sign" : padFor, sig);
						signWith(sig, padFor);
					}}
				/>
			)}
			{stampPad && (
				<StampPad
					full={hasRoom(stamps, "stamp") ? undefined : fullWords("stamp")}
					onClose={() => {
						changing.current = null;
						setStampPad(false);
					}}
					onDone={(stamp, keepIt) => {
						if (keepIt) void keepNew("stamp", stamp);
						stampWith(stamp);
					}}
				/>
			)}
			{idFlow && (
				<DigitalIdFlow
					name={name}
					pdf={() => doc.getData()}
					held={idFlow === "held" ? digital : null}
					onBlocked={setBlocker}
					onDrop={() => holdDigital(null)}
					onReady={(next) => {
						setIdFlow(null);
						chooseDigital(next);
					}}
					onClose={() => {
						setIdFlow(null);
						// No ID now (none chosen, or the held one put aside): no
						// mark of one either.
						if (!heldId.current)
							settleItems((list) =>
								list.filter((item) => item.kind !== "digital"),
							);
					}}
				/>
			)}
			{saving && asks && (
				<Dialog
					open
					title={saveWord}
					onClose={cancelSave}
					testId="fill-save-ask"
					actions={
						<>
							<Button
								variant="ghost"
								disabled={saving === "busy"}
								onClick={cancelSave}
							>
								{t("Cancel")}
							</Button>
							<Button
								onClick={save}
								disabled={saving === "busy" || placing || othersPending}
								aria-busy={saving === "busy" || undefined}
								aria-describedby={reviewId}
								data-testid="fill-save-go"
							>
								{saving !== "busy"
									? t("Save")
									: signing
										? t("Signing…")
										: t("Saving…")}
							</Button>
						</>
					}
				>
					{needed.size > 0 && (
						<p className={s.neededNote} data-testid="fill-needed">
							<span>
								{tn(
									needed.size,
									"{n} required box is empty.",
									"{n} required boxes are empty.",
								)}
							</span>{" "}
							<button
								type="button"
								className={s.cancelTool}
								disabled={saving === "busy"}
								onClick={showNeeded}
								data-testid="fill-needed-show"
							>
								{t("Show")}
							</button>
						</p>
					)}
					{form?.sums && changedFields.length > 0 && (
						<p className={s.neededNote} data-testid="fill-sums">
							{t(
								"This form adds up some boxes by itself, and Paperwren can't. Check the totals.",
							)}
						</p>
					)}
					<ExportSummary
						id={reviewId}
						total={doc.numPages}
						fields={
							partial
								? "possible"
								: canFlatten
									? flatten
										? "flattened"
										: "kept"
									: undefined
						}
						marks={
							onlyDigital
								? 0
								: items.filter(
										(item) =>
											item.kind !== "digital" &&
											(item.src ||
												item.text?.trim() ||
												item.kind === "check" ||
												item.kind === "cross"),
									).length
						}
						localMarksExcluded={localMarksExcluded}
					>
						{signing && digital ? (
							<p className={s.hint} data-testid="fill-signed-as">
								{t(
									"Signed as {name}. There's no timestamp: the time comes from this device's clock.",
									{ name: digital.id.summary.name },
								)}
							</p>
						) : (
							<CopyWarnings signed={signed} protection={protection} />
						)}
						{onlyDigital && (
							<p className={s.hint}>
								{othersPending
									? t(
											"Only a digital signature can be appended. Remove your other changes first.",
										)
									: t(
											"Your signature will be appended. Earlier signatures may be invalid or untrusted.",
										)}
							</p>
						)}
					</ExportSummary>
					<p className={s.hint}>
						{t("A new PDF is made; the file you opened stays as it was.")}
					</p>
					{onlyDigital && (
						<>
							<Button
								variant="ghost"
								aria-expanded={checking}
								disabled={saving === "busy"}
								onClick={() => setChecking((open) => !open)}
								data-testid="fill-check-signatures"
							>
								{t("Check signatures")}
							</Button>
							{checking && (
								<Suspense
									fallback={<Spinner label={t("Checking signatures")} />}
								>
									<Signatures
										read={() => doc.getData()}
										size={fileSize ?? 0}
										password={password}
									/>
								</Suspense>
							)}
						</>
					)}
					{partial && (
						<p className={s.hint}>
							{t(
								"Some form fields couldn’t be read. Check every page before saving.",
							)}
						</p>
					)}
					{canFlatten && (
						<label className={s.keep}>
							<input
								type="checkbox"
								checked={flatten}
								disabled={saving === "busy"}
								onChange={(e) => setFlatten(e.target.checked)}
								data-testid="fill-flatten"
							/>
							{t(
								"Flatten the form by removing interactive fields and drawing answers on the page",
							)}
						</label>
					)}
				</Dialog>
			)}
			<LeaveDialog
				open={leaving}
				onKeep={() => !discarding.current && stay()}
				onDiscard={discard}
				// Nothing to save without the place a digital signature still
				// needs, or while other changes are in its way.
				onSave={
					dirty && !othersPending && (!digital || signing)
						? saveAndLeave
						: undefined
				}
				saving={saving === "busy"}
				waiting={discovering || placing}
				testId="fill-leave"
				saveTestId="fill-leave-save"
				discardTestId="fill-discard"
			/>
		</div>,
		document.body,
	);
}

/** Whether a mark sits in a box of the form. */
const within = (field: Box, item: Box) =>
	item.page === field.page &&
	item.x + item.w / 2 > field.x &&
	item.x + item.w / 2 < field.x + field.w &&
	item.y + item.h / 2 > field.y &&
	item.y + item.h / 2 < field.y + field.h;

/** Whether a signature already sits in a signature field. */
function signedIn(field: Field, items: Item[]): boolean {
	return items.some(
		(i) =>
			(i.kind === "sign" || i.kind === "initials" || i.kind === "digital") &&
			within(field, i),
	);
}

let measureCtx: CanvasRenderingContext2D | null | undefined;

/** How wide a line of text is, as a share of the page's width. */
function textWidth(
	text: string,
	h: number,
	pw: number,
	ph: number,
	family = PLAIN_FAMILY,
): number {
	if (measureCtx === undefined)
		measureCtx = document.createElement("canvas").getContext("2d");
	if (!measureCtx) return 0.3;
	const size = (h * ph) / 1.2;
	measureCtx.font = `${size}px ${family}`;
	return (measureCtx.measureText(text || "M").width + size * 0.4) / pw;
}

/** Where typed text goes, whole on its page, one line as tall as now. */
function laid(item: Item, text: string, pw: number, ph: number, face: Face) {
	const tall = item.h / (item.lines?.length ?? 1);
	const family = familyFor(face, text);
	return placeText(text, item, tall, 0.06, (line) =>
		textWidth(line, tall, pw, ph, family),
	);
}

const at = (b: FieldBox): CSSProperties => ({
	left: `${b.x * 100}%`,
	top: `${b.y * 100}%`,
	width: `${b.w * 100}%`,
	height: `${b.h * 100}%`,
});

/** The next tick, or line of text, is as large as this one was made. */
function keepSize(item: Item, tall: number) {
	if (STAYS.includes(item.kind)) lastSize.tick = tall;
	else if (item.kind === "text" || item.kind === "date")
		lastSize.line = tall / (item.lines?.length ?? 1);
}

/** What a field is called: in the form's own words, or by where it is. */
const nameOf = (field: Field) =>
	field.label ||
	`${t("Field")} · ${t("Page {n}", { n: formatNumber(field.page + 1) })}`;

function FieldInput({
	field,
	label,
	needed = false,
	value,
	tabIndex,
	pageHeight,
	onChange,
	onSign,
	locked = false,
	reach,
	onTyping,
	onTyped,
}: {
	field: Field;
	/** Its name, said aloud. */
	label: string;
	/** It must be filled in, and is empty. */
	needed?: boolean;
	value: FieldValue["value"];
	tabIndex?: number;
	pageHeight: number;
	onChange: (value: FieldValue["value"]) => void;
	onSign?: () => void;
	/** Not to be changed now (a signed PDF takes the digital signature
	 * alone). */
	locked?: boolean;
	/** What of the page around it answers a finger, too. */
	reach?: FieldBox | null;
	/** The cursor came to it, its words this large; and left it. */
	onTyping?: (el: HTMLElement, font: number) => void;
	onTyped?: () => void;
}) {
	const id = useId();
	const px = field.h * pageHeight;
	// A label is what a tap beside the field goes through: the browser
	// itself then ticks it, or puts the cursor in it.
	const around = reach && !locked && (
		// biome-ignore lint/a11y/noLabelWithoutControl: the field has its own name; this is only its size for a finger
		// biome-ignore lint/a11y/useKeyWithClickEvents: the field itself has the keys
		<label
			htmlFor={id}
			className={s.fieldReach}
			style={at(reach)}
			aria-hidden="true"
			onClick={(e) => {
				if (field.kind !== "choice") return;
				// A label only puts the focus on a list; a tap should open it.
				const list = e.currentTarget.nextElementSibling;
				try {
					(list as HTMLSelectElement | null)?.showPicker?.();
				} catch {
					// The focus is on it: another tap opens it.
				}
			}}
		/>
	);
	const mark = (needed && !locked) || undefined;
	if (field.kind === "signature")
		return onSign ? (
			<button
				type="button"
				className={s.fieldSign}
				// A form can have one for each person who signs.
				aria-label={
					field.label ? `${t("Sign here")} · ${label}` : t("Sign here")
				}
				style={at(field)}
				onClick={onSign}
				data-needed={mark}
				data-testid="fill-sign-here"
			>
				<PenLine size={Math.max(10, Math.min(px * 0.5, 18))} />
				{px > 18 && <span>{t("Sign here")}</span>}
			</button>
		) : null;
	// As large as the file asks, or as fits the box, at any zoom.
	const written = field.size
		? field.size * pageHeight
		: field.multiline
			? Math.min(px * 0.62, pageHeight * 0.016)
			: px * 0.62;
	const font = Math.max(8, written);
	if (field.kind === "check" || field.kind === "radio") {
		const on = value === field.on;
		return (
			<>
				{around}
				<button
					id={id}
					type="button"
					role={field.kind === "check" ? "checkbox" : "radio"}
					tabIndex={tabIndex}
					aria-checked={on}
					aria-label={label}
					// (A radio button's group says it.)
					aria-required={
						(field.kind === "check" && field.required) || undefined
					}
					className={`${s.fieldBox} ${field.kind === "radio" ? s.fieldRadio : ""}`}
					style={at(field)}
					disabled={locked}
					onClick={() => {
						if (!on) onChange(field.on ?? null);
						else if (field.kind === "check" || field.canClear) onChange(null);
					}}
					data-needed={mark}
					data-testid="fill-field"
				>
					{on && (
						<Check
							size={Math.max(8, Math.min(px, field.w * pageHeight) * 0.8)}
							strokeWidth={3}
						/>
					)}
				</button>
			</>
		);
	}
	if (field.kind === "choice") {
		let off = "";
		while (field.initial === off || field.options?.some(([v]) => v === off))
			off += "-";
		return (
			<>
				{around}
				<select
					id={id}
					className={s.fieldText}
					style={{ ...at(field), fontSize: font }}
					value={value === null ? off : String(value)}
					aria-label={label}
					aria-required={field.required || undefined}
					disabled={locked}
					data-needed={mark}
					onChange={(e) =>
						onChange(e.target.value === off ? null : e.target.value)
					}
					data-testid="fill-field"
				>
					<option value={off} disabled={!field.canClear}>
						{value !== null && field.canClear ? t("Clear") : ""}
					</option>
					{typeof field.initial === "string" &&
						!field.options?.some(([v]) => v === field.initial) && (
							<option value={field.initial}>{field.initial}</option>
						)}
					{field.options?.map(([v, text]) => (
						<option key={v} value={v}>
							{text}
						</option>
					))}
				</select>
			</>
		);
	}
	const Tag = field.multiline ? "textarea" : "input";
	return (
		<>
			{around}
			<Tag
				id={id}
				className={s.fieldText}
				onFocus={(
					e: React.FocusEvent<HTMLInputElement | HTMLTextAreaElement>,
				) => !locked && onTyping?.(e.currentTarget, written)}
				onBlur={onTyped}
				style={{ ...at(field), fontSize: font }}
				value={String(value)}
				maxLength={field.maxLength}
				aria-label={label}
				aria-required={field.required || undefined}
				readOnly={locked}
				data-needed={mark}
				data-label={field.labelRight ? "right" : undefined}
				enterKeyHint={field.multiline ? undefined : "next"}
				onKeyDown={(e: React.KeyboardEvent<HTMLElement>) => {
					if (e.key !== "Enter" || field.multiline) return;
					if (e.nativeEvent.isComposing) return;
					e.preventDefault();
					nextField(e.currentTarget)?.focus();
				}}
				dir="auto"
				onChange={(
					e: React.ChangeEvent<HTMLInputElement | HTMLTextAreaElement>,
				) => onChange(e.target.value)}
				data-testid="fill-field"
			/>
		</>
	);
}

/** A mark on a page: dragged to move, by its corner to resize. */
function PlacedItem({
	item,
	canDrag,
	setMoving,
	label,
	caption,
	describedBy,
	pageWidth,
	pageHeight,
	ink,
	family,
	selected,
	editing,
	readable = false,
	onSelect,
	onEdit,
	onEdited,
	onChange,
	onText,
}: {
	item: Item;
	canDrag: boolean;
	setMoving: (id: string | null) => void;
	/** What it is, said aloud ("Signature", the words typed). */
	label: string;
	/** A digital signature's words under its picture. */
	caption?: string[];
	/** The keys that move it, said aloud. */
	describedBy: string;
	pageWidth: number;
	pageHeight: number;
	/** The colour of typed text and marks. */
	ink: string;
	/** The face its text is shown in (and saved in). */
	family: string;
	selected: boolean;
	editing: boolean;
	/** Typed at a size that reads (a phone): the mark itself may be
	 * smaller than that on the screen. */
	readable?: boolean;
	onSelect: () => void;
	onEdit: () => void;
	/** Typing is over (Enter or Esc in the text). */
	onEdited: () => void;
	/** `keys`: by the keyboard, a little at a time. */
	onChange: (change: Partial<Item>, keys?: boolean) => void;
	onText: (text: string) => void;
}) {
	const drag = useRef<{
		id: number;
		mode: "move" | "size";
		x: number;
		y: number;
		from: Item;
		/** Where it is now; null until it has moved. */
		to: Partial<Item> | null;
	} | null>(null);
	const tap = useRef<Press | null>(null);
	const input = useRef<HTMLTextAreaElement>(null);
	const self = useRef<HTMLDivElement>(null);
	const fixed = item.kind === "digital" && !!item.field;
	useEffect(() => {
		const el = input.current;
		if (!editing || !el) return;
		el.focus();
		// After the words that are there, to go on with them.
		el.setSelectionRange(el.value.length, el.value.length);
	}, [editing]);
	// Picked, it takes the keyboard, so the arrows move it at once.
	useEffect(() => {
		if (selected && !editing && !self.current?.contains(document.activeElement))
			self.current?.focus({ preventScroll: true });
	}, [selected, editing]);

	/** The arrows move it (Shift: further); + and - resize it, keeping
	 * its shape; Enter edits typed text. Delete and Escape are the
	 * editor's (they work on whatever is picked). */
	const onKey = (e: React.KeyboardEvent) => {
		if (fixed || editing || e.target !== e.currentTarget) return;
		const step = e.shiftKey ? 0.05 : 0.005;
		const by: Record<string, [number, number]> = {
			ArrowLeft: [-step, 0],
			ArrowRight: [step, 0],
			ArrowUp: [0, -step * (pageWidth / pageHeight)],
			ArrowDown: [0, step * (pageWidth / pageHeight)],
		};
		if (e.key in by) {
			const [du, dv] = by[e.key];
			onChange(
				{
					x: Math.min(1 - item.w, Math.max(0, item.x + du)),
					y: Math.min(1 - item.h, Math.max(0, item.y + dv)),
				},
				true,
			);
		} else if (["+", "=", "-", "_"].includes(e.key)) {
			const want = e.key === "+" || e.key === "=" ? 1.1 : 1 / 1.1;
			const grow = Math.max(
				0.02 / item.w,
				Math.min(want, (1 - item.x) / item.w, (1 - item.y) / item.h),
			);
			onChange({ w: item.w * grow, h: item.h * grow }, true);
		} else if (
			(e.key === "Enter" || e.key === "F2") &&
			(item.kind === "text" || item.kind === "date")
		)
			onEdit();
		else return;
		e.preventDefault();
	};

	const start = (mode: "move" | "size") => (e: React.PointerEvent) => {
		if (!canDrag || e.button !== 0) return;
		if (fixed) {
			e.stopPropagation();
			onSelect();
			return;
		}
		if (editing && mode === "move") return;
		e.stopPropagation();
		// One finger at a time moves it; a second one is the page's.
		if (drag.current || tap.current) return;
		// A finger on a mark not picked yet may be scrolling the page: it
		// is picked if the press ends as a tap, and only then can be dragged.
		if (e.pointerType === "touch" && !selected && mode === "move") {
			tap.current = {
				id: e.pointerId,
				x: e.clientX,
				y: e.clientY,
				at: e.timeStamp,
			};
			return;
		}
		e.preventDefault();
		try {
			e.currentTarget.setPointerCapture(e.pointerId);
		} catch {
			return;
		}
		drag.current = {
			id: e.pointerId,
			mode,
			x: e.clientX,
			y: e.clientY,
			from: item,
			to: null,
		};
		setMoving(item.id);
		onSelect();
	};
	useEffect(
		() => () => {
			if (drag.current) setMoving(null);
		},
		[setMoving],
	);
	// Two fingers zoom the page: what the first had begun to move goes
	// back to where it was.
	useEffect(() => {
		if (!selected) return;
		const second = (e: TouchEvent) => {
			if (e.touches.length < 2 || !drag.current) return;
			drag.current = null;
			setMoving(null);
			show("", 1);
		};
		document.addEventListener("touchstart", second, {
			capture: true,
			passive: true,
		});
		return () =>
			document.removeEventListener("touchstart", second, { capture: true });
	}, [selected, setMoving]);

	/** While it is dragged only this element moves, by its transform: the
	 * pages and their fields are not drawn again until it is let go. */
	const show = (transform: string, scale: number) => {
		const el = self.current;
		if (!el) return;
		// Its entrance, if still running, would hold it in place.
		if (transform) el.style.animation = "none";
		el.style.transform = transform;
		el.style.setProperty("--scale", String(scale));
	};
	/** Let go: where it is becomes its place. */
	const drop = () => {
		const to = drag.current?.to;
		drag.current = null;
		setMoving(null);
		if (to) onChange(to);
	};
	// The place kept and the transform change in one paint.
	// biome-ignore lint/correctness/useExhaustiveDependencies: when its place has changed
	useLayoutEffect(() => {
		if (!drag.current) show("", 1);
	}, [item.x, item.y, item.w, item.h]);
	const move = (e: React.PointerEvent) => {
		const d = drag.current;
		if (!d || d.id !== e.pointerId) return;
		const du = (e.clientX - d.x) / pageWidth;
		const dv = (e.clientY - d.y) / pageHeight;
		if (!d.to && Math.hypot(e.clientX - d.x, e.clientY - d.y) < 3) return;
		const f = d.from;
		if (d.mode === "move") {
			const x = Math.min(1 - f.w, Math.max(0, f.x + du));
			const y = Math.min(1 - f.h, Math.max(0, f.y + dv));
			d.to = { x, y };
			show(
				`translate(${(x - f.x) * pageWidth}px, ${(y - f.y) * pageHeight}px)`,
				1,
			);
		} else {
			// Larger or smaller, keeping its shape.
			const grow = Math.max(
				0.2,
				Math.min((f.w + du) / f.w, (1 - f.x) / f.w, (1 - f.y) / f.h),
			);
			d.to = { w: f.w * grow, h: f.h * grow };
			show(`scale(${grow})`, grow);
		}
	};
	const end = (e: React.PointerEvent) => {
		const pressed = tap.current;
		if (pressed) {
			if (pressed.id !== e.pointerId) return;
			tap.current = null;
			if (e.type === "pointerup" && isTap(pressed, e)) onSelect();
			return;
		}
		const d = drag.current;
		if (!d || d.id !== e.pointerId) return;
		if (e.type !== "pointerup") {
			drag.current = null;
			setMoving(null);
			show("", 1);
			return;
		}
		drop();
		// A tap on placed text edits it.
		if (
			d &&
			!d.to &&
			d.mode === "move" &&
			(item.kind === "text" || item.kind === "date")
		)
			onEdit();
	};

	const rows = item.lines?.length ?? 1;
	const fontPx = (item.h * pageHeight) / 1.2 / rows;
	// Text too small to read as it is typed grows while it is typed.
	const enlarged = readable && fontPx < READABLE;
	// As wide as the words typed until that is the page or the screen, and
	// from there as tall as they need: every word stays in view.
	// biome-ignore lint/correctness/useExhaustiveDependencies: again as the words change
	useLayoutEffect(() => {
		const el = input.current;
		if (!el || !enlarged) return;
		const screen =
			el.closest<HTMLElement>("[data-page]")?.parentElement?.parentElement;
		const most = Math.min(pageWidth, screen?.clientWidth || pageWidth) - 16;
		el.style.marginInlineStart = "";
		el.style.whiteSpace = "pre";
		el.style.width = "0";
		// The space at the end of the box is not counted.
		const words = el.scrollWidth + 12;
		el.style.whiteSpace = "";
		const wide = Math.min(most, Math.max(item.w * pageWidth, words, 90));
		el.style.width = `${wide}px`;
		el.style.height = "0";
		el.style.height = `${el.scrollHeight}px`;
		// Moved in from the page's far edge, not run past it.
		const over = item.x * pageWidth + wide - (pageWidth - 8);
		el.style.left = `${-Math.max(0, over)}px`;
		el.scrollLeft = 0;
	}, [enlarged, editing, item.text, item.x, item.w, pageWidth]);
	return (
		<div
			ref={self}
			className={s.item}
			style={{ ...at(item), cursor: fixed ? "default" : undefined }}
			data-selected={selected ? "" : undefined}
			data-kind={item.kind}
			// biome-ignore lint/a11y/useSemanticElements: a mark on the page, not a form group
			role="group"
			// biome-ignore lint/a11y/noNoninteractiveTabindex: a mark is moved and sized from the keyboard
			tabIndex={0}
			aria-label={label}
			aria-describedby={fixed ? undefined : describedBy}
			onFocus={(e) => {
				if (e.target === e.currentTarget && !selected) onSelect();
			}}
			onKeyDown={onKey}
			onPointerDown={start("move")}
			onPointerMove={move}
			onPointerUp={end}
			onPointerCancel={end}
			onLostPointerCapture={end}
			data-testid="fill-item"
			data-item={item.id}
		>
			{item.kind === "digital" ? (
				<>
					{/* Picked, it has its remove button there instead. */}
					{!selected && (
						<span className={s.digitalBadge} aria-hidden="true">
							<FileKey size={12} />
							{t("Digital ID")}
						</span>
					)}
					<span
						className={s.digitalMark}
						style={
							{
								// Two lines in the share of the box under the picture.
								"--caption": `${Math.max(4, ((item.h * pageHeight * (1 - PICTURE_SHARE)) / 2) * 0.72)}px`,
								color: ink,
							} as CSSProperties
						}
					>
						<img src={item.src} alt={t("Your signature")} draggable={false} />
						<span
							className={s.digitalCaption}
							data-testid="fill-digital-caption"
						>
							{caption?.map((line) => (
								<span key={line}>{line}</span>
							))}
						</span>
					</span>
				</>
			) : item.src ? (
				<img
					src={item.src}
					alt={item.kind === "stamp" ? t("Stamp") : t("Your signature")}
					draggable={false}
				/>
			) : item.kind === "check" || item.kind === "cross" ? (
				item.kind === "check" ? (
					<Check width="100%" height="100%" strokeWidth={3} color={ink} />
				) : (
					<X width="100%" height="100%" strokeWidth={3} color={ink} />
				)
			) : editing ? (
				<textarea
					ref={input}
					rows={1}
					className={`${s.itemInput} ${enlarged ? s.itemInputLarge : ""}`}
					style={{
						fontSize: enlarged ? READABLE : fontPx,
						color: ink,
						fontFamily: family,
					}}
					value={item.text ?? ""}
					dir="auto"
					aria-label={item.kind === "date" ? t("Date") : t("Text")}
					placeholder={t("Type here")}
					onChange={(e) => onText(e.target.value)}
					onKeyDown={(e) => {
						if (e.key !== "Enter" && e.key !== "Escape") return;
						e.preventDefault();
						e.stopPropagation();
						// Typing is over; the mark keeps the keyboard, to be moved
						// on with the arrows.
						self.current?.focus({ preventScroll: true });
						onEdited();
					}}
					onPointerDown={(e) => e.stopPropagation()}
					data-testid="fill-item-text"
				/>
			) : (
				<span
					className={s.itemText}
					style={{ fontSize: fontPx, color: ink, fontFamily: family }}
					dir="auto"
				>
					{rows > 1 ? item.lines?.join("\n") : item.text || t("Type here")}
				</span>
			)}
			{selected && !fixed && (
				<span
					className={s.itemSize}
					// Off the mark's corner, so it hides nothing of it; at the
					// page's edge it stays under the mark.
					style={
						{
							"--out": `${Math.min(11, (1 - item.x - item.w) * pageWidth - 9)}px`,
						} as CSSProperties
					}
					onPointerDown={start("size")}
					onPointerMove={move}
					onPointerUp={end}
					aria-hidden="true"
					data-testid="fill-item-size"
				/>
			)}
		</div>
	);
}
