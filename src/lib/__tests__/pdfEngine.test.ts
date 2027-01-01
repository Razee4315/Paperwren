// @vitest-environment jsdom
import { afterEach, describe, expect, it, vi } from "vitest";

vi.mock("../pdfWorker?worker&url", () => ({ default: "/pdf.worker.mjs" }));

const loadAt = async (mobile: boolean) => {
	vi.resetModules();
	vi.doMock("../env", () => ({ isDesktop: !mobile, isTauri: false }));
	return await import("../pdfEngine");
};

afterEach(() => {
	vi.useRealTimers();
	vi.unstubAllGlobals();
	vi.doUnmock("../env");
	vi.resetModules();
});

describe("pdfEngine document options", () => {
	it("downscales huge phone images instead of discarding them (#104, #106)", async () => {
		const { documentOptions } = await loadAt(true);
		const viewOpts = documentOptions(true);
		expect(viewOpts.maxImageSize).toBe(-1);
		expect(viewOpts.canvasMaxAreaInBytes).toBe(16 * 1024 * 1024);
		// Through scanDecoder.ts, which leaves a photo's EXIF turn out (#80).
		expect(viewOpts.isImageDecoderSupported).toBe(true);

		const toolOpts = documentOptions(false);
		expect(toolOpts.maxImageSize).toBe(-1);
		expect(toolOpts.canvasMaxAreaInBytes).toBe(-1);
		expect(toolOpts.isImageDecoderSupported).toBe(false);
	});

	it("reads pictures on a computer as large as a page is drawn", async () => {
		const { documentOptions } = await loadAt(false);
		const viewOpts = documentOptions(true);
		expect(viewOpts.maxImageSize).toBe(-1);
		expect(viewOpts.canvasMaxAreaInBytes).toBe(2 ** 25 * 4);
		expect(viewOpts.isImageDecoderSupported).toBe(true);

		const toolOpts = documentOptions(false);
		expect(toolOpts.canvasMaxAreaInBytes).toBe(-1);
		expect(toolOpts.isImageDecoderSupported).toBe(false);
	});

	it("does not spawn a spare background worker on phones (#106)", async () => {
		vi.useFakeTimers();
		const created = vi.fn();
		class FakeWorker {
			terminate = vi.fn();
			constructor(...args: unknown[]) {
				created(...args);
			}
		}
		vi.stubGlobal("Worker", FakeWorker);

		const { documentWorker } = await loadAt(true);
		const started = documentWorker({} as never);
		expect(started.worker).toBeUndefined();
		vi.advanceTimersByTime(10_000);
		expect(created).not.toHaveBeenCalled();
		started.release();
	});
});

describe("pdfRange chunk sizing", () => {
	it("uses 256 KiB chunks to cut bridge roundtrips", async () => {
		vi.resetModules();
		const { RANGE_CHUNK } = await import("../pdfRange");
		expect(RANGE_CHUNK).toBe(256 * 1024);
	});
});
