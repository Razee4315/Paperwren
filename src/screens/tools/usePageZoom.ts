import { useZoom } from "@/screens/viewer/hooks";
import { type RefObject, useCallback, useRef, useState } from "react";
import { flushSync } from "react-dom";
import { MAX_ZOOM, MIN_ZOOM, nextStep } from "./zoomSteps";

/**
 * The zoom of the pages in Fill & sign and Mark up: two fingers, as in
 * the reader (the same gesture code), Ctrl and the wheel, and the
 * buttons. While the fingers move, the pages are only scaled; they are
 * laid out again once, when the fingers lift.
 */
export function usePageZoom(
	scroller: RefObject<HTMLDivElement | null>,
	/** What holds the pages, and grows with them. */
	stage: RefObject<HTMLDivElement | null>,
	/** Two quick taps zoom here (not while a tap puts something down). */
	doubleTap: (x: number, y: number) => boolean,
) {
	const [zoom, setZoom] = useState(MIN_ZOOM);
	const now = useRef(zoom);
	now.current = zoom;
	const commit = useCallback((z: number) => flushSync(() => setZoom(z)), []);
	/** The page under a point, or the nearest one: the gaps between pages
	 * do not grow with them. */
	const anchor = useCallback(
		(_x: number, y: number) => {
			let best: HTMLElement | null = null;
			let least = Number.POSITIVE_INFINITY;
			for (const el of stage.current?.querySelectorAll<HTMLElement>(
				"[data-page]",
			) ?? []) {
				const r = el.getBoundingClientRect();
				const far = y < r.top ? r.top - y : y > r.bottom ? y - r.bottom : 0;
				if (far < least) {
					least = far;
					best = el;
				}
				// The pages are in order: past the point they only get further.
				if (r.top > y) break;
			}
			return best;
		},
		[stage],
	);
	const { zoomTo, zoomBy } = useZoom({
		scroller,
		content: stage,
		stage,
		zoom,
		commit,
		min: MIN_ZOOM,
		max: MAX_ZOOM,
		// The editor is a layer of its own: the reader's keys are not its.
		active: false,
		anchor,
		onDoubleTap: (x, y) => {
			if (doubleTap(x, y)) zoomTo(now.current > 1.02 ? 1 : 2.5, [x, y]);
		},
	});
	const step = (by: 1 | -1) => {
		// Ends a step still under way, so that quick taps all count.
		zoomBy(1);
		zoomTo(nextStep(now.current, by));
	};
	return {
		zoom,
		setZoom,
		zoomTo,
		zoomIn: () => step(1),
		zoomOut: () => step(-1),
	};
}
