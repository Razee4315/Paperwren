import { beforeEach, describe, expect, it, vi } from "vitest";
import {
	type KeptRead,
	clearReads,
	loadRead,
	onReadsCleared,
	readCount,
	readSnapshot,
	restoreReads,
	saveRead,
} from "../ocrStore";
import { storeChanged } from "../storeSync";

const FIRST = "a".repeat(32);
const SECOND = "b".repeat(32);
const BODY = `read_${FIRST}`;
const OTHER = `read_${SECOND}`;
const LIST = "reads_v1";
const JOURNAL = "reads_clear_v1";
const data = new Map<string, unknown>();
const writes: string[] = [];
const unreadable = new Set<string>();
let failWrite: ((key: string, value: unknown) => boolean) | undefined;

vi.mock("../backend", () => ({
	backend: {
		documentKeys: async (prefix: string) => {
			if (unreadable.has(prefix)) throw new Error("enumeration failed");
			return [...data.keys()]
				.filter((key) => key.startsWith(prefix))
				.map((key) => key.slice(prefix.length))
				.filter((key) => /^[a-f0-9]{32}$/.test(key));
		},
		storeGet: async (key: string) => {
			if (unreadable.has(key)) throw new Error("read failed");
			return structuredClone(data.get(key) ?? null);
		},
		storeSet: async (
			key: string,
			value: unknown,
			expected?: { value: unknown },
		) => {
			writes.push(key);
			if (failWrite?.(key, value)) throw new Error("write failed");
			const prior = JSON.stringify(data.get(key) ?? null);
			if (expected && JSON.stringify(expected.value) !== prior)
				throw new Error("record changed");
			if (value === null) data.delete(key);
			else data.set(key, structuredClone(value));
		},
	},
}));

function scan(text: string): KeptRead {
	return {
		language: "en",
		rotation: 90,
		pages: {
			0: [{ text, words: [], x: 0, y: 0, w: 1, h: 1, opens: true }],
		},
	};
}

beforeEach(() => {
	data.clear();
	writes.length = 0;
	unreadable.clear();
	failWrite = undefined;
});

describe("saved scan text", () => {
	it("remembers both languages in order through Clear and Undo", async () => {
		const pair: KeptRead = { ...scan("Москва 2026"), language: "ru+en" };
		await saveRead(FIRST, pair);
		expect(await loadRead(FIRST)).toEqual(pair);
		const undo = await clearReads();
		expect(await loadRead(FIRST)).toBeNull();
		expect(await restoreReads(undo)).toBe(1);
		expect(await loadRead(FIRST)).toEqual(pair);
		data.set(BODY, { ...pair, language: "ru+it" });
		await expect(loadRead(FIRST)).rejects.toThrow();
	});

	it("recounts other windows and unlisted bodies, keeping marks separate", async () => {
		await saveRead(FIRST, scan("old"));
		expect(await readCount()).toBe(1);
		data.set(OTHER, scan("unlisted"));
		data.set(`marks_${FIRST}`, "separate");
		expect(await readCount()).toBe(2);
		const undo = await clearReads();
		expect(undo).toHaveLength(2);
		expect(data.has(BODY)).toBe(false);
		expect(data.has(OTHER)).toBe(false);
		expect(data.get(`marks_${FIRST}`)).toBe("separate");
		expect(data.get(JOURNAL)).toEqual({ generation: 1, pending: [] });
		expect(await readCount()).toBe(0);
		await saveRead(FIRST, scan("new"));
		expect(await restoreReads(undo)).toBe(1);
		expect(await loadRead(FIRST)).toEqual(scan("new"));
		expect(await loadRead(SECOND)).toEqual(scan("unlisted"));
		expect(await restoreReads(undo)).toBe(0);
		expect(await readCount()).toBe(2);
	});

	it("reads the entire set before writing the deletion journal", async () => {
		data.set(LIST, [FIRST, SECOND]);
		data.set(BODY, scan("first"));
		data.set(OTHER, scan("last"));
		for (const key of ["read_", JOURNAL, LIST, BODY, OTHER]) {
			unreadable.add(key);
			await expect(clearReads()).rejects.toThrow();
			unreadable.clear();
		}
		data.delete(OTHER);
		await expect(clearReads()).rejects.toThrow();
		data.set(OTHER, { language: "en", pages: { 0: [null] } });
		await expect(clearReads()).rejects.toThrow();
		data.set(LIST, [FIRST, "bad"]);
		await expect(clearReads()).rejects.toThrow();
		expect(writes).toEqual([]);
		expect(data.get(BODY)).toEqual(scan("first"));
	});

	it("restores the prior generation and all bodies after a write failure", async () => {
		data.set(LIST, [FIRST, SECOND]);
		data.set(BODY, scan("first"));
		data.set(OTHER, scan("last"));
		data.set(JOURNAL, { generation: 4, pending: [] });
		const before = structuredClone(data);
		const heard = vi.fn();
		const stop = onReadsCleared(heard);
		try {
			for (const point of [0, 1, 2, 3, 4]) {
				// Journal, each body, index, then the journal's completion.
				writes.length = 0;
				failWrite = () => writes.length === point + 1;
				await expect(clearReads()).rejects.toThrow("write failed");
				expect(data).toEqual(before);
				expect(heard).not.toHaveBeenCalled();
			}
		} finally {
			stop();
		}
	});

	it("replays interrupted deletion before reading and preserves unrelated scans", async () => {
		const extra = "c".repeat(32);
		data.set(LIST, [FIRST, SECOND, extra]);
		data.set(OTHER, scan("partly cleared"));
		data.set(`read_${extra}`, scan("keep"));
		data.set(JOURNAL, { generation: 2, pending: [FIRST, SECOND] });
		failWrite = (key) => key === LIST;
		await expect(loadRead(SECOND)).rejects.toThrow("write failed");
		expect(data.has(OTHER)).toBe(false);
		expect(data.get(JOURNAL)).toEqual({
			generation: 2,
			pending: [FIRST, SECOND],
		});
		failWrite = undefined;
		expect(await readSnapshot(FIRST)).toEqual({ generation: 2, read: null });
		expect(data.get(LIST)).toEqual([extra]);
		expect(data.get(JOURNAL)).toEqual({ generation: 2, pending: [] });
		writes.length = 0;
		expect(await loadRead(extra)).toEqual(scan("keep"));
		expect(await readCount()).toBe(1);
		expect(writes).toEqual([]);
	});

	it("never follows a malformed journal to a different store key", async () => {
		data.set(BODY, scan("first"));
		data.set(JOURNAL, { generation: 1, pending: [FIRST, "wrong"] });
		await expect(loadRead(FIRST)).rejects.toThrow();
		await expect(clearReads()).rejects.toThrow();
		expect(writes).toEqual([]);
		expect(data.has(BODY)).toBe(true);
	});

	it("refuses delayed saves and removals from before clear", async () => {
		await saveRead(FIRST, scan("first"));
		const before = await readSnapshot(SECOND);
		const heard = vi.fn();
		const stop = onReadsCleared(heard);
		try {
			await clearReads();
			expect(heard).toHaveBeenCalledOnce();
			writes.length = 0;
			expect(await saveRead(SECOND, scan("late"), before.generation)).toBe(
				false,
			);
			expect(writes).toEqual([]);
			const after = await readSnapshot(SECOND);
			expect(after.read).toBeNull();
			expect(await saveRead(SECOND, scan("new"), after.generation)).toBe(true);
			expect(await saveRead(SECOND, null, before.generation)).toBe(false);
			expect(await loadRead(SECOND)).toEqual(scan("new"));
			heard.mockClear();
			storeChanged(JOURNAL);
			expect(heard).toHaveBeenCalledOnce();
		} finally {
			stop();
		}
	});

	it("remembers which pages have no words", async () => {
		await saveRead(FIRST, { ...scan("front"), blank: [1, 3] });
		expect((await loadRead(FIRST))?.blank).toEqual([1, 3]);
		data.set(BODY, { ...scan("front"), blank: [1, -2, 0.5, "4", null] });
		expect((await loadRead(FIRST))?.blank).toEqual([1]);
	});

	it("rolls back a scan if saving its index fails", async () => {
		await saveRead(FIRST, scan("keep"));
		failWrite = (key) => key === LIST;
		await expect(saveRead(FIRST, scan("new"))).rejects.toThrow();
		await expect(saveRead(SECOND, scan("new"))).rejects.toThrow();
		expect(await loadRead(FIRST)).toEqual(scan("keep"));
		expect(await loadRead(SECOND)).toBeNull();
		expect(await readCount()).toBe(1);
	});

	it("refreshes an open scan after Undo in this or another window", async () => {
		await saveRead(FIRST, scan("saved"));
		const snapshot = await clearReads();
		const heard = vi.fn();
		const stop = onReadsCleared(heard, FIRST);
		try {
			await restoreReads(snapshot);
			expect(heard).toHaveBeenCalledOnce();
			expect(await readSnapshot(FIRST)).toMatchObject({
				read: scan("saved"),
				generation: 1,
			});
			heard.mockClear();
			storeChanged(OTHER);
			expect(heard).not.toHaveBeenCalled();
			storeChanged(BODY);
			expect(heard).toHaveBeenCalledOnce();
		} finally {
			stop();
		}
		storeChanged(BODY);
		expect(heard).toHaveBeenCalledOnce();
	});
});
