// @vitest-environment jsdom
import type { PDFDocumentProxy } from "pdfjs-dist";
import { act } from "react";
import { createRoot } from "react-dom/client";
import { afterEach, expect, it, vi } from "vitest";
import { PdfThumbs } from "./PdfThumbs";

vi.mock("@/lib/i18n", () => ({ t: (key: string) => key }));

afterEach(() => {
	vi.restoreAllMocks();
	vi.unstubAllGlobals();
});

it("attempts each visible page once and retries failed pages on re-entry", async () => {
	vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
	const hidden = vi.spyOn(document, "hidden", "get").mockReturnValue(true);
	let entries!: (
		updates: { target: Element; isIntersecting: boolean }[],
	) => void;
	const disconnect = vi.fn();
	vi.stubGlobal(
		"IntersectionObserver",
		class {
			constructor(callback: typeof entries) {
				entries = callback;
			}
			observe() {}
			disconnect = disconnect;
		},
	);
	const cancel = vi.fn();
	const getPage = vi.fn(async (n: number) => ({
		rotate: 0,
		getViewport: () => ({ width: 100, height: 100 }),
		render: () => ({
			promise: n === 4 ? new Promise<void>(() => {}) : Promise.resolve(),
			cancel,
		}),
	}));
	const doc = { getPage, numPages: 4 } as unknown as PDFDocumentProxy;
	const host = document.createElement("div");
	const root = createRoot(host);
	await act(async () => {
		root.render(
			<PdfThumbs doc={doc} current={1} rotation={0} onPick={() => {}} />,
		);
	});
	const cells = [...host.querySelectorAll("button")];
	const visible = cells.map((target) => ({ target, isIntersecting: true }));
	const canvases = host.querySelectorAll("canvas");
	const context = vi.fn((): object | null => ({}));
	context
		.mockImplementationOnce(() => null)
		.mockImplementationOnce(() => {
			throw new Error("no context");
		});
	for (const canvas of canvases)
		Object.defineProperty(canvas, "getContext", { value: context });
	await act(async () => entries(visible.slice(0, 3)));
	expect(getPage).not.toHaveBeenCalled();
	hidden.mockReturnValue(false);
	document.dispatchEvent(new Event("visibilitychange"));
	await vi.waitFor(() => expect(canvases[2].dataset.drawn).toBe("1"));
	await act(async () => entries(visible.slice(0, 3)));
	expect(getPage).toHaveBeenCalledTimes(3);
	await act(async () => {
		entries([{ target: cells[0], isIntersecting: false }]);
		entries(visible);
	});
	await vi.waitFor(() => expect(getPage).toHaveBeenCalledTimes(5));
	expect(canvases[0].dataset.drawn).toBe("1");
	await act(async () => root.unmount());
	expect(cancel).toHaveBeenCalledOnce();
	expect(disconnect).toHaveBeenCalledOnce();
	for (const canvas of canvases) expect(canvas.width).toBe(0);
});
