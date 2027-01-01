// @vitest-environment jsdom
import { afterEach, describe, expect, it, vi } from "vitest";
import { watchTextZoom, zoomFrom } from "../textZoom";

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

describe("a text size changed while a document is open", () => {
	afterEach(() => {
		vi.restoreAllMocks();
		vi.unstubAllGlobals();
	});

	it("is heard once per change, from one probe for all who ask", () => {
		let width = 780;
		vi.spyOn(HTMLElement.prototype, "offsetWidth", "get").mockImplementation(
			() => width,
		);
		vi.spyOn(HTMLCanvasElement.prototype, "getContext").mockReturnValue(null);
		const stop = vi.fn();
		let resized = () => {};
		vi.stubGlobal(
			"ResizeObserver",
			class {
				constructor(run: () => void) {
					resized = run;
				}
				observe() {}
				disconnect() {
					stop();
				}
			},
		);
		const probes = () => document.querySelectorAll("body > span").length;
		const first = vi.fn();
		const second = vi.fn();
		const stopFirst = watchTextZoom(first);
		const stopSecond = watchTextZoom(second);
		expect(probes()).toBe(1);
		// An observer reports once as it starts: nothing has changed yet.
		resized();
		expect(first).not.toHaveBeenCalled();
		width = 1014;
		resized();
		resized();
		expect(first).toHaveBeenCalledTimes(1);
		expect(second).toHaveBeenCalledTimes(1);
		stopFirst();
		width = 780;
		resized();
		expect(first).toHaveBeenCalledTimes(1);
		expect(second).toHaveBeenCalledTimes(2);
		expect(stop).not.toHaveBeenCalled();
		stopSecond();
		expect(stop).toHaveBeenCalledTimes(1);
		expect(probes()).toBe(0);
	});
});
