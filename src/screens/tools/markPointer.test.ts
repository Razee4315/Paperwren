import { expect, it } from "vitest";
import { markPointer } from "./markPointer";

it("ignores palm motion, completion and cancellation during pen input", () => {
	const stroke = markPointer();
	expect(stroke.begin(3, "pen")).toBe("draw");
	expect(stroke.begin(4, "touch")).toBe("ignore");
	expect(stroke.owns(4)).toBe(false);
	expect(stroke.end(4)).toBe(false);
	expect(stroke.owns(3)).toBe(true);
	expect(stroke.end(3)).toBe(true);
	expect(stroke.end(3)).toBe(false);
});

it("drops the tentative stroke when two fingers take over", () => {
	const stroke = markPointer();
	stroke.begin(1, "touch");
	expect(stroke.begin(2, "touch")).toBe("pinch");
	expect(stroke.end(1)).toBe(false);
	expect(stroke.end(2)).toBe(false);
	expect(stroke.begin(3, "touch")).toBe("draw");
	expect(stroke.end(3)).toBe(true);
});
