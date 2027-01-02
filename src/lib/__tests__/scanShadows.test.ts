// @vitest-environment node
import { describe, expect, it } from "vitest";
import { type Pixels, clean } from "../scan/pixels";

/** The same blue stamp in a shadow and in full light. A grey panel,
 * a small printed picture and a line of ink cross the test sheet. */
function sheet(shadow: number): Pixels {
	const width = 320;
	const height = 240;
	const data = new Uint8ClampedArray(width * height * 4);
	for (let y = 0; y < height; y++) {
		for (let x = 0; x < width; x++) {
			const light = x < shadow ? 130 : 230;
			let color = [light, light, light];
			if (x > 130 && x < 210 && y > 30 && y < 95) color = [132, 155, 210];
			if (x > 235 && x < 300 && y > 30 && y < 95) color = [167, 167, 167];
			if (x > 135 && x < 210 && y > 130 && y < 220)
				color = [110 + (x % 5) * 4, 100 + (y % 7) * 5, 146];
			if (x > 20 && x < 75 && y > 70 && y < 130) color = [72, 85, 121];
			if (y > 155 && y < 159 && x > 10 && x < 105) color = [26, 26, 26];
			data.set(color, (y * width + x) * 4);
			data[(y * width + x) * 4 + 3] = 255;
		}
	}
	return { data, width, height };
}

function sample(p: Pixels, x: number, y: number) {
	const i = (y * p.width + x) * 4;
	return p.data.subarray(i, i + 3);
}

describe("scan illumination", () => {
	it("keeps the shaded margin white up to the shadow and ink dark", () => {
		for (const edge of [90, 91]) {
			const page = clean(sheet(edge));
			// Include a shadow edge between samples as well as one on the grid.
			let total = 0;
			for (let x = edge - 8; x < edge; x++) total += sample(page, x, 50)[0];
			expect(total / 8).toBeGreaterThan(240);
			expect(sample(page, 44, 156)[0]).toBeLessThan(60);
		}
	});

	it("does not use the centre of wide printed areas as the paper level", () => {
		const page = clean(sheet(90));
		for (const [x, y] of [
			[170, 50],
			[41, 103],
		]) {
			const [r, g, b] = sample(page, x, y);
			expect(b - r).toBeGreaterThan(95);
			expect(g).toBeGreaterThan(r);
			expect(b).toBeGreaterThan(g);
		}
		const grey = sample(page, 260, 55);
		expect(grey[0]).toBeGreaterThan(140);
		expect(grey[0]).toBeLessThan(205);
		expect(sample(page, 170, 155)[0]).toBeLessThan(145);
		expect(
			sample(page, 174, 155)[0] - sample(page, 170, 155)[0],
		).toBeGreaterThan(10);
	});
});
