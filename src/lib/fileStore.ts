/**
 * IndexedDB persistence for browser-picked files. The in-memory File
 * map dies with the page, so before this store every recent turned
 * "Not available" after a reload and could never reopen. Desktop
 * reads the file back from disk; this store is the browser
 * equivalent. It is the "cache" the settings screen clears, with a
 * byte cap and oldest-first eviction so it cannot grow forever.
 */

const DB_NAME = "paperwren-files";
const DB_VERSION = 1;
const STORE = "files";
/** Total stored bytes before the oldest copies are evicted. */
const CAP_BYTES = 256 * 1024 * 1024;

interface StoredRecord {
	source: string;
	blob: Blob;
	bytes: number;
	storedAt: number;
}

const hasIndexedDB = typeof indexedDB !== "undefined" && indexedDB !== null;

let dbPromise: Promise<IDBDatabase> | null = null;

function db(): Promise<IDBDatabase> {
	if (!dbPromise) {
		dbPromise = new Promise((resolve, reject) => {
			const request = indexedDB.open(DB_NAME, DB_VERSION);
			request.onupgradeneeded = () => {
				const database = request.result;
				if (!database.objectStoreNames.contains(STORE)) {
					database.createObjectStore(STORE, { keyPath: "source" });
				}
			};
			request.onsuccess = () => {
				const database = request.result;
				database.onversionchange = () => {
					database.close();
					dbPromise = null;
				};
				resolve(database);
			};
			request.onerror = () => {
				dbPromise = null;
				reject(request.error);
			};
		});
	}
	return dbPromise;
}

function request<T>(
	mode: IDBTransactionMode,
	run: (store: IDBObjectStore) => IDBRequest<T>,
): Promise<T> {
	return db().then(
		(database) =>
			new Promise<T>((resolve, reject) => {
				const transaction = database.transaction(STORE, mode);
				let result: T;
				let settled = false;
				const fail = (err: unknown) => {
					if (settled) return;
					settled = true;
					reject(err);
				};
				const req = run(transaction.objectStore(STORE));
				req.onsuccess = () => {
					result = req.result;
				};
				req.onerror = () => fail(req.error);
				transaction.oncomplete = () => {
					if (settled) return;
					settled = true;
					resolve(result);
				};
				transaction.onabort = () =>
					fail(
						transaction.error ??
							req.error ??
							new DOMException("Transaction aborted", "AbortError"),
					);
				transaction.onerror = () => fail(transaction.error ?? req.error);
			}),
	);
}

function isQuotaError(err: unknown): boolean {
	return (
		typeof err === "object" &&
		err !== null &&
		"name" in err &&
		(err.name === "QuotaExceededError" ||
			err.name === "NS_ERROR_DOM_QUOTA_REACHED")
	);
}

/** Drop oldest copies until at least `targetBytes` have been freed. */
async function evictOldest(targetBytes: number): Promise<boolean> {
	const records = await request<StoredRecord[]>("readonly", (s) => s.getAll());
	if (!records.length) return false;
	const byAge = [...records].sort((a, b) => a.storedAt - b.storedAt);
	let freed = 0;
	for (const record of byAge) {
		await request("readwrite", (s) => s.delete(record.source));
		freed += Math.max(record.bytes, 1);
		if (freed >= targetBytes) break;
	}
	return freed > 0;
}

/** Drop oldest copies until the store fits the cap. Best effort: an
 * eviction failure must never fail the pick that triggered it. */
async function evictOverCap(): Promise<void> {
	const records = await request<StoredRecord[]>("readonly", (s) => s.getAll());
	let total = records.reduce((sum, r) => sum + r.bytes, 0);
	if (total <= CAP_BYTES) return;
	const byAge = [...records].sort((a, b) => a.storedAt - b.storedAt);
	for (const record of byAge) {
		if (total <= CAP_BYTES) break;
		await request("readwrite", (s) => s.delete(record.source));
		total -= record.bytes;
	}
}

export async function storedFilePut(source: string, blob: Blob): Promise<void> {
	if (!hasIndexedDB || blob.size > CAP_BYTES) return;
	const record: StoredRecord = {
		source,
		blob,
		bytes: blob.size,
		storedAt: Date.now(),
	};
	try {
		await request("readwrite", (s) => s.put(record));
	} catch (err) {
		if (!isQuotaError(err)) throw err;
		const freed = await evictOldest(Math.max(blob.size, 1)).catch(() => false);
		if (!freed) throw err;
		await request("readwrite", (s) => s.put(record));
	}
	await evictOverCap().catch(() => {});
}

export async function storedFileStats() {
	if (!hasIndexedDB) return { bytes: 0, files: 0 };
	const records = await request<StoredRecord[]>("readonly", (s) => s.getAll());
	return {
		bytes: records.reduce((total, record) => total + record.bytes, 0),
		files: records.length,
	};
}

/** Drop old folder listings and files no longer in Recent. Read keys only,
 * in one transaction, so a concurrent replacement cannot be deleted later. */
export async function pruneStoredFiles(keep: Set<string>) {
	if (!hasIndexedDB) return;
	if (
		!dbPromise &&
		typeof indexedDB.databases === "function" &&
		!(await indexedDB.databases()).some((info) => info.name === DB_NAME)
	)
		return;
	await request("readwrite", (store) => {
		const keys = store.getAllKeys();
		keys.addEventListener("success", () => {
			for (const key of keys.result)
				if (!keep.has(String(key))) store.delete(key);
		});
		return keys;
	});
}

export async function storedFileGet(source: string): Promise<Blob | null> {
	if (!hasIndexedDB) return null;
	const record = await request<StoredRecord | undefined>("readonly", (s) =>
		s.get(source),
	);
	return record?.blob ?? null;
}

export async function storedFileClear(): Promise<void> {
	if (!hasIndexedDB) return;
	await request("readwrite", (s) => s.clear());
}
