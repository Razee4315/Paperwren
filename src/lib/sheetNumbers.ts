/**
 * Numbers that are only text. A CSV file (or a bank's web page named
 * .xls) has no number cells, and how a number is written in it depends
 * on where it was made: "1.234,50" in Germany is "1,234.50" in England.
 * Read the wrong way a sum is wrong a thousandfold, so the decimal mark
 * is worked out from the file itself, and a number that could be either
 * is said to be unclear instead of being guessed.
 */

import { westernDigits } from "./digits";

export type DecimalMark = "." | ",";

const DIGIT = "\\d٠-٩۰-۹";
/** What parts thousands besides the two marks: spaces, as in France and
 * Russia, and the Swiss apostrophe. */
const GAP = " \\u00a0\\u2009\\u202f'’";
const MONEY = "(?:[A-Z]{0,2}\\p{Sc}|CHF|EUR|USD|GBP|TL|kr\\.?|zł|Kč|Ft|Rs\\.?)";
const SIGN = "[-+\\u2212\\u2013]";
const S = "[ \\u00a0\\u202f]?";

/** Looks like a number, as a person would type one (right-aligned):
 * with a sign, a currency or a percent sign on either side. */
export const NUMERIC = new RegExp(
	`^\\(?${S}(${SIGN}${S}(?:[%٪]|${MONEY})?|(?:[%٪]|${MONEY})?${S}${SIGN}?)${S}([${DIGIT}]{1,3}(?:[${GAP}][${DIGIT}]{3})+(?:[.,٫][${DIGIT}]*)?|[${DIGIT}.,٫٬]+)${S}([%٪]?)${S}${MONEY}?${S}([-\\u2212]?)\\)?$`,
	"u",
);
/** Longer than any number a person writes. */
const MAX_TEXT = 48;

const other = (mark: DecimalMark): DecimalMark => (mark === "." ? "," : ".");
const grouped: Record<DecimalMark, RegExp> = {
	".": /^\d{1,3}(?:\.\d{3})+$/,
	// India counts 12,34,567.
	",": /^\d{1,3}(?:,\d{2,3})*,\d{3}$/,
};

/** What a number's own marks say: nothing (a whole number), one reading
 * for sure, thousands for sure, or that it could be read two ways
 * ("1,234"). Null when it is no number: a date, a version, an address. */
type Shape =
	| { says: "nothing" }
	| { says: "decimal" | "thousands" | "either"; mark: DecimalMark };

function shapeOf(body: string): Shape | null {
	const last = Math.max(body.lastIndexOf("."), body.lastIndexOf(","));
	if (last < 0) return { says: "nothing" };
	const mark = body[last] as DecimalMark;
	const before = body.slice(0, last);
	const after = body.slice(last + 1);
	if (before.includes(other(mark)))
		return grouped[other(mark)].test(before) ? { says: "decimal", mark } : null;
	if (before.includes(mark))
		return grouped[mark].test(body) ? { says: "thousands", mark } : null;
	if (!after) return before ? { says: "nothing" } : null;
	return after.length === 3 && /^[1-9]\d{0,2}$/.test(before)
		? { says: "either", mark }
		: { says: "decimal", mark };
}

interface Parts {
	body: string;
	/** Thousands parted by spaces or apostrophes: what mark there is can
	 * only be the decimal one. */
	gaps: boolean;
	negative: boolean;
	percent: boolean;
}

function partsOf(value: string): Parts | null {
	if (value.length > MAX_TEXT) return null;
	const m = NUMERIC.exec(value);
	if (!m) return null;
	let body = m[2];
	let gaps = false;
	if (!/^[\d.,]+$/.test(body)) {
		// Arabic has marks of its own, which can be read one way only.
		const own = /[٫٬]/.test(body);
		const plain = westernDigits(body).replace(/٫/g, ".").replace(/٬/g, "");
		body = plain.replace(own ? /[^\d.]/g : /[^\d.,]/g, "");
		gaps = own || body.length !== plain.length;
	}
	return {
		body,
		gaps,
		negative: /[-\u2212\u2013]/.test(m[1]) || !!m[4] || value[0] === "(",
		percent: !!m[3] || /[%٪]/.test(m[1]),
	};
}

/**
 * A shown value as a number: null when it is not one, "unclear" when it
 * can be read two ways and nothing says which. `mark` is the decimal
 * mark of the column it stands in, where that is known.
 */
export function readNumber(
	value: string,
	mark?: DecimalMark,
): number | null | "unclear" {
	const parts = partsOf(value);
	if (!parts) return null;
	const shape = shapeOf(parts.body);
	if (!shape) return null;
	let decimal: DecimalMark = ".";
	if (shape.says === "decimal") decimal = shape.mark;
	else if (shape.says === "thousands") {
		// "10.100.200.255" is an address, unless points part thousands here.
		if (shape.mark === "." && mark !== ",") return null;
		decimal = other(shape.mark);
	} else if (shape.says === "either") {
		if (parts.gaps) decimal = shape.mark;
		else if (mark) decimal = mark;
		else return "unclear";
	}
	const n = Number(
		parts.body.split(other(decimal)).join("").replace(decimal, "."),
	);
	if (!Number.isFinite(n)) return null;
	return (parts.negative ? -n : n) / (parts.percent ? 100 : 1);
}

/** A network address, whose parts can look like thousands. */
const ADDRESS = /^(?:(?:0|[1-9]\d{0,2})\.){3}(?:0|[1-9]\d{0,2})$/;
/** Enough numbers to know a column by; the rest need not be read. */
const SETTLED = 500;
/** One odd value does not put a whole column in doubt. */
const CLEAR = 10;

/**
 * The decimal mark of each column of a text file, undefined where
 * nothing tells. A column's own numbers come first ("12,50"), then what
 * the other columns agree on, then how the file parts its columns: a
 * program writes semicolons because its commas are in the numbers.
 */
export function decimalMarks(
	cells: Iterable<[number, number, { value: string }]>,
	cols: number,
	separator?: string,
): Array<DecimalMark | undefined> {
	const votes = Array.from({ length: cols }, () => ({
		".": 0,
		",": 0,
		/** Points between thousands: also how an address looks. */
		points: 0,
		broken: false,
		settled: false,
	}));
	for (const [, c, { value }] of cells) {
		const vote = votes[c];
		if (!vote || vote.settled || value.length > MAX_TEXT) continue;
		if (!value.includes(".") && !value.includes(",")) continue;
		const parts = partsOf(value);
		if (!parts) continue;
		const shape = ADDRESS.test(parts.body) ? null : shapeOf(parts.body);
		if (!shape) vote.broken = true;
		else if (shape.says === "thousands" && shape.mark === ".") vote.points++;
		else if (shape.says === "thousands") vote["."]++;
		else if (
			// (A whole part such as "05" is a day or an hour, not a number.)
			(shape.says === "decimal" && !/^0\d/.test(parts.body)) ||
			(shape.says === "either" && parts.gaps)
		)
			vote[shape.mark]++;
		vote.settled =
			vote["."] > SETTLED ? !vote[","] : vote[","] > SETTLED && !vote["."];
	}
	const own = votes.map((vote): DecimalMark | undefined => {
		const point = vote["."];
		// Dates and addresses among them: these are not thousands.
		const comma = vote[","] + (vote.broken ? 0 : vote.points);
		if (point && point >= comma * CLEAR) return ".";
		if (comma && comma >= point * CLEAR) return ",";
		return undefined;
	});
	const said = new Set(own.filter(Boolean));
	const file =
		said.size === 1
			? [...said][0]
			: separator === ";"
				? ","
				: separator === ","
					? "."
					: undefined;
	return own.map((mark) => mark ?? file);
}
