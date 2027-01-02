import { backend, takeScanPhoto } from "@/lib/backend";
import { hasCamera } from "@/lib/env";
import { unreadNote } from "@/lib/errors";
import { t, tn } from "@/lib/i18n";
import { SCAN_MARK, scansToPdf } from "@/lib/pdfTools";
import { findPage, releaseDetector, warmUp } from "@/lib/scan/detect";
import { fullQuad, scaleQuad, validCrop } from "@/lib/scan/geometry";
import { type Photo, ScanJob, decodePhoto, photoScale } from "@/lib/scan/job";
import { type KeptPage, type KeptScan, ScanKeeper } from "@/lib/scan/keep";
import { LOOKS, type Look } from "@/lib/scan/pixels";
import { createStoredValue } from "@/lib/storedValue";
import type { OpenRequest } from "@/lib/types";
import { useLeaveGuard } from "@/state/leave";
import { Button, Dialog, IconButton, Switch, toast } from "@/ui";
import {
	ArrowLeft,
	ArrowRight,
	Camera,
	Crop,
	FileDown,
	Images,
	Pencil,
	Sparkles,
	Trash2,
} from "lucide-react";
import {
	Component,
	type ReactNode,
	useCallback,
	useEffect,
	useRef,
	useState,
} from "react";
import { Choice, Go, useRun } from "../kit";
import { CaptureSession } from "./CaptureSession";
import s from "./Scan.module.css";
import { type EditResult, type PageSetup, ScanEditor } from "./ScanEditor";

interface ScanPage extends PageSetup {
	key: number;
	captured?: boolean;
	/** The photo as it was taken or chosen. */
	source: Blob;
	state: "working" | "ready" | "failed";
	/** Where the page is in its photo is known: found, or set by hand. */
	placed: boolean;
	checkEdges?: boolean;
	/** A small picture of the page, to show. */
	thumb: string | null;
	/** The finished page. */
	jpeg?: Blob;
	width?: number;
	height?: number;
	/** Bumped on each change, so a slow old render never wins. */
	version: number;
}

type Paper = "fit" | "a4" | "letter" | "card";
const PAPERS: Paper[] = ["fit", "a4", "letter", "card"];

/** The corners of a page not found in its photo yet. */
const NOWHERE: PageSetup["quad"] = [
	{ x: 0, y: 0 },
	{ x: 0, y: 0 },
	{ x: 0, y: 0 },
	{ x: 0, y: 0 },
];

/** The look of the last scan, which the next one starts with. */
const lastLook = createStoredValue<Look>({
	key: "scan_look_v1",
	initial: "clean",
	normalize: (value) =>
		LOOKS.includes(value as Look) ? (value as Look) : "clean",
});

/** A shot waits this long at most for its photo to be kept. */
const KEEP_WAIT_MS = 1500;
/** After a Discard, when the scanner should have gone. */
const STILL_HERE_MS = 1000;

const asKept = (page: ScanPage): KeptPage => ({
	key: page.key,
	source: page.source,
	quad: page.placed ? page.quad : null,
	quarters: page.quarters,
	look: page.look,
	checkEdges: page.checkEdges,
	captured: page.captured,
});

let keys = 0;
const MARK_KEY = "paperwren.scanMark";

function markSetting(): boolean {
	try {
		return localStorage.getItem(MARK_KEY) !== "off";
	} catch {
		return true;
	}
}

/** "Scan 2026-10-18 14.05.pdf", in the reader's language. */
function scanName(): string {
	const d = new Date();
	const two = (n: number) => String(n).padStart(2, "0");
	return `${t("Scan")} ${d.getFullYear()}-${two(d.getMonth() + 1)}-${two(d.getDate())} ${two(d.getHours())}.${two(d.getMinutes())}.pdf`;
}

/**
 * Paper to PDF: photograph each page (or choose photos already taken),
 * check its edges and pick its look, then save the pages as one PDF.
 * On Android the system camera handles each shot without a camera
 * permission. Touch browsers can use a continuous viewfinder.
 */
export function ScanTool({
	file,
	onOpen,
}: {
	file?: OpenRequest;
	onOpen: (request: OpenRequest) => void;
}) {
	const [pages, showPages] = useState<ScanPage[]>([]);
	const pagesRef = useRef(pages);
	const alive = useRef(true);
	const jobs = useRef(new Set<ScanJob>());
	const setPages = useCallback((change: (list: ScanPage[]) => ScanPage[]) => {
		if (!alive.current) return;
		pagesRef.current = change(pagesRef.current);
		showPages(pagesRef.current);
	}, []);
	const [editing, setEditing] = useState<{
		source: Blob;
		key?: number;
		initial?: PageSetup;
	} | null>(null);
	const [choice, setPaper] = useState<Paper>("fit");
	const paper = choice === "card" && pages.length !== 2 ? "fit" : choice;
	useEffect(() => {
		if (choice !== paper) setPaper(paper);
	}, [choice, paper]);
	const paperRef = useRef(paper);
	paperRef.current = paper;
	const [mark, setMarkState] = useState(markSetting);
	// Finishing a queued render changes no user choice. Editing, removing
	// or reordering pages invalidates an export, even during the picker.
	const revision = JSON.stringify([
		paper,
		mark,
		pages.map((p) => [p.key, p.version]),
	]);
	const { running, run, feedback } = useRun(
		onOpen,
		revision,
		file ? [file] : undefined,
	);
	const [capturing, setCapturing] = useState(false);
	const [discard, setDiscard] = useState<number | null>(null);
	const photos = useRef<HTMLInputElement>(null);
	const queue = useRef<Promise<unknown>>(Promise.resolve());

	const setMark = (on: boolean) => {
		setMarkState(on);
		try {
			localStorage.setItem(MARK_KEY, on ? "on" : "off");
		} catch {
			// Not remembered: on again next time.
		}
	};

	const update = useCallback(
		(key: number, change: (page: ScanPage) => Partial<ScanPage> | null) =>
			setPages((list) =>
				list.map((p) => {
					if (p.key !== key) return p;
					const next = change(p);
					if (!next) return p;
					if (next.thumb !== undefined && p.thumb && next.thumb !== p.thumb)
						URL.revokeObjectURL(p.thumb);
					return { ...p, ...next };
				}),
			),
		[setPages],
	);

	/** Make the full-size page, then let the photo's worker go. */
	const renderNow = useCallback(
		async (key: number, version: number, job: ScanJob, setup: PageSetup) => {
			if (!alive.current) {
				job.close();
				return;
			}
			jobs.current.add(job);
			try {
				const made = await job.render(setup.quad, setup.quarters, setup.look);
				update(key, (p) =>
					p.version === version
						? {
								state: "ready",
								jpeg: made.jpeg,
								width: made.width,
								height: made.height,
								thumb: URL.createObjectURL(made.thumb),
							}
						: null,
				);
			} catch {
				update(key, (p) =>
					p.version === version ? { state: "failed" } : null,
				);
			} finally {
				jobs.current.delete(job);
				job.close();
			}
		},
		[update],
	);
	/** The same in the background, one page at a time. */
	const render = useCallback(
		(key: number, version: number, job: ScanJob, setup: PageSetup) => {
			jobs.current.add(job);
			queue.current = queue.current.then(() =>
				renderNow(key, version, job, setup),
			);
		},
		[renderNow],
	);

	/** Make a page from its photo, in its turn: found in it first, if it
	 * has not been, then straightened and given the look it has by then. */
	const make = useCallback(
		(key: number) => {
			queue.current = queue.current.then(async () => {
				const page = () =>
					alive.current
						? pagesRef.current.find((p) => p.key === key)
						: undefined;
				const start = page();
				// Gone, or made already by the turn before.
				if (start?.state !== "working") return;
				let photo: Photo | null = null;
				let handed = false;
				try {
					photo = await decodePhoto(start.source);
					const scale = photoScale(photo);
					// The editor's canvas is not shown here.
					photo.view.width = 0;
					photo.view.height = 0;
					if (!page()) return;
					if (!page()?.placed) {
						const found = await findPage(photo.find);
						update(key, (p) =>
							p.placed
								? null
								: {
										quad: scaleQuad(found.quad, scale.find),
										checkEdges: !found.found,
										placed: true,
									},
						);
					}
					photo.find.width = 0;
					photo.find.height = 0;
					// Older drafts could store a reversed edge. Offer the photo
					// for review instead of silently mirroring the next export.
					const { width, height } = photo;
					const placed = page();
					if (placed && !validCrop(placed.quad, width, height)) {
						update(key, () => ({
							quad: fullQuad(width, height),
							checkEdges: true,
						}));
					}
					const now = page();
					if (!now) return;
					handed = true;
					// Made now, not queued: only one photo is held at a time.
					await renderNow(key, now.version, new ScanJob(photo.bitmap), now);
				} catch {
					update(key, () => ({ state: "failed" }));
				} finally {
					if (photo) {
						if (!handed) photo.bitmap.close();
						photo.view.width = 0;
						photo.view.height = 0;
						photo.find.width = 0;
						photo.find.height = 0;
					}
				}
			});
		},
		[renderNow, update],
	);

	// What a new page looks like: as the last scan did, until this one has
	// a look of its own.
	const scanLook = useRef<Look | null>(null);
	const startLook = () => scanLook.current ?? lastLook.value.get();
	useEffect(() => {
		void lastLook.load();
	}, []);

	/** Several photos at once: each found, straightened and cleaned by
	 * itself, to be checked afterwards with a tap. */
	const addMany = useCallback(
		(files: Blob[], captured = false) => {
			const added = files.map<ScanPage>((source) => ({
				key: ++keys,
				captured,
				source,
				quad: NOWHERE,
				placed: false,
				quarters: 0,
				look: scanLook.current ?? lastLook.value.get(),
				state: "working",
				thumb: null,
				version: 1,
			}));
			setPages((list) => [...list, ...added]);
			for (const page of added) make(page.key);
		},
		[make, setPages],
	);

	/** Every page with this look: made again where it had another. */
	const lookForAll = (look: Look) => {
		scanLook.current = look;
		const changed = pagesRef.current.filter((p) => p.look !== look);
		for (const { key } of changed)
			update(key, (p) => ({
				look,
				version: p.version + 1,
				// A photo that could not be opened still cannot.
				state: p.state === "failed" && !p.placed ? "failed" : "working",
			}));
		for (const { key } of changed) make(key);
	};

	// ---- Kept until it is saved (lib/scan/keep), should Android stop the
	// app behind the camera. ----
	const [keeper] = useState(() => new ScanKeeper());
	const keepPages = useCallback(() => {
		const pages = pagesRef.current;
		const layout = paperRef.current;
		return keeper.keep(
			pages.map(asKept),
			layout === "card" && pages.length !== 2 ? "fit" : layout,
		);
	}, [keeper]);
	const addCaptures = useCallback(
		(files: Blob[]) => {
			addMany(files, true);
			return Promise.race([
				keepPages(),
				new Promise<void>((done) => window.setTimeout(done, KEEP_WAIT_MS)),
			]);
		},
		[addMany, keepPages],
	);
	/** Pages Android stopped in the making, as they were. */
	const bringBack = useCallback(
		(scan: KeptScan) => {
			keeper.adopt(scan);
			keys = Math.max(keys, ...scan.pages.map((page) => page.key));
			if (PAPERS.includes(scan.paper as Paper)) setPaper(scan.paper as Paper);
			const looks = new Set(scan.pages.map((page) => page.look));
			if (looks.size === 1) [scanLook.current] = looks;
			setPages((list) => [
				...scan.pages.map<ScanPage>((page) => ({
					...page,
					quad: page.quad ?? NOWHERE,
					placed: !!page.quad,
					state: "working",
					thumb: null,
					version: 1,
				})),
				...list,
			]);
			for (const page of scan.pages) make(page.key);
			if (scan.lost) toast(t("Only part of your scan could be brought back."));
		},
		[keeper, make, setPages],
	);
	const [offer, setOffer] = useState<KeptScan | null>(null);
	useEffect(() => {
		if (!offer) return;
		const timer = window.setTimeout(
			() => {
				keeper.dismiss(offer);
				setOffer(null);
			},
			Math.max(0, offer.expires - Date.now()),
		);
		return () => window.clearTimeout(timer);
	}, [offer, keeper]);
	const discardOffer = (scan: KeptScan) => {
		setOffer(null);
		toast(t("Scan discarded"), {
			label: t("Undo"),
			run: () => {
				if (alive.current && scan.expires > Date.now()) setOffer(scan);
				else keeper.dismiss(scan);
			},
			onExpire: () => void keeper.discard(scan).catch(() => {}),
		});
	};

	const resumed = useRef(false);
	const [recovering, setRecovering] = useState(
		() => !!window.__paperwrenAndroidExtras?.recoveredPhoto?.(),
	);
	useEffect(() => {
		if (resumed.current) return;
		resumed.current = true;
		void (async () => {
			const kept = await keeper.recover().catch(() => null);
			if (!alive.current) return;
			if (!recovering) {
				if (kept?.pages.length) setOffer(kept);
				return;
			}
			// Back from the camera: on with the same scan, and the new photo
			// at its end. The photo is taken over first, so that pages too
			// much for this device could not bring it back again and again.
			let photo: Blob | null = null;
			try {
				photo = await takeScanPhoto(true);
			} catch {
				if (alive.current)
					toast(t("The photo was interrupted. Take it again."));
			}
			if (!alive.current) return;
			if (kept?.pages.length && kept.expires > Date.now()) bringBack(kept);
			if (photo) {
				void addCaptures([photo]);
				if (kept && !kept.pages.length)
					toast(t("Only the last photo could be brought back."));
			}
			setRecovering(false);
		})();
	}, [recovering, addCaptures, bringBack, keeper]);

	const take = (list: FileList | null) => {
		const files = [...(list ?? [])].filter(
			(f) => f.type.startsWith("image/") || /\.(heic|heif)$/i.test(f.name),
		);
		if (list?.length && !files.length) toast(t("Choose a photo or a picture"));
		if (files.length === 1) setEditing({ source: files[0] });
		else if (files.length > 1) addMany(files);
	};

	// A picture handed in from the viewer opens straight in the editor.
	const given = useRef(false);
	useEffect(() => {
		if (!file || given.current) return;
		given.current = true;
		backend
			.read(file.reopen)
			.then((bytes) => {
				if (alive.current) setEditing({ source: new Blob([bytes]) });
			})
			.catch((err) => {
				if (alive.current) toast(unreadNote(err, file.name));
			});
	}, [file]);

	useEffect(() => {
		alive.current = true;
		warmUp();
		return () => {
			alive.current = false;
			keeper.release();
			releaseDetector();
			for (const job of jobs.current) job.close();
			jobs.current.clear();
			for (const p of pagesRef.current)
				if (p.thumb) URL.revokeObjectURL(p.thumb);
		};
	}, [keeper]);

	const done = (result: EditResult) => {
		const target = editing;
		setEditing(null);
		if (!target) return;
		const setup: PageSetup = {
			quad: result.quad,
			quarters: result.quarters,
			look: result.look,
		};
		// The look of a scan's only page is the scan's, and the next page
		// starts with it. One page apart from the rest stays apart.
		const others = pagesRef.current.some((p) => p.key !== target.key);
		if (!others) scanLook.current = result.look;
		if (result.split) {
			const previous = pagesRef.current.find((p) => p.key === target.key);
			const [first, second] = result.split.map<ScanPage>((quad, index) => ({
				...setup,
				key: !index && previous ? previous.key : ++keys,
				quad,
				source: target.source,
				captured: previous?.captured,
				placed: true,
				state: "working",
				thumb: null,
				version: !index && previous ? previous.version + 1 : 1,
			}));
			if (previous?.thumb) URL.revokeObjectURL(previous.thumb);
			setPages((list) =>
				previous
					? list.flatMap((p) =>
							p.key === previous.key ? [first, second] : [p],
						)
					: [...list, first, second],
			);
			// Reuse the editor's bitmap for the first page. Open the second
			// only after that worker has released its copy of the photo.
			render(first.key, first.version, result.job, first);
			make(second.key);
			if (result.every) lookForAll(result.look);
			return;
		}
		const thumb = result.thumb ? URL.createObjectURL(result.thumb) : null;
		if (target.key !== undefined) {
			const key = target.key;
			const version =
				(pagesRef.current.find((p) => p.key === key)?.version ?? 0) + 1;
			update(key, () => ({
				...setup,
				placed: true,
				checkEdges: false,
				state: "working",
				thumb,
				version,
			}));
			render(key, version, result.job, setup);
			if (result.every) lookForAll(result.look);
			return;
		}
		const key = ++keys;
		setPages((list) => [
			...list,
			{
				key,
				source: target.source,
				...setup,
				placed: true,
				state: "working",
				thumb,
				version: 1,
			},
		]);
		render(key, 1, result.job, setup);
		if (result.every) lookForAll(result.look);
	};

	const move = (key: number, by: -1 | 1) =>
		setPages((list) => {
			const at = list.findIndex((p) => p.key === key);
			const to = at + by;
			if (at < 0 || to < 0 || to >= list.length) return list;
			const next = [...list];
			[next[at], next[to]] = [next[to], next[at]];
			return next;
		});
	const remove = (key: number) =>
		setPages((list) => {
			const page = list.find((p) => p.key === key);
			if (page?.thumb) URL.revokeObjectURL(page.thumb);
			return list.filter((p) => p.key !== key);
		});

	const working = pages.filter((p) => p.state === "working").length;
	const failed = pages.some((p) => p.state === "failed");
	// Pages or export options changed since the last saved PDF are asked
	// about before leaving the tool.
	// The snapshot must not keep a removed camera original or PDF pages alive.
	const [savedSnapshot, setSavedSnapshot] = useState<{
		pages: WeakSet<ScanPage>;
		revision: string;
	} | null>(null);
	const dirty = pages.length > 0 && savedSnapshot?.revision !== revision;
	// Kept as it changes, and let go once it is saved, emptied or discarded.
	const toKeep = JSON.stringify([
		paper,
		pages.map((p) => ({ ...asKept(p), source: undefined })),
	]);
	// biome-ignore lint/correctness/useExhaustiveDependencies: toKeep says what changed
	useEffect(() => {
		if (dirty) void keepPages();
		else void keeper.clear();
	}, [dirty, toKeep, keeper, keepPages]);
	const discarded = useCallback(() => {
		void keeper.clear();
		// Still here a moment later: the leaving did not happen after all.
		return () =>
			void window.setTimeout(() => {
				if (alive.current) void keepPages();
			}, STILL_HERE_MS);
	}, [keeper, keepPages]);
	const save = async (leaving: boolean) => {
		if (recovering) return false;
		const exported = new WeakSet<ScanPage>();
		const saved = await run(async () => {
			const before = queue.current;
			await before;
			if (!alive.current || before !== queue.current) return null;
			const ready = pagesRef.current;
			if (!ready.length || ready.some((p) => !p.jpeg || p.state !== "ready"))
				throw new Error("pages not ready");
			// Capture the exact revision going into the PDF so any edit made
			// during PDF generation or saving keeps the leave guard dirty.
			for (const page of ready) exported.add(page);
			const scans = await Promise.all(
				ready.map(async (p) => ({
					bytes: new Uint8Array(await (p.jpeg as Blob).arrayBuffer()),
					width: p.width ?? 1,
					height: p.height ?? 1,
				})),
			);
			const bytes = await scansToPdf(scans, {
				paper,
				mark: mark ? SCAN_MARK : undefined,
			});
			if (!alive.current) return null;
			return {
				name: scanName(),
				bytes,
				mime: "application/pdf",
			};
		}, leaving);
		// Mark saved only once the PDF has actually been saved.
		if (!saved || !alive.current) return false;
		setSavedSnapshot({ pages: exported, revision });
		const looks = new Set(pages.map((p) => p.look));
		const [look] = looks;
		if (looks.size === 1 && look !== lastLook.value.get())
			lastLook.edit(() => look);
		return true;
	};
	useLeaveGuard(
		dirty || recovering,
		undefined,
		discarded,
		dirty && !recovering && !working && !failed && !running
			? () => save(true)
			: undefined,
	);

	const inputs = (
		<>
			{capturing && (
				<CaptureSession
					count={pages.length}
					thumbnail={pages[pages.length - 1]?.thumb}
					onPhotos={addCaptures}
					onDone={() => setCapturing(false)}
				/>
			)}
			<input
				ref={photos}
				type="file"
				accept="image/*,.heic,.heif"
				multiple
				hidden
				onChange={(e) => {
					take(e.target.files);
					e.target.value = "";
				}}
				data-testid="scan-photos-input"
			/>
		</>
	);
	const openCamera = () => setCapturing(true);
	const openPhotos = () => photos.current?.click();

	return (
		<>
			{inputs}
			{!pages.length ? (
				<>
					{offer && (
						<section
							className={s.offer}
							aria-label={t("Carry on with your scan")}
							data-testid="scan-kept"
						>
							<p>
								<strong>{t("Carry on with your scan")}</strong>
								<span>{tn(offer.pages.length, "{n} page", "{n} pages")}</span>
							</p>
							<div className={s.offerButtons}>
								<Button
									variant="ghost"
									onClick={() => discardOffer(offer)}
									data-testid="scan-kept-discard"
								>
									{t("Discard")}
								</Button>
								<Button
									onClick={() => {
										setOffer(null);
										if (offer.expires > Date.now()) bringBack(offer);
										else keeper.dismiss(offer);
									}}
									data-testid="scan-kept-go"
								>
									{t("Continue")}
								</Button>
							</div>
						</section>
					)}
					<div className={s.start}>
						<ScanArt />
						<h3>{t("Turn paper into a PDF")}</h3>
						<p>
							{hasCamera
								? t(
										"Take a photo of the page, or choose photos you already have. Paperwren finds the edges, straightens the page and cleans it up.",
									)
								: t(
										"Choose photos of your pages. Paperwren finds the edges, straightens each page and cleans it up.",
									)}
						</p>
						<div className={s.buttons}>
							{hasCamera && (
								<Button
									onClick={openCamera}
									disabled={recovering}
									data-testid="scan-camera"
								>
									<Camera size={18} />
									{t("Take a photo")}
								</Button>
							)}
							<Button
								variant={hasCamera ? "secondary" : "primary"}
								disabled={recovering}
								onClick={openPhotos}
								data-testid="scan-photos"
							>
								<Images size={18} />
								{t("Choose photos")}
							</Button>
						</div>
					</div>
					<ol className={s.howTo}>
						<li>
							<span>
								<Crop size={17} />
							</span>
							{t("We find the page's edges; drag them if you need to")}
						</li>
						<li>
							<span>
								<Sparkles size={17} />
							</span>
							{t("Pick a look: clean, grey or black & white")}
						</li>
						<li>
							<span>
								<FileDown size={17} />
							</span>
							{t("Save every page together as one PDF")}
						</li>
					</ol>
				</>
			) : (
				<>
					<div className={s.pagesHead}>
						<h3>{t("Your pages")}</h3>
						<span>{tn(pages.length, "{n} page", "{n} pages")}</span>
					</div>
					<div className={s.pages} data-testid="scan-pages">
						{pages.map((p, i) => (
							<div key={p.key} className={s.page} data-testid="scan-page">
								<button
									type="button"
									className={s.pageOpen}
									data-state={p.state}
									disabled={p.state === "working" && !p.thumb}
									aria-label={t("Change page {n}", { n: i + 1 })}
									onClick={() =>
										setEditing({
											source: p.source,
											key: p.key,
											initial:
												p.state === "failed"
													? undefined
													: {
															quad: p.quad,
															quarters: p.quarters,
															look: p.look,
														},
										})
									}
								>
									{p.thumb ? (
										<img src={p.thumb} alt="" />
									) : p.state === "failed" ? (
										t("Couldn't make this page. Tap to try again.")
									) : (
										<span className={s.placeholder} />
									)}
									<span className={s.pageNumber}>{i + 1}</span>
									{p.checkEdges && p.state === "ready" && (
										<span className={s.checkEdges}>{t("Check the edges")}</span>
									)}
									{p.state === "working" ? (
										<span
											className={s.working}
											role="status"
											aria-label={t("Working…")}
										/>
									) : (
										p.state === "ready" && (
											<span className={s.pageEdit} aria-hidden="true">
												<Pencil size={14} />
											</span>
										)
									)}
								</button>
								<div className={s.pageTools}>
									<IconButton
										label={t("Move earlier")}
										disabled={i === 0}
										onClick={() => move(p.key, -1)}
									>
										<ArrowLeft size={17} className="pw-flip" />
									</IconButton>
									<IconButton
										label={t("Move later")}
										disabled={i === pages.length - 1}
										onClick={() => move(p.key, 1)}
									>
										<ArrowRight size={17} className="pw-flip" />
									</IconButton>
									<IconButton
										label={t("Remove page {n}", { n: i + 1 })}
										onClick={() => {
											if (p.captured && !savedSnapshot?.pages.has(p))
												setDiscard(p.key);
											else remove(p.key);
										}}
										data-testid="scan-remove"
									>
										<Trash2 size={17} />
									</IconButton>
								</div>
							</div>
						))}
						<div className={s.addTile}>
							<span>{t("Add a page")}</span>
							{hasCamera && (
								<button
									type="button"
									onClick={openCamera}
									disabled={recovering}
								>
									<Camera size={17} />
									{t("Camera")}
								</button>
							)}
							<button
								type="button"
								onClick={openPhotos}
								disabled={recovering}
								data-testid="scan-add-photos"
							>
								<Images size={17} />
								{t("Photos")}
							</button>
						</div>
					</div>
					<p className={s.tapHint}>
						{failed
							? t("A page couldn't be made. Tap it to try again, or remove it.")
							: t("Tap a page to change its edges or its look.")}
					</p>
					<div className={s.options}>
						<Choice<Paper>
							label={t("Page size")}
							value={paper}
							onChange={setPaper}
							options={[
								["fit", t("As scanned")],
								["a4", "A4"],
								["letter", "Letter"],
								...(pages.length === 2
									? [["card", t("ID card")] as [Paper, string]]
									: []),
							]}
							testId="scan-paper"
						/>
						{paper === "card" && (
							<p className={s.tapHint} data-testid="scan-card-hint">
								{t(
									"Front above back on one A4 sheet. Crop both sides closely to fit 85.6 × 54 mm.",
								)}
							</p>
						)}
						<div className={s.markRow}>
							<Switch
								label={t("Add “Scanned with Paperwren”")}
								hint={t(
									"A small grey line at the foot of each page. Turn it off for a clean page.",
								)}
								checked={mark}
								onChange={setMark}
								testId="scan-mark"
							/>
						</div>
					</div>
				</>
			)}
			{feedback}
			{discard !== null && (
				<Dialog
					open
					alert
					title={t("Discard this camera photo?")}
					onClose={() => setDiscard(null)}
					testId="scan-discard"
					actions={
						<>
							<Button variant="ghost" onClick={() => setDiscard(null)}>
								{t("Cancel")}
							</Button>
							<Button
								variant="danger"
								data-testid="scan-discard-go"
								onClick={() => {
									remove(discard);
									setDiscard(null);
								}}
							>
								{t("Discard")}
							</Button>
						</>
					}
				>
					{t("This photo has no saved copy.")}
				</Dialog>
			)}
			{pages.length > 0 && (
				<Go
					label={
						working
							? tn(working, "Finishing {n} page…", "Finishing {n} pages…")
							: t("Save PDF")
					}
					disabled={recovering || !pages.length || failed}
					running={running}
					onClick={() => void save(false)}
				/>
			)}
			{editing && (
				<EditorBoundary onFail={() => setEditing(null)}>
					<ScanEditor
						source={editing.source}
						initial={editing.initial}
						startLook={startLook()}
						others={pages.some((p) => p.key !== editing.key)}
						editing={editing.key !== undefined}
						page={
							editing.key !== undefined
								? pages.findIndex((p) => p.key === editing.key) + 1
								: pages.length + 1
						}
						onCancel={() => setEditing(null)}
						onDone={done}
					/>
				</EditorBoundary>
			)}
		</>
	);
}

/** Should the editor ever fail, it closes and says so; the pages
 * already made, and the rest of the app, stay as they were. */
class EditorBoundary extends Component<
	{ children: ReactNode; onFail: () => void },
	{ failed: boolean }
> {
	state = { failed: false };
	static getDerivedStateFromError() {
		return { failed: true };
	}
	componentDidCatch() {
		toast(
			t(
				"Something went wrong with this photo. Take it again, or choose another.",
			),
		);
		this.props.onFail();
	}
	render() {
		return this.state.failed ? null : this.props.children;
	}
}

/** A page with its corners found: the tool's picture. */
function ScanArt() {
	return (
		<svg className={s.startArt} viewBox="0 0 92 92" aria-hidden="true">
			<rect
				x="22"
				y="14"
				width="48"
				height="64"
				rx="4"
				fill="var(--surface)"
				stroke="var(--line-strong)"
				strokeWidth="1.5"
				transform="rotate(-6 46 46)"
			/>
			<g transform="rotate(-6 46 46)" fill="var(--accent)">
				<rect x="30" y="28" width="26" height="3.5" rx="1.75" />
				<rect x="30" y="36" width="32" height="3.5" rx="1.75" opacity="0.7" />
				<rect x="30" y="44" width="20" height="3.5" rx="1.75" opacity="0.5" />
			</g>
			<g
				fill="none"
				stroke="var(--accent)"
				strokeWidth="3.5"
				strokeLinecap="round"
				strokeLinejoin="round"
			>
				<path d="M10 22V10h12" />
				<path d="M70 10h12v12" />
				<path d="M82 70v12H70" />
				<path d="M22 82H10V70" />
			</g>
		</svg>
	);
}
