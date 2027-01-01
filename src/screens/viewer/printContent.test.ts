import { ownIds } from "@/lib/print";
// @vitest-environment jsdom
import { expect, it } from "vitest";
import { printWordCharts, printableText } from "./printContent";

it("prints every character of an approved long source without interpreting markup", () => {
	const view = document.createElement("div");
	view.textContent = "preview";
	const text = `${"x".repeat(1_000_001)}<strong>tail</strong>`;
	const page = printableText(view, text);
	expect(page.dataset.theme).toBe("light");
	expect(page.textContent).toBe(text);
	expect(page.querySelector("strong")).toBeNull();
	expect(view.textContent).toBe("preview");
});

it("unfolds the copy and removes the screen's sideways dimensions", () => {
	const view = document.createElement("div");
	view.innerHTML =
		'<article style="column-width:300px"><details>tail</details></article>';
	const page = printableText(view);
	expect(page.querySelector("details")?.open).toBe(true);
	expect(page.querySelector("article")?.style.columnWidth).toBe("");
	expect(view.querySelector("details")?.open).toBe(false);
});

it("fills Word chart hosts before paper layout is measured", async () => {
	const host = document.createElement("span");
	await printWordCharts([
		{
			host,
			w: 320,
			h: 220,
			chart: {
				kind: "pie",
				title: "Quarterly report",
				legend: true,
				hole: 0,
				slices: [{ label: "Sales", value: 1, color: "#123456" }],
			},
		},
	]);
	expect(host.querySelector("svg")?.textContent).toContain("Quarterly report");
	expect(host.textContent).toContain("Sales");
});

it("gives a copied slide's gradients, arrows and clips ids of its own", () => {
	const slide = document.createElement("div");
	slide.innerHTML =
		'<svg><defs><linearGradient id="pwr1"></linearGradient><marker id="pwr1tip"></marker><clipPath id=":r2:"></clipPath></defs><rect fill="url(#pwr1)" marker-end="url(#pwr1tip)"></rect><g clip-path="url(#:r2:)"></g><path fill="#123456" style="filter: url(&quot;#pwr1&quot;)"></path></svg>';
	const copy = slide.cloneNode(true) as HTMLElement;
	ownIds(copy);
	const ids = [...copy.querySelectorAll("[id]")].map((el) => el.id);
	expect(ids).toEqual(["print-pwr1", "print-pwr1tip", "print-:r2:"]);
	const used = [...copy.innerHTML.matchAll(/url\((?:&quot;)?#([^)&]+)/g)].map(
		(m) => m[1],
	);
	expect(used).toHaveLength(4);
	for (const id of used) expect(ids).toContain(id);
	expect(copy.querySelector("path")?.getAttribute("fill")).toBe("#123456");
	// What is on screen keeps its own.
	expect(slide.querySelector("rect")?.getAttribute("fill")).toBe("url(#pwr1)");
});
