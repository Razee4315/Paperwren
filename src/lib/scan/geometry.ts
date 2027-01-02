/**
 * The shapes of a scan: a page photographed at an angle is a
 * four-cornered outline in the photo, straightened into a rectangle.
 */

export interface Point {
	x: number;
	y: number;
}

/** A page's corners in a picture, clockwise from its top left. */
export type Quad = [Point, Point, Point, Point];

/** The whole picture, or the picture less `inset` (a share of each side). */
export function fullQuad(width: number, height: number, inset = 0): Quad {
	const dx = width * inset;
	const dy = height * inset;
	return [
		{ x: dx, y: dy },
		{ x: width - dx, y: dy },
		{ x: width - dx, y: height - dy },
		{ x: dx, y: height - dy },
	];
}

/** Four points in any order as a quad: clockwise around their middle,
 * starting from the one nearest the picture's top left. */
export function orderCorners(points: Point[]): Quad {
	const cx = points.reduce((n, p) => n + p.x, 0) / points.length;
	const cy = points.reduce((n, p) => n + p.y, 0) / points.length;
	const round = [...points].sort(
		(a, b) => Math.atan2(a.y - cy, a.x - cx) - Math.atan2(b.y - cy, b.x - cx),
	);
	let first = 0;
	for (let i = 1; i < round.length; i++)
		if (round[i].x + round[i].y < round[first].x + round[first].y) first = i;
	return [0, 1, 2, 3].map((i) => round[(first + i) % 4]) as Quad;
}

const cross = (o: Point, a: Point, b: Point) =>
	(a.x - o.x) * (b.y - o.y) - (a.y - o.y) * (b.x - o.x);

const dist = (a: Point, b: Point) => Math.hypot(a.x - b.x, a.y - b.y);

/** The warp expects clockwise corners. A backward outline would mirror the page. */
export function isConvex(
	q: Quad,
	minimumTurn = 1e-9,
	minAltitude = 0,
): boolean {
	for (let i = 0; i < 4; i++) {
		const a = q[i];
		const b = q[(i + 1) % 4];
		const c = q[(i + 2) % 4];
		const turn = cross(a, b, c);
		if (!Number.isFinite(turn) || turn < minimumTurn) return false;
		if (minAltitude && turn < minAltitude * Math.max(dist(a, b), dist(b, c)))
			return false;
	}
	return true;
}

/** Each turn measures twice the triangle made by three adjacent corners.
 * A floor on all four keeps both the page and each corner from collapsing.
 * Also leave a few pixels across even the narrowest strip of a long receipt. */
export function validCrop(q: Quad, width: number, height: number): boolean {
	return (
		width > 0 &&
		height > 0 &&
		isConvex(
			q,
			(width * height) / 400,
			Math.min(6, Math.min(width, height) * 0.02),
		)
	);
}

/** Handles 0–3 move one corner, 4–7 move the edge starting at that corner. */
export function moveHandle(
	start: Quad,
	which: number,
	dx: number,
	dy: number,
	width: number,
	height: number,
): Quad {
	const ends = which < 4 ? [which] : [which - 4, (which - 3) % 4];
	// Both ends of an edge stop when either reaches the frame.
	let mx = dx;
	let my = dy;
	for (const i of ends) {
		mx = Math.min(width - start[i].x, Math.max(-start[i].x, mx));
		my = Math.min(height - start[i].y, Math.max(-start[i].y, my));
	}
	const at = (amount: number) => {
		const next: Quad = [...start];
		for (const i of ends) {
			next[i] = { x: start[i].x + mx * amount, y: start[i].y + my * amount };
		}
		return next;
	};
	const wanted = at(1);
	if (validCrop(wanted, width, height)) return wanted;
	// Each turn varies linearly as the handle moves. Find the last usable
	// position even when a single pointer event jumped across the entire page.
	let low = 0;
	let high = 1;
	for (let step = 0; step < 16; step++) {
		const mid = (low + high) / 2;
		if (validCrop(at(mid), width, height)) low = mid;
		else high = mid;
	}
	return low ? at(low) : start;
}

export function area(q: Quad): number {
	let a = 0;
	for (let i = 0; i < 4; i++) {
		const p = q[i];
		const n = q[(i + 1) % 4];
		a += p.x * n.y - n.x * p.y;
	}
	return Math.abs(a) / 2;
}

export const scaleQuad = (q: Quad, by: number): Quad =>
	q.map((p) => ({ x: p.x * by, y: p.y * by })) as Quad;

/** Keep every corner inside a width × height picture. */
export const clampQuad = (q: Quad, width: number, height: number): Quad =>
	q.map((p) => ({
		x: Math.min(width, Math.max(0, p.x)),
		y: Math.min(height, Math.max(0, p.y)),
	})) as Quad;

/** A unit square mapped onto the photo gives two 3D page axes after
 * undoing the camera projection. Their lengths give the page proportions.
 * Use the centre of the original image, before trimming it for the worker. */
function cameraAspect(
	q: Quad,
	width: number,
	height: number,
	fallback: number,
) {
	if (!isConvex(q)) return fallback;
	const [a, b, , d, e, , g, h] = rectToQuad(1, 1, q);
	// Almost parallel sides need no correction. Reject a plane whose depth
	// approaches zero or whose axes disagree with a rectangular page.
	if (
		Math.max(Math.abs(g), Math.abs(h)) < 0.025 ||
		Math.min(1 + g, 1 + h, 1 + g + h) < 0.25
	)
		return fallback;
	// Approximate a phone's main lens without depending on EXIF or a device API.
	const f = 0.75 * Math.max(width, height);
	const ux = a - (width * g) / 2;
	const uy = d - (height * g) / 2;
	const uz = f * g;
	const vx = b - (width * h) / 2;
	const vy = e - (height * h) / 2;
	const vz = f * h;
	const u = Math.hypot(ux, uy, uz);
	const v = Math.hypot(vx, vy, vz);
	if (Math.abs(ux * vx + uy * vy + uz * vz) > 0.18 * u * v) return fallback;
	const ratio = u / v;
	return ratio > fallback / 1.65 && ratio < fallback * 1.65 ? ratio : fallback;
}

/** Preserve the sampling budget of the longer visible edge in each
 * direction, even when the camera model changes the output shape. */
export function pageSize(
	q: Quad,
	maxSide = Number.POSITIVE_INFINITY,
	photo?: { width: number; height: number },
): { width: number; height: number } {
	let w = Math.max(dist(q[0], q[1]), dist(q[3], q[2]));
	let h = Math.max(dist(q[0], q[3]), dist(q[1], q[2]));
	if (photo && w && h) {
		const aspect = cameraAspect(q, photo.width, photo.height, w / h);
		const factor = Math.sqrt(aspect / (w / h));
		w *= factor;
		h /= factor;
	}
	const by = Math.min(1, maxSide / Math.max(w, h, 1));
	return {
		width: Math.max(1, Math.round(w * by)),
		height: Math.max(1, Math.round(h * by)),
	};
}

/**
 * The projective map that takes the rectangle 0..width × 0..height to
 * the quad: [a, b, c, d, e, f, g, h] with
 * x' = (a x + b y + c) / (g x + h y + 1), y' = (d x + e y + f) / (…).
 */
export function rectToQuad(width: number, height: number, q: Quad): number[] {
	const from: Point[] = [
		{ x: 0, y: 0 },
		{ x: width, y: 0 },
		{ x: width, y: height },
		{ x: 0, y: height },
	];
	// Eight equations, eight unknowns.
	const m: number[][] = [];
	for (let i = 0; i < 4; i++) {
		const { x, y } = from[i];
		const { x: u, y: v } = q[i];
		m.push([x, y, 1, 0, 0, 0, -u * x, -u * y, u]);
		m.push([0, 0, 0, x, y, 1, -v * x, -v * y, v]);
	}
	for (let col = 0; col < 8; col++) {
		let pivot = col;
		for (let r = col + 1; r < 8; r++)
			if (Math.abs(m[r][col]) > Math.abs(m[pivot][col])) pivot = r;
		[m[col], m[pivot]] = [m[pivot], m[col]];
		const p = m[col][col];
		if (Math.abs(p) < 1e-12) throw new Error("degenerate quad");
		for (let k = col; k < 9; k++) m[col][k] /= p;
		for (let r = 0; r < 8; r++) {
			if (r === col) continue;
			const f = m[r][col];
			if (!f) continue;
			for (let k = col; k < 9; k++) m[r][k] -= f * m[col][k];
		}
	}
	return m.map((row) => row[8]);
}

export function project(h: number[], x: number, y: number): Point {
	const w = h[6] * x + h[7] * y + 1;
	return {
		x: (h[0] * x + h[1] * y + h[2]) / w,
		y: (h[3] * x + h[4] * y + h[5]) / w,
	};
}

/** The largest corner-to-corner gap between two quads. */
export const quadGap = (a: Quad, b: Quad): number =>
	Math.max(...a.map((p, i) => dist(p, b[i])));
