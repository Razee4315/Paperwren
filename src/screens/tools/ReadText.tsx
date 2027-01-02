import { type SavedFile, backend } from "@/lib/backend";
import { copyFailure } from "@/lib/copyFailure";
import { copyName, splitName } from "@/lib/fileName";
import { mimeOf } from "@/lib/formats";
import { LANGUAGES, language, t, tn } from "@/lib/i18n";
import { scrollBehavior } from "@/lib/motion";
import { blockId, newNote, saveNote } from "@/lib/notes";
import {
	DOUBTFUL,
	OCR_NAMES,
	type OcrLanguage,
	type OcrLanguages,
	OcrReader,
	type ReadLine,
	selectedLanguages,
	textOfLines,
} from "@/lib/ocr";
import { onReadsCleared, readSnapshot, saveRead } from "@/lib/ocrStore";
import { copyNote } from "@/lib/protection";
import { storeFailed } from "@/lib/storedValue";
import type { Reopen } from "@/lib/types";
import { holdScreen } from "@/lib/wake";
import { useBackClose } from "@/state/navigation";
import { Button, Dialog, IconButton, toast } from "@/ui";
import { useModalFocus } from "@/ui/Overlay";
import {
	ArrowLeft,
	Check,
	Copy,
	Download,
	FileSearch,
	FileText,
	NotebookPen,
	Play,
	ScanText,
	Square,
} from "lucide-react";
import {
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
import { ExportSummary, pageOrder } from "./ExportSummary";
import s from "./ReadText.module.css";
import { type PageRead, readPage } from "./readPage";
import { readsInScope, switchReadLanguage } from "./readScope";
import { LOOKING_DPI, type ReadSource } from "./readSource";

type Phase = "ready" | "reading" | "done";

/** The engine spends this share of its count on the page's layout,
 * before the first word. */
const LAYOUT_SHARE = 0.3;
/** Words lit one after another, and how long the last may wait. */
const WORD_STEP_MS = 5;
const WORDS_MAX_MS = 900;
/** This many pages in a row that fail, and it is not the pages: the rest
 * are left for another try. */
const GIVE_UP = 3;

const wordCount = (reads: Record<number, PageRead>) =>
	Object.values(reads).reduce(
		(sum, read) =>
			sum +
			read.lines.reduce(
				(n, line) => n + line.text.split(/\s+/).filter(Boolean).length,
				0,
			),
		0,
	);

/** Every page's text in page order. */
function allText(reads: Record<number, PageRead>, numbered: boolean) {
	return Object.keys(reads)
		.map(Number)
		.sort((a, b) => a - b)
		.map((page) => {
			const text = textOfLines(reads[page].lines);
			return numbered ? `[Page ${page + 1}]\n${text}` : text;
		})
		.filter(Boolean)
		.join("\n\n");
}

/**
 * Read the words off the pages, where the reader can watch it happen:
 * the page, a line sweeping down it as the engine works through it, the
 * words lighting up where they were found, and the text gathering
 * beside it. A page with words of its own gives them straight away. The
 * text is the result; saving it anywhere is the reader's choice.
 */
export function ReadText({
	source,
	original,
	docKey,
	start = 0,
	onClose,
	onSaved,
}: {
	source: ReadSource;
	original?: Reopen;
	/** Where what is read is kept; none for a password-protected file. */
	docKey?: string | null;
	/** The page to begin from, when opened from a page. */
	start?: number;
	onClose: () => void;
	onSaved?: (saved: SavedFile, size?: number) => void;
}) {
	const [phase, setPhase] = useState<Phase>("ready");
	// A message comes up over the buttons at the foot: not on them, and not
	// on Back.
	// biome-ignore lint/correctness/useExhaustiveDependencies: each phase has its own foot
	useLayoutEffect(() => {
		const foot = screen.current?.querySelector<HTMLElement>("footer");
		if (!foot) return;
		const root = document.documentElement;
		const before = root.style.getPropertyValue("--toast-bottom");
		const lift = () =>
			root.style.setProperty("--toast-bottom", `${foot.offsetHeight + 12}px`);
		lift();
		const watch = new ResizeObserver(lift);
		watch.observe(foot);
		return () => {
			watch.disconnect();
			root.style.setProperty("--toast-bottom", before);
		};
	}, [phase]);
	const initialLanguage =
		language() === "it" ? "en" : (language() as OcrLanguage);
	const ocrLanguages = LANGUAGES.filter(([code]) => code in OCR_NAMES);
	const [lang, setLang] = useState<OcrLanguages>(initialLanguage);
	const [primary, secondary = ""] = lang.split("+") as [
		OcrLanguage,
		OcrLanguage?,
	];
	/** The ordered languages of the pages read so far. */
	const readIn = useRef<OcrLanguages>(lang);
	const selected = useRef<OcrLanguages | null>(null);
	const [scope, setScope] = useState<"all" | "this">("all");
	const [cache, setReads] = useState<Record<number, PageRead>>({});
	const languages = useRef(new Map<OcrLanguages, Record<number, PageRead>>());
	const readsRef = useRef(cache);
	readsRef.current = cache;
	/** Pages the last reading could not read. */
	const [failed, setFailed] = useState<number[]>([]);
	const [shown, setShown] = useState(start);
	const [working, setWorking] = useState<number | null>(null);
	const [share, setShare] = useState(0);
	const [loading, setLoading] = useState(false);
	const [picture, setPicture] = useState<{
		page: number;
		url: string;
		ratio: number;
	} | null>(null);
	const [lit, setLit] = useState<{ page: number; line: number } | null>(null);
	const [saving, setSaving] = useState<"txt" | "docx" | "pdf" | null>(null);
	// A signed PDF: the reader is asked before its copy is saved.
	const [askSigned, setAskSigned] = useState(false);
	const reader = useRef<OcrReader | null>(null);
	const runningRef = useRef(false);
	const savingRef = useRef(false);
	const pictureUrl = useRef<string | null>(null);
	const screen = useRef<HTMLDivElement>(null);
	const textBox = useRef<HTMLDivElement>(null);
	const followText = useRef(true);
	const alive = useRef(true);
	const started = useRef(false);
	const generation = useRef<number | null>(null);

	const stop = useCallback(() => {
		reader.current?.stop();
		reader.current = null;
	}, []);
	useEffect(() => {
		alive.current = true;
		return () => {
			alive.current = false;
			stop();
		};
	}, [stop]);
	const close = useCallback(() => {
		stop();
		onClose();
	}, [stop, onClose]);
	useBackClose("read-text", true, close);
	useModalFocus(screen, close);

	// Older versions also saved empty reads: a page known to have no words
	// is in `blank`.
	useEffect(() => {
		if (!docKey) return;
		let live = true;
		let request = 0;
		let changedWhileLoading = false;
		generation.current = null;
		const refresh = async () => {
			const current = ++request;
			try {
				const { read: kept, generation: next } = await readSnapshot(docKey);
				if (!live || current !== request) return;
				if (
					changedWhileLoading ||
					(generation.current !== null && generation.current !== next)
				) {
					stop();
					started.current = false;
					languages.current.clear();
					readsRef.current = {};
					setReads({});
					setFailed([]);
					setLit(null);
					setPhase("ready");
				}
				changedWhileLoading = false;
				generation.current = next;
				if (!kept || started.current) return;
				// A previous read may have used the original, uncorrected image.
				const rotation = source.rotation ?? 0;
				const reversed = !!source.reversed && kept.rotation === rotation - 180;
				if (!reversed && rotation !== (kept.rotation ?? 0)) return;
				const pages: Record<number, PageRead> = {};
				for (const [page, lines] of Object.entries(kept.pages))
					if (lines.length)
						pages[Number(page)] = { lines, own: false, reversed };
				if (!Object.keys(pages).length) return;
				for (const page of kept.blank ?? [])
					pages[page] ??= { lines: [], own: false, reversed };
				// A slow store read must respect a selection the reader just made.
				if (!selected.current) setLang(kept.language);
				readIn.current = kept.language;
				readsRef.current = pages;
				setReads(pages);
				setPhase(
					selected.current && selected.current !== kept.language
						? "ready"
						: "done",
				);
			} catch {
				if (live && current === request)
					storeFailed(() => {
						if (live && current === request) void refresh();
					});
			}
		};
		void refresh();
		const unsubscribe = onReadsCleared(() => {
			// Never stamp an earlier scan with the generation after Clear,
			// even if the first read of its generation had failed.
			if (generation.current === null) changedWhileLoading = true;
			void refresh();
		}, docKey);
		return () => {
			live = false;
			unsubscribe();
		};
	}, [docKey, source, stop]);

	const showPicture = (page: number, bytes: Uint8Array, ratio: number) => {
		const url = URL.createObjectURL(
			new Blob([bytes as BlobPart], { type: "image/jpeg" }),
		);
		if (pictureUrl.current) URL.revokeObjectURL(pictureUrl.current);
		pictureUrl.current = url;
		setPicture({ page, url, ratio });
	};
	useEffect(
		() => () => {
			if (pictureUrl.current) {
				URL.revokeObjectURL(pictureUrl.current);
				pictureUrl.current = null;
			}
		},
		[],
	);

	// The page on show, drawn to look at. While reading, the picture
	// being read is the one shown.
	// biome-ignore lint/correctness/useExhaustiveDependencies: showPicture only sets state
	useEffect(() => {
		if (working !== null || picture?.page === shown) return;
		let live = true;
		source
			.picture(shown, LOOKING_DPI)
			.then(({ bytes, width, height }) => {
				if (live) showPicture(shown, bytes, width / height);
			})
			.catch(() => {});
		return () => {
			live = false;
		};
	}, [source, shown, working, picture?.page]);

	const pagesWanted = useMemo(
		() =>
			scope === "this"
				? [start]
				: Array.from({ length: source.pages }, (_, i) => i),
		[scope, start, source.pages],
	);
	const sameLanguage = readIn.current === lang;
	const reads = useMemo(
		() => readsInScope(cache, pagesWanted, sameLanguage),
		[cache, pagesWanted, sameLanguage],
	);
	// A page read and found to have no words is read: the back of a sheet
	// is not offered again for ever.
	const unread = pagesWanted.filter((page) => !reads[page]);
	const notRead = unread.filter((page) => failed.includes(page));
	const missing = unread.filter((page) => !failed.includes(page));

	const keep = (next: Record<number, PageRead>, language: OcrLanguages) => {
		if (!docKey) return;
		const pages: Record<string, ReadLine[]> = {};
		const blank: number[] = [];
		for (const [page, read] of Object.entries(next)) {
			if (read.own) continue;
			if (read.lines.length) pages[page] = read.lines;
			else blank.push(Number(page));
		}
		const rotation = (source.rotation ?? 0) - (next[0]?.reversed ? 180 : 0);
		const expected = generation.current;
		if (expected === null) return;
		const save = () => {
			void saveRead(
				docKey,
				Object.keys(pages).length
					? { language, pages, rotation, ...(blank.length ? { blank } : {}) }
					: null,
				expected,
			).catch(() => storeFailed(save));
		};
		save();
	};

	/** Read what has not been read; with `again`, just those pages. */
	const run = async (again?: number[]) => {
		if (runningRef.current) return;
		runningRef.current = true;
		started.current = true;
		let dirty = false;
		// Read in another language, what was read before gives way now
		// that it is being replaced, and not a moment sooner.
		const switched = lang !== readIn.current;
		if (switched) {
			// Bound cached page text even when several pairs are tried.
			if (Object.keys(readsRef.current).length)
				languages.current.set(readIn.current, readsRef.current);
			const kept = switchReadLanguage(
				readsRef.current,
				languages.current.get(lang),
			);
			languages.current.delete(lang);
			if (languages.current.size > 3) {
				const oldest = languages.current.keys().next().value;
				if (oldest) languages.current.delete(oldest);
			}
			setFailed([]);
			setLit(null);
			readsRef.current = kept;
			setReads(kept);
			readIn.current = lang;
			dirty = pagesWanted.some((page) => kept[page] && !kept[page].own);
		}
		// Nothing at all was found: every page is tried again.
		const nothing = !wordCount(
			readsInScope(readsRef.current, pagesWanted, true),
		);
		const todo =
			again ?? pagesWanted.filter((page) => nothing || !readsRef.current[page]);
		if (!todo.length) {
			if (dirty) keep(readsRef.current, lang);
			runningRef.current = false;
			setPhase("done");
			return;
		}
		// What is read again is not read yet.
		const before = { ...readsRef.current };
		for (const page of todo) delete before[page];
		readsRef.current = before;
		setReads(before);
		const bad = switched ? [] : failed.filter((page) => !todo.includes(page));
		setFailed([...bad]);
		let job = new OcrReader(lang);
		reader.current = job;
		const live = () => alive.current && reader.current === job;
		const release = holdScreen();
		setPhase("reading");
		followText.current = true;
		let unsavedPages = 0;
		let lastSavedAt = Date.now();
		let inARow = 0;
		try {
			for (const page of todo) {
				if (!live()) return;
				setWorking(page);
				setShown(page);
				setShare(0);
				let read: PageRead | null;
				try {
					read = await readPage(source, page, job, {
						live,
						onPicture: (bytes, ratio) => {
							showPicture(page, bytes, ratio);
							setLoading(true);
						},
						onProgress: (now, pass, passes) => {
							if (!live()) return;
							setLoading(false);
							const words = Math.max(
								0,
								(now - LAYOUT_SHARE) / (1 - LAYOUT_SHARE),
							);
							setShare((pass + words) / passes);
						},
					});
				} catch {
					// Stopped, which keeps what was read. Anything else is this
					// page's own trouble: it is marked, and the rest are read.
					if (!live()) return;
					bad.push(page);
					setFailed([...bad]);
					setLoading(false);
					if (++inARow === GIVE_UP) break;
					// The engine may have gone down with it: a new one goes on.
					job.stop();
					job = new OcrReader(lang);
					reader.current = job;
					continue;
				}
				if (!read || !live()) return;
				inARow = 0;
				setLoading(false);
				const next = { ...readsRef.current, [page]: read };
				readsRef.current = next;
				setReads(next);
				dirty = true;
				unsavedPages++;
				const now = Date.now();
				if (unsavedPages >= 5 || now - lastSavedAt >= 3000) {
					keep(next, lang);
					dirty = false;
					unsavedPages = 0;
					lastSavedAt = now;
				}
			}
		} finally {
			// A clear from Settings cancels this generation and may already
			// have loaded different results. A normal Stop keeps partial text.
			if (dirty && started.current) keep(readsRef.current, lang);
			release();
			job.stop();
			if (reader.current === job) reader.current = null;
			runningRef.current = false;
			if (alive.current) {
				setWorking(null);
				setLoading(false);
				setShare(0);
				if (started.current) setPhase("done");
			}
		}
	};

	const changeLanguage = (next: OcrLanguages) => {
		if (runningRef.current) return;
		selected.current = next;
		setLang(next);
		// Only what was worked out depends on the language.
		const scannedPages =
			languages.current.size > 0 ||
			Object.values(cache).some((read) => !read.own);
		if (!scannedPages) return;
		// Back to the language it was read in: nothing to do after all.
		setPhase(next === readIn.current ? "done" : "ready");
	};

	// The text follows the reading, until the reader scrolls it themself.
	const lastPage = Object.keys(reads).length;
	// biome-ignore lint/correctness/useExhaustiveDependencies: a new page has come in
	useEffect(() => {
		if (phase !== "reading" || !followText.current) return;
		const box = textBox.current;
		box?.lastElementChild?.scrollIntoView({
			block: "start",
			behavior: scrollBehavior(),
		});
	}, [lastPage, phase]);

	const light = (page: number, line: number) => {
		setLit({ page, line });
		if (working === null) setShown(page);
	};
	const fromPicture = (page: number, line: number) => {
		setLit({ page, line });
		textBox.current
			?.querySelector(`[data-line="${page}-${line}"]`)
			?.scrollIntoView({ block: "nearest", behavior: scrollBehavior() });
	};

	const copying = useRef(false);
	const copy = async (numbered: boolean) => {
		if (copying.current) return;
		copying.current = true;
		try {
			await navigator.clipboard.writeText(allText(reads, numbered));
			toast(t("Copied"));
		} catch {
			toast(t("Couldn't copy. Please try again."));
		} finally {
			copying.current = false;
		}
	};
	const saveText = async (format: "txt" | "docx") => {
		if (savingRef.current) return;
		savingRef.current = true;
		setSaving(format);
		let writing = false;
		try {
			let data: Uint8Array;
			if (format === "docx") {
				const { ocrDocx } = await import("@/lib/ocrDocx");
				if (!alive.current || latest.current !== reads) return;
				data = ocrDocx(readPages.map((page) => textOfLines(reads[page].lines)));
			} else {
				data = new TextEncoder().encode(allText(reads, false));
			}
			writing = true;
			const saved = await backend.saveFile(
				`${splitName(source.name)[0]}.${format}`,
				data,
				mimeOf(format),
				[original],
			);
			if (saved && alive.current) onSaved?.(saved, data.byteLength);
		} catch (err) {
			if (alive.current) toast(copyFailure(err, writing));
		} finally {
			savingRef.current = false;
			if (alive.current) setSaving(null);
		}
	};
	const addingNote = useRef(false);
	const [noteBusy, setNoteBusy] = useState(false);
	const toNotes = async () => {
		if (addingNote.current) return;
		addingNote.current = true;
		setNoteBusy(true);
		const made = newNote();
		made.title = splitName(source.name)[0];
		made.blocks = [
			{ kind: "text", id: blockId(), text: allText(reads, false) },
		];
		await saveNote(made)
			.then(() => alive.current && toast(t("Added to Notes")))
			.catch(() => alive.current && toast(t("Couldn't save this note")))
			.finally(() => {
				addingNote.current = false;
				if (alive.current) setNoteBusy(false);
			});
	};
	const scanned = useMemo(
		() =>
			Object.entries(reads).filter(
				([, read]) => !read.own && read.lines.length,
			),
		[reads],
	);
	const latest = useRef(reads);
	const reviewId = useId();
	latest.current = reads;
	const saveSearchable = async (signedOk = false) => {
		if (!source.pdf || !scanned.length || savingRef.current) return;
		savingRef.current = true;
		setSaving("pdf");
		let writing = false;
		try {
			const { addTextLayer, digitallySignedSliced } = await import(
				"@/lib/pdfTools"
			);
			const pdf = await source.pdf();
			if (!alive.current || latest.current !== reads) return;
			// The copy is written anew, which breaks a digital signature:
			// asked first, with the bytes already in hand for the scan.
			if (!signedOk && (await digitallySignedSliced(pdf))) {
				if (alive.current && latest.current === reads) setAskSigned(true);
				return;
			}
			const bytes = await addTextLayer(
				pdf,
				scanned.map(([page, read]) => ({
					page: Number(page),
					words: read.lines.flatMap((line) => line.words),
				})),
				{ password: source.password },
			);
			if (!alive.current || latest.current !== reads) return;
			writing = true;
			const saved = await backend.saveFile(
				copyName(source.name, t("searchable")),
				bytes,
				"application/pdf",
				[original],
			);
			if (saved && alive.current) onSaved?.(saved, bytes.byteLength);
		} catch (err) {
			if (alive.current) toast(copyFailure(err, writing));
		} finally {
			savingRef.current = false;
			if (alive.current) setSaving(null);
		}
	};

	const words = useMemo(() => wordCount(reads), [reads]);
	const readPages = useMemo(
		() =>
			Object.keys(reads)
				.map(Number)
				.sort((a, b) => a - b),
		[reads],
	);
	const onShown = reads[shown];
	const total = pagesWanted.length;
	const doneCount = total - missing.length;
	const allFailed = !!notRead.length && notRead.length === total;
	const overall = total ? (doneCount + share) / total : 0;
	const sweep = working === shown && !onShown?.lines.length;

	const status =
		phase === "reading"
			? loading
				? t("Getting ready…")
				: t("Reading page {n} of {total}", {
						n: (working ?? 0) + 1,
						total: source.pages,
					})
			: phase === "done"
				? words
					? tn(words, "{n} word found", "{n} words found")
					: allFailed
						? ""
						: t("No words were found")
				: "";

	const exporting = saving !== null || noteBusy;
	const scopePicker = source.pages > 1 && (
		<div className={s.scope}>
			<button
				type="button"
				aria-pressed={scope === "all"}
				disabled={exporting}
				onClick={() => setScope("all")}
				data-testid="read-scope-all"
			>
				{tn(source.pages, "All {n} page", "All {n} pages")}
			</button>
			<button
				type="button"
				aria-pressed={scope === "this"}
				disabled={exporting}
				onClick={() => {
					setScope("this");
					setShown(start);
				}}
				data-testid="read-scope-this"
			>
				{t("Only page {n}", { n: start + 1 })}
			</button>
		</div>
	);
	const languagePicker = (
		<div className={s.languages}>
			<label className={s.language}>
				<span>{t("Language of the document")}</span>
				<select
					aria-label={t("Language of the document")}
					value={primary}
					disabled={phase === "reading" || exporting}
					onChange={(e) =>
						changeLanguage(
							selectedLanguages(e.target.value as OcrLanguage, secondary),
						)
					}
					data-testid="read-language"
				>
					{ocrLanguages.map(([code, name]) => (
						<option key={code} value={code}>
							{name}
						</option>
					))}
				</select>
			</label>
			<label className={s.language}>
				<span>{t("Second language")}</span>
				<select
					aria-label={t("Second language")}
					value={secondary}
					disabled={phase === "reading" || exporting}
					onChange={(e) =>
						changeLanguage(
							selectedLanguages(primary, e.target.value as OcrLanguage | ""),
						)
					}
					data-testid="read-second-language"
				>
					<option value="">{t("Off")}</option>
					{ocrLanguages.map(
						([code, name]) =>
							code !== primary && (
								<option key={code} value={code}>
									{name}
								</option>
							),
					)}
				</select>
			</label>
		</div>
	);

	return createPortal(
		<div
			ref={screen}
			tabIndex={-1}
			className={s.screen}
			// biome-ignore lint/a11y/useSemanticElements: a full-screen surface, not a native dialog
			role="dialog"
			aria-modal="true"
			aria-label={t("Read text")}
			data-testid="read-text"
			data-toast-foot=""
			data-phase={phase}
		>
			<header className={s.bar} data-tauri-drag-region="deep">
				<IconButton label={t("Close")} onClick={close} data-testid="read-close">
					<ArrowLeft size={22} className="pw-flip" />
				</IconButton>
				<div className={s.title}>
					<strong>{t("Read text")}</strong>
					<span dir="auto">{source.name}</span>
				</div>
			</header>

			<div className={s.body}>
				<section
					className={s.stage}
					aria-label={t("Page {n}", { n: shown + 1 })}
				>
					<div className={s.room}>
						{picture ? (
							<div
								className={s.paper}
								style={{ "--ratio": picture.ratio } as React.CSSProperties}
								data-sweep={sweep || undefined}
								data-finding={(sweep && share === 0) || undefined}
							>
								<img
									src={picture.url}
									alt=""
									draggable={false}
									style={
										onShown?.reversed
											? { transform: "rotate(180deg)" }
											: undefined
									}
								/>
								{sweep && (
									<>
										<div
											className={s.swept}
											style={{ transform: `scaleY(${share})` }}
										/>
										<div
											className={s.beam}
											style={{ transform: `translateY(${share * 100}%)` }}
											data-testid="read-beam"
										/>
									</>
								)}
								{onShown?.lines.map((line, index) => (
									<button
										type="button"
										key={`${index}-${line.y}`}
										className={s.lineBox}
										tabIndex={0}
										aria-label={line.text}
										onKeyDown={(e) => {
											if (e.key === "Enter" || e.key === " ") {
												e.preventDefault();
												fromPicture(shown, index);
											}
										}}
										data-lit={
											(lit?.page === shown && lit.line === index) || undefined
										}
										style={
											{
												left: `${line.x * 100}%`,
												top: `${line.y * 100}%`,
												width: `${line.w * 100}%`,
												height: `${line.h * 100}%`,
												"--lean": `${line.angle ?? 0}deg`,
												animationDelay: `${Math.min(
													WORDS_MAX_MS,
													index * WORD_STEP_MS * 8,
												)}ms`,
											} as React.CSSProperties
										}
										onClick={() => fromPicture(shown, index)}
									/>
								))}
							</div>
						) : (
							<div className={s.waiting} />
						)}
					</div>
					{source.pages > 1 && (
						<div className={s.strip} data-testid="read-pages">
							{Array.from({ length: source.pages }, (_, page) => (
								<button
									key={page}
									type="button"
									className={s.chip}
									aria-current={page === shown ? "page" : undefined}
									aria-label={
										reads[page]
											? t("Page {n}, read", { n: page + 1 })
											: notRead.includes(page)
												? `${t("Page {n}", { n: page + 1 })}, ${t("Couldn't read this page")}`
												: t("Page {n}", { n: page + 1 })
									}
									data-done={reads[page] ? "" : undefined}
									data-failed={notRead.includes(page) ? "" : undefined}
									data-now={working === page ? "" : undefined}
									disabled={working !== null}
									onClick={() => setShown(page)}
								>
									{/* The number stays, so a read page can still be found;
									 * the fill and a small tick say it is read. */}
									{page + 1}
									{!!reads[page] && (
										<span className={s.chipDone} aria-hidden="true">
											<Check size={9} strokeWidth={3.5} />
										</span>
									)}
								</button>
							))}
						</div>
					)}
				</section>

				<section className={s.panel}>
					{phase === "ready" ? (
						<div className={s.start}>
							<span className={s.startIcon}>
								<ScanText size={26} />
							</span>
							<h2>{t("Get the words from these pages")}</h2>
							<p>
								{t(
									"You'll see each page being read, and its text will appear here to copy. Nothing leaves this device.",
								)}
							</p>
							{languagePicker}
							{scopePicker}
							<Button block onClick={() => run()} data-testid="read-start">
								<Play size={18} /> {t("Start reading")}
							</Button>
							<p className={s.fine}>
								{t(
									"Clear print reads best. Handwriting and faint scans can come out with mistakes.",
								)}
							</p>
						</div>
					) : (
						<>
							<div className={s.head}>
								<output aria-live="polite" data-testid="read-status">
									{status}
								</output>
								{phase === "done" && languagePicker}
							</div>
							{phase === "done" && scopePicker}
							{phase === "reading" && (
								<div className={s.track} aria-hidden="true">
									<div style={{ transform: `scaleX(${overall})` }} />
								</div>
							)}
							{phase === "done" && notRead.length > 0 && (
								<div className={s.failed} data-testid="read-failed">
									<p role="alert">
										{source.pages === 1
											? t("Couldn't read this page")
											: tn(
													notRead.length,
													"Couldn't read page {pages}",
													"Couldn't read pages {pages}",
													{ pages: pageOrder(notRead) },
												)}
									</p>
									{words > 0 && (
										<Button
											variant="secondary"
											disabled={exporting}
											onClick={() => run(notRead)}
											data-testid="read-again"
										>
											{t("Try again")}
										</Button>
									)}
								</div>
							)}
							<div
								ref={textBox}
								className={s.text}
								data-testid="read-result"
								onWheel={() => {
									followText.current = false;
								}}
								onTouchMove={() => {
									followText.current = false;
								}}
							>
								{!readPages.length && phase === "reading" && (
									<div className={s.ghost} aria-hidden="true">
										<span />
										<span />
										<span />
										<p>{t("The words will appear here.")}</p>
									</div>
								)}
								{phase === "done" &&
									readPages.some(
										(page) =>
											!reads[page].own &&
											reads[page].lines.some((line) =>
												line.words.some(
													(word) =>
														word.sure !== undefined && word.sure < DOUBTFUL,
												),
											),
									) && (
										<p className={s.doubtNote} data-testid="read-doubt">
											{t("Dotted words were hard to read. Check them.")}
										</p>
									)}
								{readPages.map((page) => (
									<article key={page} data-page={page}>
										<h3>
											{t("Page {n}", { n: page + 1 })}
											{reads[page].own && <small>{t("Its own text")}</small>}
										</h3>
										{reads[page].lines.length === 0 && (
											<p className={s.none}>{t("No words on this page.")}</p>
										)}
										{reads[page].lines.map((line, index) => (
											<button
												type="button"
												key={`${index}-${line.y}`}
												className={s.line}
												tabIndex={0}
												onKeyDown={(e) => {
													if (e.key === "Enter" || e.key === " ") {
														e.preventDefault();
														light(page, index);
													}
												}}
												dir="auto"
												data-opens={line.opens || undefined}
												data-line={`${page}-${index}`}
												data-lit={
													(lit?.page === page && lit.line === index) ||
													undefined
												}
												style={
													{
														"--at": `${Math.min(
															WORDS_MAX_MS,
															index * WORD_STEP_MS * 8,
														)}ms`,
													} as React.CSSProperties
												}
												onClick={() => light(page, index)}
											>
												{reads[page].own
													? line.text
													: line.words.map((word, i) => (
															<span
																key={i}
																className={
																	word.sure !== undefined &&
																	word.sure < DOUBTFUL
																		? s.doubtful
																		: undefined
																}
															>
																{i ? " " : ""}
																{word.text}
															</span>
														))}
											</button>
										))}
									</article>
								))}
							</div>
						</>
					)}
				</section>
			</div>

			{phase === "reading" && (
				<footer className={s.actions}>
					<span className={s.hint}>
						{t("You can stop at any time and keep what's been read.")}
					</span>
					<Button variant="secondary" onClick={stop} data-testid="read-stop">
						<Square size={16} /> {t("Stop")}
					</Button>
				</footer>
			)}
			{phase === "done" && words > 0 && (
				<footer className={`${s.actions} ${s.withLink}`}>
					{source.pdf && scanned.length > 0 && copyNote(source.protection) && (
						<p className={s.copyNote} data-testid="copy-note">
							{copyNote(source.protection)}
						</p>
					)}
					{missing.length > 0 && (
						<Button
							onClick={() => run()}
							disabled={exporting}
							data-testid="read-more"
						>
							<Play size={16} />
							{tn(missing.length, "Read {n} more page", "Read {n} more pages")}
						</Button>
					)}
					<Button
						variant={missing.length ? "secondary" : "primary"}
						onClick={() => copy(false)}
						data-testid="read-copy"
					>
						<Copy size={16} /> {t("Copy all")}
					</Button>
					<Button
						variant="secondary"
						onClick={() => void saveText("txt")}
						disabled={exporting}
						aria-busy={saving === "txt" || undefined}
						data-testid="read-save-text"
					>
						<Download size={16} /> {t("Save as text")}
					</Button>
					<Button
						variant="secondary"
						onClick={() => void saveText("docx")}
						disabled={exporting}
						aria-busy={saving === "docx" || undefined}
						data-testid="read-save-word"
					>
						<FileText size={16} />
						{saving === "docx" ? t("Saving…") : t("Save as Word")}
					</Button>
					<Button
						variant="secondary"
						onClick={toNotes}
						disabled={exporting}
						aria-busy={noteBusy || undefined}
						data-testid="read-notes"
					>
						<NotebookPen size={16} /> {t("Add to Notes")}
					</Button>
					{source.pdf && scanned.length > 0 && (
						<Button
							variant="secondary"
							onClick={() => void saveSearchable()}
							disabled={exporting}
							aria-busy={saving === "pdf" || undefined}
							data-testid="read-save-pdf"
						>
							<FileSearch size={16} />
							{saving === "pdf" ? t("Saving…") : t("Save a searchable PDF")}
						</Button>
					)}
					<button
						type="button"
						className={s.link}
						onClick={() => copy(true)}
						data-testid="read-copy-ai"
					>
						{t("Copy with page numbers, for an AI assistant")}
					</button>
				</footer>
			)}
			<Dialog
				open={askSigned}
				title={t("Save a searchable PDF")}
				onClose={() => setAskSigned(false)}
				testId="read-signed-warning"
				actions={
					askSigned ? (
						<>
							<Button variant="ghost" onClick={() => setAskSigned(false)}>
								{t("Cancel")}
							</Button>
							<Button
								onClick={() => {
									setAskSigned(false);
									void saveSearchable(true);
								}}
								data-testid="read-signed-save"
								aria-describedby={reviewId}
							>
								{t("Save")}
							</Button>
						</>
					) : undefined
				}
			>
				{askSigned && (
					<ExportSummary id={reviewId} total={source.pages}>
						<CopyWarnings signed protection={source.protection} />
						{t("A new PDF is made; the file you opened stays as it was.")}
					</ExportSummary>
				)}
			</Dialog>
			{phase === "done" && !words && (
				<footer className={s.actions}>
					<Button onClick={() => run()} data-testid="read-more">
						<Play size={16} />
						{t("Try again")}
					</Button>
				</footer>
			)}
		</div>,
		document.body,
	);
}
