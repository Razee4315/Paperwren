import { backend } from "./backend";
import { capturePositions } from "./positionCapture";
import { StoreChanged, sameStoredValue } from "./serializedWriter";
import { onStoreChanged } from "./storeSync";

/**
 * A value the app keeps in its store under one key (the settings, the
 * bookmarks, the saved folders, kept signatures), with the same rules
 * for every one:
 *
 * - Nothing is written before the stored value has been read: a change
 *   made sooner waits, and is then made to what was read, so an early
 *   change never writes defaults over what is stored.
 * - Changes are written one at a time, and a burst of them (a slider
 *   dragged through ten steps) as one write after the last.
 * - A write that fails is said (onStoreFailed: the app shows "Couldn't
 *   change saved data" with Try again), and its changes are kept to be
 *   written with the next one, not dropped.
 * - What waits is written at once when the app is put away or the page
 *   goes.
 *
 * The value shown changes at once; the store follows.
 */

/** A change: a new value from the one before. It may be run more than
 * once (on what is shown, then on what is stored), so it must not do
 * anything else. */
export type Change<T> = (value: T) => T;

/** A value outside React and who is told when it changes (the shape of
 * state/store's Store, for useSelect and useSyncExternalStore). */
export interface Readable<T> {
	get(): T;
	set(next: T): void;
	subscribe(listener: () => void): () => void;
}

export interface StoredValue<T> {
	/** The value as shown: what was read, with every change since. */
	value: Readable<T>;
	/** Whether the first read has come back. */
	ready: Readable<boolean>;
	/** Read it, once; later calls wait for that read. */
	load(): Promise<void>;
	/** Change it; written shortly, with any other changes. */
	edit(change: Change<T>): void;
	/** Write it now and publish it only on success. A rejected change
	 * is never included in another caller's retry. */
	commit(change: Change<T>): Promise<void>;
	/** Write what waits now; true once it is kept. */
	flush(): Promise<boolean>;
	/** Take up what another window wrote, unless a change made here is
	 * still on its way (its write is made onto the store as it is). */
	refresh(): void;
}

interface Options<T> {
	key: string;
	initial: T;
	/** The value from what the store holds (the store may hold anything). */
	normalize: (stored: unknown) => T;
	/** The first read, when it is more than the key (an older key moved
	 * over). By default the key, normalized. */
	read?: () => Promise<T>;
	/** What is written for a value (default: the value). */
	stored?: (value: T) => unknown;
	/** Each write makes its changes to the value as it is in the store
	 * then, not as this window last read it: a desktop's windows share
	 * one store. */
	shared?: boolean;
	/** Also reject a concurrent replacement between the shared read and
	 * write. For changes that must not silently displace another window. */
	checked?: boolean;
	/** Changes this close together (ms) are written once, after the last. */
	delay?: number;
}

function readable<T>(initial: T): Readable<T> {
	let value = initial;
	const listeners = new Set<() => void>();
	return {
		get: () => value,
		set(next) {
			if (Object.is(next, value)) return;
			value = next;
			for (const listener of [...listeners]) listener();
		},
		subscribe(listener) {
			listeners.add(listener);
			return () => {
				listeners.delete(listener);
			};
		},
	};
}

type FailureListener = (retry: () => void, message?: string) => void;
const failureListeners = new Set<FailureListener>();
/** Hear of a write that failed; `retry` writes it again. */
export function onStoreFailed(listener: FailureListener) {
	failureListeners.add(listener);
	return () => {
		failureListeners.delete(listener);
	};
}
/** Say that a write failed (for stores kept their own way: recents,
 * document marks); `retry` writes it again. */
export function storeFailed(retry: () => void, message?: string) {
	for (const listener of [...failureListeners]) listener(retry, message);
}

interface Flushable {
	flush(): Promise<boolean>;
	reload(): Promise<void>;
	ready(): boolean;
	waiting(): boolean;
}
const all = new Set<Flushable>();
if (typeof window !== "undefined") {
	// Put away (a phone's home screen, another app) or going: what waits
	// is written now. Back again, what could not be written is tried
	// again, and said if it still cannot.
	const writeAll = () => {
		for (const one of all) if (one.ready()) void one.flush();
	};
	document.addEventListener("visibilitychange", () => {
		if (document.visibilityState === "hidden") writeAll();
		else
			for (const one of all)
				if (one.waiting()) {
					if (!one.ready()) void one.reload();
					else
						void one.flush().then((ok) => {
							if (!ok) storeFailed(() => void one.flush());
						});
				}
	});
	window.addEventListener("pagehide", writeAll);
}

/** Stores kept their own way (recents and their reading positions, a
 * document's marks): each says how to write what waits now. */
const others = new Set<() => Promise<boolean>>();

/** Take part in `flushAllStores`: `flush` writes what waits now and
 * resolves true once it is kept. Returns a function to stop. */
export function registerFlush(flush: () => Promise<boolean>): () => void {
	others.add(flush);
	return () => {
		others.delete(flush);
	};
}

// A Notes backup needs pending PDF edits, even in another tab. An
// unrelated preference or reading position cannot block that backup.
type MarksFlush = (backup?: boolean) => Promise<boolean>;
const marks = new Set<MarksFlush>();
export function registerMarksFlush(flush: MarksFlush): () => void {
	marks.add(flush);
	const stop = registerFlush(flush);
	return () => {
		marks.delete(flush);
		stop();
	};
}

/** Run before taking the document lock. Each save needs that lock. */
export async function flushMarksForBackup(): Promise<boolean> {
	const kept = await Promise.all(
		[...marks].map(async (flush) => {
			try {
				return await flush(true);
			} catch {
				return false;
			}
		}),
	);
	return kept.every(Boolean);
}

/**
 * Write everything that waits, in every store, and wait for it: for an
 * end the page does not see coming. Installing an update on Windows ends
 * the app with no `pagehide`, so the writes that event starts were lost
 * (a reading position, a setting, a mark). Resolves true when all of it
 * is kept; a store whose read has not come back has nothing of its own
 * to write. Never rejects.
 */
export async function flushAllStores(): Promise<boolean> {
	const writes: Array<Promise<boolean>> = [];
	try {
		capturePositions();
	} catch {
		writes.push(Promise.resolve(false));
	}
	for (const one of all) {
		if (!one.ready() && !one.waiting()) continue;
		writes.push(
			(async () => {
				if (!one.ready()) await one.reload();
				return one.flush();
			})(),
		);
	}
	for (const flush of [...others])
		writes.push(
			Promise.resolve()
				.then(flush)
				.catch(() => false),
		);
	const kept = await Promise.all(writes.map((w) => w.catch(() => false)));
	return kept.every(Boolean);
}

const same = (a: unknown, b: unknown) =>
	a === b || JSON.stringify(a) === JSON.stringify(b);

/** A short-lived read and conditional write for a single document or
 * index. Do not subscribe or retain every drawing in the global stores. */
interface RecordOptions<T> {
	key: string;
	normalize: (raw: unknown) => T;
	record: true;
}

export interface StoredRecord<T> {
	readonly value: T;
	/** Confirm the snapshot still matches storage without writing it. */
	assertCurrent(): Promise<void>;
	replace(next: T): Promise<void>;
}

export function readStoredRecord<T>(
	key: string,
	normalize: (raw: unknown) => T,
): Promise<StoredRecord<T>> {
	return createStoredValue({ key, normalize, record: true });
}

/** Keep the body and its list update together across same-origin windows.
 * Older WebViews have the local queue and the native conditional write.
 * Never hold this lock over a file picker or a password prompt. */
let documentWrites: Promise<unknown> = Promise.resolve();
export function withDocumentWrites<T>(work: () => Promise<T>): Promise<T> {
	const run = documentWrites.then(async (): Promise<T> => {
		const locks = typeof window !== "undefined" && window.navigator?.locks;
		return locks ? locks.request("paperwren-documents", work) : work();
	});
	documentWrites = run.then(
		() => {},
		() => {},
	);
	return run;
}

export function createStoredValue<T>(
	options: RecordOptions<T>,
): Promise<StoredRecord<T>>;
export function createStoredValue<T>(options: Options<T>): StoredValue<T>;
export function createStoredValue<T>(
	options: Options<T> | RecordOptions<T>,
): StoredValue<T> | Promise<StoredRecord<T>> {
	if ("record" in options) {
		const { key, normalize } = options;
		return backend.storeGet(key).then((initial) => {
			let raw = initial;
			let value = normalize(raw);
			return {
				get value() {
					return value;
				},
				async assertCurrent() {
					if (!sameStoredValue(raw, await backend.storeGet(key)))
						throw new StoreChanged(key);
				},
				async replace(next: T) {
					await backend.storeSet(key, next, { value: raw });
					raw = next;
					value = next;
				},
			};
		});
	}
	const { key, normalize, delay = 0 } = options;
	const value = readable(options.initial);
	const ready = readable(false);
	/** The value as last read or written. */
	let kept = options.initial;
	/** Changes not yet written, and those being written. */
	type Edit = { order: number; change: Change<T> };
	let waiting: Edit[] = [];
	let writing: Edit[] = [];
	const committing = new Set<Promise<boolean>>();
	let loading: Promise<void> | null = null;
	let timer = 0;
	/** Reads and writes, one after another. */
	let chain: Promise<unknown> = Promise.resolve();
	/** Changes made so far: a read begun before one is out of date. */
	let made = 0;

	const apply = (base: T, changes: Edit[]) =>
		changes.reduce((next, item) => item.change(next), base);
	/** Show what is kept with what is on its way, keeping the value shown
	 * as it is when that comes to the same. */
	const show = () => {
		const next = apply(kept, [...writing, ...waiting]);
		if (!same(next, value.get())) value.set(next);
	};

	// An explicit commit owns its own place in the queue. In particular
	// a second commit cannot pick up a failed Clear, or execute before
	// an earlier edit whose write is still pending.
	const write = async (through: number, commit?: Change<T>) => {
		const end = waiting.findIndex((edit) => edit.order > through);
		writing = waiting.splice(0, end < 0 ? waiting.length : end);
		if (!writing.length && !commit) return true;
		try {
			let base = kept;
			let expected: { value: unknown } | undefined;
			if (options.shared) {
				const there = await backend.storeGet(key);
				base = normalize(there);
				if (options.checked || commit) expected = { value: there };
			}
			const edited = apply(base, writing);
			const next = commit ? commit(edited) : edited;
			await backend.storeSet(
				key,
				options.stored ? options.stored(next) : next,
				expected,
			);
			kept = next;
		} catch {
			waiting = [...writing, ...waiting];
			writing = [];
			return false;
		}
		writing = [];
		show();
		return true;
	};

	const flush = (): Promise<boolean> => {
		window.clearTimeout(timer);
		if (!ready.get() && !committing.size)
			return Promise.resolve(!waiting.length);
		const through = made;
		const run = chain.then(() =>
			ready.get() ? write(through) : !waiting.length,
		);
		chain = run;
		return committing.size
			? Promise.all([...committing, run]).then((kept) => kept.every(Boolean))
			: run;
	};

	const later = () => {
		window.clearTimeout(timer);
		timer = window.setTimeout(() => {
			void flush().then((ok) => {
				if (!ok) storeFailed(() => void flush());
			});
		}, delay);
	};

	const load = () => {
		if (ready.get()) return loading ?? Promise.resolve();
		loading ??= (
			options.read ? options.read() : backend.storeGet(key).then(normalize)
		).then(
			(read) => {
				kept = read;
				show();
				ready.set(true);
				if (waiting.length) later();
			},
			() => {
				// A failed read must not open the write gate or write defaults over
				// saved data; keep load() retryable and tell the user.
				loading = null;
				storeFailed(() => void load());
			},
		);
		return loading;
	};

	const edit = (change: Change<T>) => {
		waiting.push({ order: ++made, change });
		value.set(change(value.get()));
		if (ready.get()) later();
	};

	const commit = async (change: Change<T>) => {
		window.clearTimeout(timer);
		const read = load();
		const through = ++made;
		const run = chain.then(async () => {
			await read;
			return ready.get() && write(through, change);
		});
		chain = run;
		committing.add(run);
		try {
			if (await run) return;
			if (!ready.get()) throw new Error(`${key} not read`);
			if (waiting.length) later();
			throw new Error(`${key} not kept`);
		} finally {
			committing.delete(run);
		}
	};

	const refresh = () => {
		if (!ready.get()) return;
		const before = made;
		chain = chain
			.then(async () => {
				if (waiting.length || made !== before) return;
				const there = await backend.storeGet(key);
				// A change made here since: its write is made onto the store as it is.
				if (waiting.length || made !== before) return;
				kept = normalize(there);
				show();
			})
			.catch(() => {});
	};

	all.add({
		flush,
		reload: load,
		ready: () => ready.get(),
		waiting: () => waiting.length > 0 || committing.size > 0,
	});
	// Another window wrote it: what is shown here follows (storeSync).
	if (options.shared) onStoreChanged(key, refresh);
	return { value, ready, load, edit, commit, flush, refresh };
}
