import { storeIsShared } from "@/lib/storeSync";
import { createStoredValue } from "@/lib/storedValue";
import { useEffect, useSyncExternalStore } from "react";

/** How a list of files is ordered: the newest first (opened last, or in a
 * folder changed last), by name, or the largest first. */
export type Sort = "newest" | "name" | "size";
/** Recent files and folders each keep their own. */
type Sorts = Record<"recent" | "folder", Sort>;

const sortOf = (value: unknown): Sort =>
	value === "name" || value === "size" ? value : "newest";

/** Kept from one start to the next. */
const sorts = createStoredValue<Sorts>({
	key: "sorts_v1",
	initial: { recent: "newest", folder: "newest" },
	normalize: (stored) => {
		const raw = (stored ?? {}) as Partial<Sorts>;
		return { recent: sortOf(raw.recent), folder: sortOf(raw.folder) };
	},
	shared: storeIsShared,
});

export function useSort(list: keyof Sorts): Sort {
	useEffect(() => {
		void sorts.load();
	}, []);
	return useSyncExternalStore(
		sorts.value.subscribe,
		() => sorts.value.get()[list],
	);
}

export const setSort = (list: keyof Sorts, sort: Sort) =>
	sorts.edit((all) => ({ ...all, [list]: sort }));
