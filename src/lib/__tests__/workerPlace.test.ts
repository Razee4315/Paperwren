import { afterEach, expect, it, vi } from "vitest";
import {
	ON_DESKTOP,
	inDesktopWorker,
	keepPicturesInMemory,
} from "../workerPlace";

afterEach(() => vi.unstubAllGlobals());

it("knows a computer's worker by its address", () => {
	vi.stubGlobal("location", { hash: ON_DESKTOP });
	expect(inDesktopWorker()).toBe(true);
	vi.stubGlobal("location", { hash: "" });
	expect(inDesktopWorker()).toBe(false);
});

it("keeps 2D canvases in ordinary memory and leaves other kinds alone", () => {
	const made = vi.fn();
	class Canvas {
		getContext(kind: string, options?: object) {
			made(this, kind, options);
		}
	}
	keepPicturesInMemory(Canvas);
	const canvas = new Canvas();
	canvas.getContext("2d", { alpha: false });
	canvas.getContext("webgl2");
	expect(made.mock.calls).toEqual([
		[canvas, "2d", { alpha: false, willReadFrequently: true }],
		[canvas, "webgl2", undefined],
	]);
});
