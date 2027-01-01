// @vitest-environment jsdom
import { act, createElement } from "react";
import { type Root, createRoot } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { besideSpot, samePlace, useItemSteps } from "./itemSteps";

interface Mark {
	id: string;
	n?: number;
	fixed?: boolean;
}

let root: Root;
let steps: ReturnType<typeof useItemSteps<Mark>>;
function Probe() {
	steps = useItemSteps<Mark>((item) => !!item.fixed);
	return null;
}
const ids = () => steps.items.map((item) => item.id).join("");
const add = (id: string, more: Partial<Mark> = {}) =>
	act(() => steps.edit((list) => [...list, { id, ...more }]));
const set = (n: number, as?: string, lasting?: boolean) =>
	act(() => steps.edit((list) => list.map((i) => ({ ...i, n })), as, lasting));

beforeEach(() => {
	vi.useFakeTimers();
	(globalThis as Record<string, unknown>).IS_REACT_ACT_ENVIRONMENT = true;
	root = createRoot(document.createElement("div"));
	act(() => root.render(createElement(Probe)));
});
afterEach(() => {
	act(() => root.unmount());
	vi.useRealTimers();
});

describe("Undo and Redo of marks", () => {
	it("steps back and forward, and a new change drops what was undone", () => {
		add("a");
		add("b");
		act(() => steps.undo());
		expect([ids(), steps.canUndo, steps.canRedo]).toEqual(["a", true, true]);
		act(() => steps.redo());
		expect(ids()).toBe("ab");
		act(() => steps.undo());
		add("c");
		expect([ids(), steps.canRedo]).toEqual(["ac", false]);
		act(() => steps.redo());
		expect(ids()).toBe("ac");
	});

	it("does nothing with no step to go to", () => {
		act(() => steps.undo());
		act(() => steps.redo());
		expect([ids(), steps.canUndo, steps.canRedo]).toEqual(["", false, false]);
	});

	it("takes a held arrow key as one step, and a later press as another", () => {
		add("a");
		set(1, "keys:a");
		set(2, "keys:a");
		vi.advanceTimersByTime(1500);
		set(3, "keys:a");
		act(() => steps.undo());
		expect(steps.items[0].n).toBe(2);
		act(() => steps.undo());
		expect(steps.items[0].n).toBeUndefined();
	});

	it("keeps what is typed in one go together however slowly", () => {
		add("a");
		set(1, "text:a:1", true);
		vi.advanceTimersByTime(60_000);
		set(2, "text:a:1", true);
		set(3, "text:a:2", true);
		act(() => steps.undo());
		expect(steps.items[0].n).toBe(2);
		act(() => steps.undo());
		expect(steps.items[0].n).toBeUndefined();
	});

	it("does not join a change made after Undo to the step before it", () => {
		add("a");
		set(1, "text:a:1", true);
		act(() => steps.undo());
		set(5, "text:a:1", true);
		act(() => steps.undo());
		expect([ids(), steps.items[0].n]).toEqual(["a", undefined]);
	});

	it("leaves a digital signature where it is", () => {
		add("a");
		act(() => steps.settle((list) => [...list, { id: "D", fixed: true }]));
		expect(steps.canRedo).toBe(false);
		act(() => steps.undo());
		expect(ids()).toBe("D");
		act(() => steps.settle((list) => list.filter((i) => !i.fixed)));
		act(() => steps.redo());
		expect(ids()).toBe("a");
	});

	it("measures every step again when the face of the text changes", () => {
		add("a", { n: 1 });
		add("b", { n: 1 });
		act(() => steps.settle((list) => list.map((i) => ({ ...i, n: 9 }))));
		act(() => steps.undo());
		expect(steps.items).toEqual([{ id: "a", n: 9 }]);
	});

	it("forgets the oldest steps", () => {
		for (let n = 0; n < 130; n++) set(n);
		add("a");
		let back = 0;
		while (steps.canUndo) {
			act(() => steps.undo());
			back++;
		}
		expect(back).toBe(100);
	});
});

describe("where a copy goes", () => {
	const page: [number, number] = [600, 800];
	const at = (x: number, y: number, w = 0.2, h = 0.05) => ({
		id: "a",
		page: 0,
		x,
		y,
		w,
		h,
	});

	it("is a little down and to the right", () => {
		const spot = besideSpot(at(0.1, 0.1), [], page);
		expect(spot.x).toBeCloseTo(0.1 + 14 / 600);
		expect(spot.y).toBeCloseTo(0.1 + 14 / 800);
	});

	it("stays on the page and off the first one at every edge", () => {
		for (const x of [0, 0.4, 0.8])
			for (const y of [0, 0.5, 0.95]) {
				const from = at(x, y);
				const spot = besideSpot(from, [from], page);
				expect(spot.x).toBeGreaterThanOrEqual(0);
				expect(spot.y).toBeGreaterThanOrEqual(0);
				expect(spot.x + 0.2).toBeLessThanOrEqual(1.000001);
				expect(spot.y + 0.05).toBeLessThanOrEqual(1.000001);
				expect(Math.abs(spot.x - x) + Math.abs(spot.y - y)).toBeGreaterThan(
					0.01,
				);
			}
	});

	it("does not lie exactly over a copy made before", () => {
		const from = at(0.1, 0.1);
		const all = [from];
		for (let n = 0; n < 12; n++) {
			const spot = besideSpot(from, all, page);
			for (const other of all)
				expect(
					Math.abs(other.x - spot.x) + Math.abs(other.y - spot.y),
				).toBeGreaterThan(0.01);
			all.push({ ...from, ...spot });
		}
	});

	it("gives a mark as large as the page the place it can", () => {
		expect(besideSpot(at(0, 0, 1, 1), [], page)).toEqual({ x: 0, y: 0 });
	});
});

describe("the same place on another page", () => {
	const a4: [number, number] = [595, 842];
	// Initials by the bottom right corner: 30 points from either edge.
	const initials = {
		x: (595 - 30 - 72) / 595,
		y: (842 - 30 - 24) / 842,
		w: 72 / 595,
		h: 24 / 842,
	};

	it("is the same on a page of the same size", () => {
		const spot = samePlace(initials, a4, a4);
		for (const side of ["x", "y", "w", "h"] as const)
			expect(spot[side]).toBeCloseTo(initials[side]);
	});

	it("keeps its size and its distance from the corner on any other", () => {
		for (const to of [
			[612, 792],
			[842, 595],
			[298, 420],
		] as Array<[number, number]>) {
			const spot = samePlace(initials, a4, to);
			expect(spot.w * to[0]).toBeCloseTo(72);
			expect(spot.h * to[1]).toBeCloseTo(24);
			expect((1 - spot.x - spot.w) * to[0]).toBeCloseTo(30);
			expect((1 - spot.y - spot.h) * to[1]).toBeCloseTo(30);
		}
	});

	it("leaves a mark in the middle in the middle, and fits a small page", () => {
		const middle = { x: 0.25, y: 0.1, w: 0.5, h: 0.1 };
		const spot = samePlace(middle, a4, [842, 595]);
		expect(spot.x + spot.w / 2).toBeCloseTo(0.5);
		const tiny = samePlace(middle, a4, [200, 200]);
		expect(tiny.w).toBeLessThanOrEqual(1);
		expect(tiny.x).toBeGreaterThanOrEqual(0);
		expect(tiny.x + tiny.w).toBeLessThanOrEqual(1.000001);
		expect((tiny.w * 200) / (tiny.h * 200)).toBeCloseTo(
			(0.5 * 595) / (0.1 * 842),
		);
	});
});
