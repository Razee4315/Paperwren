// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
	createStoredValue,
	flushAllStores,
	onStoreFailed,
	registerFlush,
} from "../storedValue";

const store = new Map<string, unknown>();
let failGet = false;
let failSet = false;
const setSpy = vi.fn();

vi.mock("../backend", () => ({
	backend: {
		storeGet: async (key: string) => {
			if (failGet) throw new Error("read failed");
			return store.has(key) ? store.get(key) : null;
		},
		storeSet: async (key: string, value: unknown) => {
			setSpy(key, value);
			if (failSet) throw new Error("write failed");
			if (value === null || value === undefined) store.delete(key);
			else store.set(key, value);
		},
	},
}));

const normalize = (raw: unknown): { count: number; label: string } => {
	const obj = raw as Partial<{ count: number; label: string }> | null;
	return {
		count: typeof obj?.count === "number" ? obj.count : 0,
		label: typeof obj?.label === "string" ? obj.label : "init",
	};
};

describe("createStoredValue", () => {
	beforeEach(() => {
		store.clear();
		failGet = false;
		failSet = false;
		setSpy.mockClear();
		vi.useFakeTimers();
	});

	afterEach(() => {
		vi.useRealTimers();
	});

	it("treats a missing key (null) as initial defaults and opens the write gate", async () => {
		const failed = vi.fn();
		const stop = onStoreFailed(failed);
		const sv = createStoredValue({
			key: "missing_key",
			initial: { count: 0, label: "init" },
			normalize,
		});
		await sv.load();
		expect(sv.ready.get()).toBe(true);
		expect(sv.value.get()).toEqual({ count: 0, label: "init" });
		expect(failed).not.toHaveBeenCalled();
		stop();
	});

	it("keeps ready false on read rejection, never overwrites saved data, and allows retry", async () => {
		store.set("protected_key", { count: 42, label: "saved" });
		failGet = true;
		const retries: Array<() => void> = [];
		const stop = onStoreFailed((retry) => retries.push(retry));

		const sv = createStoredValue({
			key: "protected_key",
			initial: { count: 0, label: "init" },
			normalize,
		});

		await sv.load();
		expect(sv.ready.get()).toBe(false);
		expect(retries).toHaveLength(1);

		// Edits before a successful read must not flush defaults over saved data.
		sv.edit((v) => ({ ...v, count: v.count + 1 }));
		const flushed = await sv.flush();
		expect(flushed).toBe(false);
		expect(setSpy).not.toHaveBeenCalled();

		// Retry once the store recovers: saved data is read and queued edit applied on top.
		failGet = false;
		retries[0]();
		await vi.runAllTimersAsync();
		expect(sv.ready.get()).toBe(true);
		expect(sv.value.get()).toEqual({ count: 43, label: "saved" });
		expect(store.get("protected_key")).toEqual({ count: 43, label: "saved" });
		stop();
	});

	it("batches a burst of edits into a single write after delay", async () => {
		store.set("burst_key", { count: 10, label: "start" });
		const sv = createStoredValue({
			key: "burst_key",
			initial: { count: 0, label: "init" },
			normalize,
			delay: 200,
		});
		await sv.load();
		sv.edit((v) => ({ ...v, count: v.count + 1 }));
		sv.edit((v) => ({ ...v, count: v.count + 2 }));
		sv.edit((v) => ({ ...v, label: "done" }));
		expect(sv.value.get()).toEqual({ count: 13, label: "done" });
		expect(setSpy).not.toHaveBeenCalled();

		await vi.advanceTimersByTimeAsync(200);
		expect(setSpy).toHaveBeenCalledTimes(1);
		expect(store.get("burst_key")).toEqual({ count: 13, label: "done" });
	});

	it("keeps failed writes pending and flushes them on retry", async () => {
		const retries: Array<() => void> = [];
		const stop = onStoreFailed((retry) => retries.push(retry));
		const sv = createStoredValue({
			key: "retry_write",
			initial: { count: 0, label: "init" },
			normalize,
			delay: 50,
		});
		await sv.load();

		failSet = true;
		sv.edit((v) => ({ ...v, count: 7 }));
		await vi.advanceTimersByTimeAsync(50);
		expect(retries).toHaveLength(1);
		expect(store.has("retry_write")).toBe(false);

		failSet = false;
		retries[0]();
		await vi.runAllTimersAsync();
		expect(store.get("retry_write")).toEqual({ count: 7, label: "init" });
		stop();
	});

	it("rolls back a failed commit and rejects if load failed", async () => {
		failGet = true;
		const svFail = createStoredValue({
			key: "commit_unloaded",
			initial: { count: 0, label: "init" },
			normalize,
		});
		await expect(svFail.commit((v) => ({ ...v, count: 5 }))).rejects.toThrow(
			"commit_unloaded not read",
		);

		failGet = false;
		const sv = createStoredValue({
			key: "commit_write_fail",
			initial: { count: 1, label: "ok" },
			normalize,
		});
		await sv.load();
		failSet = true;
		await expect(sv.commit((v) => ({ ...v, count: 99 }))).rejects.toThrow(
			"commit_write_fail not kept",
		);
		expect(sv.value.get()).toEqual({ count: 0, label: "init" });
	});
});

describe("flushAllStores", () => {
	beforeEach(() => {
		store.clear();
		failGet = false;
		failSet = false;
		setSpy.mockClear();
		vi.useFakeTimers();
	});

	afterEach(() => {
		vi.useRealTimers();
	});

	const writesOf = (key: string) =>
		setSpy.mock.calls.filter(([written]) => written === key).length;

	it("writes what waits in every store now, not after its delay", async () => {
		const sv = createStoredValue({
			key: "flush_all_now",
			initial: { count: 0, label: "init" },
			normalize,
			delay: 60_000,
		});
		await sv.load();
		sv.edit((v) => ({ ...v, count: 3 }));
		expect(writesOf("flush_all_now")).toBe(0);

		expect(await flushAllStores()).toBe(true);
		expect(store.get("flush_all_now")).toEqual({ count: 3, label: "init" });
		expect(writesOf("flush_all_now")).toBe(1);
		// Not written a second time when the delay would have run out.
		await vi.runAllTimersAsync();
		expect(writesOf("flush_all_now")).toBe(1);
	});

	it("waits for the stores kept their own way, and says when one is not kept", async () => {
		let done = false;
		const stopKept = registerFlush(async () => {
			await Promise.resolve();
			done = true;
			return true;
		});
		expect(await flushAllStores()).toBe(true);
		expect(done).toBe(true);

		const stopLost = registerFlush(async () => false);
		const stopThrown = registerFlush(async () => {
			throw new Error("gone");
		});
		// Never rejects: an update installing goes on.
		await expect(flushAllStores()).resolves.toBe(false);

		stopLost();
		stopThrown();
		expect(await flushAllStores()).toBe(true);
		stopKept();
	});

	it("says a write that failed, and keeps its change for the next", async () => {
		const sv = createStoredValue({
			key: "flush_all_fails",
			initial: { count: 0, label: "init" },
			normalize,
			delay: 60_000,
		});
		await sv.load();
		sv.edit((v) => ({ ...v, count: 9 }));
		failSet = true;
		expect(await flushAllStores()).toBe(false);
		expect(sv.value.get()).toEqual({ count: 9, label: "init" });
		failSet = false;
		expect(await flushAllStores()).toBe(true);
		expect(store.get("flush_all_fails")).toEqual({ count: 9, label: "init" });
	});
});
