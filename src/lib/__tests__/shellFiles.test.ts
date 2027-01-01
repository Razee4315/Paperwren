import { describe, expect, it } from "vitest";
import { asBytes } from "../shellFiles";

describe("asBytes", () => {
	it("keeps raw bytes without a copy and turns a JSON list into bytes", () => {
		const buffer = new Uint8Array([1, 2, 3]).buffer;
		const view = asBytes(buffer);
		expect(view.buffer).toBe(buffer);
		expect(Array.from(view)).toEqual([1, 2, 3]);
		const bytes = new Uint8Array([4, 5]);
		expect(asBytes(bytes)).toBe(bytes);
		expect(Array.from(asBytes([6, 7, 255]))).toEqual([6, 7, 255]);
	});
});
