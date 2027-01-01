import { describe, expect, it } from "vitest";
import { fieldLabel, oddState, stateLabel } from "./fieldNames";

describe("what a form's box is called", () => {
	it("takes the author's own words first", () => {
		expect(fieldLabel("f1_01[0]", " Full  legal name ")).toBe(
			"Full legal name",
		);
		expect(fieldLabel("fullname", "")).toBe("fullname");
		expect(fieldLabel("address.city")).toBe("address.city");
		// A description that is only the path again says nothing.
		expect(fieldLabel("a[0].Town[0]", "a[0].Town[0]")).toBe("Town");
	});

	it("never says a path a program wrote", () => {
		const path = (last: string) =>
			fieldLabel(`topmostSubform[0].Page1[0].${last}`);
		expect(path("TownOrCity[0]")).toBe("Town Or City");
		expect(path("Имя[0]")).toBe("Имя");
		for (const last of [
			"f1_01[0]",
			"c1_2[1]",
			"TextField1[0]",
			"CheckBox12[0]",
			"#field[3]",
			"DateTimeField1[0]",
		])
			expect(path(last), last).toBe("");
	});

	it("reads a box's value in any script", () => {
		const raw = String.fromCharCode(...new TextEncoder().encode("Да"));
		expect(oddState("Yes")).toBe(false);
		expect(oddState(raw)).toBe(true);
		expect(stateLabel(raw)).toBe("Да");
		expect(stateLabel("J\xe4")).toBe("J\xe4");
		expect(stateLabel("0")).toBe("0");
	});
});
