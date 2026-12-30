// @vitest-environment jsdom
import { act } from "react";
import { createRoot } from "react-dom/client";
import { expect, it, vi } from "vitest";
import { ReadingPen } from "./ReadingPen";

vi.mock("@/lib/i18n", () => ({ t: (key: string) => key }));
vi.mock("@/ui", () => ({ IconButton: () => null, ownsKeys: () => true }));

it("keeps the stylus in charge through a capture transfer and palm contact", () => {
	vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
	vi.stubGlobal("requestAnimationFrame", () => 1);
	vi.stubGlobal("cancelAnimationFrame", vi.fn());
	vi.stubGlobal(
		"ResizeObserver",
		class {
			observe() {}
			disconnect() {}
		},
	);
	vi.spyOn(HTMLCanvasElement.prototype, "getContext").mockReturnValue(
		{} as CanvasRenderingContext2D,
	);
	const container = document.createElement("div");
	const page = document.createElement("div");
	container.append(page);
	const root = createRoot(document.createElement("div"));
	const pointer = (type: string, pointerId: number, pointerType = "pen") =>
		page.dispatchEvent(
			Object.assign(new MouseEvent(type, { bubbles: true }), {
				isPrimary: true,
				pointerId,
				pointerType,
			}),
		);
	const pinch = () =>
		page.dispatchEvent(
			Object.assign(
				new Event("touchstart", { cancelable: true, bubbles: true }),
				{
					touches: [{}, {}],
				},
			),
		);
	try {
		act(() => {
			root.render(
				<ReadingPen container={container} clearKey="p1" onClose={() => {}} />,
			);
		});
		pointer("pointerdown", 1);
		pointer("lostpointercapture", 1);
		pointer("pointerup", 2, "touch");
		expect(pinch()).toBe(false);
		pointer("pointercancel", 1);
		pointer("pointerdown", 3, "touch");
		expect(pinch()).toBe(true);
	} finally {
		act(() => root.unmount());
		vi.restoreAllMocks();
		vi.unstubAllGlobals();
	}
});
