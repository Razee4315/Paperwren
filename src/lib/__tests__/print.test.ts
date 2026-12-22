import { describe, expect, it, vi } from "vitest";

vi.mock("@/ui", () => ({ toast: () => {} }));
vi.mock("../backend", () => ({ backend: {} }));

import { sheetScale } from "../print";

/** A4 and Letter at 96 px an inch, upright. */
const SHEETS = [
	[793.7, 1122.5],
	[816, 1056],
];
const PAGES = [
	[794, 1123],
	[816, 1056],
	[1123, 794],
	[794, 1200],
	[533, 1867],
];

describe("a page on a sheet of paper", () => {
	it("fits A4 and Letter where the sheet is not known", () => {
		for (const [w, h] of PAGES) {
			const scale = Number(sheetScale(w, h, false));
			for (const [sheetW, sheetH] of SHEETS) {
				expect(w * scale).toBeLessThanOrEqual(sheetW);
				expect(h * scale).toBeLessThanOrEqual(sheetH);
			}
		}
	});

	it("leaves the sheet to the stylesheet where it is known", () => {
		expect(sheetScale(794, 1122.6, true)).toBe(
			"min(1.5, tan(atan2(100vw, 795px)), tan(atan2(100vh, 1124px)))",
		);
	});

	it("does not blow a small page up", () => {
		expect(sheetScale(100, 100, false)).toBe("1.5");
	});
});
