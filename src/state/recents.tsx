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
	mergeDocumentAliases,
	migrateLegacyRecents,
	normalizeGrants,
	normalizeRecents,
	originsChanged,
	recordOpen as recordOpenPure,
	renameRecent,
	sortRecents,
	strayGrants,
	updateEntry,
} from "@/lib/recents";
import { onStoreChanged, storeIsShared } from "@/lib/storeSync";
import {
	createStoredValue,
	registerFlush,
	storeFailed,
} from "@/lib/storedValue";
import { forgetThumb, moveThumb } from "@/lib/thumbs";
import {
	type Position,
	type RecentEntry,
	type Reopen,
	STORAGE_KEYS,
} from "@/lib/types";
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
import { moveBookmarks } from "./bookmarks";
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
	/** Removes one entry and returns the list as it was, for Undo. The
	 * copies the entry held are kept until that list is restored or
	 * settled. */
	remove: (id: string) => RecentEntry[];
	/** Clears the list and returns it for Undo (kept the same way). */
	clear: () => RecentEntry[];
	/** Puts back whatever of `entries` is no longer in the list. */
	restore: (entries: RecentEntry[]) => void;
	/** The chance to undo the change that returned `entries` has passed
	 * (its Undo message went): let go of the copies it took out. */
	settle: (entries: RecentEntry[]) => void;
	/** A file was given a new name (and, on a desktop, a new path): its
	 * entry and bookmarks follow it. Returns the id it has now. */
	rename: (id: string, name: string, reopen: Reopen) => string;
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

/** A name and size only narrow the search. Android must confirm the two
 * addresses point to the same local file before we merge them. */
export async function pickedAlias(
	file: Pick<RecentEntry, "reopen" | "name" | "size">,
	entries: RecentEntry[],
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
		if (await sameAndroidDocument(file.reopen.uri, picked.reopen.uri))
			return picked;
	}
}

export async function documentAliases(entries: RecentEntry[]) {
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
	const kept: RecentEntry[] = [];
	for (const entry of [...direct, ...folders]) {
		const picked = await pickedAlias(entry, kept);
		if (picked) aliases.set(entry.id, picked.id);
		else kept.push(entry);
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
	return stored == null ? null : normalizeRecents(stored);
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
		if (stored != null) return { ok: true, entries: normalizeRecents(stored) };
		const legacy = await backend.storeGet(STORAGE_KEYS.legacyRecents);
		if (legacy == null) return { ok: true, entries: [] };
		const migrated = migrateLegacyRecents(legacy);
		backend.storeSet(STORAGE_KEYS.recents, migrated).catch(() => {});
		return { ok: true, entries: migrated };
	} catch {
		return { ok: false, entries: [] };
	}
}

export function RecentsProvider({ children }: { children: ReactNode }) {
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
	/** Ids being renamed: their picture moves, it is not forgotten. */
	const renaming = useRef(new Set<string>());
	/** Changes asked for before the list was read: made once it is, so
	 * nothing is written over a list that has not been seen. */
	const early = useRef<
		Array<[(prev: RecentEntry[]) => RecentEntry[], boolean]>
	>([]);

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

	/** Write the changes made. One that fails is said, with Try again;
	 * the list shown keeps them, and they go with the next write. */
	const persist = useCallback(
		function persist() {
			const run = queue.current.then(async () => {
				const changes = unwritten.current.splice(0);
				if (!changes.length) return true;
				try {
					const stored = storeIsShared ? await storedList() : null;
					// Another window wrote it since this one last did.
					const moved = !!stored && JSON.stringify(stored) !== keptText.current;
					const next = applyChanges(
						moved && stored ? stored : kept.current,
						changes,
					);
					await backend.storeSet(STORAGE_KEYS.recents, next);
					kept.current = next;
					if (storeIsShared) keptText.current = asStored(next);
					// What the other window changed shows here too.
					if (moved) rebase();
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
		[rebase],
	);

	/** Every mutation goes through here: state, persistence, and
	 * deletion of managed copies nothing references any more. An
	 * `undoable` change keeps those copies until its list is restored or
	 * settled, so Undo restores entries that still open. Returns the list
	 * as it was. */
	const commit = useCallback(
		(fn: (prev: RecentEntry[]) => RecentEntry[], undoable = false) => {
			const prev = current.current;
			if (!stores.ready.get()) {
				early.current.push([fn, undoable]);
				return prev;
			}
			const next = fn(prev);
			if (next === prev) return prev;
			apply(next);
			unwritten.current.push(fn);
			persist();
			// A picked document the list now names is held over restarts
			// (so it can still be opened and renamed); one it no longer names
			// is let go, with its copy and its picture.
			for (const uri of originsChanged(prev, next).kept)
				void backend.keepDocument(uri);
			const release = () => {
				const now = current.current;
				// A copy still open in a tab or a tool, or held for another Undo,
				// stays; housekeeping deletes it once it is closed and settled.
				const kept = new Set(
					protectedManagedPaths(openManagedPaths(), now, held.current.keys()),
				);
				const dropped = managedPaths(prev).filter((p) => !kept.has(p));
				if (dropped.length) backend.importsRemove(dropped).catch(() => {});
				// An open document keeps being readable this run: giving back
				// access over restarts leaves the access of the pick.
				const retained = [...now, ...[...held.current.keys()].flat()];
				const ids = new Set(retained.map((e) => e.id));
				if (
					!isTauri &&
					prev.some((e) => e.reopen.kind === "browser" && !ids.has(e.id))
				)
					schedule.current();
				for (const uri of originsChanged(prev, retained).released)
					backend.releaseDocument(uri);
				// Pictures of entries that left, the limit's too; a renamed
				// one's picture moves to its new id instead (rename).
				for (const e of prev)
					if (!ids.has(e.id) && !renaming.current.has(e.id)) forgetThumb(e.id);
			};
			if (undoable) held.current.set(prev, release);
			else release();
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
					for (const [fn, undoable] of asked) commit(fn, undoable);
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
		await pickedGrants.load();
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
		for (const uri of release) backend.releaseDocument(uri);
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
		const state = housekeeper.current;
		if (state.busy) {
			state.again = true;
			return;
		}
		state.busy = true;
		try {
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
				await pruneStoredFiles(keep);
			}
			// What is open first: the cap evicts it last. Undo-held lists stay
			// protected so Undo never restores a copy that was already pruned.
			const evicted = await backend
				.importsPrune(
					protectedManagedPaths(
						openManagedPaths(),
						current.current,
						held.current.keys(),
					),
				)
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
			await settleGrants().catch(() => {});
		} catch {
			// A failed read cannot tell us which files are safe to discard.
		} finally {
			state.busy = false;
			if (state.again && alive.current) {
				state.again = false;
				schedule.current();
			}
		}
	}, [commit, settleGrants]);
	schedule.current = (delay = HOUSEKEEP_MS) => {
		const state = housekeeper.current;
		if (!stores.ready.get() || (isTauri && !onPhone())) return;
		window.clearTimeout(state.timer);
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
		if (!ready) return;
		const idle = typeof window.requestIdleCallback === "function";
		const id = idle
			? window.requestIdleCallback(() => void housekeep(), { timeout: 4000 })
			: window.setTimeout(() => void housekeep(), 4000);
		return () => {
			if (idle) window.cancelIdleCallback(id);
			else window.clearTimeout(id);
		};
	}, [ready, housekeep]);

	// Check once at startup and whenever the set of documents changes.
	// Avoid a late reply replacing a newer open or undoing a removal.
	useEffect(() => {
		if (!ready || !window.__paperwrenAndroidExtras?.sameDocument) return;
		let cancelled = false;
		void documentAliases(entries).then((aliases) => {
			if (!cancelled && aliases.size)
				commit((prev) => mergeDocumentAliases(prev, aliases));
		});
		return () => {
			cancelled = true;
		};
	}, [ready, entries, commit]);

	// Name healing: entries saved with a fallback name ("PDF
	// document.pdf", or an id from an older build) ask the Android
	// provider again, a few times while the bridge comes up.
	useEffect(() => {
		if (!ready) return;
		let attempt = 0;
		let timer = 0;
		const heal = () => {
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
	}, [ready, commit]);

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
	const whenWritten = useCallback(() => saved.current, []);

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
				return saved.current;
			}),
		[flushPositions],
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
	const remove = useCallback<RecentsApi["remove"]>(
		(id) =>
			commit(
				(prev) =>
					prev.some((e) => e.id === id)
						? prev.filter((e) => e.id !== id)
						: prev,
				true,
			),
		[commit],
	);
	const clear = useCallback(
		() => commit((prev) => (prev.length ? [] : prev), true),
		[commit],
	);
	const restore = useCallback<RecentsApi["restore"]>(
		(list) => {
			// Its copies are named again: nothing to let go.
			held.current.delete(list);
			commit((prev) => {
				const missing = list.filter((e) => !prev.some((p) => p.id === e.id));
				return missing.length ? sortRecents([...prev, ...missing]) : prev;
			});
		},
		[commit],
	);
	const settle = useCallback<RecentsApi["settle"]>((list) => {
		const release = held.current.get(list);
		held.current.delete(list);
		release?.();
		schedule.current(0);
	}, []);

	const rename = useCallback<RecentsApi["rename"]>(
		(id, name, reopen) => {
			// An id comes from where the file is: a file renamed where it is
			// has a new one, and what is kept by it moves along; a copy the
			// app holds keeps its own.
			const now = idForReopen(reopen);
			renaming.current.add(id);
			try {
				commit((prev) => renameRecent(prev, id, name, reopen).list);
			} finally {
				renaming.current.delete(id);
			}
			moveBookmarks(id, now);
			moveThumb(id, now);
			const position = pending.current.get(id);
			if (position && now !== id) {
				pending.current.delete(id);
				pending.current.set(now, position);
				forgetUnsaved(new Map([[id, position]]));
				noteUnsaved(now, position);
			}
			return now;
		},
		[commit],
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
			clear,
			restore,
			settle,
			rename,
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
			clear,
			restore,
			settle,
			rename,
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
