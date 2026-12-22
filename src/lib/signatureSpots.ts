/**
 * Whether a page looks like it wants signing. A suggestion, never a
 * promise: a page with a signature field, or a short line of text that
 * says so ("Signature:", "Firma", "دستخط").
 */

const WORDS = new Set([
	"signature",
	"signatures",
	"signatory",
	"signataire",
	"firma",
	"firmado",
	"assinatura",
	"assinado",
	"подпись",
	"توقيع",
	"دستخط",
	"हस्ताक्षर",
]);
const JOINED = ["sign here", "signed by", "firma aquí", "signé par"];
/** Scripts written without spaces. */
const PARTS = ["签名", "签字", "署名"];
/** What talks about signatures rather than asks for one. */
const NOT = /digital|electronic|verified|invalid|certificate/i;
/** A label is short. Longer, it is a sentence about signing. */
const MOST_LETTERS = 40;

export function asksForSignature(line: string): boolean {
	const text = line.trim().toLowerCase();
	if (!text || NOT.test(text)) return false;
	// The line to sign on is not words.
	if (text.replace(/[_.…]{4,}/g, "").length > MOST_LETTERS) return false;
	if (PARTS.some((part) => text.includes(part))) return true;
	if (JOINED.some((part) => text.includes(part))) return true;
	return text.split(/[^\p{L}\p{M}]+/u).some((word) => WORDS.has(word));
}

/** True when any of a page's lines of text asks for a signature. */
export function pageAsksForSignature(items: Array<{ str?: string }>): boolean {
	return items.some((item) => asksForSignature(item.str ?? ""));
}

/** A piece of a page's text, as pdf.js reads it. */
interface Piece {
	str?: string;
	width?: number;
	transform?: number[];
}
/** Where a signature goes, in the page's own points: from `x`, on the
 * line at `y`, as wide as the line drawn for it if there is one. */
export interface SignLine {
	x: number;
	y: number;
	width: number | null;
}

/** A line to write on, made of characters: "________" or "........". */
const RULE = /[_.…]{4,}/;

/** The places to sign on a page, from the top: on the line after a label
 * ("Signature: ______"), on the one just over it, or after the label
 * where nothing else is written. Only text that runs level. */
export function signatureLines(items: Piece[], pageWidth: number): SignLine[] {
	const level = items.flatMap((item) => {
		const [a, b, , , x, y] = item.transform ?? [];
		const str = item.str ?? "";
		return str.trim() && b === 0 && a > 0 && y !== undefined
			? [{ str, x, y, width: item.width ?? 0 }]
			: [];
	});
	const ruled = (piece: (typeof level)[number]): SignLine | null => {
		const run = RULE.exec(piece.str);
		if (!run) return null;
		const each = piece.width / piece.str.length;
		// Letters are of many widths, a rule's are all one: from its end.
		const after = piece.str.length - run.index - run[0].length;
		const width = Math.min(piece.width, run[0].length * each);
		return {
			x: piece.x + piece.width - after * each - width,
			y: piece.y,
			width,
		};
	};
	const out: SignLine[] = [];
	for (const label of level) {
		if (!asksForSignature(label.str)) continue;
		const end = label.x + label.width;
		const beside = level
			.filter((p) => Math.abs(p.y - label.y) < 4 && p.x >= end - 2)
			.sort((one, two) => one.x - two.x)[0];
		const over = level.find(
			(p) =>
				p.y > label.y &&
				p.y - label.y < 30 &&
				p.x < end &&
				p.x + p.width > label.x &&
				RULE.test(p.str),
		);
		const found =
			ruled(label) ??
			(beside && ruled(beside)) ??
			(over && ruled(over)) ??
			((beside?.x ?? pageWidth * 0.95) - end > pageWidth * 0.2
				? { x: end + 6, y: label.y, width: null }
				: null);
		if (found) out.push(found);
	}
	return out.sort((one, two) => two.y - one.y);
}
