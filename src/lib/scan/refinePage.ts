import {
	type Quad,
	pageSize,
	project,
	rectToQuad,
	validCrop,
} from "./geometry";
import { type Found, wholePhoto } from "./pageEdges";
import type { Pixels } from "./pixels";

/** Distances run along a straightened side and out onto the desk. */
type Sample = (along: number, out: number) => number;

/** A coloured strip may have a sharper edge against the paper than the
 * desk. Follow both margins past this edge, then check the far end. */
function headerDepth(
	data: Pixels["data"],
	at: Sample,
	across: number,
	depth: number,
) {
	const margin = Math.min(8, across * 0.04);
	const differs = (a: number, b: number) =>
		a >= 0 &&
		b >= 0 &&
		(Math.abs(data[a] - data[b]) > 25 ||
			Math.abs(data[a + 1] - data[b + 1]) > 25 ||
			Math.abs(data[a + 2] - data[b + 2]) > 25);
	const band = at(margin, 6);
	if (band < 0) return 0;
	const r = data[band];
	const g = data[band + 1];
	const b = data[band + 2];
	if (Math.max(r, g, b) - Math.min(r, g, b) < 32) return 0;

	for (let d = 6; d < depth * 0.35; d += 2) {
		const left = at(margin, d);
		const right = at(across - margin, d);
		if (left < 0 || right < 0) return 0;
		if (differs(left, band) || differs(right, band)) {
			if (d < 14) return 0;
			let hits = 0;
			for (let i = 1; i < 16; i++) {
				const x = (i * across) / 16;
				const inside = at(x, d - 5);
				if (!differs(inside, band) && differs(inside, at(x, d + 5))) hits++;
			}
			return hits >= 12 ? d - 1 : 0;
		}
		if (
			!differs(left, at(-margin, d)) ||
			!differs(right, at(across + margin, d))
		)
			return 0;
	}
	return 0;
}

/** When a picture is printed on the page, cropping to it can lose the
 * surrounding text. Look for several runs of ink separated by pale paper. */
function writtenMargin(
	data: Pixels["data"],
	at: Sample,
	across: number,
	depth: number,
) {
	const light = (p: number) =>
		p < 0 ? -1 : (data[p] + 2 * data[p + 1] + data[p + 2]) / 4;
	let pale = 0;
	let dark = 0;
	for (let i = 1; i < 16; i++) {
		const x = (i * across) / 16;
		if (light(at(x, 6)) > 170) pale++;
		if (light(at(x, -6)) < 155) dark++;
	}
	if (pale < 12 || dark < 8) return false;
	let lines = 0;
	let gap = 0;
	let thickness = 0;
	for (let d = 6; d < Math.min(180, depth * 0.5); d += 2) {
		let ink = 0;
		let white = 0;
		for (let i = 1; i < 24; i++) {
			const tone = light(at((i * across) / 24, d));
			if (tone < 0) return false;
			if (tone > 170) white++;
			if (tone < 125) ink++;
		}
		if (white >= 21) {
			if (thickness && thickness <= 5 && ++lines >= 3) return true;
			thickness = 0;
			gap++;
		} else if (ink >= 4 && ink <= 20 && (gap >= 2 || thickness)) {
			thickness++;
			gap = 0;
		} else {
			gap = 0;
			thickness = 0;
		}
	}
	return false;
}

export function refinePage(photo: Pixels, found: Found): Found {
	if (!found.found) return found;
	const { width, height, data } = photo;
	const q = found.quad;
	const size = pageSize(q);
	if (Math.min(size.width, size.height) < 64) return found;
	const map = rectToQuad(size.width, size.height, q);
	for (let i = 0; i < 4; i++) {
		const across = i % 2 ? size.height : size.width;
		const depth = i % 2 ? size.width : size.height;
		const point = (along: number, out: number) => {
			switch (i) {
				case 0:
					return project(map, along, -out);
				case 1:
					return project(map, depth + out, along);
				case 2:
					return project(map, across - along, depth + out);
				default:
					return project(map, -out, across - along);
			}
		};
		const at: Sample = (along, out) => {
			const { x, y } = point(along, out);
			return x >= 0 && x < width && y >= 0 && y < height
				? 4 * (Math.floor(y) * width + Math.floor(x))
				: -1;
		};
		if (writtenMargin(data, at, across, depth))
			return wholePhoto(width, height);
		const extra = headerDepth(data, at, across, depth);
		if (!extra) continue;
		const quad: Quad = [...q];
		quad[i] = point(0, extra);
		quad[(i + 1) % 4] = point(across, extra);
		if (
			quad.every(({ x, y }) => x >= 0 && x <= width && y >= 0 && y <= height) &&
			validCrop(quad, width, height)
		)
			return { ...found, quad };
	}
	return found;
}
