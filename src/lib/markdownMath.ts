/**
 * Maths in Markdown, written as TeX the way GitHub and most notes apps
 * read it: `$x^2$` in a line, `$$ … $$` on lines of its own. Marked
 * leaves a placeholder holding the TeX as text; `drawMaths` sets it
 * once KaTeX has loaded, which happens only for a file that has any.
 */

import { Marked, type MarkedExtension, type Tokens } from "marked";

const escapeHtml = (text: string) =>
	text.replace(
		/[&<>"]/g,
		(c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" })[c] ?? c,
	);

const placeholder = (tex: string, block: boolean) =>
	block
		? `<div class="pw-math" data-display="block">${escapeHtml(tex)}</div>\n`
		: `<span class="pw-math">${escapeHtml(tex)}</span>`;

const MAX_INLINE_MATH = 4096;
const MAX_BLOCK_MATH = 32_768;

const isSpace = (ch: string | undefined) =>
	ch === " " || ch === "\t" || ch === "\n" || ch === "\r" || ch === "\f";

/** Where the next `$$` starting a line is. Marked asks again at each
 * block, with what is left of the file: a plain search for the two
 * characters is far quicker than a pattern there. */
function nextBlock(src: string): number | undefined {
	for (let at = src.indexOf("$$"); at !== -1; at = src.indexOf("$$", at + 1))
		if (at === 0 || src[at - 1] === "\n") return at;
	return undefined;
}

/** Find the next unescaped `$` that could start inline math (`$x...`). */
function nextInline(src: string): number | undefined {
	for (let at = src.indexOf("$"); at !== -1; at = src.indexOf("$", at + 1)) {
		if (at > 0 && src[at - 1] === "\\") continue;
		const next = src[at + 1];
		if (!next || next === "$" || isSpace(next)) continue;
		return at;
	}
	return undefined;
}

const mathBlock: NonNullable<MarkedExtension["extensions"]>[number] = {
	name: "mathBlock",
	level: "block",
	start: nextBlock,
	tokenizer(src) {
		if (!src.startsWith("$$")) return undefined;
		const close = src.indexOf("$$", 2);
		if (close < 3 || close > MAX_BLOCK_MATH) return undefined;
		let end = close + 2;
		while (end < src.length && (src[end] === " " || src[end] === "\t")) end++;
		if (end < src.length) {
			if (src[end] !== "\n") return undefined;
			end++;
		}
		return {
			type: "mathBlock",
			raw: src.slice(0, end),
			text: src.slice(2, close).trim(),
		} as Tokens.Generic;
	},
	renderer: (token) => placeholder(token.text, true),
};

const mathInline: NonNullable<MarkedExtension["extensions"]>[number] = {
	name: "mathInline",
	level: "inline",
	start: nextInline,
	tokenizer(src) {
		// `$…$` counts only when the dollars hug the TeX and the closing `$`
		// is not followed by a digit or `$`. Stops at the first unescaped `$`
		// or newline so lines with many unclosed `$` scan in O(N), not O(N^2).
		if (src[0] !== "$") return undefined;
		const first = src[1];
		if (!first || first === "$" || isSpace(first)) return undefined;
		const limit = Math.min(src.length, MAX_INLINE_MATH + 2);
		for (let i = 1; i < limit; i++) {
			const ch = src[i];
			if (ch === "\n") return undefined;
			if (ch === "\\") {
				i++;
				continue;
			}
			if (ch === "$") {
				if (i === 1 || isSpace(src[i - 1])) return undefined;
				const after = src[i + 1];
				if (
					after !== undefined &&
					(after === "$" || (after >= "0" && after <= "9"))
				)
					return undefined;
				return {
					type: "mathInline",
					raw: src.slice(0, i + 1),
					text: src.slice(1, i),
				} as Tokens.Generic;
			}
		}
		return undefined;
	},
	renderer: (token) => placeholder(token.text, false),
};

export const markdownMath: MarkedExtension = {
	extensions: [mathBlock, mathInline],
};

/**
 * The reader for a file's Markdown: maths read only where the file has
 * any. Marked looks for where each extension could start at every
 * block; in a long file without a `$$`, asking the block one at all
 * would make reading it slower the longer it is.
 */
const readers = new Map<string, Marked>();
export function markdownFor(text: string): Marked {
	const kind = text.includes("$$")
		? "both"
		: text.includes("$")
			? "inline"
			: "none";
	let reader = readers.get(kind);
	if (!reader) {
		reader =
			kind === "both"
				? new Marked(markdownMath)
				: kind === "inline"
					? new Marked({ extensions: [mathInline] })
					: new Marked();
		readers.set(kind, reader);
	}
	return reader;
}

/** Draws the maths placed in `root`, loading KaTeX first. TeX it cannot
 * read is shown as it was written, in its error colour. */
export async function drawMaths(root: HTMLElement): Promise<void> {
	const spots = [...root.querySelectorAll<HTMLElement>(".pw-math")];
	if (!spots.length) return;
	const [{ default: katex }] = await Promise.all([
		import("katex"),
		import("katex/dist/katex.min.css"),
	]);
	for (const spot of spots) {
		if (!spot.isConnected || spot.dataset.drawn) continue;
		const tex = spot.textContent ?? "";
		try {
			katex.render(tex, spot, {
				displayMode: spot.dataset.display === "block",
				throwOnError: false,
				// No \href, \url or \includegraphics: a file cannot reach out.
				trust: false,
				maxExpand: 1000,
				maxSize: 50,
			});
			spot.dataset.drawn = "1";
		} catch {
			spot.textContent = tex;
		}
	}
}
