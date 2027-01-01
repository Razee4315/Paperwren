import { type SavedFile, backend, formatBytes } from "@/lib/backend";
import { pageNumberIn } from "@/lib/digits";
import { contentKeyAsync, fileSample } from "@/lib/docMarks";
import { unreadNote } from "@/lib/errors";
import { copyName, splitName } from "@/lib/fileName";
import { msg, t, tn } from "@/lib/i18n";
import { drawPage } from "@/lib/pagePicture";
import { parsePages, plainDigits } from "@/lib/pageRange";
import type { Fitted, SizeLimit } from "@/lib/pdfCompress";
import { openPdf } from "@/lib/pdfEngine";
import type {
	MarkSize,
	NumberSpot,
	PAPER,
	PagePick,
	PaperTurn,
} from "@/lib/pdfTools";
import { sniffFormat } from "@/lib/sniff";
import type { OpenRequest } from "@/lib/types";
import { useHiddenDetails } from "@/screens/files/FileActions";
import {
	LeaveScope,
	askLeave,
	screenScope,
	useLeaveGuard,
} from "@/state/leave";
import { useBackClose, useNavActions, useNavScreens } from "@/state/navigation";
import { Button, Dialog, IconButton, ownsKeys, toast } from "@/ui";
import {
	ArrowLeft,
	ArrowRight,
	Camera,
	Check,
	Images,
	Redo2,
	RotateCcw,
	RotateCw,
	ShieldCheck,
	Signature,
	Sparkles,
	Trash2,
	Undo2,
} from "lucide-react";
import type { PDFDocumentProxy } from "pdfjs-dist";
import {
	type RefObject,
	Suspense,
	lazy,
	memo,
	useCallback,
	useContext,
	useEffect,
	useId,
	useLayoutEffect,
	useRef,
	useState,
} from "react";
import { SearchField } from "../home/ListTools";
import { useDocMarks } from "../viewer/useDocMarks";
import { ExportSummary, pageOrder } from "./ExportSummary";
import s from "./Tools.module.css";
import {
	Choice,
	CopyNote,
	FileList,
	FilePicked,
	Go,
	PageThumb,
	SavedCard,
	SignedNote,
	type ToolFile,
	usePdf,
	useRun,
	useToolFiles,
} from "./kit";
import { drawPages, recodePicture } from "./pdfFiles";
import { type ReadSource, bytesSource, pdfSource } from "./readSource";
import { announceSaved, useAnnounceSaved, useKeepSaved } from "./saved";
import { ALSO, type Findable, TOOLS, type ToolId, findTools } from "./toolList";

const FillSign = lazy(() =>
	import("./FillSign").then((m) => ({ default: m.FillSign })),
);
const MarkUp = lazy(() =>
	import("./MarkUp").then((m) => ({ default: m.MarkUp })),
);
const ReadText = lazy(() =>
	import("./ReadText").then((m) => ({ default: m.ReadText })),
);
const ScanTool = lazy(() =>
	import("./scan/ScanTool").then((m) => ({ default: m.ScanTool })),
);

export type { ToolId };

const PDF = "application/pdf";

/** Pure UI helpers kept local so opening the Tools hub does not eagerly
 * evaluate the PDF manipulation modules. */
const MARK_COLORS = {
	grey: "#5f6368",
	red: "#c0392b",
	blue: "#2a5aa8",
} as const;

function standardText(text: string): boolean {
	return /^[ -~\u00a0-\u00ff–—‘’“”•…€]*$/.test(text);
}

function PageSummary({
	pages,
	total = 0,
}: {
	pages: number[] | null | undefined;
	total?: number;
}) {
	const count = pages === undefined ? total : (pages?.length ?? 0);
	if (!count) return null;
	return (
		<p className={s.hint} aria-live="polite" data-testid="tool-page-summary">
			{tn(count, "{n} page", "{n} pages")} ·{" "}
			<bdi dir="ltr">
				{pages ? pageOrder(pages) : total === 1 ? "1" : `1–${total}`}
			</bdi>
		</p>
	);
}

// ZIP members with repeated page numbers must have distinct names.
function memberNames(stem: string, extension: string) {
	const seen = new Map<number, number>();
	return (page: number) => {
		const next = (seen.get(page) ?? 0) + 1;
		seen.set(page, next);
		const suffix = next === 1 ? "" : ` (${next})`;
		return `${stem} - ${t("page {n}", { n: page + 1 })}${suffix}.${extension}`;
	};
}

/** The first page asked for that the document does not have. */
function pageBeyond(text: string, count: number): number | null {
	for (const [digits] of plainDigits(text).matchAll(/\d+/g))
		if (Number(digits) > count) return Number(digits);
	return null;
}

/** What is wrong with the pages typed, and what would be right. */
function rangeMessage(text: string, count: number): string {
	const beyond = pageBeyond(text, count);
	const has = tn(
		count,
		"The document has {n} page",
		"The document has {n} pages",
	);
	return beyond
		? `${t("There is no page {n}.", { n: beyond })} ${has}.`
		: `${t("For example 1-3, 5")}. ${has}.`;
}

function sizeLimit(n: number, unit: "kb" | "mb"): SizeLimit {
	return unit === "kb"
		? { aim: Math.round(n * 1000), most: Math.round(n * 1024) }
		: { aim: Math.round(n * 1e6), most: Math.round(n * 1024 * 1024) };
}

function parseSize(text: string, unit: "kb" | "mb"): SizeLimit | null {
	const plain = text
		.trim()
		.replace(/[\u0660-\u0669]/g, (d) => String(d.charCodeAt(0) - 0x660))
		.replace(/[\u06f0-\u06f9]/g, (d) => String(d.charCodeAt(0) - 0x6f0))
		.replace(/[,\u066b]/, ".");
	if (!/^\d{1,6}(\.\d{1,3})?$/.test(plain)) return null;
	const n = Number(plain);
	if (unit === "kb" ? n < 1 : n < 0.001) return null;
	return sizeLimit(n, unit);
}

const GROUPS = [
	{ title: msg("Arrange your pages"), ids: ["merge", "organize", "extract"] },
	{
		title: msg("Convert your files"),
		ids: ["ocr", "compress", "images", "pictures"],
	},
	{
		title: msg("Add the finishing touches"),
		ids: ["markup", "numbers", "watermark", "protect", "unlock"],
	},
];

/** Not for a scan: its own three steps are on the screen. */
const GUIDANCE: Partial<Record<ToolId, string>> = {
	sign: msg(
		"Choose your PDF, add your details and signature, then save a copy.",
	),
	markup: msg(
		"Choose a PDF, write on it or highlight its words, then save a copy.",
	),
	blackout: msg(
		"Choose a PDF, drag a box over what to hide, then save a copy.",
	),
	compress: msg(
		"Choose a PDF, then choose a size or keep the original pictures.",
	),
	ocr: msg(
		"Choose a PDF or a picture. You'll watch it being read, and its text will appear on the screen.",
	),
	merge: msg(
		"Add two or more PDFs or pictures. Arrange them from top to bottom, then save them as one file.",
	),
	organize: msg(
		"Choose a PDF, select the pages you want to change, then save a copy.",
	),
	extract: msg("Choose a PDF and enter the page numbers you want to keep."),
	images: msg(
		"Add your pictures in the order you want them to appear in the PDF.",
	),
	pictures: msg(
		"Choose a PDF to save its pages as pictures, together in a ZIP file.",
	),
	numbers: msg(
		"Choose a PDF, then choose where and how the page numbers appear.",
	),
	watermark: msg(
		"Choose a PDF and enter a word, such as DRAFT, to put across every page.",
	),
	protect: msg("Choose a PDF and set a password for the new copy."),
	unlock: msg(
		"Choose a locked PDF and enter its current password to save an unlocked copy.",
	),
};

/** What scrolls the tools: the screen's own box on a phone, the page in a
 * desktop window. */
const scrollerOf = (main: HTMLElement | null) =>
	main && main.scrollHeight > main.clientHeight
		? main
		: document.scrollingElement;

/**
 * The tools people otherwise find a website or another app for, on the
 * device: fill in and sign a form, put PDFs together and apart, turn
 * pictures into a PDF and back, number pages, mark them, lock and
 * unlock them. Each one makes a new file the reader saves where they
 * like; nothing leaves the device and the files picked stay as they are.
 */
export function ToolsScreen({
	start,
	file,
	onOpen,
}: {
	/** Open straight into one tool... */
	start?: ToolId;
	/** ...with this file in it. */
	file?: OpenRequest;
	onOpen: (request: OpenRequest) => void;
}) {
	const { back, push } = useNavActions();
	const [tool, setTool] = useState<ToolId | null>(start ?? null);
	const [query, setQuery] = useState("");
	const found = findTools<Findable>([...TOOLS, ...ALSO], query);
	// With its file in, a tool no longer says what to choose: the room is
	// for its settings and its button.
	const [picked, setPicked] = useState(!!file);
	const hidden = useHiddenDetails();
	const pick = (id: string) => {
		if (id === "notes") push({ kind: "notes" });
		else if (id === "hidden") hidden.pick();
		else if (id === "print")
			backend
				.pickFile()
				.then((request) => request && onOpen(request))
				.catch(() => toast(t("Couldn't show your files. Please try again.")));
		else pickTool(id as ToolId);
	};
	// Back from a tool opened from the list returns to the list, once
	// what the tool holds unsaved has been asked about.
	const scope = useContext(LeaveScope);
	const toList = () => askLeave([scope], () => setTool(null));
	useBackClose("tool", !!tool && !start, toList);
	const shown = TOOLS.find((x) => x.id === tool);
	const heading = useRef<HTMLHeadingElement>(null);
	const previousTool = useRef(tool);
	// The list and the tools share one scroller. A tool picked from low in
	// the list opens at its top, where the file is chosen, and the list
	// comes back where it was left.
	const scroller = useRef<HTMLElement>(null);
	const listTop = useRef(0);
	const pickTool = (id: ToolId) => {
		listTop.current = scrollerOf(scroller.current)?.scrollTop ?? 0;
		setTool(id);
	};
	useLayoutEffect(() => {
		if (previousTool.current === tool) return;
		const box = scrollerOf(scroller.current);
		if (box) box.scrollTop = tool ? 0 : listTop.current;
	}, [tool]);
	useEffect(() => {
		if (previousTool.current === tool) return;
		if (tool) heading.current?.focus();
		else
			document
				.querySelector<HTMLButtonElement>(
					`[data-testid="tool-${previousTool.current}"]`,
				)
				?.focus();
		previousTool.current = tool;
	}, [tool]);
	const card = (x: Findable, featured = false) => (
		<button
			key={x.id}
			type="button"
			className={featured ? s.featured : s.toolCard}
			onClick={() => pick(x.id)}
			data-testid={`tool-${x.id}`}
		>
			<span className={s.toolIcon}>{x.icon}</span>
			<span className={s.toolText}>
				{featured && (
					<span className={s.eyebrow}>
						{x.id === "scan" ? t("Paper to PDF") : t("Forms made simple")}
					</span>
				)}
				<strong>{t(x.title)}</strong>
				<span>{t(x.hint)}</span>
				{featured && (
					<span className={s.featuredAction}>
						{t("Get started")} <ArrowRight size={16} className="pw-flip" />
					</span>
				)}
			</span>
			{featured ? (
				<span
					className={s.paperArt}
					data-art={x.id === "scan" ? "scan" : undefined}
					aria-hidden="true"
				>
					<span />
					<span />
					{x.id === "scan" ? <Camera size={26} /> : <Signature size={28} />}
					{x.id === "scan" ? <Sparkles size={18} /> : <Check size={18} />}
				</span>
			) : (
				<ArrowRight className={`${s.cardArrow} pw-flip`} size={18} />
			)}
		</button>
	);

	return (
		<div className={s.screen} data-testid="tools">
			{hidden.dialog}
			<header className={s.screenBar} data-tauri-drag-region="deep">
				<IconButton
					label={t("Back")}
					onClick={() => (tool && !start ? toList() : back())}
					data-testid="tools-back"
				>
					<ArrowLeft size={22} className="pw-flip" />
				</IconButton>
				<h1 ref={heading} tabIndex={-1} className={s.screenTitle}>
					{shown ? t(shown.title) : t("Tools")}
				</h1>
			</header>
			<main ref={scroller} className={s.screenScroll}>
				<div className={`${s.column} ${tool ? s.workspace : ""}`}>
					{!tool && (
						<>
							<div className={s.intro}>
								<h2 className="visually-hidden">
									{t("What would you like to do?")}
								</h2>
								<div className={s.toolSearch}>
									<SearchField
										value={query}
										onChange={setQuery}
										placeholder={t("What would you like to do?")}
										label={t("What would you like to do?")}
										testId="tools-search"
									/>
								</div>
								<span className={s.privacy}>
									<ShieldCheck size={18} />
									{t("Private. On your device.")}
								</span>
							</div>
							{query.trim() ? (
								found.length ? (
									<div className={s.toolList} data-testid="tools-found">
										{found.map((x) => card(x))}
									</div>
								) : (
									<p className={s.nothing} data-testid="tools-none">
										{t("Nothing matches “{query}”.", { query: query.trim() })}
									</p>
								)
							) : (
								<>
									<div className={s.featuredRow}>
										{card(TOOLS[0], true)}
										{card(TOOLS[1], true)}
									</div>
									{GROUPS.map((group) => (
										<section
											className={s.toolGroup}
											key={group.title}
											aria-label={t(group.title)}
										>
											<h3>{t(group.title)}</h3>
											<div className={s.toolList}>
												{TOOLS.filter((x) => group.ids.includes(x.id)).map(
													(x) => card(x),
												)}
											</div>
										</section>
									))}
								</>
							)}
							<p className={s.safetyNote}>
								<ShieldCheck size={16} />
								{t(
									"Everything happens on this device. The files you pick stay as they are: each tool saves a new one.",
								)}
							</p>
						</>
					)}
					{tool && shown && !picked && (
						<div className={s.taskIntro}>
							<span className={s.toolIcon}>{shown.icon}</span>
							<div>
								<h2>{t(shown.hint)}</h2>
								{GUIDANCE[tool] && <p>{t(GUIDANCE[tool])}</p>}
							</div>
						</div>
					)}
					<FilePicked.Provider value={setPicked}>
						<div className={tool ? s.taskPanel : undefined}>
							{tool === "sign" && <SignTool file={file} onOpen={onOpen} />}
							{tool === "scan" && (
								<Suspense fallback={null}>
									<ScanTool file={file} onOpen={onOpen} />
								</Suspense>
							)}
							{(tool === "markup" || tool === "blackout") && (
								<MarkUpTool
									file={file}
									onOpen={onOpen}
									start={tool === "blackout" ? tool : undefined}
								/>
							)}
							{tool === "compress" && (
								<CompressTool file={file} onOpen={onOpen} />
							)}
							{tool === "ocr" && <ReadTool file={file} onOpen={onOpen} />}
							{tool === "merge" && <MergeTool file={file} onOpen={onOpen} />}
							{tool === "organize" && (
								<OrganizeTool file={file} onOpen={onOpen} />
							)}
							{tool === "extract" && (
								<ExtractTool file={file} onOpen={onOpen} />
							)}
							{tool === "images" && <ImagesTool file={file} onOpen={onOpen} />}
							{tool === "pictures" && (
								<PicturesTool file={file} onOpen={onOpen} />
							)}
							{tool === "numbers" && (
								<NumbersTool file={file} onOpen={onOpen} />
							)}
							{tool === "watermark" && (
								<WatermarkTool file={file} onOpen={onOpen} />
							)}
							{tool === "protect" && (
								<ProtectTool file={file} onOpen={onOpen} />
							)}
							{tool === "unlock" && <UnlockTool file={file} onOpen={onOpen} />}
						</div>
					</FilePicked.Provider>
					{tool && (
						<p className={s.safetyNote}>
							<ShieldCheck size={16} />
							{t("Your original files stay unchanged.")}
						</p>
					)}
				</div>
			</main>
		</div>
	);
}

interface ToolProps {
	file?: OpenRequest;
	onOpen: (request: OpenRequest) => void;
}

/** `copy` is false for a tool whose result is not a copy of the PDF
 * (pictures of its pages), or that is about its password itself.
 * `rewrites` is false where no new PDF is written (pictures of its
 * pages), or where the editor says it when saving (Fill & sign, Mark
 * up); every other copy breaks a digital signature. */
function OnePdf({
	kit,
	copy = true,
	rewrites = true,
	disabled = false,
	onRemove,
	left,
}: {
	kit: ReturnType<typeof useToolFiles>;
	copy?: boolean;
	rewrites?: boolean;
	disabled?: boolean;
	onRemove?: (key: number) => void;
	left?: number;
}) {
	return (
		<>
			<FileList
				kit={kit}
				several={false}
				addLabel={t("Choose a PDF")}
				disabled={disabled}
				onRemove={onRemove}
				left={left}
			/>
			{kit.dialog}
			{rewrites && (
				<SignedNote names={kit.signedNames} checking={kit.checkingSignatures} />
			)}
			{copy && <CopyNote files={kit.files} />}
		</>
	);
}

/** The copy an editor saved, and the file it was made from. */
type Saved = { file: SavedFile; size: number; of: number };

/** What a file contains (docMarks), to find what was kept for it: null
 * for one opened with a password, undefined while it is worked out. */
function useContentKey(picked: ToolFile | undefined) {
	const [found, setFound] = useState<{ of: number; key: string | null }>();
	useEffect(() => {
		if (!picked) return;
		let alive = true;
		const show = (key: string | null) =>
			alive && setFound({ of: picked.key, key });
		if (picked.password) show(null);
		else contentKeyAsync(fileSample(picked.bytes)).then(show, () => show(null));
		return () => {
			alive = false;
		};
	}, [picked]);
	return found && found.of === picked?.key ? found.key : undefined;
}

function SignTool({ file, onOpen }: ToolProps) {
	const kit = useToolFiles("pdf", file);
	const doc = usePdf(kit.files[0]);
	const docKey = useContentKey(kit.files[0]);
	const announce = useAnnounceSaved(onOpen);
	const [open, setOpen] = useState(false);
	const [saved, setSaved] = useState<Saved | null>(null);
	const keepSaved = useKeepSaved();
	const picked = kit.files[0];
	const done = !!saved && saved.of === picked?.key;
	useEffect(() => {
		void import("./FillSign");
	}, []);
	useOpenOnPick(!!doc, picked?.key, setOpen);
	return (
		<>
			<OnePdf kit={kit} rewrites={false} />
			<div className={s.signGuide}>
				{doc && (
					<div className={s.previewPage}>
						<PageThumb doc={doc} page={0} width={100} />
						<span>{t("Page {n}", { n: 1 })}</span>
					</div>
				)}
				<div>
					<h3>{t("How it works")}</h3>
					<ol className={s.steps}>
						<li data-current={!picked || undefined}>
							<span>{picked ? <Check size={13} /> : 1}</span>
							{t("Choose a PDF")}
						</li>
						<li data-current={(!!picked && !done) || undefined}>
							<span>{done ? <Check size={13} /> : 2}</span>
							{t("Add text, dates or your signature")}
						</li>
						<li>
							<span>{done ? <Check size={13} /> : 3}</span>
							{t("Save a copy")}
						</li>
					</ol>
				</div>
			</div>
			{done && (
				<SavedCard saved={saved.file} size={saved.size} onOpen={onOpen} />
			)}
			{picked && (
				<Go
					label={picked && !doc ? t("Opening…") : t("Fill & sign")}
					disabled={!doc}
					running={false}
					onClick={() => setOpen(true)}
				/>
			)}
			{open && doc && picked && (
				<Suspense fallback={null}>
					<FillSign
						doc={doc}
						docKey={docKey}
						fileSize={picked.bytes.length}
						source={picked.reopen}
						name={picked.name}
						password={picked.password}
						signed={kit.signedNames.length > 0}
						checkingSignatures={kit.checkingSignatures}
						protection={picked.protection}
						onClose={() => setOpen(false)}
						onSaved={(saved, size, at) => {
							if (!at) return announce(saved, size);
							// Said on the card, which stays: not over it as well.
							setSaved({ file: saved, size: size ?? 0, of: picked.key });
							keepSaved(saved, size ?? 0);
						}}
					/>
				</Suspense>
			)}
		</>
	);
}

/** A PDF chosen goes straight to its pages, once. Back from them, the
 * button opens them again. */
function useOpenOnPick(
	ready: boolean,
	key: number | undefined,
	open: (on: boolean) => void,
) {
	const opened = useRef<number | undefined>(undefined);
	useEffect(() => {
		if (!ready || !key || opened.current === key) return;
		opened.current = key;
		open(true);
	}, [ready, key, open]);
}

function MarkUpTool({
	file,
	onOpen,
	start,
}: ToolProps & { start?: "blackout" }) {
	const kit = useToolFiles("pdf", file);
	const doc = usePdf(kit.files[0]);
	const [open, setOpen] = useState(false);
	const [saved, setSaved] = useState<Saved | null>(null);
	const keepSaved = useKeepSaved();
	const picked = kit.files[0];
	const done = !!saved && saved.of === picked?.key;
	useEffect(() => {
		void import("./MarkUp");
	}, []);
	const [key, setKey] = useState<string | null>(null);
	useEffect(() => {
		if (!picked) {
			setKey(null);
			return;
		}
		let alive = true;
		setKey(null);
		contentKeyAsync(fileSample(picked.bytes))
			.then((k) => alive && setKey(k))
			.catch(() => {});
		return () => {
			alive = false;
		};
	}, [picked]);
	useOpenOnPick(!!doc, picked?.key, setOpen);
	const store = useDocMarks(key, picked?.name ?? "", !picked?.password);
	return (
		<>
			<OnePdf kit={kit} rewrites={false} />
			{done && (
				<SavedCard saved={saved.file} size={saved.size} onOpen={onOpen} />
			)}
			{picked && (
				<Go
					label={!doc ? t("Opening…") : start ? t("Black out") : t("Mark up")}
					disabled={!doc}
					running={false}
					onClick={() => setOpen(true)}
				/>
			)}
			{open && doc && picked && (
				<Suspense fallback={null}>
					<MarkUp
						doc={doc}
						source={picked.reopen}
						name={picked.name}
						password={picked.password}
						store={store}
						start={start}
						signed={kit.signedNames.length > 0}
						checkingSignatures={kit.checkingSignatures}
						protection={picked.protection}
						onClose={() => setOpen(false)}
						onSaved={(saved, size, leaving) => {
							if (leaving) announceSaved(saved, onOpen, size);
							// Said on the card, which stays: not over it as well.
							setSaved({ file: saved, size: size ?? 0, of: picked.key });
							keepSaved(saved, size ?? 0);
						}}
					/>
				</Suspense>
			)}
		</>
	);
}

/** How far each choice goes: the longest side a picture may keep, and
 * its JPEG quality. */
const SQUEEZE = {
	light: { side: 2200, quality: 0.8 },
	balanced: { side: 1600, quality: 0.68 },
	small: { side: 1100, quality: 0.5 },
} as const;

/** Sizes upload forms often ask a PDF to be under. */
const LIMITS = {
	"200k": [200, "kb"],
	"500k": [500, "kb"],
	"1m": [1, "mb"],
	"2m": [2, "mb"],
} as const;

/** A size as a limit is said: "200 KB", "1.5 MB". */
const limitLabel = (n: number, unit: "kb" | "mb") =>
	unit === "kb" ? t("{n} KB", { n }) : t("{n} MB", { n });

/** How the copy is made: a level, a size to fit under, or no picture
 * changed at all. */
type Squeeze =
	| keyof typeof SQUEEZE
	| keyof typeof LIMITS
	| "typed"
	| "lossless";

/** How much smaller, as said after each way. */
function downTo(was: number, now: number) {
	return t("{was} down to {now}, {n}% smaller", {
		was: formatBytes(was),
		now: formatBytes(now),
		// Never "100%": the copy still has something in it.
		n: Math.min(99, Math.round((1 - now / was) * 100)),
	});
}

const ALREADY_SMALL = msg(
	"This PDF is already about as small as it can be, so no copy was made.",
);

function CompressTool({ file, onOpen }: ToolProps) {
	const kit = useToolFiles("pdf", file);
	const { running, run, feedback } = useRun(onOpen, undefined, kit.files);
	const [way, setWay] = useState<Squeeze>("balanced");
	const [typed, setTyped] = useState("");
	const [unit, setUnit] = useState<"kb" | "mb">("kb");
	const [grey, setGrey] = useState(false);
	const [outcome, setOutcome] = useState("");
	const [progress, setProgress] = useState("");
	/** The smallest copy with its text kept, when that is still over the
	 * size aimed for: pages as pictures are offered instead. */
	const [tooBig, setTooBig] = useState<{
		smallest: number;
		limit: SizeLimit;
		/** The file it was found for. */
		of: number;
	} | null>(null);
	const picked = kit.files[0];
	useEffect(() => {
		// These numbers describe only the selected file.
		void picked?.key;
		setOutcome("");
		setProgress("");
		setTooBig(null);
		// A size chosen for another file may be above what this one has.
		setWay((now) => (now in LIMITS ? "balanced" : now));
	}, [picked?.key]);
	const choose = (next: Squeeze) => {
		setWay(next);
		setOutcome("");
		setTooBig(null);
	};
	const preset = way in LIMITS ? LIMITS[way as keyof typeof LIMITS] : null;
	const limit =
		way === "typed"
			? parseSize(typed, unit)
			: preset && sizeLimit(preset[0], preset[1]);
	// The size as chosen, to say it back.
	const limitUnit = way === "typed" ? unit : (preset?.[1] ?? "kb");
	const limitText = limit
		? limitLabel(limit.aim / (limitUnit === "kb" ? 1e3 : 1e6), limitUnit)
		: "";
	// Only sizes below the one it has: the others would make no copy.
	const sizes = Object.entries(LIMITS)
		.filter(([, [n, u]]) => {
			const aim = sizeLimit(n, u)?.aim ?? 0;
			return !picked || aim < picked.bytes.length;
		})
		.map(([id, [n, u]]): [Squeeze, string] => [
			id as Squeeze,
			limitLabel(n, u),
		]);
	const level = (way in SQUEEZE ? way : null) as keyof typeof SQUEEZE | null;

	const compress = async () => {
		setOutcome("");
		setTooBig(null);
		const was = picked.bytes.length;
		const copy = (bytes: Uint8Array) => ({
			name: copyName(picked.name, t("compressed")),
			bytes,
			mime: PDF,
		});
		if (way === "lossless") {
			const { losslessPdf } = await import("@/lib/pdfLossless");
			const bytes = await losslessPdf(picked.bytes, {
				password: picked.password,
			});
			const saved = Math.round((1 - bytes.length / was) * 100);
			if (bytes.length >= was * 0.97) {
				setOutcome(
					saved >= 1
						? t(
								"Without changing a picture this PDF gets only {n}% smaller, so no copy was made.",
								{ n: saved },
							)
						: t(ALREADY_SMALL),
				);
				return null;
			}
			setOutcome(
				`${downTo(was, bytes.length)}\n${t("No picture was changed.")}`,
			);
			return copy(bytes);
		}
		if (limit) {
			const { compressToSize, pictureSetting } = await import(
				"@/lib/pdfCompress"
			);
			const fitted = await compressToSize(
				picked.bytes,
				limit,
				(at) => (picture) => recodePicture(picture, pictureSetting(at)),
				{
					password: picked.password,
					onTry: (n, most) =>
						setProgress(
							t("Trying settings, {n} of up to {total}…", { n, total: most }),
						),
				},
			);
			if (fitted.kind === "fits") {
				setOutcome(
					t("This PDF is already under {size}, so no copy was made.", {
						size: limitText,
					}),
				);
				return null;
			}
			if (fitted.kind === "too big") {
				setTooBig({ smallest: fitted.smallest, limit, of: picked.key });
				return null;
			}
			setOutcome(downTo(was, fitted.bytes.length));
			return copy(fitted.bytes);
		}
		if (!level) return null;
		const { compressPdf } = await import("@/lib/pdfTools");
		const bytes = await compressPdf(
			picked.bytes,
			(picture) => recodePicture(picture, SQUEEZE[level]),
			{ password: picked.password },
		);
		if (bytes.length >= was * 0.97) {
			setOutcome(t(ALREADY_SMALL));
			return null;
		}
		setOutcome(downTo(was, bytes.length));
		return copy(bytes);
	};

	const asPictures = async () => {
		if (!tooBig || tooBig.of !== picked.key) return null;
		const was = picked.bytes.length;
		setOutcome("");
		const { pageSetting, picturesToSize } = await import("@/lib/pdfCompress");
		const doc = await openPdf(picked.bytes, picked.password);
		let fitted: Fitted;
		try {
			let attempt = { n: 1, most: 1 };
			fitted = await picturesToSize(
				tooBig.limit,
				(at) =>
					drawPages(doc, { ...pageSetting(at), grey }, (page, pages) =>
						setProgress(
							t("Drawing page {page} of {pages}, try {n} of up to {total}…", {
								page,
								pages,
								n: attempt.n,
								total: attempt.most,
							}),
						),
					),
				{
					onTry: (n, most) => {
						attempt = { n, most };
					},
				},
			);
		} finally {
			doc.destroy();
		}
		if (fitted.kind !== "made") {
			setOutcome(
				t(
					"Even as pictures, the smallest this PDF can be is {size}, so no copy was made.",
					{
						size: formatBytes(
							fitted.kind === "too big" ? fitted.smallest : was,
						),
					},
				),
			);
			return null;
		}
		setTooBig(null);
		setOutcome(
			`${downTo(was, fitted.bytes.length)}\n${t("Its pages are now pictures: their text can't be selected or searched.")}`,
		);
		return {
			name: copyName(picked.name, t("compressed")),
			bytes: fitted.bytes,
			mime: PDF,
		};
	};
	const go = async (make: typeof compress) => {
		await run(make);
		setProgress("");
	};

	return (
		<>
			<OnePdf kit={kit} disabled={running} />
			{picked && (
				<>
					<Choice
						label={t("How small")}
						value={way}
						onChange={choose}
						options={[
							["light", t("Best quality")],
							["balanced", t("Balanced")],
							["small", t("Smallest file")],
						]}
						testId="compress-level"
					/>
					<Choice
						label={t("Or aim for a size")}
						note={
							<span className={s.hint} data-testid="compress-now">
								{t("This PDF is {size} now", {
									size: formatBytes(picked.bytes.length),
								})}
							</span>
						}
						value={way}
						onChange={choose}
						options={sizes}
						testId="compress-size"
					/>
					<div
						className={s.typedSize}
						data-chosen={way === "typed" || undefined}
					>
						<input
							className={s.field}
							value={typed}
							onChange={(e) => {
								setTyped(e.target.value);
								choose("typed");
							}}
							onFocus={() => way !== "typed" && typed && choose("typed")}
							inputMode="decimal"
							placeholder={t("For example {n}", {
								n: unit === "kb" ? 500 : 2,
							})}
							aria-label={t("Or aim for a size")}
							aria-invalid={
								(way === "typed" && !!typed.trim() && !limit) || undefined
							}
							dir="ltr"
							data-testid="compress-typed"
						/>
						<select
							className={s.field}
							value={unit}
							onChange={(e) => {
								setUnit(e.target.value as "kb" | "mb");
								if (typed) choose("typed");
							}}
							aria-label={t("Unit")}
							data-testid="compress-unit"
						>
							<option value="kb">{t("KB")}</option>
							<option value="mb">{t("MB")}</option>
						</select>
					</div>
					<Choice
						label={t("Or keep every picture as it is")}
						labelHidden
						value={way}
						onChange={choose}
						options={[["lossless", t("Keep pictures as they are")]]}
						testId="compress-way"
					/>
					<p className={s.hint} data-testid="compress-mode-hint">
						{way === "lossless"
							? t(
									"No picture is changed: only what nothing uses is taken out, and the rest is packed tighter.",
								)
							: t("This option may reduce picture quality.")}
					</p>
				</>
			)}
			{running && progress && (
				<p
					className={s.hint}
					aria-live="polite"
					data-testid="compress-progress"
				>
					{progress}
				</p>
			)}
			<p
				aria-live="polite"
				className={`${s.hint} ${s.outcome}`}
				data-testid="compress-outcome"
			>
				{outcome}
			</p>
			{tooBig && tooBig.of === picked?.key && (
				<div className={s.tooBig} data-testid="compress-too-big">
					<p>
						{t("The smallest this PDF can be with its text kept is {size}.", {
							size: formatBytes(tooBig.smallest),
						})}
					</p>
					<p className={s.hint}>
						{t(
							"As pictures its pages can be smaller, but their text can no longer be selected or searched.",
						)}
					</p>
					<label className={s.keep}>
						<input
							type="checkbox"
							checked={grey}
							onChange={(e) => setGrey(e.target.checked)}
							data-testid="compress-grey"
						/>
						{t("In grey, for a smaller file")}
					</label>
					<Button
						variant="secondary"
						disabled={running || kit.checkingSignatures}
						aria-busy={running || undefined}
						onClick={() => go(asPictures)}
						data-testid="compress-pictures"
					>
						<Images size={18} /> {t("Turn pages into pictures")}
					</Button>
				</div>
			)}
			{feedback}
			<Go
				label={t("Compress")}
				disabled={
					!picked || kit.checkingSignatures || (way === "typed" && !limit)
				}
				running={running}
				onClick={() => go(compress)}
			/>
		</>
	);
}

function ReadTool({ file, onOpen }: ToolProps) {
	const announce = useAnnounceSaved(onOpen);
	const kit = useToolFiles("any", file);
	const picked = kit.files[0];
	const isPdf = picked?.pages !== undefined;
	const doc = usePdf(isPdf ? picked : undefined);
	const [source, setSource] = useState<ReadSource | null>(null);
	useEffect(() => {
		setSource(null);
		if (!picked) return;
		if (isPdf) {
			if (doc)
				setSource(
					pdfSource(doc, picked.name, picked.password, picked.protection),
				);
			return;
		}
		let alive = true;
		bytesSource(picked.bytes, picked.name)
			.then((made) => alive && setSource(made))
			.catch((err) => {
				if (alive) toast(unreadNote(err, picked.name));
			});
		return () => {
			alive = false;
		};
	}, [picked, isPdf, doc]);
	const [key, setKey] = useState<string | null>(null);
	useEffect(() => {
		if (!picked || picked.password) {
			setKey(null);
			return;
		}
		let alive = true;
		setKey(null);
		contentKeyAsync(fileSample(picked.bytes))
			.then((k) => alive && setKey(k))
			.catch(() => {});
		return () => {
			alive = false;
		};
	}, [picked]);
	return (
		<>
			<FileList kit={kit} several={false} addLabel={t("Choose a file")} />
			{kit.dialog}
			{source && picked && (
				<Suspense fallback={null}>
					<ReadText
						source={source}
						original={picked.reopen}
						docKey={key}
						onClose={() => {
							setSource(null);
							kit.remove(picked.key);
						}}
						onSaved={(saved, size) => announce(saved, size)}
					/>
				</Suspense>
			)}
		</>
	);
}

function MergeTool({ file, onOpen }: ToolProps) {
	const reviewId = useId();
	const kit = useToolFiles("pages", file, {
		several: true,
		countAttachments: true,
	});
	const order = kit.files.map((item) => item.key).join(",");
	const { running, run, feedback } = useRun(onOpen, order, kit.files);
	const total = kit.files.reduce((n, f) => n + (f.pages ?? 0), 0);
	const attachments = kit.files.reduce((n, f) => n + (f.attachments ?? 0), 0);
	return (
		<>
			<FileList
				kit={kit}
				several
				addLabel={t("Add files")}
				disabled={running}
			/>
			{kit.dialog}
			{kit.files.length < 2 && (
				<p className={s.hint}>{t("Add at least two files to continue.")}</p>
			)}
			<ExportSummary
				id={reviewId}
				total={total}
				merge
				attachments={attachments || undefined}
				fields={kit.files.some((f) => f.hasForm) ? "possible" : undefined}
			>
				<SignedNote names={kit.signedNames} checking={kit.checkingSignatures} />
				<CopyNote files={kit.files} />
			</ExportSummary>
			{!kit.blocked && feedback}
			<Go
				label={t("Merge")}
				describedBy={total ? reviewId : undefined}
				disabled={kit.blocked || kit.checkingSignatures || kit.files.length < 2}
				running={running}
				onClick={() =>
					run(async () => {
						const { buildPdf, imagesToPdf } = await import("@/lib/pdfTools");
						// A picture is a page as Pictures to PDF makes it: A4, turned
						// to suit, with a margin.
						const sources: Array<{ bytes: Uint8Array; password?: string }> = [];
						for (const f of kit.files)
							sources.push(
								f.pictures ? { bytes: await imagesToPdf(f.pictures, "a4") } : f,
							);
						const picks: PagePick[] = kit.files.flatMap((f, i) =>
							Array.from({ length: f.pages ?? 0 }, (_, page) => ({
								file: i,
								page,
							})),
						);
						return {
							name: copyName(kit.files[0].name, t("merged"), ".pdf"),
							bytes: await buildPdf(sources, picks),
							mime: PDF,
						};
					})
				}
			/>
		</>
	);
}

/** One page of the grid. Drawn again only when it changes itself: a tap
 * on one page of a long PDF leaves the others alone, and so does a page
 * moved in front of them. */
const PageCell = memo(function PageCell({
	doc,
	page,
	turn,
	picked,
	onToggle,
}: {
	doc: PDFDocumentProxy;
	page: number;
	turn: number;
	picked: boolean;
	onToggle: (page: number) => void;
}) {
	return (
		<button
			type="button"
			className={s.cell}
			aria-pressed={picked}
			aria-label={t("Page {n}", { n: page + 1 })}
			onClick={() => onToggle(page)}
			data-testid="tool-page"
		>
			<PageThumb doc={doc} page={page} turn={turn} />
			<span className={s.cellNumber}>{page + 1}</span>
		</button>
	);
});

/** Pages to pick from, drawn small: tap to select. */
function PageGrid({
	doc,
	order,
	selected,
	onToggle,
	box,
}: {
	doc: PDFDocumentProxy;
	order: Array<{ page: number; turn: number }>;
	selected: Set<number>;
	onToggle: (page: number) => void;
	box: RefObject<HTMLDivElement>;
}) {
	return (
		<div ref={box} className={s.grid} data-testid="tool-pages">
			{order.map((p, i) => (
				<PageCell
					key={p.page}
					doc={doc}
					page={p.page}
					turn={p.turn}
					picked={selected.has(i)}
					onToggle={onToggle}
				/>
			))}
		</div>
	);
}

type PageOrder = Array<{ page: number; turn: number }>;

/** The pages as they are (null: as in the file) and the ones selected. */
interface PageStep {
	order: PageOrder | null;
	selected: Set<number>;
}
/** Steps kept to go back through. */
const STEPS_KEPT = 200;

/** "Move to page": where the selected pages go, by number. */
function MoveDialog({
	pages,
	onMove,
	onClose,
}: {
	pages: number;
	onMove: (to: number) => void;
	onClose: () => void;
}) {
	const [value, setValue] = useState("");
	const [invalid, setInvalid] = useState(false);
	const errorId = useId();
	const go = () => {
		const to = pageNumberIn(value, pages);
		if (to === null) setInvalid(true);
		else onMove(to);
	};
	const field = t("Page number, 1 to {pages}", { pages });
	return (
		<Dialog
			open
			title={t("Move to page")}
			onClose={onClose}
			testId="tool-move"
			actions={
				<>
					<Button variant="ghost" onClick={onClose}>
						{t("Cancel")}
					</Button>
					<Button onClick={go} data-testid="tool-move-go">
						{t("Move")}
					</Button>
				</>
			}
		>
			<form
				onSubmit={(e) => {
					e.preventDefault();
					go();
				}}
			>
				<input
					className={s.field}
					// Text, not number: a number field drops digits typed on an
					// Urdu or Arabic keyboard.
					type="text"
					inputMode="numeric"
					autoComplete="off"
					spellCheck={false}
					dir="ltr"
					value={value}
					onChange={(e) => {
						setValue(e.target.value);
						setInvalid(false);
					}}
					placeholder={`1 – ${pages}`}
					aria-invalid={invalid || undefined}
					aria-describedby={invalid ? errorId : undefined}
					aria-label={field}
					data-testid="tool-move-field"
				/>
				{invalid && (
					<p id={errorId} role="alert" className={s.error}>
						{t("Use a whole number, 1 or more.")} {field}
					</p>
				)}
			</form>
		</Dialog>
	);
}

function OrganizeTool({ file, onOpen }: ToolProps) {
	const scope = useContext(LeaveScope);
	const kit = useToolFiles("pdf", file);
	const picked = kit.files[0];
	const doc = usePdf(picked);
	const [now, setNow] = useState<PageStep>({
		order: null,
		selected: new Set(),
	});
	const { order, selected } = now;
	const [past, setPast] = useState<PageStep[]>([]);
	const [future, setFuture] = useState<PageStep[]>([]);
	const [moving, setMoving] = useState(false);
	const { running, run, feedback } = useRun(
		onOpen,
		JSON.stringify([picked?.key, order]),
		kit.files,
	);
	const fileKey = picked?.key;
	// A replacement file starts with its own pages, never the old selection.
	// biome-ignore lint/correctness/useExhaustiveDependencies: reset when the selected file changes
	useEffect(() => {
		setNow({ order: null, selected: new Set() });
		setPast([]);
		setFuture([]);
		setSavedOrder(null);
	}, [fileKey]);
	const pages =
		order ??
		Array.from({ length: picked?.pages ?? 0 }, (_, page) => ({
			page,
			turn: 0,
		}));
	const select = (next: Set<number>) =>
		setNow((was) => ({ ...was, selected: next }));
	/** One change, which Undo takes back with what was selected then. */
	const change = (next: PageOrder | null, chosen = selected) => {
		setPast((steps) => [...steps, now].slice(-STEPS_KEPT));
		setFuture([]);
		setNow({ order: next, selected: chosen });
	};
	/** The page to bring into view once the pages are in their new order. */
	const showPage = useRef<{ at: number; block: "center" | "nearest" } | null>(
		null,
	);
	const grid = useRef<HTMLDivElement>(null);
	useLayoutEffect(() => {
		const want = showPage.current;
		if (!want) return;
		showPage.current = null;
		// At once: a glide over hundreds of pages would draw them all.
		grid.current?.children[want.at]?.scrollIntoView({
			block: want.block,
			behavior: "instant",
		});
	});
	const step = (
		from: PageStep[],
		setFrom: typeof setPast,
		setTo: typeof setPast,
	) => {
		const to = from[from.length - 1];
		if (!to || running) return;
		setFrom(from.slice(0, -1));
		setTo((steps) => [...steps, now]);
		setNow(to);
		// What it changed may be far from here.
		if (to.selected.size)
			showPage.current = { at: Math.min(...to.selected), block: "nearest" };
	};
	const undo = () => step(past, setPast, setFuture);
	const redo = () => step(future, setFuture, setPast);
	const sel = [...selected].sort((a, b) => a - b);
	const turn = (by: number) =>
		change(
			pages.map((p, i) =>
				selected.has(i) ? { ...p, turn: (p.turn + by + 360) % 360 } : p,
			),
		);
	const shift = (by: -1 | 1) => {
		if (!sel.length) return;
		const next = [...pages];
		const moving = by < 0 ? sel : [...sel].reverse();
		const edge =
			by < 0 ? sel[0] === 0 : sel[sel.length - 1] === pages.length - 1;
		if (edge) return;
		for (const i of moving) [next[i], next[i + by]] = [next[i + by], next[i]];
		change(next, new Set(sel.map((i) => i + by)));
	};
	/** The pages selected, together and in their order, so that the first of
	 * them is page `to`; as near the end as they fit. */
	const moveTo = (to: number) => {
		setMoving(false);
		const moved = sel.map((i) => pages[i]);
		const rest = pages.filter((_, i) => !selected.has(i));
		const at = Math.min(to - 1, rest.length);
		const next = [...rest.slice(0, at), ...moved, ...rest.slice(at)];
		showPage.current = { at, block: "center" };
		// Where they are already: nothing to take back.
		if (next.every((p, i) => p === pages[i])) select(new Set(selected));
		else change(next, new Set(moved.map((_, i) => at + i)));
	};
	const changed =
		!!order &&
		(order.length !== (picked?.pages ?? 0) ||
			order.some((p, i) => p.page !== i || p.turn !== 0));
	// Pages put in a new order and not saved since are asked about before
	// the tool goes.
	const [savedOrder, setSavedOrder] = useState<typeof order>(null);
	const save = async (leaving: boolean) => {
		const savingOrder = order;
		const saved = await run(async () => {
			const { organizePdf } = await import("@/lib/pdfTools");
			return {
				name: copyName(picked.name, t("organized")),
				bytes: await organizePdf(
					picked,
					pages.map((p) => ({ page: p.page, turn: p.turn })),
				),
				mime: PDF,
			};
		}, leaving);
		if (saved) setSavedOrder(savingOrder);
		return !!saved;
	};
	useLeaveGuard(
		changed && order !== savedOrder,
		undefined,
		undefined,
		picked && changed && !kit.checkingSignatures && !running
			? () => save(true)
			: undefined,
	);
	// The page actions show only while pages are selected. When the
	// button with keyboard focus goes away or turns off, focus moves to
	// one that stays in the toolbar, never to the page.
	const bar = useRef<HTMLDivElement>(null);
	const refocus = useRef<string | null>(null);
	const keepFocus = (selector: string) => {
		if (bar.current?.contains(document.activeElement))
			refocus.current = selector;
	};
	useLayoutEffect(() => {
		const want = refocus.current;
		if (!want) return;
		refocus.current = null;
		const there = bar.current?.querySelector<HTMLButtonElement>(want);
		const to =
			there && !there.disabled
				? there
				: bar.current?.querySelector<HTMLButtonElement>("[data-select]");
		to?.focus();
	});
	// Tapping the first page in (or the last out) adds (or takes away) a
	// row or two of actions above the pages. The view moves by as much,
	// so the page just tapped stays under the finger.
	// Measured on screen, not as a height: where the browser's own scroll
	// anchoring has already kept the pages still, nothing more is moved.
	const gridAt = useRef<number | null>(null);
	/** Where the pages start on screen: the end of the hint above them. */
	const gridTop = () =>
		bar.current?.nextElementSibling?.getBoundingClientRect().bottom ?? null;
	useLayoutEffect(() => {
		const before = gridAt.current;
		if (before === null) return;
		gridAt.current = null;
		const by = Math.round((gridTop() ?? before) - before);
		if (!by) return;
		// The screen scrolls on a phone; a desktop window scrolls the page.
		const main = bar.current?.closest("main");
		const box =
			main && main.scrollHeight > main.clientHeight
				? main
				: document.scrollingElement;
		box?.scrollBy({ top: by, behavior: "instant" });
	});
	const chosen = useRef(selected);
	chosen.current = selected;
	const inOrder = useRef(pages);
	inOrder.current = pages;
	// The same function every time, so the pages not tapped stay as drawn.
	const toggle = useCallback((page: number) => {
		const i = inOrder.current.findIndex((p) => p.page === page);
		if (i < 0) return;
		const was = chosen.current;
		if (!was.size || (was.size === 1 && was.has(i)))
			gridAt.current =
				bar.current?.nextElementSibling?.getBoundingClientRect().bottom ?? null;
		const next = new Set(was);
		if (next.has(i)) next.delete(i);
		else next.add(i);
		chosen.current = next;
		setNow((step) => ({ ...step, selected: next }));
	}, []);
	// Ctrl+Z and Ctrl+Y, while this tool is the screen on show and nothing
	// is over it.
	const screens = useNavScreens();
	const at = screens.length - 1;
	const onShow = scope === screenScope(screens[at], at);
	const keys = useRef({ undo, redo });
	keys.current = { undo, redo };
	useEffect(() => {
		if (!onShow) return;
		const onKey = (e: KeyboardEvent) => {
			if (!(e.ctrlKey || e.metaKey) || e.altKey || !ownsKeys()) return;
			if ((e.target as Element | null)?.closest?.("input, textarea")) return;
			const key = e.key.toLowerCase();
			if (key === "z" && !e.shiftKey) keys.current.undo();
			else if (key === "y" || (key === "z" && e.shiftKey)) keys.current.redo();
			else return;
			e.preventDefault();
		};
		document.addEventListener("keydown", onKey);
		return () => document.removeEventListener("keydown", onKey);
	}, [onShow]);
	const any = selected.size > 0;
	const first = sel[0] === 0;
	const last = sel[sel.length - 1] === pages.length - 1;
	return (
		<>
			<OnePdf
				kit={kit}
				disabled={running}
				onRemove={(key) => askLeave([scope], () => kit.remove(key))}
				left={doc ? pages.length : undefined}
			/>
			{doc && picked && (
				<>
					<div
						ref={bar}
						className={s.actions}
						role="toolbar"
						aria-label={t("Pages")}
					>
						<Button
							variant="ghost"
							onClick={() =>
								select(
									selected.size === pages.length
										? new Set()
										: new Set(pages.map((_, i) => i)),
								)
							}
							data-select=""
						>
							{selected.size === pages.length
								? t("Select none")
								: t("Select all")}
						</Button>
						{/* Shown only with pages selected: turned off, they looked
						 * more ready to press than Select all. */}
						{any && (
							<>
								<Button
									variant="secondary"
									onClick={() => turn(-90)}
									title={t("Turn left")}
									data-icon=""
								>
									<RotateCcw size={18} />
									<span>{t("Turn left")}</span>
								</Button>
								<Button
									variant="secondary"
									onClick={() => turn(90)}
									title={t("Turn right")}
									data-icon=""
									data-testid="tool-turn-right"
								>
									<RotateCw size={18} />
									<span>{t("Turn right")}</span>
								</Button>
								<Button
									variant="ghost"
									disabled={first}
									onClick={() => {
										// At the front now: Later is the way back.
										if (sel[0] === 1) keepFocus("[data-later]");
										shift(-1);
									}}
									data-testid="tool-earlier"
									title={t("Earlier")}
									data-icon=""
									data-earlier=""
								>
									<ArrowLeft size={18} className="pw-flip" />
									<span>{t("Earlier")}</span>
								</Button>
								<Button
									variant="ghost"
									disabled={last}
									onClick={() => {
										if (sel[sel.length - 1] === pages.length - 2)
											keepFocus("[data-earlier]");
										shift(1);
									}}
									title={t("Later")}
									data-icon=""
									data-later=""
								>
									<ArrowRight size={18} className="pw-flip" />
									<span>{t("Later")}</span>
								</Button>
								<Button
									variant="danger"
									disabled={selected.size === pages.length}
									onClick={() => {
										keepFocus("[data-select]");
										change(
											pages.filter((_, i) => !selected.has(i)),
											new Set(),
										);
									}}
									title={t("Take out")}
									data-icon=""
									data-testid="tool-delete"
								>
									<Trash2 size={18} />
									<span>{t("Take out")}</span>
								</Button>
								<Button
									variant="ghost"
									disabled={selected.size === pages.length}
									onClick={() => setMoving(true)}
									data-move=""
									data-testid="tool-move-to"
								>
									{t("Move to page")}…
								</Button>
							</>
						)}
						{(past.length > 0 || future.length > 0) && (
							<>
								<IconButton
									label={t("Undo")}
									disabled={!past.length || running}
									onClick={() => {
										if (past.length === 1) keepFocus("[data-redo]");
										undo();
									}}
									data-testid="tool-undo"
									data-undo=""
								>
									<Undo2 size={18} className="pw-flip" />
								</IconButton>
								<IconButton
									label={t("Redo")}
									disabled={!future.length || running}
									onClick={() => {
										if (future.length === 1) keepFocus("[data-undo]");
										redo();
									}}
									data-testid="tool-redo"
									data-redo=""
								>
									<Redo2 size={18} className="pw-flip" />
								</IconButton>
							</>
						)}
						{/* With pages selected the row is theirs. */}
						{changed && !any && (
							<Button
								variant="ghost"
								onClick={() => {
									keepFocus("[data-select]");
									change(null, new Set());
								}}
							>
								{t("Reset pages")}
							</Button>
						)}
					</div>
					<p className={s.hint}>
						{selected.size
							? tn(selected.size, "{n} page selected", "{n} pages selected")
							: t("Tap pages to select them")}
					</p>
					<PageGrid
						doc={doc}
						order={pages}
						selected={selected}
						onToggle={toggle}
						box={grid}
					/>
				</>
			)}
			{moving && any && (
				<MoveDialog
					pages={pages.length}
					onMove={moveTo}
					onClose={() => setMoving(false)}
				/>
			)}
			{feedback}
			<Go
				label={t("Save a copy")}
				disabled={!changed || kit.checkingSignatures}
				running={running}
				onClick={() => void save(false)}
			/>
		</>
	);
}

function ExtractTool({ file, onOpen }: ToolProps) {
	const reviewId = useId();
	const kit = useToolFiles("pdf", file, { countAttachments: true });
	const picked = kit.files[0];
	const [which, setWhich] = useState("");
	const [touched, setTouched] = useState(false);
	const [each, setEach] = useState(false);
	const [includeFor, setIncludeFor] = useState<number | null>(null);
	const includeAttachments = picked?.key === includeFor;
	const draft = JSON.stringify([picked?.key, which, each, includeAttachments]);
	const { running, run, feedback } = useRun(onOpen, draft, kit.files);
	const pages = picked?.pages ?? 0;
	const list = picked
		? parsePages(which || (each ? `1-${pages}` : ""), pages)
		: null;
	// A range still being typed ("1-", "3,") is not called wrong until the
	// field is left; one that cannot become right ("9" of 3 pages) is
	// said at once, as the disabled button needs a reason.
	const unfinished = /[-,\s،؛]$/.test(which);
	const wrongRange = !!which && !list && (touched || !unfinished);
	return (
		<>
			<OnePdf kit={kit} disabled={running} rewrites={false} copy={false} />
			{picked && (
				<>
					<label className={s.label} htmlFor="tool-pages-field">
						{t("Pages")}
					</label>
					<input
						id="tool-pages-field"
						className={s.field}
						value={which}
						disabled={running}
						onChange={(e) => setWhich(e.target.value)}
						onBlur={() => setTouched(true)}
						aria-invalid={wrongRange || undefined}
						aria-describedby="extract-range-hint"
						placeholder={t("For example 1-3, 5")}
						dir="ltr"
						data-testid="tool-pages-field"
					/>
					{!!picked.attachments && (
						<label className={s.keep}>
							<input
								type="checkbox"
								checked={includeAttachments}
								disabled={running}
								onChange={(e) =>
									setIncludeFor(e.target.checked ? picked.key : null)
								}
								data-testid="tool-attachments"
							/>
							{t("Include attachments in each PDF · {n}", {
								n: picked.attachments,
							})}
						</label>
					)}
					<p
						id="extract-range-hint"
						className={s.hint}
						role={wrongRange ? "alert" : undefined}
						aria-live="polite"
					>
						{wrongRange
							? rangeMessage(which, pages)
							: each
								? t(
										"Each page is saved as a PDF of its own, together in a ZIP file.",
									)
								: t(
										"The pages you name are saved, in that order, as a new PDF.",
									)}
					</p>
					<label className={s.keep}>
						<input
							type="checkbox"
							checked={each}
							disabled={running}
							onChange={(e) => setEach(e.target.checked)}
							data-testid="tool-each"
						/>
						{which.trim()
							? t("Each of these pages as its own PDF")
							: t("Every page as its own PDF")}
					</label>
					<ExportSummary
						key={picked.key}
						id={reviewId}
						total={list?.length ?? 0}
						order={list ?? undefined}
						split={each}
						attachments={
							picked.attachments
								? includeAttachments
									? picked.attachments
									: 0
								: undefined
						}
						fields={picked.hasForm ? "possible" : undefined}
					>
						<SignedNote
							names={kit.signedNames}
							checking={kit.checkingSignatures}
						/>
						<CopyNote files={kit.files} />
					</ExportSummary>
				</>
			)}
			{feedback}
			<Go
				label={each ? t("Split") : t("Save these pages")}
				describedBy={list ? reviewId : undefined}
				disabled={!list || kit.checkingSignatures}
				running={running}
				onClick={() =>
					run(async () => {
						if (!list) throw new Error("no pages");
						const { buildPdf, splitPdf } = await import("@/lib/pdfTools");
						if (!each)
							return {
								name: copyName(picked.name, t("pages")),
								bytes: await buildPdf(
									[picked],
									list.map((page) => ({ file: 0, page })),
									{ includeAttachments },
								),
								mime: PDF,
							};
						const [stem] = splitName(picked.name);
						const [{ zipSync }, split] = await Promise.all([
							import("fflate"),
							splitPdf(picked, list, { includeAttachments }),
						]);
						const parts: Record<string, Uint8Array> = {};
						const member = memberNames(stem, "pdf");
						for (const { page, bytes } of split) parts[member(page)] = bytes;
						return {
							name: copyName(picked.name, t("pages"), ".zip"),
							bytes: zipSync(parts, { level: 0 }),
							mime: "application/zip",
						};
					})
				}
			/>
		</>
	);
}

function ImagesTool({ file, onOpen }: ToolProps) {
	const kit = useToolFiles("image", file, { several: true });
	const [paper, setPaper] = useState<"fit" | keyof typeof PAPER>("a4");
	const [turn, setTurn] = useState<PaperTurn>("auto");
	const [margin, setMargin] = useState<"0" | "12" | "24">("24");
	// Remember the order and choices without keeping removed photos alive.
	const draft = JSON.stringify([
		kit.files.map((item) => item.key),
		paper,
		turn,
		margin,
	]);
	const [savedDraft, setSavedDraft] = useState("");
	const { running, run, feedback } = useRun(onOpen, draft, kit.files);
	const save = async (leaving: boolean) => {
		const saved = await run(async () => {
			const [{ imagesToPdf }, { pagePictures }] = await Promise.all([
				import("@/lib/pdfTools"),
				import("./pagePictures"),
			]);
			const pictures: Array<{ bytes: Uint8Array; type: "jpg" | "png" }> = [];
			// Read when each came in; a TIFF gives a page for each of its own.
			for (const item of kit.files)
				pictures.push(
					...(item.pictures ?? (await pagePictures(item.bytes, item.name))),
				);
			return {
				name: copyName(kit.files[0].name, t("pictures"), ".pdf"),
				bytes: await imagesToPdf(pictures, paper, {
					turn,
					margin: Number(margin),
				}),
				mime: PDF,
			};
		}, leaving);
		if (saved) setSavedDraft(draft);
		return !!saved;
	};
	useLeaveGuard(
		kit.files.length > 0 && draft !== savedDraft,
		undefined,
		undefined,
		kit.files.length > 0 && !kit.blocked && !running
			? () => save(true)
			: undefined,
	);
	return (
		<>
			<FileList
				kit={kit}
				several
				addLabel={t("Add pictures")}
				disabled={running}
			/>
			<Choice
				label={t("Page size")}
				value={paper}
				onChange={setPaper}
				options={[
					["a4", "A4"],
					["letter", "Letter"],
					["legal", "Legal"],
					["fit", t("Picture size")],
				]}
				testId="tool-paper"
			/>
			{paper !== "fit" && (
				<>
					<Choice
						label={t("Orientation")}
						value={turn}
						onChange={setTurn}
						options={[
							["auto", t("Auto")],
							["portrait", t("Portrait")],
							["landscape", t("Landscape")],
						]}
						testId="tool-turn"
					/>
					<Choice
						label={t("Margin")}
						value={margin}
						onChange={setMargin}
						options={[
							["0", t("None")],
							["12", t("Narrow")],
							["24", t("Normal")],
						]}
						testId="tool-margin"
					/>
				</>
			)}
			{kit.files.length > 0 && (
				<p className={s.hint}>
					{tn(
						kit.files.reduce((n, f) => n + (f.pictures?.length ?? 1), 0),
						"{n} page",
						"{n} pages",
					)}
					{" · "}
					{t("Camera details are removed. JPEG colour profiles stay.")}
				</p>
			)}
			{!kit.blocked && feedback}
			<Go
				label={t("Make a PDF")}
				disabled={kit.blocked || !kit.files.length}
				running={running}
				onClick={() => void save(false)}
			/>
		</>
	);
}

function PicturesTool({ file, onOpen }: ToolProps) {
	const kit = useToolFiles("pdf", file, { rewrites: false });
	const picked = kit.files[0];
	const doc = usePdf(picked);
	const [which, setWhich] = useState("");
	const [format, setFormat] = useState<"jpg" | "png">("jpg");
	const [dpi, setDpi] = useState<"96" | "150" | "300">("150");
	const draft = JSON.stringify([picked?.key, which, format, dpi]);
	const { running, run, feedback } = useRun(onOpen, draft, kit.files);
	const pages = picked?.pages ?? 0;
	const list = picked ? parsePages(which || `1-${pages}`, pages) : null;
	const wrongRange = !!which && !list;
	return (
		<>
			<OnePdf kit={kit} copy={false} rewrites={false} disabled={running} />
			{picked && (
				<>
					<label className={s.label} htmlFor="tool-pictures-field">
						{t("Pages")}
					</label>
					<input
						id="tool-pictures-field"
						className={s.field}
						value={which}
						onChange={(e) => setWhich(e.target.value)}
						aria-invalid={wrongRange || undefined}
						aria-describedby={wrongRange ? "pictures-range-error" : undefined}
						placeholder={t("All of them")}
						dir="ltr"
						data-testid="tool-pages-field"
					/>
					<PageSummary pages={list} />
					{wrongRange && (
						<p id="pictures-range-error" className={s.hint} role="alert">
							{rangeMessage(which, pages)}
						</p>
					)}
					{list && list.length > 1 && (
						<p className={s.hint}>
							{t("The pictures are saved together in a ZIP file.")}
						</p>
					)}
					<Choice
						label={t("Format")}
						value={format}
						onChange={setFormat}
						options={[
							["jpg", "JPEG"],
							["png", "PNG"],
						]}
						testId="tool-format"
					/>
					<Choice
						label={t("Quality")}
						value={dpi}
						onChange={setDpi}
						options={[
							["96", t("For screens")],
							["150", t("Standard")],
							["300", t("For printing")],
						]}
						testId="tool-dpi"
					/>
					<p className={s.hint}>
						{t("Pages are drawn at {n} dots to the inch.", { n: dpi })}
					</p>
				</>
			)}
			{feedback}
			<Go
				label={t("Make pictures")}
				disabled={!doc || !list}
				running={running}
				onClick={() =>
					run(async () => {
						if (!doc || !list) throw new Error("no pages");
						const [stem] = splitName(picked.name);
						const type = format === "png" ? "image/png" : "image/jpeg";
						const shots: Record<string, Uint8Array> = {};
						const member = memberNames(stem, format);
						for (const page of list) {
							const sheet = await doc.getPage(page + 1);
							const { width, height } = sheet.getViewport({ scale: 1 });
							// No more than about 16 million pixels, which a phone can
							// still draw: a large page at print sharpness is drawn
							// less sharply.
							const most = 72 * Math.sqrt(16e6 / Math.max(1, width * height));
							const { bytes } = await drawPage(sheet, {
								dpi: Math.min(Number(dpi), most),
								type,
							});
							shots[member(page)] = bytes;
						}
						const names = Object.keys(shots);
						if (names.length === 1)
							return {
								name: names[0],
								bytes: shots[names[0]],
								mime: type,
							};
						const { zipSync } = await import("fflate");
						return {
							name: copyName(picked.name, t("pictures"), ".zip"),
							bytes: zipSync(shots, { level: 0 }),
							mime: "application/zip",
						};
					})
				}
			/>
		</>
	);
}

function NumbersTool({ file, onOpen }: ToolProps) {
	const kit = useToolFiles("pdf", file);
	const picked = kit.files[0];
	const { running, run, feedback } = useRun(onOpen, undefined, kit.files);
	const [spot, setSpot] = useState<NumberSpot>("bottom-center");
	const [edge, side] = spot.split("-") as [
		"top" | "bottom",
		"left" | "center" | "right",
	];
	const [style, setStyle] = useState<"n" | "of">("n");
	const [size, setSize] = useState<"8" | "10" | "14">("10");
	const [start, setStart] = useState("1");
	const [skipFirst, setSkipFirst] = useState(false);
	// "Page 1 of 9" in the reader's language, where Helvetica can write it.
	const words = t("Page {n} of {total}");
	const fullPattern = standardText(words) ? words : "{n} / {total}";
	const pattern = style === "n" ? "{n}" : fullPattern;
	// A whole number from 1, as typed.
	const startAt = plainDigits(start.trim());
	const first = /^\d{1,6}$/.test(startAt) ? Number(startAt) : 0;
	return (
		<>
			<OnePdf kit={kit} disabled={running} />
			{/* Two short rows, not six cramped buttons on a phone. */}
			<Choice
				label={t("Where")}
				value={edge}
				onChange={(next) => setSpot(`${next}-${side}` as NumberSpot)}
				options={[
					["top", t("Top")],
					["bottom", t("Bottom")],
				]}
				testId="tool-spot-edge"
			/>
			<Choice
				label={t("Align")}
				value={side}
				onChange={(next) => setSpot(`${edge}-${next}` as NumberSpot)}
				options={[
					["left", t("Left")],
					["center", t("Middle")],
					["right", t("Right")],
				]}
				testId="tool-spot-side"
			/>
			<Choice
				label={t("How")}
				value={style}
				onChange={setStyle}
				options={[
					["n", "1, 2, 3"],
					["of", fullPattern.replace("{n}", "1").replace("{total}", "9")],
				]}
				testId="tool-style"
			/>
			<Choice
				label={t("Size")}
				value={size}
				onChange={setSize}
				options={[
					["8", t("Small")],
					["10", t("Medium")],
					["14", t("Large")],
				]}
				testId="tool-number-size"
			/>
			<label className={s.label} htmlFor="tool-start">
				{t("Start at")}
			</label>
			<input
				id="tool-start"
				className={s.field}
				value={start}
				inputMode="numeric"
				maxLength={6}
				onChange={(e) => setStart(e.target.value)}
				aria-invalid={first < 1 || undefined}
				aria-describedby={first < 1 ? "numbers-start-error" : undefined}
				dir="ltr"
				data-testid="tool-start"
			/>
			{first < 1 && (
				<p id="numbers-start-error" className={s.hint} role="alert">
					{t("Use a whole number, 1 or more.")}
				</p>
			)}
			<label className={s.keep}>
				<input
					type="checkbox"
					checked={skipFirst}
					onChange={(e) => setSkipFirst(e.target.checked)}
					data-testid="tool-skip-first"
				/>
				{t("No number on the first page")}
			</label>
			{feedback}
			<Go
				label={t("Number the pages")}
				disabled={!picked || kit.checkingSignatures || first < 1}
				running={running}
				onClick={() =>
					run(async () => {
						const { addPageNumbers } = await import("@/lib/pdfTools");
						return {
							name: copyName(picked.name, t("numbered")),
							bytes: await addPageNumbers(picked.bytes, {
								password: picked.password,
								spot,
								pattern,
								first,
								size: Number(size),
								skipFirst,
							}),
							mime: PDF,
						};
					})
				}
			/>
		</>
	);
}

function WatermarkTool({ file, onOpen }: ToolProps) {
	const kit = useToolFiles("pdf", file);
	const picked = kit.files[0];
	// Written only with the letters a PDF's standard fonts have: where the
	// word is in others, the tool would begin with an error.
	const [text, setText] = useState(() =>
		standardText(t("DRAFT")) ? t("DRAFT") : "DRAFT",
	);
	const [size, setSize] = useState<MarkSize>("large");
	const [tiled, setTiled] = useState<"one" | "tiled">("one");
	const [opacity, setOpacity] = useState<"0.12" | "0.18" | "0.35">("0.18");
	const [color, setColor] = useState<keyof typeof MARK_COLORS>("red");
	const [slant, setSlant] = useState<"slant" | "level">("slant");
	const [which, setWhich] = useState("");
	const draft = JSON.stringify([
		picked?.key,
		text,
		size,
		tiled,
		opacity,
		color,
		slant,
		which,
	]);
	const { running, run, feedback } = useRun(onOpen, draft, kit.files);
	const pages = picked?.pages ?? 0;
	// Every page, unless some are named.
	const list = which ? parsePages(which, pages) : undefined;
	const usable = !!text.trim() && standardText(text);
	return (
		<>
			<OnePdf kit={kit} disabled={running} />
			<label className={s.label} htmlFor="tool-mark">
				{t("Watermark text")}
			</label>
			<input
				id="tool-mark"
				className={s.field}
				value={text}
				maxLength={40}
				onChange={(e) => setText(e.target.value)}
				aria-invalid={(!usable && !!text.trim()) || undefined}
				aria-describedby={
					!usable && text.trim() ? "watermark-text-error" : undefined
				}
				data-testid="tool-mark"
			/>
			{!usable && text.trim() && (
				<p id="watermark-text-error" className={s.hint} role="alert">
					{t("Only the letters A to Z, numbers and common signs work here.")}
				</p>
			)}
			<Choice
				label={t("How many")}
				value={tiled}
				onChange={setTiled}
				options={[
					["one", t("One")],
					["tiled", t("Repeated")],
				]}
				testId="tool-mark-layout"
			/>
			<Choice
				label={t("Size")}
				value={size}
				onChange={setSize}
				options={[
					["small", t("Small")],
					["medium", t("Medium")],
					["large", t("Large")],
				]}
				testId="tool-mark-size"
			/>
			<Choice
				label={t("Strength")}
				value={opacity}
				onChange={setOpacity}
				options={[
					["0.12", t("Faint")],
					["0.18", t("Medium")],
					["0.35", t("Strong")],
				]}
				testId="tool-mark-strength"
			/>
			<Choice
				label={t("Colour")}
				value={color}
				onChange={setColor}
				options={[
					["grey", t("Grey")],
					["red", t("Red")],
					["blue", t("Blue")],
				]}
				testId="tool-mark-colour"
			/>
			<Choice
				label={t("Angle")}
				value={slant}
				onChange={setSlant}
				options={[
					["slant", t("Slanted")],
					["level", t("Straight")],
				]}
				testId="tool-mark-angle"
			/>
			{picked && (
				<>
					<label className={s.label} htmlFor="tool-mark-pages">
						{t("Pages")}
					</label>
					<input
						id="tool-mark-pages"
						className={s.field}
						value={which}
						onChange={(e) => setWhich(e.target.value)}
						aria-invalid={list === null || undefined}
						aria-describedby={
							list === null ? "watermark-pages-error" : undefined
						}
						placeholder={t("All of them")}
						dir="ltr"
						data-testid="tool-mark-pages"
					/>
					<PageSummary
						pages={list ? [...new Set(list)].sort((a, b) => a - b) : list}
						total={pages}
					/>
					{list === null && (
						<p id="watermark-pages-error" className={s.hint} role="alert">
							{tn(
								pages,
								"The document has {n} page",
								"The document has {n} pages",
							)}
						</p>
					)}
				</>
			)}
			{feedback}
			<Go
				label={t("Add the watermark")}
				disabled={!picked || kit.checkingSignatures || !usable || list === null}
				running={running}
				onClick={() =>
					run(async () => {
						if (list === null) throw new Error("invalid pages");
						const { addWatermark } = await import("@/lib/pdfTools");
						return {
							name: copyName(picked.name, t("watermarked")),
							bytes: await addWatermark(picked.bytes, {
								text: text.trim(),
								password: picked.password,
								size,
								tiled: tiled === "tiled",
								opacity: Number(opacity),
								color: MARK_COLORS[color],
								slant: slant === "slant",
								pages: list,
							}),
							mime: PDF,
						};
					})
				}
			/>
		</>
	);
}

function ProtectTool({ file, onOpen }: ToolProps) {
	const kit = useToolFiles("pdf", file);
	const picked = kit.files[0];
	const { running, run, feedback } = useRun(onOpen, undefined, kit.files);
	const [one, setOne] = useState("");
	const [two, setTwo] = useState("");
	const [printing, setPrinting] = useState(true);
	const [copying, setCopying] = useState(true);
	const [changes, setChanges] = useState(true);
	const same = one === two;
	const allows: Array<[string, boolean, (on: boolean) => void, string]> = [
		[t("Allow printing"), printing, setPrinting, "tool-allow-print"],
		[t("Allow copying text"), copying, setCopying, "tool-allow-copy"],
		[t("Allow changes"), changes, setChanges, "tool-allow-change"],
	];
	return (
		<>
			<OnePdf kit={kit} copy={false} disabled={running} />
			<label className={s.label} htmlFor="tool-password">
				{t("Password")}
			</label>
			<input
				id="tool-password"
				className={s.field}
				type="password"
				autoComplete="new-password"
				value={one}
				onChange={(e) => setOne(e.target.value)}
				data-testid="tool-new-password"
			/>
			<label className={s.label} htmlFor="tool-password-again">
				{t("The same password again")}
			</label>
			<input
				id="tool-password-again"
				className={s.field}
				type="password"
				autoComplete="new-password"
				value={two}
				onChange={(e) => setTwo(e.target.value)}
				aria-invalid={(!same && !!two) || undefined}
				aria-describedby="protect-password-hint"
				data-testid="tool-new-password-again"
			/>
			<p
				id="protect-password-hint"
				className={s.hint}
				role={!same && two ? "alert" : undefined}
			>
				{!same && two
					? t("The two passwords are not the same")
					: t(
							"Keep it somewhere safe: without it the copy cannot be opened. Paperwren does not keep it.",
						)}
			</p>
			{allows.map(([label, on, set, testId]) => (
				<label key={testId} className={s.keep}>
					<input
						type="checkbox"
						checked={on}
						onChange={(e) => set(e.target.checked)}
						data-testid={testId}
					/>
					{label}
				</label>
			))}
			{!(printing && copying && changes) && (
				<p className={s.hint}>
					{t(
						"Most PDF readers keep to these limits, but a reader can choose to ignore them.",
					)}
				</p>
			)}
			{feedback}
			<Go
				label={t("Save a locked copy")}
				disabled={!picked || kit.checkingSignatures || !one || !same}
				running={running}
				onClick={() =>
					run(async () => {
						const { protect } = await import("@/lib/pdfTools");
						return {
							name: copyName(picked.name, t("locked")),
							bytes: await protect(picked.bytes, one, {
								password: picked.password,
								allow: { printing, copying, changes },
							}),
							mime: PDF,
						};
					})
				}
			/>
		</>
	);
}

function UnlockTool({ file, onOpen }: ToolProps) {
	const kit = useToolFiles("pdf", file);
	const picked = kit.files[0];
	const { running, run, feedback } = useRun(onOpen, undefined, kit.files);
	return (
		<>
			<OnePdf kit={kit} copy={false} disabled={running} />
			<p className={s.hint}>
				{picked && !picked.password
					? t("This PDF has no password to remove.")
					: t("Pick the PDF and type its password; the copy opens without it.")}
			</p>
			{feedback}
			<Go
				label={t("Save an unlocked copy")}
				disabled={!picked?.password || kit.checkingSignatures}
				running={running}
				onClick={() =>
					run(async () => {
						const { unlock } = await import("@/lib/pdfTools");
						const password = picked.password ?? "";
						const bytes = await unlock(picked.bytes, password);
						if (sniffFormat(bytes.buffer as ArrayBuffer) !== "pdf")
							throw new Error("bad");
						return {
							// The copy it was locked as goes back to its own name.
							name: copyName(
								picked.name.replace(` (${t("locked")})`, ""),
								t("unlocked"),
							),
							bytes,
							mime: PDF,
						};
					})
				}
			/>
		</>
	);
}
