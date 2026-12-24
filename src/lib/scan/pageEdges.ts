import {
	type Point,
	type Quad,
	area,
	clampQuad,
	fullQuad,
	isConvex,
	quadGap,
} from "./geometry";
import type { Pixels } from "./pixels";

export interface Found {
	quad: Quad;
	found: boolean;
	by: "edges" | "model" | "none";
}

export function wholePhoto(width: number, height: number): Found {
	return { quad: fullQuad(width, height), found: false, by: "none" };
}

interface Side {
	start: Point;
	end: Point;
	strength: number;
}

/** Search just around a proposed side. Compare pixels across the line
 * along most of its length, so a corner shadow or a line of type can't
 * pull the whole edge in. Both light and dark backgrounds are possible. */
function fitSide({ width, height, data }: Pixels, a: Point, b: Point): Side {
	const dx = b.x - a.x;
	const dy = b.y - a.y;
	const length = Math.hypot(dx, dy);
	const nx = -dy / length;
	const ny = dx / length;
	const range = Math.ceil(Math.min(width, height, length) * 0.045);
	const samples = 32;

	function grey(x: number, y: number) {
		if (x < 0 || y < 0 || x >= width || y >= height) return Number.NaN;
		const i = (Math.floor(y) * width + Math.floor(x)) * 4;
		return (data[i] + 2 * data[i + 1] + data[i + 2]) / 4;
	}

	let best = 0;
	let start = 0;
	let end = 0;
	function measure(left: number, right: number) {
		let contrast = 0;
		for (let i = 0; i < samples; i++) {
			const t = 0.08 + (0.84 * i) / (samples - 1);
			const offset = left + t * (right - left);
			const x = a.x + dx * t + nx * offset;
			const y = a.y + dy * t + ny * offset;
			const near = grey(x + nx, y + ny) - grey(x - nx, y - ny);
			const far = grey(x + 3 * nx, y + 3 * ny) - grey(x - 3 * nx, y - 3 * ny);
			// Cap each vote so isolated high contrast marks cannot win.
			if (Number.isFinite(far))
				contrast +=
					Math.max(-60, Math.min(60, near)) + Math.max(-60, Math.min(60, far));
		}
		const score =
			Math.abs(contrast) / (2 * samples) -
			0.15 * (Math.abs(left) + Math.abs(right));
		if (score > best) {
			best = score;
			start = left;
			end = right;
		}
	}

	// Vary the two ends independently to correct both angle and position.
	const step = Math.max(1, Math.ceil(range / 10));
	for (let i = -range; i <= range; i += step)
		for (let j = -range; j <= range; j += step) measure(i, j);
	const first = start;
	const last = end;
	for (let i = first - step; i <= first + step; i++)
		for (let j = last - step; j <= last + step; j++) measure(i, j);

	if (best < 12) return { start: a, end: b, strength: 0 };
	return {
		start: { x: a.x + nx * start, y: a.y + ny * start },
		end: { x: b.x + nx * end, y: b.y + ny * end },
		strength: best,
	};
}

function crossing(a: Side, b: Side): Point {
	const dx = a.end.x - a.start.x;
	const dy = a.end.y - a.start.y;
	const nx = b.start.y - b.end.y;
	const ny = b.end.x - b.start.x;
	const divisor = dx * nx + dy * ny;
	if (Math.abs(divisor) < 0.001) return b.start;
	const t =
		((b.start.x - a.start.x) * nx + (b.start.y - a.start.y) * ny) / divisor;
	return { x: a.start.x + dx * t, y: a.start.y + dy * t };
}

/** Reject degenerate outlines before fitting. In particular, avoid
 * turning the small label inside a page into the entire scan. */
function candidate(photo: Pixels, corners: Quad | null, minimum: number) {
	if (!corners) return null;
	const { width, height } = photo;
	const q = clampQuad(corners, width, height);
	if (!isConvex(q) || !(area(q) >= width * height * minimum)) return null;
	const sides = q.map((p, i) => fitSide(photo, p, q[(i + 1) % 4]));
	const refined = clampQuad(
		sides.map((side, i) => crossing(sides[(i + 3) % 4], side)) as Quad,
		width,
		height,
	);
	const fits =
		isConvex(refined) &&
		quadGap(q, refined) < Math.min(width, height) * 0.1 &&
		area(refined) >= width * height * minimum;
	if (!fits) return null;
	const support = sides.filter((s) => s.strength > 0).length;
	const score = sides.reduce((sum, s) => sum + s.strength, 0) / 4;
	return { quad: refined, support, score };
}

export function choosePage(
	photo: Pixels,
	model: Quad | null,
	edges: Quad | null,
): Found {
	const { width, height } = photo;
	const predicted = candidate(photo, model, 0.1);
	const traced = candidate(photo, edges, 0.2);
	if (traced && traced.support >= 3) {
		const preferTrace =
			!predicted ||
			predicted.support < 2 ||
			quadGap(traced.quad, predicted.quad) < Math.hypot(width, height) * 0.035 ||
			(traced.support === 4 &&
				area(traced.quad) > area(predicted.quad) * 1.25 &&
				traced.score >= predicted.score - 5) ||
			(traced.score > predicted.score + 8 &&
				area(traced.quad) >= area(predicted.quad) * 0.8);
		if (preferTrace) return { quad: traced.quad, found: true, by: "edges" };
	}
	// The model's score measures document presence, not corner accuracy.
	if (predicted && predicted.support >= 2)
		return { quad: predicted.quad, found: true, by: "model" };
	return wholePhoto(width, height);
}
