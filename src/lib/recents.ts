/**
 * Recents as pure functions over an array, so every rule (dedupe,
 * pin ordering, limit eviction, legacy migration) is unit-tested
 * without React.
 */

import { cleanCrop } from "./crop";
import { ALL_FORMATS, type FileFormat, formatFromName } from "./formats";
import { sha256 } from "./office/sha";
import type { Position, RecentEntry, Reopen } from "./types";

/** A managed copy's origin is optional metadata. Its own path is the
 * identity, even after Android releases access to the original. */
function address(reopen: Reopen): string {
	if (reopen.kind === "uri") return reopen.uri;
	if (reopen.kind === "path" || reopen.kind === "managed") return reopen.path;
	return reopen.key;
}

export function sameReopen(a: Reopen, b: Reopen): boolean {
	return a.kind === b.kind && address(a) === address(b);
}

/** Storage keys stay short enough for thumbnail prefixes. A path or
 * provider grant never appears in a store filename. */
export function idForReopen(reopen: Reopen): string {
	const bytes = new TextEncoder().encode(
		JSON.stringify([reopen.kind, address(reopen)]),
	);
	const digest = sha256(bytes).subarray(0, 20);
	return `r2${Array.from(digest, (n) => n.toString(16).padStart(2, "0")).join("")}`;
}

/** Previous releases used a short hash. Only used to find old records. */
export function legacyIdForReopen(reopen: Reopen): string {
	const key =
		reopen.kind === "uri"
			? reopen.uri
			: reopen.kind === "browser"
				? `browser:${reopen.key}`
				: reopen.kind === "memory"
					? `memory:${reopen.key}`
					: reopen.path;
	let hash = 5381;
	for (let i = 0; i < key.length; i++) {
		hash = ((hash << 5) + hash + key.charCodeAt(i)) | 0;
	}
	return `f${(hash >>> 0).toString(36)}`;
}

const finite = (v: unknown, fallback = 0) =>
	typeof v === "number" && Number.isFinite(v) ? v : fallback;

const cleanZoom = (v: unknown) =>
	typeof v === "number" && Number.isFinite(v) && v > 0 ? v : undefined;

function cleanReopen(value: unknown): Reopen | null {
	if (!value || typeof value !== "object") return null;
	const r = value as Record<string, unknown>;
	if (r.kind === "uri" && typeof r.uri === "string")
		return { kind: "uri", uri: r.uri };
	if (r.kind === "managed" && typeof r.path === "string")
		return typeof r.origin === "string" && r.origin.startsWith("content://")
			? { kind: "managed", path: r.path, origin: r.origin }
			: { kind: "managed", path: r.path };
	if (r.kind === "path" && typeof r.path === "string")
		return { kind: "path", path: r.path };
	if (r.kind === "browser" && typeof r.key === "string")
		return { kind: "browser", key: r.key };
	return null;
}

export function cleanPosition(value: unknown): Position | undefined {
	if (!value || typeof value !== "object") return undefined;
	const p = value as Record<string, unknown>;
	switch (p.kind) {
		case "pdf": {
			if (typeof p.scale !== "string") return undefined;
			const crop = cleanCrop(p.crop);
			return {
				kind: "pdf",
				page: Math.max(1, Math.floor(finite(p.page, 1))),
				scale: p.scale,
				top: finite(p.top),
				left: finite(p.left),
				rotation: [0, 90, 180, 270].includes(p.rotation as number)
					? (p.rotation as number)
					: 0,
				...(p.spread === true ? { spread: true } : {}),
				...(p.spread === true && p.cover === true ? { cover: true } : {}),
				...(crop ? { crop } : {}),
				...(p.sideLock === true ? { sideLock: true } : {}),
				...(Number.isInteger(p.pages) && (p.pages as number) > 0
					? { pages: p.pages as number }
					: {}),
			};
		}
		case "scroll":
			return {
				kind: "scroll",
				ratio: Math.min(1, Math.max(0, finite(p.ratio))),
				zoom: cleanZoom(p.zoom),
				...(Number.isInteger(p.part) && (p.part as number) >= 0
					? {
							part: p.part as number,
							within: Math.min(1, Math.max(0, finite(p.within))),
						}
					: {}),
			};
		case "sheet":
			return {
				kind: "sheet",
				sheet: Math.max(0, Math.floor(finite(p.sheet))),
				top: Math.max(0, finite(p.top)),
				left: Math.max(0, finite(p.left)),
				// The offsets are in zoomed pixels: without the zoom they
				// point somewhere else.
				zoom: cleanZoom(p.zoom),
			};
		case "slides":
			return {
				kind: "slides",
				slide: Math.max(0, Math.floor(finite(p.slide))),
			};
		case "pages":
			return {
				kind: "pages",
				page: Math.max(0, Math.floor(finite(p.page))),
			};
		default:
			return undefined;
	}
}

function cleanFormat(value: unknown, name: string): FileFormat {
	return ALL_FORMATS.includes(value as FileFormat)
		? (value as FileFormat)
		: formatFromName(name);
}

/** Validate stored entries and deduplicate the full typed address. */
export function normalizeRecents(value: unknown): RecentEntry[] {
	if (!Array.isArray(value)) return [];
	const bySource = new Map<string, RecentEntry>();
	for (const item of value) {
		if (!item || typeof item !== "object") continue;
		const raw = item as Record<string, unknown>;
		const reopen = cleanReopen(raw.reopen);
		if (!reopen) continue;
		const name =
			typeof raw.name === "string" && raw.name.trim()
				? raw.name.trim()
				: "Untitled";
		const entry: RecentEntry = {
			id: idForReopen(reopen),
			name,
			format: cleanFormat(raw.format, name),
			size: Math.max(0, finite(raw.size)),
			reopen,
			openedAt: finite(raw.openedAt),
			pinned: raw.pinned === true,
			nameVerified: raw.nameVerified === false ? false : undefined,
			position: cleanPosition(raw.position),
			unavailable: raw.unavailable === true || undefined,
		};
		const key = `${reopen.kind}:${address(reopen)}`;
		const prev = bySource.get(key);
		if (!prev || entry.openedAt >= prev.openedAt) bySource.set(key, entry);
	}
	return sortRecents([...bySource.values()]);
}

/** Convert the pre-redesign recents shape. Only the PDF page of the
 * old position survives; other viewers restart at the top. */
export function migrateLegacyRecents(value: unknown): RecentEntry[] {
	if (!Array.isArray(value)) return [];
	const converted = value.map((item) => {
		if (!item || typeof item !== "object") return null;
		const raw = item as Record<string, unknown>;
		const source = typeof raw.source === "string" ? raw.source : "";
		const old = (raw.reopen ?? {}) as Record<string, unknown>;
		let reopen: Reopen | null = null;
		if (old.kind === "persisted-uri" && typeof old.uri === "string")
			reopen = { kind: "uri", uri: old.uri };
		else if (old.kind === "managed-copy" && typeof old.path === "string")
			reopen = old.path.startsWith("browser:")
				? { kind: "browser", key: old.path.slice(8) }
				: { kind: "managed", path: old.path };
		else if (old.kind === "desktop-path" && typeof old.path === "string")
			reopen = { kind: "path", path: old.path };
		else if (source.startsWith("content://"))
			reopen = { kind: "uri", uri: source };
		else if (source.startsWith("browser:"))
			reopen = { kind: "browser", key: source.slice(8) };
		else if (source.includes("/imports/"))
			reopen = { kind: "managed", path: source };
		else if (source) reopen = { kind: "path", path: source };
		if (!reopen) return null;
		const pos = raw.position as Record<string, unknown> | undefined;
		const loc = pos?.location as Record<string, unknown> | undefined;
		let position: Position | undefined;
		if (pos?.kind === "pdf" && loc && typeof loc.pageIndex === "number") {
			position = {
				kind: "pdf",
				page: loc.pageIndex + 1,
				scale: pos.mode === "page" ? "page-fit" : "page-width",
				top: 0,
				left: 0,
				rotation: typeof pos.rotation === "number" ? pos.rotation : 0,
			};
		}
		return {
			name: raw.name,
			format: raw.format,
			size: raw.size,
			reopen,
			openedAt: raw.lastOpenedAt ?? raw.addedAt,
			pinned: raw.pinned,
			position,
			unavailable: raw.unavailable,
		};
	});
	return normalizeRecents(converted.filter(Boolean));
}

/** Pinned first, then most recently opened. */
export function sortRecents(list: RecentEntry[]): RecentEntry[] {
	return [...list].sort((a, b) =>
		a.pinned !== b.pinned ? (a.pinned ? -1 : 1) : b.openedAt - a.openedAt,
	);
}

/** The same copy opened again some way that does not know its original
 * (another app handing it over, an older picker) keeps the original it
 * had. */
function withOrigin(now: Reopen, before: Reopen): Reopen {
	return now.kind === "managed" &&
		!now.origin &&
		before.kind === "managed" &&
		before.path === now.path &&
		before.origin
		? { ...now, origin: before.origin }
		: now;
}

/** Record an open: update in place (clearing `unavailable`) or add,
 * then trim unpinned entries beyond `limit`. Returns the evicted
 * entries so their managed copies can be deleted. */
export function recordOpen(
	list: RecentEntry[],
	entry: Omit<RecentEntry, "pinned" | "openedAt" | "id"> & { id: string },
	now: number,
	limit: number,
): { list: RecentEntry[]; evicted: RecentEntry[] } {
	const existing = list.find((e) => sameReopen(e.reopen, entry.reopen));
	const id = idForReopen(entry.reopen);
	const merged: RecentEntry = existing
		? {
				...existing,
				...entry,
				id,
				reopen: withOrigin(entry.reopen, existing.reopen),
				position: entry.position ?? existing.position,
				pinned: existing.pinned,
				openedAt: now,
				unavailable: undefined,
			}
		: { ...entry, id, pinned: false, openedAt: now };
	const next = sortRecents([merged, ...list.filter((e) => e !== existing)]);
	const pinned = next.filter((e) => e.pinned);
	const unpinned = next.filter((e) => !e.pinned);
	return {
		list: [...pinned, ...unpinned.slice(0, limit)],
		evicted: unpinned.slice(limit),
	};
}

export function updateEntry(
	list: RecentEntry[],
	id: string,
	patch: Partial<RecentEntry>,
): RecentEntry[] {
	return sortRecents(list.map((e) => (e.id === id ? { ...e, ...patch } : e)));
}

/** A recent renamed: known by the name it has now, from where it is
 * now. Its id comes from that place, so a file renamed where it is has
 * a new one (what it kept, its place in the list, its pin and where the
 * reader got to, goes with it); a copy the app holds keeps its own.
 * Another entry already at the new place gives way to it. */
export function renameRecent(
	list: RecentEntry[],
	id: string,
	name: string,
	reopen: Reopen,
): { list: RecentEntry[]; id: string } {
	const now = idForReopen(reopen);
	return {
		id: now,
		list: list
			.filter((e) => e.id !== now || now === id)
			.map((e) =>
				e.id === id
					? {
							...e,
							id: now,
							name,
							nameVerified: undefined,
							reopen,
							unavailable: undefined,
						}
					: e,
			),
	};
}

/** A recent whose file went away, found again at another place: as a
 * rename. The file may be in the list from there already; the two are
 * then one, pinned if either was, at the place read last. */
export function relocateRecent(
	list: RecentEntry[],
	id: string,
	name: string,
	reopen: Reopen,
): RecentEntry[] {
	const lost = list.find((e) => e.id === id);
	const moved = renameRecent(list, id, name, reopen);
	const there = list.find((e) => e.id === moved.id && e.id !== id);
	if (!lost || !there) return lost ? moved.list : list;
	const [last, first] =
		there.openedAt > lost.openedAt ? [there, lost] : [lost, there];
	return updateEntry(moved.list, moved.id, {
		pinned: lost.pinned || there.pinned,
		openedAt: last.openedAt,
		position: last.position ?? first.position,
	});
}

/** Things kept by a file's id (its bookmarks), moved to its new id;
 * whatever was already under the new id gives way. The same object
 * when there is nothing to move. */
export function moveKeyed<T>(
	record: Record<string, T>,
	from: string,
	to: string,
): Record<string, T> {
	if (from === to || !(from in record)) return record;
	const next = { ...record, [to]: record[from] };
	delete next[from];
	return next;
}

/** How many picked originals the app keeps access to. Android holds a
 * limited number of such grants for an app (128 on older versions, 512
 * on newer) and drops the oldest past that, folders included, so the
 * list keeps well under it. */
export const ORIGINS_KEPT = 100;

/** A document inside a folder the reader chose to browse
 * (content://<provider>/tree/<folder>/document/<file>). Access to it is
 * the folder's: the app never holds or gives back access for one such
 * document, so the folder's access is never touched through it. */
export function isTreeDocument(uri: string): boolean {
	return /^content:\/\/[^/]+\/tree\//.test(uri);
}

/** Keep the independent picker grant so removing a folder still leaves
 * its document readable. Resolve both entries again after the async check. */
export function mergeDocumentAliases(
	list: RecentEntry[],
	aliases: Map<string, string>,
) {
	const entries = new Map(list.map((entry) => [entry.id, entry]));
	for (const [folderId, pickedId] of aliases) {
		const folder = entries.get(folderId);
		const picked = entries.get(pickedId);
		if (
			!folder ||
			!picked ||
			folder.name !== picked.name ||
			folder.size !== picked.size
		)
			continue;
		const latest = folder.openedAt > picked.openedAt ? folder : picked;
		entries.delete(folderId);
		entries.set(pickedId, {
			...picked,
			pinned: folder.pinned || picked.pinned,
			openedAt: latest.openedAt,
			position: latest.position ?? picked.position ?? folder.position,
			unavailable: undefined,
		});
	}
	return entries.size === list.length
		? list
		: sortRecents([...entries.values()]);
}

/** The document whose access over restarts an entry needs from Android:
 * the original of a picked copy, or a document opened where it is (a
 * file picked with "Open file", a saved copy). None for a file in a
 * folder the reader chose (the folder's access covers it) or a file
 * off a phone. */
export function lastingDocument(entry: RecentEntry): string | null {
	const { reopen } = entry;
	if (reopen.kind === "managed") return reopen.origin ?? null;
	if (
		reopen.kind === "uri" &&
		reopen.uri.startsWith("content://") &&
		!isTreeDocument(reopen.uri)
	)
		return reopen.uri;
	return null;
}

function lastingIn(entries: RecentEntry[]): string[] {
	const found: string[] = [];
	for (const e of entries) {
		const uri = lastingDocument(e);
		if (uri) found.push(uri);
	}
	return found;
}

/**
 * The documents whose access changes from `prev` to `next`: `kept` are
 * new to the list (access to them is to be held over restarts), and
 * `released` are no longer named by any entry (access can be given
 * back). A document still named by another entry (a copy's original
 * that is also opened where it is) is never released, nor is a file in
 * a folder the reader chose.
 */
export function originsChanged(
	prev: RecentEntry[],
	next: RecentEntry[],
): { kept: string[]; released: string[] } {
	const before = new Set(lastingIn(prev));
	const still = new Set(lastingIn(next));
	return {
		kept: [...still].filter((uri) => !before.has(uri)),
		released: [...before].filter((uri) => !still.has(uri)),
	};
}

/** Only the `cap` most recently opened entries keep access to their
 * document over restarts. Older copies keep opening from the copy,
 * renamed in the app only. An older document picked with "Open file"
 * has no copy, so it leaves the list (a pinned one stays). The same
 * list when none is over. */
export function capOrigins(
	list: RecentEntry[],
	cap = ORIGINS_KEPT,
): RecentEntry[] {
	const holding = list
		.filter((e) => lastingDocument(e))
		.sort((a, b) => b.openedAt - a.openedAt);
	if (holding.length <= cap) return list;
	const over = new Set(holding.slice(cap).map((e) => e.id));
	return list
		.filter((e) => !(over.has(e.id) && e.reopen.kind === "uri" && !e.pinned))
		.map((e) =>
			over.has(e.id) && e.reopen.kind === "managed"
				? { ...e, reopen: { kind: "managed", path: e.reopen.path } }
				: e,
		);
}

/** A picked document whose access was taken at the pick waits this long
 * for its entry before it may be given back: the pick is opened, then
 * recorded, a moment later. */
export const PICK_GRACE = 60_000;

/**
 * Access taken when a document was picked ("Open file" keeps its
 * address instead of copying it), by document: when it was picked.
 * Recent files names most of them; one it never names (a tool's file,
 * a document that did not open, Recent files off) is given back, or
 * Android's limit on such grants fills and the oldest go, folders
 * included. `release` are to be given back now: not named by `list`,
 * not open, and picked in a run before this one (`startedAt`) or more
 * than `grace` ago. `settled` leave the ledger: those, and the ones
 * the list names now (it gives them back when it stops naming them).
 */
export function strayGrants(
	pending: Record<string, number>,
	list: RecentEntry[],
	open: string[],
	now: number,
	startedAt: number,
	grace = PICK_GRACE,
): { release: string[]; settled: string[] } {
	const named = new Set(lastingIn(list));
	const opened = new Set(open);
	const release: string[] = [];
	const settled: string[] = [];
	for (const [uri, at] of Object.entries(pending)) {
		if (named.has(uri)) settled.push(uri);
		else if (!opened.has(uri) && (at < startedAt || now - at > grace)) {
			release.push(uri);
			settled.push(uri);
		}
	}
	return { release, settled };
}

/** The ledger of picked grants as stored: document to time picked. */
export function normalizeGrants(stored: unknown): Record<string, number> {
	const out: Record<string, number> = {};
	if (!stored || typeof stored !== "object" || Array.isArray(stored))
		return out;
	for (const [uri, at] of Object.entries(stored as Record<string, unknown>))
		if (
			uri.startsWith("content://") &&
			typeof at === "number" &&
			Number.isFinite(at) &&
			at >= 0
		)
			out[uri] = at;
	return out;
}

/** Managed-copy path relative to the imports directory, as the Rust
 * housekeeping commands expect it. */
export function managedRelPath(path: string): string | null {
	const normalized = path.replace(/\\/g, "/");
	const at = normalized.lastIndexOf("/imports/");
	return at === -1 ? null : normalized.slice(at + "/imports/".length);
}

/**
 * The folder a file was opened from, by name ("Downloads"), where its
 * way back says: a path on a computer, or an Android document whose
 * name carries its path ("primary:Download/a.pdf"). Null otherwise.
 */
export function folderOf(reopen: Reopen): string | null {
	let path: string | null = null;
	if (reopen.kind === "path") path = reopen.path;
	else if (reopen.kind === "uri") {
		try {
			const id = decodeURIComponent(reopen.uri.split("/").pop() ?? "");
			path = /^[^:/]*:(.+)$/.exec(id)?.[1] ?? null;
		} catch {
			path = null;
		}
	}
	const parts = path?.split(/[\\/]/).filter(Boolean) ?? [];
	return parts.length >= 2 ? parts[parts.length - 2] : null;
}

/** The names (in lower case) two or more recent files share. */
export function sharedNames(entries: RecentEntry[]): Set<string> {
	const seen = new Set<string>();
	const shared = new Set<string>();
	for (const e of entries) {
		const name = e.name.toLowerCase();
		if (seen.has(name)) shared.add(name);
		seen.add(name);
	}
	return shared;
}
