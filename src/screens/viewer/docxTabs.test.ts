import { describe, expect, it } from "vitest";
import { mergeStops, readStops, tabWidth, writeStops } from "./docxTabs";

const at = (text: string) => readStops(`36 ${text}`).stops;
const line = { size: 36, edge: 468, after: 0 };

describe("tab stops", () => {
	it("reads what it wrote", () => {
		const stops = mergeStops(undefined, [
			{ position: "468.00pt", style: "right", leader: "dot" },
			{ position: "234.00pt", style: "center" },
			{ position: "72.00pt", style: "decimal", leader: "none" },
		]);
		expect(stops.map((s) => [s.at, s.kind, s.leader])).toEqual([
			[72, "d", undefined],
			[234, "c", undefined],
			[468, "r", "."],
		]);
		expect(readStops(writeStops(stops, 28.35))).toEqual({ size: 28.35, stops });
		expect(readStops(writeStops([], Number.NaN))).toEqual({
			size: 36,
			stops: [],
		});
	});

	it("adds a paragraph's own to its style's, less the ones it clears", () => {
		const stops = mergeStops(
			[
				{ position: "234.00pt", style: "center" },
				{ position: "468.00pt", style: "right" },
			],
			[
				{ position: "234.00pt", style: "clear" },
				{ position: "300.00pt", style: "bar" },
				{ position: "100.00pt", style: "left" },
			],
		);
		expect(stops.map((s) => s.at)).toEqual([100, 468]);
	});

	it("goes to the next stop: what follows starts, is centred or ends there", () => {
		const stops = at("100l 234c 460r");
		expect(tabWidth({ ...line, stops, from: 40 }).width).toBe(60);
		expect(tabWidth({ ...line, stops, from: 120, after: 50 }).width).toBe(89);
		expect(tabWidth({ ...line, stops, from: 260, after: 50 }).width).toBe(150);
	});

	it("steps every half inch after the last one named", () => {
		expect(tabWidth({ ...line, stops: [], from: 40 }).width).toBe(32);
		expect(tabWidth({ ...line, stops: [], from: 36 }).width).toBe(36);
		expect(tabWidth({ ...line, stops: at("100l"), from: 101 }).width).toBe(7);
	});

	it("counts a hanging indent as a stop", () => {
		expect(tabWidth({ ...line, stops: [], from: 28, indent: 108 }).width).toBe(
			80,
		);
	});

	it("leaves room for the words after the next tab", () => {
		const header = {
			from: 100,
			stops: [{ at: 234, kind: "c" as const }],
			size: 36,
		};
		// A middle part that would push the date off a narrow line.
		expect(tabWidth({ ...header, edge: 280, after: 100, rest: 60 }).width).toBe(
			20,
		);
	});
	it("brings stops made for paper onto a narrow screen, in Reading view", () => {
		const stops = [
			{ at: 100, kind: "l" as const },
			{ at: 400, kind: "l" as const },
		];
		const line = { from: 30, stops, size: 36, edge: 200, after: 50 };
		expect(tabWidth({ ...line, squeeze: true }).width).toBe(20);
		expect(tabWidth(line).width).toBe(70);
		// Short of the end, where what follows would not fit.
		expect(tabWidth({ ...line, from: 120, squeeze: true }).width).toBe(30);
	});
	it("lines up at the end of a line too short for the stop", () => {
		const stops = at("468r.");
		const short = { ...line, edge: 300, stops, from: 50 };
		expect(tabWidth({ ...short, after: 40 })).toEqual({
			width: 210,
			leader: ".",
		});

		expect(tabWidth({ ...short, stops: at("400l") }).width).toBeLessThan(10);
		// No room left: the words follow on, a space apart.
		expect(tabWidth({ ...short, after: 290 }).width).toBe(3);
		expect(tabWidth({ ...short, after: Number.POSITIVE_INFINITY }).width).toBe(
			3,
		);
	});
});
