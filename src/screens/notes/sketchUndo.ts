import type { NoteBlock, NoteStroke } from "@/lib/notes";

/**
 * One step of a note's drawing Undo: how one sketch was before a change.
 * Only that sketch is kept, so Undo never takes back words typed since
 * (a copy of every block would put old text back over new).
 */
export interface SketchStep {
	id: string;
	strokes: NoteStroke[];
	height: number;
}

/** How sketch `id` is now, to keep before it changes; null if it is not
 * a sketch of this note. */
export function sketchStep(blocks: NoteBlock[], id: string): SketchStep | null {
	const block = blocks.find((one) => one.id === id);
	if (block?.kind !== "sketch") return null;
	return { id, strokes: block.strokes, height: block.height };
}

/**
 * Take the newest step back. Only its sketch changes; every other block
 * stays as it is. A step whose sketch is gone is passed over. `blocks` is
 * null when there was nothing left to undo.
 */
export function undoSketch(
	blocks: NoteBlock[],
	steps: SketchStep[],
): { blocks: NoteBlock[] | null; steps: SketchStep[] } {
	let left = steps;
	while (left.length) {
		const step = left[left.length - 1];
		left = left.slice(0, -1);
		if (!blocks.some((one) => one.id === step.id && one.kind === "sketch"))
			continue;
		return {
			blocks: blocks.map((one) =>
				one.id === step.id && one.kind === "sketch"
					? { ...one, strokes: step.strokes, height: step.height }
					: one,
			),
			steps: left,
		};
	}
	return { blocks: null, steps: left };
}
