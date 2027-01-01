import { backend, formatBytes } from "@/lib/backend";
import { isBackupFile } from "@/lib/backupFile";
import { type OpenFailure, classifyError, failureCopy } from "@/lib/errors";
import {
	type OtherKind,
	otherKind,
	otherKindOf,
	otherKindWords,
} from "@/lib/fileKinds";
import {
	type FileFormat,
	formatFromName,
	friendlyName,
	isLargeFile,
} from "@/lib/formats";
import { t } from "@/lib/i18n";
import type { DecryptResult } from "@/lib/parseWorker";
import {
	type PdfStreamSource,
	canStream,
	largePdfSource,
} from "@/lib/pdfRange";
import { placeKey } from "@/lib/places";
import { capturePositions } from "@/lib/positionCapture";
import { isEncryptedPackage, sniffFormat } from "@/lib/sniff";
import type { OpenRequest, Position } from "@/lib/types";
import { holdScreen } from "@/lib/wake";
import { LeaveScope, askLeave } from "@/state/leave";
import { flushPlaces, loadPlaces, placeOf, setPlace } from "@/state/places";
import { useIsRecent, useRecentsActions } from "@/state/recents";
import { useSetting } from "@/state/settings";
import { Button, Dialog, ErrorArt, OpeningView } from "@/ui";
import {
	Component,
	type ComponentType,
	type ReactNode,
	Suspense,
	lazy,
	useCallback,
	useContext,
	useEffect,
	useLayoutEffect,
	useMemo,
	useRef,
	useState,
} from "react";
import { Elsewhere } from "../files/Elsewhere";
import { PasswordDialog } from "./Dialogs";
import { FileChangedBar, useFileChanged } from "./FileChanged";
import { type ViewerFile, ViewerFileContext } from "./FileMenu";
import styles from "./Pane.module.css";
import type { KeptMarks } from "./carriedMarks";
import { useOpenedOnce } from "./openedOnce";
import { type Pane, PaneContext, docPanelId, docTabId } from "./pane";
import { runWorker } from "./runWorker";
import type { ViewerProps } from "./types";

/** Formats that are containers inside (a zip, or an older kind): with
 * nothing in them that can be read, they are damaged. */
const PACKED_FORMATS: ReadonlySet<FileFormat> = new Set<FileFormat>([
	"docx",
	"xlsx",
	"pptx",
	"odt",
	"ods",
	"odp",
	"epub",
	"cbz",
	"zip",
	"msg",
	"pages",
	"numbers",
	"key",
]);

// Each engine is its own chunk: opening a spreadsheet never loads pdf.js.
const VIEWERS: Partial<Record<FileFormat, ComponentType<ViewerProps>>> = {};
const pdf = lazy(() => import("./PdfView"));
const docx = lazy(() => import("./DocxView"));
const sheet = lazy(() => import("./SheetView"));
const slides = lazy(() => import("./SlidesView"));
const reflow = lazy(() => import("./ReflowView"));
const epub = lazy(() => import("./EpubView"));
const contacts = lazy(() => import("./ContactsView"));
const model = lazy(() => import("./ModelView"));
const text = lazy(() => import("./TextView"));
const image = lazy(() => import("./ImageView"));
const html = lazy(() => import("./HtmlView"));
const email = lazy(() => import("./EmailView"));
const calendar = lazy(() => import("./CalendarView"));
const zip = lazy(() => import("./ZipView"));
const apple = lazy(() => import("./AppleView"));
Object.assign(VIEWERS, {
	pdf,
	docx,
	xlsx: sheet,
	xls: sheet,
	ods: sheet,
	csv: sheet,
	pptx: slides,
	ppt: slides,
	odp: slides,
	doc: reflow,
	odt: reflow,
	rtf: reflow,
	epub,
	md: text,
	txt: text,
	vcf: contacts,
	glb: model,
	image,
	cbz: image,
	html,
	eml: email,
	msg: email,
	ics: calendar,
	zip,
	pages: apple,
	numbers: apple,
	key: apple,
});

/** Asks whether to bring a Paperwren backup back, over its words. */
const OpenedBackup = lazy(() => import("@/screens/notes/Backup"));

/** Content URIs often carry no extension; name the file after what
 * the bytes turned out to be. Provider-verified names stay as-is. */
function displayName(
	request: OpenRequest,
	format: FileFormat,
): { name: string; verified: boolean } {
	if (request.nameVerified) return { name: request.name, verified: true };
	// The provider may answer now even if it didn't at pick time.
	if (request.reopen.kind === "uri") {
		const asked = backend.providerName(request.reopen.uri);
		if (asked) return { name: asked, verified: true };
	}
	return { name: friendlyName(request.name, format), verified: false };
}

type Loaded = {
	data: ArrayBuffer;
	format: FileFormat;
	name: string;
	/** Bytes read; kept because a viewer may transfer `data` away. */
	size: number;
	/** A large PDF read a piece at a time; `data` is then empty. */
	stream?: PdfStreamSource;
	/** True when the file was unlocked with a password. */
	passwordProtected?: boolean;
	/** A Paperwren backup, offered to be brought back. */
	backup?: boolean;
};

/** A PDF that may be read a piece at a time: one named so, or a phone's
 * document with no name to go by, from a place that can be read so. */
function mayStream(request: OpenRequest): boolean {
	const named = formatFromName(request.name);
	return (named === "pdf" || named === "unknown") && canStream(request.reopen);
}

/** The file as a stream when it is a PDF large enough to be worth it,
 * else null and it is read whole (pdfRange.ts closes what it opened to
 * ask). */
function pdfStream(request: OpenRequest): Promise<PdfStreamSource | null> {
	return largePdfSource(
		request.reopen,
		(head) => sniffFormat(head, request.name) === "pdf",
	);
}

/** A file can hold something an engine chokes on while drawing. That
 * must end in an honest message, never a blank app. */
class ViewerBoundary extends Component<
	{
		name: string;
		onClose: () => void;
		onBroken?: () => void;
		children: ReactNode;
	},
	{ failed: boolean }
> {
	state = { failed: false };
	static getDerivedStateFromError() {
		return { failed: true };
	}
	componentDidCatch() {
		this.props.onBroken?.();
	}
	render() {
		if (!this.state.failed) return this.props.children;
		return (
			<Dialog
				open
				title={t("Couldn't show this file")}
				onClose={this.props.onClose}
				testId="viewer-crash"
				alert
				art={<ErrorArt />}
				actions={<Button onClick={this.props.onClose}>{t("OK")}</Button>}
			>
				{t(
					"“{name}” contains something Paperwren can't draw. The file itself is untouched.",
					{ name: this.props.name },
				)}
			</Dialog>
		);
	}
}

/**
 * A document's viewer. On a desktop it sits in a wrapper that, side by
 * side, fills its half of the window: as a box that holds what is fixed
 * inside it (the viewer, its opening screen), so no viewer needs to know.
 * Alone, the wrapper is no box at all. It is there either way, so
 * turning to side by side and back never opens the document again.
 */
export default function ViewerScreen({
	pane,
	...props
}: Parameters<typeof Viewer>[0] & { pane?: Pane }) {
	if (!pane) return <Viewer {...props} />;
	const half = pane.side && pane.visible;
	// What its tab controls, while there is a row of tabs.
	const panel = pane.visible && pane.inStrip ? pane : null;
	// A press or keyboard focus in this half turns to it: in the half
	// itself, not in a menu or dialog it opened (drawn elsewhere, over
	// the window). Ctrl+Tab turns halves too.
	const turn = (
		e: React.PointerEvent<HTMLDivElement> | React.FocusEvent<HTMLDivElement>,
	) => {
		if (!props.active && e.currentTarget.contains(e.target as Node))
			pane.onFocus?.();
	};
	return (
		<PaneContext.Provider value={pane}>
			<div
				className={half ? styles.pane : undefined}
				style={
					half
						? pane.side === "left"
							? { right: `${(1 - pane.ratio) * 100}%` }
							: { left: `${pane.ratio * 100}%` }
						: { display: "contents" }
				}
				role={panel ? "tabpanel" : undefined}
				id={panel ? docPanelId(panel.docKey) : undefined}
				aria-labelledby={panel ? docTabId(panel.docKey) : undefined}
				data-pane={half ? pane.side : undefined}
				data-focused={half && props.active ? "" : undefined}
				onPointerDownCapture={turn}
				onFocusCapture={turn}
				data-testid={half ? `pane-${pane.side}` : undefined}
			>
				<Viewer {...props} />
			</div>
		</PaneContext.Provider>
	);
}

function Viewer({
	request,
	active,
	onClose,
	onLocate,
	onReplace,
	onOpen,
	onTools,
}: {
	request: OpenRequest;
	active: boolean;
	onClose: () => void;
	onLocate: () => void;
	/** Show another file in place of this one. */
	onReplace: (request: OpenRequest) => void;
	/** Show another file over this one. */
	onOpen: (request: OpenRequest) => void;
	/** Open the tools (or one of them) with this file. */
	onTools?: (tool: string | undefined, file: OpenRequest) => void;
}) {
	// Read in handlers, not drawn from: a change of the list (another
	// document read on, a pin on Home) does not draw this one again.
	const {
		record,
		setPosition,
		positionOf,
		whenRead,
		flushPositions,
		list,
		markUnavailable,
		forget,
	} = useRecentsActions();
	const isRecent = useIsRecent(request.id);
	const [loaded, setLoaded] = useState<Loaded | null>(null);
	const [failure, setFailure] = useState<OpenFailure | null>(null);
	// What a file of no type Paperwren opens is, when its bytes tell.
	const [other, setOther] = useState<OtherKind>();
	// A very large file is read only once the reader has said so. A PDF
	// that can be streamed is never read whole, so it is not asked about.
	const [allowed, setAllowed] = useState(
		() => !isLargeFile(request.name, request.size) || mayStream(request),
	);
	// The reader said "Open anyway".
	const confirmed = useRef(false);
	// Position at open time; later writes must not re-trigger restores.
	// A reload starts from where the reader had got to.
	const [initialPosition, setInitialPosition] = useState<Position | undefined>(
		() => request.position ?? positionOf(request.id),
	);
	// Where the reader has got to since it opened, for a reload.
	const latest = useRef<Position>();
	// A file lent by another app for this visit is not in Recent files;
	// its place is kept by what is in it (lib/places.ts), as long as the
	// reader lets Paperwren keep a list at all.
	const keepRecents = useSetting("keepRecents");
	const keepRef = useRef(keepRecents);
	keepRef.current = keepRecents;
	const place = useRef<string | null>(null);
	// Counts the reads of the file: a reload reads it again.
	const [reads, setReads] = useState(0);
	const once = useOpenedOnce({
		request,
		file: loaded && {
			name: loaded.name,
			format: loaded.format,
			reopen: request.reopen,
		},
		active,
		opened: initialPosition,
		latest,
		place,
	});
	/** What is kept of the file is kept by this: itself, or the copy the
	 * reader saved of a file lent for one visit. */
	const own = once.own;

	// A password-protected Office file, waiting for its password.
	const [locked, setLocked] = useState<{
		data: ArrayBuffer;
		wrong: boolean;
		busy: boolean;
	} | null>(null);
	const unlocking = useRef<AbortController | null>(null);
	// Whether this file was new to Recent files when it was opened: one
	// that then fails to open is taken out again, an old one is kept.
	const firstOpen = useRef(false);
	useEffect(() => () => unlocking.current?.abort(), []);
	// A streamed PDF holds its file open (Rust, or a phone's descriptor)
	// until it is closed: when the document closes or is read again. The
	// PDF view closes it too as it ends, but it may never have begun.
	const openStream = loaded?.stream;
	useEffect(() => {
		if (openStream) return () => openStream.close?.();
	}, [openStream]);

	/** Find where the reader was in the file, before it shows. The list
	 * may not be read yet when the app starts with a document: asked only
	 * then, it opened on page 1, and that was kept over the real place. */
	const findPosition = async (
		size: number,
		read: (offset: number, length: number) => Promise<Uint8Array> | Uint8Array,
	) => {
		let found: Position | undefined;
		if (request.reopen.kind === "memory") return;
		if (own.ephemeral) {
			if (!keepRef.current) return;
			try {
				[place.current] = await Promise.all([
					placeKey(size, read),
					loadPlaces(),
				]);
				found = placeOf(place.current);
			} catch {
				// Not known again: it opens at its start, as a new file does.
				place.current = null;
			}
		} else {
			await whenRead();
			found = positionOf(own.id);
		}
		// A reload goes on from where the reader is.
		const at = latest.current ?? request.position ?? found;
		if (at) setInitialPosition(at);
	};

	/** Show what the bytes turned out to be. `size` is the file's own
	 * size, which for a protected file is not that of its contents. */
	const show = (
		data: ArrayBuffer,
		size: number,
		passwordProtected?: boolean,
	) => {
		const format = sniffFormat(data, request.name);
		if (format === "unknown") {
			// What its bytes say it is comes first: a film named "report.pages".
			// A .docx, .epub or other packed file whose inside cannot be read is
			// damaged, most often cut short by a download. Calling it
			// unsupported sent people looking for another app.
			const kind = otherKindOf(request.name, new Uint8Array(data));
			setOther(kind);
			setFailure(
				!kind && PACKED_FORMATS.has(formatFromName(request.name))
					? "corrupt"
					: "unsupported",
			);
			return;
		}
		present(format, size, data, undefined, passwordProtected);
	};
	const present = (
		format: FileFormat,
		size: number,
		data: ArrayBuffer,
		stream?: PdfStreamSource,
		passwordProtected?: boolean,
	) => {
		const { name, verified } = displayName(request, format);
		firstOpen.current = !list().some((e) => e.id === request.id);
		// A file inside another one has no place to reopen it from.
		if (own.reopen.kind !== "memory" && !own.ephemeral)
			record({
				id: own.id,
				name: own === request ? name : own.name,
				nameVerified: verified ? undefined : false,
				format,
				size,
				reopen: own.reopen,
				position: request.position,
			});
		const backup = format === "txt" && isBackupFile(data);
		setLoaded({ data, format, name, size, stream, passwordProtected, backup });
	};

	const unlock = (password: string) => {
		if (!locked) return;
		const { data } = locked;
		setLocked({ data, wrong: false, busy: true });
		unlocking.current?.abort();
		const controller = new AbortController();
		unlocking.current = controller;
		runWorker<DecryptResult>(
			{ type: "decrypt", buffer: data, password },
			controller.signal,
		)
			.then((result) => {
				if (controller.signal.aborted) return;
				if (result.ok) {
					setLocked(null);
					show(result.data, data.byteLength, true);
				} else if (result.reason === "password")
					setLocked({ data, wrong: true, busy: false });
				else setFailure(result.reason === "corrupt" ? "corrupt" : "password");
			})
			.catch((err) => {
				if (!controller.signal.aborted && err?.name !== "AbortError")
					setFailure("corrupt");
			});
	};

	// biome-ignore lint/correctness/useExhaustiveDependencies: read once per request
	useEffect(() => {
		if (!allowed) return;
		let alive = true;
		const controller = new AbortController();
		const open = async () => {
			if (mayStream(request)) {
				// Any trouble reading it in pieces, and it is read whole, which
				// says what is wrong the way it always has.
				const stream = await pdfStream(request).catch(() => null);
				if (!alive) {
					// Closed or reread meanwhile: nothing will read this one.
					stream?.close?.();
					return;
				}
				if (stream) {
					await findPosition(stream.size, stream.readRange);
					if (!alive) {
						stream.close?.();
						return;
					}
					present("pdf", stream.size, new ArrayBuffer(0), stream);
					return;
				}
				// Not streamed after all: a very large file waits for the reader.
				if (!confirmed.current && isLargeFile(request.name, request.size)) {
					setAllowed(false);
					return;
				}
			}
			const data = await backend.read(request.reopen, controller.signal);
			if (!alive) return;
			if (data.byteLength === 0)
				throw Object.assign(new Error("empty"), { failure: "empty" });
			await findPosition(
				data.byteLength,
				(offset, length) => new Uint8Array(data, offset, length),
			);
			if (!alive) return;
			if (isEncryptedPackage(data))
				setLocked({ data, wrong: false, busy: false });
			else show(data, data.byteLength);
		};
		open().catch((err) => {
			if (!alive) return;
			const kind: OpenFailure =
				err?.failure === "empty" ? "empty" : classifyError(err);
			setFailure(kind);
			if (
				kind === "not_found" ||
				kind === "permission" ||
				kind === "unreadable"
			)
				markUnavailable(request.id);
		});
		return () => {
			alive = false;
			controller.abort();
		};
	}, [request, allowed, reads]);

	const scope = useContext(LeaveScope);
	const [changed, keepVersion] = useFileChanged(
		request.reopen,
		!!loaded && active,
		reads,
	);
	// Marks follow what is in a file, so a changed one comes back without
	// them. They are taken from the version on show before it goes, and
	// offered on the new one. An offer not answered yet waits for the next.
	const [kept, setKept] = useState<KeptMarks | null>(null);
	const takeMarks = useRef<(() => Promise<KeptMarks | null>) | null>(null);
	const rereading = useRef(false);
	const [taking, setTaking] = useState(false);
	const reload = () => {
		askLeave([scope], async () => {
			if (rereading.current) return;
			capturePositions();
			if (takeMarks.current) {
				rereading.current = true;
				setTaking(true);
				const marks = await takeMarks.current().catch(() => null);
				rereading.current = false;
				setTaking(false);
				if (marks) setKept(marks);
			}
			setInitialPosition((was) => latest.current ?? was);
			setLoaded(null);
			setReads((n) => n + 1);
		});
	};
	const onBroken = useCallback(() => {
		if (firstOpen.current) void forget(request.id);
	}, [request.id, forget]);
	const visibleError = useRef<(id: string) => void>();
	useLayoutEffect(() => {
		if (!failure || !active) return;
		visibleError.current = (id) => {
			if (request.id === id) onClose();
		};
		return () => {
			visibleError.current = undefined;
		};
	}, [active, failure, onClose, request.id]);

	const onPosition = useCallback(
		(p: Position) => {
			latest.current = p;
			if (request.reopen.kind === "memory") return;
			if (!own.ephemeral) setPosition(own.id, p);
			else if (place.current && keepRef.current) setPlace(place.current, p);
			once.read(p);
		},
		[own, request.reopen.kind, setPosition, once.read],
	);
	// Where the reader got to is written as they leave the document: for
	// another tab, Home, Settings, or closing it.
	useEffect(() => {
		if (active)
			return () => {
				capturePositions();
				flushPositions();
				if (place.current) flushPlaces();
			};
	}, [active, flushPositions]);

	// The screen stays on only while this document is the one on show.
	const keepAwake = useSetting("keepAwake");
	const reading = !!loaded && active;
	useEffect(() => {
		if (keepAwake && reading) return holdScreen();
	}, [keepAwake, reading]);

	// One value while the file and what it is handed stay the same: the
	// bar, the file menu and the viewer that read it are not drawn again
	// for a new object at each render.
	const fileContext = useMemo<ViewerFile | null>(
		() =>
			loaded && {
				file: {
					name: own === request ? loaded.name : own.name,
					format: loaded.format,
					reopen: own.reopen,
				},
				id: own.id,
				...(own.ephemeral ? { ephemeral: true } : {}),
				keep: once.keep,
				// Shown again under its new name, from where it now is.
				onRenamed:
					request.reopen.kind === "memory"
						? undefined
						: (name, reopen, id) =>
								onReplace({
									...own,
									id,
									name,
									nameVerified: true,
									reopen,
									position: latest.current ?? positionOf(id) ?? initialPosition,
								}),
				// Read when asked: a viewer may hand `data` on (to a worker),
				// after which its own size is gone.
				get size() {
					return loaded.data.byteLength || loaded.size;
				},
				openOther: onReplace,
				openOver: onOpen,
				openTools:
					onTools && request.reopen.kind !== "memory"
						? (tool) => onTools(tool, own)
						: undefined,
			},
		[
			loaded,
			request,
			own,
			once.keep,
			onReplace,
			onOpen,
			onTools,
			positionOf,
			initialPosition,
		],
	);

	if (failure) {
		const copy = failureCopy(failure, request.name);
		// It was open a moment ago: its drive may yet come back.
		const again = reads > 0 && copy.action === "locate";
		const foreign =
			failure === "unsupported"
				? (other ?? otherKind(request.name))
				: undefined;
		return (
			<Dialog
				open
				title={copy.title}
				onClose={onClose}
				testId="open-error"
				alert
				art={<ErrorArt />}
				actions={
					<>
						{copy.action === "locate" && (
							<Button variant="ghost" onClick={onClose}>
								{t("Cancel")}
							</Button>
						)}
						{isRecent && copy.action === "locate" && !again && (
							<Button
								variant="danger"
								onClick={() => {
									// No Undo here: what it held goes at once.
									void forget(request.id, () =>
										visibleError.current?.(request.id),
									);
								}}
							>
								{t("Remove")}
							</Button>
						)}
						{failure === "unsupported" && (
							<Elsewhere request={request} kind={foreign} />
						)}
						{copy.action === "locate" ? (
							<Button variant={again ? "ghost" : "primary"} onClick={onLocate}>
								{t("Choose the file again")}
							</Button>
						) : (
							<Button onClick={onClose} data-testid="error-ok">
								{t("OK")}
							</Button>
						)}
						{again && (
							<Button
								onClick={() => {
									setFailure(null);
									setReads((n) => n + 1);
								}}
								data-testid="error-again"
							>
								{t("Try again")}
							</Button>
						)}
					</>
				}
			>
				{foreign ? otherKindWords(foreign) : copy.message}
			</Dialog>
		);
	}

	if (!allowed)
		return (
			<Dialog
				open
				title={t("This is a large file")}
				onClose={onClose}
				testId="large-file"
				actions={
					<>
						<Button variant="ghost" onClick={onClose}>
							{t("Cancel")}
						</Button>
						<Button
							onClick={() => {
								confirmed.current = true;
								setAllowed(true);
							}}
							data-testid="large-open"
						>
							{t("Open anyway")}
						</Button>
					</>
				}
			>
				{t(
					"“{name}” is {size}. It may take a while to open, and a file this size can be more than this device has room for.",
					{ name: request.name, size: formatBytes(request.size) },
				)}
			</Dialog>
		);

	if (locked && !locked.busy)
		return (
			<PasswordDialog
				open
				name={request.name}
				wrong={locked.wrong}
				onSubmit={unlock}
				onCancel={onClose}
				testId="office"
			/>
		);

	if (!loaded) return <OpeningView name={request.name} />;

	const View = VIEWERS[loaded.format];
	if (!View) return null;
	return (
		<ViewerFileContext.Provider value={fileContext}>
			<ViewerBoundary name={loaded.name} onClose={onClose} onBroken={onBroken}>
				<Suspense fallback={<OpeningView name={request.name} />}>
					<View
						data={loaded.data}
						stream={loaded.stream}
						name={loaded.name}
						format={loaded.format}
						position={initialPosition}
						onPosition={onPosition}
						onClose={onClose}
						active={active}
						// One question at a time, in the same place.
						kept={changed ? null : kept}
						onKeptDone={() => setKept(null)}
						takeMarks={takeMarks}
						passwordProtected={loaded.passwordProtected}
						onBroken={onBroken}
						onRetry={reload}
					/>
				</Suspense>
			</ViewerBoundary>
			{changed && active && (
				<FileChangedBar
					busy={taking}
					onReload={reload}
					onDismiss={keepVersion}
				/>
			)}
			{loaded.backup && (
				<Suspense fallback={null}>
					<OpenedBackup file={request.reopen} active={active} />
				</Suspense>
			)}
		</ViewerFileContext.Provider>
	);
}
