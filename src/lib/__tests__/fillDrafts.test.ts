// @vitest-environment jsdom
import { beforeEach, describe, expect, it, vi } from "vitest";
import type { FillDraft } from "../fillDrafts";

const store = new Map<string, unknown>();
const writes: string[] = [];

vi.mock("../backend", () => ({
	backend: {
		storeGet: async (key: string) => store.get(key) ?? null,
		storeSet: async (key: string, value: unknown) => {
			writes.push(key);
			if (value === null || value === undefined) store.delete(key);
			else store.set(key, structuredClone(value));
		},
	},
}));

const KEY = "0123456789abcdef0123456789abcdef";
const OTHER = "f".repeat(32);
const LIST = "fill_drafts_v1";
const png = (size = 10) => `data:image/png;base64,${"A".repeat(size)}`;
const draft = (change: Partial<FillDraft> = {}): FillDraft => ({
	name: "form.pdf",
	updatedAt: Date.now(),
	values: { fullname: "Ada", agree: "Yes", size: null },
	marks: [],
	ink: "blue",
	face: "plain",
	...change,
});
const signed = (picture: string) => ({
	kind: "sign" as const,
	page: 0,
	x: 0.1,
	y: 0.2,
	w: 0.3,
	h: 0.1,
	picture,
});

/** The module as the app has it after a start. */
async function start() {
	vi.resetModules();
	const drafts = await import("../fillDrafts");
	const { flushAllStores } = await import("../storedValue");
	return { ...drafts, written: flushAllStores };
}

beforeEach(() => {
	store.clear();
	writes.length = 0;
});

describe("forms left unfinished", () => {
	it("come back after the app was ended, with their pictures", async () => {
		const before = await start();
		await before.loadDraft(KEY);
		const marks = [
			signed("a"),
			{ ...signed("a"), page: 1 },
			{
				kind: "text" as const,
				page: 0,
				x: 0,
				y: 0,
				w: 0.1,
				h: 0.1,
				text: "Hi",
			},
		];
		before.keepDraft(KEY, draft({ marks, ink: "black", face: "neat" }), {
			a: png(),
		});
		await before.written();
		await vi.waitFor(() => expect(store.has(`fill_${KEY}`)).toBe(true));
		const after = await start();
		const found = await after.loadDraft(KEY);
		expect(found?.draft).toMatchObject({
			values: { fullname: "Ada", agree: "Yes", size: null },
			ink: "black",
			face: "neat",
		});
		expect(found?.draft.marks).toHaveLength(3);
		expect(found?.pictures).toEqual({ a: png() });
		expect(await after.loadDraft(OTHER)).toBeNull();
	});

	it("write the pictures once, however much is typed after", async () => {
		const { keepDraft, loadDraft, written } = await start();
		await loadDraft(KEY);
		for (const fullname of ["A", "Ad", "Ada"])
			keepDraft(KEY, draft({ values: { fullname }, marks: [signed("a")] }), {
				a: png(),
			});
		await written();
		await vi.waitFor(() =>
			expect(writes.filter((key) => key === `fill_${KEY}`)).toHaveLength(1),
		);
	});

	it("keep the answers when a picture is too large to keep", async () => {
		const first = await start();
		await first.loadDraft(KEY);
		first.keepDraft(KEY, draft({ marks: [signed("big"), signed("small")] }), {
			big: png(first.MOST_PICTURES),
			small: png(),
		});
		await first.written();
		await vi.waitFor(() => expect(store.has(`fill_${KEY}`)).toBe(true));
		const found = await (await start()).loadDraft(KEY);
		expect(found?.draft.values.fullname).toBe("Ada");
		expect(Object.keys(found?.pictures ?? {})).toEqual(["small"]);
	});

	it("leave nothing behind once saved or discarded", async () => {
		const { dropDraft, keepDraft, loadDraft } = await start();
		await loadDraft(KEY);
		keepDraft(KEY, draft({ marks: [signed("a")] }), { a: png() });
		await dropDraft(KEY);
		expect([...store.keys()]).toEqual([]);
		expect(await loadDraft(KEY)).toBeNull();
	});

	it("go after a month, and the pictures of one the app was ended over", async () => {
		const day = 24 * 60 * 60 * 1000;
		store.set(LIST, {
			docs: {
				[KEY]: draft({ updatedAt: Date.now() - 31 * day }),
				[OTHER]: draft({ updatedAt: Date.now() - 29 * day }),
			},
			stale: ["e".repeat(32)],
		});
		store.set(`fill_${KEY}`, { a: png() });
		store.set(`fill_${"e".repeat(32)}`, { a: png() });
		await (await start()).sweepDrafts();
		expect([...store.keys()]).toEqual([LIST]);
		expect(store.get(LIST)).toMatchObject({ stale: [] });
		expect(Object.keys((store.get(LIST) as { docs: object }).docs)).toEqual([
			OTHER,
		]);
	});

	it("can be cleared from Settings, and brought back", async () => {
		const { clearDrafts, draftCount, keepDraft, loadDraft, restoreDrafts } =
			await start();
		await loadDraft(KEY);
		keepDraft(KEY, draft({ marks: [signed("a")] }), { a: png() });
		keepDraft(OTHER, draft({ name: "other.pdf" }), {});
		expect(await draftCount()).toBe(2);
		const gone = await clearDrafts();
		expect([...store.keys()]).toEqual([]);
		// One begun again since is not written over.
		keepDraft(OTHER, draft({ values: { fullname: "New" } }), {});
		await restoreDrafts(gone);
		expect((await loadDraft(KEY))?.pictures).toEqual({ a: png() });
		expect((await loadDraft(OTHER))?.draft.values.fullname).toBe("New");
	});

	it("drop what cannot be read, and keep the rest", async () => {
		store.set(LIST, {
			docs: {
				[KEY]: {
					...draft(),
					values: { fullname: "Ada", odd: { a: 1 } },
					marks: [{ kind: "digital", page: 0 }, signed("a"), null],
					ink: "green",
				},
				"not-a-key": draft(),
			},
		});
		const found = await (await start()).loadDraft(KEY);
		expect(found?.draft.values).toEqual({ fullname: "Ada" });
		expect(found?.draft.marks.map((mark) => mark.kind)).toEqual(["sign"]);
		expect(found?.draft.ink).toBe("blue");
	});
});
