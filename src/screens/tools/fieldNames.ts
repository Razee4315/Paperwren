/**
 * What a form's box is called, said aloud and in messages.
 */

/** A path a form designer writes, "topmostSubform[0].Page1[0].f1_01[0]". */
const PATH = /\[\d+\]/;
/** What such a program calls a box when nobody named it. */
const UNNAMED =
	/^(?:(?:text|numeric|decimal|date|time|password|check|radio|button|drop|down|list|box|field|image|signature|table|row|cell|item|body|sub|form|page|group|choice)\s*)+[\s\d]*$/i;

/** The author's own description of a box, or its name where that reads as
 * one; "" when the file has neither. */
export function fieldLabel(name: string, described = ""): string {
	const said = described.replace(/\s+/g, " ").trim();
	if (said && (/\s/.test(said) || !PATH.test(said))) return said;
	if (!PATH.test(name)) return name;
	// The last part of the path can still be words: "TownOrCity[0]".
	const words = (name.split(".").pop() ?? "")
		.replace(/\[\d+\]/g, "")
		.replace(/(\p{Ll})(\p{Lu})/gu, "$1 $2")
		.replace(/[#_\s-]+/g, " ")
		.trim();
	return /\p{L}{3}/u.test(words) && !UNNAMED.test(words) ? words : "";
}

/** Whether pdf.js reads this on-state of a check box wrong: it compares its
 * bytes with its letters, which are the same only in ASCII. */
export const oddState = (on: string) =>
	Array.from(on).some((letter) => letter.charCodeAt(0) > 127);

/** A check box's on-state as words: pdf.js gives its bytes. */
export function stateLabel(on: string): string {
	if (!oddState(on)) return on;
	try {
		return new TextDecoder("utf-8", { fatal: true }).decode(
			Uint8Array.from(on, (letter) => letter.charCodeAt(0)),
		);
	} catch {
		return on;
	}
}
