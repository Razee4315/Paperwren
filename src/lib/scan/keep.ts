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
	expires: number;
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
			database.onclose = () => {
				opened = null;
			};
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
		try {
			change(work.objectStore(SCANS), work.objectStore(PHOTOS));
		} catch (error) {
			work.abort();
			reject(error);
		}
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
// Reserve a draft before showing Continue. A query alone would let two
// windows offer the same interruption and overwrite each other's changes.
function reserve(id: string) {
	let release!: () => void;
	const held = new Promise<void>((resolve) => {
		release = resolve;
	});
	const ready = new Promise<boolean>((resolve) => {
		if (!navigator.locks) return resolve(true);
		void navigator.locks
			.request(`paperwren-scan-${id}`, { ifAvailable: true }, (lock) => {
				resolve(!!lock);
				if (lock) return held;
			})
			.catch(() => resolve(false));
	});
	return { id, release, ready };
}

const due = (scan: Stored, now = Date.now()) =>
	!Number.isFinite(scan.touched) ||
	now - scan.touched >= KEEP_MS ||
	scan.touched > now + KEEP_MS;

let timer: ReturnType<typeof setTimeout> | undefined;

/** Let go of every scan whose hour has passed, now and, while the app
 * runs, when it does. */
export async function expireScans(): Promise<void> {
	if (!has()) return;
	let next = Number.POSITIVE_INFINITY;
	// A fresh edit can race a sweep from another window. Read and expire
	// in one transaction so a stale list cannot remove the newer photos.
	await write((scans, photos) => {
		const all = scans.getAll();
		all.onsuccess = () => {
			for (const scan of all.result as Stored[]) {
				if (!scan.pages.length) continue;
				if (due(scan)) {
					photos.delete(photosOf(scan.id));
					scans.put({ ...scan, pages: [], lost: true });
				} else next = Math.min(next, scan.touched + KEEP_MS);
			}
			flag(all.result.length > 0);
		};
	});
	clearTimeout(timer);
	if (Number.isFinite(next)) {
		timer = setTimeout(
			() => {
				if (document.hidden) {
					document.addEventListener("visibilitychange", retry, { once: true });
				} else retry();
			},
			Math.max(0, next - Date.now()),
		);
	}
}

function retry() {
	void expireScans().catch(() => {});
}

/** Read a consistent snapshot in one transaction, even on a long scan.
 * A lost photo must not hide the remaining pages or another draft. */
async function snapshot(id: string) {
	let result: KeptScan | null = null;
	await write((scans, photos) => {
		const item = scans.get(id);
		item.onsuccess = () => {
			const scan: Stored | undefined = item.result;
			if (!scan) return;
			const pages: KeptPage[] = [];
			const current = {
				id,
				pages,
				paper: scan.paper,
				lost: scan.lost,
				expires: scan.touched + KEEP_MS,
			};
			result = current;
			const remove = () => {
				photos.delete(photosOf(id));
				scans.delete(id);
				current.lost = true;
			};
			if (!scan.pages.length || due(scan)) return remove();
			for (const [index, page] of scan.pages.entries()) {
				const photo = photos.get(photoKey(id, page.key));
				photo.onsuccess = () => {
					const source = photo.result;
					if (source instanceof Blob && source.size)
						pages.push({ ...page, source });
					else current.lost = true;
					if (index === scan.pages.length - 1 && !pages.length) remove();
				};
			}
		};
	});
	return result as KeptScan | null;
}

async function recover(
	offer?: (lock: ReturnType<typeof reserve>) => void,
): Promise<KeptScan | null> {
	if (!has()) return null;
	await expireScans();
	const all = (await read<Stored[]>(SCANS, (s) => s.getAll())).sort(
		(a, b) => b.touched - a.touched,
	);
	let missing: KeptScan | null = null;
	for (const { id } of all) {
		const lock = reserve(id);
		if (!(await lock.ready)) continue;
		let retained = false;
		try {
			const scan = await snapshot(id);
			if (!scan) continue;
			if (!scan.pages.length) {
				missing ??= scan;
				continue;
			}
			if (offer) {
				offer(lock);
				retained = true;
			}
			return scan;
		} finally {
			if (!retained) lock.release();
		}
	}
	return missing;
}

export const keptScan = () => recover();

export const dropScan = (id: string, expires?: number) =>
	write((scans, photos) => {
		const remove = () => {
			photos.delete(photosOf(id));
			scans.delete(id);
		};
		if (expires === undefined) return remove();
		const item = scans.get(id);
		item.onsuccess = () => {
			if (item.result?.touched === expires - KEEP_MS) remove();
		};
	});

/** Keeps one scan as it is made. */
export class ScanKeeper {
	private id =
		`${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 10)}`;
	/** The pages whose photos are on the device. */
	private written = new Set<number>();
	private queue: Promise<unknown> = Promise.resolve();
	/** Something of it may be on the device. */
	private any = false;
	private lock: ReturnType<typeof reserve> | null = null;
	private offer: ReturnType<typeof reserve> | null = null;
	private revision = 0;

	recover() {
		const revision = this.revision;
		return recover((lock) => {
			if (revision !== this.revision) lock.release();
			else this.offer = lock;
		});
	}

	dismiss(scan: KeptScan) {
		if (this.offer?.id === scan.id) {
			this.offer.release();
			this.offer = null;
		}
	}

	async discard(scan: KeptScan) {
		try {
			await dropScan(scan.id, scan.expires);
		} finally {
			this.dismiss(scan);
		}
	}

	/** Go on with a kept scan: what is on the device is this one's now. */
	adopt(scan: KeptScan) {
		this.lock?.release();
		if (this.offer?.id === scan.id) {
			this.lock = this.offer;
			this.offer = null;
		} else this.lock = reserve(scan.id);
		this.id = scan.id;
		this.written = new Set(scan.pages.map((page) => page.key));
		this.any = true;
	}

	/** Keep the scan as it is now. Resolves once it is on the device, or
	 * could not be put there: a scan is never held up by this. */
	keep(pages: KeptPage[], paper: string): Promise<void> {
		if (!has()) return Promise.resolve();
		this.lock ??= reserve(this.id);
		const lock = this.lock;
		this.any = true;
		flag(true);
		const run = this.queue.then(async () => {
			const { id } = lock;
			if (!(await lock.ready) || id !== this.id) return;
			const written = this.written;
			const put = (addPhotos: boolean) =>
				write((scans, photos) => {
					// A sweep may have expired this draft since the last edit.
					// Only skip photos known to be present in this transaction.
					const existing = scans.get(id);
					existing.onsuccess = () => {
						const prior: Stored | undefined = existing.result;
						const available = new Set(prior?.pages.map((p) => p.key));
						const list: Stored["pages"] = [];
						for (const { source, ...page } of pages) {
							if (!available.delete(page.key) || !written.has(page.key)) {
								if (!addPhotos) continue;
								photos.put(source, photoKey(id, page.key));
							}
							list.push(page);
						}
						for (const key of available) photos.delete(photoKey(id, key));
						scans.put({
							id,
							touched: Date.now(),
							paper,
							pages: list,
							lost: list.length < pages.length,
						} satisfies Stored);
					};
				});
			try {
				await put(true);
				if (id === this.id)
					this.written = new Set(pages.map((page) => page.key));
			} catch {
				// No room for more. The pages already there stay, and it is
				// known that they are not all.
				await put(false).catch(() => {});
			}
			await expireScans().catch(() => {});
		});
		this.queue = run.catch(() => {});
		return run.catch(() => {});
	}

	/** Saved, or discarded: nothing of it stays. */
	clear(): Promise<void> {
		if (!this.any) return Promise.resolve();
		const id = this.id;
		this.any = false;
		const run = this.queue.then(async () => {
			if (this.id === id) this.written.clear();
			await dropScan(id);
			await expireScans();
		});
		this.queue = run.catch(() => {});
		return run.catch(() => {});
	}

	/** The scanner has gone: what is still kept may be offered again. */
	release() {
		this.revision++;
		this.offer?.release();
		this.offer = null;
		const lock = this.lock;
		this.lock = null;
		if (lock) void this.queue.then(lock.release);
	}
}
