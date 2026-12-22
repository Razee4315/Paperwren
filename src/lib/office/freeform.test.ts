import { describe, expect, it } from "vitest";
import type { Props } from "./escher";
import { freeform } from "./freeform";

const le = (v: number, size: number) =>
	Array.from({ length: size }, (_, i) => (v >> (8 * i)) & 255);
const array = (size: number, values: number[], each = 1) => [
	...le(values.length / each, 2),
	...le(values.length / each, 2),
	...le(size, 2),
	...values.flatMap((v) => le(v, size / each)),
];

/** A shape's table with a 200 by 100 box, as readProps gives it. */
function shape(points: number[], segments?: number[], size = 8) {
	const first = array(size, points, 2);
	const second = segments ? array(2, segments) : [];
	const props: Props = {
		values: new Map([
			[0x142, 200],
			[0x143, 100],
		]),
		data: new Map([[0x145, [0, first.length]]]),
	};
	if (segments)
		props.data.set(0x146, [first.length, first.length + second.length]);
	return [new Uint8Array([...first, ...second]), props] as const;
}

describe("hand-drawn outlines in a .ppt", () => {
	it("reads lines, curves and closed parts, in the box's own px", () => {
		const read = freeform(
			...shape(
				[0, 0, 200, 0, 200, 100, 100, 100, 0, 50],
				[0x4000, 0x0001, 0x2001, 0x6001, 0x8000],
			),
			100,
			100,
		);
		expect(read).toEqual([
			{
				d: "M0 0L100 0C100 100 50 100 0 50Z",
				w: 100,
				h: 100,
				fill: true,
				stroke: true,
			},
		]);
	});

	it("keeps a part that is only outline or only colour apart", () => {
		const read = freeform(
			...shape(
				[0, 0, 200, 100, 0, 100, 200, 0],
				[0x4000, 0xab00, 1, 0x8000, 0x4000, 0xaa00, 1, 0x8000],
			),
			200,
			100,
		);
		expect(read?.map((p) => [p.d, p.fill, p.stroke])).toEqual([
			["M0 0L200 100", true, false],
			["M0 100L200 0", false, true],
		]);
	});

	it("takes points alone as a closed shape, and short ones too", () => {
		expect(freeform(...shape([0, 0, 200, 0, 0, 100]), 200, 100)?.[0].d).toBe(
			"M0 0L200 0 0 100Z",
		);
		expect(
			freeform(...shape([0, 0, 200, 0, 0, 100], undefined, 4), 200, 100)?.[0].d,
		).toBe("M0 0L200 0 0 100Z");
	});

	it("leaves arcs, formulas and broken lists to the plain box", () => {
		const square = [0, 0, 200, 0, 200, 100];
		expect(freeform(...shape(square, [0x4000, 0xa402]), 9, 9)).toBeUndefined();
		expect(freeform(...shape(square, [0x4000, 0x0009]), 9, 9)).toBeUndefined();
		expect(freeform(...shape([0, 0, 0x80000001 | 0, 0]), 9, 9)).toBeUndefined();
		expect(
			freeform(new Uint8Array(), { values: new Map(), data: new Map() }, 9, 9),
		).toBeUndefined();
	});
});
