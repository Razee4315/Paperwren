import { describe, expect, it } from "vitest";
import { foldersOf, hasWords, tabPath } from "../tabNames";

const at = (path: string) => ({
	name: path.split(/[\\/]/).pop() ?? path,
	reopen: { kind: "path" as const, path },
});

describe("the folder of a tab", () => {
	it("is named only where two documents share a name", () => {
		expect(
			foldersOf([
				at("C:\\Taxes\\2025\\form.pdf"),
				at("C:\\Taxes\\2026\\Form.pdf"),
				at("C:\\Taxes\\2026\\letter.pdf"),
			]),
		).toEqual(["2025", "2026", undefined]);
	});

	it("is as long as it takes to tell them apart", () => {
		expect(foldersOf([at("/a/docs/x.pdf"), at("/b/docs/x.pdf")])).toEqual([
			"a/docs",
			"b/docs",
		]);
		expect(foldersOf([at("/x.pdf"), at("/b/x.pdf")])).toEqual(["/", "b"]);
	});

	it("is not made up for a file without one", () => {
		const inside = { name: "x.pdf", reopen: { kind: "memory", key: "m" } };
		expect(foldersOf([at("/a/x.pdf"), inside as never])).toEqual([
			"a",
			undefined,
		]);
		expect(tabPath(inside as never)).toBeNull();
	});
});

it("finds words in any order, whatever their accents", () => {
	expect(hasWords("Contract_final_2026.pdf", "2026 contract")).toBe(true);
	expect(hasWords("Résumé.pdf", "resume")).toBe(true);
	expect(hasWords("Résumé.pdf", "")).toBe(true);
	expect(hasWords("Résumé.pdf", "letter")).toBe(false);
});
