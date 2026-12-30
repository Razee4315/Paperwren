import { describe, expect, it } from "vitest";
import {
	StoreChanged,
	createCheckedWriter,
	createSerializedWriter,
} from "../serializedWriter";

describe("createSerializedWriter", () => {
	it("checks each queued write against its own expectation", async () => {
		let stored: unknown = null;
		const write = createCheckedWriter(async (key, value, expected) => {
			if (expected?.value !== stored) throw new StoreChanged(key);
			stored = value;
		});
		const first = write("note", "kept", { value: null });
		const stale = write("note", null, { value: null });
		const next = write("note", "latest", { value: "kept" });
		await first;
		await expect(stale).rejects.toBeInstanceOf(StoreChanged);
		await next;
		expect(stored).toBe("latest");
	});

	it("runs writes for one key in submission order even when slow", async () => {
		const seen: string[] = [];
		const write = async (_key: string, value: unknown) => {
			if (value === "stale") {
				// the first write is slower than the second
				await new Promise((r) => setTimeout(r, 20));
			}
			seen.push(String(value));
		};
		const serialized = createSerializedWriter(write);
		serialized("recents", "stale");
		await serialized("recents", "fresh");
		expect(seen).toEqual(["stale", "fresh"]);
	});

	it("does not let a failed write poison the chain", async () => {
		const seen: unknown[] = [];
		const write = async (_key: string, value: unknown) => {
			if (value === "boom") throw new Error("boom");
			seen.push(value);
		};
		const serialized = createSerializedWriter(write);
		await serialized("k", "boom");
		await serialized("k", "after");
		expect(seen).toEqual(["after"]);
	});

	it("runs independent keys concurrently", async () => {
		let running = 0;
		let maxRunning = 0;
		const write = async () => {
			running++;
			maxRunning = Math.max(maxRunning, running);
			await new Promise((r) => setTimeout(r, 5));
			running--;
		};
		const serialized = createSerializedWriter(write);
		await Promise.all([serialized("a", 1), serialized("b", 2)]);
		expect(maxRunning).toBe(2);
	});
});
