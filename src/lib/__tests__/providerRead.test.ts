// @vitest-environment jsdom
import { afterEach, describe, expect, it, vi } from "vitest";
import { readUriBounded } from "../backend";
import { MAX_WHOLE_READ_BYTES } from "../formats";

const uri = "content://test/documents/one";
function bridge(answer: unknown) {
	const endRead = vi.fn();
	const readPart = vi.fn(() => btoa("abcd"));
	const beginRead = vi.fn((_target: string, token: string) => {
		if (answer !== undefined) window.__paperwrenRead?.(token, answer);
		return true;
	});
	window.__paperwrenAndroidExtras = {
		beginRead,
		readPart,
		endRead,
	} as unknown as Window["__paperwrenAndroidExtras"];
	return { endRead, readPart, beginRead };
}

afterEach(() => {
	window.__paperwrenAndroidExtras = undefined;
	window.__paperwrenRead = undefined;
});

describe("bounded Android reads", () => {
	it("uses the measured stream length and rejects a short transfer", async () => {
		const { readPart, endRead } = bridge(4);
		const buffer = await readUriBounded(uri);
		expect(Array.from(new Uint8Array(buffer))).toEqual([97, 98, 99, 100]);
		expect(readPart).toHaveBeenCalledWith(expect.any(String), 0, 4);
		readPart.mockReturnValue(btoa("abc"));
		await expect(readUriBounded(uri)).rejects.toThrow();
		expect(endRead).toHaveBeenCalledTimes(2);
	});
	it.each([-1, null, "too_large", MAX_WHOLE_READ_BYTES + 1])(
		"refuses %s before transfer and releases the spool",
		async (value) => {
			const { readPart, endRead } = bridge(value);
			await expect(readUriBounded(uri)).rejects.toThrow();
			expect(readPart).not.toHaveBeenCalled();
			expect(endRead).toHaveBeenCalledOnce();
		},
	);
	it("caps IDs independently and closes a pending stream on cancel", async () => {
		const large = bridge(4 * 1024 * 1024 + 1);
		await expect(readUriBounded(uri, true)).rejects.toThrow();
		expect(large.readPart).not.toHaveBeenCalled();
		const pending = bridge(undefined);
		const controller = new AbortController();
		const read = readUriBounded(uri, false, controller.signal);
		controller.abort();
		await expect(read).rejects.toThrow();
		expect(pending.endRead).toHaveBeenCalledOnce();
	});
	it("cancels even if the provider just answered with an empty file", async () => {
		const { endRead, readPart } = bridge(0);
		const controller = new AbortController();
		const read = readUriBounded(uri, false, controller.signal);
		controller.abort();
		await expect(read).rejects.toThrow();
		expect(endRead).toHaveBeenCalledOnce();
		expect(readPart).not.toHaveBeenCalled();
	});
	it("explains a stream over the limit without offering to locate it again", async () => {
		bridge("too_large");
		await expect(readUriBounded(uri)).rejects.toMatchObject({
			failure: "too_large",
		});
	});
});
