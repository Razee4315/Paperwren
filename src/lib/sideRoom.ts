/**
 * Room for a panel beside the document on a screen that is touched: a
 * tablet held sideways, a large phone unfolded. Asked of the window as it
 * is now, not of the device: a tablet turned upright, an app given half
 * the screen or a phone folded up changes while a document is open.
 *
 * 960px leaves a page 644px or more beside the panel. A phone held
 * sideways can be as wide, but it is short: its height is for the page.
 */
import { useSyncExternalStore } from "react";
import { isDesktop } from "./env";

const WIDE = "(min-width: 960px)";
const TALL = "(min-height: 501px)";

/** A computer always has the panel, however narrow its window. */
const touched = typeof window !== "undefined" && !isDesktop;
const ask = (query: string) => (touched && window.matchMedia?.(query)) || null;
const wide = ask(WIDE);
const tall = ask(TALL);

const TYPED_IN = "input, textarea, [contenteditable]";

let room = !!(wide?.matches && tall?.matches);
const watchers = new Set<() => void>();
function measure() {
	// The on-screen keyboard takes height, never width. It is often the
	// panel's own field that called it up (a note on a highlight), and
	// closing the panel would take that field away from under the finger.
	const keyboard = room && !!document.activeElement?.matches(TYPED_IN);
	const now = !!wide?.matches && (!!tall?.matches || keyboard);
	if (now === room) return;
	room = now;
	for (const then of watchers) then();
}
wide?.addEventListener?.("change", measure);
tall?.addEventListener?.("change", measure);

/** Whether a touch screen has that room now. */
export const hasSideRoom = () => room;

/** Whether the document has a panel beside it here: on a computer, and
 * on a touch screen with the room. Kept up as the window changes. */
export function useSidePanel(): boolean {
	return useSyncExternalStore(watch, here);
}
const here = () => isDesktop || room;
function watch(then: () => void) {
	watchers.add(then);
	return () => {
		watchers.delete(then);
	};
}
