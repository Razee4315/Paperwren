import { guessEncoding, utf16WithoutMark } from "./textEncoding";

/** The encodings a reader can pick for a text file the app misreads. */
export const ENCODINGS = [
	"auto",
	"utf-8",
	"utf-16le",
	"utf-16be",
	"windows-1252",
	"windows-1251",
	"windows-1256",
	"shift-jis",
	"gb18030",
	"big5",
	"euc-kr",
];

/** Decode text bytes: BOM-aware UTF-16/UTF-8, UTF-16 without one, then
 * strict UTF-8, then the older encoding the bytes point to, or
 * Windows-1252 (the usual one of older .txt/.csv files). */
export function decodeText(buffer: ArrayBuffer, encoding = "auto"): string {
	const bytes = new Uint8Array(buffer);
	if (encoding !== "auto") return new TextDecoder(encoding).decode(bytes);
	if (bytes[0] === 0xff && bytes[1] === 0xfe)
		return new TextDecoder("utf-16le").decode(bytes.subarray(2));
	if (bytes[0] === 0xfe && bytes[1] === 0xff)
		return new TextDecoder("utf-16be").decode(bytes.subarray(2));
	if (bytes[0] === 0xef && bytes[1] === 0xbb && bytes[2] === 0xbf)
		return new TextDecoder().decode(bytes.subarray(3));
	const utf16 = utf16WithoutMark(bytes);
	if (utf16) return new TextDecoder(utf16).decode(bytes);
	try {
		return new TextDecoder("utf-8", { fatal: true }).decode(bytes);
	} catch {
		return new TextDecoder(guessEncoding(bytes)).decode(bytes);
	}
}
