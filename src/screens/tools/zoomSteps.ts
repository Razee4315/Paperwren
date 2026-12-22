export const MIN_ZOOM = 1;
export const MAX_ZOOM = 4;
/** Where the zoom buttons stop. */
const STEPS = [1, 1.25, 1.5, 2, 3, 4];

/** The next step up (1) or down (-1) from a zoom, which two fingers may
 * have left between two steps. */
export function nextStep(zoom: number, by: 1 | -1): number {
	return by > 0
		? (STEPS.find((step) => step > zoom + 0.01) ?? MAX_ZOOM)
		: ([...STEPS].reverse().find((step) => step < zoom - 0.01) ?? MIN_ZOOM);
}
