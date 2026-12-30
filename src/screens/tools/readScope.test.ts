import { expect, it } from "vitest";
import { readsInScope, switchReadLanguage } from "./readScope";

it("projects native and scanned text only through the selected scope", () => {
	const native = { own: true, text: "native" };
	const en = { own: false, text: "English" };
	const fr = { own: false, text: "French" };
	const cache = { 0: native, 1: en, 2: native };
	expect(readsInScope(cache, [1], false)).toEqual({});
	expect(readsInScope(cache, [0, 1], false)).toEqual({ 0: native });
	const next = switchReadLanguage(cache, { 1: fr });
	expect(readsInScope(next, [1], true)).toEqual({ 1: fr });
	expect(readsInScope(next, [0, 1, 2], true)).toEqual({
		0: native,
		1: fr,
		2: native,
	});
	expect(switchReadLanguage(next, cache)).toEqual(cache);
});
