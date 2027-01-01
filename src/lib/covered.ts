/**
 * What the black boxes on a page hide. One rule, for the saved copy, for
 * paper and for the list of highlights as text: whatever a box lies on
 * is not said anywhere else.
 */

import type { Markup, TextBox } from "./pdfMarkup";

export type Blackout = Extract<Markup, { kind: "blackout" }>;

/** The words of a line sit in its middle: a box drawn over the line
 * above or below may graze it, and hides none of it. */
const GRAZE = 0.2;
/** Around a stroke, for its thickness, as a share of the page. */
const STROKE = 0.01;
/** Where a measurement's words may reach from its middle. */
const LABEL = { x: 0.08, y: 0.03 };

const meets = (a: TextBox, b: TextBox) =>
	a.x < b.x + b.w && b.x < a.x + a.w && a.y < b.y + b.h && b.y < a.y + a.h;

/** Whether a box hides any of a line of words. */
export const hidesLine = (boxes: TextBox[], { x, y, w, h }: TextBox) =>
	boxes.some((box) =>
		meets({ x, y: y + h * GRAZE, w, h: h * (1 - 2 * GRAZE) }, box),
	);

/** The black boxes of each page that has any. */
export function blackoutsByPage<Mark extends Markup>(marks: Mark[]) {
	type Box = Extract<Mark, { kind: "blackout" }>;
	const pages = new Map<number, Box[]>();
	for (const mark of marks) {
		if (mark.kind !== "blackout") continue;
		const list = pages.get(mark.page);
		if (list) list.push(mark as Box);
		else pages.set(mark.page, [mark as Box]);
	}
	return pages;
}

function around(points: Array<[number, number]>, pad: number): TextBox {
	let [x0, y0, x1, y1] = [1, 1, 0, 0];
	for (const [u, v] of points) {
		x0 = Math.min(x0, u);
		y0 = Math.min(y0, v);
		x1 = Math.max(x1, u);
		y1 = Math.max(y1, v);
	}
	return {
		x: x0 - pad,
		y: y0 - pad,
		w: x1 - x0 + 2 * pad,
		h: y1 - y0 + 2 * pad,
	};
}

/** Whether any of a mark is under the black boxes of its page. */
export function isCovered(mark: Markup, boxes: TextBox[] = []): boolean {
	if (!boxes.length || mark.kind === "blackout") return false;
	if (mark.kind === "note") {
		const { x, y } = mark;
		return boxes.some(
			(b) => x >= b.x && x <= b.x + b.w && y >= b.y && y <= b.y + b.h,
		);
	}
	if (mark.kind === "text") return boxes.some((box) => meets(mark, box));
	if (mark.kind === "ink") {
		const area = around(mark.points, STROKE);
		return boxes.some((box) => meets(area, box));
	}
	if (mark.kind === "measure") {
		const line = around(mark.points, STROKE);
		const n = mark.points.length;
		const u = mark.points.reduce((sum, p) => sum + p[0] / n, 0);
		const v = mark.points.reduce((sum, p) => sum + p[1] / n, 0);
		const words = {
			x: u - LABEL.x,
			y: v - LABEL.y,
			w: 2 * LABEL.x,
			h: LABEL.y,
		};
		return boxes.some((box) => meets(line, box) || meets(words, box));
	}
	return mark.boxes.some((line) => hidesLine(boxes, line));
}
