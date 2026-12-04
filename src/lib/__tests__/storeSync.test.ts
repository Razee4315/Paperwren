import { describe, expect, it, vi } from "vitest";
import {
	browserKeyOf,
	keyOf,
	onStoreChanged,
	onStoreChangedUnder,
	storeChanged,
} from "../storeSync";

describe("keyOf", () => {
	it("reads the key a store event names", () => {
		expect(keyOf({ key: "settings_v2" })).toBe("settings_v2");
		expect(keyOf({ key: "marks_abc" })).toBe("marks_abc");
	});

	it("refuses anything that is not a usable key", () => {
		expect(keyOf(null)).toBeNull();
		expect(keyOf(undefined)).toBeNull();
		expect(keyOf("settings_v2")).toBeNull();
		expect(keyOf({ key: 3 })).toBeNull();
		expect(keyOf({ key: "" })).toBeNull();
		expect(keyOf({ key: "x".repeat(257) })).toBeNull();
	});
});

describe("browserKeyOf", () => {
	it("maps the browser's own keys to store keys", () => {
		expect(browserKeyOf("paperwren.recents")).toBe("recents");
		expect(browserKeyOf("paperwren.marks_k1")).toBe("marks_k1");
	});

	it("ignores other keys and a cleared storage", () => {
		expect(browserKeyOf(null)).toBeNull();
		expect(browserKeyOf("other.recents")).toBeNull();
		expect(browserKeyOf("paperwren.")).toBeNull();
	});
});

describe("storeChanged", () => {
	it("tells only those listening for that exact key", () => {
		const settings = vi.fn();
		const recents = vi.fn();
		const stopA = onStoreChanged("settings_v2", settings);
		const stopB = onStoreChanged("recents", recents);
		storeChanged("settings_v2");
		expect(settings).toHaveBeenCalledTimes(1);
		expect(recents).not.toHaveBeenCalled();
		stopA();
		stopB();
	});

	it("tells those listening under a prefix, with the whole key", () => {
		const marks = vi.fn();
		const stop = onStoreChangedUnder("marks_", marks);
		storeChanged("marks_doc1");
		storeChanged("settings_v2");
		expect(marks).toHaveBeenCalledTimes(1);
		expect(marks).toHaveBeenCalledWith("marks_doc1");
		stop();
	});

	it("stops telling a listener once it has stopped", () => {
		const heard = vi.fn();
		const stop = onStoreChanged("notes", heard);
		stop();
		storeChanged("notes");
		expect(heard).not.toHaveBeenCalled();
	});

	it("lets a listener stop while it is being told", () => {
		const second = vi.fn();
		const stop = onStoreChanged("folders", () => stop());
		const stopSecond = onStoreChanged("folders", second);
		storeChanged("folders");
		storeChanged("folders");
		expect(second).toHaveBeenCalledTimes(2);
		stopSecond();
	});
});
