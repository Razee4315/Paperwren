import type { NoteBlock, NoteStroke } from "@/lib/notes";
import { describe, expect, it } from "vitest";
import { sketchStep, undoSketch } from "./sketchUndo";

const line = (x: number): NoteStroke => ({
	points: [
		[x, 0.1],
		[x, 0.2],
	],
	color: "#111111",
	width: 2,
});

const sketch = (
	id: string,
	strokes: NoteStroke[],
	height = 600,
): NoteBlock => ({
	kind: "sketch",
	id,
	height,
	strokes,
});
const text = (id: string, words: string): NoteBlock => ({
	kind: "text",
	id,
	text: words,
});

describe("drawing Undo in a note", () => {
	it("keeps only the sketch that is about to change", () => {
		const blocks = [text("a", "hello"), sketch("s", [line(0.1)])];
		expect(sketchStep(blocks, "s")).toEqual({
			id: "s",
			strokes: [line(0.1)],
			height: 600,
		});
		expect(sketchStep(blocks, "a")).toBeNull();
		expect(sketchStep(blocks, "gone")).toBeNull();
	});

	it("puts that sketch back and leaves words typed since", () => {
		const before = [text("a", "one"), sketch("s", []), text("b", "")];
		const step = sketchStep(before, "s");
		if (!step) throw new Error("no step");
		// A stroke, then words typed below the drawing.
		const now = [
			text("a", "one"),
			sketch("s", [line(0.1)], 920),
			text("b", "typed after"),
		];
		const back = undoSketch(now, [step]);
		expect(back.steps).toEqual([]);
		expect(back.blocks).toEqual([
			text("a", "one"),
			sketch("s", [], 600),
			text("b", "typed after"),
		]);
	});

	it("takes steps back newest first, each on its own sketch", () => {
		const now = [
			sketch("s1", [line(0.1)]),
			sketch("s2", [line(0.2)]),
			text("t", "kept"),
		];
		const steps = [
			{ id: "s1", strokes: [], height: 600 },
			{ id: "s2", strokes: [], height: 600 },
		];
		const first = undoSketch(now, steps);
		expect(first.blocks).toEqual([
			sketch("s1", [line(0.1)]),
			sketch("s2", []),
			text("t", "kept"),
		]);
		expect(first.steps).toEqual([steps[0]]);
		if (!first.blocks) throw new Error("nothing undone");
		const second = undoSketch(first.blocks, first.steps);
		expect(second.blocks).toEqual([
			sketch("s1", []),
			sketch("s2", []),
			text("t", "kept"),
		]);
		expect(second.steps).toEqual([]);
	});

	it("passes over a step whose sketch is gone", () => {
		const now = [sketch("s1", [line(0.1)]), text("t", "kept")];
		const steps = [
			{ id: "s1", strokes: [], height: 600 },
			{ id: "gone", strokes: [], height: 600 },
		];
		const back = undoSketch(now, steps);
		expect(back.blocks).toEqual([sketch("s1", []), text("t", "kept")]);
		expect(back.steps).toEqual([]);
	});

	it("does nothing with no steps left", () => {
		const now = [text("t", "kept")];
		expect(undoSketch(now, [])).toEqual({ blocks: null, steps: [] });
	});
});
