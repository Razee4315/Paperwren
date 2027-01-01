/**
 * The size of Paperwren's own words and buttons, on a computer. A phone
 * has a text size of its own, which its webview already follows. What
 * changes it is fetched only by someone who chose one (webviewZoom.ts).
 */

import { isDesktop, isTauri } from "./env";
import type { TextSize } from "./types";

/** Where the size is also kept for the next start, which needs it before
 * the settings are read. */
const HINT_KEY = "paperwren.text-size-hint";

let changed = false;
async function apply(size: TextSize) {
	if (!isTauri || !isDesktop || (size === "normal" && !changed)) return;
	changed = true;
	await (await import("./webviewZoom")).enlarge(size);
}

/** Show the app at this size, now and from the next start on. */
export function setTextSize(size: TextSize) {
	try {
		if (size === "normal") localStorage.removeItem(HINT_KEY);
		else localStorage.setItem(HINT_KEY, size);
	} catch {
		// No storage: the next start opens at the normal size, then changes.
	}
	return apply(size);
}

/** The size last used, before anything is drawn. */
export async function startTextSize() {
	const hint = localStorage.getItem(HINT_KEY);
	if (hint === "large" || hint === "larger") await apply(hint);
}
