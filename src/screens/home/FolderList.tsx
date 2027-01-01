import {
	FOLDER_LIMITS,
	type FileRef,
	type Folder,
	type FolderFile,
	type FolderListing,
	backend,
	formatBytes,
} from "@/lib/backend";
import { isDesktop } from "@/lib/env";
import { type FolderNode, folderAt, folderTree } from "@/lib/folderTree";
import { formatFromName, kindOf } from "@/lib/formats";
import { compareNames, formatDate, isolate, language, t, tn } from "@/lib/i18n";
import { findByName } from "@/lib/nameSearch";
import { forgetPictures, rememberPictures } from "@/lib/siblings";
import type { OpenRequest } from "@/lib/types";
import { useDelayed } from "@/lib/useDelayed";
import { FileDetails, HandOffItems } from "@/screens/files/FileActions";
import { regrantFolder } from "@/state/folders";
import { useBackClose, useIsHomeTop } from "@/state/navigation";
import { useSort } from "@/state/sorting";
import { Button, FileBadge, IconButton, Sheet, SheetItem, Spinner } from "@/ui";
import {
	ChevronRight,
	Folder as FolderIcon,
	FolderTree,
	FolderX,
	Info,
	List,
	MoreVertical,
	RefreshCw,
	SearchX,
} from "lucide-react";
import {
	Fragment,
	useCallback,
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
} from "./ListTools";

function dated(ms: number, currentYear: number): string {
	if (!ms) return "";
	const d = new Date(ms);
	return formatDate(d, {
		month: "short",
		day: "numeric",
		year: d.getFullYear() === currentYear ? undefined : "numeric",
	});
}

const refOf = (f: FolderFile): FileRef => ({
	name: f.name,
	format: formatFromName(f.name),
	reopen: f.request.reopen,
});

/** Rows drawn at a time: a folder can hold two thousand documents, and
 * a phone should not lay out all of them to show the first screen. */
const PAGE = 200;
/** Rows drawn at once when a folder opens; the rest of the page follows
 * a moment later, so a big folder shows its first screen straight away
 * on a slower web engine (Linux's) too. */
const FIRST = 40;

/** How a folder is shown: its own folders to go into, or every document
 * in it at once, newest first. Kept for the next folder, and next time. */
type View = "folders" | "all";
const VIEW_KEY = "paperwren.folderView";
function storedView(): View {
	try {
		return localStorage.getItem(VIEW_KEY) === "all" ? "all" : "folders";
	} catch {
		return "folders";
	}
}

type Listing =
	| (FolderListing & { stale?: boolean })
	| { status: "loading"; files: FolderFile[]; limited?: false };

/** The documents inside a folder the user chose, with the same search,
 * order and type filters as recents. */
export function FolderList({
	folder,
	find = "",
	onOpen,
	onRemove,
}: {
	folder: Folder;
	/** What to look for in it as it opens. */
	find?: string;
	onOpen: (request: OpenRequest) => void;
	onRemove: () => void;
}) {
	const [listing, setListing] = useState<Listing>({
		status: "loading",
		files: [],
	});
	const showLoader = useDelayed(listing.status === "loading");
	const lastGood = useRef<FolderFile[]>([]);
	const version = useRef(0);
	const pending = useRef(false);
	const [query, setQuery] = useState(find);
	const [filter, setFilter] = useState<KindFilter>("all");
	const [shownRows, setShownRows] = useState(FIRST);
	const [menuFor, setMenuFor] = useState<FolderFile | null>(null);
	const [detailsFor, setDetailsFor] = useState<FolderFile | null>(null);
	const [view, setView] = useState<View>(storedView);
	// The sub-folder on show ("" for the chosen folder itself).
	const [path, setPath] = useState("");
	const changeView = (next: View) => {
		setView(next);
		setShownRows(FIRST);
		try {
			localStorage.setItem(VIEW_KEY, next);
		} catch {
			// Kept for this visit only.
		}
	};
	const goTo = (next: string) => {
		setPath(next);
		setShownRows(FIRST);
	};

	const load = useCallback(
		async (grant = false) => {
			if (pending.current) return;
			pending.current = true;
			const request = ++version.current;
			try {
				if (grant && !(await regrantFolder(folder.id))) return;
				if (version.current !== request) return;
				setListing({ status: "loading", files: [] });
				const found: FolderListing = await backend.listFolder(folder);
				const { status, files, limited } = found;
				if (version.current !== request) return;
				forgetPictures(folder.id);
				if (
					status === "unavailable" ||
					status === "revoked" ||
					(status === "partial" && !limited && !files.length)
				) {
					setListing({ status, files: lastGood.current, stale: true });
					return;
				}
				if (limited || status !== "partial") lastGood.current = files;
				setListing({ status, files, limited });
			} catch {
				if (version.current !== request) return;
				forgetPictures(folder.id);
				setListing({
					status: grant ? "revoked" : "unavailable",
					files: lastGood.current,
				});
			} finally {
				if (version.current === request) pending.current = false;
			}
		},
		[folder],
	);
	useEffect(() => {
		if (!folder.releasing) void load();
		return () => {
			version.current++;
			pending.current = false;
		};
	}, [folder.releasing, load]);
	// The first rows are on screen: the rest of the page, a frame later.
	const ready = listing.status !== "loading";
	useEffect(() => {
		if (!ready || shownRows >= PAGE) return;
		const frame = requestAnimationFrame(() =>
			setShownRows((n) => Math.max(n, PAGE)),
		);
		return () => cancelAnimationFrame(frame);
	}, [ready, shownRows]);

	const sort = useSort("folder");
	const lang = language();
	const files = useMemo(() => {
		// Names are ordered as the interface's language orders them.
		void lang;
		return [...listing.files].sort(
			(a, b) =>
				(sort === "newest"
					? b.modified - a.modified
					: sort === "size"
						? b.size - a.size
						: 0) || compareNames(a.name, b.name),
		);
	}, [listing.files, sort, lang]);
	const formattedDates = useMemo(() => {
		// Reformat if the interface language changes.
		void lang;
		const year = new Date().getFullYear();
		const map = new Map<string, string>();
		for (const f of files) {
			if (f.modified) map.set(f.request.id, dated(f.modified, year));
		}
		return map;
	}, [files, lang]);
	const tree = useMemo(() => folderTree(files, (f) => f.folder), [files]);
	// A folder looked through again may no longer hold documents there.
	const node: FolderNode<FolderFile> = folderAt(tree, path) ?? tree;
	const browsing = view === "folders" && tree.folders.length > 0;
	const deeper = browsing && node.path !== "";
	// Counts, type filters and search all refer to the visible breadcrumb.
	const scope = useMemo(() => {
		if (!deeper) return files;
		const prefix = `${node.path}/`;
		return files.filter((file) => {
			const parent = file.folder.replaceAll("\\", "/");
			return parent === node.path || parent.startsWith(prefix);
		});
	}, [deeper, files, node.path]);
	const counts = useMemo(
		() => countKinds(scope.map((f) => kindOf(formatFromName(f.name)))),
		[scope],
	);
	const shown = filterInForce(filter, counts);
	const q = query.trim();
	const grouped = browsing && !q && shown === "all";
	const visible = useMemo(
		() =>
			findByName(
				shown === "all"
					? scope
					: scope.filter((f) => kindOf(formatFromName(f.name)) === shown),
				q,
			),
		[scope, shown, q],
	);
	const up = () => goTo(node.path.split("/").slice(0, -1).join("/"));
	// Back goes up a folder before it leaves the list: only while the list
	// is on show, not under a document opened from it.
	const onTop = useIsHomeTop();
	useBackClose("folder-up", deeper && onTop, up);

	if (folder.releasing)
		return (
			<div className={s.noMatch} data-testid="folder-release">
				<p>{isolate(folder.name)}</p>
				<Button variant="secondary" onClick={onRemove}>
					{t("Remove this folder from Paperwren")}
				</Button>
			</div>
		);

	if (listing.status === "loading")
		return (
			<div className={s.noMatch} data-testid="folder-loading">
				{showLoader && (
					<Spinner label={t("Looking through {name}", { name: folder.name })} />
				)}
			</div>
		);
	// Said quietly, with nothing to try again. Fewer than the most it lists
	// means folders were left out, and nobody knows what is newest in them.
	const limit =
		listing.limited &&
		(files.length >= FOLDER_LIMITS.files
			? t(
					"Showing the newest {n} documents. Choose a smaller folder to see the rest.",
					{ n: files.length },
				)
			: t(
					"This folder is too big to show all of it. Choose a smaller folder to see the rest.",
				));
	const revoked = listing.status === "revoked";
	const stale = !!listing.stale || revoked || listing.status === "unavailable";
	const warning = (stale || (listing.status === "partial" && !limit)) && (
		<div className={s.noMatch} data-testid="folder-failed">
			<output>
				{revoked
					? t("Choose this folder again to restore access.")
					: listing.status === "partial"
						? t("Some folders could not be read.")
						: t("Couldn't show your folders. Please try again.")}
			</output>
			{stale && files.length > 0 && (
				<p>{t("Showing the last available list.")}</p>
			)}
			<div className={s.placeActions}>
				<Button variant="secondary" onClick={() => void load(revoked)}>
					{revoked ? t("Grant access again") : t("Try again")}
				</Button>
				{!files.length && (
					<Button variant="danger" onClick={onRemove}>
						{t("Remove folder")}
					</Button>
				)}
			</div>
		</div>
	);
	if (warning && !files.length) return warning;

	// In a folder: its own folders first, then its documents.
	const rows: Array<FolderNode<FolderFile> | FolderFile> = grouped
		? [...node.folders, ...node.files]
		: visible;

	return (
		<>
			{warning}
			<SearchField
				value={query}
				onChange={setQuery}
				placeholder={t("Search {name}", {
					name: deeper ? node.name : folder.name,
				})}
				label={t("Search {name}", { name: deeper ? node.name : folder.name })}
				testId="folder-search"
			/>
			{files.length > 0 && (
				<TypeChips counts={counts} value={shown} onChange={setFilter} />
			)}

			<div className={s.section}>
				{browsing ? (
					<>
						<h2 className="visually-hidden">{node.name || folder.name}</h2>
						<nav className={s.crumbs} aria-label={t("Folder path")}>
							{["", ...node.path.split("/").filter(Boolean)].map(
								(name, i, all) => {
									const at = all.slice(1, i + 1).join("/");
									const here = i === all.length - 1;
									return (
										<Fragment key={at || "."}>
											{i > 0 && (
												<ChevronRight
													size={14}
													className={`${s.crumbArrow} pw-flip`}
													aria-hidden="true"
												/>
											)}
											<button
												type="button"
												className={s.crumb}
												aria-current={here ? "page" : undefined}
												disabled={here}
												onClick={() => goTo(at)}
												data-testid="folder-crumb"
											>
												{name || folder.name}
											</button>
										</Fragment>
									);
								},
							)}
						</nav>
					</>
				) : (
					<h2
						style={{
							fontSize: "inherit",
							fontWeight: "inherit",
							letterSpacing: "inherit",
							textTransform: "inherit",
							margin: 0,
						}}
					>
						{folder.name}
					</h2>
				)}{" "}
				<span className={s.bubble}>{browsing ? node.total : files.length}</span>
				<span className={s.sectionActions}>
					{files.length > 1 && (
						<SortButton list="folder" newest={t("Newest first")} />
					)}
					{/* Inside it, the row is the way back up: what is about the whole
					    folder waits at its top. */}
					{tree.folders.length > 0 && !deeper && (
						<IconButton
							label={
								view === "folders" ? t("Show all files") : t("Show folders")
							}
							onClick={() => changeView(view === "folders" ? "all" : "folders")}
							data-testid="folder-view"
						>
							{view === "folders" ? (
								<List size={18} />
							) : (
								<FolderTree size={18} />
							)}
						</IconButton>
					)}
					<IconButton label={t("Look again")} onClick={() => void load()}>
						<RefreshCw size={18} />
					</IconButton>
					{!deeper && (
						<IconButton
							label={t("Remove this folder from Paperwren")}
							onClick={onRemove}
							data-testid="folder-remove"
						>
							<FolderX size={18} />
						</IconButton>
					)}
				</span>
			</div>

			{limit && files.length > 0 && (
				<p className={s.limit} data-testid="folder-limited">
					{limit}
				</p>
			)}
			{rows.length === 0 ? (
				<div className={s.noMatch} data-testid="folder-empty">
					<SearchX size={36} strokeWidth={1.5} />
					{files.length === 0
						? limit || t("No documents in this folder.")
						: q
							? t("Nothing matches “{query}”.", { query: q })
							: t("No files of this type here.")}
				</div>
			) : (
				<div className={s.list}>
					{rows.slice(0, shownRows).map((row) =>
						"folders" in row ? (
							<div key={`folder:${row.path}`} className={s.row}>
								<button
									type="button"
									className={s.rowMain}
									onClick={() => goTo(row.path)}
									data-testid="folder-subfolder"
								>
									<span className={s.folderIcon} aria-hidden="true">
										<FolderIcon size={isDesktop ? 30 : 34} strokeWidth={1.5} />
									</span>
									<span className={s.rowText}>
										<span className={s.name}>{row.name}</span>
										<span className={s.meta}>
											{tn(row.total, "{n} document", "{n} documents")}
										</span>
									</span>
									<ChevronRight
										size={18}
										className={`${s.rowArrow} pw-flip`}
										aria-hidden="true"
									/>
								</button>
							</div>
						) : (
							<div
								key={row.request.id}
								className={s.row}
								data-testid="folder-file"
							>
								<button
									type="button"
									className={s.rowMain}
									disabled={stale}
									onClick={() => {
										// A picture can then step through the others beside it.
										rememberPictures(
											(grouped ? node.files : visible).map(
												(file) => file.request,
											),
											folder.id,
										);
										onOpen(row.request);
									}}
								>
									<FileBadge
										format={formatFromName(row.name)}
										size={isDesktop ? 34 : 40}
									/>
									<span className={s.rowText}>
										<span className={s.name}>{row.name}</span>
										<span className={s.meta}>
											{[
												grouped ? "" : row.folder,
												row.size > 0 ? formatBytes(row.size) : "",
												formattedDates.get(row.request.id) ?? "",
											]
												.filter(Boolean)
												.map(isolate)
												.join(" · ")}
										</span>
									</span>
								</button>
								<IconButton
									label={t("More actions for {name}", { name: row.name })}
									disabled={stale}
									onClick={() => setMenuFor(row)}
									data-testid="folder-file-more"
								>
									<MoreVertical size={20} />
								</IconButton>
							</div>
						),
					)}
				</div>
			)}
			{rows.length > shownRows && (
				<div className={s.placeActions}>
					<Button
						variant="secondary"
						onClick={() => setShownRows((n) => n + PAGE)}
						data-testid="folder-more"
					>
						{t("Show {n} more", {
							n: Math.min(PAGE, rows.length - shownRows),
						})}
					</Button>
				</div>
			)}

			<Sheet
				open={menuFor !== null}
				title={menuFor?.name ?? ""}
				onClose={() => setMenuFor(null)}
				testId="folder-file-menu"
			>
				{menuFor && (
					<>
						<HandOffItems
							file={refOf(menuFor)}
							onDone={() => setMenuFor(null)}
							onOpen={onOpen}
							testPrefix="folder"
						/>
						<SheetItem
							icon={<Info size={20} />}
							onClick={() => {
								setDetailsFor(menuFor);
								setMenuFor(null);
							}}
							testId="folder-details"
						>
							{t("Details")}
						</SheetItem>
					</>
				)}
			</Sheet>
			{detailsFor && (
				<FileDetails
					file={refOf(detailsFor)}
					size={detailsFor.size}
					onClose={() => setDetailsFor(null)}
				/>
			)}
		</>
	);
}
