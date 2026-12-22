import { describe, expect, it } from "vitest";
import { fullWords, keptLabel } from "../../screens/tools/keptWords";
import { MAX_KEPT } from "../signatures";

describe("words for kept signatures", () => {
	it("says a full kind is full and how to make room", () => {
		expect(fullWords("signature")).toBe(
			`${MAX_KEPT} signatures are saved, the most there can be. Delete one in the list to save another.`,
		);
		expect(fullWords("initials")).toContain(`${MAX_KEPT} initials are saved`);
		expect(fullWords("stamp")).toContain(`${MAX_KEPT} stamps are saved`);
		for (const kind of ["signature", "initials", "stamp"] as const)
			expect(fullWords(kind)).toContain("Delete one in the list");
	});

	it("labels each by its name, or by its kind and place", () => {
		const entry = { id: "a", w: 1, h: 1, created: 0 };
		expect(keptLabel("signature", entry, 3)).toBe("Signature 3");
		expect(keptLabel("initials", entry, 1)).toBe("Initials 1");
		expect(keptLabel("stamp", entry, 2)).toBe("Stamp 2");
		expect(keptLabel("signature", { ...entry, name: "Work" }, 3)).toBe("Work");
	});
});
