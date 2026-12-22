import { describe, expect, it } from "vitest";
import { type PageNote, fieldAt, hasFieldsToFill } from "./formFields";

const note = (rect: number[], more: Partial<PageNote> = {}): PageNote => ({
	fieldType: "Tx",
	fieldName: `f${rect[0]}`,
	rect,
	...more,
});

describe("hasFieldsToFill", () => {
	it("is true for a text field, a tick box or a list", () => {
		for (const fieldType of ["Tx", "Btn", "Ch"])
			expect(hasFieldsToFill([note([0, 0, 9, 9], { fieldType })])).toBe(true);
	});

	it("is false where there is only a signature, or nothing to answer", () => {
		expect(hasFieldsToFill([])).toBe(false);
		expect(
			hasFieldsToFill([
				note([0, 0, 9, 9], { fieldType: "Sig" }),
				note([0, 0, 9, 9], { readOnly: true }),
				note([0, 0, 9, 9], { hidden: true }),
				note([0, 0, 9, 9], { fieldType: "Btn", pushButton: true }),
				// A link, not a field.
				{ rect: [0, 0, 9, 9] },
			]),
		).toBe(false);
	});
});

describe("fieldAt", () => {
	const name = note([100, 700, 300, 720]);
	const tick = note([100, 660, 112, 672], { fieldType: "Btn" });
	const other = note([116, 660, 128, 672], { fieldType: "Btn" });

	it("finds the field under the point, a corner of it given either way", () => {
		expect(fieldAt([name, tick], 200, 710, 5)).toBe(name);
		expect(fieldAt([note([300, 720, 100, 700])], 200, 710, 0)).not.toBeNull();
	});

	it("reaches a finger's width around a small box, to the nearest", () => {
		expect(fieldAt([name, tick], 96, 656, 8)).toBe(tick);
		expect(fieldAt([name, tick], 80, 640, 8)).toBeNull();
		expect(fieldAt([tick, other], 113, 666, 8)).toBe(tick);
		expect(fieldAt([tick, other], 115, 666, 8)).toBe(other);
	});

	it("passes over what cannot be answered", () => {
		expect(
			fieldAt([note([0, 0, 50, 50], { readOnly: true })], 20, 20, 5),
		).toBeNull();
	});
});
