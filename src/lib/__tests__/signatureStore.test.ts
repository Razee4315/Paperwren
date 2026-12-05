import { beforeEach, describe, expect, it, vi } from "vitest";

const store = new Map<string, unknown>();
let failSet = false;

vi.mock("../backend", () => ({
	backend: {
		storeGet: async (key: string) => (store.has(key) ? store.get(key) : null),
		storeSet: async (key: string, value: unknown) => {
			if (failSet) throw new Error("write failed");
			if (value === null || value === undefined) store.delete(key);
			else store.set(key, value);
		},
	},
}));

const png = "data:image/png;base64,iVBORw0KGgo=";
const sig = (id: string) => ({ id, src: `${png}${id}`, w: 10, h: 4 });

/** A fresh copy of the module: its lists are read once per load. */
const fresh = async () => {
	vi.resetModules();
	return import("../signatures");
};

describe("kept signatures", () => {
	beforeEach(() => {
		store.clear();
		failSet = false;
	});

	it("returns the list as stored, so what is shown is what is kept", async () => {
		const { keepSignature, MAX_SIGNATURES, SIGNATURES_KEY } = await fresh();
		store.set(
			SIGNATURES_KEY,
			Array.from({ length: MAX_SIGNATURES }, (_, i) => sig(`old${i}`)),
		);
		const list = await keepSignature(sig("new"));
		expect(list).toEqual(store.get(SIGNATURES_KEY));
		expect(list[0].id).toBe("new");
	});

	it("rejects at once when the store refuses, and keeps nothing", async () => {
		const { keepSignature, loadSignatures, SIGNATURES_KEY } = await fresh();
		store.set(SIGNATURES_KEY, [sig("a")]);
		await loadSignatures();
		failSet = true;
		await expect(keepSignature(sig("b"))).rejects.toThrow();
		failSet = false;
		expect(await loadSignatures()).toEqual([sig("a")]);
	});

	it("forgets one at a time, and rejects when that is not written", async () => {
		const { forgetSignature, loadSignatures, SIGNATURES_KEY } = await fresh();
		store.set(SIGNATURES_KEY, [sig("a"), sig("b")]);
		await loadSignatures();
		failSet = true;
		await expect(forgetSignature("a")).rejects.toThrow();
		failSet = false;
		expect((await forgetSignature("a")).map((s) => s.id)).toEqual(["b"]);
		expect(store.get(SIGNATURES_KEY)).toEqual([sig("b")]);
	});
});
