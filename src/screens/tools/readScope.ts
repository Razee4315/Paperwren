/** Native text works in any language. OCR belongs to the selected
 * languages. Neither belongs in an export outside the requested pages. */
export function readsInScope<T extends { own: boolean }>(
	cache: Record<number, T>,
	pages: number[],
	sameLanguage: boolean,
) {
	const reads: Record<number, T> = {};
	for (const page of pages) {
		const read = cache[page];
		if (read && (read.own || sameLanguage)) reads[page] = read;
	}
	return reads;
}

export function switchReadLanguage<T extends { own: boolean }>(
	current: Record<number, T>,
	previous?: Record<number, T>,
) {
	const merged: Record<number, T> = { ...previous };
	for (const [page, read] of Object.entries(current)) {
		if (read.own) merged[Number(page)] = read;
	}
	return merged;
}
