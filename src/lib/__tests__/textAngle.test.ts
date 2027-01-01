// @vitest-environment node
import { describe, expect, it } from "vitest";
import { textAngle } from "../textAngle";

const SIDE = 560;

/** A page of 24 lines of short upright strokes, at uneven places along
 * each line as letters are, turned clockwise by `degrees`. */
function page(degrees: number) {
	const lines = 24;
	const rgba = new Uint8ClampedArray(SIDE * SIDE * 4).fill(244);
	const angle = (degrees * Math.PI) / 180;
	const cos = Math.cos(angle);
	const sin = Math.sin(angle);
	let seed = 7;
	const next = (n: number) => {
		seed = (seed * 1103515245 + 12345) % 2147483648;
		return seed % n;
	};
	for (let line = 0; line < lines; line++) {
		const top = (line - lines / 2) * 15;
		for (let x = -180; x < 180; x += 7 + next(5))
			for (let dy = 0; dy < 7; dy++)
				for (let dx = 0; dx < 2; dx++) {
					const u = x + dx;
					const v = top + dy;
					const px = Math.round(SIDE / 2 + u * cos - v * sin);
					const py = Math.round(SIDE / 2 + u * sin + v * cos);
					rgba.fill(30, (py * SIDE + px) * 4, (py * SIDE + px) * 4 + 3);
				}
	}
	return rgba;
}
const of = (degrees: number) => textAngle(page(degrees), SIDE, SIDE);

describe("textAngle", () => {
	it("leaves a level page, and one a degree off, as it is", () => {
		expect(of(0)).toMatchObject({ tilt: 0, sideways: false });
		expect(of(1).tilt).toBe(0);
	});

	it("says how far to turn a tilted page back", () => {
		for (const degrees of [4, -4, 8, -8]) {
			const { tilt, sideways } = of(degrees);
			expect(Math.abs(tilt + degrees)).toBeLessThanOrEqual(1);
			expect(sideways).toBe(false);
		}
	});

	it("knows a page on its side, and its tilt with it", () => {
		for (const degrees of [90, -90])
			expect(of(degrees)).toMatchObject({ tilt: 0, sideways: true, side: 90 });
		const { side, sideways } = of(86);
		expect(sideways).toBe(true);
		expect(Math.abs(side - 94)).toBeLessThanOrEqual(1);
	});

	it("says nothing of an empty page, with a dark desk beside it", () => {
		const empty = new Uint8ClampedArray(SIDE * SIDE * 4).fill(244);
		empty.fill(40, 0, SIDE * 120 * 4);
		expect(textAngle(empty, SIDE, SIDE)).toEqual({
			tilt: 0,
			side: 90,
			sideways: false,
			plain: 0,
		});
	});
});
