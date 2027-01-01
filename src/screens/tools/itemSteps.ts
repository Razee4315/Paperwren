import { useCallback, useMemo, useRef, useState } from "react";

/** Steps kept for Undo; the oldest go first. */
const MAX_STEPS = 100;
/** Small moves one after another (an arrow key held) are one step. */
const SAME_STEP_MS = 1000;

type Change<T> = (list: T[]) => T[];

/**
 * A list with Undo and Redo, for the marks put on a PDF.
 *
 * `edit` is a step. Edits with the same `as` that follow each other are one
 * step: a text and the words typed into it, a mark nudged along by the
 * arrows. `settle` changes the list in every step at once, for what is not
 * the reader's doing (text measured again in another face). Items that
 * `fixed` picks out are left as they are by Undo and Redo: a digital
 * signature comes and goes with the ID it signs with. `reset` is a list with
 * nothing to step back to.
 */
export function useItemSteps<T>(fixed: (item: T) => boolean) {
	const [items, setItems] = useState<T[]>([]);
	const now = useRef(items);
	const past = useRef<T[][]>([]);
	const future = useRef<T[][]>([]);
	const last = useRef<{ as: string; at: number; lasting: boolean } | null>(
		null,
	);
	const fixedNow = useRef(fixed);
	fixedNow.current = fixed;

	const show = useCallback((list: T[]) => {
		now.current = list;
		setItems(list);
	}, []);
	/** `lasting`: edits named the same stay one step however long the
	 * reader pauses between them (typing). */
	const edit = useCallback(
		(change: Change<T>, as?: string, lasting = false) => {
			const next = change(now.current);
			if (next === now.current) return;
			const at = Date.now();
			const joins =
				!!as &&
				last.current?.as === as &&
				(last.current.lasting || at - last.current.at < SAME_STEP_MS);
			if (!joins)
				past.current = [...past.current, now.current].slice(-MAX_STEPS);
			future.current = [];
			last.current = as ? { as, at, lasting } : null;
			show(next);
		},
		[show],
	);
	const settle = useCallback(
		(change: Change<T>) => {
			past.current = past.current.map(change);
			future.current = future.current.map(change);
			show(change(now.current));
		},
		[show],
	);
	const reset = useCallback(
		(list: T[]) => {
			past.current = [];
			future.current = [];
			last.current = null;
			show(list);
		},
		[show],
	);
	const step = useCallback(
		(from: { current: T[][] }, to: { current: T[][] }) => {
			const list = from.current[from.current.length - 1];
			if (!list) return;
			from.current = from.current.slice(0, -1);
			to.current = [...to.current, now.current];
			last.current = null;
			show([
				...list.filter((item) => !fixedNow.current(item)),
				...now.current.filter((item) => fixedNow.current(item)),
			]);
		},
		[show],
	);
	const undo = useCallback(() => step(past, future), [step]);
	const redo = useCallback(() => step(future, past), [step]);
	return useMemo(
		() => ({
			items,
			edit,
			settle,
			reset,
			undo,
			redo,
			canUndo: past.current.length > 0,
			canRedo: future.current.length > 0,
		}),
		[items, edit, settle, reset, undo, redo],
	);
}

interface Placed {
	id: string;
	page: number;
	x: number;
	y: number;
	w: number;
	h: number;
}

/** Where the same mark goes on another page: as large, and as far from the
 * nearest edges, as on its own. Pages come in other sizes, and turned:
 * `from` and `to` are as they are shown, in points. */
export function samePlace(
	item: Omit<Placed, "id" | "page">,
	[fromW, fromH]: [number, number],
	[toW, toH]: [number, number],
): { x: number; y: number; w: number; h: number } {
	const wide = item.w * fromW;
	const tall = item.h * fromH;
	// Larger than the page it goes to, it is made to fit.
	const fit = Math.min(1, toW / wide, toH / tall);
	const w = Math.min(1, (wide * fit) / toW);
	const h = Math.min(1, (tall * fit) / toH);
	const along = (
		start: number,
		size: number,
		from: number,
		to: number,
		share: number,
	) => {
		const before = start * from;
		const after = from - before - size;
		// In the middle stays in the middle.
		if (Math.abs(before - after) < from * 0.02) return (1 - share) / 2;
		const at = before < after ? before / to : 1 - share - after / to;
		return Math.min(1 - share, Math.max(0, at));
	};
	return {
		x: along(item.x, wide, fromW, toW, w),
		y: along(item.y, tall, fromH, toH, h),
		w,
		h,
	};
}

/** How far a copy lies from what it was made from, in points. */
const APART = 14;

/** Where a copy of `item` goes: a little down and to the right of it, or
 * the other way at the page's edge, inside the page and not exactly over
 * another mark. `size` is the page's, in points. */
export function besideSpot(
	item: Placed,
	others: Placed[],
	[pw, ph]: [number, number],
): { x: number; y: number } {
	const dx = APART / pw;
	const dy = APART / ph;
	const within = (n: number, most: number) =>
		Math.min(Math.max(0, most), Math.max(0, n));
	let fallback: { x: number; y: number } | null = null;
	for (let n = 1; n <= 20; n++)
		for (const [right, down] of [
			[1, 1],
			[-1, 1],
			[1, -1],
			[-1, -1],
		]) {
			const x = within(item.x + right * dx * n, 1 - item.w);
			const y = within(item.y + down * dy * n, 1 - item.h);
			const moved =
				Math.abs(x - item.x) > dx / 2 || Math.abs(y - item.y) > dy / 2;
			if (!moved) continue;
			fallback ??= { x, y };
			const taken = others.some(
				(other) =>
					other.page === item.page &&
					Math.abs(other.x - x) < dx / 2 &&
					Math.abs(other.y - y) < dy / 2,
			);
			if (!taken) return { x, y };
		}
	return fallback ?? { x: item.x, y: item.y };
}
