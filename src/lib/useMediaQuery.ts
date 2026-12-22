import { useCallback, useSyncExternalStore } from "react";

/** Whether the window matches `query`, kept up as it is resized. */
export function useMediaQuery(query: string): boolean {
	const subscribe = useCallback(
		(then: () => void) => {
			const list = window.matchMedia?.(query);
			list?.addEventListener("change", then);
			return () => list?.removeEventListener("change", then);
		},
		[query],
	);
	return useSyncExternalStore(
		subscribe,
		() => !!window.matchMedia?.(query).matches,
	);
}
