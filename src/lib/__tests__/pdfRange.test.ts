import type { PDFDataRangeTransport } from "pdfjs-dist";
import { afterEach, describe, expect, it, vi } from "vitest";

function toBase64(bytes: Uint8Array): string {
	let bin = "";
	for (let i = 0; i < bytes.length; i++) bin += String.fromCharCode(bytes[i]);
	return btoa(bin);
}

describe("pdfRange", () => {
	const originalWindow = globalThis.window;

	afterEach(() => {
		vi.resetModules();
		vi.restoreAllMocks();
		if (originalWindow === undefined) {
			Reflect.deleteProperty(globalThis, "window");
		} else {
			Object.defineProperty(globalThis, "window", {
				value: originalWindow,
				configurable: true,
				writable: true,
			});
		}
	});

	function mockWindow(extras?: Record<string, unknown>, tauri = true) {
		const fakeWindow = {
			location: { search: "" },
			...(tauri ? { __TAURI_INTERNALS__: {} } : {}),
			...(extras ? { __paperwrenAndroidExtras: extras } : {}),
			setTimeout: globalThis.setTimeout.bind(globalThis),
		};
		Object.defineProperty(globalThis, "window", {
			value: fakeWindow,
			configurable: true,
			writable: true,
		});
		return fakeWindow;
	}

	it("exports RANGE_CHUNK as 256 KiB and detects streamable reopen handles", async () => {
		mockWindow({
			readRange: () => "",
			fileSize: () => 1024,
		});
		const mod = await import("../pdfRange");
		expect(mod.RANGE_CHUNK).toBe(256 * 1024);
		expect(mod.canStream({ kind: "path", path: "/tmp/doc.pdf" })).toBe(true);
		expect(mod.canStream({ kind: "managed", path: "imports/a.pdf" })).toBe(
			true,
		);
		expect(mod.canStream({ kind: "uri", uri: "content://doc/1" })).toBe(true);
		expect(mod.canStream({ kind: "browser", key: "1" })).toBe(false);
	});

	it("rejects uri streaming when Android range bridge methods are missing", async () => {
		mockWindow({});
		const mod = await import("../pdfRange");
		expect(mod.canStream({ kind: "uri", uri: "content://doc/1" })).toBe(false);
	});

	it("streams multi-piece reads, detects short reads, and builds head+tail samples", async () => {
		const size = 2 * 1024 * 1024 + 512;
		const backing = new Uint8Array(size);
		for (let i = 0; i < size; i++) backing[i] = (i * 31) & 0xff;

		const readRangeSpy = vi.fn(
			(_target: string, offset: number, length: number) =>
				toBase64(backing.subarray(offset, offset + length)),
		);
		const closeRangeSpy = vi.fn();
		mockWindow({
			fileSize: () => size,
			readRange: readRangeSpy,
			closeRange: closeRangeSpy,
		});

		const mod = await import("../pdfRange");
		const source = await mod.streamSource({
			kind: "uri",
			uri: "content://docs/big",
		});
		expect(source).not.toBeNull();
		if (!source) return;

		// Multi-piece read larger than 1 MiB BRIDGE_PIECE
		const multi = await source.readRange(10, 1024 * 1024 + 200);
		expect(multi.byteLength).toBe(1024 * 1024 + 200);
		expect(multi[0]).toBe(backing[10]);
		expect(multi[multi.byteLength - 1]).toBe(
			backing[10 + 1024 * 1024 + 200 - 1],
		);
		expect(readRangeSpy).toHaveBeenCalledTimes(2);

		// Sample uses first 1 MiB + last 1 MiB + `:${size}`
		const sample = await source.readSample();
		const suffix = new TextEncoder().encode(`:${size}`);
		expect(sample.byteLength).toBe(2 * (1 << 20) + suffix.byteLength);
		expect(sample[0]).toBe(backing[0]);
		expect(sample[(1 << 20) - 1]).toBe(backing[(1 << 20) - 1]);
		expect(sample[1 << 20]).toBe(backing[size - (1 << 20)]);
		expect(
			new TextDecoder().decode(
				sample.subarray(sample.byteLength - suffix.length),
			),
		).toBe(`:${size}`);

		// Short read throws instead of returning truncated bytes
		readRangeSpy.mockImplementationOnce(() => toBase64(new Uint8Array(4)));
		await expect(source.readRange(0, 16)).rejects.toThrow("short read");

		source.close?.();
		expect(closeRangeSpy).toHaveBeenCalledWith("content://docs/big");
	});

	it("routes createRangeTransport requests, errors, and abort cleanup", async () => {
		mockWindow({}, false);
		const mod = await import("../pdfRange");

		class FakeTransport {
			length: number;
			received: Array<{ begin: number; bytes: Uint8Array }> = [];
			constructor(length: number, _initialData: Uint8Array | null) {
				this.length = length;
			}
			onDataRange(begin: number, chunk: Uint8Array) {
				this.received.push({ begin, bytes: chunk });
			}
		}

		const close = vi.fn();
		const readRange = vi
			.fn<(offset: number, length: number) => Promise<Uint8Array>>()
			.mockResolvedValueOnce(new Uint8Array([1, 2, 3, 4]))
			.mockRejectedValueOnce(new Error("boom"));
		const onError = vi.fn();

		const transport = mod.createRangeTransport(
			{
				PDFDataRangeTransport:
					FakeTransport as unknown as typeof PDFDataRangeTransport,
			},
			{
				size: 100,
				readRange,
				readSample: async () => new Uint8Array(0),
				close,
			},
			onError,
		) as unknown as FakeTransport & {
			requestDataRange(begin: number, end: number): void;
			abort(): void;
		};

		transport.requestDataRange(0, 4);
		await Promise.resolve();
		await Promise.resolve();
		expect(transport.received).toHaveLength(1);
		expect(Array.from(transport.received[0].bytes)).toEqual([1, 2, 3, 4]);

		transport.requestDataRange(4, 8);
		await Promise.resolve();
		await Promise.resolve();
		expect(onError).toHaveBeenCalledTimes(1);

		transport.abort();
		transport.abort();
		expect(close).toHaveBeenCalledTimes(1);
	});
});
