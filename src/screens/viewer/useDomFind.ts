import { ANY_MATCH, type FindOptions, matchesIn } from "@/lib/find";
import { markRanges, unmarkRanges } from "@/lib/markRanges";
import {
	type RefObject,
	useCallback,
	useEffect,
	useId,
	useRef,
	useState,
} from "react";
import type { FindState } from "./Shell";
import { isPaged, reveal } from "./paged";

const MAX_MATCHES = 2000;

function clearHighlights(owner: string) {
	unmarkRanges("pw-find", owner);
	unmarkRanges("pw-find-active", owner);
}

/** Elements that end a line of text: a match never runs across one. */
const BLOCKS = new Set([
	"P",
	"DIV",
	"LI",
	"TD",
	"TH",
	"TR",
	"H1",
	"H2",
	"H3",
	"H4",
	"H5",
	"H6",
	"PRE",
	"BLOCKQUOTE",
	"SECTION",
	"ARTICLE",
	"TABLE",
	"UL",
	"OL",
]);

function blockOf(node: Node, root: Node): Node {
	for (let el = node.parentNode; el && el !== root; el = el.parentNode)
		if (BLOCKS.has((el as Element).tagName)) return el;
	return root;
}

/**
 * Search over the text under `root` (lib/find.ts says what matches). A
 * document splits its words across formatting runs ("Qua" + "rterly"),
 * so each block's text nodes are searched as one string and a match may
 * start in one node and end in another.
 */
export function findRanges(
	root: Node,
	query: string,
	options: FindOptions = ANY_MATCH,
): Range[] {
	if (!query) return [];
	const ranges: Range[] = [];
	const walker = document.createTreeWalker(root, NodeFilter.SHOW_TEXT);
	// The text nodes of the block being read, and where each starts in
	// their joined text.
	let nodes: Node[] = [];
	let starts: number[] = [];
	let text = "";
	let block: Node | null = null;

	/** The node holding the character at `offset` (for an end offset,
	 * the one holding the character before it). */
	const nodeAt = (offset: number, end: boolean) => {
		let lo = 0;
		let hi = nodes.length - 1;
		while (lo < hi) {
			const mid = (lo + hi + 1) >> 1;
			if (end ? starts[mid] < offset : starts[mid] <= offset) lo = mid;
			else hi = mid - 1;
		}
		return lo;
	};
	const flush = () => {
		for (const at of matchesIn(
			text,
			query,
			options,
			MAX_MATCHES - ranges.length,
		)) {
			const from = nodeAt(at, false);
			const to = nodeAt(at + query.length, true);
			const r = document.createRange();
			r.setStart(nodes[from], at - starts[from]);
			r.setEnd(nodes[to], at + query.length - starts[to]);
			ranges.push(r);
		}
		nodes = [];
		starts = [];
		text = "";
	};

	for (
		let node = walker.nextNode();
		node && ranges.length < MAX_MATCHES;
		node = walker.nextNode()
	) {
		const value = node.nodeValue ?? "";
		if (!value) continue;
		const owner = blockOf(node, root);
		if (owner !== block) {
			flush();
			block = owner;
		}
		nodes.push(node);
		starts.push(text.length);
		text += value;
	}
	flush();
	return ranges;
}

/**
 * Find-in-page for DOM-rendered documents (Word, slides, text):
 * matches are marked by lib/markRanges.ts (the CSS Custom Highlight
 * API, or boxes laid over the text), so the document's DOM is never
 * mutated.
 */
export function useDomFind(
	root: RefObject<HTMLElement | null>,
	scroller: RefObject<HTMLElement | null>,
) {
	const owner = useId();
	const [open, setOpen] = useState(false);
	const [state, setState] = useState<FindState>({
		query: "",
		total: 0,
		current: -1,
	});
	const ranges = useRef<Range[]>([]);
	const [options, setOptions] = useState<FindOptions>(ANY_MATCH);

	const show = useCallback(
		(index: number) => {
			const r = ranges.current[index];
			const box = scroller.current;
			if (r) markRanges("pw-find-active", [r], box, owner);
			else unmarkRanges("pw-find-active", owner);
			if (r && box) {
				const rect = r.getBoundingClientRect();
				const view = box.getBoundingClientRect();
				if (isPaged(box)) reveal(box, rect);
				else {
					if (rect.top < view.top + 40 || rect.bottom > view.bottom - 40) {
						box.scrollTop += rect.top - view.top - view.height / 3;
					}
					if (rect.left < view.left || rect.right > view.right) {
						box.scrollLeft += rect.left - view.left - view.width / 3;
					}
				}
			}
		},
		[scroller, owner],
	);

	useEffect(() => {
		if (!open) return;
		const t = window.setTimeout(() => {
			ranges.current = root.current
				? findRanges(root.current, state.query.trim(), options)
				: [];
			const total = ranges.current.length;
			setState((s) => ({ ...s, total, current: total ? 0 : -1 }));
			if (total) {
				markRanges("pw-find", ranges.current, scroller.current, owner);
				show(0);
			} else clearHighlights(owner);
		}, 150);
		return () => window.clearTimeout(t);
	}, [open, state.query, options, root, scroller, owner, show]);

	const step = useCallback(
		(dir: 1 | -1) => {
			setState((s) => {
				if (!s.total) return s;
				const current = (s.current + dir + s.total) % s.total;
				show(current);
				return { ...s, current };
			});
		},
		[show],
	);

	const close = useCallback(() => {
		setOpen(false);
		ranges.current = [];
		clearHighlights(owner);
		setState({ query: "", total: 0, current: -1 });
	}, [owner]);

	useEffect(() => () => clearHighlights(owner), [owner]);

	return {
		open,
		/** Open the find bar, at a text when given one. */
		start: (query?: string) => {
			if (typeof query === "string" && query)
				setState((s) => ({ ...s, query }));
			setOpen(true);
		},
		close,
		state,
		setQuery: (query: string) => setState((s) => ({ ...s, query })),
		step,
		/** Match case, whole words. */
		options,
		setOptions,
	};
}
