/**
 * Read one page: its own words where it has them, else the words worked
 * out from its picture. A scan that went in crooked or sideways is read
 * from a copy turned level, and its words are put back where they are on
 * the page, so a line tapped and a searchable copy still match it.
 */

import {
	DOUBTFUL,
	type OcrReader,
	type ReadLine,
	leaningLines,
	linesOfTable,
} from "@/lib/ocr";
import { READING_DPI, type ReadSource, turnedPage } from "./readSource";

export interface PageRead {
	reversed?: boolean;
	lines: ReadLine[];
	/** The page had these words of its own: nothing was worked out. */
	own: boolean;
}

/** At least this share of a page's words are sure, or it was read the
 * wrong way. The engine can read writing that runs down the page, and
 * makes little of writing that runs up it. */
const MOSTLY = 0.5;

/** The grain of an empty page comes out as scraps the engine is almost
 * never sure of: this many, with no more than this share of them sure. */
const SCRAPS = 10;
const SCRAPS_SURE = 0.05;

const wordsOf = (lines: ReadLine[]) =>
	lines.reduce((n, line) => n + line.words.length, 0);
const confidentWords = (lines: ReadLine[]) =>
	lines
		.flatMap((line) => line.words)
		.filter(
			(word) => (word.sure ?? 0) >= DOUBTFUL && /[\p{L}\p{N}]/u.test(word.text),
		).length;

/** Most lines came out taller than they are wide: the page is on its
 * side. Not for a mark or two up the margin. */
function onItsSide(lines: ReadLine[], width: number, height: number) {
	const long = lines.filter((line) => line.text.length > 3);
	const tall = long.filter((line) => line.h * height > line.w * width);
	return tall.length > long.length / 2;
}

export async function readPage(
	source: ReadSource,
	page: number,
	job: Pick<OcrReader, "read">,
	{
		live,
		onPicture,
		onProgress,
	}: {
		/** False once the reading was stopped: nothing more is worked out. */
		live: () => boolean;
		onPicture: (bytes: Uint8Array, ratio: number) => void;
		/** How far through picture `pass` (from 0) of `passes` it is. */
		onProgress: (share: number, pass: number, passes: number) => void;
	},
): Promise<PageRead | null> {
	const own = await source.ownLines(page);
	if (!live()) return null;
	if (own) return { lines: own, own: true };
	const shown = await source.picture(page, READING_DPI);
	if (!live()) return null;
	const { bytes, width, height, angle } = shown;
	onPicture(bytes, width / height);
	// Turned copies are made of this.
	const sheet = new Blob([bytes as BlobPart], { type: "image/jpeg" });
	const { reversed } = source;
	let pass = 0;
	const read = (picture: Uint8Array) => {
		const at = pass++;
		const passes = Math.max(reversed ? 2 : 1, pass);
		return job.read(picture, (share) => onProgress(share, at, passes));
	};
	/** The page read from a copy turned by `turn`, its words put back where
	 * they are on the page; null once the reading was stopped. */
	const attempt = async (turn: number) => {
		const copy = turn ? await turnedPage(sheet, turn) : shown;
		if (!live()) return null;
		// Reading hands a picture's bytes over: those of the page itself may
		// be wanted again.
		const table = await read(turn ? copy.bytes : copy.bytes.slice());
		if (!live()) return null;
		const found = linesOfTable(table, copy.width, copy.height);
		const sure = confidentWords(found);
		return {
			lines: leaningLines(found, turn, copy, shown),
			sure,
			mostly: sure > 0 && sure >= wordsOf(found) * MOSTLY,
			level: !onItsSide(found, copy.width, copy.height),
		};
	};
	type Attempt = NonNullable<Awaited<ReturnType<typeof attempt>>>;

	const tilt = angle?.tilt ?? 0;
	const side = angle?.side ?? 90;
	const first = await attempt(angle?.sideways ? side : tilt);
	if (!first) return null;
	// Sideways text in a photo can face either way: it comes as both.
	if (reversed) {
		const table = await read(new Uint8Array(await reversed.arrayBuffer()));
		if (!live()) return null;
		const flipped = linesOfTable(table, width, height);
		return confidentWords(flipped) > first.sure
			? { lines: flipped, own: false, reversed: true }
			: { lines: first.lines, own: false };
	}
	// Writing that runs down the page as it was read wants a quarter turn
	// back, and writing that runs up it, a quarter more.
	let ways: number[] = [];
	if (!first.level) {
		const back = angle?.sideways ? tilt : side - 180;
		ways = [back, back + 180];
		if (!first.mostly) ways.reverse();
	} else if (angle?.sideways && !first.mostly) ways = [side - 180, tilt];
	let best: Attempt = first;
	const worth = ({ sure, level }: Attempt) => sure * (level ? 2 : 1);
	for (const turn of ways) {
		const next = await attempt(turn);
		if (!next) return null;
		if (worth(next) > worth(best)) best = next;
		if (next.level && next.mostly) break;
	}
	const all = wordsOf(best.lines);
	// The back of a sheet has no words: it is not given any.
	const empty = all >= SCRAPS && best.sure <= all * SCRAPS_SURE;
	return { lines: empty ? [] : best.lines, own: false };
}
