import { LANGUAGES, loadLanguage, setLanguage } from "@/lib/i18n";
import { afterEach, beforeAll, describe, expect, it } from "vitest";
import { ALSO, TOOLS, findTools } from "./toolList";

const all = [...TOOLS, ...ALSO];
const first = (query: string) => findTools(all, query)[0]?.id;

beforeAll(() => Promise.all(LANGUAGES.map(([lang]) => loadLanguage(lang))));
afterEach(() => setLanguage("en"));

describe("findTools", () => {
	it.each([
		["sign", "sign"],
		["signature", "sign"],
		["signing", "sign"],
		["shrink", "compress"],
		["smaller", "compress"],
		["reduce size", "compress"],
		["join", "merge"],
		["combine pdf", "merge"],
		["scan", "scan"],
		["scanner", "scan"],
		["highlight", "markup"],
		["rotate", "organize"],
		["split", "extract"],
		["jpg", "images"],
		["lock", "protect"],
		["unlock", "unlock"],
		["print", "print"],
		["Printer", "print"],
	])("%s finds %s", (query, id) => expect(first(query)).toBe(id));

	it("finds nothing for a word every file has, or for one letter", () => {
		for (const query of ["", " ", "pdf", "files", "s", "zzzz"])
			expect(findTools(all, query)).toEqual([]);
	});

	it("asks for every word", () => {
		expect(findTools(all, "sign budget")).toEqual([]);
	});

	it("looks in what a tool does only when asked to", () => {
		expect(findTools(all, "easier").map((x) => x.id)).toEqual(["compress"]);
		expect(findTools(all, "easier", false)).toEqual([]);
	});

	it.each([
		["ru", "подпись", "sign"],
		["ru", "уменьшить", "compress"],
		["ru", "печать", "print"],
		["ar", "توقيع", "sign"],
		["ar", "طباعة", "print"],
		["zh", "缩小", "compress"],
		["zh", "合并", "merge"],
		["tr", "İmza", "sign"],
		["tr", "kucult", "compress"],
		["fr", "reduire", "compress"],
		["es", "unir", "merge"],
		["pt", "menor", "compress"],
		["hi", "छोटा", "compress"],
		["ur", "دستخط", "sign"],
		// English still works whatever the language is.
		["hi", "merge", "merge"],
	] as const)("%s: %s finds %s", (lang, query, id) => {
		setLanguage(lang);
		expect(first(query)).toBe(id);
	});
});
