import {
	type PickedFile,
	type SavedFile,
	backend,
	requestForSaved,
} from "@/lib/backend";
import { unreadNote } from "@/lib/errors";
import { byName } from "@/lib/fileName";
import { formatFromName } from "@/lib/formats";
import { t, tn } from "@/lib/i18n";
import { scrollBehavior } from "@/lib/motion";
import { holdOpen, holdSources } from "@/lib/openFiles";
import { PAGE_CANVAS } from "@/lib/pageCanvas";
import { openPdf } from "@/lib/pdfEngine";
import type { Protection } from "@/lib/pdfTools";
import { copyNote } from "@/lib/protection";
import { sniffFormat } from "@/lib/sniff";
import type { OpenRequest, Reopen } from "@/lib/types";
import { PasswordDialog } from "@/screens/viewer/Dialogs";
import { Button, IconButton, toast } from "@/ui";
import {
	ArrowDown,
	ArrowDownAZ,
	ArrowUp,
	Check,
	FilePlus2,
	FileText,
	Image,
	X,
} from "lucide-react";
import type { PDFDocumentProxy } from "pdfjs-dist";
import {
	type CSSProperties,
	type ReactNode,
	type RefObject,
	createContext,
	forwardRef,
	useCallback,
	useContext,
	useEffect,
	useLayoutEffect,
	useRef,
	useState,
} from "react";
import s from "./Tools.module.css";
import { useKeepSaved } from "./saved";

/** A file a tool works on, read into memory. */
export interface ToolFile {
	attachments?: number;
	hasForm?: boolean;
	key: number;
	name: string;
	bytes: Uint8Array;
	/** PDFs: how many pages, and the password it was opened with. */
	pages?: number;
	password?: string;
	/** PDFs: what a copy of it will not keep, to say before saving one. */
	protection?: Protection | null;
	/** Pictures: its pages as JPEG or PNG, read when it came in, so a
	 * picture nothing here can read is refused then (pagePictures). */
	pictures?: Array<{ bytes: Uint8Array; type: "jpg" | "png" }>;
	/** Where it was read from, so a copy is never saved over it. */
	reopen?: Reopen;
}

let keys = 0;
let lists = 0;

/** What the tools take in. */
export type Takes = "pdf" | "image" | "any";

/** The most files one pick adds: a few hundred pictures is a book. */
export const MOST_AT_ONCE = 200;

/** Ask for a PDF's password until it opens or the reader gives up. */
function usePassword() {
	const [asking, setAsking] = useState<{
		name: string;
		wrong: boolean;
		answer: (password: string | null) => void;
	} | null>(null);
	const ask = useCallback(
		(name: string, wrong: boolean) =>
			new Promise<string | null>((answer) =>
				setAsking({ name, wrong, answer }),
			),
		[],
	);
	const dialog = asking ? (
		<PasswordDialog
			open
			name={asking.name}
			wrong={asking.wrong}
			onSubmit={(password) => {
				setAsking(null);
				asking.answer(password);
			}}
			onCancel={() => {
				setAsking(null);
				asking.answer(null);
			}}
			testId="tool"
		/>
	) : null;
	return { ask, dialog };
}

/**
 * The files a tool works on: picked (many at once, for a tool that puts
 * `several` together) or handed in, kept in order, moved up and down,
 * sorted by name, taken away. PDFs are opened to count their pages,
 * asking for a password when one is needed.
 */
export function useToolFiles(
	takes: Takes,
	initial?: OpenRequest,
	{
		several = false,
		countAttachments = false,
		rewrites = true,
	}: {
		several?: boolean;
		countAttachments?: boolean;
		rewrites?: boolean;
	} = {},
) {
	const [files, setFiles] = useState<ToolFile[]>([]);
	const [busy, setBusy] = useState(false);
	const [selecting, setSelecting] = useState(false);
	const signatures = useSignedNames(
		files,
		takes === "pdf" && rewrites && (!several || !selecting),
	);
	type Missing = { ready: PickedFile; index: number; name?: string };
	const [missing, setMissing] = useState<Missing[]>([]);
	const [excess, setExcess] = useState(0);
	/** Files of one pick coming in, one after another. */
	const [adding, setAdding] = useState<{ done: number; total: number } | null>(
		null,
	);
	const picking = useRef(false);
	const alive = useRef(true);
	const password = usePassword();

	useEffect(() => {
		alive.current = true;
		return () => {
			alive.current = false;
		};
	}, []);

	// What the tool works on is open: a copy it saves never goes over it.
	const [owner] = useState(() => `tool-files-${++lists}`);
	const opening = useRef(new Map<number, () => void>());
	useLayoutEffect(() => {
		holdOpen(
			owner,
			files.map((f) => f.reopen),
		);
		for (const { key } of files) {
			opening.current.get(key)?.();
			opening.current.delete(key);
		}
	}, [owner, files]);
	useLayoutEffect(() => {
		const pending = opening.current;
		return () => {
			holdOpen(owner, []);
			for (const release of pending.values()) release();
			pending.clear();
		};
	}, [owner]);

	const adopt = useCallback(
		async (request: OpenRequest, index?: number) => {
			setBusy(true);
			// Keep a managed original safe during decoding and password
			// prompts, until the file list takes over or this read fails.
			const key = ++keys;
			const release = holdSources([request.reopen]);
			opening.current.set(key, release);
			let accepted = false;
			try {
				const bytes = new Uint8Array(await backend.read(request.reopen));
				if (!alive.current) return;
				const format = sniffFormat(bytes.buffer as ArrayBuffer, request.name);
				if (takes === "pdf" && format !== "pdf") {
					toast(t("{name} isn't a PDF", { name: request.name }));
					return;
				}
				if (takes === "image" && format !== "image") {
					toast(t("{name} isn't a picture", { name: request.name }));
					return;
				}
				if (takes === "any" && format !== "pdf" && format !== "image") {
					toast(t("{name} isn't a PDF or a picture", { name: request.name }));
					return;
				}
				const file: ToolFile = {
					key,
					name: request.name,
					bytes,
					reopen: request.reopen,
				};
				if (takes === "image") {
					// Read now: a HEIC, TIFF or SVG this device cannot draw is
					// refused here, not after "Make a PDF".
					const { pagePictures } = await import("./pagePictures");
					const pictures = await pagePictures(bytes, request.name).catch(
						() => null,
					);
					if (!alive.current) return;
					if (!pictures) {
						toast(t("{name} isn't a picture", { name: request.name }));
						return;
					}
					file.pictures = pictures;
				}
				if (format === "pdf" && takes !== "image") {
					let tried: string | undefined;
					const { ToolError, pdfInfo, pdfProtection } = await import(
						"@/lib/pdfTools"
					);
					if (!alive.current) return;
					let wrong = false;
					for (;;) {
						try {
							const info = await pdfInfo(bytes, tried, countAttachments);
							if (!alive.current) return;
							file.pages = info.pages;
							file.attachments = info.attachments;
							file.hasForm = info.hasForm;
							file.password = tried;
							file.protection = pdfProtection({
								password: tried,
								protected: info.protected,
							});
							break;
						} catch (err) {
							if (!alive.current) return;
							if (!(err instanceof ToolError) || err.reason !== "password") {
								toast(unreadNote(err, request.name));
								return;
							}
							const answer = await password.ask(request.name, wrong);
							if (!alive.current || answer === null) return;
							tried = answer;
							wrong = true;
						}
					}
				}
				if (alive.current) {
					accepted = true;
					setFiles((list) => {
						const next = [...list];
						next.splice(index ?? list.length, 0, file);
						return next;
					});
					return true;
				}
			} catch (err) {
				if (alive.current) toast(unreadNote(err, request.name));
			} finally {
				if (!accepted) {
					opening.current.delete(key);
					release();
				}
				if (alive.current) setBusy(false);
			}
		},
		[takes, password.ask, countAttachments],
	);

	const given = useRef(false);
	useEffect(() => {
		if (initial && !given.current) {
			given.current = true;
			adopt(initial);
		}
	}, [initial, adopt]);

	const add = async (retry = false) => {
		if (picking.current || busy || (!retry && (missing.length || excess)))
			return;
		picking.current = true;
		setSelecting(true);
		try {
			if (!several) {
				const picked = await backend.pickFile();
				if (picked && alive.current) await adopt(picked);
				return;
			}
			let taken = missing;
			if (!retry) {
				const picked = await backend.pickFiles({ pictures: takes === "image" });
				if (!alive.current) return;
				if (picked.length > MOST_AT_ONCE)
					toast(t("Only the first {n} were added", { n: MOST_AT_ONCE }));
				setExcess(Math.max(0, picked.length - MOST_AT_ONCE));
				taken = picked.slice(0, MOST_AT_ONCE).map((ready, i) => ({
					ready,
					index: files.length + i,
				}));
			}
			// Remember original slots until the reader explicitly skips missing
			// inputs. Retrying never appends a recovered first file at the end.
			const failed: Missing[] = [];
			for (const [i, entry] of taken.entries()) {
				if (!alive.current) return;
				setAdding({ done: i + 1, total: taken.length });
				let request: OpenRequest | undefined;
				try {
					request = await entry.ready();
					if (!alive.current) return;
					if (await adopt(request, entry.index - failed.length)) continue;
				} catch {
					// A lazy platform read failed before it supplied a name.
				}
				failed.push({ ...entry, name: request?.name ?? entry.name });
			}
			if (alive.current) setMissing(failed);
		} catch {
			if (alive.current)
				toast(t("Couldn't show your files. Please try again."));
		} finally {
			picking.current = false;
			if (alive.current) {
				setAdding(null);
				setSelecting(false);
			}
		}
	};
	const sortByName = () => setFiles((list) => byName(list));
	const move = (key: number, by: -1 | 1) =>
		setFiles((list) => {
			const at = list.findIndex((f) => f.key === key);
			const to = at + by;
			if (at < 0 || to < 0 || to >= list.length) return list;
			const next = [...list];
			[next[at], next[to]] = [next[to], next[at]];
			return next;
		});
	const remove = (key: number) =>
		setFiles((list) => list.filter((f) => f.key !== key));
	return {
		files,
		...signatures,
		busy: busy || selecting || adding !== null,
		blocked:
			busy || selecting || adding !== null || !!(missing.length || excess),
		missing,
		excess,
		skip: () => {
			setMissing([]);
			setExcess(0);
		},
		retry: () => add(true),
		adding,
		takes,
		several,
		add: () => add(),
		move,
		remove,
		sortByName,
		dialog: password.dialog,
	};
}

/** Told whether the tool on show has a file in it. */
export const FilePicked = createContext<(picked: boolean) => void>(() => {});

/** The files, in order, with a button to add one. */
export function FileList({
	kit,
	several,
	addLabel,
	disabled = false,
	onRemove,
	left,
}: {
	kit: ReturnType<typeof useToolFiles>;
	/** Several files, in an order the reader sets. */
	several: boolean;
	addLabel: string;
	/** Locked while the tool is running. */
	disabled?: boolean;
	/** Custom remove handler (e.g. to guard unsaved edits with askLeave). */
	onRemove?: (key: number) => void;
	/** How many of the one file's pages are left, once some are out. */
	left?: number;
}) {
	const { files, busy, add, move, remove, adding, sortByName } = kit;
	const handleRemove = onRemove ?? remove;
	const locked = kit.blocked || disabled;
	const onPicked = useContext(FilePicked);
	const any = files.length > 0 || busy;
	useEffect(() => {
		onPicked(any);
		return () => onPicked(false);
	}, [any, onPicked]);
	return (
		<div className={s.files} aria-busy={busy}>
			{!busy && (kit.missing.length > 0 || kit.excess > 0) && (
				<div data-testid="tool-missing">
					<p role="alert" className={s.error}>
						{t("Files not added · {n}", { n: kit.missing.length + kit.excess })}{" "}
						<bdi>
							{kit.missing
								.map((file) => file.name)
								.filter(Boolean)
								.join(", ")}
						</bdi>
					</p>
					{kit.missing.length > 0 && (
						<Button variant="secondary" onClick={kit.retry} disabled={disabled}>
							{t("Try again")}
						</Button>
					)}
					<Button variant="ghost" onClick={kit.skip} disabled={disabled}>
						{t("Skip")}
					</Button>
				</div>
			)}
			{several && files.length > 0 && (
				<div className={s.fileHeading}>
					<Check size={16} />
					<span>{t("Selected files")}</span>
					{files.length > 2 && (
						<button
							type="button"
							className={s.sortFiles}
							onClick={sortByName}
							disabled={locked}
							data-testid="tool-files-sort"
						>
							<ArrowDownAZ size={15} />
							{t("Sort by name")}
						</button>
					)}
				</div>
			)}
			{files.map((file, i) => (
				<div
					key={file.key}
					className={s.fileRow}
					data-one={!several || undefined}
					data-testid="tool-file"
				>
					<span className={s.fileBadge} aria-hidden="true">
						{several ? i + 1 : <FileText size={20} />}
					</span>
					<span className={s.fileName} dir="auto">
						{file.name}
					</span>
					{file.pages !== undefined && (
						<span className={s.fileMeta}>
							{left !== undefined && left !== file.pages
								? t("{n} of {total} pages", { n: left, total: file.pages })
								: tn(file.pages, "{n} page", "{n} pages")}
						</span>
					)}
					{several && files.length > 1 && (
						<>
							<IconButton
								label={t("Move up")}
								disabled={i === 0 || locked}
								onClick={() => move(file.key, -1)}
								data-testid="tool-file-up"
							>
								<ArrowUp size={18} />
							</IconButton>
							<IconButton
								label={t("Move down")}
								disabled={i === files.length - 1 || locked}
								onClick={() => move(file.key, 1)}
							>
								<ArrowDown size={18} />
							</IconButton>
						</>
					)}
					<IconButton
						label={t("Remove {name}", { name: file.name })}
						disabled={locked}
						onClick={() => handleRemove(file.key)}
						data-testid="tool-file-remove"
					>
						<X size={18} />
					</IconButton>
				</div>
			))}
			{(several || !files.length) && (
				<div className={!files.length ? s.pickZone : s.addMore}>
					{!files.length && (
						<>
							<span className={s.pickIcon}>
								{kit.takes === "image" ? (
									<Image size={30} />
								) : (
									<FilePlus2 size={30} />
								)}
							</span>
							<h3>
								{kit.takes === "pdf"
									? t("Start with your PDF")
									: kit.takes === "any"
										? t("Start with a PDF or a picture")
										: t("Start with your pictures")}
							</h3>
							<p>{t("Choose a file from your device to get started.")}</p>
						</>
					)}
					<Button
						variant={files.length ? "secondary" : "primary"}
						onClick={add}
						disabled={locked}
						data-testid="tool-add"
					>
						<FilePlus2 size={18} />{" "}
						{adding
							? t("Adding {n} of {total}…", {
									n: adding.done,
									total: adding.total,
								})
							: busy
								? t("Opening…")
								: addLabel}
					</Button>
				</div>
			)}
		</div>
	);
}

/** Run a tool and save what it made, saying how it went. */
export function useRun(
	onOpen?: (request: OpenRequest) => void,
	revision?: string,
	files?: Array<Pick<ToolFile, "reopen">>,
) {
	// Tools without a custom draft still need to invalidate the old
	// result when their file is removed or replaced with a namesake.
	const snapshot =
		revision ?? files?.map((f) => ("key" in f ? f.key : "")).join(",");
	const current = useRef(snapshot);
	current.current = snapshot;
	const [running, setRunning] = useState(false);
	const inFlight = useRef(false);
	const alive = useRef(true);
	useEffect(() => {
		alive.current = true;
		return () => {
			alive.current = false;
		};
	}, []);
	const [result, setResult] = useState<(SavedFile & { size: number }) | null>(
		null,
	);
	const [error, setError] = useState("");
	const completed = useRef(snapshot);
	const keepSaved = useKeepSaved();
	const run = async (
		make: () => Promise<{
			name: string;
			bytes: Uint8Array;
			mime: string;
		} | null>,
	): Promise<SavedFile | null> => {
		if (inFlight.current || current.current !== snapshot) return null;
		inFlight.current = true;
		setRunning(true);
		setResult(null);
		setError("");
		try {
			const made = await make();
			// The tool found nothing to save, and says so itself.
			if (!made || !alive.current || current.current !== snapshot) return null;
			const saved = await backend.saveFile(
				made.name,
				made.bytes,
				made.mime,
				files?.map((f) => f.reopen),
			);
			if (saved) keepSaved(saved, made.bytes.length);
			if (!alive.current || current.current !== snapshot) return null;
			completed.current = snapshot;
			setResult(saved ? { ...saved, size: made.bytes.length } : null);
			return saved;
		} catch (err) {
			if (!alive.current || current.current !== snapshot) return null;
			completed.current = snapshot;
			const said = err as { reason?: unknown; file?: unknown } | null;
			const message =
				err instanceof Error && said?.reason === "password"
					? t("This PDF's password is needed to save a copy")
					: err instanceof Error &&
							said?.reason === "unread" &&
							typeof said.file === "string"
						? t("{name} couldn't be read", { name: said.file })
						: t(
								"Couldn't save a copy. Try another folder, or free some space.",
							);
			setError(message);
			return null;
		} finally {
			inFlight.current = false;
			if (alive.current) setRunning(false);
		}
	};
	// What came of it is said once, where it stays, over the button that was
	// pressed: brought into view, where a long tool has it out of sight.
	const outcome = useRef<HTMLElement>(null);
	const over = !!result || !!error;
	useEffect(() => {
		if (over)
			outcome.current?.scrollIntoView({
				block: "nearest",
				behavior: scrollBehavior(),
			});
	}, [over]);
	// It was made with the choices as they were: change one, and it is no
	// longer what the button would make.
	useEffect(() => {
		if (!result || revision !== undefined) return;
		const changed = (e: Event) => {
			const at = e.target as Element | null;
			if (e.type === "change" || at?.closest?.("[role=radio],[role=switch]"))
				setResult(null);
		};
		document.addEventListener("change", changed);
		document.addEventListener("click", changed);
		return () => {
			document.removeEventListener("change", changed);
			document.removeEventListener("click", changed);
		};
	}, [result, revision]);
	const currentResult = completed.current === snapshot;
	const feedback =
		currentResult && result ? (
			<SavedCard
				ref={outcome as RefObject<HTMLOutputElement>}
				saved={result}
				size={result.size}
				onOpen={onOpen}
			/>
		) : currentResult && error ? (
			<p
				ref={outcome as RefObject<HTMLParagraphElement>}
				className={s.error}
				role="alert"
			>
				{error}
			</p>
		) : null;
	return { running, run, feedback };
}

/** A copy was saved, under this name: said where it stays. */
export const SavedCard = forwardRef<
	HTMLOutputElement,
	{
		saved: SavedFile;
		size: number;
		onOpen?: (request: OpenRequest) => void;
	}
>(function SavedCard({ saved, size, onOpen }, ref) {
	const request = requestForSaved(saved, size);
	const file = saved.reopen && {
		name: saved.name,
		format: formatFromName(saved.name),
		reopen: saved.reopen,
	};
	const can = file && backend.abilities(file);
	const sharing = useRef(false);
	const share = async () => {
		if (!file || sharing.current) return;
		sharing.current = true;
		try {
			await backend.share(file);
		} catch {
			toast(t("Couldn't share this file. Save a copy and send that instead."));
		} finally {
			sharing.current = false;
		}
	};
	return (
		<output ref={ref} className={s.result} data-testid="tool-saved">
			<Check size={20} />
			<span>{t("Saved as {name}", { name: saved.name })}</span>
			{can?.share && !can.shareIsDownload && (
				<Button
					variant="ghost"
					onClick={() => void share()}
					data-testid="saved-share"
				>
					{t("Share")}
				</Button>
			)}
			{request && onOpen && (
				<Button variant="secondary" onClick={() => onOpen(request)}>
					{t("Open")}
				</Button>
			)}
		</output>
	);
});

/** A PDF opened for drawing its pages, while it is in use. */
export function usePdf(file: ToolFile | undefined) {
	const [doc, setDoc] = useState<PDFDocumentProxy | null>(null);
	useEffect(() => {
		setDoc(null);
		if (!file) {
			return;
		}
		let alive = true;
		let opened: PDFDocumentProxy | null = null;
		openPdf(file.bytes, file.password)
			.then((d) => {
				opened = d;
				if (alive) setDoc(d);
				else d.destroy();
			})
			.catch((err) => {
				if (alive) toast(unreadNote(err, file.name));
			});
		return () => {
			alive = false;
			opened?.destroy();
		};
	}, [file]);
	return doc;
}

const thumbListeners = new Map<Element, (near: boolean) => void>();
let thumbObserver: IntersectionObserver | null = null;

function observeThumb(
	el: Element,
	onChange: (near: boolean) => void,
): () => void {
	if (!thumbObserver) {
		thumbObserver = new IntersectionObserver(
			(entries) => {
				for (const entry of entries) {
					thumbListeners.get(entry.target)?.(entry.isIntersecting);
				}
			},
			{ rootMargin: "300px 0px" },
		);
	}
	thumbListeners.set(el, onChange);
	thumbObserver.observe(el);
	return () => {
		thumbObserver?.unobserve(el);
		thumbListeners.delete(el);
		if (thumbListeners.size === 0) {
			thumbObserver?.disconnect();
			thumbObserver = null;
		}
	};
}

const MAX_THUMB_RENDERS = 4;
interface ThumbJob {
	cancelled: boolean;
	start: () => Promise<void>;
}
const thumbQueue: ThumbJob[] = [];
let activeThumbRenders = 0;

function pumpThumbQueue() {
	while (activeThumbRenders < MAX_THUMB_RENDERS && thumbQueue.length > 0) {
		const job = thumbQueue.shift();
		if (!job || job.cancelled) continue;
		activeThumbRenders++;
		job
			.start()
			.catch(() => {})
			.finally(() => {
				activeThumbRenders--;
				pumpThumbQueue();
			});
	}
}

function enqueueThumb(start: () => Promise<void>): () => void {
	const job: ThumbJob = { cancelled: false, start };
	thumbQueue.push(job);
	pumpThumbQueue();
	return () => {
		job.cancelled = true;
		const at = thumbQueue.indexOf(job);
		if (at >= 0) thumbQueue.splice(at, 1);
	};
}

/** A page drawn small, turned by `turn` degrees. */
export function PageThumb({
	doc,
	page,
	turn = 0,
	width = 120,
}: {
	doc: PDFDocumentProxy;
	page: number;
	turn?: number;
	width?: number;
}) {
	const canvas = useRef<HTMLCanvasElement>(null);
	const [shape, setShape] = useState(1 / 1.41);
	const [near, setNear] = useState(false);

	useEffect(() => {
		const el = canvas.current;
		if (!el) return;
		return observeThumb(el, setNear);
	}, []);

	useEffect(() => {
		const el = canvas.current;
		if (!near) {
			if (el && (el.width || el.height)) {
				el.width = 0;
				el.height = 0;
			}
			return;
		}
		let alive = true;
		let task: { cancel(): void; promise: Promise<void> } | null = null;
		const cancelQueued = enqueueThumb(async () => {
			if (!alive) return;
			const proxy = await doc.getPage(page + 1);
			const target = canvas.current;
			const ctx = target?.getContext("2d", PAGE_CANVAS);
			if (!alive || !target || !ctx) return;
			const base = proxy.getViewport({
				scale: 1,
				rotation: (proxy.rotate + turn) % 360,
			});
			setShape(base.width / base.height);
			const density = Math.min(2, window.devicePixelRatio || 1);
			const viewport = proxy.getViewport({
				scale: (width * density) / base.width,
				rotation: (proxy.rotate + turn) % 360,
			});
			target.width = Math.ceil(viewport.width);
			target.height = Math.ceil(viewport.height);
			task = proxy.render({ canvasContext: ctx, viewport });
			await task.promise.catch(() => {});
		});
		return () => {
			alive = false;
			cancelQueued();
			task?.cancel();
		};
	}, [doc, page, turn, width, near]);

	// Release GPU/RAM backing store on unmount.
	useEffect(() => {
		const el = canvas.current;
		return () => {
			if (el) {
				el.width = 0;
				el.height = 0;
			}
		};
	}, []);

	return (
		<canvas
			ref={canvas}
			className={s.thumb}
			style={{ width, height: width / shape }}
		/>
	);
}

/** What a copy of the files picked will not keep (a password, limits on
 * what a reader may do), said once each. Nothing for files that are not
 * protected. */
export function CopyNote({ files }: { files: ToolFile[] }) {
	const notes = [...new Set(files.map((f) => copyNote(f.protection)))].filter(
		(note): note is string => note !== null,
	);
	return (
		<>
			{notes.map((note) => (
				<p key={note} className={s.copyNote} data-testid="copy-note">
					{note}
				</p>
			))}
		</>
	);
}

/** A fast save must not outrun the warning. Keep the panel and preview
 * usable during the sliced scan, and remember only completed file keys. */
export function useSignedNames(files: ToolFile[], enabled: boolean) {
	const [checked, setChecked] = useState(new Map<number, boolean>());
	const checkingSignatures =
		enabled && files.some((file) => !checked.has(file.key));
	useEffect(() => {
		if (!checkingSignatures) return;
		let live = true;
		let name = files[0].name;
		(async () => {
			const { digitallySignedSliced } = await import("@/lib/pdfTools");
			const next = new Map<number, boolean>();
			for (const file of files) {
				name = file.name;
				const signed =
					checked.get(file.key) ??
					(await digitallySignedSliced(file.bytes, () => !live));
				if (!live) return;
				next.set(file.key, signed);
			}
			if (live) setChecked(next);
		})().catch((error) => {
			if (live)
				toast(unreadNote(error, name), {
					label: t("Try again"),
					run: () => {
						if (live) setChecked((previous) => new Map(previous));
					},
				});
		});
		return () => {
			live = false;
		};
	}, [files, checkingSignatures, checked]);
	const signedNames = [
		...new Set(
			files.filter((file) => checked.get(file.key)).map((file) => file.name),
		),
	];
	return { checkingSignatures, signedNames };
}

/** A copy of a digitally signed PDF no longer matches its signature:
 * said before the tool runs, once for each such file. The file itself
 * is not touched, and stays signed. */
export function SignedNote({
	names,
	checking,
}: { names: string[]; checking: boolean }) {
	return (
		<>
			{checking && (
				<p className={s.hint}>
					<output>{t("Checking signatures")}</output>
				</p>
			)}
			{names.map((name) => (
				<p key={name} className={s.copyNote} data-testid="signed-note">
					{t(
						"“{name}” has a digital signature. The copy won't keep it valid. The original file is unchanged.",
						{ name },
					)}
				</p>
			))}
		</>
	);
}

/** The button that runs a tool, at the foot of its panel. Once it can
 * be pressed it stays on the screen, however long the choices above it. */
export function Go({
	label,
	describedBy,
	disabled,
	running,
	onClick,
}: {
	label: string;
	describedBy?: string;
	disabled: boolean;
	running: boolean;
	onClick: () => void;
}) {
	return (
		<div className={s.go} data-ready={!disabled || running || undefined}>
			<Button
				onClick={onClick}
				disabled={disabled || running}
				aria-busy={running || undefined}
				aria-describedby={describedBy}
				data-testid="tool-go"
			>
				{running ? t("Working…") : label}
			</Button>
		</div>
	);
}

/** A choice of a few, as a row of buttons. */
export function Choice<T extends string>({
	label,
	labelHidden = false,
	note,
	value,
	onChange,
	options,
	testId,
}: {
	label: string;
	/** Its one choice says it all: the label is only read out. */
	labelHidden?: boolean;
	/** Something to compare the choices with, across from the label. */
	note?: ReactNode;
	value: T;
	onChange: (value: T) => void;
	options: Array<[T, string]>;
	testId: string;
}) {
	const at = options.findIndex(([v]) => v === value);
	const box = useRef<HTMLDivElement>(null);
	// Side by side while every choice fits on one line; else one under
	// another, so long words in some languages never run into each other.
	const [stacked, setStacked] = useState(false);
	const words = options.map(([, text]) => text).join("\n");
	// biome-ignore lint/correctness/useExhaustiveDependencies: measured again when the words change
	useLayoutEffect(() => {
		const el = box.current;
		if (!el) return;
		const measure = () => {
			const texts = [...el.querySelectorAll<HTMLElement>("button > span")];
			const widest = Math.max(...texts.map((text) => text.offsetWidth));
			const each = (el.clientWidth - 8 - (texts.length - 1) * 4) / texts.length;
			setStacked(texts.length > 1 && widest + 12 > each);
		};
		measure();
		if (typeof ResizeObserver === "undefined") return;
		const watch = new ResizeObserver(measure);
		watch.observe(el);
		return () => watch.disconnect();
	}, [words]);
	return (
		<>
			{!labelHidden && (
				<div className={s.choiceHead}>
					<span className={s.label}>{label}</span>
					{note}
				</div>
			)}
			<div
				ref={box}
				className={s.ways}
				hidden={!options.length}
				data-stacked={stacked || undefined}
				role="radiogroup"
				aria-label={label}
				// None of these is chosen: the choice is in another row.
				data-none={at < 0 || undefined}
				// The sliding pill behind the chosen one: how many, and which.
				style={
					{
						"--n": options.length,
						"--i": Math.max(0, at),
					} as CSSProperties
				}
			>
				{options.map(([v, text]) => (
					<button
						key={v}
						type="button"
						// biome-ignore lint/a11y/useSemanticElements: a row of buttons with radio semantics
						role="radio"
						aria-checked={value === v}
						className={s.way}
						onClick={() => onChange(v)}
						data-testid={`${testId}-${v}`}
					>
						<span>{text}</span>
					</button>
				))}
			</div>
		</>
	);
}
