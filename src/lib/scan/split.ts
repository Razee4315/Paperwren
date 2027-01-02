import { type Quad, project, rectToQuad } from "./geometry";

/** Cutting a tilted spread halfway across the photo would favour the
 * nearer page. Cut the straightened preview, then map its seam back to
 * the source. Both pages keep the same rotation as the preview. */
export function splitSpread(
	quad: Quad,
	quarters: number,
	fraction: number,
	rtl = false,
): [Quad, Quad] {
	const cycle = (points: Quad, shift: number) =>
		points.map((_, i) => points[(i + shift + 4) % 4]) as Quad;
	const shown = cycle(quad, -quarters);
	const map = rectToQuad(1, 1, shown);
	const top = project(map, fraction, 0);
	const bottom = project(map, fraction, 1);
	const left = cycle([shown[0], top, bottom, shown[3]], quarters);
	const right = cycle([top, shown[1], shown[2], bottom], quarters);
	return rtl ? [right, left] : [left, right];
}
