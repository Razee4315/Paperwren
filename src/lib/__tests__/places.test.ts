import { describe, expect, it } from "vitest";
import { PLACES_KEPT, normalizePlaces, placeKey, putPlace } from "../places";
import type { Position } from "../types";

const on = (page: number): Position => ({
	kind: "pdf",
	page,
	top: 700,
	left: 0,
	scale: "page-width",
	rotation: 0,
});
const keyOf = (n: number) => n.toString(16).padStart(32, "0");
const read = (bytes: Uint8Array) => (offset: number, length: number) =>
	bytes.subarray(offset, offset + length);
const code = (bytes: Uint8Array) => placeKey(bytes.length, read(bytes));

describe("places in files opened for one visit", () => {
	it("knows a file again by its contents, whatever its size", async () => {
		for (const size of [10, 128 * 1024, 300 * 1024]) {
			const bytes = new Uint8Array(size).map((_, i) => i % 251);
			const key = await code(bytes);
			expect(key).toMatch(/^[0-9a-f]{32}$/);
			expect(await code(bytes.slice())).toBe(key);
			const start = bytes.slice();
			start[0] ^= 1;
			expect(await code(start)).not.toBe(key);
			const end = bytes.slice();
			end[size - 1] ^= 1;
			expect(await code(end)).not.toBe(key);
			expect(await code(bytes.subarray(0, size - 1))).not.toBe(key);
		}
	});

	it("reads only the two ends of a large file", async () => {
		const asked: Array<[number, number]> = [];
		const size = 400 * 1024 * 1024;
		await placeKey(size, (offset, length) => {
			asked.push([offset, length]);
			return new Uint8Array(length);
		});
		expect(asked).toEqual([
			[0, 65536],
			[size - 65536, 65536],
		]);
	});

	it("keeps the files read last, up to the limit", () => {
		let all = {};
		for (let i = 0; i < PLACES_KEPT; i++)
			all = putPlace(all, keyOf(i), on(i), i);
		all = putPlace(all, keyOf(0), on(9), 1000);
		all = putPlace(all, keyOf(999), on(3), 1001);
		expect(Object.keys(all)).toHaveLength(PLACES_KEPT);
		expect(all).toHaveProperty(keyOf(0));
		expect(all).toHaveProperty(keyOf(999));
		expect(all).not.toHaveProperty(keyOf(1));
	});

	it("remembers that the reader was told, while they read on", () => {
		let all = putPlace({}, keyOf(1), on(4), 5, true);
		all = putPlace(all, keyOf(1), on(6), 6);
		all = putPlace(all, keyOf(2), on(1), 7);
		expect(all[keyOf(1)]).toEqual({ position: on(6), at: 6, told: true });
		expect(all[keyOf(2)]).toEqual({ position: on(1), at: 7 });
		expect(normalizePlaces(all)).toEqual(all);
		expect(
			normalizePlaces({ [keyOf(1)]: { position: on(4), at: 5, told: "yes" } }),
		).toEqual({ [keyOf(1)]: { position: on(4), at: 5 } });
	});

	it("drops what is not sound in the store", () => {
		expect(normalizePlaces(null)).toEqual({});
		expect(normalizePlaces([1])).toEqual({});
		expect(
			normalizePlaces({
				[keyOf(1)]: { position: on(4), at: 5 },
				[keyOf(2)]: { position: { kind: "nonsense" }, at: 5 },
				[keyOf(3)]: null,
				"holiday plans.pdf": { position: on(4), at: 5 },
			}),
		).toEqual({ [keyOf(1)]: { position: on(4), at: 5 } });
	});
});
