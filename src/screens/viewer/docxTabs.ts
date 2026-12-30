/**
 * Tab stops in a Word document.
 *
 * docx-preview can set them, but measures the page as the screen shows it
 * and writes the answer as if it were at full size. A page fitted to a
 * phone is at about half, so what a tab lines up (a header's right end,
 * "Name / Date", a contents list, a signature line) landed well short of
 * its place; a hanging indent sent it the other way. Here each paragraph
 * says how large it is drawn, and the tab is measured by that.
 *
 * The stops are written on the paragraph as it is drawn (`data-stops`),
 * so a copy made for printing can set its own.
 */

/** left, centre, right, decimal */
type Kind = "l" | "c" | "r" | "d";
export interface Stop {
	/** From the text margin, in points. */
	at: number;
	kind: Kind;
	/** The line drawn along the tab: dots, dashes or a rule. */
	leader?: "." | "-" | "_";
}
/** A stop as docx-preview reads it. */
export interface ParsedStop {
	position?: string | null;
	leader?: string | null;
	style?: string | null;
}

export const TAB_CLASS = "pw-tab";
const DEFAULT_SIZE = 36;
/** What a tab with no stop left on its line moves by. */
const LEAST = 6;

const KINDS: Record<string, Kind> = {
	center: "c",
	right: "r",
	end: "r",
	decimal: "d",
};
const LEADERS: Record<string, Stop["leader"]> = {
	dot: ".",
	middleDot: ".",
	hyphen: "-",
	underscore: "_",
	heavy: "_",
};

/** A paragraph's own stops with those of its style, without the ones it
 * clears. (A bar is a line drawn down the page, not a stop.) */
export function mergeStops(
	style: ParsedStop[] | undefined,
	own: ParsedStop[] | undefined,
): Stop[] {
	const stops = new Map<number, Stop>();
	for (const tab of [...(style ?? []), ...(own ?? [])]) {
		const at = Number.parseFloat(tab.position ?? "");
		if (!Number.isFinite(at)) continue;
		if (tab.style === "clear") stops.delete(at);
		else if (tab.style !== "bar")
			stops.set(at, {
				at,
				kind: KINDS[tab.style ?? ""] ?? "l",
				leader: LEADERS[tab.leader ?? ""],
			});
	}
	return [...stops.values()].sort((a, b) => a.at - b.at);
}

export const writeStops = (stops: Stop[], size: number) =>
	[
		size > 0 ? size : DEFAULT_SIZE,
		...stops.map((s) => `${s.at}${s.kind}${s.leader ?? ""}`),
	].join(" ");

export function readStops(text: string): { size: number; stops: Stop[] } {
	const [size, ...rest] = text.split(" ");
	return {
		size: Number(size) || DEFAULT_SIZE,
		stops: rest.flatMap((part) => {
			const m = /^(-?[\d.]+)([lcrd])([.\-_])?$/.exec(part);
			return m
				? [
						{
							at: Number(m[1]),
							kind: m[2] as Kind,
							leader: m[3] as Stop["leader"],
						},
					]
				: [];
		}),
	};
}

/** Where a tab that starts at `from` leads, and how wide that makes it.
 * All in points from the text margin.
 * - `indent`: where the lines after the first start. Word counts a
 *   hanging indent as a stop.
 * - `edge`: the end of the line. A stop past it (a header set for wider
 *   paper, any page in Reading view) lines up there instead.
 * - `after`: the width of what follows, up to the next tab; for a decimal
 *   stop, up to its point.
 * - `rest`: the room the tabs and words after that need on the same line.
 * - `squeeze`: Reading view. A stop made for paper gives way to what
 *   follows it, if that keeps the line whole. */
export function tabWidth(tab: {
	from: number;
	stops: Stop[];
	size: number;
	indent?: number;
	edge: number;
	after: number;
	rest?: number;
	squeeze?: boolean;
}): { width: number; leader?: Stop["leader"] } {
	const { from, size, edge, rest = 0 } = tab;
	const furthest = Math.max(0, ...tab.stops.map((s) => s.at));
	const shrink = tab.squeeze && furthest > edge ? edge / furthest : 1;
	const own: Stop[] = tab.stops.map((s) => ({ ...s, at: s.at * shrink }));
	if (tab.indent !== undefined && !own.some((s) => s.at === tab.indent))
		own.push({ at: tab.indent, kind: "l" });
	own.sort((a, b) => a.at - b.at);
	const last = own.length ? own[own.length - 1].at : 0;
	const stop: Stop = own.find((s) => s.at > from + 1) ?? {
		// Past the ones it names, every half inch (or what the file says).
		at: (Math.floor((Math.max(from, last) + 0.5) / size) + 1) * size,
		kind: "l",
	};
	/** As far as a tab can go with all that follows still on its line. */
	const room = edge - tab.after - rest;
	if (stop.kind === "l") {
		const gives = tab.squeeze && stop.at > room && room > from + LEAST / 2;
		return {
			width: gives
				? room - from
				: stop.at >= edge
					? LEAST
					: Math.max(1, stop.at - from),
			leader: stop.leader,
		};
	}
	const before = stop.kind === "c" ? tab.after / 2 : tab.after;
	return {
		width: Math.max(LEAST / 2, Math.min(stop.at - before, room) - from),
		leader: stop.leader,
	};
}

/** The width in screen pixels of what follows a tab, up to the next one
 * or the end of its line. (The paragraph is drawn on one line as this is
 * read, or words already on two would look as if they had no room.) */
function widthAfter(
	p: HTMLElement,
	mark: HTMLElement,
	next: Element | undefined,
	decimal: boolean,
): number {
	const range = document.createRange();
	range.setStartAfter(mark);
	if (next) range.setEndBefore(next);
	else range.setEndAfter(p.lastChild ?? p);
	if (decimal) {
		const walker = document.createTreeWalker(p, NodeFilter.SHOW_TEXT);
		for (let at = walker.nextNode(); at; at = walker.nextNode()) {
			if (!range.intersectsNode(at)) continue;
			const point = (at.nodeValue ?? "").search(/[.,]\d/);
			if (point < 0) continue;
			range.setEnd(at, point);
			break;
		}
	}
	return range.getBoundingClientRect().width;
}

const UNDERLINE = { ".": "dotted", "-": "dashed", _: "solid" };

/** Set every tab under `root` that has a size on screen. Can be called
 * again whenever the text's width, its fonts or the zoom change (letters
 * are a little wider or narrower at each zoom). */
export function layTabs(root: ParentNode) {
	// The words after a list's number start where its other lines do.
	const items = [...root.querySelectorAll<HTMLElement>("p[data-item]")];
	const hangs = items.map((p) =>
		Number.parseFloat(getComputedStyle(p).textIndent),
	);
	items.forEach((p, i) => {
		if (hangs[i] < 0) p.style.setProperty("--pw-hang", `${-hangs[i]}px`);
	});
	const lines: Array<{
		p: HTMLElement;
		marks: HTMLElement[];
		size: number;
		stops: Stop[];
		/** What follows each tab, and up to the point in it, on screen. */
		after: number[];
		toPoint: number[];
		/** Whether another tab follows on the same line. */
		goesOn: boolean[];
	}> = [];
	for (const p of root.querySelectorAll<HTMLElement>("p[data-stops]")) {
		if (!p.offsetWidth) continue;
		const marks = [...p.querySelectorAll<HTMLElement>(`.${TAB_CLASS}`)].filter(
			// (A text box in the paragraph has paragraphs of its own.)
			(mark) => mark.closest("p") === p,
		);
		if (marks.length)
			lines.push({
				p,
				marks,
				...readStops(p.dataset.stops ?? ""),
				after: [],
				toPoint: [],
				goesOn: [],
			});
	}
	for (const { p, marks } of lines) {
		p.dataset.oneLine = "";
		for (const mark of marks) mark.style.wordSpacing = "";
	}
	for (const line of lines) {
		const { p, marks } = line;
		const ends = [...p.querySelectorAll(`.${TAB_CLASS}, br`)];
		const decimal = line.stops.some((s) => s.kind === "d");
		marks.forEach((mark, n) => {
			const next = ends[ends.indexOf(mark) + 1];
			line.after[n] = widthAfter(p, mark, next, false);
			line.toPoint[n] = decimal
				? widthAfter(p, mark, next, true)
				: line.after[n];
			line.goesOn[n] = !!next && next === marks[n + 1];
		});
	}
	for (const { p } of lines) delete p.dataset.oneLine;
	// All the first tabs, then all the second: where one starts hangs on the
	// ones before it, and measuring in turns would lay the page out for each.
	const most = Math.max(0, ...lines.map((l) => l.marks.length));
	for (let n = 0; n < most; n++) {
		const widths = lines.map((line) => {
			const { p, marks, size, stops, after, toPoint, goesOn } = line;
			const mark = marks[n];
			if (!mark) return null;
			const box = p.getBoundingClientRect();
			const at = mark.getBoundingClientRect();
			const look = getComputedStyle(p);
			const rtl = look.direction === "rtl";
			// Points to one screen pixel, at the size it is drawn.
			const pt = (0.75 * p.offsetWidth) / (box.width || 1);
			const start =
				0.75 *
				(Number.parseFloat(rtl ? look.marginRight : look.marginLeft) || 0);
			const from =
				start + pt * (rtl ? box.right - at.right : at.left - box.left);
			// A little more than it measures: letters and gaps are rounded
			// to the screen's pixels, and it must not wrap for that.
			// Two tabs in a row have nothing between them.
			const wide = (px: number) => (px > 0 ? pt * (px * 1.005 + 1) : 0);
			let rest = 0;
			for (let k = n; goesOn[k]; k++) rest += wide(after[k + 1]) + LEAST / 2;
			const point = stops.find((s) => s.at > from + 1)?.kind === "d";
			const { width, leader } = tabWidth({
				from,
				stops,
				size,
				indent:
					Number.parseFloat(look.textIndent) < 0 && from < start
						? start
						: undefined,
				edge: start + pt * box.width,
				after: wide((point ? toPoint : after)[n]),
				rest,
				squeeze: !!p.closest(".pw-reading"),
			});
			return { spacing: (width - pt * at.width) / 0.75, leader };
		});
		lines.forEach(({ marks }, i) => {
			const set = widths[i];
			if (!set) return;
			const { style } = marks[n];
			style.wordSpacing = `${set.spacing.toFixed(2)}px`;
			if (set.leader) {
				style.textDecorationLine = "underline";
				style.textDecorationStyle = UNDERLINE[set.leader];
			}
		});
	}
}
