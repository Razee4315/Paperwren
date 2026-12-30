import { type Folder, backend } from "@/lib/backend";
import { isDesktop, isTauri } from "@/lib/env";
import { forgetPictures } from "@/lib/siblings";
import { createStoredValue } from "@/lib/storedValue";
import { useEffect, useSyncExternalStore } from "react";

const KEY = "folders_v1";
/** How many folders Home keeps. */
export const MAX_FOLDERS = 12;

/** Only well-formed folders survive a round trip through storage. */
export function normalizeFolders(stored: unknown): Folder[] {
	if (!Array.isArray(stored)) return [];
	const out: Folder[] = [];
	for (const item of stored) {
		const f = item as Partial<Folder> | null;
		const source = f?.source as Folder["source"] | undefined;
		if (!f || typeof f.id !== "string" || typeof f.name !== "string" || !source)
			continue;
		const ok =
			(source.kind === "path" && typeof source.path === "string") ||
			(source.kind === "tree" &&
				source.uri === f.id &&
				f.id.startsWith("content://"));
		// Browser folders only live for one session: never restored.
		if (ok && !out.some((x) => x.id === f.id)) {
			const row: Folder = { id: f.id, name: f.name, source };
			if (source.kind === "tree" && f.releasing === true) row.releasing = true;
			out.push(row);
		}
	}
	return out.slice(0, MAX_FOLDERS);
}

/** Read once; a change made before that waits for it, and is made to
 * the list as read. */
const saved = createStoredValue<Folder[]>({
	key: KEY,
	initial: [],
	normalize: normalizeFolders,
	// Browser folders only live for one session: never written.
	stored: (list) => list.filter((f) => f.source.kind !== "browser"),
	// A computer's windows share the store. Not in the browser, where a
	// fresh read would drop this session's folders.
	shared: isTauri && isDesktop,
	checked: true,
});

/** Persist the address before taking a grant. A failed or interrupted
 * write must not leave an unlisted permission behind. */
export async function addFolder(): Promise<Folder | null> {
	await saved.load();
	if (!saved.ready.get()) throw new Error("folders unavailable");
	const picked = await backend.pickFolder();
	if (!picked) return null;
	try {
		await saved.commit((list) => {
			if (list.some((f) => f.id === picked.id))
				return list.map((f) => (f.id === picked.id ? picked : f));
			// Another window could have filled the last slot during the pick.
			return list.length < MAX_FOLDERS ? [...list, picked] : list;
		});
		if (!saved.value.get().some((f) => f.id === picked.id))
			throw new Error("folder limit");
	} catch (error) {
		if (picked.source.kind === "browser") backend.forgetFolder(picked);
		throw error;
	}
	if (
		picked.source.kind === "tree" &&
		!(await backend.keepDocument(picked.source.uri))
	)
		throw new Error("folder access unavailable");
	return picked;
}

/** A folder can be removed while the system picker is covering the app.
 * Never keep a replacement grant after its record has gone. */
export async function regrantFolder(id: string): Promise<boolean> {
	const picked = await backend.pickFolder(id);
	if (!picked) return false;
	if (picked.source.kind !== "tree" || picked.source.uri !== id)
		throw new Error("different folder");
	const listed = saved.value
		.get()
		.some(
			(f) => f.source.kind === "tree" && f.source.uri === id && !f.releasing,
		);
	if (!listed) return false;
	if (!(await backend.keepDocument(id)))
		throw new Error("folder access unavailable");
	return true;
}

/** Keep a retryable entry until both the permission and its record are gone. */
export async function removeFolder(id: string) {
	const folder = saved.value.get().find((f) => f.id === id);
	if (!folder) return;
	if (folder.source.kind === "tree") {
		if (!folder.releasing) {
			await saved.commit((list) =>
				list.map((f) => (f.id === id ? { ...f, releasing: true as const } : f)),
			);
		}
		forgetPictures(id);
		if (!backend.forgetFolder(folder))
			throw new Error("folder access retained");
	}
	await saved.commit((list) => list.filter((f) => f.id !== id));
	if (folder.source.kind !== "tree") {
		forgetPictures(id);
		backend.forgetFolder(folder);
	}
}

/** The folders the user chose to browse from Home, kept across
 * launches. Only the folder's address is stored, never its contents. */
export function useFolders() {
	const folders = useSyncExternalStore(saved.value.subscribe, saved.value.get);

	useEffect(() => {
		void saved.load();
	}, []);

	return { folders, add: addFolder, remove: removeFolder };
}
