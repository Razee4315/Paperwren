/** `list` with the item of `key` moved to index `to` (kept in range). */
export function moveTab<T extends { key: number }>(
	list: T[],
	key: number,
	to: number,
): T[] {
	const from = list.findIndex((item) => item.key === key);
	if (from < 0) return list;
	const at = Math.max(0, Math.min(list.length - 1, to));
	if (at === from) return list;
	const next = list.slice();
	const [item] = next.splice(from, 1);
	next.splice(at, 0, item);
	return next;
}

/** Translate a physical arrow direction to an index in the tab row. */
export function tabStep(
	index: number,
	side: "left" | "right",
	rtl: boolean,
): number {
	return index + ((side === "left") === rtl ? 1 : -1);
}
