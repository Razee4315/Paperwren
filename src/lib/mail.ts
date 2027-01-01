/**
 * Emails as they were sent (.eml), and web pages saved with their pictures
 * in one file (.mht): both are MIME, parts within parts.
 *
 * The file is kept as its bytes, with one character of `text` for each, so
 * a place in one is the same place in the other. Parts are only looked up;
 * what is in one is decoded when it is shown or opened.
 */

import { decodeText } from "./text";

/** Someone in From, To or Cc. */
export interface Person {
	name: string;
	address: string;
}

/** A file attached to an email. */
export interface MailFile {
	name: string;
	/** Its media type, in lower case. */
	type: string;
	size: number;
	read(): Uint8Array;
}

export interface Picture {
	type: string;
	bytes: Uint8Array;
}

export interface Mail {
	subject: string;
	from: Person[];
	to: Person[];
	cc: Person[];
	date: Date | null;
	/** The message as a web page, and as plain text. */
	html: string;
	text: string;
	files: MailFile[];
	/** The picture a part of the message points at ("cid:..."). */
	picture(ref: string): Picture | undefined;
	/** It is encrypted: only who it is for can read it. */
	locked: boolean;
}

/** Parts inside parts: far deeper than any real email. */
const MAX_DEPTH = 20;
const MAX_PARTS = 2000;
/** Longer than a header with a few hundred names in it. */
const MAX_HEADER = 64 * 1024;

// ---------- characters ----------

/** One character for each byte. (Not a TextDecoder: "latin1" means
 * Windows-1252 there, which moves some of them.) */
export function binaryText(bytes: Uint8Array): string {
	const pieces: string[] = [];
	for (let at = 0; at < bytes.length; at += 0x8000)
		pieces.push(String.fromCharCode(...bytes.subarray(at, at + 0x8000)));
	return pieces.join("");
}

const toBytes = (text: string) =>
	Uint8Array.from(text, (c) => c.charCodeAt(0) & 0xff);

/** Bytes as text, in the encoding they are said to be in. Plain letters
 * that turn out not to be plain, and names no browser knows, are guessed
 * at as in any text file. */
export function decodeChars(bytes: Uint8Array, charset = ""): string {
	const name = charset.trim().toLowerCase();
	const buffer = bytes.slice().buffer as ArrayBuffer;
	if (!name || /^(us-)?ascii$|^(unknown|default|x-unknown)/.test(name))
		return decodeText(buffer);
	try {
		if (/^utf-?8$/.test(name)) return decodeText(buffer);
		return new TextDecoder(name).decode(bytes);
	} catch {
		return decodeText(buffer);
	}
}

function decodeBase64(text: string): Uint8Array {
	const clean = text.replace(/[^A-Za-z0-9+/]/g, "");
	// One letter left over says nothing: the end was cut off.
	const whole = clean.length % 4 === 1 ? clean.slice(0, -1) : clean;
	return toBytes(atob(whole));
}

function decodeQuoted(text: string): Uint8Array {
	return toBytes(
		text
			.replace(/[ \t]+(?=\r?\n|$)/g, "")
			.replace(/=\r?\n/g, "")
			.replace(/=([0-9a-f]{2})/gi, (_, hex: string) =>
				String.fromCharCode(Number.parseInt(hex, 16)),
			),
	);
}

// ---------- headers ----------

const WORD = /=\?([^?\s]+)\?([bq])\?([^?]*)\?=/gi;

/** A header's words: "=?utf-8?B?...?=" decoded (RFC 2047). Two in a row
 * are one run of letters, which may be split in the middle of one. */
export function decodeWords(raw: string): string {
	let out = "";
	let last = 0;
	let run: { charset: string; bytes: Uint8Array[] } | null = null;
	const end = () => {
		if (!run) return;
		const size = run.bytes.reduce((n, b) => n + b.length, 0);
		const joined = new Uint8Array(size);
		let at = 0;
		for (const bytes of run.bytes) {
			joined.set(bytes, at);
			at += bytes.length;
		}
		out += decodeChars(joined, run.charset);
		run = null;
	};
	for (const match of raw.matchAll(WORD)) {
		const between = raw.slice(last, match.index);
		// (A language may follow the encoding: "utf-8*en".)
		const charset = match[1].split("*")[0].toLowerCase();
		if (between.trim() || (!run && between)) {
			end();
			out += decodeChars(toBytes(between));
		}
		if (run && run.charset !== charset) end();
		run ??= { charset, bytes: [] };
		try {
			run.bytes.push(
				match[2].toLowerCase() === "b"
					? decodeBase64(match[3])
					: decodeQuoted(match[3].replace(/_/g, "=20")),
			);
		} catch {
			// Not what it says it is: nothing to show of it.
		}
		last = match.index + match[0].length;
	}
	end();
	return out + decodeChars(toBytes(raw.slice(last)));
}

interface Value {
	/** The first word, in lower case ("text/html", "attachment"). */
	main: string;
	params: Record<string, string>;
}

/** "attachment; filename=a.pdf", with a long or foreign name put together
 * again from its pieces ("filename*0*=utf-8''...", RFC 2231). */
export function parseValue(raw: string): Value {
	const params: Record<string, string> = {};
	const pieces = new Map<
		string,
		Array<{ n: number; coded: boolean; v: string }>
	>();
	const main = raw.split(";", 1)[0].trim().toLowerCase();
	const rest = raw.slice(raw.indexOf(";") < 0 ? raw.length : raw.indexOf(";"));
	for (const match of rest.matchAll(
		/;\s*([^\s=;*]+)(?:\*(\d+))?(\*)?\s*=\s*(?:"((?:\\.|[^"\\])*)"|([^;]*))/g,
	)) {
		const name = match[1].toLowerCase();
		const value = match[4]?.replace(/\\(.)/g, "$1") ?? match[5].trim();
		if (!match[2] && !match[3]) params[name] ??= decodeWords(value);
		else {
			const list = pieces.get(name) ?? [];
			list.push({ n: Number(match[2] ?? 0), coded: !!match[3], v: value });
			pieces.set(name, list);
		}
	}
	for (const [name, list] of pieces) {
		list.sort((a, b) => a.n - b.n);
		let charset = "";
		const bytes = list
			.map(({ coded, v }, i) => {
				if (!coded) return v;
				let text = v;
				const said = i === 0 ? /^([^']*)'[^']*'/.exec(v) : null;
				if (said) {
					charset = said[1];
					text = v.slice(said[0].length);
				}
				return text.replace(/%([0-9a-f]{2})/gi, (_, hex: string) =>
					String.fromCharCode(Number.parseInt(hex, 16)),
				);
			})
			.join("");
		params[name] = decodeChars(toBytes(bytes), charset);
	}
	return { main, params };
}

/** The people in a header. A comma in a name that has quotes around it is
 * part of the name. */
export function parsePeople(raw: string): Person[] {
	const parts: string[] = [];
	let part = "";
	let quoted = false;
	let depth = 0;
	for (let i = 0; i < raw.length; i++) {
		const c = raw[i];
		if (c === "\\" && quoted) part += c + (raw[++i] ?? "");
		else if (c === '"') {
			quoted = !quoted;
			part += c;
		} else if (!quoted && (c === "," || c === ";") && !depth) {
			parts.push(part);
			part = "";
		} else {
			if (!quoted && (c === "<" || c === "(")) depth++;
			if (!quoted && (c === ">" || c === ")")) depth = Math.max(0, depth - 1);
			part += c;
		}
	}
	parts.push(part);
	return parts.flatMap((text) => {
		// "Friends: anna@example.com" is a group with a name.
		const one = text
			.slice(0, 1000)
			.replace(/^\s*[^"<@]*:(?!\/)/, "")
			.trim();
		if (!one) return [];
		const angled = /^([\s\S]*?)<([^<>]*)>\s*$/.exec(one);
		const clean = (name: string) =>
			decodeWords(
				name
					.trim()
					.replace(/^"([\s\S]*)"$/, "$1")
					.replace(/\\(.)/g, "$1"),
			).trim();
		if (angled) return [{ name: clean(angled[1]), address: angled[2].trim() }];
		const noted = /^(\S+@\S+)\s*\(([^)]*)\)$/.exec(one);
		if (noted) return [{ name: clean(noted[2]), address: noted[1] }];
		return /^\S+@\S+$/.test(one)
			? [{ name: "", address: one }]
			: [{ name: clean(one), address: "" }];
	});
}

function parseDate(raw: string): Date | null {
	// "(CET)" at the end is a remark.
	const date = new Date(raw.replace(/\([^)]*\)/g, "").trim());
	return Number.isNaN(date.getTime()) ? null : date;
}

// ---------- parts ----------

export interface Part {
	header(name: string): string;
	type: string;
	params: Record<string, string>;
	/** "attachment", "inline" or "". */
	disposition: string;
	/** The name it was sent under, or "". */
	name: string;
	parts: Part[];
	size(): number;
	bytes(): Uint8Array;
	/** What it says, when it is text. */
	text(): string;
}

/** An email or a saved page, as its parts. */
export function parseMime(bytes: Uint8Array): Part {
	const text = binaryText(bytes);
	let count = 0;
	const read = (from: number, to: number, depth: number, type = "") => {
		// Headers, up to the first empty line.
		const headers = new Map<string, string>();
		let at = from;
		let last = "";
		while (at < to) {
			let end = text.indexOf("\n", at);
			if (end < 0 || end > to) end = to;
			const line = text.slice(at, end).replace(/\r$/, "");
			at = end + 1;
			if (!line) break;
			if (/^[ \t]/.test(line)) {
				const so = headers.get(last) ?? "";
				if (last && so.length < MAX_HEADER)
					headers.set(last, `${so} ${line.trim()}`);
				continue;
			}
			const colon = line.indexOf(":");
			// A mailbox's own "From anna@..." line, above the first header.
			if (colon <= 0 || /\s/.test(line.slice(0, colon).trim())) {
				last = "";
				continue;
			}
			last = line.slice(0, colon).trim().toLowerCase();
			// Received comes many times; of the rest the first is meant.
			if (headers.has(last)) last = "";
			else headers.set(last, line.slice(colon + 1).trim());
		}
		const start = Math.min(at, to);
		const header = (name: string) => headers.get(name) ?? "";
		const content = parseValue(header("content-type"));
		const shown = parseValue(header("content-disposition"));
		const how = header("content-transfer-encoding");
		const part: Part = {
			header,
			type: /^[\w.+-]+\/[\w.+-]+$/.test(content.main)
				? content.main
				: type || "text/plain",
			params: content.params,
			disposition: shown.main,
			name: (shown.params.filename || content.params.name || "")
				.split(/[\\/]/)
				.pop() as string,
			parts: [],
			size: () => {
				if (!/base64/i.test(how)) return part.bytes().length;
				// Four letters make three bytes; the line ends are not letters.
				// Counted, not decoded: an attachment may never be opened.
				let letters = to - start;
				for (let i = text.indexOf("\n", start); i >= 0 && i < to; ) {
					letters -= text[i - 1] === "\r" ? 2 : 1;
					i = text.indexOf("\n", i + 1);
				}
				const end = text.slice(Math.max(start, to - 8), to);
				return Math.floor(((letters - (end.match(/=/g)?.length ?? 0)) * 3) / 4);
			},
			bytes: () => {
				if (/base64/i.test(how)) return decodeBase64(text.slice(start, to));
				if (/quoted-printable/i.test(how))
					return decodeQuoted(text.slice(start, to));
				return bytes.subarray(start, to);
			},
			text: () => decodeChars(part.bytes(), content.params.charset),
		};
		const { boundary } = content.params;
		if (part.type.startsWith("multipart/") && boundary && depth < MAX_DEPTH) {
			const mark = `--${boundary}`;
			let open = -1;
			for (let i = text.indexOf(mark, start); i >= 0 && i < to; ) {
				const after = i + mark.length;
				// Only a line of its own is a border; "--b1" may begin "--b10".
				const ends = text.startsWith("--", after);
				if (
					(i === start || text[i - 1] === "\n") &&
					(ends || /^[ \t]*(\r?\n|$)/.test(text.slice(after, after + 80)))
				) {
					if (open >= 0 && ++count <= MAX_PARTS) {
						const stop = text[i - 2] === "\r" && i - 2 >= open ? i - 2 : i - 1;
						part.parts.push(
							read(
								open,
								Math.max(open, stop),
								depth + 1,
								part.type === "multipart/digest" ? "message/rfc822" : "",
							),
						);
					}
					const line = text.indexOf("\n", after);
					open = ends || line < 0 ? -1 : line + 1;
					if (ends) break;
				}
				i = text.indexOf(mark, after);
			}
			// The last border is missing: the file was cut short. What is
			// there is still shown.
			if (open >= 0 && open < to && ++count <= MAX_PARTS)
				part.parts.push(read(open, to, depth + 1));
		}
		return part;
	};
	return read(0, text.length, 0);
}

const refOf = (raw: string) => raw.trim().replace(/^<|>$/g, "");

/** The pictures among some parts, by the names the page calls them. */
function pictureFinder(parts: Part[]) {
	const named = new Map<string, Part>();
	for (const part of parts) {
		const id = refOf(part.header("content-id"));
		const location = part.header("content-location").trim();
		if (id) named.set(`cid:${id}`, part);
		if (location) named.set(location, part);
	}
	return (ref: string) => {
		let part = named.get(ref);
		if (!part && /^cid:/i.test(ref)) {
			try {
				part = named.get(`cid:${decodeURIComponent(ref.slice(4))}`);
			} catch {
				// Not written as an address is.
			}
		}
		return part;
	};
}

const flat = (part: Part): Part[] =>
	part.parts.length ? part.parts.flatMap(flat) : [part];

/** A signature for a program to check: nothing in it to read. */
const SIGNATURE = /^application\/(x-)?(pkcs7|pgp)-signature$/;

/** Lines that were broken to fit, put together again (RFC 3676): one that
 * ends in a space goes on in the next, if both are as deeply quoted. */
export function unflow(text: string, dropSpace = false): string {
	const out: string[] = [];
	let open = false;
	let depth = -1;
	for (const line of text.split(/\r?\n/)) {
		const marks = /^>*/.exec(line)?.[0] ?? "";
		const words = line.slice(marks.length).replace(/^ /, "");
		if (open && marks.length === depth && words !== "-- ")
			out[out.length - 1] += words;
		else out.push(marks ? `${marks} ${words}` : words);
		depth = marks.length;
		open = words.endsWith(" ") && words !== "-- ";
		if (open && dropSpace)
			out[out.length - 1] = out[out.length - 1].slice(0, -1);
	}
	return out.join("\n");
}

export const escapeHtml = (text: string) =>
	text.replace(
		/[&<>"]/g,
		(c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" })[c] ?? c,
	);

const EXTENSION: Record<string, string> = {
	"message/rfc822": "eml",
	"text/calendar": "ics",
	"text/html": "html",
	"text/plain": "txt",
	"application/pdf": "pdf",
	"image/jpeg": "jpg",
	"image/png": "png",
	"image/gif": "gif",
};

/** Read an email. What is wrong with it is passed over: a part that does
 * not fit is left out, and the rest shown. */
export function parseMail(bytes: Uint8Array): Mail {
	const root = parseMime(bytes);
	const files: Part[] = [];
	/** The message, piece by piece: each as a page, as plain text or both. */
	const said: Array<{ html?: string; text?: string }> = [];
	let locked = false;

	const plainOf = (part: Part) => {
		const words = part.text().replace(/\r\n/g, "\n").trimEnd();
		return /flowed/i.test(part.params.format ?? "")
			? unflow(words, /yes/i.test(part.params.delsp ?? ""))
			: words;
	};
	const holds = (part: Part, type: string) =>
		flat(part).some((p) => p.type === type && p.disposition !== "attachment");
	/** Sort a part into the message or the files with it. */
	const sort = (part: Part) => {
		const { type, parts } = part;
		if (type === "multipart/encrypted") locked = true;
		else if (
			/^application\/(x-)?pkcs7-mime$/.test(type) &&
			!/signed|certs/.test(part.params["smime-type"] ?? "")
		)
			locked = true;
		else if (type === "multipart/alternative" && parts.length) {
			// The same message in several ways, the best last.
			const page = [...parts].reverse().find((p) => holds(p, "text/html"));
			const plain = parts.find((p) => p !== page && holds(p, "text/plain"));
			if (page) {
				const first = said.length;
				sort(page);
				const words = plain && flat(plain).find((p) => p.type === "text/plain");
				if (words && said[first]) said[first].text = plainOf(words);
			} else sort(plain ?? parts[0]);
			// An invitation stands beside the words; other ways of writing them
			// (for a watch, as a web app) are not files anyone sent.
			for (const other of parts)
				if (other !== page && other !== plain && (page || plain))
					files.push(...flat(other).filter((p) => p.type === "text/calendar"));
		} else if (parts.length) parts.forEach(sort);
		else if (
			/^text\/(plain|html)$/.test(type) &&
			part.disposition !== "attachment" &&
			!part.name
		)
			// More than one: Apple Mail cuts the message in two around a
			// picture, and a mailing list adds a line under it.
			said.push(
				type === "text/html" ? { html: part.text() } : { text: plainOf(part) },
			);
		else if (!type.startsWith("multipart/") && !SIGNATURE.test(type))
			files.push(part);
	};
	sort(root);
	const html = said.some((piece) => piece.html?.trim())
		? said
				.map(
					(piece) => piece.html ?? `<pre>${escapeHtml(piece.text ?? "")}</pre>`,
				)
				.join("\n")
		: "";

	const find = pictureFinder(files);
	// A picture in the message is not listed again under it.
	const shown = new Set<Part>();
	for (const match of html.matchAll(/cid:[^"'\s)>]+/gi)) {
		const part = find(match[0].replace(/&amp;/g, "&"));
		if (part?.type.startsWith("image/")) shown.add(part);
	}
	// An invitation often comes twice: as a file, and as the message itself.
	const invited = files.some(
		(p) => p.type !== "text/calendar" && /\.ics$/i.test(p.name),
	);
	return {
		subject: decodeWords(root.header("subject")),
		from: parsePeople(root.header("from") || root.header("sender")),
		to: parsePeople(root.header("to")),
		cc: parsePeople(root.header("cc")),
		date: parseDate(root.header("date")),
		html,
		text: said
			.map((piece) => piece.text ?? "")
			.filter(Boolean)
			.join("\n\n"),
		files: files
			.filter((p) => !shown.has(p) && !(invited && p.type === "text/calendar"))
			.map((part) => {
				let held: Uint8Array | undefined;
				const read = () => {
					held ??= part.bytes();
					return held;
				};
				return {
					name: fileName(part),
					type: part.type,
					size: part.size(),
					read,
				};
			}),
		picture: (ref) => {
			const part = find(ref);
			return part && { type: part.type, bytes: part.bytes() };
		},
		locked,
	};
}

/** An email as a file, named after its subject. */
export const mailName = (subject: string) =>
	`${subject
		.replace(/[\\/:*?"<>|\s]+/g, " ")
		.trim()
		.slice(0, 120)}.eml`;

/** What to call an attached file: its name, or an email's subject. */
function fileName(part: Part): string {
	if (part.name) return part.name;
	const end = EXTENSION[part.type] ?? part.type.split("/")[1] ?? "";
	if (part.type === "message/rfc822") {
		const subject = decodeWords(parseMime(part.bytes()).header("subject"));
		if (subject.trim()) return mailName(subject);
	}
	return `${part.type.split("/")[0]}.${end}`;
}

/** A page saved in one file: the page, and the pictures it holds. */
export function parseSavedPage(
	bytes: Uint8Array,
): { html: string; picture: Mail["picture"] } | null {
	const parts = flat(parseMime(bytes));
	const page = parts.find((p) => p.type === "text/html");
	if (!page) return null;
	const find = pictureFinder(parts);
	const charset = page.params.charset;
	return {
		html: charset ? page.text() : decodePage(page.bytes()),
		picture: (ref) => {
			const part = find(ref);
			return part && { type: part.type, bytes: part.bytes() };
		},
	};
}

/** A web page's text, in the encoding it says it is in. */
export function decodePage(bytes: Uint8Array): string {
	const buffer = bytes.slice().buffer as ArrayBuffer;
	try {
		new TextDecoder("utf-8", { fatal: true }).decode(bytes);
	} catch {
		const said =
			/<meta[^>]+charset\s*=\s*["']?\s*([\w-]+)/i.exec(
				binaryText(bytes.subarray(0, 4096)),
			)?.[1] ?? "";
		if (said && !/^utf-?(8|16)/i.test(said) && bytes[0] < 0xfe)
			return decodeChars(bytes, said);
	}
	return decodeText(buffer);
}
