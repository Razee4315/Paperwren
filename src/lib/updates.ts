import type { Update } from "@tauri-apps/plugin-updater";
import { useSyncExternalStore } from "react";
import { isDesktop, isTauri } from "./env";
import { storeIsShared } from "./storeSync";
import { createStoredValue, flushAllStores } from "./storedValue";
import { windowCount } from "./windows";

/** The Microsoft Store edition (PAPERWREN_STORE=1, with the cargo
 * feature `store`): the Store updates it, and it never goes online. */
const storeEdition = import.meta.env.VITE_STORE_EDITION === "1";

/** A computer updates the app itself, from the GitHub release feed in
 * tauri.conf.json; a phone, or the Microsoft Store edition, updates
 * through its store. ?updates shows the controls in the dev server,
 * where a check always fails. */
export const canUpdate =
	!storeEdition &&
	isDesktop &&
	(isTauri ||
		(typeof window !== "undefined" &&
			new URLSearchParams(window.location.search).has("updates")));

export type UpdateState =
	| { phase: "idle" }
	| { phase: "checking" }
	/** Asked for, and there is nothing newer. */
	| { phase: "latest" }
	/** Asked for, and the feed could not be reached or read. */
	| { phase: "failed" }
	| {
			phase: "available";
			version: string;
			notes: string;
			/** The reader asked for the check: answered where they are. */
			asked?: true;
			/** They said "Not now" to this version: only Settings says it. */
			later?: true;
	  }
	/** Downloading; percent is null while the size is unknown. */
	| {
			phase: "installing";
			version: string;
			percent: number | null;
			restarting?: boolean;
	  }
	| { phase: "restart-failed"; version: string }
	| { phase: "install-failed"; version: string };

let state: UpdateState = { phase: "idle" };
let found: Update | null = null;
let downloaded = false;
let installed = false;
function releaseUpdate() {
	const old = found;
	found = null;
	downloaded = false;
	installed = false;
	if (old) void old.close().catch(() => {});
}
const listeners = new Set<() => void>();

function set(next: UpdateState) {
	state = next;
	for (const listener of listeners) listener();
}

export function getUpdateState(): UpdateState {
	return state;
}

export function subscribeUpdates(listener: () => void): () => void {
	listeners.add(listener);
	return () => listeners.delete(listener);
}

export function useUpdateState(): UpdateState {
	return useSyncExternalStore(subscribeUpdates, getUpdateState);
}

/** The version the reader said "Not now" to. */
const putOff = createStoredValue<string>({
	key: "update_later_v1",
	initial: "",
	normalize: (stored) => (typeof stored === "string" ? stored : ""),
	shared: storeIsShared,
});

type Check = () => Promise<Update | null>;
const feed: Check = async () =>
	(await import("@tauri-apps/plugin-updater")).check({ timeout: 30_000 });

/** Ask the release feed for a newer version. A quiet check (the one at
 * start) says nothing unless there is one; a check the reader asked
 * for ends in "latest" or "failed" too. Answers the phase it ended in. */
export async function checkForUpdate(
	quiet: boolean,
	check: Check = feed,
): Promise<UpdateState["phase"]> {
	if (state.phase === "checking" || state.phase === "installing")
		return state.phase;
	releaseUpdate();
	set({ phase: "checking" });
	try {
		found = await check();
		if (found && quiet) await putOff.load();
		if (found)
			set({
				phase: "available",
				version: found.version,
				notes: found.body?.trim() ?? "",
				...(!quiet
					? { asked: true }
					: found.version === putOff.value.get()
						? { later: true }
						: {}),
			});
		else set(quiet ? { phase: "idle" } : { phase: "latest" });
	} catch {
		found = null;
		set(quiet ? { phase: "idle" } : { phase: "failed" });
	}
	return state.phase;
}

type Restart = () => Promise<void>;
const restart: Restart = async () =>
	(await import("@tauri-apps/plugin-process")).relaunch();

/** Download the version found, install it and start it. On Windows the
 * installer closes the app itself, at once and with no word to the page
 * (no `pagehide`), so what waits to be written (where the reader is, a
 * setting, a mark) is written first and waited for (`flush`). Ask the
 * leave guards before calling this (Updates.tsx): work not saved is lost
 * as surely as by closing the window. */
export async function installUpdate(
	relaunch: Restart = restart,
	flush: () => Promise<boolean> = flushAllStores,
	count: (reserve?: boolean) => Promise<number> = windowCount,
) {
	const update = found;
	if (!update || state.phase === "installing") return;
	const version = update.version;
	set({ phase: "installing", version, percent: null, restarting: installed });
	let reserved = false;
	let finished = false;
	const ready = async () => {
		if (!(await flush()) || (await count()) !== 1)
			throw new Error("Not ready to restart");
	};
	try {
		reserved = (await count(true)) === 1;
		if (!reserved) throw new Error("Could not reserve the window");
		await ready();
		let total = 0;
		let done = 0;
		if (!installed && !downloaded) {
			await update.download(
				(event) => {
					if (event.event === "Started") total = event.data.contentLength ?? 0;
					else if (event.event === "Progress" && total > 0) {
						done += event.data.chunkLength;
						const percent = Math.min(100, Math.floor((done / total) * 100));
						if (state.phase === "installing" && state.percent !== percent)
							set({ phase: "installing", version, percent });
					}
				},
				{ timeout: 5 * 60_000 },
			);
			downloaded = true;
		}
		if (!installed) {
			// The Windows installer can end the process before it returns.
			await ready();
			downloaded = false;
			await update.install();
			installed = true;
			const progress = getUpdateState();
			set({
				phase: "installing",
				version,
				percent: progress.phase === "installing" ? progress.percent : null,
				restarting: true,
			});
		}
		await ready();
		await relaunch();
		// Still here: the new version runs at the next start.
		releaseUpdate();
		finished = true;
	} catch {
		// Offer Retry only after a new attempt can reserve this window.
	} finally {
		if (reserved) await count(false).catch(() => 0);
		if (finished) set({ phase: "idle" });
		else if (installed) set({ phase: "restart-failed", version });
		else set({ phase: "install-failed", version });
	}
}

/** "Not now": this version is not offered again, only the next one. It
 * stays to be had in Settings. */
export function putOffUpdate() {
	if (state.phase !== "available") return dismissUpdate();
	const { version, notes } = state;
	void putOff.load();
	putOff.edit(() => version);
	set({ phase: "available", version, notes, later: true });
}

/** The version found is let go of; the next check finds it again. */
export function dismissUpdate() {
	if (state.phase === "installing") return;
	releaseUpdate();
	set({ phase: "idle" });
}
