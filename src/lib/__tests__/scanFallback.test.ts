// @vitest-environment node
import { describe, expect, it } from "vitest";
import { type Quad, fullQuad, quadGap } from "../scan/geometry";
import { choosePage } from "../scan/pageEdges";

// A blue background with exactly the same brightness as the paper.
function photo(inside: (x: number, y: number) => boolean) {
	const width = 240;
	const height = 300;
	const data = new Uint8ClampedArray(width * height * 4);
	const paper = [239, 239, 239, 255];
	const desk = [215, 243, 255, 255];
	for (let y = 0; y < height; y++)
		for (let x = 0; x < width; x++)
			data.set(inside(x, y) ? paper : desk, 4 * (y * width + x));
	return { data, width, height };
}

const outline: Quad = [
	{ x: 40, y: 36 },
	{ x: 200, y: 36 },
	{ x: 200, y: 260 },
	{ x: 40, y: 260 },
];

describe("paper against a coloured background", () => {
	it("uses colour to refine an existing guess, including a small page", () => {
		const small = fullQuad(240, 300, 0.36);
		const image = photo((x, y) => x >= 86 && x < 154 && y >= 108 && y < 192);
		const found = choosePage(image, small, null);
		expect(found.by).toBe("model");
		expect(quadGap(found.quad, small)).toBeLessThan(3);
	});

	it("recovers an obscured corner from independent edges without a guess", () => {
		const image = photo(
			(x, y) => x >= 40 && x < 200 && y >= 36 && y < 260 && x + y >= 120,
		);
		const found = choosePage(image, null, null);
		expect(found.by).toBe("edges");
		expect(quadGap(found.quad, outline)).toBeLessThan(4);
	});

	it("reconsiders three good sides when the fourth clips a corner", () => {
		const image = photo((x, y) => x >= 40 && x < 200 && y >= 36 && y < 260);
		const guess: Quad = [{ x: 40, y: 79 }, outline[1], outline[2], outline[3]];
		const result = choosePage(image, null, guess);
		expect(quadGap(result.quad, outline)).toBeLessThan(4);
	});

	it("keeps the frame when the paper runs past it", () => {
		const image = photo((x, y) => x >= 40 && x < 200 && y < 260);
		const found = choosePage(image, null, null);
		expect(found.found).toBe(true);
		expect(found.quad[0].y).toBe(0);
		expect(found.quad[1].y).toBe(0);
		expect(found.quad[3].y).toBeCloseTo(260, -1);
	});

	it("leaves small interior rectangles and unbounded bands alone", () => {
		for (const image of [
			photo((x, y) => x > 80 && x < 160 && y > 130 && y < 170),
			photo((x) => x >= 40 && x < 200),
		]) {
			expect(choosePage(image, null, null).found).toBe(false);
		}
	});
});
