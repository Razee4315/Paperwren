/**
 * Where pdf.js's worker runs. The page adds this to the worker's address
 * on a computer; a worker has no other way to tell.
 */
export const ON_DESKTOP = "#desktop";

export const inDesktopWorker = () =>
	(globalThis as { location?: { hash?: string } }).location?.hash ===
	ON_DESKTOP;

/**
 * Keeps the pictures pdf.js decodes in ordinary memory. Its worker draws
 * each one onto a canvas and hands that over, and the browser put those on
 * the graphics card: one shadow of 4972 x 2616 is 50 MB there, and seven
 * pages held 1 GB. The page draws them in ordinary memory in any case, so
 * they only made the trip there and back.
 */
export function keepPicturesInMemory(
	canvas: { prototype: object } | undefined = globalThis.OffscreenCanvas,
) {
	if (!canvas) return;
	const proto = canvas.prototype as {
		getContext: (kind: string, options?: object) => unknown;
	};
	const original = proto.getContext;
	proto.getContext = function (kind, options) {
		return original.call(
			this,
			kind,
			kind === "2d" ? { ...options, willReadFrequently: true } : options,
		);
	};
}
