// @vitest-environment jsdom
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { capturePositions, positionCapture } from "../positionCapture";

beforeEach(() => {
	vi.useFakeTimers();
});

afterEach(() => {
	capturePositions();
	vi.useRealTimers();
});

it("captures the last move in both panes once on immediate leave", () => {
	const left = positionCapture();
	const right = positionCapture();
	const received = vi.fn();
	left.schedule(() => received("old"));
	left.schedule(() => received("last"));
	right.schedule(() => received("other"), 300);
	vi.advanceTimersByTime(299);
	expect(received).not.toHaveBeenCalled();
	window.dispatchEvent(new Event("pagehide"));
	capturePositions();
	vi.advanceTimersByTime(500);
	expect(received.mock.calls).toEqual([["last"], ["other"]]);
});

it("cancels a pending move when remembering is disabled", () => {
	const page = positionCapture();
	const publish = vi.fn();
	page.schedule(publish);
	page.cancel();
	capturePositions();
	vi.advanceTimersByTime(500);
	expect(publish).not.toHaveBeenCalled();
});
