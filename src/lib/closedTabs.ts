import { sameReopen } from "./recents";
import { REOPEN_TAB_KEYS, comboOf, whoHas } from "./shortcuts";
import type { OpenRequest } from "./types";

/**
 * The tabs closed in this window, for Reopen closed tab: where each
 * document is and its place in the row. Kept in memory until the window
 * closes, never stored.
 *
 * A file from inside another document (an attachment, a file in a ZIP)
 * is not remembered: it was only ever held in memory, and that is let go
 * with its tab. A file with a password is, but not its password: it is
 * asked for again.
 */
export interface ClosedTab {
	request: OpenRequest;
	/** Its index in the row when it was closed. */
	at: number;
	/** It was on show, and not only waiting in the row. */
	seen: boolean;
}

const KEPT = 20;

/** Ctrl+Shift+T, unless the reader gave those keys to something else. */
export const asksReopen = (e: KeyboardEvent) =>
	comboOf(e) === REOPEN_TAB_KEYS && !whoHas(REOPEN_TAB_KEYS);

/** `list` with this tab as the one closed last. */
export function withClosed(
	list: readonly ClosedTab[],
	tab: ClosedTab,
): ClosedTab[] {
	const { reopen } = tab.request;
	if (reopen.kind === "memory") return [...list];
	return [
		...list.filter((one) => !sameReopen(one.request.reopen, reopen)),
		tab,
	].slice(-KEPT);
}

/** The tab closed last that `can` still be opened, and the rest without
 * it and without the newer ones that cannot. */
export function takeClosed(
	list: readonly ClosedTab[],
	can: (tab: ClosedTab) => boolean,
): { tab: ClosedTab; rest: ClosedTab[] } | null {
	for (let i = list.length - 1; i >= 0; i--)
		if (can(list[i])) return { tab: list[i], rest: list.slice(0, i) };
	return null;
}
