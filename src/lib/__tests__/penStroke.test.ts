import {
	type PenSample,
	type PenStroke,
	THINNEST,
	WIDEST,
	addSample,
	drawPieces,
	drawTail,
	wantedWidth,
} from "@/screens/tools/penStroke";
import { describe, expect, it } from "vitest";

const VIEW = { scale: 1, x: 0, y: 0 };
const sample = (x: number, at: number, kind = "touch"): PenSample => ({
	x,
	y: 0,
	at,
	pressure: 0.5,
	kind,
});

/** Draw a line of samples as the pad does. */
function line(xs: number[], step: number, kind = "touch"): PenStroke {
	const stroke: PenStroke = { points: [], width: 4 };
	let last: PenSample | null = null;
	xs.forEach((x, i) => {
		const now = sample(x, i * step, kind);
		if (addSample(stroke, now, last, (s) => [s.x, s.y])) last = now;
	});
	return stroke;
}

/** Counts what is drawn, and remembers where the last curve ended. */
function paper() {
	const drawn = { curves: 0, lines: 0, end: [0, 0] };
	const ctx = {
		beginPath() {},
		stroke() {},
		moveTo() {},
		lineTo(x: number, y: number) {
			drawn.lines++;
			drawn.end = [x, y];
		},
		quadraticCurveTo(_a: number, _b: number, x: number, y: number) {
			drawn.curves++;
			drawn.end = [x, y];
		},
	} as unknown as CanvasRenderingContext2D;
	return { ctx, drawn };
}

describe("the signature pad's pen", () => {
	it("leaves out the finger's jitter", () => {
		expect(line([0, 0.4, 0.8, 5], 8).points).toHaveLength(2);
	});

	it("keeps one width for a mouse", () => {
		for (const point of line([0, 5, 60, 70], 8, "mouse").points)
			expect(point).toHaveLength(2);
	});

	it("runs thinner under a fast finger, and never past its limits", () => {
		const slow = line([0, 3, 6, 9, 12, 15, 18, 21], 16).points.at(-1)?.[2];
		const fast = line([0, 30, 60, 90, 120, 150, 180], 8).points.at(-1)?.[2];
		expect(fast).toBeLessThan(slow ?? 0);
		expect(fast).toBeGreaterThanOrEqual(THINNEST);
		expect(slow).toBeLessThanOrEqual(WIDEST);
	});

	it("follows a pen's pressure", () => {
		const press = (pressure: number) =>
			wantedWidth({ ...sample(0, 0, "pen"), pressure }, 1);
		expect(press(0.1)).toBeLessThan(press(0.9));
		expect(press(1)).toBe(WIDEST);
	});

	it("draws only the newest pieces, and the end reaches the pen", () => {
		const stroke = line([0, 10, 20, 30, 40], 8, "mouse");
		const { ctx, drawn } = paper();
		let next = drawPieces(ctx, stroke, "#000", VIEW);
		expect(drawn.curves).toBe(3);
		expect(drawn.end).toEqual([35, 0]);
		stroke.points.push([50, 0]);
		next = drawPieces(ctx, stroke, "#000", VIEW, next);
		expect(drawn.curves).toBe(4);
		expect(drawPieces(ctx, stroke, "#000", VIEW, next)).toBe(next);
		expect(drawn.curves).toBe(4);
		const [x, , w] = drawTail(ctx, stroke, "#000", VIEW, [[58, 0]]);
		expect(drawn.end).toEqual([58, 0]);
		// The box to clear holds the whole of it, from the last piece on.
		expect(x).toBeLessThanOrEqual(43);
		expect(x + w).toBeGreaterThanOrEqual(60);
	});

	it("draws a tap as a dot", () => {
		const { ctx, drawn } = paper();
		drawTail(ctx, line([7], 8), "#000", VIEW);
		expect(drawn.lines).toBeGreaterThan(0);
	});
});
