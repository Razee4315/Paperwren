/**
 * The looks of Excel's own table styles. A workbook names one ("Table
 * Style Medium 2") and its colours are Excel's to know: each is one
 * theme colour in a few tints, and the sixty of them are nine patterns.
 */

import type { CellStyle } from "./sheetStyles";

/** What a table gives the cells of one of its parts. */
export type PartLook = Pick<
	CellStyle,
	"fill" | "color" | "bold" | "italic" | "underline" | "strike" | "border"
>;

export interface TableLook {
	/** Every cell. */
	whole: PartLook;
	header: PartLook;
	total: PartLook;
	/** Every other row (and column) from the first on. */
	stripe: PartLook;
	columnStripe: PartLook;
	first: PartLook;
	last: PartLook;
}

/** A theme colour by its place (0 and 1 are paper and ink, 4 to 9 the
 * accents), lighter or darker by a tint. */
export type Shade = (theme: number, tint?: number) => string;

const thin = (color: string) => `1px solid ${color}`;
const grid = (color: string) => ({ r: thin(color), b: thin(color) });

/** One of Excel's own styles, or null for a name that is not. */
export function builtInLook(name: string, shade: Shade): TableLook | null {
	const m = /^TableStyle(Light|Medium|Dark)(\d{1,2})$/.exec(name);
	const n = Number(m?.[2]);
	const many = m?.[1] === "Light" ? 21 : m?.[1] === "Medium" ? 28 : 11;
	if (!m || n < 1 || n > many) return null;
	const family = Math.floor((n - 1) / 7);
	const paper = shade(0);
	const ink = shade(1);
	// The first of every seven is in black and grey, the rest in accents.
	const hue = (n - 1) % 7 === 0 ? 1 : 3 + ((n - 1) % 7);
	const grey = hue === 1;
	const strong = shade(hue);
	const pale = grey ? shade(0, -0.15) : shade(hue, 0.8);
	const mid = grey ? shade(0, -0.35) : shade(hue, 0.6);
	const line = grey ? ink : shade(hue, 0.4);
	const bold: PartLook = { bold: true };
	const solid: PartLook = { fill: strong, color: paper, bold: true };
	const sum: PartLook = {
		bold: true,
		border: { t: `2px solid ${strong}` },
	};
	const look = (parts: Partial<TableLook>): TableLook => ({
		whole: {},
		header: bold,
		total: bold,
		stripe: {},
		columnStripe: parts.stripe ?? {},
		first: bold,
		last: bold,
		...parts,
	});
	if (m[1] === "Light") {
		const text = grey ? undefined : shade(hue, -0.25);
		if (family === 0)
			return look({
				whole: { color: text },
				header: { bold: true, color: text, border: { b: thin(strong) } },
				total: { bold: true, color: text, border: { t: thin(strong) } },
				stripe: { fill: pale, color: text },
			});
		if (family === 1)
			return look({
				whole: { border: { b: thin(strong) } },
				header: solid,
				total: sum,
			});
		return look({
			whole: { border: grid(strong) },
			header: {
				bold: true,
				border: { ...grid(strong), b: `2px solid ${strong}` },
			},
			total: sum,
			stripe: { fill: pale },
		});
	}
	if (m[1] === "Medium") {
		if (family === 0)
			return look({
				whole: { border: { b: thin(line) } },
				header: solid,
				total: sum,
				stripe: { fill: pale },
			});
		if (family === 1)
			return look({
				whole: { fill: pale, border: grid(paper) },
				header: solid,
				total: solid,
				stripe: { fill: mid },
				first: solid,
				last: solid,
			});
		if (family === 2)
			return look({
				header: solid,
				total: { bold: true, border: { t: `2px solid ${ink}` } },
				stripe: { fill: shade(0, -0.15) },
				first: solid,
				last: solid,
			});
		return look({
			whole: { fill: pale, border: grid(line) },
			total: { bold: true, border: { t: `2px solid ${strong}` } },
			stripe: { fill: mid },
		});
	}
	const dark: PartLook = { fill: ink, color: paper, bold: true };
	if (family === 0)
		return look({
			whole: { fill: grey ? shade(1, 0.45) : strong, color: paper },
			header: dark,
			total: {
				...dark,
				fill: grey ? shade(1, 0.15) : shade(hue, -0.5),
				border: { t: `2px solid ${paper}` },
			},
			stripe: { fill: grey ? shade(1, 0.25) : shade(hue, -0.25) },
			first: { ...dark, fill: grey ? shade(1, 0.25) : shade(hue, -0.25) },
			last: { ...dark, fill: grey ? shade(1, 0.25) : shade(hue, -0.25) },
		});
	// Dark 9 to 11 set one accent's heading over the next one's rows.
	const own = n === 8 ? 1 : 4 + (n - 9) * 2;
	return look({
		whole: { fill: n === 8 ? shade(0, -0.15) : shade(own, 0.8) },
		header: { fill: shade(n === 8 ? 1 : own + 1), color: paper, bold: true },
		total: { bold: true, border: { t: `2px solid ${ink}` } },
		stripe: { fill: n === 8 ? shade(0, -0.35) : shade(own, 0.6) },
	});
}
