/**
 * The tables of a web page as rows of text, one sheet as Excel makes of
 * it: the page from top to bottom, words between the tables on rows of
 * their own. The page is only read. Nothing in it runs or is fetched.
 */

import type { TextTable } from "./workbookModel";

/** A page can name any number of cells; the grid shows so many. */
const MAX_CELLS = 400_000;
const MAX_COLS = 500;
const SKIP = /^(SCRIPT|STYLE|TEMPLATE|NOSCRIPT|HEAD|TITLE|SELECT|SVG|OBJECT)$/i;
const BLOCK =
	/^(ADDRESS|ARTICLE|BLOCKQUOTE|CAPTION|CENTER|DD|DIV|DL|DT|FOOTER|FORM|H[1-6]|HEADER|HR|LI|MAIN|NAV|OL|P|PRE|SECTION|UL)$/;

const hidden = (el: Element) =>
	el.hasAttribute("hidden") ||
	/display\s*:\s*none/i.test(el.getAttribute("style") ?? "");

/** What an element says, a line for each break and block in it. */
function wordsIn(el: Node): string {
	let out = "";
	const walk = (node: Node) => {
		if (node.nodeType === 3) {
			out += (node.nodeValue ?? "").replace(/[ \t\r\n\f]+/g, " ");
			return;
		}
		if (node.nodeType !== 1) return;
		const name = (node as Element).tagName.toUpperCase();
		if (SKIP.test(name) || hidden(node as Element)) return;
		if (name === "BR") out += "\n";
		const block = BLOCK.test(name);
		if (block) out += "\n";
		for (const child of Array.from(node.childNodes)) walk(child);
		if (block) out += "\n";
	};
	for (const child of Array.from(el.childNodes)) walk(child);
	return out
		.replace(/\u00a0/g, " ")
		.split("\n")
		.map((line) => line.replace(/ {2,}/g, " ").trim())
		.filter(Boolean)
		.join("\n");
}

export function readHtmlTables(html: string): TextTable {
	const page = new DOMParser().parseFromString(html, "text/html");
	const rows: string[][] = [];
	const merges: TextTable["merges"] = [];
	let cells = 0;
	/** Words outside any table, gathered until a block or table ends them. */
	let loose = "";
	const flush = () => {
		const text = loose.replace(/\s+/g, " ").trim();
		loose = "";
		if (text) rows.push([text]);
	};

	const readTable = (table: HTMLTableElement) => {
		// Cells from rows above that reach down into the next ones.
		const reach: number[] = [];
		const own = merges.length;
		// A row apart from what comes before, as the page has it.
		if (rows.length && rows[rows.length - 1].length) rows.push([]);
		const caption = table.caption && wordsIn(table.caption);
		if (caption) rows.push([caption]);
		for (const tr of Array.from(table.rows)) {
			if (cells > MAX_CELLS) break;
			if (hidden(tr)) continue;
			const row: string[] = [];
			const r = rows.length;
			let c = 0;
			for (const cell of Array.from(tr.cells)) {
				while (reach[c] > r) c++;
				if (c >= MAX_COLS) break;
				if (hidden(cell)) continue;
				const wide = Math.min(Math.max(1, cell.colSpan), MAX_COLS - c);
				const tall = Math.max(1, cell.rowSpan);
				row[c] = wordsIn(cell);
				cells++;
				if (wide > 1 || tall > 1)
					merges.push({
						s: { r, c },
						e: { r: r + tall - 1, c: c + wide - 1 },
					});
				for (let i = 0; i < wide; i++) reach[c + i] = r + tall;
				c += wide;
			}
			rows.push(Array.from(row, (text) => text ?? ""));
		}
		// A cell can ask for more rows than its table has.
		for (const merge of merges.slice(own))
			merge.e.r = Math.min(merge.e.r, rows.length - 1);
	};

	const walk = (node: Node) => {
		if (cells > MAX_CELLS) return;
		if (node.nodeType === 3) {
			loose += node.nodeValue ?? "";
			return;
		}
		if (node.nodeType !== 1) return;
		const el = node as Element;
		const name = el.tagName.toUpperCase();
		if (SKIP.test(name) || hidden(el)) return;
		// A table around other tables only lays the page out.
		const table = name === "TABLE" && !el.querySelector("table");
		const block = table || BLOCK.test(name) || /^(BR|T\w+)$/.test(name);
		if (block) flush();
		if (table) readTable(el as HTMLTableElement);
		else for (const child of Array.from(el.childNodes)) walk(child);
		if (block) flush();
	};
	walk(page.body);
	flush();
	return { rows, merges };
}
