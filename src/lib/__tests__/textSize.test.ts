// @vitest-environment jsdom
import { describe, expect, it } from "vitest";
import { normalizeSettings } from "../settings";
import { TEXT_SIZES, sizeFor } from "../webviewZoom";

describe("the app's own text size", () => {
	it("is the one chosen, where the window has room for it", () => {
		const { large, larger } = TEXT_SIZES;
		expect(sizeFor(larger, 1280)).toBe(larger);
		expect(sizeFor(large, 1280)).toBe(large);
		expect(sizeFor(1, 1280)).toBe(1);
		// A small window takes the next one down, never less than normal.
		expect(sizeFor(larger, 440)).toBe(large);
		expect(sizeFor(larger, 320)).toBe(1);
		expect(sizeFor(larger, 0)).toBe(1);
	});

	it("is normal until the reader chooses another", () => {
		expect(normalizeSettings({}).textSize).toBe("normal");
		expect(normalizeSettings({ textSize: "larger" }).textSize).toBe("larger");
		expect(normalizeSettings({ textSize: 3 }).textSize).toBe("normal");
	});
});
