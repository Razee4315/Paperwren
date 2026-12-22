import { type FieldBox, fieldReach } from "@/screens/tools/fieldReach";
import { nextStep } from "@/screens/tools/zoomSteps";
import { describe, expect, it } from "vitest";

const PAGE = 400;
/** A box given in pixels of a page 400 by 400. */
const px = (x: number, y: number, w: number, h: number): FieldBox => ({
	x: x / PAGE,
	y: y / PAGE,
	w: w / PAGE,
	h: h / PAGE,
});
const reach = (fields: FieldBox[]) =>
	fieldReach(fields, PAGE, PAGE).map(
		(r) =>
			r && {
				left: r.x * PAGE,
				top: r.y * PAGE,
				right: (r.x + r.w) * PAGE,
				bottom: (r.y + r.h) * PAGE,
			},
	);

describe("the area of a form field that answers a finger", () => {
	it("is a finger's size around a small field on its own", () => {
		const [box] = reach([px(100, 100, 10, 10)]);
		expect(box?.left).toBeCloseTo(83);
		expect(box?.right).toBeCloseTo(127);
		expect(box?.top).toBeCloseTo(83);
		expect(box?.bottom).toBeCloseTo(127);
	});

	it("is left alone for a field large enough", () => {
		expect(reach([px(100, 100, 80, 50)])).toEqual([null]);
	});

	it("stops half way to a neighbour, so none overlap", () => {
		const [a, b] = reach([px(100, 100, 10, 10), px(130, 100, 10, 10)]);
		expect(a?.right).toBeCloseTo(120);
		expect(b?.left).toBeCloseTo(120);
		// Nothing holds them back up and down.
		expect(a?.top).toBeCloseTo(83);
		const [c, d] = reach([px(50, 100, 200, 12), px(50, 120, 200, 12)]);
		expect(c?.bottom).toBeCloseTo(116);
		expect(d?.top).toBeCloseTo(116);
	});

	it("does not cover a large neighbour, nor leave the page", () => {
		const [small] = reach([px(2, 100, 10, 10), px(20, 80, 100, 60)]);
		expect(small?.left).toBeCloseTo(0);
		expect(small?.right).toBeCloseTo(16);
	});

	it("never overlaps in a grid of tick boxes", () => {
		const boxes = [0, 1, 2, 3].flatMap((row) =>
			[0, 1, 2].map((col) => px(40 + col * 25, 40 + row * 18, 9, 9)),
		);
		const areas = reach(boxes);
		for (const [i, a] of areas.entries())
			for (const [j, b] of areas.entries()) {
				if (i >= j || !a || !b) continue;
				const apart =
					a.right <= b.left + 0.01 ||
					b.right <= a.left + 0.01 ||
					a.bottom <= b.top + 0.01 ||
					b.bottom <= a.top + 0.01;
				expect(apart, `${i} and ${j}`).toBe(true);
			}
	});
});

describe("the zoom buttons", () => {
	it("go to the next step, also from between two", () => {
		expect(nextStep(1, 1)).toBe(1.25);
		expect(nextStep(1.7, 1)).toBe(2);
		expect(nextStep(1.7, -1)).toBe(1.5);
		expect(nextStep(4, 1)).toBe(4);
		expect(nextStep(1, -1)).toBe(1);
	});
});
