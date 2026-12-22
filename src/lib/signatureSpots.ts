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
/** A label only where it is all that is said: "Signed: ____", and not
 * "signed copy". */
const ALONE = /^(sign|signed)\s*(:|$)/;
/** A line of a contents page: "4. Signatures ........ 5". */
const LEADER = /[.…·]{4,}\s*\d{1,4}$/;
/** What talks about signatures rather than asks for one. */
const NOT = /digital|electronic|verified|invalid|certificate/i;
/** A label is short. Longer, it is a sentence about signing. */
const MOST_LETTERS = 40;

export function asksForSignature(line: string): boolean {
	const text = line.trim().toLowerCase();
	if (!text || NOT.test(text) || LEADER.test(text)) return false;
	// The line to sign on is not words.
	if (text.replace(/[_.…]{4,}/g, "").length > MOST_LETTERS) return false;
	if (ALONE.test(text.replace(/[_.…]{4,}.*/, "").trim())) return true;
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

/** pdf.js's own numbers for what a page draws (its OPS), which do not
 * change: read here so that nothing of pdf.js is loaded for them. */
const OP = {
	save: 10,
	restore: 11,
	transform: 12,
	moveTo: 13,
	lineTo: 14,
	curveTo: 15,
	curveTo2: 16,
	curveTo3: 17,
	rectangle: 19,
	/** Stroked, filled, or both. */
	firstPaint: 20,
	lastPaint: 27,
	endPath: 28,
	formBegin: 74,
	formEnd: 75,
	constructPath: 91,
} as const;
/** How many numbers each part of a path takes. */
const TAKES: Record<number, number> = {
	[OP.moveTo]: 2,
	[OP.lineTo]: 2,
	[OP.curveTo]: 6,
	[OP.curveTo2]: 4,
	[OP.curveTo3]: 4,
	[OP.rectangle]: 4,
};
/** Shorter, it is a tick box's side or part of a letter. */
const LEAST_RULE = 50;

type Matrix = [number, number, number, number, number, number];
const times = (m: Matrix, n: Matrix): Matrix => [
	m[0] * n[0] + m[2] * n[1],
	m[1] * n[0] + m[3] * n[1],
	m[0] * n[2] + m[2] * n[3],
	m[1] * n[2] + m[3] * n[3],
	m[0] * n[4] + m[2] * n[5] + m[4],
	m[1] * n[4] + m[3] * n[5] + m[5],
];

/** The level lines a page draws, in its own points: rules, and the top
 * and bottom of boxes. `fnArray` and `argsArray` are what pdf.js reads
 * a page as. */
export function drawnRules(list: {
	fnArray: ArrayLike<number>;
	argsArray: ArrayLike<unknown>;
}): Array<{ x: number; y: number; width: number }> {
	const out: Array<{ x: number; y: number; width: number }> = [];
	let now: Matrix = [1, 0, 0, 1, 0, 0];
	const kept: Matrix[] = [];
	let path: typeof out = [];
	const line = (x0: number, y0: number, x1: number, y1: number) => {
		const [ax, ay] = [
			now[0] * x0 + now[2] * y0 + now[4],
			now[1] * x0 + now[3] * y0 + now[5],
		];
		const [bx, by] = [
			now[0] * x1 + now[2] * y1 + now[4],
			now[1] * x1 + now[3] * y1 + now[5],
		];
		if (Math.abs(ay - by) > 1 || Math.abs(bx - ax) < LEAST_RULE) return;
		path.push({
			x: Math.min(ax, bx),
			y: Math.min(ay, by),
			width: Math.abs(bx - ax),
		});
	};
	for (let i = 0; i < list.fnArray.length; i++) {
		const fn = list.fnArray[i];
		const args = list.argsArray[i] as unknown[] | null;
		if (fn === OP.save) kept.push(now);
		else if (fn === OP.restore || fn === OP.formEnd) now = kept.pop() ?? now;
		else if (fn === OP.transform) now = times(now, args as unknown as Matrix);
		else if (fn === OP.formBegin) {
			kept.push(now);
			if (Array.isArray(args?.[0])) now = times(now, args[0] as Matrix);
		} else if (fn === OP.constructPath) {
			const parts = args?.[0] as ArrayLike<number>;
			const at = args?.[1] as ArrayLike<number>;
			if (!parts?.length || !at) continue;
			let j = 0;
			let [x, y] = [0, 0];
			for (let k = 0; k < parts.length; k++) {
				const part = parts[k];
				const takes = TAKES[part] ?? 0;
				if (part === OP.rectangle) {
					const [rx, ry, w, h] = [at[j], at[j + 1], at[j + 2], at[j + 3]];
					line(rx, ry, rx + w, ry);
					if (Math.abs(h) > 3) line(rx, ry + h, rx + w, ry + h);
				} else if (takes) {
					const [nx, ny] = [at[j + takes - 2], at[j + takes - 1]];
					if (part === OP.lineTo) line(x, y, nx, ny);
					[x, y] = [nx, ny];
				}
				j += takes;
			}
		} else if (fn >= OP.firstPaint && fn <= OP.lastPaint) {
			out.push(...path);
			path = [];
		} else if (fn === OP.endPath) {
			// Only cut out with, not drawn.
			path = [];
		}
	}
	return out;
}

/** A line to write on, made of characters: "________" or "........". */
const RULE = /[_.…]{4,}/;

/** The places to sign on a page, from the top: on the line after a label
 * ("Signature: ______"), on the one just over it, or after the label
 * where nothing else is written. The line is one of characters, or one
 * of the page's `rules`. Only text that runs level. */
export function signatureLines(
	items: Piece[],
	pageWidth: number,
	rules: SignLine[] = [],
): SignLine[] {
	// Across the whole page it parts the page, and is not for signing.
	const short = rules.filter((r) => (r.width ?? 0) <= pageWidth * 0.65);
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
	/** Labels with no line, only room after them. */
	const bare: SignLine[] = [];
	for (const label of level) {
		if (!asksForSignature(label.str)) continue;
		const end = label.x + label.width;
		const beside = level
			.filter((p) => Math.abs(p.y - label.y) < 4 && p.x >= end - 2)
			.sort((one, two) => one.x - two.x)[0];
		// In pieces, a contents page's line says so only as a whole.
		const row = level
			.filter((p) => Math.abs(p.y - label.y) < 2 && p.x >= label.x)
			.sort((one, two) => one.x - two.x)
			.map((p) => p.str)
			.join("")
			.trim();
		if (LEADER.test(row)) continue;
		const over = level.find(
			(p) =>
				p.y > label.y &&
				p.y - label.y < 30 &&
				p.x < end &&
				p.x + p.width > label.x &&
				RULE.test(p.str),
		);
		const spans = (r: SignLine) => r.x < end && r.x + (r.width ?? 0) > label.x;
		/** The drawn line it stands before. */
		const ruleBeside = short
			.filter(
				(r) =>
					Math.abs(r.y - label.y) < 9 &&
					r.x + (r.width ?? 0) > end + LEAST_RULE &&
					r.x + (r.width ?? 0) * 0.5 > end,
			)
			.sort((one, two) => one.x - two.x)[0];
		// With a line under it too it is in a box, and the line over it is
		// the box's: not one to sign on.
		const boxed = rules.some(
			(r) => spans(r) && r.y < label.y && label.y - r.y < 26,
		);
		const ruleOver =
			!boxed &&
			short
				.filter((r) => spans(r) && r.y > label.y && r.y - label.y < 30)
				.sort((one, two) => one.y - two.y)[0];
		const found =
			ruled(label) ??
			(beside && ruled(beside)) ??
			(over && ruled(over)) ??
			(ruleBeside && {
				...ruleBeside,
				x: Math.max(end + 4, ruleBeside.x),
				width:
					ruleBeside.x +
					(ruleBeside.width ?? 0) -
					Math.max(end + 4, ruleBeside.x),
			}) ??
			(ruleOver || null);
		if (found) out.push(found);
		else if ((beside?.x ?? pageWidth * 0.95) - end > pageWidth * 0.2)
			bare.push({ x: end + 6, y: label.y, width: null });
	}
	// "Signatures" with nothing after it is a heading where there are lines.
	return (out.length ? out : bare).sort((one, two) => two.y - one.y);
}
