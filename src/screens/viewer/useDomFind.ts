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
export function findMatches(
	root: Node,
	query: string,
	options: FindOptions = ANY_MATCH,
) {
	const ranges: Range[] = [];
	if (!query) return { ranges, limited: false };
	const walker = document.createTreeWalker(
		root,
		NodeFilter.SHOW_ELEMENT | NodeFilter.SHOW_TEXT,
		{
			acceptNode(node) {
				const parent = node.parentElement;
				if (
					parent?.localName === "details" &&
					!parent.hasAttribute("open") &&
					(node as Element).localName !== "summary"
				)
					return NodeFilter.FILTER_REJECT;
				if (node.nodeType === Node.TEXT_NODE) return NodeFilter.FILTER_ACCEPT;
				const el = node as HTMLElement;
				return el.matches(
					"script, style, noscript, template, [hidden], [aria-hidden='true']",
				) ||
					el.style?.display === "none" ||
					el.style?.visibility === "hidden"
					? NodeFilter.FILTER_REJECT
					: NodeFilter.FILTER_SKIP;
			},
		},
	);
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
			MAX_MATCHES + 1 - ranges.length,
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
		node && ranges.length <= MAX_MATCHES;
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
	const limited = ranges.length > MAX_MATCHES;
	if (limited) ranges.pop();
	return { ranges, limited };
}

export function findRanges(
	root: Node,
	query: string,
	options: FindOptions = ANY_MATCH,
): Range[] {
	return findMatches(root, query, options).ranges;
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
	const selected = useRef(0);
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
		selected.current = 0;
		let timer = 0;
		const search = () => {
			const { ranges: found, limited } = root.current
				? findMatches(root.current, state.query.trim(), options)
				: { ranges: [], limited: false };
			ranges.current = found;
			const total = ranges.current.length;
			const current = Math.min(selected.current, total - 1);
			selected.current = Math.max(0, current);
			setState((s) => ({ ...s, total, limited, current, busy: false }));
			if (total) {
				markRanges("pw-find", ranges.current, scroller.current, owner);
				show(current);
			} else clearHighlights(owner);
		};
		const schedule = () => {
			window.clearTimeout(timer);
			ranges.current = [];
			clearHighlights(owner);
			setState((s) => ({
				...s,
				current: -1,
				total: 0,
				limited: false,
				busy: !!s.query,
			}));
			timer = window.setTimeout(search, 150);
		};
		schedule();
		// Word can replace every page while the host ref remains stable.
		// Syntax highlighting and chapter folds also replace searchable text.
		const observer = new MutationObserver(schedule);
		if (root.current)
			observer.observe(root.current, {
				subtree: true,
				characterData: true,
				childList: true,
				attributeFilter: ["hidden", "aria-hidden", "open"],
			});
		return () => {
			window.clearTimeout(timer);
			observer.disconnect();
		};
	}, [open, state.query, options, root, scroller, owner, show]);

	const step = useCallback(
		(dir: 1 | -1) => {
			const total = ranges.current.length;
			if (!total) return;
			const current = (selected.current + dir + total) % total;
			selected.current = current;
			show(current);
			setState((s) => ({ ...s, current }));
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
