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
	const probe = document.createElement("span");
	probe.textContent = "Paperwren mmm";
	probe.style.cssText =
		"position:absolute;visibility:hidden;white-space:pre;font:100px monospace;letter-spacing:0";
	document.body.append(probe);
	const shown = probe.getBoundingClientRect().width;
	probe.remove();
	const pen = document.createElement("canvas").getContext("2d");
	if (!pen) return 1;
	pen.font = "100px monospace";
	return zoomFrom(shown, pen.measureText("Paperwren mmm").width);
}

/** The ratio, or 1 when it is only rounding or makes no sense. */
export function zoomFrom(shown: number, drawn: number): number {
	const ratio = shown / drawn;
	if (!Number.isFinite(ratio) || ratio < 0.3 || ratio > 5) return 1;
	return Math.abs(ratio - 1) < 0.02 ? 1 : ratio;
}
