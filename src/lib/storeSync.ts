import { isDesktop, isTauri } from "./env";

/**
 * A computer's windows share one store (src-tauri/src/windows.rs). After
 * a write, the shell tells the other windows which key changed, and
 * each reads that key again here: the settings, the lists kept with
 * createStoredValue (shared ones register themselves), recents, the
 * notes list, a document's marks. Without this, a window kept showing
 * what it read at its start, and its next write put that back over
 * what the other window had changed.
 *
 * In the dev server, browser tabs with the desktop layout stand in for
 * windows: they share localStorage, and hear each other's writes
 * through its `storage` event.
 */

/** The shell's word that another window wrote a key (windows.rs). */
export const STORE_EVENT = "paperwren-store";

/** Where the browser keeps a key (backend.ts, browserBackend). */
const BROWSER_PREFIX = "paperwren.";

/** Whether this page shares its store with other windows: a desktop's
 * (and the dev server's desktop layout, whose tabs share localStorage). */
export const storeIsShared = isDesktop;

type Heard = (key: string) => void;
const exact = new Map<string, Set<Heard>>();
const under = new Map<string, Set<Heard>>();
let listening = false;

/** The key a store event names; null when the payload is not one. */
export function keyOf(payload: unknown): string | null {
	const key = (payload as { key?: unknown } | null)?.key;
	return typeof key === "string" && key.length > 0 && key.length <= 256
		? key
		: null;
}

/** The store key a browser storage change is about, or null. */
export function browserKeyOf(storageKey: string | null): string | null {
	if (!storageKey?.startsWith(BROWSER_PREFIX)) return null;
	return keyOf({ key: storageKey.slice(BROWSER_PREFIX.length) });
}

/** Tell everyone listening that another window wrote `key`. */
export function storeChanged(key: string) {
	for (const heard of [...(exact.get(key) ?? [])]) heard(key);
	for (const [prefix, list] of under)
		if (key.startsWith(prefix)) for (const heard of [...list]) heard(key);
}

function add(map: Map<string, Set<Heard>>, at: string, heard: Heard) {
	const list = map.get(at) ?? new Set();
	map.set(at, list);
	list.add(heard);
	listen();
	return () => {
		list.delete(heard);
		if (!list.size && map.get(at) === list) map.delete(at);
	};
}

/** Hear when another window writes `key`. Returns a stop. */
export function onStoreChanged(key: string, heard: () => void): () => void {
	return add(exact, key, () => heard());
}

/** Hear when another window writes any key that begins with `prefix`
 * (a document's marks: `marks_<key>`). Returns a stop. */
export function onStoreChangedUnder(
	prefix: string,
	heard: (key: string) => void,
): () => void {
	return add(under, prefix, heard);
}

/** Listen once, for the page's whole life: only where the store is
 * shared, and only once something wants to know. */
function listen() {
	if (listening || !storeIsShared || typeof window === "undefined") return;
	listening = true;
	if (!isTauri) {
		window.addEventListener("storage", (e) => {
			const key = browserKeyOf(e.key);
			if (key) storeChanged(key);
		});
		return;
	}
	// This window's own events only (the shell sends them to the others).
	import("@tauri-apps/api/webviewWindow")
		.then(({ getCurrentWebviewWindow }) =>
			getCurrentWebviewWindow().listen(STORE_EVENT, ({ payload }) => {
				const key = keyOf(payload);
				if (key) storeChanged(key);
			}),
		)
		.catch(() => {
			listening = false;
		});
}
