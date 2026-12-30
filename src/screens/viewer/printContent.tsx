import { sheet } from "@/lib/print";
import { flushSync } from "react-dom";
import { createRoot } from "react-dom/client";
import { foldAll } from "./JsonTree";
import s from "./Text.module.css";
import type { DocxChart } from "./docxRender";

/** When only a preview is mounted, use the complete source the reader
 * agreed to print. The partial, possibly highlighted DOM is never used. */
export function printableText(content: HTMLElement, full?: string) {
	const copy =
		full === undefined
			? (content.cloneNode(true) as HTMLElement)
			: document.createElement("pre");
	if (full !== undefined) {
		copy.className = s.plain;
		copy.textContent = full;
	} else {
		foldAll(copy, true);
		copy.style.zoom = "";
		// The sideways reader applies column dimensions to this child.
		copy.firstElementChild?.removeAttribute("style");
	}
	const page = sheet(copy, s.printed);
	page.dataset.theme = "light";
	return page;
}

/** Populate the fresh Word paper layout before measuring or printing.
 * The temporary React tree owns no part of the final print document. */
export async function printWordCharts(charts: DocxChart[]) {
	if (!charts.length) return;
	const { SlideChart } = await import("./SlideChart");
	const stage = document.createElement("div");
	const root = createRoot(stage);
	try {
		flushSync(() => {
			root.render(
				charts.map(({ chart, w, h }, i) => (
					<SlideChart key={i} chart={chart} w={w} h={h} />
				)),
			);
		});
		if (stage.childElementCount !== charts.length)
			throw new Error("Missing chart preview");
		charts.forEach(({ host }, i) => {
			host.replaceChildren(stage.children[i].cloneNode(true));
		});
	} finally {
		root.unmount();
	}
}
