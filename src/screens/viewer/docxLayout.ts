/**
 * How a Word document is laid out on the page, where docx-preview reads
 * the file and gets it wrong: put right in what it read, before it draws.
 *
 * - Tab stops are left for docxTabs.ts to set once the page has a size.
 * - "Left" in a paragraph that runs right to left means the side it
 *   starts on, as Word draws it: Arabic, Urdu and Hebrew letters came out
 *   on the wrong side of the page.
 * - A section starts on a new page unless it says it carries on, and one
 *   that turns the paper has a page of its own. It was drawn on the page
 *   before, on paper turned the wrong way.
 * - A section that names no header or footer has the one before it. Those
 *   pages had none.
 * - A floating table keeps to the side it was put on; a floating picture
 *   starts beside the first line of its paragraph, wherever in the words
 *   it is anchored.
 * - Word's usual bullets, and the ticks and boxes of a form, are given in
 *   fonts only Windows has (Symbol, Wingdings). On a phone there was
 *   nothing where they should be.
 * - A paragraph that names no style has the document's usual one, in full:
 *   its font and size were lost to the file's defaults.
 * - A list's items sit close together where the file asks for it, and
 *   their first words line up with the lines under them.
 */
import { bulletGlyph, symbolGlyph } from "@/lib/pptx/bullets";
import { type ParsedStop, TAB_CLASS, mergeStops, writeStops } from "./docxTabs";

interface Ref {
	id: string;
	type?: string | null;
}
interface SectionLayout {
	type?: string | null;
	headerRefs?: Ref[];
	footerRefs?: Ref[];
}
export interface LayoutNode {
	type?: string;
	className?: string;
	cssStyle?: Record<string, string>;
	children?: LayoutNode[];
	text?: string;
	/** A character given by its place in a symbol font. */
	char?: number;
	font?: string;
	break?: string;
	tabs?: ParsedStop[];
	styleName?: string;
	sectionProps?: SectionLayout;
}
interface ListLevel {
	id: string;
	level: number;
	levelText?: string;
	suff?: string;
	rStyle?: Record<string, string>;
}
export interface StyledDocument {
	documentPart?: {
		_xmlDocument?: Document;
		body?: LayoutNode & { props?: SectionLayout };
	};
	settingsPart?: { settings?: { defaultTabStop?: string | null } };
	numberingPart?: { domNumberings?: ListLevel[] };
	stylesPart?: {
		_xmlDocument?: Document;
		styles?: Array<{
			id?: string | null;
			isDefault?: boolean;
			target?: string | null;
			basedOn?: string | null;
			paragraphProps?: { tabs?: ParsedStop[] };
			styles?: Array<{ target?: string; values?: Record<string, string> }>;
		}>;
	};
}

const W = "http://schemas.openxmlformats.org/wordprocessingml/2006/main";
const STOPS_CLASS = "pw-stops-";

function* walk(node: LayoutNode | undefined): Generator<LayoutNode> {
	if (!node) return;
	yield node;
	for (const child of node.children ?? []) yield* walk(child);
}

/** Left and right as the paragraph's own direction has them, and Word's
 * "distributed" lines, which CSS has by another name. */
function sides(css: Record<string, string> | undefined) {
	if (!css) return;
	const side = css["text-align"];
	if (side === "left") css["text-align"] = "start";
	else if (side === "right") css["text-align"] = "end";
	else if (side === "distribute") {
		css["text-align"] = "justify";
		css["text-align-last"] = "justify";
	}
}

/** Every tab a span of its own, and every paragraph's stops kept for
 * when it is drawn. Returns what `writeTabs` puts on the page. */
function takeTabs(doc: StyledDocument, roots: LayoutNode[]): string[] {
	const styles = new Map(
		(doc.stylesPart?.styles ?? []).map((s) => [s.id, s] as const),
	);
	const ofStyle = (id: string | null | undefined, depth = 0): ParsedStop[] => {
		const style = id ? styles.get(id) : undefined;
		if (!style || depth > 20) return [];
		return [
			...ofStyle(style.basedOn, depth + 1),
			...(style.paragraphProps?.tabs ?? []),
		];
	};
	const size = Number.parseFloat(
		doc.settingsPart?.settings?.defaultTabStop ?? "",
	);
	const kept: string[] = [];
	const visit = (node: LayoutNode, paragraph: LayoutNode | null) => {
		if (node.type === "tab" && paragraph) {
			if (!paragraph.className?.includes(STOPS_CLASS)) {
				paragraph.className =
					`${paragraph.className ?? ""} ${STOPS_CLASS}${kept.length}`.trim();
				kept.push(
					writeStops(
						mergeStops(ofStyle(paragraph.styleName), paragraph.tabs),
						size,
					),
				);
			}
			node.type = "run";
			node.className = TAB_CLASS;
			node.children = [{ type: "text", text: "\u00a0" }];
			return;
		}
		const within = node.type === "paragraph" ? node : paragraph;
		for (const child of node.children ?? []) visit(child, within);
	};
	for (const root of roots) visit(root, null);
	return kept;
}

/** Every list item whose number is followed by a tab says so, for
 * docxTabs.ts to line its words up. */
export function markLists(root: ParentNode, doc: StyledDocument) {
	const tabbed = new Set(
		(doc.numberingPart?.domNumberings ?? [])
			.filter((l) => l.levelText && (l.suff ?? "tab") === "tab")
			.map((l) => `docx-num-${l.id}-${l.level}`),
	);
	for (const p of root.querySelectorAll<HTMLElement>('p[class*="docx-num-"]'))
		if ([...p.classList].some((name) => tabbed.has(name))) p.dataset.item = "";
}

/** The stops, on the paragraphs as drawn. */
export function writeTabs(root: ParentNode, kept: string[]) {
	for (const p of root.querySelectorAll<HTMLElement>(
		`p[class*="${STOPS_CLASS}"]`,
	))
		for (const name of [...p.classList]) {
			if (!name.startsWith(STOPS_CLASS)) continue;
			const stops = kept[Number(name.slice(STOPS_CLASS.length))];
			if (stops) p.dataset.stops = stops;
			p.classList.remove(name);
		}
}

/** The sections of the body in order, each with the paragraph that ends
 * it (the last has none). */
function sectionsOf(body: LayoutNode & { props?: SectionLayout }) {
	const found: Array<{ props: SectionLayout; end?: LayoutNode }> = [];
	for (const node of body.children ?? [])
		if (node.sectionProps) found.push({ props: node.sectionProps, end: node });
	if (body.props) found.push({ props: body.props });
	return found;
}

function inheritHeaders(body: LayoutNode & { props?: SectionLayout }) {
	for (const kind of ["headerRefs", "footerRefs"] as const) {
		let before: Ref[] = [];
		for (const { props } of sectionsOf(body)) {
			const own = props[kind] ?? [];
			before = [
				...own,
				...before.filter((r) => !own.some((o) => o.type === r.type)),
			];
			if (before.length) props[kind] = before;
		}
	}
}

const isPageBreak = (node: LayoutNode) =>
	node.type === "break" &&
	(node.break === "page" || node.break === "lastRenderedPageBreak");

/** Whether the text from `at` on starts with a page break of its own:
 * Word leaves a mark there when it saves. */
function startsPage(blocks: LayoutNode[], at: number): boolean {
	const first = blocks[at];
	if (first?.type !== "paragraph") return false;
	for (const node of walk(first)) {
		if (isPageBreak(node)) return true;
		if (node.type === "text" && node.text) return false;
	}
	return false;
}

function breakSections(body: LayoutNode & { props?: SectionLayout }) {
	const blocks = body.children;
	if (!blocks) return;
	const sections = sectionsOf(body);
	for (let i = 0; i + 1 < sections.length; i++) {
		const { end } = sections[i];
		if (
			!end ||
			/^(continuous|nextColumn)$/.test(sections[i + 1].props.type ?? "")
		)
			continue;
		const at = blocks.indexOf(end);
		if (startsPage(blocks, at + 1)) continue;
		const mark: LayoutNode = {
			type: "run",
			children: [{ type: "break", break: "page" }],
		};
		if ([...walk(end)].some(isPageBreak)) {
			// The library looks for one break in a paragraph: the section's
			// own goes in the next, which now ends the section.
			blocks.splice(at + 1, 0, {
				type: "paragraph",
				children: [mark],
				sectionProps: end.sectionProps,
			});
			end.sectionProps = undefined;
		} else end.children = [...(end.children ?? []), mark];
	}
}

/** Each floating table to the side the file puts it on: they all went to
 * the left. */
function floatTables(doc: StyledDocument) {
	const xml = doc.documentPart?._xmlDocument;
	const tables = [...walk(doc.documentPart?.body)].filter(
		(n) => n.type === "table",
	);
	const sources = xml ? [...xml.getElementsByTagNameNS(W, "tbl")] : [];
	if (tables.length !== sources.length) return;
	sources.forEach((source, i) => {
		const css = tables[i].cssStyle;
		if (css?.float !== "left") return;
		const props = [...source.children].find((c) => c.localName === "tblPr");
		const place = [...(props?.children ?? [])].find(
			(c) => c.localName === "tblpPr",
		);
		const side = place?.getAttributeNS(W, "tblpXSpec");
		if (side === "right" || side === "outside") css.float = "right";
		else if (side === "center") {
			css.float = "none";
			css["margin-left"] = "auto";
			css["margin-right"] = "auto";
		}
	});
}

/** A floating picture first in its paragraph. */
function raiseFloats(paragraph: LayoutNode) {
	const floats = (node: LayoutNode) =>
		node.type === "drawing" &&
		/^(left|right)$/.test(node.cssStyle?.float ?? "");
	const raised = (paragraph.children ?? []).flatMap((run) => {
		if (run.type !== "run" || !run.children?.some(floats)) return [];
		const own = run.children.filter(floats);
		run.children = run.children.filter((c) => !floats(c));
		return [{ type: "run", children: own }];
	});
	if (raised.length)
		paragraph.children = [...raised, ...(paragraph.children ?? [])];
}

const SYMBOL_FONT = /^(symbol|wingdings( [23])?|webdings)$/i;
const PRIVATE = /[\uf020-\uf0ff]/g;
/** The symbol font a style names, if it does. */
const symbolFont = (css: Record<string, string> | undefined) =>
	css?.["font-family"]
		?.split(",")
		.map((f) => f.replace(/["']/g, "").trim())
		.find((f) => SYMBOL_FONT.test(f));

/** Bullets, ticks and signs kept as places in a symbol font, as the
 * characters they stand for. */
function readSymbols(doc: StyledDocument, roots: LayoutNode[]) {
	for (const level of doc.numberingPart?.domNumberings ?? []) {
		if (!level.levelText) continue;
		const font = symbolFont(level.rStyle);
		const bullet = !level.levelText.includes("%");
		if (font || level.levelText.match(PRIVATE))
			level.levelText = level.levelText.replace(
				font && bullet ? /./g : PRIVATE,
				(c) => bulletGlyph(c, font),
			);
		if (font && level.rStyle) level.rStyle["font-family"] = "inherit";
	}
	const visit = (node: LayoutNode, font: string | undefined) => {
		const own = symbolFont(node.cssStyle) ?? font;
		if (node.type === "symbol" && node.char) {
			const glyph = symbolGlyph(
				String.fromCharCode(node.char),
				node.font?.replace(/["']/g, ""),
			);
			if (glyph) {
				node.type = "text";
				node.text = glyph;
			}
		} else if (node.type === "text" && own && node.text)
			node.text = node.text.replace(PRIVATE, (c) => symbolGlyph(c, own) ?? c);
		for (const child of node.children ?? []) visit(child, own);
	};
	for (const root of roots) visit(root, undefined);
}

/** "Don't add space between paragraphs of the same style", which every
 * list made in Word has: written in the file's own XML as no space, which
 * the library knows. Returns whether there was any. */
export function closeUp(root: Element, styles: Document | undefined): boolean {
	const kid = (el: Element | undefined, name: string) =>
		el &&
		Array.from(el.children).find(
			(c) => c.namespaceURI === W && c.localName === name,
		);
	const val = (el: Element | undefined) => el?.getAttributeNS(W, "val");
	const says = (props: Element | undefined) => {
		const mark = kid(props, "contextualSpacing");
		return mark && !/^(0|false|off)$/.test(val(mark) ?? "");
	};
	const all = styles
		? Array.from(styles.getElementsByTagNameNS(W, "style"))
		: [];
	const byId = new Map(all.map((s) => [s.getAttributeNS(W, "styleId"), s]));
	const usual = all.find(
		(s) =>
			s.getAttributeNS(W, "type") === "paragraph" &&
			/^(1|true|on)$/.test(s.getAttributeNS(W, "default") ?? ""),
	);
	const known = new Map<Element | undefined, boolean>();
	const ofStyle = (style: Element | undefined, depth = 0): boolean => {
		if (!style || depth > 20) return false;
		const seen = known.get(style);
		if (seen !== undefined) return seen;
		const answer =
			says(kid(style, "pPr")) ??
			ofStyle(byId.get(val(kid(style, "basedOn")) ?? ""), depth + 1);
		known.set(style, answer);
		return answer;
	};
	const styleOf = (p: Element) => {
		const id = val(kid(kid(p, "pPr"), "pStyle"));
		return id ? byId.get(id) : usual;
	};
	const close = (p: Element) => says(kid(p, "pPr")) ?? ofStyle(styleOf(p));
	const none = (p: Element, side: "before" | "after") => {
		const make = (name: string) =>
			p.ownerDocument.createElementNS(W, `w:${name}`);
		let props = kid(p, "pPr");
		if (!props) {
			props = make("pPr");
			p.prepend(props);
		}
		let spacing = kid(props, "spacing");
		if (!spacing) {
			spacing = make("spacing");
			props.append(spacing);
		}
		spacing.setAttributeNS(W, `w:${side}`, "0");
	};
	let changed = false;
	for (const p of Array.from(root.getElementsByTagNameNS(W, "p"))) {
		const next = p.nextElementSibling;
		if (next?.namespaceURI !== W || next.localName !== "p") continue;
		if (styleOf(p) !== styleOf(next)) continue;
		if (close(p)) none(p, "after");
		if (close(next)) none(next, "before");
		changed ||= close(p) || close(next);
	}
	return changed;
}

/** Puts right what is known before the document is drawn. `paper` is false
 * in Reading view, which has no pages or sides to keep to. Returns the tab
 * stops for `writeTabs`. */
export function repairLayout(
	doc: StyledDocument,
	roots: LayoutNode[],
	paper: boolean,
): string[] {
	const body = doc.documentPart?.body;
	for (const style of doc.stylesPart?.styles ?? [])
		for (const { values } of style.styles ?? []) sides(values);
	const usual = doc.stylesPart?.styles?.find(
		(s) => s.isDefault && s.target === "p",
	)?.id;
	for (const root of roots)
		for (const node of walk(root)) {
			if (node.type !== "paragraph") continue;
			if (usual) node.styleName ??= usual;
			sides(node.cssStyle);
			if (paper) raiseFloats(node);
		}
	if (body) inheritHeaders(body);
	if (body && paper) {
		breakSections(body);
		floatTables(doc);
	}
	readSymbols(doc, roots);
	return takeTabs(doc, roots);
}
