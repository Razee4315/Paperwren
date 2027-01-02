import type { Quad } from "./geometry";
import type { Pixels } from "./pixels";

interface Line {
	slope: number;
	offset: number;
	first: number;
	last: number;
}

/** Look in from each edge of the frame. A colour step must persist across
 * both a short and a wider gap, so thin strokes rarely count as sides. */
function side(
	{ data, width, height }: Pixels,
	vertical: boolean,
	reverse: boolean,
): Line | null {
	const along = vertical ? height : width;
	const across = vertical ? width : height;
	const step = vertical ? 4 : width * 4;
	const hits: [number, number][] = [];
	for (let ray = 0; ray < 36; ray++) {
		const p = Math.floor(((ray + 0.5) * along) / 36);
		const row = p * (vertical ? width * 4 : 4);
		for (let d = 7; d < across / 2; d += 2) {
			const q = reverse ? across - d : d;
			const i = row + q * step;
			let found = false;
			for (let c = i; c < i + 3; c++) {
				const jump = data[c + step] - data[c - 2 * step];
				if (Math.abs(jump) < 12) continue;
				const wide = data[c + 6 * step] - data[c - 7 * step];
				if (wide * jump > 0 && Math.abs(wide) >= 14) found = true;
			}
			if (found) {
				hits.push([p, q]);
				break;
			}
		}
	}
	// Estimate a line from separated samples. Only a consensus covering
	// much of the frame can win. Occluders have their own, shorter edges.
	const band = Math.max(2, 0.005 * across);
	let best: Line | null = null;
	let most = 9;
	for (let i = 0; i < hits.length; i += 2) {
		const [x, y] = hits[i];
		for (let j = i + 8; j < hits.length; j += 2) {
			const [end, depth] = hits[j];
			if (end - x < along * 0.22) continue;
			const slope = (depth - y) / (end - x);
			if (Math.abs(slope) > 0.65) continue;
			const offset = y - slope * x;
			let count = 0;
			let first = along;
			let last = 0;
			for (const [p, q] of hits) {
				if (Math.abs(q - (slope * p + offset)) > band) continue;
				count++;
				first = Math.min(first, p);
				last = p;
			}
			if (count > most) {
				best = { slope, offset, first, last };
				most = count;
			}
		}
	}
	return best;
}

/** Extrapolate a missing corner. Substitute a frame edge only if both
 * neighbouring sides have been seen running right up to that edge. */
export function fromSides(photo: Pixels): Quad | null {
	const { width, height } = photo;
	if (Math.min(width, height) < 80) return null;
	const sides = [
		side(photo, false, false),
		side(photo, true, true),
		side(photo, false, true),
		side(photo, true, false),
	];
	if (sides.filter(Boolean).length < 3) return null;
	const corners: Quad = [
		{ x: 0, y: 0 },
		{ x: width, y: 0 },
		{ x: width, y: height },
		{ x: 0, y: height },
	];
	for (let i = 0; i < 4; i++) {
		const corner = corners[i];
		const horizontal = sides[corner.y ? 2 : 0];
		const vertical = sides[corner.x ? 1 : 3];
		if (!horizontal || !vertical) {
			if (vertical) {
				if (
					Math.abs(corner.y - (corner.y ? vertical.last : vertical.first)) >
					0.06 * height
				)
					return null;
				corner.x = vertical.slope * corner.y + vertical.offset;
			} else if (horizontal) {
				if (
					Math.abs(corner.x - (corner.x ? horizontal.last : horizontal.first)) >
					0.06 * width
				)
					return null;
				corner.y = horizontal.slope * corner.x + horizontal.offset;
			}
		} else {
			corner.x =
				(vertical.slope * horizontal.offset + vertical.offset) /
				(1 - vertical.slope * horizontal.slope);
			corner.y = horizontal.slope * corner.x + horizontal.offset;
		}
		if (
			corner.x < -0.05 * width ||
			corner.x > 1.05 * width ||
			corner.y < -0.05 * height ||
			corner.y > 1.05 * height
		)
			return null;
	}
	return corners;
}
