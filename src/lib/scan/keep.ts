/**
 * A scan not saved yet, kept on the device while it is made. Every photo
 * puts Paperwren behind the camera app, where Android may stop it: the
 * pages are then offered back the next time the scanner opens.
 *
 * Kept no longer than it has to be: gone with Save and with Discard, and
 * after an hour in any case, as the camera's own photo is. Nothing here
 * leaves the device.
 */
import type { Quad } from "./geometry";
import type { Look } from "./pixels";

/** The same hour MainActivity gives a photo it can bring back. */
export const KEEP_MS = 3_600_000;

/** One page: its photo, and what the reader did with it. */
export interface KeptPage {
	key: number;
	/** The photo as taken or chosen. */
	source: Blob;
	/** Where the page is in it; null until it has been found. */
	quad: Quad | null;
	quarters: number;
	look: Look;
	checkEdges?: boolean;
	captured?: boolean;
}

export interface KeptScan {
	id: string;
	paper: string;
	/** In order. None when its hour had passed. */
	pages: KeptPage[];
	/** There were more pages than these. */
	lost: boolean;
}

/** As stored: the photos apart, so that turning a page or changing its
 * look does not write its photo again. */
interface Stored {
	id: string;
	/** The last change (ms). */
	touched: number;
	paper: string;
	pages: Array<Omit<KeptPage, "source">>;
	lost: boolean;
}

const DB_NAME = "paperwren-scan";
const SCANS = "scans";
const PHOTOS = "photos";
/** Set while anything may be kept: App looks for it at the start, so that
 * a start without a scan loads none of this. */
const SCAN_KEPT = "paperwren.scanKept";

const has = () => typeof indexedDB !== "undefined" && indexedDB !== null;
const photoKey = (id: string, page: number) => `${id}/${page}`;
const flag = (on: boolean) => {
	try {
		if (on) localStorage.setItem(SCAN_KEPT, "1");
		else localStorage.removeItem(SCAN_KEPT);
	} catch {
		// No storage: it is looked at when the scanner opens instead.
	}
};

let opened: Promise<IDBDatabase> | null = null;
function db(): Promise<IDBDatabase> {
	opened ??= new Promise<IDBDatabase>((resolve, reject) => {
		const request = indexedDB.open(DB_NAME, 1);
		request.onupgradeneeded = () => {
			request.result.createObjectStore(SCANS, { keyPath: "id" });
			request.result.createObjectStore(PHOTOS);
		};
		request.onsuccess = () => {
			const database = request.result;
			database.onversionchange = () => {
				database.close();
				opened = null;
			};
			resolve(database);
		};
		request.onerror = () => {
			opened = null;
			reject(request.error);
		};
	});
	return opened;
}

/** All of it or none: resolves once it is on the device. */
async function write(
	change: (scans: IDBObjectStore, photos: IDBObjectStore) => void,
) {
	const database = await db();
	await new Promise<void>((resolve, reject) => {
		const work = database.transaction([SCANS, PHOTOS], "readwrite");
		work.oncomplete = () => resolve();
		work.onabort = () => reject(work.error ?? new Error("not kept"));
		work.onerror = () => reject(work.error ?? new Error("not kept"));
		change(work.objectStore(SCANS), work.objectStore(PHOTOS));
		// Not held open for an answer: the app may be stopped any moment.
		work.commit?.();
	});
}

async function read<T>(store: string, from: (s: IDBObjectStore) => IDBRequest) {
	const database = await db();
	return new Promise<T>((resolve, reject) => {
		const request = from(database.transaction(store).objectStore(store));
		request.onsuccess = () => resolve(request.result as T);
		request.onerror = () => reject(request.error);
	});
}

const photosOf = (id: string) => IDBKeyRange.bound(`${id}/`, `${id}0`);

// ---------- Scans being made now ----------
// Held by a lock, which goes with the page that took it: another window's
// scan is not offered here, and one whose page was stopped is.
const lockName = (id: string) => `paperwren-scan-${id}`;
async function beingMade(): Promise<Set<string>> {
	const held = await navigator.locks
		?.query()
		.then((state) => state.held ?? [])
		.catch(() => []);
	return new Set((held ?? []).map((lock) => lock.name ?? ""));
}

const due = (scan: Stored, now = Date.now()) =>
	now - scan.touched > KEEP_MS || scan.touched > now + KEEP_MS;

/** Take the pages out, leaving only that there were some. */
const forget = (scan: Stored) =>
	write((scans, photos) => {
		photos.delete(photosOf(scan.id));
		scans.put({ ...scan, pages: [], lost: true });
	});

let timer: ReturnType<typeof setTimeout> | undefined;

/** Let go of every scan whose hour has passed, now and, while the app
 * runs, when it does. */
export async function expireScans(): Promise<void> {
	if (!has()) return;
	clearTimeout(timer);
	const all = await read<Stored[]>(SCANS, (s) => s.getAll());
	let next = Number.POSITIVE_INFINITY;
	for (const scan of all) {
		if (!scan.pages.length) continue;
		if (due(scan)) await forget(scan);
		else next = Math.min(next, scan.touched + KEEP_MS - Date.now());
	}
	if (next < Number.POSITIVE_INFINITY)
		timer = setTimeout(() => void expireScans().catch(() => {}), next + 1000);
	else if (!all.length) flag(false);
}

/** The latest scan nobody is making any more, or null. What is left of
 * one that has expired is said once (`lost`, with no pages). */
export async function keptScan(): Promise<KeptScan | null> {
	if (!has()) return null;
	await expireScans();
	const making = await beingMade();
	const all = (await read<Stored[]>(SCANS, (s) => s.getAll()))
		.filter((scan) => !making.has(lockName(scan.id)))
		.sort((a, b) => b.touched - a.touched);
	const latest = all.find((scan) => scan.pages.length) ?? all[0];
	for (const scan of all) if (!scan.pages.length) await dropScan(scan.id);
	if (!latest) return null;
	const { id, paper, pages, lost } = latest;
	const found: KeptPage[] = [];
	for (const page of pages) {
		const source = await read<Blob | undefined>(PHOTOS, (s) =>
			s.get(photoKey(id, page.key)),
		);
		if (source) found.push({ ...page, source });
	}
	return { id, paper, pages: found, lost: lost || found.length < pages.length };
}

export const dropScan = (id: string) =>
	write((scans, photos) => {
		photos.delete(photosOf(id));
		scans.delete(id);
	});

/** Keeps one scan as it is made. */
export class ScanKeeper {
	private id =
		`${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 10)}`;
	/** The pages whose photos are on the device. */
	private written = new Set<number>();
	private queue: Promise<unknown> = Promise.resolve();
	private lost = false;
	private touched = 0;
	/** Something of it may be on the device. */
	private any = false;
	private unlock: (() => void) | null = null;

	private lock() {
		if (this.unlock) return;
		this.unlock = () => {};
		void navigator.locks
			?.request(
				lockName(this.id),
				() =>
					new Promise<void>((done) => {
						this.unlock = done;
					}),
			)
			.catch(() => {});
	}

	/** Go on with a kept scan: what is on the device is this one's now. */
	adopt(scan: KeptScan) {
		this.id = scan.id;
		this.written = new Set(scan.pages.map((page) => page.key));
		this.touched = Date.now();
		this.any = true;
		this.lock();
	}

	/** Keep the scan as it is now. Resolves once it is on the device, or
	 * could not be put there: a scan is never held up by this. */
	keep(pages: KeptPage[], paper: string): Promise<void> {
		if (!has()) return Promise.resolve();
		this.lock();
		this.any = true;
		flag(true);
		const run = this.queue.then(async () => {
			// Left open for its whole hour: the photos have gone, and are
			// put there again with this change.
			if (Date.now() - this.touched > KEEP_MS) this.written.clear();
			this.touched = Date.now();
			const stored = (list: KeptPage[]): Stored => ({
				id: this.id,
				touched: this.touched,
				paper,
				pages: list.map(({ source: _, ...page }) => page),
				lost: this.lost,
			});
			const fresh = pages.filter((page) => !this.written.has(page.key));
			const now = new Set(pages.map((page) => page.key));
			const gone = [...this.written].filter((key) => !now.has(key));
			const put = (list: KeptPage[], add: KeptPage[]) =>
				write((scans, photos) => {
					for (const key of gone) photos.delete(photoKey(this.id, key));
					for (const page of add)
						photos.put(page.source, photoKey(this.id, page.key));
					scans.put(stored(list));
				});
			try {
				await put(pages, fresh);
				for (const page of fresh) this.written.add(page.key);
			} catch {
				// No room for more. The pages already there stay, and it is
				// known that they are not all.
				this.lost = true;
				await put(
					pages.filter((page) => this.written.has(page.key)),
					[],
				).catch(() => {});
			}
			for (const key of gone) this.written.delete(key);
			await expireScans().catch(() => {});
		});
		this.queue = run.catch(() => {});
		return run.catch(() => {});
	}

	/** Saved, or discarded: nothing of it stays. */
	clear(): Promise<void> {
		if (!this.any) return Promise.resolve();
		this.any = false;
		const run = this.queue.then(async () => {
			this.written.clear();
			this.lost = false;
			await dropScan(this.id);
			await expireScans();
		});
		this.queue = run.catch(() => {});
		return run.catch(() => {});
	}

	/** The scanner has gone: what is still kept may be offered again. */
	release() {
		this.unlock?.();
		this.unlock = null;
	}
}
