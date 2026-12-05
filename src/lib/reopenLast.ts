import type { RecentEntry } from "@/lib/types";

/** What "Reopen last document" does at start. */
export type ReopenChoice =
	| { kind: "none" }
	| { kind: "open"; entry: RecentEntry }
	/** The page died the last time the app ran, maybe on this very
	 * document: it stays closed this once, and the reader is told. */
	| { kind: "skip"; entry: RecentEntry };

/** The Android shell's answer: the page died the last time the app ran.
 * It answers true once. A shell without the call, or a computer, says
 * no. */
export function restartedAfterCrash(): boolean {
	try {
		return window.__paperwrenAndroidExtras?.restartedAfterCrash?.() === true;
	} catch {
		return false;
	}
}

/** Choose what to reopen. `crashed` is asked only when there is a
 * document to reopen, so the shell's one-time answer is not spent on a
 * start that would not have reopened anything. */
export function chooseReopen(input: {
	/** A document is open already. */
	busy: boolean;
	/** Another app is handing a document over. */
	arriving: boolean;
	recents: readonly RecentEntry[];
	crashed: () => boolean;
}): ReopenChoice {
	if (input.busy || input.arriving) return { kind: "none" };
	let last: RecentEntry | undefined;
	for (const entry of input.recents) {
		if (entry.unavailable) continue;
		if (!last || entry.openedAt > last.openedAt) last = entry;
	}
	if (!last) return { kind: "none" };
	return input.crashed()
		? { kind: "skip", entry: last }
		: { kind: "open", entry: last };
}
