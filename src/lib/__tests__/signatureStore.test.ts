// @vitest-environment jsdom
import { beforeEach, describe, expect, it, vi } from "vitest";

const store = new Map<string, unknown>();
/** Keys whose write fails, or every key with "*". */
const refuse = new Set<string>();
const writes: string[] = [];

vi.mock("../backend", () => ({
	backend: {
		documentKeys: async (prefix: string) =>
			[...store.keys()]
				.filter((key) => key.startsWith(prefix))
				.map((key) => key.slice(prefix.length)),
		storeGet: async (key: string) => (store.has(key) ? store.get(key) : null),
		storeSet: async (key: string, value: unknown) => {
			if (refuse.has("*") || refuse.has(key)) throw new Error("write failed");
			writes.push(key);
			if (value === null || value === undefined) store.delete(key);
			else store.set(key, value);
		},
	},
}));

const png = "data:image/png;base64,iVBORw0KGgo=";
const sig = (id: string, initials = false, name?: string) => ({
	id,
	src: `${png}${id}`,
	w: 10,
	h: 4,
	initials: initials || undefined,
	name,
});

/** A fresh copy of the module: its lists are read once per load. */
const fresh = async () => {
	vi.resetModules();
	return import("../signatures");
};

/** A v2 list of `n` of a kind, with their pictures. */
function seed(n: number, initials = false, prefix = "s") {
	const index = Array.from({ length: n }, (_, i) => {
		const one = sig(`${prefix}${i}`, initials);
		store.set(`sig_${one.id}`, one.src);
		return { id: one.id, w: 10, h: 4, initials: one.initials, created: i };
	});
	store.set("signatures_v2", [
		...((store.get("signatures_v2") as unknown[]) ?? []),
		...index,
	]);
}

describe("kept signatures", () => {
	beforeEach(() => {
		store.clear();
		refuse.clear();
		writes.length = 0;
	});

	it("moves a v1 list over once, losing nothing, pictures first", async () => {
		const old = [sig("a"), sig("b", true), sig("c")];
		store.set("signatures_v1", old);
		const { loadSignatures, loadSignaturePicture } = await fresh();
		const list = await loadSignatures();
		expect(list.map((s) => [s.id, s.initials])).toEqual([
			["a", undefined],
			["b", true],
			["c", undefined],
		]);
		for (const s of old) {
			expect(store.get(`sig_${s.id}`)).toBe(s.src);
			expect(await loadSignaturePicture(s.id)).toBe(s.src);
		}
		// Every picture before the index, and the old value let go last.
		expect(writes.indexOf("signatures_v2")).toBeGreaterThan(
			writes.indexOf("sig_c"),
		);
		expect(writes.at(-1)).toBe("signatures_v1");
		expect(store.has("signatures_v1")).toBe(false);
		// Read again: the v2 list as it is, nothing moved twice.
		writes.length = 0;
		await (await fresh()).loadSignatures();
		expect(writes).toEqual([]);
	});

	it("keeps the v1 list when the move is cut short, and moves it next time", async () => {
		const old = [sig("a"), sig("b")];
		store.set("signatures_v1", old);
		refuse.add("signatures_v2");
		const first = await fresh();
		await expect(first.loadSignatures()).resolves.toEqual([]);
		expect(store.get("signatures_v1")).toEqual(old);
		refuse.clear();
		const list = await (await fresh()).loadSignatures();
		expect(list.map((s) => s.id)).toEqual(["a", "b"]);
	});

	it("moves stamps over to their own keys", async () => {
		store.set("stamps_v1", [sig("t1")]);
		const { loadStamps, loadStampPicture } = await fresh();
		expect((await loadStamps()).map((s) => s.id)).toEqual(["t1"]);
		expect(await loadStampPicture("t1")).toBe(`${png}t1`);
		expect(store.has("sig_t1")).toBe(false);
	});

	it("keeps the picture before the index, and returns the list as stored", async () => {
		const { keepSignature } = await fresh();
		const list = await keepSignature(sig("new", false, "  Work  "));
		expect(writes).toEqual([
			"signatures_v2_pending",
			"sig_new",
			"signatures_v2",
			"signatures_v2_pending",
		]);
		expect(list).toEqual(store.get("signatures_v2"));
		expect(list[0]).toMatchObject({ id: "new", name: "Work" });
	});

	it("keeps 50 signatures and 50 initials, each its own", async () => {
		const { keepSignature, MAX_KEPT, KeptFullError, loadSignatures } =
			await fresh();
		expect(MAX_KEPT).toBe(50);
		seed(MAX_KEPT - 1);
		await keepSignature(sig("last"));
		// Initials have room of their own.
		await keepSignature(sig("i0", true));
		expect((await loadSignatures()).length).toBe(MAX_KEPT + 1);
		// A full kind refuses; nothing is dropped and nothing written.
		writes.length = 0;
		const refused = keepSignature(sig("one-more"));
		await expect(refused).rejects.toBeInstanceOf(KeptFullError);
		await expect(refused).rejects.toMatchObject({ kind: "signature" });
		expect(writes).toEqual([]);
		expect((await loadSignatures()).length).toBe(MAX_KEPT + 1);
	});

	it("refuses initials past 50, and stamps past 50", async () => {
		const { keepSignature, MAX_KEPT } = await fresh();
		seed(MAX_KEPT, true, "i");
		await expect(keepSignature(sig("x", true))).rejects.toMatchObject({
			kind: "initials",
		});
		await expect(keepSignature(sig("y"))).resolves.toHaveLength(MAX_KEPT + 1);
		store.set(
			"stamps_v2",
			Array.from({ length: MAX_KEPT }, (_, i) => ({
				id: `t${i}`,
				w: 1,
				h: 1,
				created: i,
			})),
		);
		const stamps = await fresh();
		await expect(stamps.keepStamp(sig("z"))).rejects.toBeInstanceOf(
			stamps.KeptFullError,
		);
	});

	it("rejects at once when the store refuses, and keeps nothing", async () => {
		seed(1);
		const { keepSignature, loadSignatures } = await fresh();
		await loadSignatures();
		refuse.add("signatures_v2");
		await expect(keepSignature(sig("b"))).rejects.toThrow();
		// Its picture went with it.
		expect(store.has("sig_b")).toBe(false);
		refuse.clear();
		expect((await loadSignatures()).map((s) => s.id)).toEqual(["s0"]);
	});

	it("deletes on disk before offering an in-memory Undo", async () => {
		seed(3);
		const {
			forgetSignature,
			loadSignatures,
			releaseSignatures,
			restoreSignatures,
		} = await fresh();
		await loadSignatures();
		const { list, gone, at } = await forgetSignature("s1");
		expect(list.map((s) => s.id)).toEqual(["s0", "s2"]);
		expect(gone?.id).toBe("s1");
		expect(at).toBe(1);
		expect(store.has("sig_s1")).toBe(false);
		// Undo puts it back where it was.
		if (!gone) throw new Error("nothing forgotten");
		const back = await restoreSignatures([gone], at);
		expect(back.map((s) => s.id)).toEqual(["s0", "s1", "s2"]);
		// One put back keeps its picture when the toast goes.
		await releaseSignatures([gone]);
		expect(store.has("sig_s1")).toBe(true);
		await forgetSignature("s1");
		await releaseSignatures([gone]);
		expect(store.has("sig_s1")).toBe(false);
	});

	it("removes legacy orphans after migration and keeps indexed pictures", async () => {
		seed(1);
		store.set("sig_damaged", "incomplete");
		store.set("sig_stale", sig("stale").src);
		store.set("stamps_v1", [sig("t")]);
		store.set("stamp_old", sig("old").src);
		const app = await fresh();
		await Promise.all([
			app.recoverKeptPictures(),
			app.keepSignature(sig("added")),
		]);
		expect(store.has("sig_damaged")).toBe(false);
		expect(store.has("sig_stale")).toBe(false);
		expect(store.has("signatures_v2_pending")).toBe(false);
		expect(await app.loadSignatures()).toHaveLength(2);
		expect(store.has("stamp_old")).toBe(false);
		expect(store.has("sig_s0")).toBe(true);
		expect(store.has("sig_added")).toBe(true);
		expect(store.has("stamp_t")).toBe(true);
	});

	it("does not cache an old chooser read after Forget", async () => {
		seed(1);
		const app = await fresh();
		const { backend } = await import("../backend");
		let finish!: (src: string) => void;
		const slow = new Promise<string>((resolve) => {
			finish = resolve;
		});
		const read = vi.spyOn(backend, "storeGet").mockReturnValueOnce(slow);
		try {
			const preview = app.loadSignaturePicture("s0");
			await app.forgetSignature("s0");
			finish(sig("s0").src);
			await expect(preview).resolves.toBeNull();
			await expect(app.loadSignaturePicture("s0")).resolves.toBeNull();
		} finally {
			read.mockRestore();
		}
	});

	it("resumes failed removal without erasing pictures restored elsewhere", async () => {
		seed(2);
		const { forgetAllSignatures } = await fresh();
		refuse.add("sig_s0");
		await expect(forgetAllSignatures()).rejects.toThrow();
		expect(store.get("signatures_v2_pending")).toEqual(["s0", "s1"]);
		refuse.clear();
		seed(1);
		await (await fresh()).recoverKeptPictures();
		expect(store.has("sig_s0")).toBe(true);
		expect(store.has("sig_s1")).toBe(false);
		expect(store.has("signatures_v2_pending")).toBe(false);
	});

	it("needs no toast expiry to delete stamps or migrated pictures", async () => {
		store.set("stamps_v1", [sig("a")]);
		refuse.add("stamps_v1");
		await (await fresh()).loadStamps();
		refuse.clear();
		const app = await fresh();
		await app.recoverKeptPictures();
		expect(store.has("stamps_v1")).toBe(false);
		await app.forgetStamp("a");
		expect(store.has("stamp_a")).toBe(false);
		expect(await (await fresh()).loadStamps()).toEqual([]);
	});

	it("rejects a forget that is not written, forgetting nothing", async () => {
		seed(2);
		const { forgetSignature, loadSignatures } = await fresh();
		await loadSignatures();
		refuse.add("signatures_v2");
		await expect(forgetSignature("s0")).rejects.toThrow();
		refuse.clear();
		expect((await loadSignatures()).map((s) => s.id)).toEqual(["s0", "s1"]);
	});

	it("drops index entries that cannot name a store key", async () => {
		const { normalizeIndex } = await fresh();
		expect(
			normalizeIndex([
				{ id: "ok", w: 1, h: 1, created: 1 },
				{ id: "../x", w: 1, h: 1 },
				{ id: "ok", w: 1, h: 1 },
				{ id: "z", w: 0, h: 1 },
				{ id: "n", w: 1, h: 1, name: "  A   name " },
			]).map((s) => [s.id, s.name]),
		).toEqual([
			["ok", undefined],
			["n", "A name"],
		]);
	});
});

describe("kept signatures in a backup", () => {
	beforeEach(() => {
		store.clear();
		refuse.clear();
		writes.length = 0;
	});

	it("go to another device after the ones it has, each once", async () => {
		const here = await fresh();
		await here.keepSignature(sig("a", false, "Mine"));
		await here.keepStamp(sig("t"));
		const carried = await here.carryKept();
		expect(carried.signatures).toMatchObject([
			{ id: "a", name: "Mine", src: `${png}a` },
		]);
		expect(carried.stamps).toMatchObject([{ id: "t", src: `${png}t` }]);

		store.clear();
		const there = await fresh();
		await there.keepSignature(sig("b"));
		expect(await there.bringKept(carried)).toEqual({ added: 2, full: 0 });
		expect((await there.loadSignatures()).map((s) => s.id)).toEqual(["b", "a"]);
		expect(await there.loadSignaturePicture("a")).toBe(`${png}a`);
		expect(await there.bringKept(carried)).toEqual({ added: 0, full: 0 });
	});

	it("say how many did not fit, and take nothing that is no picture", async () => {
		const { bringKept, MAX_KEPT, loadSignatures } = await fresh();
		seed(MAX_KEPT);
		const carried = {
			signatures: [
				{ ...sig("new"), created: 1 },
				{ ...sig("odd", true), src: "https://example.org/x.png" },
				"not one",
			],
			stamps: undefined,
		};
		expect(await bringKept(carried)).toEqual({ added: 0, full: 1 });
		expect(await loadSignatures()).toHaveLength(MAX_KEPT);
	});

	it("leave none out in silence", async () => {
		seed(2);
		store.delete("sig_s1");
		const { carryKept } = await fresh();
		await expect(carryKept()).rejects.toThrow();
	});
});
