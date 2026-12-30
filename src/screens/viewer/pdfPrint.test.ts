// @vitest-environment jsdom
import type { DocMark } from "@/lib/docMarks";
import { PrintCancelled } from "@/lib/print";
import type { PDFDocumentProxy } from "pdfjs-dist";
import { afterEach, expect, it, vi } from "vitest";
import { drawMarks } from "./pdfMarks";
import { type PrintMode, pdfPrintMode, renderPrintPages } from "./pdfPrint";

vi.mock("@/lib/print", () => ({ PrintCancelled: class extends Error {} }));
vi.mock("./pdfMarks", () => ({ drawMarks: vi.fn(), pageMap: vi.fn() }));
vi.mock("./pdfCrop", () => ({
	whole: (_: unknown, draw: () => unknown) => draw(),
}));

afterEach(() => {
	vi.restoreAllMocks();
	vi.clearAllMocks();
});

function fixture(mode: PrintMode) {
	const controller = new AbortController();
	const getViewport = vi.fn((_args: { scale: number; rotation: number }) => ({
		width: 80,
		height: 100,
	}));
	const cancel = vi.fn();
	const render = vi.fn(() => ({ promise: Promise.resolve(), cancel }));
	const getPage = vi.fn(async (_n: number) => ({
		rotate: 90,
		getViewport,
		render,
	}));
	const root = document.createElement("div");
	const marks = [{ page: 0 }, { page: 1 }] as DocMark[];
	const run = () =>
		renderPrintPages(
			root,
			{ getPage } as unknown as PDFDocumentProxy,
			{ from: 2, to: 3 },
			mode,
			90,
			marks,
			() => undefined,
			controller.signal,
		);
	return { run, root, getPage, getViewport, marks, controller, render, cancel };
}

it("selects visible ink and preserves rotation without revealing hidden ink", () => {
	expect(pdfPrintMode(0, true, 0)).toBe("original");
	expect(pdfPrintMode(0, false, 2)).toBe("original");
	expect(pdfPrintMode(90, false, 2)).toBe("rotated");
	expect(pdfPrintMode(90, true, 2)).toBe("marked");
});

it("stops at a missing canvas instead of skipping a page", async () => {
	const { run, root, getPage } = fixture("original");
	vi.spyOn(HTMLCanvasElement.prototype, "getContext").mockReturnValue(null);
	await expect(run()).rejects.toThrow("Cannot draw print page");
	expect(getPage).toHaveBeenCalledOnce();
	expect(root.childElementCount).toBe(0);
});

it.each(["original", "rotated", "marked"] as const)(
	"applies the selected %s mode and rejects an incomplete print job",
	async (mode) => {
		const { run, root, getPage, getViewport, marks } = fixture(mode);
		const context = {} as CanvasRenderingContext2D;
		vi.spyOn(HTMLCanvasElement.prototype, "getContext").mockReturnValue(
			context,
		);
		vi.spyOn(HTMLCanvasElement.prototype, "toBlob").mockImplementation((done) =>
			done(null),
		);
		await expect(run()).rejects.toThrow("Cannot encode print page");
		expect(getPage.mock.calls).toEqual([[2]]);
		expect(getViewport).toHaveBeenCalledWith({
			rotation: mode === "original" ? 90 : 180,
			scale: 1,
		});
		if (mode === "marked")
			expect(vi.mocked(drawMarks).mock.calls[0][1]).toEqual([marks[1]]);
		else expect(drawMarks).not.toHaveBeenCalled();
		expect(root.childElementCount).toBe(0);
	},
);

it("can cancel while waiting for an unavailable page", async () => {
	const { run, getPage, controller, render } = fixture("marked");
	getPage.mockImplementationOnce(() => new Promise<never>(() => {}));
	const job = run();
	controller.abort();
	await expect(job).rejects.toBeInstanceOf(PrintCancelled);
	expect(getPage).toHaveBeenCalledOnce();
	expect(render).not.toHaveBeenCalled();
});

it("cancels the in-flight render without attempting the next page", async () => {
	const { run, controller, getPage, render, cancel } = fixture("marked");
	vi.spyOn(HTMLCanvasElement.prototype, "getContext").mockReturnValue(
		{} as CanvasRenderingContext2D,
	);
	render.mockImplementationOnce(() => ({
		cancel,
		promise: Promise.resolve().then(() => controller.abort()),
	}));
	await expect(run()).rejects.toBeInstanceOf(PrintCancelled);
	expect(cancel).toHaveBeenCalledOnce();
	expect(getPage).toHaveBeenCalledOnce();
	expect(drawMarks).not.toHaveBeenCalled();
});
