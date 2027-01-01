/**
 * How a page's writing lies, from a small picture of it: level, tilted a
 * little, or on its side. Turned the right way, the dark strokes of many
 * letters fall on the same rows, and the sum of the squared row counts
 * peaks.
 */

/** The longest side of the picture to look at. */
export const ANGLE_SIDE = 560;

export interface TextAngle {
	/** Degrees (clockwise) that make upright writing level: 0 when it is
	 * level already, or near enough to be read as it is. */
	tilt: number;
	/** The turn that levels it if it is on its side: 90, and any tilt with
	 * it. Rows alone cannot tell which way up it then is. */
	side: number;
	/** It looks to be on its side: rows of writing down the page and none
	 * across. Not said of a table or of the even columns of Chinese, which
	 * have them both ways: the reading itself tells those apart. */
	sideways: boolean;
	/** The one turn that outdoes the page as it lies by far, for a photo
	 * with a desk, a shadow or a hand around the page; else 0. */
	plain: number;
}

const NONE: TextAngle = { tilt: 0, side: 90, sideways: false, plain: 0 };

/** A peak of writing outdoes the angles 3 degrees off it by this much;
 * broad dark areas and the grain of a photo do not. */
const SHARP = 1.4;
/** A tilt has to be this much better than none. */
const BETTER = 1.4;
/** And rows down the page this much better than any across it. */
const BETTER_SIDE = 1.2;
/** The same for a photo, which has more than writing in it. */
const BETTER_PHOTO = 2.4;
/** A page this little off level reads as well as it is. */
const LEAST_TILT = 2;
/** Fewer strokes than this are not a page of writing. */
const LEAST_STROKES = 200;

export function textAngle(
	rgba: Uint8ClampedArray,
	width: number,
	height: number,
): TextAngle {
	// Thin dark strokes, by their green: dark, with paper to both sides.
	const strokes: number[] = [];
	for (let y = 3; y < height - 3; y++) {
		for (let x = 3; x < width - 3; x++) {
			const i = (y * width + x) * 4 + 1;
			if (rgba[i] >= 165) continue;
			const pale = rgba[i] + 55;
			if (
				(rgba[i - 12] > pale && rgba[i + 12] > pale) ||
				(rgba[i - 12 * width] > pale && rgba[i + 12 * width] > pale)
			)
				strokes.push(x, y);
		}
	}
	if (strokes.length < LEAST_STROKES * 2) return NONE;
	const radius = Math.ceil(Math.hypot(width, height));
	const rows = new Uint32Array(2 * radius + 1);
	const known = new Map<number, number>();
	const score = (degree: number) => {
		const before = known.get(degree);
		if (before !== undefined) return before;
		const angle = (degree * Math.PI) / 180;
		rows.fill(0);
		const sin = Math.sin(angle);
		const cos = Math.cos(angle);
		let total = 0;
		for (let i = 0; i < strokes.length; i += 2) {
			const row = radius + Math.round(strokes[i] * sin + strokes[i + 1] * cos);
			total += 2 * rows[row] + 1;
			rows[row]++;
		}
		known.set(degree, total);
		return total;
	};
	const bestAbout = (axis: number) => {
		let best = axis;
		for (let degree = axis - 15; degree <= axis + 15; degree++)
			if (score(degree) > score(best)) best = degree;
		return best;
	};
	const isSharp = (degree: number) =>
		score(degree) > SHARP * Math.max(score(degree - 3), score(degree + 3));
	const level = bestAbout(0);
	const side = bestAbout(90);
	const tilted =
		Math.abs(level) >= LEAST_TILT &&
		isSharp(level) &&
		score(level) > score(0) * BETTER;
	const most = score(side) > score(level) ? side : level;
	return {
		tilt: tilted ? level : 0,
		side: isSharp(side) ? side : 90,
		sideways:
			isSharp(side) &&
			!isSharp(level) &&
			score(side) > score(level) * BETTER_SIDE,
		plain: score(most) > score(0) * BETTER_PHOTO ? most : 0,
	};
}
