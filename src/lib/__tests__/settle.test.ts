// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { afterQuiet, atEdges } from "../settle";

describe("atEdges", () => {
	beforeEach(() => {
		vi.useFakeTimers();
	});

	afterEach(() => {
		vi.useRealTimers();
	});

	it("runs at the leading edge and once more after calls go quiet", () => {
		const run = vi.fn();
		const settled = atEdges(run, 150);

		settled();
		expect(run).toHaveBeenCalledTimes(1);

		vi.advanceTimersByTime(50);
		settled();
		vi.advanceTimersByTime(50);
		settled();
		expect(run).toHaveBeenCalledTimes(1);

		vi.advanceTimersByTime(149);
		expect(run).toHaveBeenCalledTimes(1);
		vi.advanceTimersByTime(1);
		expect(run).toHaveBeenCalledTimes(2);

		// A new burst triggers the leading edge again.
		settled();
		expect(run).toHaveBeenCalledTimes(3);
	});

	it("cancels a pending trailing run and resets burst state", () => {
		const run = vi.fn();
		const settled = atEdges(run, 150);

		settled();
		expect(run).toHaveBeenCalledTimes(1);
		settled.cancel();

		vi.advanceTimersByTime(300);
		expect(run).toHaveBeenCalledTimes(1);

		settled();
		expect(run).toHaveBeenCalledTimes(2);
		settled.cancel();
	});
});

describe("afterQuiet", () => {
	beforeEach(() => {
		vi.useFakeTimers();
	});

	afterEach(() => {
		vi.useRealTimers();
	});

	it("defers until calls stop for quiet ms (trailing edge only)", () => {
		const run = vi.fn();
		const settled = afterQuiet(run, 200);

		settled();
		expect(run).not.toHaveBeenCalled();

		vi.advanceTimersByTime(100);
		settled();
		vi.advanceTimersByTime(199);
		expect(run).not.toHaveBeenCalled();

		vi.advanceTimersByTime(1);
		expect(run).toHaveBeenCalledTimes(1);
	});

	it("cancels a pending trailing call", () => {
		const run = vi.fn();
		const settled = afterQuiet(run, 200);

		settled();
		settled.cancel();
		vi.advanceTimersByTime(500);
		expect(run).not.toHaveBeenCalled();
	});
});
