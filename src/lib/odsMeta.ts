/**
 * What SheetJS leaves out of an OpenDocument spreadsheet: whether it is
 * locked with a password, the sheet it was saved on, and which of its
 * date formats follow the reader.
 */

import { guardedUnzip } from "./safeZip";
import { decodeXml } from "./sheetStyles";

export interface OdsMeta {
	locked: boolean;
	activeSheet?: string;
	/** Number formats, as SheetJS writes them, that are "the system's
	 * date": the file marks them so, and keeps only how its author's
	 * computer showed it. */
	systemDates: Set<string>;
}

/** Past this the cells' XML is not unpacked a second time for its first
 * few lines: the dates then show as the file has them. */
const MAX_CONTENT = 24 * 1024 * 1024;

const attr = (tag: string, name: string) =>
	new RegExp(`\\s${name}="([^"]*)"`).exec(tag)?.[1];

/** The dates of `xml` that follow the reader, less those that do not but
 * look the same. */
function systemDates(xml: string): Set<string> {
	const auto = new Set<string>();
	const own = new Set<string>();
	const styles = /<number:date-style\b([^>]*)>([\s\S]*?)<\/number:date-style>/g;
	for (const [, head, body] of xml.matchAll(styles)) {
		let format = "";
		// The same words SheetJS makes of the same parts, its defaults too.
		for (const [, part, tag, text] of body.matchAll(
			/<number:([\w-]+)\b([^>]*?)\/?>(?:([^<]*)<\/number:text>)?/g,
		)) {
			const long = attr(tag, "number:style") === "long";
			const short = attr(tag, "number:style") === "short";
			if (part === "day") format += short ? "d" : "dd";
			else if (part === "month")
				format +=
					(attr(tag, "number:textual") === "true" ? "mm" : "") +
					(long ? "mm" : "m");
			else if (part === "year") format += long ? "yyyy" : "yy";
			else if (part === "hours") format += short ? "h" : "hh";
			else if (part === "minutes") format += short ? "m" : "mm";
			else if (part === "seconds") format += short ? "s" : "ss";
			else if (part === "am-pm") format += "AM/PM";
			else if (part === "text") format += `"${text ?? ""}"`;
			// (A weekday, an era: a long date, which reads one way only.)
			else format = "?";
			if (format[0] === "?") break;
		}
		const follows =
			/\bnumber:automatic-order="true"/.test(head) &&
			!/\bnumber:language=/.test(head) &&
			/y/.test(format) &&
			!/mmm|\?/.test(format);
		(follows ? auto : own).add(format);
	}
	for (const format of own) auto.delete(format);
	return auto;
}

/** Null for a package that is not an OpenDocument one. */
export function readOdsMeta(bytes: Uint8Array): OdsMeta | null {
	try {
		const files = guardedUnzip(bytes, {
			filter: (f) =>
				f.name === "META-INF/manifest.xml" ||
				f.name === "settings.xml" ||
				f.name === "styles.xml" ||
				(f.name === "content.xml" && f.originalSize <= MAX_CONTENT),
		});
		const text = (name: string) =>
			files[name] ? new TextDecoder().decode(files[name]) : "";
		const manifest = text("META-INF/manifest.xml");
		if (!manifest) return null;
		const locked = /<(?:\w+:)?encryption-data\b/.test(manifest);
		if (locked) return { locked, systemDates: new Set() };
		const content = text("content.xml");
		const active = /config:name="ActiveTable"[^>]*>([^<]*)</.exec(
			text("settings.xml"),
		)?.[1];
		return {
			locked,
			activeSheet: active && decodeXml(active),
			systemDates: systemDates(
				text("styles.xml") +
					// The formats come before the cells.
					content.slice(0, content.indexOf("<office:body") + 1),
			),
		};
	} catch {
		return null;
	}
}
