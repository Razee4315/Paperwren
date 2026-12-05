/**
 * Faces for text typed onto a page in Fill & sign: one for the whole
 * document, as the ink is. Plain is Helvetica, as before; the others
 * are handwriting faces bundled with the app (SIL Open Font License
 * 1.1, from @fontsource): Patrick Hand, Dancing Script and Caveat.
 *
 * A face is saved as real text in the PDF (selectable, searchable),
 * with only the letters used embedded. Each face's file is its Latin
 * part, so a line is written in it only when the file has every
 * letter; any other line is shown and saved as before, in Plain, or as
 * a picture of it for other scripts (which keeps right-to-left order).
 */

import caveatUrl from "@fontsource/caveat/files/caveat-latin-400-normal.woff?url";
import dancingUrl from "@fontsource/dancing-script/files/dancing-script-latin-400-normal.woff?url";
import patrickUrl from "@fontsource/patrick-hand/files/patrick-hand-latin-400-normal.woff?url";

export type Face = "plain" | "neat" | "cursive" | "quick";
export type HandFace = Exclude<Face, "plain">;

export const FACES: Face[] = ["plain", "neat", "cursive", "quick"];

/** What Plain is shown in (and what Helvetica stands for on screen). */
export const PLAIN_FAMILY = "Helvetica, Arial, sans-serif";

const FAMILY: Record<Face, string> = {
	plain: PLAIN_FAMILY,
	neat: '"Patrick Hand", cursive',
	cursive: '"Dancing Script", cursive',
	quick: '"Caveat", cursive',
};

/** The WOFF of each face, fetched only when a copy is saved in it.
 * WOFF rather than WOFF2: fontkit subsets every one of these WOFFs, and
 * Caveat's WOFF2 fails in it. */
const FILE: Record<HandFace, string> = {
	neat: patrickUrl,
	cursive: dancingUrl,
	quick: caveatUrl,
};

export const faceFamily = (face: Face) => FAMILY[face];

/** What every face's Latin file has: the letters, digits and marks of
 * Latin-1 (as Helvetica in a PDF writes them) and the typographic
 * dashes, quotes, bullet, ellipsis and euro. */
const WRITTEN =
	/^[\x20-\x7e\xa0-\xff\u2013\u2014\u2018\u2019\u201c\u201d\u2022\u2026\u20ac]*$/;
/** What a face's file lacks of those: Patrick Hand has no micro sign. */
const LACKS: Partial<Record<Face, RegExp>> = { neat: /\xb5/ };

/** Whether `face` writes the whole of `text` (Plain never: it is
 * Helvetica's, as before). */
export function handWrites(face: Face, text: string): boolean {
	return face !== "plain" && WRITTEN.test(text) && !LACKS[face]?.test(text);
}

/** The family a line is shown in: the face when it writes every letter,
 * otherwise Plain. The saved copy follows the same rule. */
export const familyFor = (face: Face, text: string) =>
	handWrites(face, text) ? FAMILY[face] : PLAIN_FAMILY;

/** A face read for saving: its bytes to embed, and its line metrics
 * (fractions of the size) to sit it on its line as the screen does. */
export interface HandFont {
	name: string;
	bytes: Uint8Array;
	ascent: number;
	descent: number;
	/** Whether the file has a glyph for every letter of `text`. */
	writes(text: string): boolean;
}

/** Read a face for saving. Nothing is kept after: a copy is saved
 * seldom, and the file is small. */
export async function loadHand(face: HandFace): Promise<HandFont> {
	const [answer, { default: fontkit }] = await Promise.all([
		fetch(FILE[face]),
		import("@cantoo/fontkit"),
	]);
	if (!answer.ok) throw new Error(`${face}: ${answer.status}`);
	const bytes = new Uint8Array(await answer.arrayBuffer());
	const font = fontkit.create(bytes);
	if (!font || !("unitsPerEm" in font)) throw new Error(`${face}: not a font`);
	return {
		name: face,
		bytes,
		ascent: font.ascent / font.unitsPerEm,
		descent: Math.abs(font.descent) / font.unitsPerEm,
		writes: (text) =>
			[...text].every((ch) => {
				const code = ch.codePointAt(0);
				return code !== undefined && font.hasGlyphForCodePoint(code);
			}),
	};
}
