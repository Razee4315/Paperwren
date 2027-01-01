/**
 * The webview enlarged as a whole, for Settings, Text size, as by the
 * display scale of the system: every length on the page, a pointer's
 * place and a page's own measure stay in one unit. So a mark still lands
 * where it was put, and a layout short of room moves over as in a
 * narrower window. A document at a set zoom grows with the rest; one
 * that fills the width still fills it.
 */

import { isLinux, sharesFrame } from "./env";
import { afterQuiet } from "./settle";
import type { TextSize } from "./types";

export const TEXT_SIZES: Record<TextSize, number> = {
	normal: 1,
	large: 1.15,
	larger: 1.3,
};
/** The narrowest the page is made by this, in its own pixels: a small
 * window keeps its buttons rather than larger ones it has no room for. */
const LEAST_WIDTH = 360;

/** The size asked for, or the next one down that a window this wide (in
 * pixels of the normal size) has room for. */
export function sizeFor(wanted: number, width: number): number {
	const room = width / LEAST_WIDTH;
	return Object.values(TEXT_SIZES)
		.filter((size) => size === 1 || (size <= wanted && size <= room))
		.reduce((a, b) => Math.max(a, b));
}

let wanted = 1;
/** What the webview has now. */
let applied = 1;
let changes: Promise<void> = Promise.resolve();
let following = false;

const redraws = new Set<() => void>();

/** Hear when the page has more or fewer screen pixels than before: what
 * is drawn for the old number (a PDF's pages) looks soft until it is
 * drawn again. By the text size, or a window moved to another screen. */
export function onSharpness(redraw: () => void): () => void {
	let query: MediaQueryList | undefined;
	const follow = () => {
		query = window.matchMedia?.(`(resolution: ${window.devicePixelRatio}dppx)`);
		query?.addEventListener?.("change", changed);
	};
	const changed = () => {
		query?.removeEventListener?.("change", changed);
		follow();
		redraw();
	};
	follow();
	redraws.add(redraw);
	return () => {
		redraws.delete(redraw);
		query?.removeEventListener?.("change", changed);
	};
}

const webKit = sharesFrame || isLinux;

/**
 * WebKit (a Mac, Linux) leaves `devicePixelRatio` as it is when the page
 * is enlarged, and a PDF page drawn by it would look soft. It is made to
 * say what there really is, as Chromium's does.
 */
function sharpen() {
	if (!webKit) return;
	const own = Object.getOwnPropertyDescriptor(window, "devicePixelRatio");
	const read = own?.get;
	if (!read || !own.configurable) return;
	Object.defineProperty(window, "devicePixelRatio", {
		...own,
		get: () => read.call(window) * applied,
	});
}

function change() {
	changes = changes.then(async () => {
		const next = sizeFor(wanted, window.innerWidth * applied);
		if (next === applied) return;
		const { getCurrentWebview } = await import("@tauri-apps/api/webview");
		await getCurrentWebview().setZoom(next);
		applied = next;
		// Chromium tells them itself, as it does for another screen.
		if (webKit) for (const redraw of [...redraws]) redraw();
	});
	// An older system that cannot: everything stays at its normal size.
	changes = changes.catch(() => {});
	return changes;
}

/** Show the app at this size. Resolves once it does. */
export function enlarge(size: TextSize): Promise<void> {
	wanted = TEXT_SIZES[size];
	if (!following) {
		following = true;
		sharpen();
		// A window made narrower may have no room for it any more.
		window.addEventListener("resize", afterQuiet(change));
	}
	return change();
}
