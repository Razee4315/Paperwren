/**
 * Where the reader stopped in a file Paperwren may read only this once:
 * one another app handed over (a file manager, a chat), which Android
 * lets the app open but not open again. Such a file is not in Recent
 * files, so its place is kept here, by what is in it: opened again, from
 * anywhere and under any address, it is known by its contents.
 *
 * Nothing here says which file it was: no name, no address, only a code
 * worked out from its size and its two ends. Pure functions over plain
 * data, so every rule is unit-tested without React.
 */

import { cleanPosition } from "./recents";
import type { Position } from "./types";

export interface Place {
	position: Position;
	/** When it was last read. */
	at: number;
	/** The reader was told once that Paperwren could open it only then. */
	told?: true;
}

/** Every place kept, by the code of its file. */
export type Places = Record<string, Place>;

export const PLACES_KEY = "places_v1";
/** This many files' places are kept; the ones read longest ago go. */
export const PLACES_KEPT = 50;
/** How much of each end of a file its code is worked out from: little,
 * as it is read before the file shows. */
const END = 64 * 1024;

/** The newest places, up to the limit. */
function capped(all: Places): Places {
	const entries = Object.entries(all);
	if (entries.length <= PLACES_KEPT) return all;
	entries.sort(([, a], [, b]) => b.at - a.at);
	return Object.fromEntries(entries.slice(0, PLACES_KEPT));
}

/** The places in what the store holds, with whatever in it is sound. */
export function normalizePlaces(stored: unknown): Places {
	if (!stored || typeof stored !== "object" || Array.isArray(stored)) return {};
	const all: Places = {};
	for (const [key, raw] of Object.entries(stored)) {
		if (!/^[0-9a-f]{32}$/.test(key)) continue;
		const { position, at, told } = (raw ?? {}) as Partial<Place>;
		const clean = cleanPosition(position);
		if (clean)
			all[key] = {
				position: clean,
				at: Number(at) || 0,
				...(told === true ? { told } : {}),
			};
	}
	return capped(all);
}

export function putPlace(
	all: Places,
	key: string,
	position: Position,
	at: number,
	told = all[key]?.told,
): Places {
	return capped({
		...all,
		[key]: { position, at, ...(told ? { told } : {}) },
	});
}

/** The code of a file of `size` bytes, read through `read`. Rejects
 * where the file cannot be read so, or the page cannot work one out. */
export async function placeKey(
	size: number,
	read: (offset: number, length: number) => Promise<Uint8Array> | Uint8Array,
): Promise<string> {
	const label = new TextEncoder().encode(`place:${size}:`);
	const parts =
		size <= END * 2
			? [label, await read(0, size)]
			: [label, await read(0, END), await read(size - END, END)];
	const sample = new Uint8Array(parts.reduce((n, p) => n + p.byteLength, 0));
	let offset = 0;
	for (const part of parts) {
		sample.set(part, offset);
		offset += part.byteLength;
	}
	const digest = await crypto.subtle.digest("SHA-256", sample);
	let key = "";
	for (const byte of new Uint8Array(digest, 0, 16))
		key += byte.toString(16).padStart(2, "0");
	return key;
}
