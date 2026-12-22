import {
	PLACES_KEY,
	type Places,
	normalizePlaces,
	putPlace,
} from "@/lib/places";
import { storeIsShared } from "@/lib/storeSync";
import { createStoredValue } from "@/lib/storedValue";
import type { Position } from "@/lib/types";
import { useEffect, useSyncExternalStore } from "react";

/**
 * Where the reader stopped in files opened from another app for one
 * visit (lib/places.ts). Written as the positions of Recent files are:
 * on leaving the document, when the app is put away, or after a pause.
 */
const places = createStoredValue<Places>({
	key: PLACES_KEY,
	initial: {},
	normalize: normalizePlaces,
	shared: storeIsShared,
	delay: 5000,
});

/** Read them, before a file that may have one shows. */
export const loadPlaces = () => places.load();

export const placeOf = (key: string): Position | undefined =>
	places.value.get()[key]?.position;

export function setPlace(key: string, position: Position) {
	const at = Date.now();
	void places.load();
	places.edit((all) => putPlace(all, key, position, at));
}

/** Write what waits now: the document is being left. */
export const flushPlaces = () => void places.flush();

/** Forget them all. Returns them, for Undo. */
export function clearPlaces(): Places {
	const previous = places.value.get();
	void places.load();
	places.edit(() => ({}));
	void places.flush();
	return previous;
}

/** Put back places cleared a moment ago. */
export function restorePlaces(previous: Places) {
	places.edit((all) => ({ ...previous, ...all }));
	void places.flush();
}

/** Whether any place is kept. */
export function useHasPlaces(): boolean {
	useEffect(() => {
		void places.load();
	}, []);
	return useSyncExternalStore(
		places.value.subscribe,
		() => Object.keys(places.value.get()).length > 0,
	);
}
