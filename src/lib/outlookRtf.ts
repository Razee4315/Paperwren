/**
 * The rich text of an Outlook message. It is packed in a way of its own
 * ([MS-OXRTFCP]), and where the message was written as a web page, that
 * page is inside it, tag by tag ([MS-OXRTFEX]).
 */

import { binaryText, decodeChars } from "./mail";

/** A Windows code page by the name browsers know it under. */
export function codepageName(page: number): string {
	const named: Record<number, string> = {
		874: "windows-874",
		932: "shift_jis",
		936: "gb18030",
		949: "euc-kr",
		950: "big5",
		20127: "us-ascii",
		20866: "koi8-r",
		21866: "koi8-u",
		50220: "iso-2022-jp",
		51932: "euc-jp",
		54936: "gb18030",
		65001: "utf-8",
	};
	if (named[page]) return named[page];
	if (page >= 1250 && page <= 1258) return `windows-${page}`;
	if (page >= 28591 && page <= 28605) return `iso-8859-${page - 28590}`;
	return "";
}

/** What every packed text may refer back to from its first letter on. */
const START =
	"{\\rtf1\\ansi\\mac\\deff0\\deftab720{\\fonttbl;}{\\f0\\fnil \\froman \\fswiss \\fmodern \\fscript \\fdecor MS Sans SerifSymbolArialTimes New RomanCourier{\\colortbl\\red0\\green0\\blue0\r\n\\par \\pard\\plain\\f0\\fs20\\b\\i\\u\\tab\\tx";
const WINDOW = 4096;
const PACKED = 0x75465a4c;
const PLAIN = 0x414c454d;
/** Far more than any message: a few bytes can claim any length. */
const MAX_TEXT = 64 * 1024 * 1024;

/** The RTF, one character for each byte, or "" when it is neither kind. */
export function unpackRtf(bytes: Uint8Array): string {
	if (bytes.length < 16) return "";
	const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
	const length = Math.min(view.getUint32(4, true), MAX_TEXT);
	const kind = view.getUint32(8, true);
	if (kind === PLAIN) return binaryText(bytes.subarray(16, 16 + length));
	if (kind !== PACKED) return "";
	const seen = new Uint8Array(WINDOW);
	for (let i = 0; i < START.length; i++) seen[i] = START.charCodeAt(i);
	let write = START.length;
	const out = new Uint8Array(length);
	let made = 0;
	const put = (byte: number) => {
		out[made++] = byte;
		seen[write] = byte;
		write = (write + 1) % WINDOW;
	};
	let at = 16;
	while (at < bytes.length && made < length) {
		// Eight marks: a letter as it is, or a place to copy from.
		const marks = bytes[at++];
		for (let bit = 0; bit < 8 && made < length && at < bytes.length; bit++) {
			if (!(marks & (1 << bit))) {
				put(bytes[at++]);
				continue;
			}
			const ref = (bytes[at] << 8) | (bytes[at + 1] ?? 0);
			at += 2;
			const from = ref >> 4;
			if (from === write) return binaryText(out.subarray(0, made));
			for (let n = 0; n < (ref & 15) + 2 && made < length; n++)
				put(seen[(from + n) % WINDOW]);
		}
	}
	return binaryText(out.subarray(0, made));
}

/** Groups that hold something other than the message. */
const ASIDE = new Set([
	"fonttbl",
	"colortbl",
	"stylesheet",
	"info",
	"pict",
	"object",
	"header",
	"footer",
]);

/** Letters written as words. */
const LETTERS: Record<string, string> = {
	par: "\r\n",
	line: "\r\n",
	tab: "\t",
	lquote: "‘",
	rquote: "’",
	ldblquote: "“",
	rdblquote: "”",
	bullet: "•",
	endash: "–",
	emdash: "—",
	"~": "\u00a0",
	_: "\u00ad",
};

/** Font character sets, as code pages. */
const CHARSET: Record<number, number> = {
	128: 932,
	129: 949,
	134: 936,
	136: 950,
	161: 1253,
	162: 1254,
	163: 1258,
	177: 1255,
	178: 1256,
	186: 1257,
	204: 1251,
	222: 874,
	238: 1250,
};

interface State {
	/** Inside a group that is left out. */
	skip: boolean;
	/** Inside a tag of the page. */
	tag: boolean;
	/** Text that is only there for readers without the page. */
	rtfOnly: boolean;
	/** How many letters follow a \u for readers that do not know it. */
	spare: number;
	font: number;
}

/** The page an RTF holds, or null when it was not made from one. */
export function rtfToHtml(rtf: string): string | null {
	if (!/\\fromhtml1/.test(rtf.slice(0, 2000))) return null;
	const own = codepageName(Number(/\\ansicpg(\d+)/.exec(rtf)?.[1] ?? 1252));
	// Each font may say which letters it has.
	const fonts = new Map<number, string>();
	for (const m of rtf.matchAll(/\{\\f(\d+)[^{}]{0,80}?\\fcharset(\d+)/g)) {
		const page = CHARSET[Number(m[2])];
		if (page) fonts.set(Number(m[1]), codepageName(page));
	}

	const out: string[] = [];
	let codes: number[] = [];
	let state: State = {
		skip: false,
		tag: false,
		rtfOnly: false,
		spare: 1,
		font: -1,
	};
	const stack: State[] = [];
	let drop = 0;
	const flush = () => {
		if (!codes.length) return;
		out.push(decodeChars(Uint8Array.from(codes), fonts.get(state.font) ?? own));
		codes = [];
	};
	const shown = () => state.tag || (!state.skip && !state.rtfOnly);
	const write = (text: string) => {
		if (drop > 0) {
			drop--;
			return;
		}
		if (!shown()) return;
		flush();
		out.push(text);
	};

	const token =
		/\\([a-z]+)(-?\d+)? ?|\\'([0-9a-f]{2})|\\([^a-z])|([{}])|([^\\{}\r\n]+)|[\r\n]+|\\/gi;
	for (let m = token.exec(rtf); m; m = token.exec(rtf)) {
		const [, word, number, code, symbol, brace, text] = m;
		if (text !== undefined) {
			const rest = drop ? text.slice(drop) : text;
			drop = Math.max(0, drop - text.length);
			if (rest && shown()) {
				flush();
				out.push(rest);
			}
		} else if (code !== undefined) {
			if (drop > 0) drop--;
			else if (shown()) codes.push(Number.parseInt(code, 16));
		} else if (brace === "{") {
			flush();
			drop = 0;
			if (stack.length < 1000) stack.push({ ...state });
			// "{\*\htmltag64 ...}": one tag of the page, as it was. Any other
			// group of that form is for a program that knows it.
			const aside = /^\\\*\\([a-z]+)(-?\d+)? ?/i.exec(
				rtf.slice(token.lastIndex, token.lastIndex + 60),
			);
			if (aside) {
				state.tag = aside[1] === "htmltag" && !state.skip;
				state.skip = !state.tag;
				token.lastIndex += aside[0].length;
			}
		} else if (brace === "}") {
			flush();
			drop = 0;
			state = stack.pop() ?? state;
		} else if (word !== undefined) {
			if (word === "u" && number !== undefined) {
				write(String.fromCharCode(Number(number) & 0xffff));
				drop = state.spare;
			} else if (word === "uc") state.spare = Number(number ?? 1);
			else if (word === "f") {
				flush();
				state.font = Number(number ?? -1);
			} else if (word === "htmlrtf") {
				flush();
				state.rtfOnly = number !== "0";
			} else if (ASIDE.has(word)) state.skip = true;
			else if (LETTERS[word]) write(LETTERS[word]);
		} else if (symbol !== undefined) {
			if (symbol === "\\" || symbol === "{" || symbol === "}") write(symbol);
			else if (LETTERS[symbol]) write(LETTERS[symbol]);
		}
	}
	flush();
	return out.join("");
}
