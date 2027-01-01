import { beforeEach, describe, expect, it, vi } from "vitest";
import {
	type DocMark,
	MarksCleared,
	allMarks,
	clearAllMarks,
	contentKey,
	contentKeyAsync,
	fileSample,
	loadMarkList,
	loadMarks,
	markCount,
	marksToMarkdown,
	prepareMarksRestore,
	readMarksGeneration,
	readMarksSnapshot,
	restoreMarks,
	saveMarks,
	sortMarks,
	validDoc,
	validMark,
	watchMarks,
} from "../docMarks";
import { storeChanged } from "../storeSync";

const store = new Map<string, unknown>();
const writes: string[] = [];
const unreadable = new Set<string>();
const unwritable = new Set<string>();
let afterRead: ((key: string) => void) | undefined;
let beforeWrite: ((key: string) => void) | undefined;

vi.mock("../backend", () => ({
	backend: {
		documentKeys: async (prefix: string) => {
			if (unreadable.has(prefix)) throw new Error("enumeration failed");
			return [...store.keys()]
				.filter((key) => key.startsWith(prefix))
				.map((key) => key.slice(prefix.length))
				.filter((key) => /^[a-f0-9]{32}$/.test(key));
		},
		storeGet: async (key: string) => {
			if (unreadable.has(key)) throw new Error("read failed");
			const value = structuredClone(store.get(key) ?? null);
			afterRead?.(key);
			return value;
		},
		storeSet: async (
			key: string,
			value: unknown,
			expected?: { value: unknown },
		) => {
			writes.push(key);
			beforeWrite?.(key);
			if (unwritable.has(key)) throw new Error("write failed");
			const saved = JSON.stringify(store.get(key) ?? null);
			if (expected && JSON.stringify(expected.value) !== saved)
				throw new Error("record changed");
			if (value === null) store.delete(key);
			else store.set(key, value);
		},
	},
}));

const KEY = "0123456789abcdef0123456789abcdef";
const OTHER = "fedcba9876543210fedcba9876543210";
const BODY = `marks_${KEY}`;
const LIST = "marks_v1";
const PENDING = "marks_pending_v1";
const JOURNAL = "marks_clear_v1";

const highlight = (id: string, page = 0, y = 0.1): DocMark => ({
	id,
	createdAt: 1,
	kind: "highlight",
	page,
	boxes: [{ x: 0.1, y, w: 0.5, h: 0.02 }],
	color: "#ffd93b",
	text: `words ${id}`,
});

const doc = (marks: DocMark[], note = "") => ({
	key: KEY,
	name: "Report.pdf",
	note,
	marks,
	updatedAt: 10,
});

beforeEach(() => {
	store.clear();
	writes.length = 0;
	unreadable.clear();
	unwritable.clear();
	afterRead = undefined;
	beforeWrite = undefined;
});

describe("knowing a file again", () => {
	it("gives the same key to the same content, and a key a store takes", () => {
		const bytes = new Uint8Array(4000).fill(7);
		const key = contentKey(fileSample(bytes));
		expect(key).toBe(contentKey(fileSample(bytes.slice())));
		expect(key).toMatch(/^[0-9a-f]{32}$/);
		expect(`marks_${key}`.length).toBeLessThanOrEqual(64);
	});

	it("tells files apart by what they hold and by their size", () => {
		const a = new Uint8Array(4000).fill(7);
		const b = a.slice();
		b[10] = 8;
		expect(contentKey(fileSample(a))).not.toBe(contentKey(fileSample(b)));
		expect(contentKey(fileSample(a))).not.toBe(
			contentKey(fileSample(a.subarray(0, 3999))),
		);
	});

	it("reads only the two ends of a large file", () => {
		const big = new Uint8Array(5 << 20);
		expect(fileSample(big).length).toBeLessThan(2.1 * (1 << 20));
	});

	it("matches synchronous contentKey when hashing asynchronously", async () => {
		const small = fileSample(new Uint8Array(4000).map((_, i) => i & 0xff));
		expect(await contentKeyAsync(small)).toBe(contentKey(small));

		const sliced = small.subarray(13, 300);
		expect(await contentKeyAsync(sliced)).toBe(contentKey(sliced));

		const big = new Uint8Array(3 << 20);
		big[0] = 42;
		big[big.length - 1] = 99;
		const bigSample = fileSample(big);
		expect(await contentKeyAsync(bigSample)).toBe(contentKey(bigSample));
	});

	it("falls back to synchronous contentKey when WebCrypto rejects or is unavailable", async () => {
		const sample = fileSample(new Uint8Array(512).fill(11));
		const expected = contentKey(sample);
		const subtle = globalThis.crypto?.subtle;
		if (subtle) {
			const spy = vi
				.spyOn(subtle, "digest")
				.mockRejectedValueOnce(new Error("insecure context"));
			expect(await contentKeyAsync(sample)).toBe(expected);
			spy.mockRestore();
		}
		const originalCrypto = globalThis.crypto;
		vi.stubGlobal("crypto", undefined);
		try {
			expect(await contentKeyAsync(sample)).toBe(expected);
		} finally {
			vi.stubGlobal("crypto", originalCrypto);
		}
	});
});

describe("reading marks back", () => {
	it("keeps a sound mark of every kind", () => {
		const marks: DocMark[] = [
			highlight("a"),
			{
				id: "b",
				createdAt: 1,
				kind: "ink",
				page: 1,
				points: [[0.1, 0.2]],
				color: "#111111",
				width: 2,
			},
			{
				id: "c",
				createdAt: 1,
				kind: "note",
				page: 0,
				x: 0.1,
				y: 0.1,
				text: "x",
			},
			{
				id: "d",
				createdAt: 1,
				kind: "text",
				page: 0,
				x: 0.1,
				y: 0.1,
				w: 0.4,
				h: 0.1,
				size: 14,
				text: "x",
				color: "#111111",
			},
			{
				id: "e",
				createdAt: 1,
				kind: "measure",
				page: 0,
				points: [
					[0.1, 0.1],
					[0.2, 0.2],
				],
				color: "#111111",
			},
		];
		for (const mark of marks) expect(validMark(mark)?.kind).toBe(mark.kind);
	});

	it("drops what is not a mark, and keeps the rest of the document", () => {
		const read = validDoc(
			{ note: "hello", marks: [highlight("a"), { id: "b" }, null, 7] },
			KEY,
		);
		expect(read?.marks.map((m) => m.id)).toEqual(["a"]);
		expect(read?.note).toBe("hello");
	});

	it("refuses a mark with no place on the page", () => {
		expect(validMark({ ...highlight("a"), boxes: [] })).toBeNull();
		expect(validMark({ ...highlight("a"), page: -1 })).toBeNull();
		expect(validMark({ ...highlight("a"), kind: "other" })).toBeNull();
	});

	it("keeps only a sound scale", () => {
		const read = validDoc(
			{
				marks: [],
				scales: {
					0: { perPoint: 0.1, unit: "m" },
					1: { perPoint: -1, unit: "m" },
					x: { perPoint: 1, unit: "m" },
				},
			},
			KEY,
		);
		expect(read?.scales).toEqual({ 0: { perPoint: 0.1, unit: "m" } });
	});
});

describe("keeping marks", () => {
	it("keeps a document and lists it", async () => {
		await saveMarks(doc([highlight("a")]));
		expect((await loadMarks(KEY))?.marks).toHaveLength(1);
		expect(await loadMarkList()).toEqual([
			{ key: KEY, name: "Report.pdf", count: 1, updatedAt: 10 },
		]);
	});

	it("lets go of a document with nothing left in it", async () => {
		await saveMarks(doc([highlight("a")]));
		await saveMarks(doc([]));
		expect(await loadMarks(KEY)).toBeNull();
		expect(await loadMarkList()).toEqual([]);
	});

	it("keeps a note on its own", async () => {
		await saveMarks(doc([], "about all of it"));
		expect((await loadMarks(KEY))?.note).toBe("about all of it");
	});

	it("clears them all, and brings them back", async () => {
		await saveMarks(doc([highlight("a")]));
		const previous = await clearAllMarks();
		expect(await allMarks()).toEqual([]);
		expect(await restoreMarks(previous)).toBe(1);
		expect((await loadMarks(KEY))?.marks).toHaveLength(1);
	});

	it("keeps the newer copy when restoring", async () => {
		await saveMarks({ ...doc([highlight("new")]), updatedAt: 20 });
		await restoreMarks([{ ...doc([highlight("old")]), updatedAt: 5 }]);
		expect((await loadMarks(KEY))?.marks[0].id).toBe("new");
	});
});

describe("safe reads and writes", () => {
	it("protects edits that arrived before the viewer was notified", async () => {
		const seen = doc([highlight("first")]);
		await saveMarks(seen, undefined, null);
		const other = doc([highlight("other")]);
		await saveMarks(other, undefined, seen);
		writes.length = 0;
		await expect(saveMarks(doc([]), undefined, seen)).rejects.toThrow();
		await expect(saveMarks(seen, undefined, null)).rejects.toThrow();
		expect(writes).toEqual([]);
		expect(await loadMarks(KEY)).toMatchObject(other);
	});

	it("distinguishes missing records from a failed read", async () => {
		expect(await loadMarks(KEY)).toBeNull();
		store.set(BODY, doc([highlight("kept")]));
		unreadable.add(BODY);
		await expect(loadMarks(KEY)).rejects.toThrow("read failed");
		await expect(saveMarks(doc([]))).rejects.toThrow("read failed");
		expect(writes).toEqual([]);
		unreadable.clear();
		expect((await loadMarks(KEY))?.marks[0].id).toBe("kept");
	});

	it("refuses to edit a partial or mismatched document", async () => {
		const saved = doc([highlight("kept")]);
		for (const broken of [
			{},
			{ ...saved, key: OTHER },
			{ ...saved, updatedAt: "10" },
			{ ...saved, marks: [highlight("kept"), null] },
			{ ...saved, marks: [{ ...highlight("kept"), text: 7 }] },
			{ ...saved, marks: [highlight("a"), highlight("a")] },
			{ ...saved, scales: { 0: { perPoint: -1, unit: "m" } } },
		]) {
			store.set(BODY, broken);
			await expect(loadMarks(KEY)).rejects.toThrow();
			await expect(saveMarks(saved)).rejects.toThrow();
			expect(store.get(BODY)).toBe(broken);
		}
		expect(writes).toEqual([]);
	});

	it("checks the full list before backup, edit, restore or clear", async () => {
		await saveMarks(doc([highlight("kept")]));
		const list = await loadMarkList();
		writes.length = 0;
		for (const broken of ["bad", [...list, {}], [...list, ...list]]) {
			store.set(LIST, broken);
			await expect(allMarks()).rejects.toThrow();
			await expect(saveMarks(doc([]))).rejects.toThrow();
			await expect(restoreMarks([doc([], "from backup")])).rejects.toThrow();
			await expect(clearAllMarks()).rejects.toThrow();
		}
		expect(writes).toEqual([]);
	});

	it("never skips an unreadable or missing listed document", async () => {
		await saveMarks(doc([highlight("kept")]));
		await saveMarks({ ...doc([], "also kept"), key: OTHER });
		writes.length = 0;
		unreadable.add(BODY);
		await expect(allMarks()).rejects.toThrow("read failed");
		await expect(clearAllMarks()).rejects.toThrow("read failed");
		const incoming = { ...doc([], "restore"), updatedAt: 20 };
		await expect(restoreMarks([incoming])).rejects.toThrow("read failed");
		unreadable.clear();
		store.delete(BODY);
		await expect(loadMarks(KEY)).rejects.toThrow("Missing document marks");
		await expect(allMarks()).rejects.toThrow();
		await expect(clearAllMarks()).rejects.toThrow();
		await expect(restoreMarks([incoming])).rejects.toThrow();
		expect(writes).toEqual([]);
	});

	it("keeps the previous marks if the list cannot be saved", async () => {
		await saveMarks(doc([highlight("kept")]));
		const before = await allMarks();
		unwritable.add(LIST);
		await expect(saveMarks(doc([]))).rejects.toThrow("write failed");
		expect(await allMarks()).toEqual(before);
		unwritable.clear();
		await saveMarks(doc([]));
		expect(await allMarks()).toEqual([]);
	});

	it("rolls back a partial clear without announcing a deletion", async () => {
		await saveMarks(doc([highlight("kept")]));
		await saveMarks({ ...doc([], "also kept"), key: OTHER });
		const before = await allMarks();
		const changed = vi.fn();
		const stop = watchMarks(OTHER, changed);
		try {
			for (const key of [BODY, LIST]) {
				unwritable.add(key);
				await expect(clearAllMarks()).rejects.toThrow("write failed");
				unwritable.clear();
				expect(await allMarks()).toEqual(before);
				expect(changed).not.toHaveBeenCalled();
			}
		} finally {
			stop();
		}
	});
});

describe("clearing all saved marks", () => {
	it("never replaces work made after Clear on an earlier device clock", async () => {
		const before = { ...doc([], "before"), updatedAt: 40 };
		await saveMarks(before);
		const undo = await clearAllMarks();
		await saveMarks(doc([], "later"));
		expect(await restoreMarks(undo, "undo")).toBe(0);
		expect((await loadMarks(KEY))?.note).toBe("later");
		expect(await restoreMarks([before])).toBe(1);
		expect((await loadMarks(KEY))?.note).toBe("before");
	});

	it("includes unindexed bodies in backup, count, clear and undo", async () => {
		const first = doc([], "in the list");
		const other = { ...doc([], "outside the list"), key: OTHER };
		await saveMarks(first);
		expect(await markCount()).toBe(1);
		store.set(`marks_${OTHER}`, other);
		expect(await markCount()).toBe(2);
		expect(await allMarks()).toMatchObject([first, other]);
		store.set(`read_${KEY}`, "separate");
		const undo = await clearAllMarks();
		expect(undo).toMatchObject([first, other]);
		expect(await markCount()).toBe(0);
		expect(store.has(BODY)).toBe(false);
		expect(store.has(`marks_${OTHER}`)).toBe(false);
		expect(store.get(`read_${KEY}`)).toBe("separate");
		expect(store.get(JOURNAL)).toEqual({ generation: 1, pending: [] });
		await saveMarks({ ...first, note: "later", updatedAt: 11 });
		expect(await restoreMarks(undo)).toBe(1);
		expect((await loadMarks(KEY))?.note).toBe("later");
		expect((await loadMarks(OTHER))?.note).toBe(other.note);
	});

	it("aborts on enumeration or the last orphan read before recording intent", async () => {
		await saveMarks(doc([], "original"));
		const orphan = `marks_${OTHER}`;
		store.set(orphan, { ...doc([], "second"), key: OTHER });
		writes.length = 0;
		for (const key of ["marks_", orphan, JOURNAL]) {
			unreadable.add(key);
			await expect(clearAllMarks()).rejects.toThrow();
			unreadable.clear();
		}
		expect(writes).toEqual([]);
		expect(await markCount()).toBe(2);
	});

	it("finishes a journal when a failed deletion also failed to roll back", async () => {
		await saveMarks(doc([], "first"));
		await saveMarks({ ...doc([], "second"), key: OTHER });
		const other = `marks_${OTHER}`;
		beforeWrite = (key) => {
			if (key !== BODY) return;
			unwritable.add(BODY);
			unwritable.add(other);
		};
		await expect(clearAllMarks()).rejects.toThrow("write failed");
		expect(store.has(other)).toBe(false);
		expect(store.has(BODY)).toBe(true);
		expect(store.get(JOURNAL)).toEqual({
			generation: 1,
			pending: [OTHER, KEY],
		});
		beforeWrite = undefined;
		unwritable.clear();
		expect(await loadMarks(KEY)).toBeNull();
		expect(await loadMarkList()).toEqual([]);
		expect(store.get(JOURNAL)).toEqual({ generation: 1, pending: [] });
		writes.length = 0;
		expect(await readMarksGeneration()).toBe(1);
		expect(writes).toEqual([]);
	});

	it("rejects an old draft even if that key was empty before clear", async () => {
		await saveMarks(doc([], "first"));
		const before = await readMarksGeneration();
		const changed = vi.fn();
		const stop = watchMarks(OTHER, changed);
		try {
			await clearAllMarks();
			expect(changed).toHaveBeenCalledOnce();
			const draft = { ...doc([], "delayed"), key: OTHER };
			writes.length = 0;
			await expect(
				saveMarks(draft, undefined, null, before),
			).rejects.toBeInstanceOf(MarksCleared);
			expect(writes).toEqual([]);
			expect(await loadMarks(OTHER)).toBeNull();
			await saveMarks(draft, undefined, null, await readMarksGeneration());
			expect((await loadMarks(OTHER))?.note).toBe("delayed");
			changed.mockClear();
			storeChanged(JOURNAL);
			expect(changed).toHaveBeenCalledOnce();
		} finally {
			stop();
		}
	});

	it("does not publish a restore or snapshot crossing a clear of an empty list", async () => {
		store.set(LIST, []);
		const snapshot = await readMarksSnapshot();
		const restore = await prepareMarksRestore([doc([], "stale")]);
		await clearAllMarks();
		writes.length = 0;
		await expect(restore()).rejects.toBeInstanceOf(MarksCleared);
		await expect(snapshot.verify()).rejects.toBeInstanceOf(MarksCleared);
		expect(writes).toEqual([]);
		expect(await loadMarks(KEY)).toBeNull();
	});

	it("does not adopt a new generation halfway through a save", async () => {
		afterRead = (key) => {
			if (key !== BODY) return;
			afterRead = undefined;
			store.set(JOURNAL, { generation: 1, pending: [] });
		};
		await expect(
			saveMarks(doc([], "stale"), undefined, null, 0),
		).rejects.toBeInstanceOf(MarksCleared);
		expect(writes).toEqual([]);
	});

	it("stops replay if a different window already cleared and saved new marks", async () => {
		store.set(JOURNAL, { generation: 1, pending: [KEY] });
		afterRead = (key) => {
			if (key !== LIST) return;
			afterRead = undefined;
			store.set(JOURNAL, { generation: 1, pending: [] });
			store.set(BODY, doc([], "after clear"));
		};
		await expect(loadMarks(KEY)).rejects.toThrow();
		expect(await loadMarks(KEY)).toMatchObject({ note: "after clear" });
		expect(writes).toEqual([]);
	});

	it("checks the index before replaying an interrupted clear", async () => {
		const kept = doc([], "still here");
		store.set(BODY, kept);
		store.set(JOURNAL, { generation: 1, pending: [KEY] });
		store.set(LIST, [null]);
		await expect(loadMarks(KEY)).rejects.toThrow("Invalid document list");
		expect(store.get(BODY)).toEqual(kept);
		expect(writes).toEqual([]);
	});
});

describe("backing up document marks", () => {
	it("rejects stale summaries, empty records and damaged marks", async () => {
		const saved = doc([highlight("kept")]);
		await saveMarks(saved);
		const [row] = await loadMarkList();
		writes.length = 0;
		for (const stale of [
			{ updatedAt: 9 },
			{ updatedAt: 11 },
			{ name: "Other.pdf" },
			{ count: 2 },
		]) {
			store.set(LIST, [{ ...row, ...stale }]);
			await expect(readMarksSnapshot()).rejects.toThrow();
		}
		store.set(LIST, [row]);
		store.set(BODY, { ...saved, marks: [null] });
		await expect(allMarks()).rejects.toThrow();
		store.set(LIST, [{ ...row, count: 0 }]);
		store.set(BODY, doc([], "  "));
		await expect(allMarks()).rejects.toThrow();
		expect(writes).toEqual([]);
	});

	it("includes documents with just a note or a scale", async () => {
		const note = doc([], "kept");
		const scales = { 0: { perPoint: 1, unit: "cm" } };
		const scale = { ...doc([]), key: OTHER, scales };
		await saveMarks(note);
		await saveMarks(scale);
		const { docs, verify } = await readMarksSnapshot();
		expect(docs).toMatchObject([scale, note]);
		await verify();
	});

	it("rechecks every raw record, the list and pending additions", async () => {
		await saveMarks(doc([highlight("kept")]));
		await saveMarks({ ...doc([], "second"), key: OTHER });
		writes.length = 0;
		const { verify } = await readMarksSnapshot();
		for (const key of [BODY, `marks_${OTHER}`, LIST, PENDING]) {
			unreadable.add(key);
			await expect(verify()).rejects.toThrow("read failed");
			unreadable.clear();
		}
		const original = store.get(BODY);
		// Identical count, timestamp and name, but different words.
		store.set(BODY, doc([highlight("changed")]));
		await expect(verify()).rejects.toThrow();
		// Even changes outside the normalized document must be noticed.
		store.set(BODY, { ...(original as object), revision: "new" });
		await expect(verify()).rejects.toThrow();
		store.set(BODY, original);
		store.set(PENDING, [KEY]);
		await expect(verify()).rejects.toThrow();
		store.delete(PENDING);
		store.set(LIST, []);
		await expect(verify()).rejects.toThrow();
		expect(writes).toEqual([]);
	});

	it("refuses an edit while allMarks is collecting documents", async () => {
		await saveMarks(doc([], "first"));
		afterRead = (key) => {
			if (key !== BODY) return;
			afterRead = undefined;
			store.set(BODY, doc([], "edited"));
		};
		await expect(allMarks()).rejects.toThrow();
		expect(await allMarks()).toMatchObject([{ note: "edited" }]);
	});

	it("backs up a new body even if the list and rollback failed", async () => {
		const first = doc([], "kept");
		beforeWrite = (key) => {
			if (key !== LIST) return;
			unwritable.add(LIST);
			unwritable.add(BODY);
		};
		await expect(restoreMarks([first])).rejects.toThrow("write failed");
		beforeWrite = undefined;
		unwritable.clear();
		expect(store.has(LIST)).toBe(false);
		expect(store.get(PENDING)).toEqual([KEY]);
		writes.length = 0;
		expect(await allMarks()).toMatchObject([first]);
		expect(writes).toEqual([]);
		expect(await restoreMarks([first])).toBe(0);
		expect(store.has(PENDING)).toBe(false);
		expect(await loadMarkList()).toMatchObject([{ key: KEY }]);
		expect(await allMarks()).toMatchObject([first]);
	});

	it("verifies the absent body of a cancelled first save", async () => {
		unwritable.add(BODY);
		await expect(saveMarks(doc([], "kept"))).rejects.toThrow("write failed");
		unwritable.clear();
		expect(await allMarks()).toEqual([]);
		const { verify } = await readMarksSnapshot();
		store.set(BODY, doc([], "recovered"));
		await expect(verify()).rejects.toThrow();
		const undo = await clearAllMarks();
		expect(undo).toMatchObject([{ note: "recovered" }]);
		expect(await allMarks()).toEqual([]);
		expect(await restoreMarks(undo)).toBe(1);
		expect(await allMarks()).toEqual(undo);
	});

	it("does not duplicate a listed body if marker cleanup fails", async () => {
		beforeWrite = (key) => {
			if (key === LIST) unwritable.add(PENDING);
		};
		await saveMarks(doc([], "first"));
		expect(store.get(PENDING)).toEqual([KEY]);
		expect(await allMarks()).toMatchObject([{ note: "first" }]);
		writes.length = 0;
		await saveMarks(doc([], "edited"));
		expect(writes).toEqual([BODY, LIST]);
		expect(await allMarks()).toMatchObject([{ note: "edited" }]);
	});

	it("preserves a concurrent addition to the pending list", async () => {
		const commit = await prepareMarksRestore([doc([], "new")]);
		store.set(PENDING, [OTHER]);
		await expect(commit()).rejects.toThrow("record changed");
		expect(store.has(BODY)).toBe(false);
		expect(store.get(PENDING)).toEqual([OTHER]);
		await saveMarks(doc([], "new"));
		expect(store.get(PENDING)).toEqual([OTHER]);
		expect(await allMarks()).toMatchObject([{ note: "new" }]);
	});

	it("rejects invalid pending keys and damaged unlisted bodies", async () => {
		for (const marker of ["bad", [KEY, KEY], [KEY, "bad"]]) {
			store.set(PENDING, marker);
			await expect(allMarks()).rejects.toThrow();
			await expect(restoreMarks([doc([], "new")])).rejects.toThrow();
		}
		store.set(PENDING, [KEY]);
		for (const broken of [{}, doc([]), { ...doc([], "old"), key: OTHER }]) {
			store.set(BODY, broken);
			await expect(allMarks()).rejects.toThrow();
		}
		expect(writes).toEqual([]);
	});
});

describe("restoring document marks", () => {
	it("checks even the last read before writing any record", async () => {
		const first = doc([], "first");
		const second = { ...doc([], "second"), key: OTHER };
		for (const key of [LIST, `marks_${OTHER}`, PENDING]) {
			unreadable.add(key);
			await expect(restoreMarks([first, second])).rejects.toThrow(
				"read failed",
			);
			unreadable.clear();
		}
		for (const bad of [
			{ ...second, marks: [null] },
			{ ...second, note: "" },
		])
			await expect(restoreMarks([first, bad])).rejects.toThrow();
		expect(writes).toEqual([]);
	});

	it("defers writes and keeps the newest record per document", async () => {
		const first = doc([], "first");
		const newer = { ...first, note: "newer", updatedAt: 20 };
		const commit = await prepareMarksRestore([first, newer, first]);
		expect(writes).toEqual([]);
		expect(await commit()).toBe(1);
		expect(writes).toEqual([PENDING, BODY, LIST, PENDING]);
		expect((await loadMarks(KEY))?.note).toBe("newer");
		expect(await restoreMarks([newer])).toBe(0);
		expect(writes).toEqual([PENDING, BODY, LIST, PENDING]);
	});

	it("keeps a newer list timestamp when the body is older", async () => {
		const older = doc([], "local");
		await saveMarks(older);
		const latest = { ...(await loadMarkList())[0], updatedAt: 30 };
		store.set(LIST, [latest]);
		writes.length = 0;
		const incoming = { ...doc([], "backup"), updatedAt: 20 };
		expect(await restoreMarks([incoming])).toBe(0);
		expect(writes).toEqual([]);
		expect(await loadMarkList()).toEqual([latest]);
		expect((await loadMarks(KEY))?.note).toBe("local");
	});

	it("repairs a stale list without reading unrelated bodies", async () => {
		await saveMarks(doc([], "first"));
		await saveMarks({ ...doc([], "second"), key: OTHER });
		unreadable.add(`marks_${OTHER}`);
		store.set(BODY, { ...doc([], "newer"), updatedAt: 30 });
		writes.length = 0;
		const incoming = { ...doc([], "backup"), updatedAt: 20 };
		expect(await restoreMarks([incoming])).toBe(0);
		expect(writes).toEqual([LIST]);
		expect((await loadMarks(KEY))?.note).toBe("newer");
		expect((await loadMarkList())[0].updatedAt).toBe(30);
	});

	it("does not overwrite a concurrent change after preparation", async () => {
		const first = { ...doc([], "first"), key: OTHER };
		const commit = await prepareMarksRestore([first, doc([], "backup")]);
		store.set(BODY, doc([], "other window"));
		await expect(commit()).rejects.toThrow("record changed");
		expect((await loadMarks(KEY))?.note).toBe("other window");
		expect(await loadMarks(OTHER)).toBeNull();
		expect(store.has(LIST)).toBe(false);
	});

	it("does not publish a repair for a body changed since preflight", async () => {
		const first = doc([], "first");
		await saveMarks(first);
		store.delete(LIST);
		const commit = await prepareMarksRestore([first]);
		const newest = { ...doc([], "other window"), updatedAt: 20 };
		store.set(BODY, newest);
		writes.length = 0;
		await expect(commit()).rejects.toThrow();
		expect(writes).toEqual([]);
		expect(await restoreMarks([first])).toBe(0);
		expect(await allMarks()).toMatchObject([newest]);
	});

	it("retries a failed list write and repairs an orphaned record", async () => {
		const incoming = doc([], "backup");
		unwritable.add(LIST);
		await expect(restoreMarks([incoming])).rejects.toThrow("write failed");
		expect(store.has(BODY)).toBe(false);
		unwritable.clear();
		expect(await restoreMarks([incoming])).toBe(1);
		store.delete(LIST);
		writes.length = 0;
		expect(await restoreMarks([incoming])).toBe(0);
		expect(writes).toEqual([LIST]);
		expect((await allMarks()).map((item) => item.note)).toEqual(["backup"]);
	});
});

describe("marks in order", () => {
	it("sorts dense ink without spreading points as function arguments", () => {
		const dense: DocMark = {
			id: "ink",
			kind: "ink",
			page: 0,
			createdAt: 1,
			color: "#333",
			width: 1,
			points: Array.from({ length: 200_000 }, (): [number, number] => [
				0.1, 0.5,
			]),
		};
		expect(sortMarks([dense, highlight("earlier")]).map((m) => m.id)).toEqual([
			"earlier",
			"ink",
		]);
	});

	it("sorts by page, then down the page", () => {
		const sorted = sortMarks([
			highlight("c", 1, 0.1),
			highlight("b", 0, 0.5),
			highlight("a", 0, 0.1),
		]);
		expect(sorted.map((m) => m.id)).toEqual(["a", "b", "c"]);
	});

	it("writes them as Markdown, with notes and pages", () => {
		const text = marksToMarkdown(
			"Report.pdf",
			{
				note: "Read before Friday",
				marks: [
					{ ...highlight("a", 2), note: "Ask about this" } as DocMark,
					{
						id: "n",
						createdAt: 1,
						kind: "note",
						page: 0,
						x: 0.1,
						y: 0.1,
						text: "A thought",
					},
				],
			},
			(page) => `p. ${page + 1}`,
		);
		expect(text).toBe(
			"# Report\n\nRead before Friday\n\n- A thought (p. 1)\n\n> words a (p. 3)\n\nAsk about this\n",
		);
	});

	it("does not quote words under a black box, and keeps what was written about them", () => {
		const text = marksToMarkdown(
			"Report.pdf",
			{
				note: "",
				marks: [
					{ ...highlight("hidden"), note: "Ask the bank" } as DocMark,
					highlight("same spot, next page", 1),
					{
						id: "box",
						createdAt: 2,
						kind: "blackout",
						page: 0,
						x: 0.3,
						y: 0.09,
						w: 0.2,
						h: 0.04,
					},
					{
						id: "under",
						createdAt: 3,
						kind: "note",
						page: 0,
						x: 0.4,
						y: 0.1,
						text: "A thought",
					},
				],
			},
			(page) => `p. ${page + 1}`,
		);
		expect(text).toBe(
			"# Report\n\n> \u2588\u2588\u2588\u2588\u2588 (p. 1)\n\nAsk the bank\n\n> words same spot, next page (p. 2)\n",
		);
	});

	it("reads back a black box, and nothing that is not one", () => {
		const box = { id: "b", createdAt: 1, kind: "blackout", page: 0 };
		expect(
			validMark({ ...box, x: 0.1, y: 0.2, w: 0.3, h: 0.4, extra: 1 }),
		).toEqual({ ...box, x: 0.1, y: 0.2, w: 0.3, h: 0.4 });
		expect(validMark({ ...box, x: 0.1, y: 0.2, w: 0.3 })).toBeNull();
	});

	it("leaves out what is only drawn", () => {
		const text = marksToMarkdown(
			"Report.pdf",
			{
				note: "",
				marks: [
					{
						id: "i",
						createdAt: 1,
						kind: "ink",
						page: 0,
						points: [[0.1, 0.1]],
						color: "#000000",
						width: 1,
					},
				],
			},
			() => "p. 1",
		);
		expect(text).toBe("# Report\n");
	});
});
