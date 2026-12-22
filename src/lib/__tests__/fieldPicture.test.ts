import { describe, expect, it } from "vitest";
import { type AnswerBox, layAnswer } from "../fieldPicture";

/** Every letter half as wide as it is tall. */
const widthOf = (line: string, size: number) => [...line].length * size * 0.5;
const box = (more: Partial<AnswerBox>): AnswerBox => ({
	w: 200,
	h: 20,
	multiline: false,
	align: "left",
	color: "#000",
	...more,
});

describe("layAnswer", () => {
	it("keeps the size asked for where it fits", () => {
		expect(layAnswer("Карачи", box({ size: 10 }), widthOf)).toEqual({
			lines: ["Карачи"],
			size: 10,
		});
	});
	it("writes a long answer smaller rather than cutting it", () => {
		const laid = layAnswer("ш".repeat(60), box({ size: 12 }), widthOf);
		expect(laid.size).toBeLessThan(12);
		expect(widthOf(laid.lines[0], laid.size)).toBeLessThanOrEqual(196);
	});
	it("breaks lines in a box of several, and keeps the writer's own", () => {
		const laid = layAnswer(
			"один два три\nчетыре",
			box({ w: 40, h: 100, size: 10, multiline: true }),
			widthOf,
		);
		expect(laid.lines).toEqual(["один", "два три", "четыре"]);
	});
});
