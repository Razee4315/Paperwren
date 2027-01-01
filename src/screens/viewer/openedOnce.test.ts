// @vitest-environment jsdom
import type { Position } from "@/lib/types";
import { describe, expect, it } from "vitest";
import { hasRead } from "./openedOnce";

const pdf = (page: number, pages?: number): Position => ({
	kind: "pdf",
	page,
	pages,
	scale: "auto",
	top: 0,
	left: 0,
	rotation: 0,
});

describe("when a file opened once is worth keeping", () => {
	it("is a few pages on, from wherever it opened", () => {
		expect(hasRead(undefined, pdf(1, 40))).toBe(false);
		expect(hasRead(undefined, pdf(3, 40))).toBe(false);
		expect(hasRead(undefined, pdf(4, 40))).toBe(true);
		expect(hasRead(pdf(25, 40), pdf(26, 40))).toBe(false);
		expect(hasRead(pdf(25, 40), pdf(28, 40))).toBe(true);
		expect(hasRead(pdf(25, 40), pdf(2, 40))).toBe(false);
	});

	it("is the end of a short document, but not a document of one page", () => {
		expect(hasRead(undefined, pdf(2, 2))).toBe(true);
		expect(hasRead(undefined, pdf(1, 1))).toBe(false);
		expect(hasRead(pdf(2, 2), pdf(2, 2))).toBe(false);
	});

	it("is reckoned in other documents too", () => {
		expect(hasRead(undefined, { kind: "slides", slide: 2 })).toBe(false);
		expect(hasRead(undefined, { kind: "slides", slide: 3 })).toBe(true);
		expect(hasRead(undefined, { kind: "scroll", ratio: 0.1 })).toBe(false);
		expect(hasRead(undefined, { kind: "scroll", ratio: 0.3 })).toBe(true);
		expect(
			hasRead(undefined, { kind: "sheet", sheet: 0, top: 90, left: 0 }),
		).toBe(false);
		expect(
			hasRead(undefined, { kind: "sheet", sheet: 1, top: 0, left: 0 }),
		).toBe(true);
	});
});
