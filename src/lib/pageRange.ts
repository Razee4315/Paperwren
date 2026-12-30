/** Kept small so typing a page selection never loads the PDF engine. */
export function plainDigits(text: string): string {
	return text
		.replace(/[٠-٩]/g, (d) => String(d.charCodeAt(0) - 0x660))
		.replace(/[۰-۹]/g, (d) => String(d.charCodeAt(0) - 0x6f0));
}

/** Zero-based, in the order typed, including deliberate repeats. Bind a
 * dash to its endpoints before treating whitespace as a list separator. */
export function parsePages(text: string, count: number): number[] | null {
	if (!Number.isSafeInteger(count) || count < 1) return null;
	const plain = plainDigits(text)
		.trim()
		.replace(/\s+/g, " ")
		.replace(/[،؛;]/g, ",")
		.replace(/ ?[-–] ?/g, "-");
	const out: number[] = [];
	for (const part of plain.split(/ ?, ?| /)) {
		const match = /^(\d*)(?:-(\d*))?$/.exec(part);
		if (!match || (!match[1] && !match[2])) return null;
		const from = Number(match[1] || 1);
		const to = match[2] === undefined ? from : Number(match[2] || count);
		if (from < 1 || to < 1 || from > count || to > count) return null;
		// Reject an impossible array length before expanding an open range.
		if (Math.abs(to - from) >= 0xffffffff - out.length) return null;
		const step = from <= to ? 1 : -1;
		for (let page = from; page !== to + step; page += step) out.push(page - 1);
	}
	return out.length ? out : null;
}
