// @vitest-environment jsdom
import { markRanges, unmarkRanges } from "@/lib/markRanges";
import { describe, expect, it } from "vitest";
import { findRanges } from "./useDomFind";

function page(html: string): HTMLElement {
	const root = document.createElement("div");
	root.innerHTML = html;
	document.body.replaceChildren(root);
	return root;
}

describe("findRanges", () => {
	it("finds a word that a document split across formatting runs", () => {
		const root = page(
			"<p><span>The Qua</span><b>rter</b><span>ly report</span></p>",
		);
		const [match, ...rest] = findRanges(root, "quarterly");
		expect(rest).toHaveLength(0);
		expect(match.toString()).toBe("Quarterly");
		expect(match.startContainer.nodeValue).toBe("The Qua");
		expect(match.startOffset).toBe(4);
		expect(match.endContainer.nodeValue).toBe("ly report");
		expect(match.endOffset).toBe(2);
	});

	it("keeps a match inside one text node inside it", () => {
		const root = page("<p><span>alpha beta</span><span> gamma</span></p>");
		const [match] = findRanges(root, "beta");
		expect(match.startContainer).toBe(match.endContainer);
		expect(match.toString()).toBe("beta");
	});

	it("never matches across paragraphs or table cells", () => {
		const root = page(
			"<p>north</p><p>south</p><table><tr><td>ea</td><td>st</td></tr></table>",
		);
		expect(findRanges(root, "thso")).toHaveLength(0);
		expect(findRanges(root, "east")).toHaveLength(0);
		expect(findRanges(root, "south")).toHaveLength(1);
	});

	it("finds every occurrence, whatever the case", () => {
		const root = page("<p>Tea, tea and <i>TE</i><i>A</i>.</p>");
		expect(findRanges(root, "tea").map((r) => r.toString())).toEqual([
			"Tea",
			"tea",
			"TEA",
		]);
		expect(findRanges(root, "")).toHaveLength(0);
	});

	it("maps matches across many text nodes using binary search", () => {
		const spans = Array.from(
			{ length: 64 },
			(_, i) => `<span>w${i} </span>`,
		).join("");
		const root = page(`<p>${spans}</p>`);
		const [first] = findRanges(root, "w0 ");
		expect(first.toString()).toBe("w0 ");
		expect(first.startOffset).toBe(0);
		expect(first.endOffset).toBe(3);

		const [mid] = findRanges(root, "w31 w32");
		expect(mid.toString()).toBe("w31 w32");
		expect(mid.startContainer.nodeValue).toBe("w31 ");
		expect(mid.startOffset).toBe(0);
		expect(mid.endContainer.nodeValue).toBe("w32 ");
		expect(mid.endOffset).toBe(3);

		const [last] = findRanges(root, "w63");
		expect(last.toString()).toBe("w63");
		expect(last.startContainer.nodeValue).toBe("w63 ");
		expect(last.endOffset).toBe(3);
	});
});

describe("markRanges owner isolation", () => {
	it("keeps another owner's highlights when one owner clears", () => {
		const root = page("<p>alpha beta</p>");
		const [a] = findRanges(root, "alpha");
		const [b] = findRanges(root, "beta");

		const store = new Map<string, { ranges: Range[] }>();
		class FakeHighlight {
			ranges: Range[];
			constructor(...ranges: Range[]) {
				this.ranges = ranges;
			}
		}
		const g = globalThis as unknown as {
			CSS?: { highlights?: Map<string, { ranges: Range[] }> };
			Highlight?: typeof FakeHighlight;
		};
		const prevCss = g.CSS;
		const prevHighlight = g.Highlight;
		g.CSS = { highlights: store };
		g.Highlight = FakeHighlight;
		try {
			markRanges("pw-find", [a], null, "tab-a");
			markRanges("pw-find", [b], null, "tab-b");
			expect(store.get("pw-find")?.ranges).toEqual([a, b]);

			unmarkRanges("pw-find", "tab-a");
			expect(store.get("pw-find")?.ranges).toEqual([b]);

			unmarkRanges("pw-find", "tab-b");
			expect(store.has("pw-find")).toBe(false);
		} finally {
			g.CSS = prevCss;
			g.Highlight = prevHighlight;
		}
	});
});
