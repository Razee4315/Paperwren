/**
 * A spreadsheet's plain date has no order of its own: Excel stores "the
 * short date" and shows it the way the computer's region writes one, so
 * the same cell is 3/5/2026 in America and 05/03/2026 in Britain. This
 * works out the reader's way, as a number format. Dates whose format the
 * author chose (dd.mm.yyyy) never come here.
 */

import { locale } from "./i18n";

/**
 * Whose way of writing dates to follow.
 *
 * In English, the system's: British and American English differ by the
 * very order that matters. In another language, the system's own variety
 * of it (Canadian French), and else the language itself. Someone who
 * turned the app to French on an English computer reads dates the French
 * way, and every other date in the app is written so already. What the
 * computer says is then the weaker sign: an English (United States)
 * Windows is used all over the world.
 */
function readerLocale(): string | undefined {
	const chosen = locale();
	const system = navigator.languages?.length
		? navigator.languages
		: [navigator.language];
	if (!chosen) return system[0];
	return system.find((tag) => tag?.split("-", 1)[0] === chosen) ?? chosen;
}

/** The reader's short date as a number format ("dd/mm/yyyy"), always
 * with the whole year: a two-digit one can pass for a day. */
export function shortDateFormat(
	region: string | undefined = readerLocale(),
): string {
	try {
		const parts = new Intl.DateTimeFormat(region, {
			dateStyle: "short",
			calendar: "gregory",
			numberingSystem: "latn",
			timeZone: "UTC",
		}).formatToParts(Date.UTC(2026, 2, 5));
		const format = parts
			.map(({ type, value }) => {
				if (type === "year") return "yyyy";
				if (type === "month") return value.length > 1 ? "mm" : "m";
				if (type === "day") return value.length > 1 ? "dd" : "d";
				// (Arabic puts a direction mark by each stroke: not for a cell.)
				const text = value.replace(/[\u061c\u200e\u200f"]/g, "");
				return text && `"${text}"`;
			})
			.join("");
		if (/y/.test(format) && /m/.test(format) && /d/.test(format)) return format;
	} catch {
		// An engine without these options: the one order nobody misreads.
	}
	return "yyyy-mm-dd";
}
