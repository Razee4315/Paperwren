import {
	backend,
	keepBrowserFile,
	managedRelPath,
	onDocumentKept,
	sameAndroidDocument,
} from "@/lib/backend";
import { isTauri } from "@/lib/env";
import { pruneStoredFiles } from "@/lib/fileStore";
import { isOpaqueName } from "@/lib/formats";
import {
	changeHistory,
	disposeHistory,
	historyRecord,
	stageHistoryDisposal,
} from "@/lib/historyRemoval";
import { t } from "@/lib/i18n";
import {
	openBrowserKeys,
	openDocuments,
	openManagedPaths,
	watchOpen,
} from "@/lib/openFiles";
import {
	PICK_GRACE,
	capOrigins,
	cleanPosition,
	idForReopen,
	isTreeDocument,
	legacyIdForReopen,
	mergeDocumentAliases,
	migrateLegacyRecents,
	normalizeGrants,
	normalizeRecents,
	originsChanged,
	recordOpen as recordOpenPure,
	relocateRecent,
	renameRecent,
	strayGrants,
	updateEntry,
} from "@/lib/recents";
import { onStoreChanged, storeIsShared } from "@/lib/storeSync";
import {
	createStoredValue,
	readStoredRecord,
	registerFlush,
	storeFailed,
	withDocumentWrites,
} from "@/lib/storedValue";
import { forgetThumb, moveThumb } from "@/lib/thumbs";
import {
	type OpenRequest,
	type Position,
	type RecentEntry,
	type Reopen,
	STORAGE_KEYS,
} from "@/lib/types";
import { windowCount } from "@/lib/windows";
import { modalOpen, watchModals } from "@/ui/Overlay";
import {
	type ReactNode,
	createContext,
	useCallback,
	useContext,
	useEffect,
	useMemo,
	useRef,
	useState,
	useSyncExternalStore,
} from "react";
import { mergeBookmarks, migrateBookmarks, moveBookmarks } from "./bookmarks";
import { useIsHomeTop } from "./navigation";
import { useSettingsOf, useSettingsReady } from "./settings";
import { type Store, createStore, useSelect } from "./store";

interface RecentsApi extends RecentsActions {
	entries: RecentEntry[];
	ready: boolean;
}

interface RecentsActions {
	record: (entry: Omit<RecentEntry, "pinned" | "openedAt">) => void;
	/** Where the reader is in `id`. Kept apart from the list until
	 * flushPositions (or a pause of a few seconds). */
	setPosition: (id: string, position: Position) => void;
	/** Where the reader was in `id`: the latest position, put in the
	 * list yet or not. */
	positionOf: (id: string) => Position | undefined;
	/** Resolves once the list is read, so positionOf can answer; within a
	 * second in any case, as a document does not wait on a slow store. */
	whenRead: () => Promise<void>;
	/** Put the positions kept apart in the list (and storage) now. */
	flushPositions: () => void;
	/** The last change's write: true once it is kept (a new window reads
	 * the list from the store). */
	whenWritten: () => Promise<boolean>;
	/** The list as it is now, for a handler. */
	list: () => RecentEntry[];
	togglePin: (id: string) => void;
	markUnavailable: (id: string) => void;
	/** Returns the removed rows for Undo, keeping their copies until
	 * those rows are restored or settled. */
	remove: (id: string) => Promise<RecentEntry[]>;
	/** Remove without Undo. Close a failure dialog only after storage
	 * confirms removal. A retry repeats only the history change. */
	forget: (id: string, done?: () => void) => Promise<void>;
	/** Clears the list, but for its pinned files when `keepPinned`, and
	 * returns what went for Undo (kept the same way). */
	clear: (keepPinned?: boolean) => Promise<RecentEntry[]>;
	/** Puts back whatever of `entries` is no longer in the list. */
	restore: (entries: RecentEntry[]) => Promise<void>;
	/** The chance to undo the change that returned `entries` has passed
	 * (its Undo message went): let go of the copies it took out. */
	settle: (entries: RecentEntry[]) => void;
	/** A file was given a new name (and, on a desktop, a new path): its
	 * entry and bookmarks follow it. Returns the id it has now. */
	rename: (id: string, name: string, reopen: Reopen) => string;
	/** The file of `id` was gone, and the reader chose where it is now:
	 * its entry, bookmarks, picture and place go there. */
	relocate: (
		id: string,
		file: Pick<OpenRequest, "name" | "size" | "reopen">,
	) => void;
}

const RecentsContext = createContext<RecentsApi | null>(null);
/** What never changes: the actions, and the stores behind the narrow
 * readers. Nobody is drawn again through it. */
const RecentsFixedContext = createContext<{
	actions: RecentsActions;
	stores: { entries: Store<RecentEntry[]>; ready: Store<boolean> };
} | null>(null);

/** A pause in reading this long puts where the reader is in the list. */
const POSITION_IDLE = 5000;

/** Positions not yet in the stored list, also kept where a write is
 * immediate and small (the web view's own storage): a window closed,
 * or an app stopped, moments after the reader moved still opens there
 * the next time. Taken off once the list with them is written. */
const UNSAVED_KEY = "paperwren.positions-unsaved";

/** In-memory mirror of UNSAVED_KEY so setPosition never JSON.parses
 * localStorage on every scroll/page change. */
let unsavedCache: Record<string, Position> | null = null;

function loadUnsavedCache(): Record<string, Position> {
	if (unsavedCache) return unsavedCache;
	const map: Record<string, Position> = {};
	try {
		const raw = JSON.parse(localStorage.getItem(UNSAVED_KEY) ?? "{}");
		if (raw && typeof raw === "object" && !Array.isArray(raw)) {
			for (const [id, value] of Object.entries(raw)) {
				const position = cleanPosition(value);
				if (position) map[id] = position;
			}
		}
	} catch {
		// Ignore malformed or unavailable storage.
	}
	unsavedCache = map;
	return map;
}
function writeUnsaved(all: Record<string, Position>) {
	try {
		if (Object.keys(all).length)
			localStorage.setItem(UNSAVED_KEY, JSON.stringify(all));
		else localStorage.removeItem(UNSAVED_KEY);
	} catch {
		// No storage (a private window): the list still has the last pause.
	}
}
function noteUnsaved(id: string, position: Position) {
	const all = loadUnsavedCache();
	all[id] = position;
	writeUnsaved(all);
}
function forgetUnsaved(moves: Map<string, Position>) {
	const all = loadUnsavedCache();
	let changed = false;
	for (const [id, position] of moves) {
		if (
			all[id] &&
			(all[id] === position ||
				JSON.stringify(all[id]) === JSON.stringify(position))
		) {
			delete all[id];
			changed = true;
		}
	}
	if (changed) writeUnsaved(all);
}
function readUnsaved(): Array<[string, Position]> {
	return Object.entries(loadUnsavedCache());
}

/** The longest a document waits for the list before it shows. */
const READ_WAIT = 1000;

/** How long after a change housekeeping runs (copies over the cap,
 * picked documents' access no entry took up). */
const HOUSEKEEP_MS = 5000;

/** This run's start: access taken at a pick in an earlier run, and
 * still not named by the list, has nobody left to use it. */
const STARTED = Date.now();

/** Access to picked documents taken at the pick ("Open file" opens a
 * document where it is), until Recent files names them: lib/recents
 * strayGrants. Only written on a phone. */
const pickedGrants = createStoredValue<Record<string, number>>({
	key: "picked_grants_v1",
	initial: {},
	normalize: normalizeGrants,
	shared: storeIsShared,
});
onDocumentKept((uri) => {
	const at = Date.now();
	void pickedGrants.load();
	pickedGrants.edit((all) => ({ ...all, [uri]: at }));
});

/** Both Android and the web preview have private copies to clean up. */
const onPhone = () => !!window.__paperwrenAndroid;
const matching = new Map<string, Promise<boolean>>();
function matchesDocument(a: string, b: string) {
	const key = JSON.stringify([a, b].sort());
	const current = matching.get(key);
	if (current) return current;
	const work = sameAndroidDocument(a, b).finally(() => matching.delete(key));
	matching.set(key, work);
	return work;
}

/** A name and size only narrow the search. Android must confirm the two
 * addresses point to the same local file before we merge them. */
export async function pickedAlias(
	file: Pick<RecentEntry, "reopen" | "name" | "size">,
	entries: RecentEntry[],
	active: () => boolean = () => true,
) {
	if (file.reopen.kind !== "uri") return;
	for (const picked of entries) {
		if (
			picked.reopen.kind !== "uri" ||
			isTreeDocument(picked.reopen.uri) ||
			picked.reopen.uri === file.reopen.uri ||
			picked.unavailable ||
			picked.name !== file.name ||
			picked.size !== file.size
		)
			continue;
		if (!active()) return;
		if (await matchesDocument(file.reopen.uri, picked.reopen.uri))
			return picked;
	}
}

export async function documentAliases(
	entries: RecentEntry[],
	active: () => boolean = () => true,
) {
	const aliases = new Map<string, string>();
	if (!window.__paperwrenAndroidExtras?.sameDocument) return aliases;
	// Prefer the most recent independent grant. The picker itself can
	// return a MediaStore address one time and a storage address the next.
	const direct: RecentEntry[] = [];
	const folders: RecentEntry[] = [];
	for (const entry of entries) {
		if (entry.reopen.kind !== "uri") continue;
		if (isTreeDocument(entry.reopen.uri)) folders.push(entry);
		else direct.push(entry);
	}
	direct.sort((a, b) => b.openedAt - a.openedAt);
	const candidates = new Map<string, RecentEntry[]>();
	for (const entry of [...direct, ...folders]) {
		if (!active()) return new Map<string, string>();
		const bucket = JSON.stringify([entry.name, entry.size]);
		const kept = candidates.get(bucket) ?? [];
		const picked = await pickedAlias(entry, kept, active);
		if (!active()) return new Map<string, string>();
		if (picked) aliases.set(entry.id, picked.id);
		else if (entry.reopen.kind === "uri" && !isTreeDocument(entry.reopen.uri)) {
			kept.push(entry);
			candidates.set(bucket, kept);
		}
	}
	return aliases;
}

function managedPaths(entries: RecentEntry[]): string[] {
	return entries
		.map((e) =>
			e.reopen.kind === "managed" ? managedRelPath(e.reopen.path) : null,
		)
		.filter((p): p is string => !!p);
}

const sameList = (a: RecentEntry[], b: RecentEntry[]) =>
	a === b || JSON.stringify(a) === JSON.stringify(b);

/** The list as the store has it now (another window may have written
 * it); null while nothing is stored. Rejects when it cannot be read:
 * nothing is written over a list that was not seen. */
async function storedList(): Promise<RecentEntry[] | null> {
	const stored = await backend.storeGet(STORAGE_KEYS.recents);
	if (stored == null) return null;
	if (!Array.isArray(stored)) throw new Error("Invalid recent files");
	return normalizeRecents(stored);
}

/** A list as it reads back from the store, as text: to tell whether
 * another window wrote it since. */
const asStored = (list: RecentEntry[]) =>
	JSON.stringify(normalizeRecents(JSON.parse(JSON.stringify(list))));

/** Changes made one after another, each onto what the one before left,
 * as the list is written: each window's changes onto the list as stored,
 * not onto what that window last read. Exported for the tests. */
export function applyChanges(
	base: RecentEntry[],
	changes: Array<(prev: RecentEntry[]) => RecentEntry[]>,
): RecentEntry[] {
	return changes.reduce((list, change) => change(list), base);
}

/** Managed copies that housekeeping must keep: open documents first (so the
 * size cap evicts them last), then current recents, then undo-held lists. */
export function protectedManagedPaths(
	open: string[],
	entries: RecentEntry[],
	heldLists: Iterable<RecentEntry[]>,
): string[] {
	const held: string[] = [];
	for (const list of heldLists) held.push(...managedPaths(list));
	return [...open, ...managedPaths(entries), ...held];
}

export async function loadRecents(): Promise<{
	ok: boolean;
	entries: RecentEntry[];
}> {
	try {
		const stored = await backend.storeGet(STORAGE_KEYS.recents);
		if (stored != null) {
			if (!Array.isArray(stored)) throw new Error("Invalid recent files");
			const entries = normalizeRecents(stored);
			const legacy = new Set(stored.map((e) => e?.id));
			const old = entries.filter((e) =>
				legacy.has(legacyIdForReopen(e.reopen)),
			);
			if (old.length) {
				await migrateBookmarks(old);
				const record = await readStoredRecord(
					STORAGE_KEYS.recents,
					(raw) => raw,
				);
				if (JSON.stringify(record.value) !== JSON.stringify(stored))
					throw new Error("History changed during migration");
				await record.replace(entries);
				for (const entry of old)
					void forgetThumb(legacyIdForReopen(entry.reopen));
			}
			return { ok: true, entries };
		}
		const legacy = await backend.storeGet(STORAGE_KEYS.legacyRecents);
		if (legacy == null) return { ok: true, entries: [] };
		const migrated = migrateLegacyRecents(legacy);
		const record = await readStoredRecord(STORAGE_KEYS.recents, (value) => {
			if (value === null) return null;
			if (!Array.isArray(value)) throw new Error("Invalid recent files");
			return normalizeRecents(value);
		});
		if (record.value !== null) return { ok: true, entries: record.value };
		await record.replace(migrated);
		return { ok: true, entries: migrated };
	} catch {
		return { ok: false, entries: [] };
	}
}

export function RecentsProvider({ children }: { children: ReactNode }) {
	const covered = useSyncExternalStore(watchModals, modalOpen);
	const onHome = useIsHomeTop() && !covered;
	const activeHome = useRef(onHome);
	activeHome.current = onHome;
	const [visible, setVisible] = useState(!document.hidden);
	useEffect(() => {
		const changed = () => setVisible(!document.hidden);
		document.addEventListener("visibilitychange", changed);
		return () => document.removeEventListener("visibilitychange", changed);
	}, []);
	const settings = useSettingsOf("recentsLimit", "keepRecents");
	const settingsReady = useSettingsReady();
	// In stores, so a reader of one thing about the list (is it read,
	// is this file in it) is not drawn again at every change of it.
	const [stores] = useState(() => ({
		entries: createStore<RecentEntry[]>([]),
		ready: createStore(false),
	}));
	const entries = useSyncExternalStore(
		stores.entries.subscribe,
		stores.entries.get,
	);
	const ready = useSyncExternalStore(stores.ready.subscribe, stores.ready.get);
	const limitRef = useRef(settings.recentsLimit);
	limitRef.current = settings.recentsLimit;
	const keepRef = useRef(settings.keepRecents);
	keepRef.current = settings.keepRecents;

	// The list as of the last change, readable at once: two changes in
	// one tick must each see the other.
	const current = useRef(entries);
	const apply = useCallback(
		(next: RecentEntry[]) => {
			current.current = next;
			stores.entries.set(next);
		},
		[stores],
	);

	/** The last change written out (or failed to be). */
	const saved = useRef<Promise<boolean>>(Promise.resolve(true));

	/** Copies an undoable change took out, kept until its Undo is gone:
	 * by the list it returned. */
	const held = useRef(new Map<RecentEntry[], () => void>());
	const movingThumbs = useRef(new Set<Promise<void>>());
	/** Changes asked for before the list was read: made once it is, so
	 * nothing is written over a list that has not been seen. */
	const early = useRef<Array<(prev: RecentEntry[]) => RecentEntry[]>>([]);

	/** The list as last read from the store or written to it, and the
	 * same as the store reads it back (asStored). */
	const kept = useRef<RecentEntry[]>([]);
	const keptText = useRef("");
	/** Changes shown here and not yet written. On a computer each is made
	 * again to the list as the store has it when it is written: its
	 * windows share the store, and a whole list written from each window
	 * dropped what the other had added (the last writer won). */
	const unwritten = useRef<Array<(prev: RecentEntry[]) => RecentEntry[]>>([]);
	/** Reads and writes of the list, one after another. */
	const queue = useRef<Promise<unknown>>(Promise.resolve());

	/** Show what is kept with the changes still on their way. */
	const rebase = useCallback(() => {
		const shown = applyChanges(kept.current, unwritten.current);
		if (!sameList(shown, current.current)) apply(shown);
	}, [apply]);

	const cleanup = useCallback(async function clean() {
		if (document.hidden) return false;
		try {
			if (movingThumbs.current.size)
				await Promise.allSettled([...movingThumbs.current]);
			if (document.hidden) return false;
			await disposeHistory(() => [
				...current.current,
				...[...held.current.keys()].flat(),
			]);
			return true;
		} catch {
			storeFailed(
				() => void clean(),
				t("Couldn't finish cleaning up recent files."),
			);
			return false;
		}
	}, []);

	/** Write the changes made. One that fails is said, with Try again;
	 * the list shown keeps them, and they go with the next write. */
	const persist = useCallback(
		function persist() {
			const run = queue.current.then(async () => {
				const changes = unwritten.current.splice(0);
				if (!changes.length) return true;
				try {
					const { next, dropped } = await withDocumentWrites(async () => {
						const record = await historyRecord();
						const result = applyChanges(record.value, changes);
						const dropped = await stageHistoryDisposal(record.value, result);
						await record.replace(result);
						return { next: result, dropped };
					});
					kept.current = next;
					if (storeIsShared) keptText.current = asStored(next);
					// What the other window changed shows here too.
					rebase();
					if (dropped) {
						void cleanup();
						if (!isTauri) schedule.current();
					}
					return true;
				} catch {
					unwritten.current = [...changes, ...unwritten.current];
					storeFailed(() => persist());
					return false;
				}
			});
			queue.current = run;
			saved.current = run;
		},
		[cleanup, rebase],
	);

	/** Show ordinary edits immediately. Persist the cleanup request
	 * with the edit so a failed write still protects the old list. */
	const commit = useCallback(
		(fn: (prev: RecentEntry[]) => RecentEntry[]) => {
			const prev = current.current;
			if (!stores.ready.get()) {
				early.current.push(fn);
				return prev;
			}
			const next = fn(prev);
			if (next === prev) return prev;
			apply(next);
			unwritten.current.push(fn);
			persist();
			for (const uri of originsChanged(prev, next).kept)
				void backend.keepDocument(uri);
			return prev;
		},
		[apply, persist, stores],
	);

	// Housekeeping: copies nothing names or has open go, and the size cap
	// evicts the least wanted named ones (the list's oldest; open ones
	// last), which then show as unavailable. Access taken at a pick that
	// no entry took up is given back. Once after starting, when Home has
	// settled; on a phone also a few seconds after each opening or
	// closing, as the app stays alive for days.
	const alive = useRef(true);
	const loading = useRef(false);
	const loadInitial = useCallback(
		function loadInitial() {
			if (stores.ready.get() || loading.current) return;
			loading.current = true;
			void loadRecents()
				.then((res) => {
					loading.current = false;
					if (!alive.current || stores.ready.get()) return;
					if (!res.ok) {
						// Do not open the ready gate or run housekeeping on read failure:
						// an empty list would prune real managed copies on disk.
						storeFailed(() => loadInitial());
						return;
					}
					kept.current = res.entries;
					if (storeIsShared) keptText.current = asStored(res.entries);
					apply(res.entries);
					stores.ready.set(true);
					// What was asked for meanwhile (a document read before the list
					// came), now onto the list as stored.
					const asked = early.current.splice(0);
					for (const fn of asked) commit(fn);
				})
				.catch(() => {
					loading.current = false;
					if (alive.current && !stores.ready.get())
						storeFailed(() => loadInitial());
				});
		},
		[apply, commit, stores],
	);
	const housekeeper = useRef({ timer: 0, busy: false, again: false });
	const schedule = useRef<(delay?: number) => void>(() => {});
	const settleGrants = useCallback(async () => {
		if (!window.__paperwrenAndroidExtras) return;
		const last = saved.current;
		await pickedGrants.load();
		if (
			last !== saved.current ||
			!activeHome.current ||
			document.hidden ||
			unwritten.current.length
		)
			return;
		const pending = pickedGrants.value.get();
		if (!Object.keys(pending).length) return;
		const open = openDocuments();
		const retained = [...current.current, ...[...held.current.keys()].flat()];
		const { release, settled } = strayGrants(
			pending,
			retained,
			open,
			Date.now(),
			STARTED,
		);
		for (const uri of release)
			if (!backend.releaseDocument(uri)) throw new Error("Access retained");
		if (settled.length) {
			// Only as seen: the same document picked again since is new.
			const seen = settled.map((uri) => [uri, pending[uri]] as const);
			pickedGrants.edit((all) => {
				const next = { ...all };
				for (const [uri, at] of seen) if (next[uri] === at) delete next[uri];
				return next;
			});
		}
		// One still in its first moments is looked at again after them.
		const done = new Set([...settled, ...open]);
		if (Object.keys(pending).some((uri) => !done.has(uri)))
			schedule.current(PICK_GRACE);
	}, []);
	const housekeep = useCallback(async () => {
		if (!activeHome.current || document.hidden) return;
		const state = housekeeper.current;
		if (state.busy) {
			state.again = true;
			return;
		}
		state.busy = true;
		try {
			const last = saved.current;
			const idle = () =>
				activeHome.current &&
				!document.hidden &&
				last === saved.current &&
				!unwritten.current.length;
			if (!(await last) || !idle()) return;
			// Other desktop windows may still hold a removed file for Undo.
			if (isTauri && storeIsShared && (await windowCount()) !== 1) return;
			if (!idle()) return;
			if (!(await cleanup()) || !idle()) return;
			if (!isTauri) {
				// Include changes already saved by another tab and any pending Undo.
				const stored = await storedList();
				const keep = new Set(openBrowserKeys());
				for (const list of [
					stored ?? [],
					current.current,
					...held.current.keys(),
				]) {
					for (const { reopen } of list) {
						if (reopen.kind === "browser") keep.add(reopen.key);
					}
				}
				if (!idle()) return;
				await pruneStoredFiles(keep);
			}
			if (!idle()) return;
			// A single large file can exceed the entire cap. A priority
			// cannot guarantee that an open or undoable copy survives.
			const protectedCopies = protectedManagedPaths(
				openManagedPaths(),
				[],
				held.current.keys(),
			);
			const evicted = protectedCopies.length
				? []
				: await backend
						.importsPrune(managedPaths(current.current))
						.catch(() => []);
			if (alive.current && evicted.length) {
				const gone = new Set(evicted);
				commit((prev) => {
					let changed = false;
					const next = prev.map((e) => {
						if (
							e.reopen.kind === "managed" &&
							!e.unavailable &&
							gone.has(managedRelPath(e.reopen.path) ?? "")
						) {
							changed = true;
							return { ...e, unavailable: true };
						}
						return e;
					});
					return changed ? next : prev;
				});
			}
			if (!idle()) return;
			await settleGrants().catch(() => storeFailed(() => schedule.current(0)));
		} catch {
			// A failed read cannot tell us which files are safe to discard.
		} finally {
			state.busy = false;
			if (state.again && alive.current) {
				state.again = false;
				schedule.current();
			}
		}
	}, [commit, settleGrants, cleanup]);
	schedule.current = (delay = HOUSEKEEP_MS) => {
		const state = housekeeper.current;
		if (!stores.ready.get() || (isTauri && !onPhone())) return;
		window.clearTimeout(state.timer);
		if (!activeHome.current || document.hidden) return;
		state.timer = window.setTimeout(() => void housekeep(), delay);
	};
	useEffect(() => {
		alive.current = true;
		loadInitial();
		return () => {
			alive.current = false;
			window.clearTimeout(housekeeper.current.timer);
		};
	}, [loadInitial]);
	// A document or a tool closed: its copy and access may go now.
	useEffect(() => watchOpen(() => schedule.current()), []);

	// Another window changed the list: it shows here too. Not while a
	// change made here is on its way: its write is made onto the list as
	// stored, and shows the other window's then.
	useEffect(
		() =>
			onStoreChanged(STORAGE_KEYS.recents, () => {
				queue.current = queue.current
					.then(async () => {
						if (!stores.ready.get() || unwritten.current.length) return;
						const list = await storedList();
						if (!list || unwritten.current.length) return;
						const text = JSON.stringify(list);
						if (text === keptText.current) return;
						kept.current = list;
						keptText.current = text;
						if (!sameList(list, current.current)) apply(list);
					})
					.catch(() => {});
			}),
		[apply, stores],
	);

	// Wait until Home has settled; use the latest list if it changed meanwhile.
	useEffect(() => {
		if (!ready || !visible || !onHome) return;
		const idle = typeof window.requestIdleCallback === "function";
		const id = idle
			? window.requestIdleCallback(() => void housekeep(), { timeout: 4000 })
			: window.setTimeout(() => void housekeep(), 4000);
		return () => {
			if (idle) window.cancelIdleCallback(id);
			else window.clearTimeout(id);
		};
	}, [ready, visible, onHome, housekeep]);

	// Check once at startup and whenever the set of documents changes.
	// Avoid a late reply replacing a newer open or undoing a removal.
	const aliasInputs =
		onHome && visible && onPhone()
			? JSON.stringify(
					entries.map((e) => [e.id, e.name, e.size, e.unavailable]),
				)
			: "";
	// biome-ignore lint/correctness/useExhaustiveDependencies: only identity changes need new provider comparisons
	useEffect(() => {
		if (
			!ready ||
			!visible ||
			!onHome ||
			!window.__paperwrenAndroidExtras?.sameDocument
		)
			return;
		let cancelled = false;
		const active = () => !cancelled && !document.hidden && !modalOpen();
		void documentAliases(current.current, active).then((aliases) => {
			if (active() && aliases.size)
				commit((prev) => mergeDocumentAliases(prev, aliases));
		});
		return () => {
			cancelled = true;
		};
	}, [ready, visible, onHome, aliasInputs, commit]);

	// Name healing: entries saved with a fallback name ("PDF
	// document.pdf", or an id from an older build) ask the Android
	// provider again, a few times while the bridge comes up.
	useEffect(() => {
		if (!ready || !visible || !onHome) return;
		let attempt = 0;
		let timer = 0;
		const heal = () => {
			if (document.hidden) return;
			let pending = 0;
			const fixes: Array<[string, string]> = [];
			for (const e of current.current) {
				if (e.reopen.kind !== "uri") continue;
				if (e.nameVerified !== false && !isOpaqueName(e.name)) continue;
				pending++;
				const name = backend.providerName(e.reopen.uri);
				if (name && !isOpaqueName(name)) fixes.push([e.id, name]);
			}
			if (fixes.length) {
				commit((prev) =>
					prev.map((e) => {
						const fix = fixes.find(([id]) => id === e.id);
						return fix ? { ...e, name: fix[1], nameVerified: undefined } : e;
					}),
				);
			}
			if (pending > fixes.length && ++attempt < 4)
				timer = window.setTimeout(heal, attempt * 1500);
		};
		heal();
		return () => window.clearTimeout(timer);
	}, [ready, visible, onHome, commit]);

	// If any recents remain while keepRecents is off, clear them now.
	// Settings clears them itself with Undo and settles via the toast's
	// onExpire, so by the time keepRecents flips off here the list is
	// already empty and its Undo copies stay held until settled.
	useEffect(() => {
		if (!settingsReady || !ready || settings.keepRecents) return;
		commit((prev) => (prev.length ? [] : prev));
		schedule.current(0);
	}, [settingsReady, ready, settings.keepRecents, commit]);

	const record = useCallback<RecentsApi["record"]>(
		(entry) => {
			// A phone's copy (or access to a picked document) came in: the
			// cap is kept while the app stays alive, not only at the next
			// start. With Recent files off, nothing names it, so it goes
			// once it is closed.
			schedule.current();
			if (!keepRef.current) return;
			if (
				entry.reopen.kind === "browser" &&
				!current.current.some(
					(e) => e.reopen === entry.reopen && !e.unavailable,
				)
			)
				keepBrowserFile(entry.reopen);
			// Fixed now: the change may be made again onto the list as stored.
			const at = Date.now();
			const limit = limitRef.current;
			commit((prev) => capOrigins(recordOpenPure(prev, entry, at, limit).list));
		},
		[commit],
	);

	// Where the reader is changes at every pause while reading. Each change
	// put in the list drew Home and every reader of the list again and
	// wrote the whole list out, so they wait here, and go in together
	// when the document is left, the app is put away, or reading has
	// paused for a while.
	const pending = useRef(new Map<string, Position>());
	const idle = useRef(0);
	const flushPositions = useCallback(() => {
		window.clearTimeout(idle.current);
		// Until the list is read, there is nothing to put them in.
		if (!pending.current.size || !stores.ready.get()) return;
		const moves = new Map(pending.current);
		pending.current.clear();
		// No re-sort: where the reader is does not change the order.
		commit((prev) => {
			let moved = false;
			const next = prev.map((e) => {
				const position = moves.get(e.id);
				if (!position || position === e.position) return e;
				moved = true;
				return { ...e, position };
			});
			return moved ? next : prev;
		});
		// Kept apart until the list with them is written.
		void saved.current.then((ok) => ok && forgetUnsaved(moves));
	}, [commit, stores]);

	const setPosition = useCallback<RecentsApi["setPosition"]>(
		(id, position) => {
			if (!keepRef.current) return;
			pending.current.set(id, position);
			noteUnsaved(id, position);
			window.clearTimeout(idle.current);
			idle.current = window.setTimeout(flushPositions, POSITION_IDLE);
		},
		[flushPositions],
	);

	const positionOf = useCallback<RecentsApi["positionOf"]>(
		(id) =>
			pending.current.get(id) ??
			// Kept by a run that ended before the list had it: newer.
			loadUnsavedCache()[id] ??
			current.current.find((e) => e.id === id)?.position,
		[],
	);
	const whenRead = useCallback(
		() =>
			new Promise<void>((resolve) => {
				if (stores.ready.get()) return resolve();
				const done = () => {
					stop();
					window.clearTimeout(limit);
					resolve();
				};
				const stop = stores.ready.subscribe(done);
				const limit = window.setTimeout(done, READ_WAIT);
			}),
		[stores],
	);
	const list = useCallback(() => current.current, []);
	const whenWritten = useCallback(async () => {
		if (early.current.length || pending.current.size) return false;
		// A failed ordinary edit stays queued. A failed explicit removal
		// left the previous history intact and has nothing to replay.
		if (unwritten.current.length) persist();
		const writing = saved.current;
		if (!(await writing)) {
			if (saved.current === writing && !unwritten.current.length)
				saved.current = Promise.resolve(true);
			return false;
		}
		return saved.current;
	}, [persist]);

	// Positions a run before this one had not put in the list (it was
	// closed or stopped moments after the reader moved) go in now.
	useEffect(() => {
		if (!ready) return;
		for (const [id, position] of readUnsaved())
			if (!pending.current.has(id)) pending.current.set(id, position);
		flushPositions();
	}, [ready, flushPositions]);

	// And the app put away (Android: another app, the home screen) or
	// the page going.
	useEffect(() => {
		const hide = () => {
			if (document.visibilityState === "hidden") flushPositions();
		};
		document.addEventListener("visibilitychange", hide);
		window.addEventListener("pagehide", flushPositions);
		return () => {
			document.removeEventListener("visibilitychange", hide);
			window.removeEventListener("pagehide", flushPositions);
			flushPositions();
		};
	}, [flushPositions]);

	// And the app about to end without a word to the page (an update
	// installing): the positions go in, and the write is waited for.
	useEffect(
		() =>
			registerFlush(() => {
				flushPositions();
				return whenWritten();
			}),
		[flushPositions, whenWritten],
	);

	const togglePin = useCallback<RecentsApi["togglePin"]>(
		(id) =>
			void commit((prev) =>
				updateEntry(prev, id, {
					pinned: !prev.find((e) => e.id === id)?.pinned,
				}),
			),
		[commit],
	);
	const markUnavailable = useCallback<RecentsApi["markUnavailable"]>(
		(id) => void commit((prev) => updateEntry(prev, id, { unavailable: true })),
		[commit],
	);
	// A removal is never left in the optimistic retry queue. A failed
	// request keeps the row and all its grants and can be tried again.
	const changeSaved = useCallback(
		(change: string | null | RecentEntry[], keepPinned?: boolean) => {
			if (unwritten.current.length) persist();
			const run = queue.current.then(async () => {
				if (!stores.ready.get() || unwritten.current.length)
					throw new Error("Recent files still pending");
				const { next, removed } = await changeHistory(change, keepPinned);
				kept.current = next;
				keptText.current = asStored(next);
				if (Array.isArray(change)) held.current.delete(change);
				else if (removed.length) held.current.set(removed, cleanup);
				rebase();
				return removed;
			});
			saved.current = run.then(
				() => true,
				() => false,
			);
			queue.current = saved.current;
			return run;
		},
		[stores, cleanup, rebase, persist],
	);
	const remove = useCallback((id: string) => changeSaved(id), [changeSaved]);
	const clear = useCallback(
		(keepPinned?: boolean) => changeSaved(null, keepPinned),
		[changeSaved],
	);
	const restore = useCallback<RecentsApi["restore"]>(
		async (list) => {
			await changeSaved(list);
			cleanup();
		},
		[changeSaved, cleanup],
	);
	const settle = useCallback<RecentsApi["settle"]>((list) => {
		const release = held.current.get(list);
		held.current.delete(list);
		release?.();
		schedule.current(0);
	}, []);

	const forgetting = useRef(new Set<string>());
	const forget = useCallback(
		async function forget(id: string, done?: () => void) {
			if (forgetting.current.has(id)) return;
			forgetting.current.add(id);
			try {
				settle(await remove(id));
			} catch {
				storeFailed(() => void forget(id, done));
				return;
			} finally {
				forgetting.current.delete(id);
			}
			done?.();
		},
		[remove, settle],
	);

	/** The picture of `id`, and a place not in the list yet, go to `now`. */
	const follow = useCallback((id: string, now: string, picture = true) => {
		if (picture) {
			const move = moveThumb(id, now).catch(() => {});
			movingThumbs.current.add(move);
			void move.then(() => movingThumbs.current.delete(move));
		}
		const position = pending.current.get(id);
		if (position && now !== id) {
			pending.current.delete(id);
			pending.current.set(now, position);
			forgetUnsaved(new Map([[id, position]]));
			noteUnsaved(now, position);
		}
	}, []);
	const rename = useCallback<RecentsApi["rename"]>(
		(id, name, reopen) => {
			// An id comes from where the file is: a file renamed where it is
			// has a new one, and what is kept by it moves along; a copy the
			// app holds keeps its own.
			const now = idForReopen(reopen);
			commit((prev) => renameRecent(prev, id, name, reopen).list);
			moveBookmarks(id, now);
			follow(id, now);
			return now;
		},
		[commit, follow],
	);
	const relocate = useCallback<RecentsApi["relocate"]>(
		(id, { name, size, reopen }) => {
			const now = idForReopen(reopen);
			const was = current.current.find((e) => e.id === id);
			if (!was || now === id) return;
			if (reopen.kind === "browser") keepBrowserFile(reopen);
			commit((prev) => relocateRecent(prev, id, name, reopen));
			mergeBookmarks(id, now);
			// A file of another size was changed since: its first page may
			// look different, so a new picture is made when it opens.
			follow(id, now, was.size === size);
		},
		[commit, follow],
	);

	const actions = useMemo<RecentsActions>(
		() => ({
			record,
			setPosition,
			positionOf,
			whenRead,
			flushPositions,
			whenWritten,
			list,
			togglePin,
			markUnavailable,
			remove,
			forget,
			clear,
			restore,
			settle,
			rename,
			relocate,
		}),
		[
			record,
			setPosition,
			positionOf,
			whenRead,
			flushPositions,
			whenWritten,
			list,
			togglePin,
			markUnavailable,
			remove,
			forget,
			clear,
			restore,
			settle,
			rename,
			relocate,
		],
	);
	const api = useMemo(
		() => ({ entries, ready, ...actions }),
		[entries, ready, actions],
	);
	const fixed = useMemo(() => ({ actions, stores }), [actions, stores]);
	return (
		<RecentsFixedContext.Provider value={fixed}>
			<RecentsContext.Provider value={api}>{children}</RecentsContext.Provider>
		</RecentsFixedContext.Provider>
	);
}

/** The list and everything that changes it: the reader is drawn again
 * at every change of the list. */
export function useRecents(): RecentsApi {
	const ctx = useContext(RecentsContext);
	if (!ctx) throw new Error("useRecents must be used inside RecentsProvider");
	return ctx;
}

function useFixed() {
	const ctx = useContext(RecentsFixedContext);
	if (!ctx) throw new Error("recents read outside RecentsProvider");
	return ctx;
}

/** What changes the list, and `list()` to read it in a handler: the same
 * functions at every render, so the reader is never drawn again for
 * them. */
export function useRecentsActions(): RecentsActions {
	return useFixed().actions;
}

/** Whether the list has been read from storage. */
export function useRecentsReady(): boolean {
	return useSelect(useFixed().stores.ready, (ready) => ready);
}

/** Whether the file of `id` is in the list. */
export function useIsRecent(id: string): boolean {
	return useSelect(useFixed().stores.entries, (list) =>
		list.some((e) => e.id === id),
	);
}
