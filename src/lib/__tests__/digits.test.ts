import { describe, expect, it } from "vitest";
import { pageNumberIn, westernDigits } from "../digits";

describe("westernDigits", () => {
	it("reads Arabic-Indic and Extended Arabic-Indic digits as 0-9", () => {
		expect(westernDigits("٠١٢٣٤٥٦٧٨٩")).toBe("0123456789");
		expect(westernDigits("۰۱۲۳۴۵۶۷۸۹")).toBe("0123456789");
		expect(westernDigits("۱2٣")).toBe("123");
		expect(westernDigits("iv")).toBe("iv");
	});
});

describe("pageNumberIn", () => {
	it("takes a whole page number in the document, in any of those digits", () => {
		expect(pageNumberIn("3", 3)).toBe(3);
		expect(pageNumberIn(" 2 ", 3)).toBe(2);
		expect(pageNumberIn("۳", 3)).toBe(3);
		expect(pageNumberIn("٢", 3)).toBe(2);
		expect(pageNumberIn("۱۲", 20)).toBe(12);
	});

	it("refuses what is not a page of the document", () => {
		for (const typed of ["", "0", "99", "abc", "1.5", "-1", "1e1", "۹"])
			expect(pageNumberIn(typed, 3)).toBeNull();
	});
});
