import { useLayoutEffect, useState } from "react";

/** Publish only the most recent coordinates for each moving document.
 * The recents and private-position stores still decide when to write. */
const waiting = new Set<() => void>();
export function capturePositions() {
	for (const publish of [...waiting]) publish();
}

if (typeof window !== "undefined" && typeof document !== "undefined") {
	// Run before the stores' pagehide and visibility handlers.
	window.addEventListener("pagehide", capturePositions, true);
	document.addEventListener(
		"visibilitychange",
		() => {
			if (document.hidden) capturePositions();
		},
		true,
	);
}

export function positionCapture() {
	let timer = 0;
	let latest: (() => void) | null = null;
	const cancel = () => {
		window.clearTimeout(timer);
		latest = null;
		waiting.delete(flush);
	};
	const flush = () => {
		const publish = latest;
		cancel();
		publish?.();
	};
	const schedule = (publish: () => void, delay = 400) => {
		window.clearTimeout(timer);
		latest = publish;
		waiting.add(flush);
		timer = window.setTimeout(flush, delay);
	};
	return { schedule, cancel, flush };
}

export function usePositionCapture() {
	const [capture] = useState(positionCapture);
	useLayoutEffect(() => capture.flush, [capture]);
	return capture;
}
