/**
 * Side by side (a desktop's wide window): two documents at once, one in
 * each half. Each viewer learns from PaneContext which half it fills;
 * the one the reader worked in last has the keyboard (its `active`), the
 * other is shown but hears no keys. SideBySide carries what the window
 * can do about it, for the file menu.
 */
import { createContext } from "react";
import type { Tab } from "../TabStrip";

/** The ids that tie a document's tab to the document it shows, so a
 * screen reader can go from one to the other. */
export const docTabId = (key: number) => `pw-tab-${key}`;
export const docPanelId = (key: number) => `pw-doc-${key}`;

export interface Pane {
	/** The key of the document's tab. */
	docKey: number;
	/** Whether the row of tabs is there: not for a document open alone. */
	inStrip: boolean;
	/** Shown: alone, or in a half beside another document. */
	visible: boolean;
	/** The half it fills, or null alone. */
	side: "left" | "right" | null;
	/** Where the halves meet, as a share of the window's width. */
	ratio: number;
	/** Too narrow a half for every button in its bar. */
	narrow: boolean;
	/** The reader turned to this half: it takes the keyboard. */
	onFocus?: () => void;
}

export const PaneContext = createContext<Pane | null>(null);

/** Whether a viewer is on show: the one with the keyboard, or the half
 * beside it. A tab behind another, or under Settings, is kept as it
 * is, laid out and drawn, so showing it again costs nothing. */
export function onShow(active: boolean, pane: Pane | null): boolean {
	return active || !!(pane?.side && pane.visible);
}

export interface SideBySide {
	/** Two documents are shown now. */
	on: boolean;
	/** The window is wide enough for two. */
	room: boolean;
	/** Other open documents, to show beside this one. */
	others: Tab[];
	/** Show `tab` beside the document on show. */
	beside: (tab: Tab) => void;
	/** Pick a file to open beside the document on show. */
	pickBeside: () => void;
	/** The halves change places. */
	swap: () => void;
	/** Back to one document at a time. */
	leave: () => void;
}

export const SideBySideContext = createContext<SideBySide | null>(null);

/** Where the halves may meet: each half at least this wide, in pixels. */
export const MIN_HALF = 380;
/** The narrowest window that shows two documents. */
export const SPLIT_ROOM = "(min-width: 900px)";

/** `ratio` kept so each half is at least MIN_HALF of `width`. */
export function clampRatio(ratio: number, width: number): number {
	if (width <= MIN_HALF * 2) return 0.5;
	const least = MIN_HALF / width;
	return Math.min(1 - least, Math.max(least, ratio));
}
