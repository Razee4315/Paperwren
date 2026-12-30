// @vitest-environment jsdom
import { markRanges, unmarkRanges } from "@/lib/markRanges";
import { act, createElement } from "react";
import { createRoot } from "react-dom/client";
import { describe, expect, it, vi } from "vitest";
import { findMatches, findRanges, useDomFind } from "./useDomFind";

function page(html: string): HTMLElement {
	const root = document.createElement("div");
	root.innerHTML = html;
	document.body.replaceChildren(root);
	return root;
}

describe("findRanges", () => {
	it("excludes styles, scripts, hidden text and folded contents", () => {
		const root = page(`<style>p{font-family:secret}</style>
			<p hidden>secret</p><script>secret</script><i aria-hidden="true">secret</i>
			<details><summary>shown</summary>secret</details>
			<span style="display:none">secret</span>`);
		expect(findRanges(root, "secret")).toHaveLength(0);
		expect(findRanges(root, "shown")).toHaveLength(1);
		root.replaceChildren(document.createTextNode("secret"));
		expect(findRanges(root, "secret")[0].startContainer).toBe(root.firstChild);
	});

	it("reports a lower bound only when an additional match exists", () => {
		const root = page("hit ".repeat(2000));
		expect(findMatches(root, "hit").limited).toBe(false);
		root.append("hit");
		const result = findMatches(root, "hit");
		expect(result.limited).toBe(true);
		expect(result.ranges).toHaveLength(2000);
	});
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

it("rebuilds the active match after a relayout of the same host", async () => {
	vi.useFakeTimers();
	vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
	const highlights = new Map<string, { ranges: Range[] }>();
	vi.stubGlobal("CSS", { highlights });
	vi.stubGlobal(
		"Highlight",
		class {
			ranges: Range[];
			constructor(...ranges: Range[]) {
				this.ranges = ranges;
			}
		},
	);
	const host = { current: page("<p>word word</p>") };
	const scroller = { current: null };
	const root = createRoot(document.createElement("div"));
	let find!: ReturnType<typeof useDomFind>;
	function Reader() {
		find = useDomFind(host, scroller);
		return null;
	}
	try {
		act(() => root.render(createElement(Reader)));
		act(() => find.start("word"));
		act(() => {
			vi.advanceTimersByTime(150);
		});
		act(() => find.step(1));
		expect(find.state.current).toBe(1);
		await act(async () => {
			host.current.innerHTML = "<p>word</p><p>word</p><p>word</p>";
		});
		expect(find.state.busy).toBe(true);
		act(() => {
			vi.advanceTimersByTime(150);
		});
		expect(find.state).toMatchObject({ current: 1, total: 3, busy: false });
		expect(highlights.get("pw-find-active")?.ranges[0].startContainer).toBe(
			host.current.children[1].firstChild,
		);
		act(() => find.close());
		expect(highlights.size).toBe(0);
	} finally {
		act(() => root.unmount());
		vi.unstubAllGlobals();
		vi.useRealTimers();
	}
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
