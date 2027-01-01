/**
 * How much the phone enlarges all text. An Android WebView multiplies
 * every font size by the system's "Font size" setting. The app's own
 * screens grow with it, which is what the setting is for; a slide must
 * not, because its boxes stay the size they are and the text runs out
 * of them. A canvas is drawn without that setting, so the same words
 * measured both ways tell how much it is. 1 everywhere else.
 */
export function textZoom(): number {
	if (typeof document === "undefined" || !document.body) return 1;
	const probe = addProbe();
	const shown = probe.getBoundingClientRect().width;
	probe.remove();
	const pen = document.createElement("canvas").getContext("2d");
	if (!pen) return 1;
	pen.font = "100px monospace";
	return zoomFrom(shown, pen.measureText("Paperwren mmm").width);
}

function addProbe() {
	const probe = document.createElement("span");
	probe.textContent = "Paperwren mmm";
	probe.setAttribute("aria-hidden", "true");
	probe.style.cssText =
		"position:fixed;top:0;left:0;visibility:hidden;white-space:pre;font:100px monospace;letter-spacing:0";
	document.body.append(probe);
	return probe;
}

const listeners = new Set<(zoom: number) => void>();
let stopWatching: (() => void) | null = null;

/**
 * Hear the new `textZoom` when the reader changes the phone's text size
 * while a document is open: the page is kept, not started again. There
 * is no event for it, so one line of hidden text is watched, whoever
 * asks. Returns a stop.
 */
export function watchTextZoom(heard: (zoom: number) => void): () => void {
	listeners.add(heard);
	if (!stopWatching && typeof ResizeObserver === "function") {
		const probe = addProbe();
		let before: number | undefined;
		const observer = new ResizeObserver(() => {
			const width = probe.offsetWidth;
			const changed = before !== undefined && before !== width;
			before = width;
			if (!changed) return;
			const zoom = textZoom();
			for (const listener of [...listeners]) listener(zoom);
		});
		observer.observe(probe);
		stopWatching = () => {
			observer.disconnect();
			probe.remove();
		};
	}
	return () => {
		listeners.delete(heard);
		if (listeners.size) return;
		stopWatching?.();
		stopWatching = null;
	};
}

/** The ratio, or 1 when it is only rounding or makes no sense. */
export function zoomFrom(shown: number, drawn: number): number {
	const ratio = shown / drawn;
	if (!Number.isFinite(ratio) || ratio < 0.3 || ratio > 5) return 1;
	return Math.abs(ratio - 1) < 0.02 ? 1 : ratio;
}
