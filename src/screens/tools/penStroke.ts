/**
 * The signature pad's pen: where each point of a stroke goes, how wide
 * the line is there, and how it is drawn. The line on screen grows by
 * its newest pieces only; the whole of it is drawn again when the pen
 * lifts, on undo, and for the picture that is saved, so all of those
 * are the same ink.
 */

/** A point of the drawing plane, and how wide the line is there as a
 * share of the pen's width (left out: the pen's own width). */
export type PenPoint = [x: number, y: number, wide?: number];
export type PenStroke = { points: PenPoint[]; width: number };
export type PenView = { scale: number; x: number; y: number };

/** What a pointer event says, as far as the pen reads it. */
export interface PenSample {
	x: number;
	y: number;
	/** Milliseconds. */
	at: number;
	pressure: number;
	/** "mouse", "pen" or "touch". */
	kind: string;
}

/** Points closer than this (CSS pixels) are the finger's jitter. */
const NEAR = 1;
/** The line never gets thinner or wider than this share of the pen. */
export const THINNEST = 0.6;
export const WIDEST = 1.4;
/** How far the pen travels while its width follows a change, in CSS
 * pixels: a width that jumped would show as a step in the line. */
const FOLLOW = 16;

const between = (low: number, n: number, high: number) =>
	Math.max(low, Math.min(high, n));

/** How wide the line wants to be. A pen presses; a finger tells only its
 * speed, and ink runs thinner under a fast stroke. A mouse says neither:
 * its line keeps one width. */
export function wantedWidth(sample: PenSample, speed: number): number {
	if (sample.kind === "pen" && sample.pressure > 0)
		return between(THINNEST, 0.55 + 0.9 * sample.pressure, WIDEST);
	return between(0.72, 1.14 - 0.2 * speed, 1.14);
}

/** Add what the pointer did to a stroke. `last` is the sample added
 * before, in the same pixels. False when it was too close to matter. */
export function addSample(
	stroke: PenStroke,
	sample: PenSample,
	last: PenSample | null,
	place: (sample: PenSample) => [number, number],
): boolean {
	const steady = sample.kind === "mouse";
	const [x, y] = place(sample);
	const before = stroke.points[stroke.points.length - 1];
	if (!last || !before) {
		stroke.points.push(steady ? [x, y] : [x, y, wantedWidth(sample, 0.6)]);
		return true;
	}
	const far = Math.hypot(sample.x - last.x, sample.y - last.y);
	if (far < NEAR) return false;
	if (steady) {
		stroke.points.push([x, y]);
		return true;
	}
	const was = before[2] ?? 1;
	const want = wantedWidth(sample, far / Math.max(1, sample.at - last.at));
	const wide = was + (want - was) * (1 - Math.exp(-far / FOLLOW));
	stroke.points.push([x, y, Math.round(wide * 1000) / 1000]);
	return true;
}

/** The curve between the middles of two neighbouring steps, bent by the
 * point they share; the first one starts at the first point itself. */
function piece(points: PenPoint[], i: number, view: PenView) {
	const at = (p: PenPoint): [number, number, number] => [
		p[0] * view.scale + view.x,
		p[1] * view.scale + view.y,
		p[2] ?? 1,
	];
	const mid = (a: PenPoint, b: PenPoint): [number, number, number] => {
		const [ax, ay, aw] = at(a);
		const [bx, by, bw] = at(b);
		return [(ax + bx) / 2, (ay + by) / 2, (aw + bw) / 2];
	};
	return {
		from: i === 1 ? at(points[0]) : mid(points[i - 1], points[i]),
		bend: at(points[i]),
		to: mid(points[i], points[i + 1]),
	};
}

function pen(ctx: CanvasRenderingContext2D, ink: string) {
	ctx.strokeStyle = ink;
	ctx.lineCap = "round";
	ctx.lineJoin = "round";
}

/** Draw a stroke's finished pieces from number `next` on, and say which
 * comes next. The last half step is not one of them: see `drawTail`. */
export function drawPieces(
	ctx: CanvasRenderingContext2D,
	stroke: PenStroke,
	ink: string,
	view: PenView,
	next = 1,
): number {
	const { points, width } = stroke;
	const end = points.length - 1;
	if (next >= end) return next;
	pen(ctx, ink);
	const full = width * view.scale;
	for (let i = next; i < end; i++) {
		const { from, bend, to } = piece(points, i, view);
		// Straight steps of about 3 pixels, each with its own width, only
		// where the width changes enough to be seen.
		const change = Math.abs(to[2] - from[2]) * full;
		const long =
			Math.hypot(bend[0] - from[0], bend[1] - from[1]) +
			Math.hypot(to[0] - bend[0], to[1] - bend[1]);
		const steps = change < 0.3 ? 1 : between(1, Math.ceil(long / 3), 32);
		if (steps === 1) {
			ctx.lineWidth = full * ((from[2] + to[2]) / 2);
			ctx.beginPath();
			ctx.moveTo(from[0], from[1]);
			ctx.quadraticCurveTo(bend[0], bend[1], to[0], to[1]);
			ctx.stroke();
			continue;
		}
		let [px, py] = from;
		for (let k = 1; k <= steps; k++) {
			const t = k / steps;
			const u = 1 - t;
			const x = u * u * from[0] + 2 * u * t * bend[0] + t * t * to[0];
			const y = u * u * from[1] + 2 * u * t * bend[1] + t * t * to[1];
			ctx.lineWidth = full * (from[2] + (to[2] - from[2]) * (t - 0.5 / steps));
			ctx.beginPath();
			ctx.moveTo(px, py);
			ctx.lineTo(x, y);
			ctx.stroke();
			px = x;
			py = y;
		}
	}
	return end;
}

/** The end of the line, from its last finished piece to the pen, and on
 * to where the pen is about to be (`ahead`, in the plane). Returns the
 * box it covers, to be cleared before the next one. */
export function drawTail(
	ctx: CanvasRenderingContext2D,
	stroke: PenStroke,
	ink: string,
	view: PenView,
	ahead: Array<[number, number]> = [],
): [x: number, y: number, w: number, h: number] {
	const { points } = stroke;
	const last = points[points.length - 1];
	const wide = stroke.width * view.scale * (last[2] ?? 1);
	const start =
		points.length > 2
			? piece(points, points.length - 2, view).to
			: [
					points[0][0] * view.scale + view.x,
					points[0][1] * view.scale + view.y,
				];
	const way = [last, ...ahead].map((p) => [
		p[0] * view.scale + view.x,
		p[1] * view.scale + view.y,
	]);
	pen(ctx, ink);
	ctx.lineWidth = wide;
	ctx.beginPath();
	ctx.moveTo(start[0], start[1]);
	for (const [x, y] of way) ctx.lineTo(x, y);
	// A dot: a line of no length is not drawn.
	if (points.length === 1 && !ahead.length)
		ctx.lineTo(start[0] + 0.01 * view.scale, start[1]);
	ctx.stroke();
	const xs = [start[0], ...way.map((p) => p[0])];
	const ys = [start[1], ...way.map((p) => p[1])];
	const pad = wide / 2 + 2;
	const x = Math.floor(Math.min(...xs) - pad);
	const y = Math.floor(Math.min(...ys) - pad);
	return [
		x,
		y,
		Math.ceil(Math.max(...xs) + pad) - x,
		Math.ceil(Math.max(...ys) + pad) - y,
	];
}

/** Draw every stroke from its points: the pad whole, and the picture
 * that is saved at its own size. */
export function drawStrokes(
	canvas: HTMLCanvasElement,
	strokes: PenStroke[],
	ink: string,
	view: PenView,
) {
	const ctx = canvas.getContext("2d");
	if (!ctx) return;
	ctx.clearRect(0, 0, canvas.width, canvas.height);
	for (const stroke of strokes) {
		if (stroke.points.some((p) => p[2] !== undefined)) {
			drawPieces(ctx, stroke, ink, view);
			drawTail(ctx, stroke, ink, view);
			continue;
		}
		// One width: one path, with no joints to see.
		const { points } = stroke;
		pen(ctx, ink);
		ctx.lineWidth = stroke.width * view.scale;
		ctx.beginPath();
		const x0 = points[0][0] * view.scale + view.x;
		const y0 = points[0][1] * view.scale + view.y;
		ctx.moveTo(x0, y0);
		if (points.length === 1) ctx.lineTo(x0 + 0.01 * view.scale, y0);
		for (let i = 1; i < points.length - 1; i++) {
			const { bend, to } = piece(points, i, view);
			ctx.quadraticCurveTo(bend[0], bend[1], to[0], to[1]);
		}
		if (points.length > 1) {
			const last = points[points.length - 1];
			ctx.lineTo(last[0] * view.scale + view.x, last[1] * view.scale + view.y);
		}
		ctx.stroke();
	}
}
