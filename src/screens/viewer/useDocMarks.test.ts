import type { DocMark } from "@/lib/docMarks";
import { describe, expect, it, vi } from "vitest";
import { withMarkBack } from "./useDocMarks";

vi.mock("@/lib/backend", () => ({
	backend: {
		storeGet: async () => null,
		storeSet: async () => {},
	},
}));

const highlight = (id: string): DocMark => ({
	id,
	createdAt: 1,
	kind: "highlight",
	page: 0,
	boxes: [{ x: 0.1, y: 0.1, w: 0.5, h: 0.02 }],
	color: "#ffd93b",
	text: `words ${id}`,
});

const ids = (list: DocMark[] | null) => list?.map((mark) => mark.id) ?? null;

describe("putting a removed mark back", () => {
	it("brings back that mark and keeps one made since", () => {
		// A and B made, B removed, C made: Undo on B's message.
		const now = [highlight("a"), highlight("c")];
		expect(ids(withMarkBack(now, highlight("b"), 1))).toEqual(["a", "b", "c"]);
	});

	it("goes at the end when the list is shorter now", () => {
		expect(ids(withMarkBack([highlight("a")], highlight("b"), 5))).toEqual([
			"a",
			"b",
		]);
		expect(ids(withMarkBack([], highlight("b"), 3))).toEqual(["b"]);
	});

	it("does nothing when the mark is there already", () => {
		const now = [highlight("a"), highlight("b")];
		expect(withMarkBack(now, highlight("b"), 1)).toBeNull();
	});

	it("leaves the list it was given alone", () => {
		const now = [highlight("a")];
		withMarkBack(now, highlight("b"), 0);
		expect(ids(now)).toEqual(["a"]);
	});
});
