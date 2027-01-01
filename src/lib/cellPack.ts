/**
 * A sheet's cells as they cross from the parse worker to the screen.
 *
 * As objects, one per cell, a big sheet (a 50,000-row export) arrives
 * as hundreds of thousands of them: the screen must unpack each and
 * index it again, and it stops while it does, for seconds on a slow
 * computer. Packed, the cells are one list of places (handed over, not
 * copied), one list of texts, and the few cells with anything more (a
 * style, a formula, a link, a note) on their own. The grid looks a
 * cell up where it lies and makes its object only when it is asked
 * for, which is only for the cells on screen.
 */

import type { GridCell } from "./workbookModel";

/** Row stride in a packed cell key (sheets have at most 500 columns,
 * so 1024 leaves room). */
export const CELL_STRIDE = 1024;

/** A cell's place as one number: its row, then its column. */
export const cellKey = (r: number, c: number) => r * CELL_STRIDE + c;

/** Unpack a cell key back into zero-based `{ r, c }`. */
export const cellCoords = (k: number): { r: number; c: number } => ({
	r: Math.floor(k / CELL_STRIDE),
	c: k % CELL_STRIDE,
});

export interface PackedCells {
	/** Each cell's place, in order. */
	keys: Int32Array;
	/** Each cell's style, or -1 for the neutral look. */
	styles: Int32Array;
	/** Absent on all-text sheets. NaN denotes a nonnumeric cell. */
	numbers?: Float64Array;
	values: string[];
	/** The cells with more than a value and a style: their index into
	 * the lists above, and the rest of them. */
	rich: Array<[number, Omit<GridCell, "value" | "style">]>;
}

/** What a sheet's cells are to the grid: Map's way of reading them. */
export interface Cells extends Iterable<[number, GridCell]> {
	get(key: number): GridCell | undefined;
	readonly size: number;
}

/** The cells, packed, in order of place. A place given twice keeps the
 * later cell, as a Map built from them would. */
export function packCells(
	cells: Array<[number, number, GridCell]>,
): PackedCells {
	const n = cells.length;
	// Most sheets arrive in row order. Merges and styled blanks can
	// change that, so sort only when a cell is actually out of place.
	const places = new Int32Array(n);
	let sorted = true;
	for (let i = 0; i < n; i++) {
		places[i] = cellKey(cells[i][0], cells[i][1]);
		if (i && places[i] < places[i - 1]) sorted = false;
	}
	let order: Uint32Array | undefined;
	if (!sorted) {
		order = new Uint32Array(n);
		for (let i = 0; i < n; i++) order[i] = i;
		order.sort((a, b) => places[a] - places[b] || a - b);
	}
	const keys: number[] = [];
	const styles: number[] = [];
	const values: string[] = [];
	let numbers: Float64Array | undefined;
	const rich: PackedCells["rich"] = [];
	for (let i = 0; i < n; i++) {
		const from = order ? order[i] : i;
		const place = places[from];
		// The same place again: the later cell replaces the earlier one.
		if (keys.length && keys[keys.length - 1] === place) {
			keys.pop();
			styles.pop();
			values.pop();
			if (rich.length && rich[rich.length - 1][0] === keys.length) rich.pop();
		}
		const cell = cells[from][2];
		const { value, style, number } = cell;
		const at = keys.length;
		if (number !== undefined) numbers ??= new Float64Array(n).fill(Number.NaN);
		if (numbers) numbers[at] = number ?? Number.NaN;
		keys.push(place);
		styles.push(style ?? -1);
		values.push(value);
		if (
			cell.formula !== undefined ||
			cell.noCachedResult !== undefined ||
			cell.link !== undefined ||
			cell.note !== undefined
		) {
			const { value: _, style: _style, number: _number, ...more } = cell;
			rich.push([at, more]);
		}
	}
	return {
		keys: Int32Array.from(keys),
		styles: Int32Array.from(styles),
		numbers,
		values,
		rich,
	};
}

/** Most cell objects a store keeps made at once: some screens' worth. */
const MADE_MAX = 20_000;

/** Packed cells, read as a Map of place to cell. */
export class CellStore implements Cells {
	private readonly keys: Int32Array;
	private readonly styles: Int32Array;
	private readonly numbers?: Float64Array;
	private readonly values: string[];
	private readonly rich: Map<number, Omit<GridCell, "value" | "style">>;
	/** The cells asked for lately: the same cell is the same object
	 * while it is kept. Held to `MADE_MAX`, the oldest let go first, so
	 * scrolling through a huge sheet does not keep every cell it saw. */
	private readonly made = new Map<number, GridCell>();

	constructor(packed: PackedCells) {
		this.keys = packed.keys;
		this.styles = packed.styles;
		this.numbers = packed.numbers;
		this.values = packed.values;
		this.rich = new Map(packed.rich);
	}

	get size(): number {
		return this.keys.length;
	}

	private indexOf(key: number): number {
		const keys = this.keys;
		let lo = 0;
		let hi = keys.length - 1;
		while (lo <= hi) {
			const mid = (lo + hi) >> 1;
			const at = keys[mid];
			if (at === key) return mid;
			if (at < key) lo = mid + 1;
			else hi = mid - 1;
		}
		return -1;
	}

	private unpack(i: number): GridCell {
		const style = this.styles[i];
		const number = this.numbers?.[i];
		return {
			value: this.values[i],
			...(style >= 0 ? { style } : {}),
			...(Number.isFinite(number) ? { number } : {}),
			...this.rich.get(i),
		};
	}

	private cell(i: number): GridCell {
		let cell = this.made.get(i);
		if (!cell) {
			cell = this.unpack(i);
			if (this.made.size >= MADE_MAX) {
				const oldest = this.made.keys().next().value;
				if (oldest !== undefined) this.made.delete(oldest);
			}
			this.made.set(i, cell);
		}
		return cell;
	}

	get(key: number): GridCell | undefined {
		const i = this.indexOf(key);
		return i < 0 ? undefined : this.cell(i);
	}

	/** Every cell, in order of place. A walk through all of them (find,
	 * a sum) keeps none of the objects it makes. */
	*[Symbol.iterator](): Iterator<[number, GridCell]> {
		for (let i = 0; i < this.keys.length; i++) {
			yield [this.keys[i], this.made.get(i) ?? this.unpack(i)];
		}
	}
}
