// @vitest-environment jsdom
import type { PDFDocumentProxy } from "pdfjs-dist";
import { describe, expect, it } from "vitest";
import { readPageForm } from "./FillSign";

const radio = {
	subtype: "Widget",
	fieldType: "Btn",
	fieldName: "size",
	fieldValue: "Off",
	radioButton: true,
	buttonValue: "Small",
	rect: [0, 0, 12, 12],
};

function fakeDocument(widgets: unknown[] | null) {
	return {
		getPage: async () => ({
			getViewport: () => ({
				width: 612,
				height: 792,
				convertToViewportRectangle: (rect: number[]) => rect,
			}),
			getAnnotations: async () => {
				if (!widgets) throw new Error("unreadable field data");
				return widgets;
			},
		}),
	} as unknown as PDFDocumentProxy;
}

describe("form discovery", () => {
	it("keeps unscanned appearances without reporting a healthy boundary as partial", async () => {
		const exact = await readPageForm(fakeDocument([radio]), 0, 1);
		expect(exact.partial).toBe(false);
		expect(exact.fields).toHaveLength(1);
		expect((await readPageForm(fakeDocument([]), 1, 0)).partial).toBe(false);
		for (const [widgets, budget] of [
			[[radio, radio], 1],
			[[radio], 0],
			[null, 1],
		] as const) {
			const page = await readPageForm(
				fakeDocument(widgets && [...widgets]),
				1,
				budget,
			);
			expect(page.locked).toBe(true);
			expect(page.partial).toBe(true);
			expect(page.size).toEqual([612, 792]);
		}
	});

	it("distinguishes off from empty exports and honours required and radio flags", async () => {
		const page = await readPageForm(
			fakeDocument([
				radio,
				{ ...radio, fieldFlags: 1 << 14 },
				{ ...radio, fieldType: "Ch", fieldValue: [""], required: true },
				{ ...radio, fieldType: "Ch", fieldValue: [] },
			]),
			0,
			4,
		);
		expect(page.fields.map((f) => [f.initial, f.canClear])).toEqual([
			[null, true],
			[null, false],
			["", false],
			[null, true],
		]);
	});

	it("keeps multi-select appearances instead of silently editing only the first choice", async () => {
		const page = await readPageForm(
			fakeDocument([
				{ ...radio, fieldType: "Ch", fieldValue: ["A", "B"] },
				{ ...radio, fieldType: "Ch", fieldValue: ["A"], fieldFlags: 1 << 21 },
				{ ...radio, buttonValue: undefined },
				radio,
			]),
			0,
			8,
		);
		expect(page.partial).toBe(true);
		expect(page.locked).toBe(true);
		expect(page.fields.map((f) => f.kind)).toEqual(["radio"]);
	});
});
