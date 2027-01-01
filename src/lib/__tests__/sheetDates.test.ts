import { afterEach, describe, expect, it, vi } from "vitest";
import { setLanguage } from "../i18n";
import { shortDateFormat } from "../sheetDates";

const plain = (format: string) => format.replace(/"/g, "");

describe("the reader's short date", () => {
	afterEach(() => {
		setLanguage("en");
		vi.unstubAllGlobals();
	});

	it("keeps each region's order and marks, with the whole year", () => {
		expect(plain(shortDateFormat("en-US"))).toBe("m/d/yyyy");
		expect(plain(shortDateFormat("en-GB"))).toBe("dd/mm/yyyy");
		expect(plain(shortDateFormat("de-DE"))).toBe("dd.mm.yyyy");
		expect(plain(shortDateFormat("fr-CA"))).toBe("yyyy-mm-dd");
		// No direction marks from Arabic, no Buddhist year from Thai.
		expect(plain(shortDateFormat("ar"))).toMatch(/^d+\/m+\/yyyy$/);
		expect(plain(shortDateFormat("th-TH"))).toBe("d/m/yyyy");
	});

	it("follows the system in English, and the language chosen otherwise", () => {
		const on = (...languages: string[]) =>
			vi.stubGlobal("navigator", { languages, language: languages[0] });
		on("en-GB", "en");
		expect(plain(shortDateFormat())).toBe("dd/mm/yyyy");
		on("en-US");
		expect(plain(shortDateFormat())).toBe("m/d/yyyy");
		// French on an English computer, and on a Canadian one.
		setLanguage("fr");
		expect(plain(shortDateFormat())).toBe("dd/mm/yyyy");
		on("en-CA", "fr-CA");
		expect(plain(shortDateFormat())).toBe("yyyy-mm-dd");
	});

	it("falls back to the order nobody misreads", () => {
		expect(shortDateFormat("not a region")).toBe("yyyy-mm-dd");
	});
});
