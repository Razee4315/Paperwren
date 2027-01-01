/**
 * Plain text from RTF. Handles groups, ignorable destinations,
 * \uN unicode escapes (with \ucN fallback skipping), \'hh bytes in the
 * alphabet of the font they are set in (\fcharset) or of the file
 * (\ansicpg), and paragraph/line/tab control words.
 */

import { type Extracted, paragraphs } from "./model";

const SKIP_DESTINATIONS = new Set([
	"fonttbl",
	"colortbl",
	"stylesheet",
	"info",
	"pict",
	"object",
	"header",
	"footer",
	"headerl",
	"headerr",
	"footerl",
	"footerr",
	"footnote",
	"listtable",
	"listoverridetable",
	"rsidtbl",
	"generator",
	"xmlnstbl",
	"themedata",
	"colorschememapping",
	"latentstyles",
	"datastore",
	"fldinst",
]);

/** The code page each \fcharset stands for. One left out (1, "default")
 * is the file's own. A symbol font's letters (2) have none. */
const CHARSET_PAGES: Record<number, number> = {
	0: 1252,
	2: 1252,
	77: 10000,
	78: 932,
	79: 949,
	80: 936,
	81: 950,
	89: 10007,
	128: 932,
	129: 949,
	130: 949,
	134: 936,
	136: 950,
	161: 1253,
	162: 1254,
	163: 1258,
	177: 1255,
	178: 1256,
	179: 1256,
	180: 1256,
	181: 1255,
	186: 1257,
	204: 1251,
	222: 874,
	238: 1250,
};
/** What a browser calls each code page, where that is not
 * "windows-<number>". */
const PAGE_LABELS: Record<number, string> = {
	866: "ibm866",
	932: "shift_jis",
	936: "gb18030",
	949: "euc-kr",
	950: "big5",
	10000: "macintosh",
	10007: "x-mac-cyrillic",
	20866: "koi8-r",
	21866: "koi8-u",
	65001: "utf-8",
};
const decoders = new Map<number, TextDecoder>();
/** Letters of a code page; Western ones where a browser has no such page
 * (the old DOS ones), whose plain letters are the same. */
function decoderOf(page: number): TextDecoder {
	let made = decoders.get(page);
	if (!made) {
		const label =
			PAGE_LABELS[page] ??
			(page > 28590 && page < 28606
				? `iso-8859-${page - 28590}`
				: `windows-${page}`);
		try {
			made = new TextDecoder(label);
		} catch {
			made = new TextDecoder("windows-1252");
		}
		decoders.set(page, made);
	}
	return made;
}

/** `src` is the file byte for byte: one character for each. */
export function rtfToText(src: string): string {
	let out = "";
	let i = 0;
	// Per-group state: skipping, the \uc fallback count and the font.
	interface Group {
		skip: boolean;
		uc: number;
		font: number;
		table: boolean;
		gone: boolean;
	}
	const stack: Group[] = [];
	let skip = false;
	// Words taken out with Track Changes are still in the file, marked as
	// deleted. Read as they stand, "500" changed to "900" would say 500900.
	let gone = false;
	let uc = 1;
	let pendingSkip = 0; // fallback characters to drop after \uN
	// The alphabet of the file, and of each font in its table.
	let page = 1252;
	const pages = new Map<number, number>();
	let usual = 0;
	let font = -1;
	let table = false; // in the font table, where \f names the one described
	let described = 0;
	// Plain letters wait here with the \'hh ones: the second half of a
	// Chinese or Japanese letter may be written as either.
	const bytes: number[] = [];
	const flushBytes = () => {
		if (bytes.length) {
			if (!skip && !gone)
				out += decoderOf(pages.get(font < 0 ? usual : font) ?? page).decode(
					new Uint8Array(bytes),
				);
			bytes.length = 0;
		}
	};
	const emit = (text: string) => {
		flushBytes();
		if (!skip && !gone) out += text;
	};

	while (i < src.length) {
		const ch = src[i];
		if (ch === "{") {
			flushBytes();
			pendingSkip = 0;
			stack.push({ skip, uc, font, table, gone });
			i++;
			// {\* ...} is an ignorable destination.
			if (src.startsWith("\\*", i)) skip = true;
			continue;
		}
		if (ch === "}") {
			flushBytes();
			pendingSkip = 0;
			const prev = stack.pop();
			if (prev) ({ skip, uc, font, table, gone } = prev);
			i++;
			continue;
		}
		if (ch === "\\") {
			const next = src[i + 1];
			if (next === "'") {
				const hex = Number.parseInt(src.slice(i + 2, i + 4), 16);
				i += 4;
				if (pendingSkip > 0) {
					pendingSkip--;
					continue;
				}
				if (!skip && !Number.isNaN(hex)) bytes.push(hex);
				continue;
			}
			if (next === "\\" || next === "{" || next === "}") {
				emit(next);
				i += 2;
				continue;
			}
			if (next === "~") {
				emit(" ");
				i += 2;
				continue;
			}
			if (next === "\n" || next === "\r") {
				emit("\n");
				i += 2;
				continue;
			}
			const m = /^([a-zA-Z]+)(-?\d+)? ?/.exec(src.slice(i + 1, i + 40));
			if (!m) {
				i += 2;
				continue;
			}
			i += 1 + m[0].length;
			const word = m[1];
			const arg = m[2] === undefined ? undefined : Number(m[2]);
			if (SKIP_DESTINATIONS.has(word)) {
				flushBytes();
				skip = true;
				table = word === "fonttbl";
			} else if (word === "bin") {
				// A picture's own bytes, which may look like anything.
				i += Math.max(0, arg ?? 0);
			} else if (table) {
				if (word === "f") described = arg ?? 0;
				else if (word === "cpg" && arg) pages.set(described, arg);
				else if (word === "fcharset") {
					const named = CHARSET_PAGES[arg ?? 0];
					if (named) pages.set(described, named);
				}
			} else if (word === "ansicpg") {
				if (arg) page = arg;
			} else if (word === "mac") {
				page = 10000;
			} else if (word === "deff") {
				usual = arg ?? 0;
			} else if (word === "f" && arg !== undefined) {
				flushBytes();
				font = arg;
			} else if (word === "deleted") {
				flushBytes();
				gone = arg !== 0;
			} else if (word === "plain") {
				flushBytes();
				font = -1;
				gone = false;
			} else if (
				word === "par" ||
				word === "line" ||
				word === "sect" ||
				word === "page"
			) {
				emit("\n");
			} else if (word === "tab" || word === "cell") {
				emit("\t");
			} else if (word === "row") {
				emit("\n");
			} else if (word === "uc" && arg !== undefined) {
				uc = arg;
			} else if (word === "u" && arg !== undefined) {
				emit(String.fromCharCode(arg < 0 ? arg + 65536 : arg));
				pendingSkip = uc;
			} else if (word === "emdash") emit("—");
			else if (word === "endash") emit("–");
			else if (word === "bullet") emit("•");
			else if (word === "lquote") emit("‘");
			else if (word === "rquote") emit("’");
			else if (word === "ldblquote") emit("“");
			else if (word === "rdblquote") emit("”");
			else if (word === "zwj") emit("\u200d");
			else if (word === "zwnj") emit("\u200c");
			else if (word === "ltrmark") emit("\u200e");
			else if (word === "rtlmark") emit("\u200f");
			continue;
		}
		if (ch === "\r" || ch === "\n") {
			i++;
			continue;
		}
		if (pendingSkip > 0) {
			pendingSkip--;
			i++;
			continue;
		}
		const code = src.charCodeAt(i);
		if (code > 0xff) emit(ch);
		else if (!skip) bytes.push(code);
		i++;
	}
	flushBytes();
	return out.replace(/\t\n/g, "\n");
}

export function extractRtf(bytes: Uint8Array): Extracted {
	// (A browser's "latin1" is Windows-1252, which changes some bytes.)
	const parts: string[] = [];
	for (let i = 0; i < bytes.length; i += 0x8000)
		parts.push(String.fromCharCode(...bytes.subarray(i, i + 0x8000)));
	const src = parts.join("");
	return {
		kind: "document",
		blocks: paragraphs(rtfToText(src)),
		// (Words put in, or taken out, with Track Changes.)
		...(/\\(?:deleted|revised)(?![a-z0-9])/.test(src) ? { changed: true } : {}),
	};
}
