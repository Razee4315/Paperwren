/**
 * Arabic-Indic (U+0660-0669) and Extended Arabic-Indic (U+06F0-06F9)
 * digits as 0-9. An Urdu, Persian or Arabic keyboard types these, and
 * `Number("۳")` is NaN, so a page field read them as no number at all.
 */
export function westernDigits(text: string): string {
	return text
		.replace(/[٠-٩]/g, (d) => String(d.charCodeAt(0) - 0x660))
		.replace(/[۰-۹]/g, (d) => String(d.charCodeAt(0) - 0x6f0));
}

/** A whole page number from 1 to `pages` in what was typed, in any of
 * those digits; otherwise null. */
export function pageNumberIn(text: string, pages: number): number | null {
	const plain = westernDigits(text.trim());
	if (!/^\d+$/.test(plain)) return null;
	const n = Number(plain);
	return n >= 1 && n <= pages ? n : null;
}
