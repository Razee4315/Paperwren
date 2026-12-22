export type Matrix = [number, number, number, number, number, number];
export const multiply = (a: Matrix, b: Matrix): Matrix => [
	a[0] * b[0] + a[2] * b[1],
	a[1] * b[0] + a[3] * b[1],
	a[0] * b[2] + a[2] * b[3],
	a[1] * b[2] + a[3] * b[3],
	a[0] * b[4] + a[2] * b[5] + a[4],
	a[1] * b[4] + a[3] * b[5] + a[5],
];
export const translate = (x: number, y: number): Matrix => [1, 0, 0, 1, x, y];
export interface TransformBox {
	x: number;
	y: number;
	w: number;
	h: number;
	rot: number;
	flipH: boolean;
	flipV: boolean;
	matrix?: Matrix;
}
/** The complete local transform about the shape's centre. */
export function boxMatrix(b: TransformBox): Matrix {
	if (b.matrix) return b.matrix;
	const radians = (b.rot * Math.PI) / 180;
	const c = Math.cos(radians);
	const s = Math.sin(radians);
	const x = b.flipH ? -1 : 1;
	const y = b.flipV ? -1 : 1;
	return multiply(
		multiply(translate(b.x + b.w / 2, b.y + b.h / 2), [
			c * x,
			s * x,
			-s * y,
			c * y,
			0,
			0,
		]),
		translate(-b.w / 2, -b.h / 2),
	);
}

/**
 * A shape as its group places it: `inner` is the box the group's shapes
 * are measured in, `outer` where that box sits. Resizing a group moves
 * and resizes its shapes but does not stretch what is in them: letters
 * keep their size and round corners stay round, so the scale goes into
 * the shape's width and height and never into its matrix.
 */
export function inGroup<B extends TransformBox>(
	outer: TransformBox,
	inner: { x: number; y: number; w: number; h: number },
	b: B,
): B & { matrix: Matrix } {
	const sx = outer.w / inner.w;
	const sy = outer.h / inner.h;
	const m = boxMatrix(b);
	// A shape turned on its side is as wide as the group is tall.
	const onSide = Math.abs(m[0]) < Math.abs(m[1]);
	const w = b.w * (onSide ? sy : sx);
	const h = b.h * (onSide ? sx : sy);
	const cx = m[0] * (b.w / 2) + m[2] * (b.h / 2) + m[4];
	const cy = m[1] * (b.w / 2) + m[3] * (b.h / 2) + m[5];
	const placed = multiply(
		translate((cx - inner.x) * sx, (cy - inner.y) * sy),
		multiply([m[0], m[1], m[2], m[3], 0, 0], translate(-w / 2, -h / 2)),
	);
	return { ...b, w, h, matrix: multiply(boxMatrix(outer), placed) };
}
