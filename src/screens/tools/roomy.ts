import { useSyncExternalStore } from "react";

/** A screen wide enough for every tool in one row, and tall enough to
 * spare the rows: a phone on its side is not. Fill & sign and Mark up
 * lay themselves out by the same rule. */
const ROOMY = "(min-width: 700px) and (min-height: 501px)";

function onChange(then: () => void) {
	const query = window.matchMedia?.(ROOMY);
	query?.addEventListener("change", then);
	return () => query?.removeEventListener("change", then);
}
const roomyScreen = () => !!window.matchMedia?.(ROOMY).matches;

export const useRoomy = () => useSyncExternalStore(onChange, roomyScreen);
