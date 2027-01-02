// @vitest-environment node
import { describe, expect, it } from "vitest";
import { LivePage } from "../scan/live";

function sheet(
	left = 40,
	top = 38,
	right = left + 160,
	bottom = 282,
	paper = 230,
	desk = 50,
) {
	const width = 240;
	const height = 320;
	const data = new Uint8ClampedArray(width * height * 4).fill(desk);
	for (let y = top; y < bottom; y++)
		data.fill(paper, 4 * (width * y + left), 4 * (width * y + right));
	for (let i = 3; i < data.length; i += 4) data[i] = 255;
	return { data, width, height };
}

const page = sheet();
const blank = sheet(0, 0, 0, 0);
const shifted = sheet(64);

describe("the live page outline", () => {
	it("uses preview coordinates and can show the outline without shooting", () => {
		const live = new LivePage();
		for (let i = 0; i < 10; i++) {
			const { quad, shoot } = live.sample(page, i * 200, false);
			expect(shoot).toBe(false);
			expect(quad?.[0].x).toBeCloseTo(40, -1);
			expect(quad?.[0].y).toBeCloseTo(38, -1);
			expect(quad?.[2].x).toBeCloseTo(200, -1);
			expect(quad?.[2].y).toBeCloseTo(282, -1);
		}
	});

	it("rejects blank, clipped, small and dark shapes and printed frames", () => {
		const border = sheet(40, 38, 200, 282, 35, 230);
		for (let y = 43; y < 277; y++)
			border.data.fill(
				230,
				4 * (border.width * y + 45),
				4 * (border.width * y + 195),
			);
		for (const scene of [
			blank,
			sheet(40, 0),
			sheet(6),
			sheet(70, 100, 170, 220),
			sheet(40, 38, 200, 282, 35, 230),
			border,
		]) {
			const live = new LivePage();
			for (let i = 0; i < 8; i++)
				expect(live.sample(scene, i * 200, true)).toEqual({
					quad: null,
					shoot: false,
				});
		}
	});
});

describe("steady capture", () => {
	it("requires six steady samples and a full second with auto enabled", () => {
		const live = new LivePage();
		const jitter = sheet(41);
		for (let i = 0; i < 10; i++)
			expect(live.sample(i % 2 ? jitter : page, i * 150, i >= 3).shoot).toBe(
				false,
			);
		expect(live.sample(page, 1500, true).shoot).toBe(true);

		const slower = new LivePage();
		for (let i = 0; i < 6; i++)
			expect(slower.sample(page, i * 300, true).shoot).toBe(i === 5);
	});

	it("starts over after a pause or a missing frame", () => {
		const live = new LivePage();
		for (const start of [0, 2000, 3200]) {
			for (let i = 0; i < 5; i++)
				expect(live.sample(page, start + i * 200, true).shoot).toBe(false);
			if (start === 2000) live.sample(blank, 3000, true);
		}
		expect(live.sample(page, 4200, true).shoot).toBe(true);
	});

	it("does not count a slow pan as steady", () => {
		const live = new LivePage();
		for (let i = 0; i < 16; i++)
			expect(live.sample(sheet(22 + i * 2), i * 200, true).shoot).toBe(false);
	});

	it("locks after one shot until the page is gone for several frames", () => {
		const live = new LivePage();
		for (let i = 0; i < 6; i++)
			expect(live.sample(page, i * 200, true).shoot).toBe(i === 5);
		live.captured();
		for (let i = 6; i < 24; i++)
			expect(
				live.sample(i === 8 || i === 9 ? blank : page, i * 200, i !== 7).shoot,
			).toBe(false);
		for (let i = 24; i < 27; i++) live.sample(blank, i * 200, true);
		for (let i = 27; i < 33; i++)
			expect(live.sample(page, i * 200, true).shoot).toBe(i === 32);
	});

	it("also locks after manual capture and rearms on sustained movement", () => {
		const live = new LivePage();
		live.sample(page, 0, false);
		live.captured();
		for (let i = 1; i <= 12; i++)
			expect(live.sample(i <= 2 ? shifted : page, i * 200, true).shoot).toBe(
				false,
			);
		for (let i = 13; i <= 20; i++)
			expect(live.sample(shifted, i * 200, true).shoot).toBe(i === 20);
	});
});
