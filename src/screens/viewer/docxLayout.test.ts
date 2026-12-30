import { describe, expect, it } from "vitest";
import {
	type LayoutNode,
	type StyledDocument,
	repairLayout,
	writeTabs,
} from "./docxLayout";

const text = (words: string): LayoutNode => ({
	type: "run",
	children: [{ type: "text", text: words }],
});
const para = (words: string, more: Partial<LayoutNode> = {}): LayoutNode => ({
	type: "paragraph",
	children: [text(words)],
	...more,
});
const document_ = (
	children: LayoutNode[],
	props: LayoutNode["sectionProps"] = {},
) => {
	const body = { type: "document", children, props };
	const doc: StyledDocument = { documentPart: { body } };
	return { doc, body };
};
const breaks = (nodes: LayoutNode[] | undefined): number =>
	(nodes ?? []).reduce(
		(n, c) =>
			n + (c.type === "break" && c.break === "page" ? 1 : breaks(c.children)),
		0,
	);

describe("how a Word document is laid out", () => {
	it("puts left and right where the paragraph's direction has them", () => {
		const right = para("مرحبا", {
			cssStyle: { direction: "rtl", "text-align": "left" },
		});
		const spread = para("spread", { cssStyle: { "text-align": "distribute" } });
		const { doc, body } = document_([right, spread]);
		doc.stylesPart = {
			styles: [
				{
					id: "a",
					styles: [{ target: "p", values: { "text-align": "right" } }],
				},
			],
		};
		repairLayout(doc, [body], true);
		expect(right.cssStyle?.["text-align"]).toBe("start");
		expect(spread.cssStyle).toEqual({
			"text-align": "justify",
			"text-align-last": "justify",
		});
		expect(doc.stylesPart.styles?.[0].styles?.[0].values).toEqual({
			"text-align": "end",
		});
	});

	it("starts a section on a new page unless it carries on", () => {
		const first = para("one", { sectionProps: {} });
		const second = para("two", { sectionProps: { type: "continuous" } });
		const { doc, body } = document_([first, second, para("three")]);
		repairLayout(doc, [body], true);
		expect(breaks([first])).toBe(0);
		expect(breaks([second])).toBe(1);

		const flowing = para("one", { sectionProps: {} });
		const reading = document_([flowing, para("two")]);
		repairLayout(reading.doc, [reading.body], false);
		expect(breaks([flowing])).toBe(0);
	});

	it("breaks once where Word left its own mark, and after a break inside", () => {
		const end = para("one", { sectionProps: {} });
		const marked = para("two");
		marked.children?.unshift({
			type: "run",
			children: [{ type: "break", break: "lastRenderedPageBreak" }],
		});
		const saved = document_([end, marked]);
		repairLayout(saved.doc, [saved.body], true);
		expect(breaks(saved.body.children)).toBe(0);

		const props = { type: "nextPage" };
		const inner = para("one", { sectionProps: props });
		inner.children?.push({
			type: "run",
			children: [{ type: "break", break: "page" }],
		});
		const both = document_([inner, para("two")]);
		repairLayout(both.doc, [both.body], true);
		expect(both.body.children).toHaveLength(3);
		expect(both.body.children[1].sectionProps).toBe(props);
		expect(inner.sectionProps).toBeUndefined();
	});

	it("gives a section the header and footer of the one before", () => {
		const first = {
			headerRefs: [
				{ id: "h1", type: "default" },
				{ id: "h0", type: "first" },
			],
			footerRefs: [{ id: "f1", type: "default" }],
		};
		const second = {
			type: "continuous",
			headerRefs: [{ id: "h2", type: "default" }],
		};
		const last = {};
		const { doc, body } = document_(
			[para("a", { sectionProps: first }), para("b", { sectionProps: second })],
			last,
		);
		repairLayout(doc, [body], true);
		expect(last).toEqual({
			headerRefs: [
				{ id: "h2", type: "default" },
				{ id: "h0", type: "first" },
			],
			footerRefs: [{ id: "f1", type: "default" }],
		});
	});

	it("puts a floating picture first in its paragraph", () => {
		const p = para("words");
		p.children?.push({
			type: "run",
			children: [
				{ type: "text", text: "end" },
				{ type: "drawing", cssStyle: { float: "right" } },
			],
		});
		const { doc, body } = document_([p]);
		repairLayout(doc, [body], true);
		expect(p.children?.[0].children?.[0].type).toBe("drawing");
		expect(p.children).toHaveLength(3);
	});

	it("keeps each paragraph's stops for the page", () => {
		const p = para("Name", {
			styleName: "Header",
			tabs: [{ position: "100pt", style: "left" }],
		});
		p.children?.push({ type: "run", children: [{ type: "tab" }] });
		const { doc, body } = document_([p]);
		doc.settingsPart = { settings: { defaultTabStop: "28.35pt" } };
		doc.stylesPart = {
			styles: [
				{
					id: "Base",
					paragraphProps: { tabs: [{ position: "468pt", style: "right" }] },
				},
				{ id: "Header", basedOn: "Base" },
			],
		};
		const kept = repairLayout(doc, [body], true);
		expect(kept).toEqual(["28.35 100l 468r"]);
		expect(p.className).toBe("pw-stops-0");
	});
});

describe("on the page", () => {
	it("leaves a paragraph no class of its own", () => {
		const names = ["docx_header", "pw-stops-0"];
		const drawn = {
			dataset: {} as Record<string, string>,
			classList: Object.assign([...names], {
				remove: (name: string) => names.splice(names.indexOf(name), 1),
			}),
		};
		writeTabs({ querySelectorAll: () => [drawn] } as unknown as ParentNode, [
			"36 468r",
		]);
		expect(drawn.dataset.stops).toBe("36 468r");
		expect(names).toEqual(["docx_header"]);
	});
});
