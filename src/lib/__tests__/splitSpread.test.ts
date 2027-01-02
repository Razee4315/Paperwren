// @vitest-environment node
import { describe, expect, it } from "vitest";
import { type Quad, area, fullQuad, validCrop } from "../scan/geometry";
import { splitSpread } from "../scan/split";

describe("splitting a spread", () => {
	it("maps the seam back through perspective, preserving the entire sheet", () => {
		const spread: Quad = [
			{ x: 0, y: 0 },
			{ x: 300, y: 0 },
			{ x: 300, y: 300 },
			{ x: 0, y: 600 },
		];
		const [left, right] = splitSpread(spread, 0, 0.5);
		expect(left[1].x).toBeCloseTo(200);
		expect(left[2].y).toBeCloseTo(400);
		expect(left[1]).toEqual(right[0]);
		expect(left[2]).toEqual(right[3]);
		expect(area(left) + area(right)).toBeCloseTo(area(spread));
	});

	it("splits the visible width and keeps the stored corners in source order", () => {
		const source = fullQuad(800, 600);
		for (const [turn, x, y, w, h] of [
			[0, 0, 0, 320, 600],
			[1, 0, 360, 800, 240],
			[2, 480, 0, 320, 600],
			[3, 0, 0, 800, 240],
		]) {
			const [left, right] = splitSpread(source, turn, 0.4);
			expect(validCrop(left, 800, 600)).toBe(true);
			expect(validCrop(right, 800, 600)).toBe(true);
			expect(left[0].x).toBeCloseTo(x);
			expect(left[0].y).toBeCloseTo(y);
			expect(left[2].x).toBeCloseTo(x + w);
			expect(left[2].y).toBeCloseTo(y + h);
			expect(splitSpread(source, turn, 0.4, true)).toEqual([right, left]);
		}
	});
});
