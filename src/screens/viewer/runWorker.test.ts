import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const made: FakeWorker[] = [];
class FakeWorker {
	onmessage: ((e: { data: unknown }) => void) | null = null;
	onerror: ((e: { message?: string }) => void) | null = null;
	posted: Array<{ type: string }> = [];
	ended = false;
	constructor() {
		made.push(this);
	}
	postMessage(message: { type: string }) {
		this.posted.push(message);
	}
	terminate() {
		this.ended = true;
	}
}

const load = () => import("./runWorker");
const parse = (run: Awaited<ReturnType<typeof load>>["runWorker"]) =>
	run<string>(
		{ type: "workbook", buffer: "a,b" },
		new AbortController().signal,
	);

describe("a worker started while the file is read", () => {
	beforeEach(() => {
		vi.resetModules();
		vi.useFakeTimers();
		vi.stubGlobal("Worker", FakeWorker);
		made.length = 0;
	});
	afterEach(() => {
		vi.useRealTimers();
		vi.unstubAllGlobals();
	});

	it("is the one the next parse uses, and only that one", async () => {
		const { readyWorker, runWorker } = await load();
		readyWorker();
		readyWorker();
		expect(made).toHaveLength(1);
		const first = parse(runWorker);
		expect(made).toHaveLength(1);
		expect(made[0].posted.map((m) => m.type)).toEqual(["ready", "workbook"]);
		const second = parse(runWorker);
		expect(made).toHaveLength(2);
		made[0].onmessage?.({ data: "one" });
		made[1].onmessage?.({ data: "two" });
		expect(await first).toBe("one");
		expect(await second).toBe("two");
		expect(made.every((w) => w.ended)).toBe(true);
	});

	it("is ended when no parse comes for it", async () => {
		const { readyWorker, runWorker } = await load();
		readyWorker();
		vi.advanceTimersByTime(20_000);
		expect(made[0].ended).toBe(true);
		void parse(runWorker);
		expect(made).toHaveLength(2);
	});

	it("is not used once it has failed to start", async () => {
		const { readyWorker, runWorker } = await load();
		readyWorker();
		made[0].onerror?.({ message: "blocked" });
		void parse(runWorker);
		expect(made).toHaveLength(2);
		expect(made[1].posted.map((m) => m.type)).toEqual(["workbook"]);
	});
});
