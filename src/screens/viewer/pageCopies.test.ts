// @vitest-environment jsdom
import type { PDFDocumentProxy } from "pdfjs-dist";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { type CopyView, PageCopies, pagesAhead, tooMany } from "./pageCopies";

describe("small copies of the pages on a phone (#130, #131)", () => {
	it("lets go of the copies farthest from the page being read", () => {
		expect(tooMany([1, 2, 3, 10, 11, 12], 10, 4).sort()).toEqual([1, 2]);
		expect(tooMany([1, 2], 10, 4)).toEqual([]);
	});

	it("prepares the pages the reader is heading for", () => {
		expect(pagesAhead(5, true, 20)).toEqual([7, 8, 9]);
		expect(pagesAhead(5, false, 20)).toEqual([3, 2, 1]);
		expect(pagesAhead(19, true, 20)).toEqual([]);
		expect(pagesAhead(2, false, 20)).toEqual([]);
	});

	describe("as pages are drawn", () => {
		const views = new Map<number, CopyView>();
		const revoke = vi.fn();
		let made = 0;
		beforeEach(() => {
			vi.useFakeTimers();
			made = 0;
			revoke.mockClear();
			views.clear();
			vi.stubGlobal("requestIdleCallback", (run: () => void) =>
				setTimeout(run, 0),
			);
			URL.createObjectURL = () => `blob:${++made}`;
			URL.revokeObjectURL = revoke;
			vi.spyOn(HTMLCanvasElement.prototype, "getContext").mockReturnValue({
				drawImage() {},
			} as never);
			vi.spyOn(HTMLCanvasElement.prototype, "toBlob").mockImplementation(
				(done) => done(new Blob(["x"])),
			);
		});
		afterEach(() => {
			vi.useRealTimers();
			vi.restoreAllMocks();
			vi.unstubAllGlobals();
		});
		const view = (id: number) => {
			const div = document.createElement("div");
			div.innerHTML = '<div class="canvasWrapper"><canvas></canvas></div>';
			const made: CopyView = {
				id,
				div,
				pdfPage: {} as never,
				renderingState: 3,
			};
			views.set(id, made);
			return made;
		};
		const copies = () =>
			new PageCopies({ numPages: 9 } as PDFDocumentProxy, {
				viewOf: (n) => views.get(n),
				current: () => 1,
				rotation: () => 0,
				busy: () => false,
				keepsColours: async () => false,
				layers: () => Promise.resolve(null),
			});

		it("leaves a copy, in front until the page is drawn again", async () => {
			const all = copies();
			const page = view(1);
			all.drawing(page);
			expect(page.div.dataset.draft).toBeUndefined();
			all.drawn(page);
			await vi.advanceTimersByTimeAsync(10);
			expect(page.div.dataset.copy).toBe("");
			expect(page.div.style.getPropertyValue("--page-copy")).toContain(
				"blob:1",
			);
			// A zoom draws over the page as it is: the copy stays behind it.
			all.drawing(page);
			expect(page.div.dataset.draft).toBeUndefined();
			// Let go of, then drawn afresh.
			page.div.replaceChildren();
			all.drawing(page);
			expect(page.div.dataset.draft).toBe("");
			all.drawn(page);
			expect(page.div.dataset.draft).toBeUndefined();
			all.end();
		});

		it("frees every copy when the pages change or the file closes", async () => {
			const all = copies();
			const page = view(1);
			all.drawn(page);
			await vi.advanceTimersByTimeAsync(10);
			all.clear();
			expect(revoke).toHaveBeenCalledWith("blob:1");
			expect(page.div.dataset.copy).toBeUndefined();
			// One still being made when the file closes is not kept.
			all.drawn(page);
			all.end();
			await vi.advanceTimersByTimeAsync(10);
			expect(page.div.dataset.copy).toBeUndefined();
			expect(made).toBe(1);
		});
	});
});
