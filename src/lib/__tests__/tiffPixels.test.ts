import { describe, expect, it } from "vitest";
import { type Ifd, type Utif, drawTiff, shrinkFor } from "../tiffPixels";

const page = (width: number, height: number, bits = 1, samples = 1): Ifd => ({
	width,
	height,
	t256: [width],
	t257: [height],
	t258: Array(samples).fill(bits),
	t262: [samples > 1 ? 2 : 1],
	t277: [samples],
});

describe("how large a TIFF page is drawn", () => {
	it("A4 and Letter at 600 dpi as they are", () => {
		expect(shrinkFor(page(4960, 7016), 8)).toBe(1);
		expect(shrinkFor(page(5100, 6600, 8, 3), 8)).toBe(1);
		expect(shrinkFor(page(5100, 6600), undefined)).toBe(1);
	});
	it("smaller where there is little memory, or it is larger still", () => {
		expect(shrinkFor(page(4960, 7016), 4)).toBe(2);
		expect(shrinkFor(page(3307, 4677), 2)).toBe(1);
		expect(shrinkFor(page(9921, 14031), 8)).toBe(2);
		// A long plan: no side past what a webview can draw.
		expect(shrinkFor(page(40_000, 400), 8)).toBe(3);
	});
	it("not at all past what can be held, and that is not called damage", () => {
		expect(() => shrinkFor(page(9921, 14031, 8, 3), 8)).toThrow(
			expect.objectContaining({ name: "TooLarge" }),
		);
		expect(() => shrinkFor(page(400_000, 400), 8)).toThrow(
			expect.objectContaining({ name: "TooLarge" }),
		);
		expect(() => shrinkFor(page(0, 10))).toThrow("corrupt");
	});
});

describe("drawing a page band by band", () => {
	/** Grey, a byte a pixel, as the library turns it into colours. */
	const utif: Utif = {
		decode: () => [],
		decodeImage: () => {},
		toRGBA8: (ifd) => {
			const out = new Uint8Array(ifd.width * ifd.height * 4);
			for (let i = 0; i < ifd.width * ifd.height; i++)
				out.set([ifd.data?.[i] ?? 0, 7, 9, 255], i * 4);
			return out;
		},
	};
	const draw = (ifd: Ifd, shrink: number) => {
		let size = [0, 0];
		const rows: number[][] = [];
		drawTiff(
			utif,
			ifd,
			shrink,
			(w, h) => {
				size = [w, h];
			},
			(rgba, top, count) => {
				expect(top).toBe(rows.length);
				for (let y = 0; y < count; y++)
					rows.push([...rgba.subarray(y * size[0] * 4, (y + 1) * size[0] * 4)]);
			},
		);
		return { size, rows };
	};

	it("keeps every line in its place", () => {
		const ifd = page(3, 150, 8);
		ifd.data = Uint8Array.from({ length: 450 }, (_, i) => Math.floor(i / 3));
		const { size, rows } = draw(ifd, 1);
		expect(size).toEqual([3, 150]);
		expect(rows.map((row) => row[0])).toEqual(
			Array.from({ length: 150 }, (_, y) => y),
		);
	});

	it("averages where it draws smaller", () => {
		const ifd = page(5, 4, 8);
		ifd.data = new Uint8Array([
			0, 100, 255, 255, 9, 100, 200, 255, 255, 9, 0, 0, 10, 20, 9, 0, 0, 30, 40,
			9,
		]);
		expect(draw(ifd, 2)).toEqual({
			size: [2, 2],
			rows: [
				[100, 7, 9, 255, 255, 7, 9, 255],
				[0, 7, 9, 255, 25, 7, 9, 255],
			],
		});
	});
});
