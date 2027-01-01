import { backend } from "./backend";
import { isDesktop, isTauri } from "./env";
import { openDocuments, openManagedPaths } from "./openFiles";
import {
	lastingDocument,
	managedRelPath,
	normalizeRecents,
	sortRecents,
} from "./recents";
import { readStoredRecord, withDocumentWrites } from "./storedValue";
import { deleteThumb } from "./thumbs";
import { type RecentEntry, STORAGE_KEYS } from "./types";
import { windowCount } from "./windows";

type Disposal = { id: string; grant: string | null; path: string | null };
const tasks = () =>
	readStoredRecord("recent_cleanup_v1", (raw): Disposal[] => {
		if (raw === null) return [];
		if (
			!Array.isArray(raw) ||
			raw.some(
				(item) =>
					!item ||
					typeof item.id !== "string" ||
					!/^r2[a-f0-9]{40}$/.test(item.id) ||
					(item.grant !== null &&
						(typeof item.grant !== "string" ||
							!item.grant.startsWith("content://"))) ||
					(item.path !== null && typeof item.path !== "string"),
			)
		)
			throw new Error("Invalid history cleanup");
		return raw;
	});

export function historyRecord() {
	return readStoredRecord(STORAGE_KEYS.recents, (value) => {
		if (value !== null && !Array.isArray(value))
			throw new Error("Invalid history");
		return normalizeRecents(value);
	});
}

function copyOf(entry: RecentEntry) {
	return entry.reopen.kind === "managed"
		? managedRelPath(entry.reopen.path)
		: null;
}

/** Call under the document lock before writing the index. An eviction
 * and a manual removal must survive the same interruptions. A managed
 * copy can also lose just its original grant when the limit is reached. */
export async function stageHistoryDisposal(
	before: RecentEntry[],
	after: RecentEntry[],
) {
	const ids = new Set(after.map((entry) => entry.id));
	const grants = new Set(after.map(lastingDocument));
	const dropped: Disposal[] = [];
	for (const entry of before) {
		const { id } = entry;
		const grant = lastingDocument(entry);
		if (ids.has(id)) {
			if (grant && !grants.has(grant)) dropped.push({ id, grant, path: null });
		} else {
			dropped.push({ id, grant, path: copyOf(entry) });
		}
	}
	if (!dropped.length) return false;
	const pending = await tasks();
	const all = new Map<string, Disposal>();
	for (const item of [...pending.value, ...dropped])
		all.set(JSON.stringify([item.id, item.grant, item.path]), item);
	await pending.replace([...all.values()]);
	return true;
}

/** Read the current list inside the lock. A failed conditional write
 * leaves the old entries authoritative, including their access grants.
 * `change` is the one to remove, null for all of them (or all but the
 * pinned ones), or the ones to put back. */
export function changeHistory(
	change: string | null | RecentEntry[],
	keepPinned = false,
) {
	return withDocumentWrites(async () => {
		const record = await historyRecord();
		const current = record.value;
		if (Array.isArray(change)) {
			const ids = new Set(current.map((entry) => entry.id));
			const next = sortRecents([
				...current,
				...change.filter((e) => !ids.has(e.id)),
			]);
			await record.replace(next);
			return { next, removed: [] };
		}
		const removed = current.filter((e) =>
			change === null ? !(keepPinned && e.pinned) : e.id === change,
		);
		if (!removed.length) return { next: current, removed };
		const next = current.filter((e) => !removed.includes(e));
		await stageHistoryDisposal(current, next);
		await record.replace(next);
		return { next, removed };
	});
}

/** Resume cleanup after restart. Never release a reference held for
 * Undo, still in the latest committed list, or in use by a document. */
export function disposeHistory(held: () => RecentEntry[]) {
	return withDocumentWrites(async () => {
		const pending = await tasks();
		if (!pending.value.length) return;
		// Undo in another window still owns its managed copy. Defer
		// disposal until one window remains or the next startup.
		if (isDesktop && isTauri && (await windowCount()) !== 1) return;
		const saved = (await historyRecord()).value;
		const protectedEntries = held();
		const active = new Set(protectedEntries.map((e) => e.id));
		const named = new Set(saved.map((e) => e.id));
		const grants = new Set(saved.map(lastingDocument));
		const paths = new Set(saved.map(copyOf));
		const heldGrants = new Set(protectedEntries.map(lastingDocument));
		const heldPaths = new Set(protectedEntries.map(copyOf));
		const remaining: Disposal[] = [];
		for (const item of pending.value) {
			const path = paths.has(item.path) ? null : item.path;
			const grant = grants.has(item.grant) ? null : item.grant;
			const old = !named.has(item.id);
			if (
				(old && active.has(item.id)) ||
				(grant && (heldGrants.has(grant) || openDocuments().includes(grant))) ||
				(path && (heldPaths.has(path) || openManagedPaths().includes(path)))
			) {
				remaining.push(item);
				continue;
			}
			if (path) await backend.importsRemove([path]);
			if (grant && !backend.releaseDocument(grant))
				throw new Error("Document access still retained");
			if (old) await deleteThumb(item.id);
		}
		if (remaining.length !== pending.value.length)
			await pending.replace(remaining);
	});
}
