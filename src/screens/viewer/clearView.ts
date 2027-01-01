/** The part of a scrolling view that no bar lies over. Bars that go while
 * reading float over the document (Shell.module.css, --bars-top). */
export function clearView(scroller: HTMLElement) {
	const { left, top, right, bottom } = scroller.getBoundingClientRect();
	const bars = getComputedStyle(scroller);
	const bar = (name: string) =>
		Number.parseFloat(bars.getPropertyValue(name)) || 0;
	return {
		left,
		right,
		top: top + bar("--bars-top"),
		bottom: bottom - bar("--bars-bottom"),
	};
}
