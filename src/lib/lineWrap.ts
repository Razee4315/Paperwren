/**
 * Text typed on a page, broken into the lines that fit it. A line of
 * text used to be as long as what was typed, and what ran past the
 * page's edge was in the saved copy and could not be seen or printed.
 */

/** Greedy lines of `text`, none wider than `room` by `measure`. A word
 * wider than a line on its own is broken where the line is full. */
export function wrapLine(
	text: string,
	room: number,
	measure: (text: string) => number,
): string[] {
	if (measure(text) <= room) return [text];
	const out: string[] = [];
	let line = "";
	for (const word of text.match(/\S*\s+|\S+/g) ?? []) {
		// The space a line ends with takes no room.
		if (line && measure((line + word).trimEnd()) > room) {
			out.push(line.trimEnd());
			line = "";
		}
		line += word;
		while (measure(line.trimEnd()) > room) {
			const letters = [...line.trimEnd()];
			if (letters.length < 2) break;
			let fit = letters.length - 1;
			while (fit > 1 && measure(letters.slice(0, fit).join("")) > room) fit--;
			const head = letters.slice(0, fit).join("");
			out.push(head);
			line = line.slice(head.length);
		}
	}
	if (line.trim() || !out.length) out.push(line.trimEnd());
	return out;
}

export interface TextPlace {
	x: number;
	y: number;
	w: number;
	h: number;
	lines: string[];
}

/** The clear strip kept at the page's edge. */
const EDGE = 0.02;
/** Text begun close to the edge moves in rather than being written as a
 * column of single words. */
const LEAST_ROOM = 0.4;

/** Where text typed at (x, y) goes, all of it on the page. Everything is
 * in shares of the page, `tall` being one line's height and `measure` a
 * text's width. */
export function placeText(
	text: string,
	at: { x: number; y: number },
	tall: number,
	least: number,
	measure: (text: string) => number,
): TextPlace {
	const full = measure(text);
	let x = at.x;
	// Short enough to end before the edge itself: left where it was put.
	if (full > 1 - x) {
		const wanted = Math.min(full, LEAST_ROOM);
		if (1 - EDGE - x < wanted) x = Math.max(0, 1 - EDGE - wanted);
	}
	const room = full <= 1 - x ? 1 - x : 1 - EDGE - x;
	let lines = wrapLine(text, room, measure);
	// Too long for what is right of where it was begun: it takes the whole
	// width before it runs off the foot.
	if (tall * lines.length > 1 && x > EDGE) {
		x = EDGE;
		lines = wrapLine(text, 1 - 2 * EDGE, measure);
	}
	const w = Math.min(
		1 - x,
		Math.max(least, ...lines.map((line) => measure(line))),
	);
	const h = tall * lines.length;
	return { x, y: Math.max(0, Math.min(at.y, 1 - h)), w, h, lines };
}
