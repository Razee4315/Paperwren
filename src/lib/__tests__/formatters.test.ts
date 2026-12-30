import { describe, expect, it, vi } from "vitest";
import { compareNames, formatDate } from "../i18n";
import { paperScale } from "../measure";
import { relativeTime } from "../time";

describe("the device's region and calendar", () => {
	it("uses the supplied region and keeps unknown regions metric", () => {
		for (const tag of ["en-US", "es-US", "en-Latn-US-u-nu-latn"]) {
			expect(paperScale(tag)).toEqual({ unit: "in", perPoint: 1 / 72 });
		}
		for (const tag of ["en-GB", "en", "fr", "", "en-x-US"]) {
			expect(paperScale(tag)).toEqual({ unit: "cm", perPoint: 2.54 / 72 });
		}
	});

	it("uses calendar days across both daylight-saving transitions", () => {
		vi.stubEnv("TZ", "America/New_York");
		try {
			const spring = new Date(2024, 2, 11, 0, 10).getTime();
			const fall = new Date(2024, 10, 3, 23, 50).getTime();
			expect(relativeTime(new Date(2024, 2, 10, 12).getTime(), spring)).toBe(
				"Yesterday",
			);
			expect(relativeTime(new Date(2024, 10, 2, 12).getTime(), fall)).toBe(
				"Yesterday",
			);
		} finally {
			vi.unstubAllEnvs();
		}
	});
});

describe("the kept formatters", () => {
	it("orders names as a person counts them, whatever their case", () => {
		const names = [
			"page 10.pdf",
			"Page 2.pdf",
			"page 1.pdf",
			"Árbol.pdf",
			"apple.pdf",
		];
		expect([...names].sort(compareNames)).toEqual([
			"apple.pdf",
			"Árbol.pdf",
			"page 1.pdf",
			"Page 2.pdf",
			"page 10.pdf",
		]);
	});

	it("writes a date and a time, as toLocaleDateString does", () => {
		const d = new Date(2026, 10, 8, 15, 6);
		const options = { month: "short", day: "numeric" } as const;
		expect(formatDate(d, options)).toBe(
			d.toLocaleDateString(undefined, options),
		);
		// The same formatter twice: the same words.
		expect(formatDate(d.getTime(), options)).toBe(formatDate(d, options));
		expect(formatDate(d, { hour: "numeric", minute: "2-digit" })).toMatch(
			/3|15/,
		);
	});
});
