// @vitest-environment node
import type { ReadLine } from "@/lib/ocr";
import { beforeEach, expect, it, vi } from "vitest";
import { readPage } from "./readPage";
import type { ReadSource } from "./readSource";

const { turnedPage } = vi.hoisted(() => ({ turnedPage: vi.fn() }));
vi.mock("./readSource", () => ({ READING_DPI: 200, turnedPage }));

const row = (level: number, box: number[], conf: number, text = "") =>
	[level, 1, 1, 1, 1, 1, ...box, conf, text].join("\t");
/** A table of three lines of four words; `tall` ones run down the page. */
const table = (sure: number, tall = false) =>
	[0, 1, 2]
		.flatMap((line) => [
			row(4, tall ? [line * 40, 0, 20, 400] : [0, line * 40, 400, 20], -1),
			...["The", "library", "stays", "open"].map((text, i) =>
				row(
					5,
					tall ? [line * 40, i * 100, 20, 90] : [i * 100, line * 40, 90, 20],
					sure,
					text,
				),
			),
		])
		.join("\n");

const source = (over: Partial<ReadSource> = {}): ReadSource => ({
	name: "scan.pdf",
	pages: 1,
	ownLines: async () => null,
	picture: async () => ({
		bytes: new Uint8Array([1]),
		width: 1000,
		height: 1000,
	}),
	...over,
});
const watch = {
	live: () => true,
	onPicture: () => {},
	onProgress: () => {},
};

beforeEach(() => {
	turnedPage.mockReset();
	turnedPage.mockImplementation(async () => ({
		bytes: new Uint8Array([2]),
		width: 1000,
		height: 1000,
	}));
});

it("reads a level page once", async () => {
	const read = vi.fn(async () => table(95));
	const page = await readPage(source(), 0, { read }, watch);
	expect(read).toHaveBeenCalledTimes(1);
	expect(turnedPage).not.toHaveBeenCalled();
	expect(page?.lines.map((line) => line.text)).toEqual(
		Array(3).fill("The library stays open"),
	);
	expect(page?.lines[0].angle).toBeUndefined();
});

it("reads a tilted page from a level copy, and its words lean on the page", async () => {
	const read = vi.fn(async () => table(95));
	const angle = { tilt: -5, side: 85, sideways: false, plain: 0 };
	const page = await readPage(
		source({
			picture: async () => ({
				bytes: new Uint8Array([1]),
				width: 1000,
				height: 1000,
				angle,
			}),
		}),
		0,
		{ read },
		watch,
	);
	expect(turnedPage.mock.calls.map(([, turn]) => turn)).toEqual([-5]);
	expect(page?.lines[0].angle).toBe(5);
});

it("turns a page whose lines came out upright, the way its words say", async () => {
	// Words running down the page are read well, but with no place on it.
	const down = vi
		.fn()
		.mockResolvedValueOnce(table(95, true))
		.mockResolvedValue(table(95));
	const one = await readPage(source(), 0, { read: down }, watch);
	expect(turnedPage.mock.calls.map(([, turn]) => turn)).toEqual([-90]);
	expect(one?.lines[0].angle).toBe(90);

	// Words running up it make little sense until they are turned.
	turnedPage.mockClear();
	const up = vi
		.fn()
		.mockResolvedValueOnce(table(40, true))
		.mockResolvedValue(table(95));
	const two = await readPage(source(), 0, { read: up }, watch);
	expect(turnedPage.mock.calls.map(([, turn]) => turn)).toEqual([90]);
	expect(two?.lines[0].angle).toBe(-90);
});

it("gives the back of a sheet no words", async () => {
	const scraps = await readPage(
		source(),
		0,
		{ read: async () => table(40) },
		watch,
	);
	expect(scraps).toEqual({ lines: [], own: false });
});

it("gives a page its own words, and stops when told to", async () => {
	const own = [{ text: "Its own" }] as ReadLine[];
	const read = vi.fn(async () => table(95));
	expect(
		await readPage(source({ ownLines: async () => own }), 0, { read }, watch),
	).toEqual({ lines: own, own: true });
	expect(
		await readPage(source(), 0, { read }, { ...watch, live: () => false }),
	).toBeNull();
	expect(read).not.toHaveBeenCalled();
});
