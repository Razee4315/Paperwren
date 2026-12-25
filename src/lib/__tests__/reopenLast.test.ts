// @vitest-environment jsdom
import { afterEach, describe, expect, it, vi } from "vitest";
import { chooseReopen, restartedAfterCrash } from "../reopenLast";
import type { RecentEntry } from "../types";

function entry(id: string, openedAt: number, unavailable = false): RecentEntry {
	return {
		id,
		name: `${id}.pdf`,
		format: "pdf",
		size: 1,
		reopen: { kind: "uri", uri: `content://p/${id}` },
		openedAt,
		pinned: false,
		...(unavailable ? { unavailable: true } : {}),
	};
}

afterEach(() => {
	window.__paperwrenAndroidExtras = undefined;
});

describe("chooseReopen", () => {
	it("opens the latest document that can be reached", () => {
		const crashed = vi.fn(() => false);
		const choice = chooseReopen({
			busy: false,
			arriving: false,
			recents: [entry("a", 1), entry("b", 3, true), entry("c", 2)],
			crashed,
		});
		expect(choice).toEqual({ kind: "open", entry: entry("c", 2) });
		expect(crashed).toHaveBeenCalledTimes(1);
	});

	it("leaves it closed once after the page died", () => {
		const choice = chooseReopen({
			busy: false,
			arriving: false,
			recents: [entry("a", 1)],
			crashed: () => true,
		});
		expect(choice).toEqual({ kind: "skip", entry: entry("a", 1) });
	});

	it("does not spend the shell's answer when nothing would open", () => {
		const crashed = vi.fn(() => true);
		expect(
			chooseReopen({
				busy: true,
				arriving: false,
				recents: [entry("a", 1)],
				crashed,
			}),
		).toEqual({ kind: "none" });
		expect(
			chooseReopen({
				busy: false,
				arriving: true,
				recents: [entry("a", 1)],
				crashed,
			}),
		).toEqual({ kind: "none" });
		expect(
			chooseReopen({
				busy: false,
				arriving: false,
				recents: [entry("a", 1, true)],
				crashed,
			}),
		).toEqual({ kind: "none" });
		expect(crashed).not.toHaveBeenCalled();
	});
});

describe("restartedAfterCrash", () => {
	it("says no without the shell, or with an older one", () => {
		expect(restartedAfterCrash()).toBe(false);
		window.__paperwrenAndroidExtras = {} as unknown as NonNullable<
			Window["__paperwrenAndroidExtras"]
		>;
		expect(restartedAfterCrash()).toBe(false);
	});

	it("passes on the shell's one-time answer", () => {
		let pending = true;
		window.__paperwrenAndroidExtras = {
			restartedAfterCrash: () => {
				const was = pending;
				pending = false;
				return was;
			},
		} as unknown as NonNullable<Window["__paperwrenAndroidExtras"]>;
		expect(restartedAfterCrash()).toBe(true);
		expect(restartedAfterCrash()).toBe(false);
	});

	it("says no when the bridge throws", () => {
		window.__paperwrenAndroidExtras = {
			restartedAfterCrash: () => {
				throw new Error("gone");
			},
		} as unknown as NonNullable<Window["__paperwrenAndroidExtras"]>;
		expect(restartedAfterCrash()).toBe(false);
	});
});
