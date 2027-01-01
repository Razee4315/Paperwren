/**
 * Finding a thing by the words a person types for it: a recent file, a
 * file in a folder, a tool. One set of rules for all of them, as pure
 * functions, so "resume" finds "Résumé.pdf" wherever it is typed.
 */

/** Letters as they are compared: no case, no accents (a Mac keeps them
 * as letters of their own), no Arabic vowel marks, and one i for
 * Turkish's two. */
const plain = (text: string) =>
	text
		.toLowerCase()
		.normalize("NFKD")
		.replace(/\p{Mn}/gu, "")
		.replace(/ı/g, "i");

/** The words of a text: whatever is no letter or number parts them, as
 * the _ and - of a file's name do. */
export const wordsOf = (text: string) =>
	plain(text)
		.split(/[^\p{L}\p{N}\p{M}]+/u)
		.filter(Boolean);

/** Names as they are looked in, kept with their files: a folder's two
 * thousand are not taken apart again at every letter typed. */
const names = new WeakMap<object, string>();
function nameOf(one: { name: string }): string {
	let name = names.get(one);
	if (name === undefined) {
		name = wordsOf(one.name).join(" ");
		names.set(one, name);
	}
	return name;
}

/**
 * The files whose name has every word typed, in any order. Those with
 * the words just as they were typed come first; otherwise the list
 * keeps its order.
 */
export function findByName<T extends { name: string }>(
	list: T[],
	query: string,
): T[] {
	const typed = query.trim().toLowerCase();
	if (!typed) return list;
	const words = wordsOf(typed);
	// Only signs were typed: looked for as they are.
	if (!words.length)
		return list.filter((one) => one.name.toLowerCase().includes(typed));
	const phrase = words.join(" ");
	const exact: T[] = [];
	const others: T[] = [];
	for (const one of list) {
		const name = nameOf(one);
		if (name.includes(phrase)) exact.push(one);
		else if (words.every((word) => name.includes(word))) others.push(one);
	}
	return [...exact, ...others];
}
