// @vitest-environment jsdom
import { afterEach, describe, expect, it, vi } from "vitest";
import { newWindow, windowFileOf } from "../windows";

// A computer's layout in the browser, as the dev server's ?desktop.
vi.mock("../env", () => ({ isDesktop: true, isTauri: false }));

afterEach(() => {
	window.__paperwrenTestWindows = undefined;
});

describe("windowFileOf", () => {
	it("moves nothing in the browser without the test hook", () => {
		expect(windowFileOf({ reopen: { kind: "browser", key: "k1" } })).toBe(null);
	});

	it("hands over the stored file's key with the test hook", () => {
		window.__paperwrenTestWindows = [];
		expect(windowFileOf({ reopen: { kind: "browser", key: "k1" } })).toBe("k1");
		expect(
			windowFileOf({ reopen: { kind: "uri", uri: "content://docs/1" } }),
		).toBe(null);
	});
});

describe("newWindow", () => {
	it("never acknowledges a tab move swallowed by a concurrent shortcut", async () => {
		const asked: string[][] = [];
		window.__paperwrenTestWindows = asked;
		let move: Promise<void> | undefined;
		const push = asked.push.bind(asked);
		asked.push = (...files) => {
			move = newWindow(["moving"]);
			return push(...files);
		};
		await newWindow();
		asked.push = push;
		await expect(move).rejects.toThrow("No destination window");
		expect(asked).toHaveLength(1);
		await newWindow(["moving"]);
		expect(asked[1]).toEqual(["moving"]);
	});

	it("asks once for each window, with its documents", async () => {
		const asked: string[][] = [];
		window.__paperwrenTestWindows = asked;
		await newWindow();
		await newWindow(["k1"]);
		expect(asked).toEqual([[], ["k1"]]);
	});
});
