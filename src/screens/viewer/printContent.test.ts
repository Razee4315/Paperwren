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
