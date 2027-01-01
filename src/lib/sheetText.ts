/**
 * Spreadsheets that are really text. Many banks and schools send a web
 * page, or plain columns, under the name .xls; Excel opens them, so
 * people think of them as Excel files.
 */

import { decodeText } from "./text";

/** How far to look for a table: past a page's styles and scripts. */
const LOOK = 1024 * 1024;

/** Excel 2003's own XML: text, but with typed cells as in a workbook. */
export const isXmlWorkbook = (text: string) =>
	text.slice(0, 4096).includes("urn:schemas-microsoft-com:office:spreadsheet");

const isMarkup = (text: string) => /^\s*</.test(text);

/** Whether a text file named .xls holds something to show as a sheet: a
 * web page with a table, Excel 2003's XML, or columns of text. */
export function isSheetText(bytes: Uint8Array): boolean {
	const text = decodeText(bytes.slice(0, LOOK).buffer);
	if (isMarkup(text)) return isXmlWorkbook(text) || /<table[\s>]/i.test(text);
	// A server's error message or a mail is not columns.
	if (/^\s*(?:[{[]|[\w-]+:\s)/.test(text)) return false;
	return /[\t;,]/.test(/\S.*/.exec(text)?.[0] ?? "");
}

/** The text of such a file. A page in an older encoding says which it is
 * in; Automatic goes by that before it guesses. */
export function decodeSheetText(data: ArrayBuffer, encoding = "auto"): string {
	if (encoding === "auto") {
		const head = new TextDecoder("latin1").decode(data.slice(0, 4096));
		const said = /(?:charset|encoding)\s*=\s*["']?\s*([\w-]+)/i.exec(head)?.[1];
		try {
			new TextDecoder("utf-8", { fatal: true }).decode(data);
		} catch {
			try {
				if (said && !/^utf-?8$/i.test(said)) return decodeText(data, said);
			} catch {
				// A name no browser knows.
			}
		}
	}
	return decodeText(data, encoding);
}

/** The text is a web page, not columns or Excel's XML. */
export const isPage = (text: string) => isMarkup(text) && !isXmlWorkbook(text);
