import { describe, expect, it } from "vitest";
import { zoomFrom } from "../textZoom";

describe("the phone's own text size", () => {
	it("is what text shown on the page has over text drawn", () => {
		expect(zoomFrom(1040, 800)).toBeCloseTo(1.3);
		expect(zoomFrom(680, 800)).toBeCloseTo(0.85);
	});
	it("is 1 for rounding, and when it cannot be measured", () => {
		expect(zoomFrom(805, 800)).toBe(1);
		for (const [shown, drawn] of [
			[0, 0],
			[0, 800],
			[800, 0],
		])
			expect(zoomFrom(shown, drawn)).toBe(1);
	});
});
