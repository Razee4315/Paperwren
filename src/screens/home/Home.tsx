import {
	type FileRef,
	type Folder,
	backend,
	formatBytes,
	requestForBytes,
} from "@/lib/backend";
import { isDesktop } from "@/lib/env";
import { kindOf } from "@/lib/formats";
import { compareNames, isolate, language, locale, t } from "@/lib/i18n";
import { findByName } from "@/lib/nameSearch";
import { folderOf, sharedNames } from "@/lib/recents";
import { samplePdf } from "@/lib/sample";
import { NEW_WINDOW_KEYS, hintFor, whoHas } from "@/lib/shortcuts";
import { pictureAlias } from "@/lib/siblings";
import { loadThumb, watchThumb } from "@/lib/thumbs";
import { relativeTime } from "@/lib/time";
import { traceMark } from "@/lib/trace";
import type { OpenRequest, RecentEntry } from "@/lib/types";
import { useMediaQuery } from "@/lib/useMediaQuery";
import {
	FileDetails,
	HandOffItems,
	HiddenDetailsHost,
	HiddenDetailsItem,
	useHiddenDetails,
} from "@/screens/files/FileActions";
import type { Findable, ToolId } from "@/screens/tools/toolList";
import { MAX_FOLDERS, useFolders } from "@/state/folders";
import { pickedAlias, useRecents } from "@/state/recents";
import { useSetting } from "@/state/settings";
import { useSort } from "@/state/sorting";
import {
	Button,
	EmptyScene,
	FileBadge,
	IconButton,
	Sheet,
	SheetItem,
	Wren,
	toast,
} from "@/ui";
import {
	AppWindow,
	ArrowRight,
	BookOpen,
	Combine,
	FileDown,
	Folder as FolderIcon,
	FolderPlus,
	Highlighter,
	Info,
	MoreVertical,
	NotebookPen,
	PencilLine,
	Pin,
	PinOff,
	Plus,
	ScanLine,
	SearchX,
	Settings as SettingsIcon,
	ShieldCheck,
	Signature,
	Trash2,
} from "lucide-react";
import {
	Suspense,
	lazy,
	memo,
	useEffect,
	useMemo,
	useRef,
	useState,
} from "react";
import s from "./Home.module.css";
import {
	type KindFilter,
	SearchField,
	SortButton,
	TypeChips,
	countKinds,
	filterInForce,
	hasChoice,
} from "./ListTools";

// Off the first screen's code: a folder's list and the rename dialog
// are fetched when they are wanted (see the effects in Home).
const loadFolderList = () => import("./FolderList");
const FolderList = lazy(() =>
	loadFolderList().then((m) => ({ default: m.FolderList })),
);
const loadRename = () => import("@/screens/files/RenameDialog");
const RenameDialog = lazy(() =>
	loadRename().then((m) => ({ default: m.RenameDialog })),
);

// The tools by the words people use for them: fetched at the first
// letter typed, so the first screen does not pay for it.
const loadToolList = () => import("@/screens/tools/toolList");
/** The most tools a search on Home shows above the files. */
const MOST_FOUND = 3;

/** Room for "Open file" in the top bar. On a narrow, tall phone it has a
 * bar of its own at the foot, within a thumb's reach: under the files,
 * never over them. */
const OPEN_IN_BAR = "(min-width: 600px), (max-height: 480px)";

/** The folders offered when no recent file has the name looked for. */
const LOOK_IN = 3;

function greeting(hour = new Date().getHours()): string {
	if (hour < 5) return t("Up late");
	if (hour < 12) return t("Good morning");
	if (hour < 18) return t("Good afternoon");
	return t("Good evening");
}

const rowWatchers = new WeakMap<Element, () => void>();
let rowObserver: IntersectionObserver | null = null;

function observeRow(el: Element, onVisible: () => void): () => void {
	if (typeof IntersectionObserver === "undefined") {
		onVisible();
		return () => {};
	}
	rowObserver ??= new IntersectionObserver((entries) => {
		for (const spot of entries) {
			if (!spot.isIntersecting) continue;
			const cb = rowWatchers.get(spot.target);
			rowWatchers.delete(spot.target);
			rowObserver?.unobserve(spot.target);
			cb?.();
		}
	});
	rowWatchers.set(el, onVisible);
	rowObserver.observe(el);
	return () => {
		rowWatchers.delete(el);
		rowObserver?.unobserve(el);
	};
}

/** The first page of a recent PDF, read once its row is on screen; a
 * file's badge until then, and for every other kind of file. */
const RowPicture = memo(function RowPicture({ entry }: { entry: RecentEntry }) {
	const [url, setUrl] = useState<string | null>(null);
	const box = useRef<HTMLSpanElement>(null);
	useEffect(() => {
		const el = box.current;
		if (!el || entry.format !== "pdf") return;
		let alive = true;
		const read = () =>
			loadThumb(entry.id).then((found) => alive && setUrl(found));
		const unobserve = observeRow(el, read);
		// A file just opened gets its picture a moment later.
		const stop = watchThumb(entry.id, read);
		return () => {
			alive = false;
			unobserve();
			stop();
		};
	}, [entry.id, entry.format]);
	return (
		<span ref={box} className={s.rowPicture}>
			{url ? (
				<img src={url} alt="" draggable={false} />
			) : (
				<FileBadge format={entry.format} size={isDesktop ? 34 : 40} />
			)}
		</span>
	);
});

/** What a row says under the name: where the reader is, the size, when
 * it was opened; and first its folder, when another file has its name. */
function meta(e: RecentEntry, twin = false, now?: number): string {
	const parts: string[] = [];
	if (twin) parts.push(folderOf(e.reopen) ?? "");
	if (e.position?.kind === "pdf" && e.position.page > 1)
		parts.push(t("Page {n}", { n: e.position.page }));
	else if (e.position?.kind === "slides" && e.position.slide > 0)
		parts.push(t("Slide {n}", { n: e.position.slide + 1 }));
	else if (e.position?.kind === "pages" && e.position.page > 0)
		parts.push(t("Page {n}", { n: e.position.page + 1 }));
	if (e.size > 0) parts.push(formatBytes(e.size));
	parts.push(relativeTime(e.openedAt, now));
	return parts.filter(Boolean).map(isolate).join(" · ");
}

const RecentRow = memo(function RecentRow({
	entry: e,
	twin,
	now,
	onOpen,
	onMenu,
}: {
	entry: RecentEntry;
	twin: boolean;
	now: number;
	lang: string;
	onOpen: (entry: RecentEntry) => void;
	onMenu: (entry: RecentEntry) => void;
}) {
	const at = e.position;
	const ratio =
		at?.kind === "scroll"
			? at.ratio
			: at?.kind === "pdf" && at.pages && at.pages > 1
				? (at.page - 1) / (at.pages - 1)
				: null;
	return (
		<div
			className={`${s.row} ${e.unavailable ? s.unavailable : ""}`}
			data-testid="recent"
		>
			<button
				type="button"
				className={s.rowMain}
				onClick={() => onOpen(e)}
				onContextMenu={(ev) => {
					ev.preventDefault();
					onMenu(e);
				}}
			>
				<RowPicture entry={e} />
				<span className={s.rowText}>
					<span className={s.name}>
						{e.pinned && (
							<Pin
								size={13}
								className={s.pin}
								role="img"
								aria-label={t("Pinned")}
							/>
						)}
						{e.name}
					</span>
					<span className={`${s.meta} ${e.unavailable ? s.warn : ""}`}>
						{ratio !== null && ratio > 0.01 && !e.unavailable && (
							<span
								className={s.progress}
								role="img"
								aria-label={t("{n}% read", { n: Math.round(ratio * 100) })}
							>
								<i style={{ width: `${Math.max(6, ratio * 100)}%` }} />
							</span>
						)}
						{e.unavailable
							? isDesktop
								? t("Not found · click to choose it again")
								: t("Not found · tap to choose it again")
							: meta(e, twin, now)}
					</span>
				</span>
			</button>
			<IconButton
				label={t("More actions for {name}", { name: e.name })}
				onClick={() => onMenu(e)}
			>
				<MoreVertical size={20} />
			</IconButton>
		</div>
	);
});

export function Home({
	away = false,
	onOpenFile,
	onOpenRecent,
	onOpenRequest,
	onSettings,
	onTools,
	onNotes,
	onNewWindow,
	onRenamed,
}: {
	/** Another screen covers Home; skip Home's subtree once it has settled. */
	away?: boolean;
	onOpenFile: () => void;
	onOpenRecent: (entry: RecentEntry) => void;
	/** Open a file found in a browsed folder. */
	onOpenRequest: (request: OpenRequest) => void;
	onSettings: () => void;
	onTools: (tool?: ToolId) => void;
	onNotes: () => void;
	/** Open another window (a computer: lib/windows). */
	onNewWindow?: () => void;
	/** A recent was renamed (`from` its old id): a tab showing it follows. */
	onRenamed?: (
		from: string,
		now: Pick<OpenRequest, "id" | "name" | "reopen">,
	) => void;
}) {
	const [hidden, setHidden] = useState(false);
	useEffect(() => {
		if (!away) {
			setHidden(false);
			return;
		}
		// Wait past the covering screen's 180 ms slide-in entrance so Home stays
		// visible behind the sliding edge, then skip Home's subtree.
		const timer = window.setTimeout(() => setHidden(true), 250);
		return () => window.clearTimeout(timer);
	}, [away]);
	const isAway = away && hidden;
	const { entries, ready, togglePin, remove, restore, settle } = useRecents();
	const removing = useRef(false);
	const removeHistory = async (id: string) => {
		if (removing.current) return;
		removing.current = true;
		try {
			const previous = await remove(id);
			setMenuFor(null);
			const undo = () => {
				void restore(previous).catch(() =>
					toast(t("Couldn't save that change on this device"), {
						label: t("Try again"),
						run: undo,
					}),
				);
			};
			toast(t("Removed from Recent files"), {
				label: t("Undo"),
				run: undo,
				onExpire: () => settle(previous),
			});
		} catch {
			toast(t("Couldn't save that change on this device"), {
				label: t("Try again"),
				run: () => void removeHistory(id),
			});
		} finally {
			removing.current = false;
		}
	};
	const keepRecents = useSetting("keepRecents");
	// The first screen is on show (PAPERWREN_TRACE, lib/trace.ts).
	useEffect(() => traceMark("Home ready"), []);
	const [query, setQuery] = useState("");
	const [filter, setFilter] = useState<KindFilter>("all");
	const [toolList, setToolList] = useState<Awaited<
		ReturnType<typeof loadToolList>
	> | null>(null);
	const wide = useMediaQuery(OPEN_IN_BAR);
	const openInBar = isDesktop || wide;
	// Pinned files always come first, whatever the order.
	const sort = useSort("recent");
	const [menuFor, setMenuFor] = useState<RecentEntry | null>(null);
	const [detailsFor, setDetailsFor] = useState<RecentEntry | null>(null);
	const [cleanFor, setCleanFor] = useState<RecentEntry | null>(null);
	const [renameFor, setRenameFor] = useState<RecentEntry | null>(null);
	// The rename dialog's code is fetched as the menu that offers it
	// opens, so it is there by the time Rename is pressed.
	useEffect(() => {
		if (menuFor) void loadRename().catch(() => {});
	}, [menuFor]);
	// Where the list looks: recents, or one of the folders the user chose.
	const { folders, add: addFolder, remove: removeFolder } = useFolders();
	// A folder's list is its own chunk, fetched once there is a folder
	// to show: most readers never add one.
	const hasFolders = folders.length > 0;
	useEffect(() => {
		if (!away && hasFolders) void loadFolderList().catch(() => {});
	}, [away, hasFolders]);
	const [place, setPlace] = useState<string | null>(null);
	/** What the folder on show opens looking for. */
	const [find, setFind] = useState("");
	const [foldersOpen, setFoldersOpen] = useState(false);
	const scroll = useRef<HTMLElement>(null);
	const showPlace = (id: string | null, looking = "") => {
		setFoldersOpen(false);
		setFind(looking);
		setPlace(id);
		scroll.current?.scrollTo(0, 0);
	};
	const activeFolder = folders.find((f) => f.id === place) ?? null;
	const canBrowse = backend.canBrowseFolders();
	const alive = useRef(true);
	useEffect(() => {
		alive.current = true;
		return () => {
			alive.current = false;
		};
	}, []);
	const browsingRef = useRef(false);
	const forget = async (folder: Folder) => {
		if (browsingRef.current) return;
		browsingRef.current = true;
		try {
			await removeFolder(folder.id);
			if (!alive.current) return;
			setPlace((current) => (current === folder.id ? null : current));
			if (folders.length === 1) setFoldersOpen(false);
			toast(
				t("Removed “{name}”. Its files are untouched.", { name: folder.name }),
			);
		} catch {
			if (alive.current)
				toast(t("Couldn't save that change on this device"), {
					label: t("Try again"),
					run: () => void forget(folder),
				});
		} finally {
			browsingRef.current = false;
		}
	};
	const openingFolderFile = useRef(false);
	const openFolderFile = async (request: OpenRequest) => {
		if (openingFolderFile.current) return;
		openingFolderFile.current = true;
		try {
			const picked = await pickedAlias(request, entries);
			if (!alive.current) return;
			if (picked) {
				pictureAlias(request.id, {
					...request,
					id: picked.id,
					reopen: picked.reopen,
				});
				onOpenRecent(picked);
			} else onOpenRequest(request);
		} finally {
			openingFolderFile.current = false;
		}
	};
	const [browsingFolder, setBrowsingFolder] = useState(false);
	const browse = () => {
		if (browsingRef.current) return;
		if (folders.length >= MAX_FOLDERS) {
			toast(
				t("Paperwren keeps up to {n} folders. Remove one to add another.", {
					n: MAX_FOLDERS,
				}),
			);
			return;
		}
		browsingRef.current = true;
		setBrowsingFolder(true);
		addFolder()
			.then((folder) => {
				if (alive.current && folder) showPlace(folder.id);
			})
			.catch(() => {
				if (alive.current)
					toast(t("Couldn't show your folders. Please try again."), {
						label: t("Try again"),
						run: browse,
					});
			})
			.finally(() => {
				browsingRef.current = false;
				if (alive.current) setBrowsingFolder(false);
			});
	};
	const sampleRef = useRef(false);
	const [openingSample, setOpeningSample] = useState(false);
	const openSample = () => {
		if (sampleRef.current) return;
		sampleRef.current = true;
		setOpeningSample(true);
		samplePdf()
			.then((bytes) => {
				if (alive.current)
					onOpenRequest(requestForBytes("Welcome to Paperwren.pdf", bytes));
			})
			.catch(() => {
				if (alive.current)
					toast(t("Couldn't open that file. Try choosing it again."));
			})
			.finally(() => {
				sampleRef.current = false;
				if (alive.current) setOpeningSample(false);
			});
	};
	const refOf = (e: RecentEntry): FileRef => ({
		name: e.name,
		format: e.format,
		reopen: e.reopen,
	});

	const counts = useMemo(
		() => countKinds(entries.map((e) => kindOf(e.format))),
		[entries],
	);

	const hasAny = entries.length > 0;
	const choices = hasChoice(counts);
	const shown = choices ? filterInForce(filter, counts) : "all";
	// A saved folder has its own search. Keep the Home query for the
	// return to Recents, without changing the folder layout or results.
	const q = !activeFolder && hasAny ? query.trim() : "";
	// Keep searches when a viewer covers Home. Once controls disappear,
	// don't reapply a stale filter when a new document arrives.
	useEffect(() => {
		if (!ready) return;
		if (!hasAny) setQuery("");
		if (shown !== filter) setFilter(shown);
	}, [ready, hasAny, filter, shown]);
	const { visible, pinned, recent } = useMemo(() => {
		const list = entries.filter(
			(e) => shown === "all" || kindOf(e.format) === shown,
		);
		// The list arrives newest first; the other orders are made here.
		if (sort !== "newest")
			list.sort(
				sort === "name"
					? (a, b) => compareNames(a.name, b.name)
					: (a, b) => b.size - a.size,
			);
		const visible = findByName(list, q);
		return {
			visible,
			pinned: visible.filter((e) => e.pinned),
			recent: visible.filter((e) => !e.pinned),
		};
	}, [entries, shown, q, sort]);
	const seeking = !!q;
	useEffect(() => {
		if (away || !seeking || toolList) return;
		let live = true;
		loadToolList()
			.then((list) => live && setToolList(list))
			.catch(() => {});
		return () => {
			live = false;
		};
	}, [away, seeking, toolList]);
	const found: Findable[] =
		seeking && toolList
			? toolList
					.findTools<Findable>([...toolList.TOOLS, ...toolList.ALSO], q, false)
					.slice(0, MOST_FOUND)
			: [];
	const details = useHiddenDetails();
	const openFound = (id: string) => {
		setQuery("");
		if (id === "print") onOpenFile();
		else if (id === "hidden") details.pick();
		else if (id === "notes") onNotes();
		else onTools(id as ToolId);
	};
	/** What the list as a whole can do: beside the families, or at the end
	 * of the first heading when there are none to choose from. */
	const listActions = (
		<span className={s.sectionActions}>
			{canBrowse && !hasFolders && (
				<button
					type="button"
					className={s.addFolder}
					onClick={browse}
					disabled={browsingFolder}
					aria-busy={browsingFolder || undefined}
					aria-label={t("Add folder")}
					title={t("Add folder")}
					data-testid="add-folder"
				>
					<FolderPlus size={18} />
					<span>{t("Add folder")}</span>
				</button>
			)}
			<SortButton list="recent" newest={t("Last opened")} />
		</span>
	);

	const twins = useMemo(() => sharedNames(entries), [entries]);
	const lang = language();
	// Granularity of relativeTime is whole minutes/days, so bucket `now`
	// per minute to keep memoized RecentRow props stable during menu toggles.
	const nowMinute = Math.floor(Date.now() / 60_000) * 60_000;
	const row = (e: RecentEntry) => (
		<RecentRow
			key={e.id}
			entry={e}
			twin={twins.has(e.name.toLowerCase())}
			now={nowMinute}
			lang={lang}
			onOpen={onOpenRecent}
			onMenu={setMenuFor}
		/>
	);

	const chips = choices && (shown !== "all" || !seeking || !!visible.length);
	// On a phone the families have the whole width: beside these only two
	// of them fitted.
	const actionsBelow = !chips || !isDesktop;
	const emptyHome = !activeFolder && ready && !hasAny;
	// A file another app lent for one visit never comes here. Once one was
	// read, an empty Home says so, and how to keep the next.
	const [hasLent, setHasLent] = useState(false);
	useEffect(() => {
		if (isDesktop || away || !emptyHome) return;
		let live = true;
		import("@/state/places")
			.then((m) => m.hasPlaces())
			.then((any) => live && setHasLent(any))
			.catch(() => {});
		return () => {
			live = false;
		};
	}, [away, emptyHome]);
	const openKeys = isDesktop ? hintFor("open") : undefined;
	const openButton = (className: string, size: number) => (
		<button
			type="button"
			className={className}
			onClick={onOpenFile}
			title={openKeys ? `${t("Open file")} (${isolate(openKeys)})` : undefined}
			aria-label={t("Open file")}
			data-testid="open-file"
		>
			<Plus size={size} strokeWidth={2.5} />
			<span>{t("Open file")}</span>
		</button>
	);

	return (
		<div
			className={s.page}
			data-testid="home"
			data-away={isAway ? "" : undefined}
		>
			{/* Where the app draws the window's frame, this bar moves the window. */}
			<header className={s.bar} data-tauri-drag-region="deep">
				<span className={s.logo}>
					<Wren size={isDesktop ? 24 : 26} />
				</span>
				<div className={s.brandCol}>
					<span className={s.greeting}>{greeting()}</span>
					<h1 className={s.brand}>
						Paper<span className="brand-accent">wren</span>
					</h1>
				</div>
				{openInBar && !emptyHome && openButton(s.open, isDesktop ? 16 : 20)}
				{onNewWindow && (
					<IconButton
						label={t("New window")}
						shortcut={whoHas(NEW_WINDOW_KEYS) ? undefined : NEW_WINDOW_KEYS}
						onClick={onNewWindow}
						data-testid="new-window"
					>
						<AppWindow size={19} />
					</IconButton>
				)}
				<IconButton
					label={t("Settings")}
					onClick={onSettings}
					data-testid="open-settings"
				>
					<SettingsIcon size={isDesktop ? 19 : 22} />
				</IconButton>
			</header>

			<main className={s.scroll} ref={scroll}>
				<div
					className={s.column}
					data-sides={!activeFolder || undefined}
					data-alone={(seeking && !found.length) || undefined}
				>
					{hasFolders && (
						<div
							className={s.places}
							role="toolbar"
							aria-label={t("Where to look")}
						>
							<button
								type="button"
								className={`${s.place} ${s.showFolders}`}
								onClick={() => setFoldersOpen(true)}
								aria-haspopup="dialog"
								aria-expanded={foldersOpen}
								data-testid="show-folders"
							>
								<FolderIcon size={16} />
								{t("Your folders")}
							</button>
							<div className={s.placeTabs}>
								<button
									type="button"
									className={s.place}
									aria-pressed={!activeFolder}
									onClick={() => showPlace(null)}
									data-testid="place-recent"
								>
									{t("Recent")}
								</button>
								{folders.map((f) => (
									<button
										type="button"
										key={f.id}
										className={s.place}
										aria-pressed={activeFolder?.id === f.id}
										onClick={() => showPlace(f.id)}
										data-testid="place-folder"
									>
										<FolderIcon size={16} />
										{f.name}
									</button>
								))}
								<button
									type="button"
									className={`${s.place} ${s.addPlace}`}
									onClick={browse}
									disabled={!canBrowse || browsingFolder}
									aria-busy={browsingFolder || undefined}
									data-testid="add-folder"
								>
									<FolderPlus size={16} />
									{t("Add folder")}
								</button>
							</div>
						</div>
					)}
					{!activeFolder && hasAny && (
						<div className={s.searchArea}>
							<SearchField
								value={query}
								onChange={setQuery}
								placeholder={t("Search files and tools")}
								label={t("Search files and tools")}
								testId="search-input"
							/>
						</div>
					)}
					{found.length > 0 && !activeFolder && (
						<section className={s.tools} aria-label={t("Tools")}>
							<div className={s.list}>
								{found.map((tool) => (
									<button
										key={tool.id}
										type="button"
										className={s.found}
										onClick={() => openFound(tool.id)}
										data-testid={`found-${tool.id}`}
									>
										<span className={s.toolIcon}>{tool.icon}</span>
										<span className={s.rowText}>
											<strong>{t(tool.title)}</strong>
											<span>{t(tool.hint)}</span>
										</span>
									</button>
								))}
							</div>
						</section>
					)}
					{!activeFolder && !seeking && (
						<section
							className={s.tools}
							// A phone with files keeps one row of tools (Home.module.css).
							// So it does until the list is read, so that the row does not
							// shrink under the reader at every start.
							data-short={!ready || hasAny || undefined}
							aria-labelledby="home-tools-title"
						>
							<div className={s.toolsHeading}>
								<h2 id="home-tools-title">{t("Tools")}</h2>
								<button
									type="button"
									className={s.allTools}
									onClick={() => onTools()}
									data-testid="open-tools"
								>
									{t("All tools")} <ArrowRight size={16} />
								</button>
							</div>
							<div className={s.toolGrid}>
								{(
									[
										["sign", Signature, t("Fill & sign")],
										["markup", Highlighter, t("Mark up")],
										["scan", ScanLine, t("Scan a document")],
										["compress", FileDown, t("Compress PDF")],
										["merge", Combine, t("Merge PDFs")],
									] as const
								).map(([id, Icon, label]) => (
									<button
										key={id}
										type="button"
										className={s.toolShortcut}
										data-more={(id !== "sign" && id !== "scan") || undefined}
										onClick={() => onTools(id)}
										data-testid={`home-tool-${id}`}
									>
										<span className={s.toolIcon}>
											<Icon size={20} />
										</span>
										<span>{label}</span>
									</button>
								))}
								<button
									type="button"
									className={s.toolShortcut}
									onClick={onNotes}
									data-testid="home-notes"
								>
									<span className={s.toolIcon}>
										<NotebookPen size={20} />
									</span>
									<span>{t("Notes")}</span>
								</button>
							</div>
						</section>
					)}
					{activeFolder && (
						<Suspense fallback={null}>
							<FolderList
								key={activeFolder.id}
								folder={activeFolder}
								find={find}
								onOpen={openFolderFile}
								onRemove={() => forget(activeFolder)}
							/>
						</Suspense>
					)}

					{emptyHome && (
						<div className={s.empty} data-testid="empty-state">
							<EmptyScene />
							<h2 className={s.emptyTitle}>{t("Open any document")}</h2>
							<p className={s.emptyBody}>
								{t("PDF, Word, Excel, PowerPoint, pictures and more.")}
							</p>
							{/* With nothing to scroll past, the button sits with the
							    words it answers, and is the only one. */}
							{openButton(s.openWide, isDesktop ? 18 : 22)}
							<button
								type="button"
								className={s.sample}
								onClick={openSample}
								disabled={openingSample}
								aria-busy={openingSample || undefined}
								data-testid="open-sample"
							>
								<BookOpen size={16} /> {t("Try a sample document")}
							</button>
							<p className={s.emptyBody} data-testid="empty-recents">
								{!keepRecents
									? t("Recent file history is off.")
									: hasLent
										? t(
												"Some apps let Paperwren open a file only once. Save a copy to find it here.",
											)
										: t("Your recent files will appear here.")}
							</p>
							{isDesktop && (
								<p className={s.emptyBody} data-testid="drop-tip">
									{openKeys
										? t(
												"Drop a file anywhere on this window, or press {key}.",
												{
													key: openKeys,
												},
											)
										: t("Drop a file anywhere on this window.")}
								</p>
							)}
							<p className={s.privacy}>
								<ShieldCheck size={16} />{" "}
								{t("No ads · no accounts · no tracking")}
							</p>
							{canBrowse && folders.length === 0 && (
								<button
									type="button"
									className={s.browse}
									onClick={browse}
									disabled={browsingFolder}
									aria-busy={browsingFolder || undefined}
									data-testid="browse-folder"
								>
									<FolderPlus size={18} />
									{t("Browse a folder")}
								</button>
							)}
						</div>
					)}

					{!activeFolder && hasAny && (
						<div className={s.filesArea} data-chips={chips || undefined}>
							{chips && (
								<div className={s.listBar}>
									<TypeChips
										counts={counts}
										value={shown}
										onChange={setFilter}
									/>
									{isDesktop && listActions}
								</div>
							)}

							{visible.length === 0 && !found.length && (
								<div className={s.noMatch} data-testid="no-match">
									<SearchX size={36} strokeWidth={1.5} />
									{q
										? t("Nothing matches “{query}”.", { query: q })
										: t("No files of this type yet.")}
									{q && (
										<div className={s.placeActions}>
											{folders.slice(0, LOOK_IN).map((f) => (
												<Button
													key={f.id}
													variant="secondary"
													className={s.lookIn}
													onClick={() => showPlace(f.id, q)}
													data-testid="look-in-folder"
												>
													{t("Look in {name}", { name: f.name })}
												</Button>
											))}
											{/* A phone has the button right under this. */}
											{openInBar && (
												<Button
													onClick={onOpenFile}
													data-testid="no-match-open"
												>
													{t("Open file")}
												</Button>
											)}
										</div>
									)}
								</div>
							)}
							{pinned.length > 0 && (
								<>
									<div
										className={s.section}
										data-actions={actionsBelow || undefined}
									>
										<h2
											style={{
												display: "inline-flex",
												alignItems: "center",
												gap: 8,
												fontSize: "inherit",
												fontWeight: "inherit",
												letterSpacing: "inherit",
												textTransform: "inherit",
												margin: 0,
											}}
										>
											{t("Pinned")}{" "}
											<span className={s.bubble}>{pinned.length}</span>
										</h2>
										{actionsBelow && listActions}
									</div>
									<div className={s.list}>{pinned.map(row)}</div>
								</>
							)}
							{recent.length > 0 && (
								<>
									<div
										className={s.section}
										data-actions={
											(actionsBelow && pinned.length === 0) || undefined
										}
									>
										<h2
											style={{
												display: "inline-flex",
												alignItems: "center",
												gap: 8,
												fontSize: "inherit",
												fontWeight: "inherit",
												letterSpacing: "inherit",
												textTransform: "inherit",
												margin: 0,
											}}
										>
											{t("Recent")}{" "}
											<span className={s.bubble}>{recent.length}</span>
										</h2>
										{actionsBelow && pinned.length === 0 && listActions}
									</div>
									<div className={s.list}>{recent.map(row)}</div>
								</>
							)}
						</div>
					)}
				</div>
			</main>

			{/* A thumb's button at the foot of a phone, in a bar of its own:
			    it covers no file and no message. Elsewhere it is in the top
			    bar, and an empty Home has it in its middle. */}
			{!openInBar && !emptyHome && (
				<div className={s.dock}>{openButton(s.openWide, 22)}</div>
			)}

			<Sheet
				open={foldersOpen && hasFolders}
				wide
				title={t("Your folders")}
				onClose={() => setFoldersOpen(false)}
				testId="folder-manager"
			>
				{folders.map((folder) => (
					<SheetItem
						key={folder.id}
						icon={<FolderIcon size={18} />}
						checked={place === folder.id}
						onClick={() => showPlace(folder.id)}
						testId="browse-saved-folder"
						extra={
							<button
								type="button"
								className={s.removeFolder}
								onClick={() => forget(folder)}
								aria-label={`${t("Remove folder")} ${isolate(folder.name)}`}
								data-testid="remove-saved-folder"
							>
								{t("Remove folder")}
							</button>
						}
					>
						<bdi className={s.folderName}>{folder.name}</bdi>
					</SheetItem>
				))}
				<SheetItem
					icon={<FolderPlus size={18} />}
					disabled={!canBrowse || browsingFolder}
					onClick={() => {
						setFoldersOpen(false);
						browse();
					}}
				>
					{t("Add folder")}
				</SheetItem>
			</Sheet>
			<Sheet
				open={menuFor !== null}
				title={menuFor?.name ?? ""}
				onClose={() => setMenuFor(null)}
				testId="recent-menu"
			>
				{menuFor && (
					<>
						<SheetItem
							icon={menuFor.pinned ? <PinOff size={20} /> : <Pin size={20} />}
							onClick={() => {
								togglePin(menuFor.id);
								setMenuFor(null);
								toast(menuFor.pinned ? t("Unpinned") : t("Pinned to the top"));
							}}
							testId="menu-pin"
						>
							{menuFor.pinned ? t("Unpin") : t("Pin to top")}
						</SheetItem>
						{!menuFor.unavailable && (
							<HandOffItems
								file={refOf(menuFor)}
								onDone={() => setMenuFor(null)}
								onOpen={onOpenRequest}
								testPrefix="menu"
							/>
						)}
						{!menuFor.unavailable && (
							<HiddenDetailsItem
								file={refOf(menuFor)}
								onClick={() => {
									setCleanFor(menuFor);
									setMenuFor(null);
								}}
								testId="menu-hidden-details"
							/>
						)}
						{!menuFor.unavailable &&
							backend.abilities(refOf(menuFor)).rename && (
								<SheetItem
									icon={<PencilLine size={20} />}
									onClick={() => {
										setRenameFor(menuFor);
										setMenuFor(null);
									}}
									testId="menu-rename"
								>
									{t("Rename")}
								</SheetItem>
							)}
						<SheetItem
							icon={<Info size={20} />}
							onClick={() => {
								setDetailsFor(menuFor);
								setMenuFor(null);
							}}
							hint={meta(menuFor, twins.has(menuFor.name.toLowerCase()))}
							testId="menu-details"
						>
							{t("Details")}
						</SheetItem>
						<SheetItem
							icon={<Trash2 size={20} />}
							danger
							hint={t("The file itself is not deleted")}
							onClick={() => void removeHistory(menuFor.id)}
							testId="menu-remove"
						>
							{t("Remove from recents")}
						</SheetItem>
					</>
				)}
			</Sheet>
			{renameFor && (
				<Suspense fallback={null}>
					<RenameDialog
						file={refOf(renameFor)}
						id={renameFor.id}
						onClose={() => setRenameFor(null)}
						onRenamed={(name, reopen, id) =>
							onRenamed?.(renameFor.id, { id, name, reopen })
						}
					/>
				</Suspense>
			)}
			{details.dialog}
			{cleanFor && (
				<HiddenDetailsHost
					file={refOf(cleanFor)}
					onClose={() => setCleanFor(null)}
				/>
			)}
			{detailsFor && (
				<FileDetails
					file={refOf(detailsFor)}
					size={detailsFor.size}
					extra={[
						[
							t("Last opened"),
							new Date(detailsFor.openedAt).toLocaleString(locale(), {
								dateStyle: "medium",
								timeStyle: "short",
							}),
						],
					]}
					onClose={() => setDetailsFor(null)}
				/>
			)}
		</div>
	);
}
