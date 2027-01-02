import { fromSides } from "./fallback";
import {
	type Point,
	type Quad,
	area,
	clampQuad,
	fullQuad,
	quadGap,
	validCrop,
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
function fitSide(
	{ width, height, data }: Pixels,
	a: Point,
	b: Point,
	widen: boolean,
): Side {
	const dx = b.x - a.x;
	const dy = b.y - a.y;
	const length = Math.hypot(dx, dy);
	const nx = -dy / length;
	const ny = dx / length;
	const span = Math.min(width, height, length);
	const range = Math.ceil(span * (widen ? 0.32 : 0.045));
	const samples = 32;
	// On small pages a few pixels can move the crop inside a printed
	// column. Prefer a little extra margin to clipping the column.
	const inwardCost = widen ? 0 : Math.min(2, 500 / span);

	// The paper and desk can be equally bright but different colours.
	// Sample once per side to choose a channel. Requiring consistent
	// polarity across the side keeps isolated ink from choosing it.
	const totals = [0, 0, 0];
	let votes = 0;
	for (const distance of [8, Math.max(12, range)]) {
		for (let sample = 1; sample < 16; sample++) {
			const x = a.x + dx * (sample / 16);
			const y = a.y + dy * (sample / 16);
			const ox = distance * nx;
			const oy = distance * ny;
			if (
				x < Math.abs(ox) ||
				x + Math.abs(ox) >= width ||
				y < Math.abs(oy) ||
				y + Math.abs(oy) >= height
			)
				continue;
			const inside = (Math.floor(y + oy) * width + Math.floor(x + ox)) * 4;
			const outside = (Math.floor(y - oy) * width + Math.floor(x - ox)) * 4;
			for (let c = 0; c < 3; c++)
				totals[c] += Math.max(
					-60,
					Math.min(60, data[inside + c] - data[outside + c]),
				);
			votes++;
		}
	}
	const grey = (totals[0] + 2 * totals[1] + totals[2]) / 4;
	let channel = -1;
	let strongest = Math.max(6 * votes, Math.abs(grey) * 1.5);
	for (let c = 0; c < 3; c++) {
		if (Math.abs(totals[c]) <= strongest) continue;
		channel = c;
		strongest = Math.abs(totals[c]);
	}
	function tone(x: number, y: number) {
		if (x < 0 || y < 0 || x >= width || y >= height) return Number.NaN;
		const i = (Math.floor(y) * width + Math.floor(x)) * 4;
		if (channel >= 0) return data[i + channel];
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
			const near = tone(x + nx, y + ny) - tone(x - nx, y - ny);
			const far = tone(x + 3 * nx, y + 3 * ny) - tone(x - 3 * nx, y - 3 * ny);
			// Cap each vote so isolated high contrast marks cannot win.
			if (!Number.isFinite(far)) continue;
			// A printed border returns to the paper colour on both sides.
			const across =
				tone(x + 8 * nx, y + 8 * ny) - tone(x - 8 * nx, y - 8 * ny);
			if (!(across * far > 0) || Math.abs(across) < 4) continue;
			contrast +=
				Math.max(-60, Math.min(60, near)) + Math.max(-60, Math.min(60, far));
		}
		const score =
			Math.abs(contrast) / (2 * samples) -
			inwardCost * (Math.max(0, left) + Math.max(0, right)) -
			(widen ? 0.04 : 0.15) * (Math.abs(left) + Math.abs(right));
		if (score > best) {
			best = score;
			start = left;
			end = right;
		}
	}

	// Vary the two ends independently to correct both angle and position.
	const step = widen ? 5 : Math.max(1, Math.ceil(range / 10));
	const inward = widen ? span * 0.08 : range;
	for (let i = -range; i <= inward; i += step)
		for (let j = -range; j <= inward; j += step) measure(i, j);
	const first = start;
	const last = end;
	for (let i = first - step; i <= first + step; i++)
		for (let j = last - step; j <= last + step; j++) measure(i, j);

	if (best < (widen ? 18 : 5)) return { start: a, end: b, strength: 0 };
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
function candidate(
	photo: Pixels,
	corners: Quad | null,
	minimum: number,
	widen = false,
) {
	if (!corners) return null;
	const { width, height } = photo;
	const q = clampQuad(corners, width, height);
	if (!validCrop(q, width, height) || !(area(q) >= width * height * minimum))
		return null;
	const sides = q.map((p, i) => fitSide(photo, p, q[(i + 1) % 4], widen));
	const refined = clampQuad(
		sides.map((side, i) => crossing(sides[(i + 3) % 4], side)) as Quad,
		width,
		height,
	);
	// A receipt may reach the top and bottom of the photo. Without a
	// visible edge there, retain the pixels up to the frame.
	let atFrame = 0;
	for (const [i, side] of sides.entries()) {
		if (side.strength) continue;
		const axis = i % 2 === 0 ? "y" : "x";
		const size = axis === "x" ? width : height;
		const boundary = i === 0 || i === 3 ? 0 : size;
		if (
			Math.abs(side.start[axis] - boundary) <= size * 0.04 &&
			Math.abs(side.end[axis] - boundary) <= size * 0.04
		) {
			refined[i][axis] = refined[(i + 1) % 4][axis] = boundary;
			atFrame++;
		}
	}
	const fits =
		validCrop(refined, width, height) &&
		quadGap(q, refined) < Math.min(width, height) * (widen ? 0.35 : 0.1) &&
		area(refined) >= width * height * minimum;
	if (!fits) return null;
	const support = sides.filter((s) => s.strength > 0).length;
	const score = sides.reduce((sum, s) => sum + s.strength, 0) / 4;
	return { quad: refined, support, score, atFrame };
}

export function choosePage(
	photo: Pixels,
	model: Quad | null,
	edges: Quad | null,
): Found {
	const { width, height } = photo;
	let predicted = candidate(photo, model, 0.05);
	const traced = candidate(photo, edges, 0.2);
	// A clipped corner moves two sides. Only expand the search if the
	// model has some support and the new outline explains all four sides.
	if (predicted && predicted.support >= 2 && predicted.support < 4) {
		const wider = candidate(photo, model, 0.05, true);
		if (wider?.support === 4 && wider.score > predicted.score)
			predicted = wider;
	}
	let pick: ReturnType<typeof candidate> = null;
	if (traced && traced.support >= 3) {
		const preferTrace =
			!predicted ||
			predicted.support < 2 ||
			quadGap(traced.quad, predicted.quad) <
				Math.hypot(width, height) * 0.035 ||
			(traced.support === 4 &&
				area(traced.quad) > area(predicted.quad) * 1.25 &&
				traced.score >= predicted.score - 5) ||
			(traced.score > predicted.score + 8 &&
				area(traced.quad) >= area(predicted.quad) * 0.8);
		if (preferTrace) pick = traced;
	}
	// The model's score measures document presence, not corner accuracy.
	if (
		!pick &&
		predicted &&
		predicted.score >= 8 &&
		predicted.support >= 2 &&
		predicted.support + predicted.atFrame >= 3
	)
		pick = predicted;
	const primary: Found = pick
		? { quad: pick.quad, found: true, by: pick === traced ? "edges" : "model" }
		: wholePhoto(width, height);
	if (pick && pick.support === 4 && pick.score >= 30) return primary;
	// A hand can break a contour or hide a corner. Try the unbroken
	// portions of each side independently before giving up.
	const sides = fromSides(photo);
	// On a pale desk a line of type may pull just one corner inward.
	// Only challenge a plausible crop with a slightly larger one that
	// agrees on at least two corners. Avoid fitting the same page twice.
	if (pick && sides) {
		const { quad } = pick;
		const ratio = area(sides) / area(quad);
		const near = Math.hypot(width, height) * 0.03;
		if (
			ratio < 1.025 ||
			ratio > 1.45 ||
			sides.filter(
				(p, i) => Math.hypot(p.x - quad[i].x, p.y - quad[i].y) < near,
			).length < 2
		)
			return primary;
	}
	const recovered = candidate(photo, sides, 0.15);
	if (
		recovered &&
		recovered.support >= 3 &&
		recovered.support + recovered.atFrame === 4 &&
		recovered.score >= 9 &&
		(!pick ||
			(recovered.support === 4 && area(recovered.quad) > area(pick.quad)))
	)
		return { quad: recovered.quad, found: true, by: "edges" };
	return primary;
}
