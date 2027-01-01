// @vitest-environment jsdom
import { afterEach, describe, expect, it, vi } from "vitest";

/** A screen of this size, asked through matchMedia, and the module that
 * asks it. `turn` gives it another size, as a browser reports one. */
async function screenOf(width: number, height: number, isDesktop = false) {
	let size = { width, height };
	const lists = new Map<string, { matches: boolean; said?: () => void }>();
	const fits = (query: string) => {
		const [, side, least] = /\(min-(width|height): (\d+)px\)/.exec(query) ?? [];
		return size[side as "width" | "height"] >= Number(least);
	};
	vi.stubGlobal("matchMedia", (query: string) => {
		const list = {
			matches: fits(query),
			said: undefined as (() => void) | undefined,
			addEventListener: (_: string, then: () => void) => {
				list.said = then;
			},
		};
		lists.set(query, list);
		return list;
	});
	vi.resetModules();
	vi.doMock("../env", () => ({ isDesktop }));
	const { hasSideRoom } = await import("../sideRoom");
	const turn = (width: number, height: number) => {
		size = { width, height };
		const changed = [...lists].filter(([q, list]) => list.matches !== fits(q));
		for (const [q, list] of lists) list.matches = fits(q);
		for (const [, list] of changed) list.said?.();
	};
	return { hasSideRoom, turn };
}

afterEach(() => {
	document.body.replaceChildren();
	vi.unstubAllGlobals();
	vi.doUnmock("../env");
	vi.resetModules();
});

describe("room for the panel on a touch screen", () => {
	it("is there on a tablet held sideways, and not on a phone", async () => {
		for (const [width, height, room] of [
			[1280, 800, true],
			[1024, 768, true],
			[960, 552, true],
			[800, 1200, false],
			[900, 700, false],
			// As wide as a small tablet, but there is no height to spare.
			[932, 430, false],
			[1000, 460, false],
			[390, 800, false],
		] as const) {
			const { hasSideRoom } = await screenOf(width, height);
			expect(hasSideRoom(), `${width} by ${height}`).toBe(room);
		}
	});

	it("comes and goes as the screen is turned", async () => {
		const { hasSideRoom, turn } = await screenOf(1280, 800);
		turn(800, 1280);
		expect(hasSideRoom()).toBe(false);
		turn(1280, 800);
		expect(hasSideRoom()).toBe(true);
		turn(1280, 400);
		expect(hasSideRoom()).toBe(false);
	});

	it("stays while the keyboard is up, until the screen is turned", async () => {
		const { hasSideRoom, turn } = await screenOf(1280, 800);
		const note = document.createElement("textarea");
		document.body.append(note);
		note.focus();
		turn(1280, 420);
		expect(hasSideRoom()).toBe(true);
		// The field is left a moment before the keyboard has gone.
		note.blur();
		expect(hasSideRoom()).toBe(true);
		turn(1280, 800);
		expect(hasSideRoom()).toBe(true);
		note.focus();
		turn(800, 900);
		expect(hasSideRoom()).toBe(false);
	});

	it("does not come with the keyboard of a phone held sideways", async () => {
		const { hasSideRoom, turn } = await screenOf(1000, 460);
		const find = document.createElement("input");
		document.body.append(find);
		find.focus();
		turn(1000, 200);
		expect(hasSideRoom()).toBe(false);
	});

	it("is not what a computer's layout asks", async () => {
		const { hasSideRoom } = await screenOf(1280, 800, true);
		expect(hasSideRoom()).toBe(false);
	});
});
