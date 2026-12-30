// @vitest-environment jsdom
import { expect, it, vi } from "vitest";
import {
	androidCallWithToken,
	androidToken,
	cancelAndroidCall,
} from "../androidRequests";

it("accepts one reply for the owning picker and ignores stale or cancelled calls", async () => {
	const acceptPicker = vi.fn();
	window.__paperwrenAndroidExtras = {
		acceptPicker,
	} as unknown as Window["__paperwrenAndroidExtras"];
	const token = androidToken("save");
	const save = androidCallWithToken("__paperwrenSaved", token, () => true);
	const folder = androidCallWithToken("__paperwrenFolder", "other", () => true);
	window.__paperwrenFolder?.(token, null);
	window.__paperwrenSaved?.("old", 0);
	window.__paperwrenSaved?.(token, 1);
	window.__paperwrenSaved?.(token, 2);
	expect(await save).toBe(1);
	cancelAndroidCall("other");
	window.__paperwrenFolder?.("other", null);
	expect(await folder).toBeNull();
	expect(acceptPicker).toHaveBeenCalledOnce();
	const refused = androidCallWithToken("__paperwrenPhoto", "p", () => false);
	expect(await refused).toBeNull();
	window.__paperwrenAndroidExtras = undefined;
});

it("clears the timeout on success and ignores a provider that replies too late", async () => {
	vi.useFakeTimers();
	try {
		const read = androidCallWithToken("__paperwrenRead", "r", () => true, 50);
		window.__paperwrenRead?.("r", 10);
		expect(await read).toBe(10);
		expect(vi.getTimerCount()).toBe(0);
		const late = androidCallWithToken(
			"__paperwrenRead",
			"late",
			() => true,
			50,
		);
		vi.advanceTimersByTime(51);
		window.__paperwrenRead?.("late", 42);
		expect(await late).toBeNull();
	} finally {
		vi.useRealTimers();
	}
});

it("replaces an abandoned page's callback and keeps concurrent reads distinct", async () => {
	const stale = vi.fn();
	window.__paperwrenRead = stale;
	const first = androidCallWithToken("__paperwrenRead", "a", () => true);
	const second = androidCallWithToken("__paperwrenRead", "b", () => true);
	window.__paperwrenRead?.("b", 2);
	window.__paperwrenRead?.("a", 1);
	expect(await Promise.all([first, second])).toEqual([1, 2]);
	expect(stale).not.toHaveBeenCalled();
});
