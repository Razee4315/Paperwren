/**
 * The form fields of a PDF's page, as the reader sees them: enough to
 * offer filling the form in, and to start at the field that was tapped.
 * The fields themselves are filled in with Fill & sign.
 */

/** pdf.js's annotations, as far as they are read here. */
export interface PageNote {
	subtype?: string;
	fieldType?: string;
	fieldName?: string;
	rect: number[];
	readOnly?: boolean;
	hidden?: boolean;
	pushButton?: boolean;
}

/** A field a reader can answer: not locked, hidden or a plain button.
 * The same ones Fill & sign makes live. */
const answered = (note: PageNote) =>
	!!note.fieldType &&
	!!note.fieldName &&
	!note.readOnly &&
	!note.hidden &&
	!note.pushButton;

export const signatureField = (note: PageNote) => note.fieldType === "Sig";

/** Whether the page has something to fill in besides a signature. */
export const hasFieldsToFill = (notes: readonly PageNote[]) =>
	notes.some((note) => answered(note) && !signatureField(note));

/** The field at a point of the page (in the PDF's own units), `reach`
 * around it counted in: a finger is wider than a tick box. The nearest
 * wins, by its middle. */
export function fieldAt<T extends PageNote>(
	notes: readonly T[],
	x: number,
	y: number,
	reach: number,
): T | null {
	let best: T | null = null;
	let least = Number.POSITIVE_INFINITY;
	for (const note of notes) {
		if (!answered(note)) continue;
		const [a, b, c, d] = note.rect;
		const [x0, x1] = [Math.min(a, c), Math.max(a, c)];
		const [y0, y1] = [Math.min(b, d), Math.max(b, d)];
		if (x1 <= x0 || y1 <= y0) continue;
		// How far outside the box the point is, then how far off its middle.
		const out = Math.hypot(
			Math.max(x0 - x, 0, x - x1),
			Math.max(y0 - y, 0, y - y1),
		);
		if (out > reach) continue;
		const off = out * 1000 + Math.hypot(x - (x0 + x1) / 2, y - (y0 + y1) / 2);
		if (off < least) {
			least = off;
			best = note;
		}
	}
	return best;
}
