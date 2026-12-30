/**
 * The pictures of a folder browsed in the app, kept for this run: a
 * picture opened from one can step to the next, on a phone too (where
 * the system hands the app one file, not the folder around it).
 */

import { formatFromName } from "./formats";
import type { OpenRequest } from "./types";

/** Each picture's listing, by its id. */
const around = new Map<string, OpenRequest[]>();
/** The listings kept, least lately used first: a run that browses many
 * folders keeps the last `KEPT` of them, not every one. */
const listings = new Set<OpenRequest[]>();
const KEPT = 20;
const folders = new WeakMap<OpenRequest[], string>();
const watchers = new Set<() => void>();

export function watchPictures(notify: () => void) {
	watchers.add(notify);
	return () => {
		watchers.delete(notify);
	};
}

const notifyPictures = () => {
	for (const notify of watchers) notify();
};

/** Preserve the order, search and type filter the reader saw. */
export function rememberPictures(list: OpenRequest[], folder: string) {
	const pictures = list.filter((r) => formatFromName(r.name) === "image");
	if (!pictures.length) return;
	folders.set(pictures, folder);
	for (const picture of pictures) around.set(picture.id, pictures);
	listings.add(pictures);
	for (const old of listings) {
		if (listings.size <= KEPT) break;
		listings.delete(old);
		// A picture listed again since keeps its newer listing.
		for (const picture of old)
			if (around.get(picture.id) === old) around.delete(picture.id);
	}
	notifyPictures();
}

/** A picked document can have its own grant as well as its folder's. */
export function pictureAlias(id: string, request: OpenRequest) {
	const list = around.get(id);
	const at = list?.findIndex((p) => p.id === id) ?? -1;
	if (!list || at < 0 || id === request.id) return;
	const folder = folders.get(list);
	if (folder === undefined) return;
	// Readers may already have this list in React state. Publish a new
	// snapshot instead of mutating it behind them.
	const next = list.slice();
	next[at] = request;
	folders.set(next, folder);
	listings.delete(list);
	listings.add(next);
	for (const [index, item] of list.entries()) {
		if (around.get(item.id) !== list) continue;
		around.delete(item.id);
		around.set(next[index].id, next);
	}
	notifyPictures();
}

export function forgetPictures(folder: string) {
	let changed = false;
	for (const list of listings) {
		if (folders.get(list) !== folder) continue;
		listings.delete(list);
		changed = true;
		for (const item of list)
			if (around.get(item.id) === list) around.delete(item.id);
	}
	if (changed) notifyPictures();
}

/** The pictures beside this one, itself included; empty when it was
 * not opened from a folder browsed in the app. */
export function picturesAround(id: string): OpenRequest[] {
	const list = around.get(id);
	if (!list) return [];
	// Used again: the last to be let go.
	listings.delete(list);
	listings.add(list);
	return list;
}
