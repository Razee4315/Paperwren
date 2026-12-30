import { describe, expect, it, vi } from "vitest";
import { createCallerReturn } from "../returnToCaller";

describe("return to the calling app", () => {
	it("waits for the last write and consumes a second Back while saving", async () => {
		let finish!: (saved: boolean) => void;
		const write = new Promise<boolean>((resolve) => {
			finish = resolve;
		});
		const flush = vi.fn(() => write);
		const leave = vi.fn();
		const failed = vi.fn();
		const run = createCallerReturn();
		const go = () => run(flush, () => true, leave, failed);
		const first = go();
		await go();
		expect(flush).toHaveBeenCalledOnce();
		expect(leave).not.toHaveBeenCalled();
		finish(true);
		await first;
		expect(leave).toHaveBeenCalledOnce();
		expect(failed).not.toHaveBeenCalled();
	});

	it("stays on failure and allows a deliberate retry", async () => {
		const run = createCallerReturn();
		const leave = vi.fn();
		const failed = vi.fn();
		const flush = vi
			.fn(async () => true)
			.mockResolvedValueOnce(false)
			.mockRejectedValueOnce(new Error("write failed"));
		await run(flush, () => true, leave, failed);
		await run(flush, () => true, leave, failed);
		expect(failed).toHaveBeenCalledTimes(2);
		expect(leave).not.toHaveBeenCalled();
		await run(flush, () => true, leave, failed);
		expect(leave).toHaveBeenCalledOnce();
	});

	it("ignores a late callback if the foreground route changed", async () => {
		const leave = vi.fn();
		const active = vi.fn(() => false).mockReturnValueOnce(true);
		await createCallerReturn()(async () => true, active, leave, vi.fn());
		expect(leave).not.toHaveBeenCalled();
	});
});
