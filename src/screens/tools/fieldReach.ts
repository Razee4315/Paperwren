/** Where a field sits on its page: fractions of the page. */
export interface FieldBox {
	x: number;
	y: number;
	w: number;
	h: number;
}

/** A finger's size, in CSS pixels. */
const FINGER = 44;

/**
 * The area that answers a tap for each field of a page: up to a finger's
 * size around a small one, but never past the middle of the gap to
 * another field, so no two areas overlap. In fractions of the page, as
 * the fields are; null for a field already large enough.
 */
export function fieldReach(
	fields: FieldBox[],
	pageWidth: number,
	pageHeight: number,
): Array<FieldBox | null> {
	const boxes = fields.map((f) => {
		const w = f.w * pageWidth;
		const h = f.h * pageHeight;
		const left = f.x * pageWidth;
		const top = f.y * pageHeight;
		const dx = Math.max(0, (FINGER - w) / 2);
		const dy = Math.max(0, (FINGER - h) / 2);
		return {
			left,
			top,
			right: left + w,
			bottom: top + h,
			small: dx > 0 || dy > 0,
			// How far it may go to each side.
			l: Math.min(dx, left),
			r: Math.min(dx, pageWidth - left - w),
			t: Math.min(dy, top),
			b: Math.min(dy, pageHeight - top - h),
		};
	});
	for (const [i, a] of boxes.entries()) {
		if (!a.small) continue;
		for (const [j, c] of boxes.entries()) {
			if (i === j) continue;
			const gapX = Math.max(c.left - a.right, a.left - c.right);
			const gapY = Math.max(c.top - a.bottom, a.top - c.bottom);
			if (gapX >= FINGER || gapY >= FINGER) continue;
			// Apart one way or the other: held back that way. Fields drawn
			// over each other in the file are left as they are.
			if (gapX >= gapY && gapX >= 0) {
				if (c.left >= a.right) a.r = Math.min(a.r, gapX / 2);
				else a.l = Math.min(a.l, gapX / 2);
			} else if (gapY >= 0) {
				if (c.top >= a.bottom) a.b = Math.min(a.b, gapY / 2);
				else a.t = Math.min(a.t, gapY / 2);
			}
		}
	}
	return boxes.map((a) =>
		a.small
			? {
					x: (a.left - Math.max(0, a.l)) / pageWidth,
					y: (a.top - Math.max(0, a.t)) / pageHeight,
					w:
						(a.right - a.left + Math.max(0, a.l) + Math.max(0, a.r)) /
						pageWidth,
					h:
						(a.bottom - a.top + Math.max(0, a.t) + Math.max(0, a.b)) /
						pageHeight,
				}
			: null,
	);
}
