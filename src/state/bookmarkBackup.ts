import {
	type CarriedBookmarks,
	bringBookmarks,
	carryBookmarks,
	claimBookmarks,
} from "@/lib/bookmarkBackup";
import type { Bookmarks } from "@/lib/bookmarks";
import type { RecentEntry } from "@/lib/types";
import { useEffect, useSyncExternalStore } from "react";
import { book } from "./bookmarks";

/** Every bookmark as a backup carries it. Rejects when they could not be
 * read: a backup must not leave them out without a word. */
export async function bookmarksForBackup(
	recents: RecentEntry[],
): Promise<CarriedBookmarks[]> {
	await book.load();
	if (!book.ready.get() || !(await book.flush()))
		throw new Error("Bookmarks not read");
	return carryBookmarks(book.value.get(), recents);
}

/** Put a backup's bookmarks with the ones here. Returns how many were
 * added. */
export async function bringBack(
	carried: unknown,
	recents: RecentEntry[],
): Promise<number> {
	const count = (all: Bookmarks) =>
		Object.values(all).reduce((sum, list) => sum + list.length, 0);
	let added = 0;
	await book.commit((all) => {
		const next = bringBookmarks(all, carried, recents);
		added = count(next) - count(all);
		return next;
	});
	return added;
}

/** The document on show takes the bookmarks a backup left for a file of
 * its name and size (`waiting`, lib/bookmarkBackup's waitingKey). */
export function useWaitingBookmarks(file: string | null, waiting?: string) {
	const there = useSyncExternalStore(
		book.value.subscribe,
		() => !!file && !!waiting && !!book.value.get()[waiting],
	);
	useEffect(() => {
		if (there && file && waiting)
			book.edit((all) => claimBookmarks(all, file, waiting));
	}, [there, file, waiting]);
}
