/**
 * Messages saved by Outlook (.msg): a compound file (cfb.ts) whose streams
 * are the message's properties, each named by a number ([MS-OXMSG]). Read
 * into the same shape as an email sent over the internet (mail.ts).
 */

import { type CfbEntry, readCfb } from "./cfb";
import {
	type Mail,
	type MailFile,
	type Person,
	binaryText,
	decodeChars,
	mailName,
	parseMime,
	parsePeople,
} from "./mail";
import { codepageName, rtfToHtml, unpackRtf } from "./outlookRtf";

/** The properties read here ([MS-OXPROPS]). */
const ID = {
	subject: 0x0037,
	sentAt: 0x0039,
	behalfName: 0x0042,
	headers: 0x007d,
	recipientType: 0x0c15,
	senderName: 0x0c1a,
	senderAddress: 0x0c1f,
	displayCc: 0x0e03,
	displayTo: 0x0e04,
	receivedAt: 0x0e06,
	body: 0x1000,
	rtf: 0x1009,
	html: 0x1013,
	displayName: 0x3001,
	address: 0x3003,
	data: 0x3701,
	shortName: 0x3704,
	longName: 0x3707,
	mime: 0x370e,
	contentId: 0x3712,
	contentLocation: 0x3713,
	internetCodepage: 0x3fde,
	messageCodepage: 0x3ffd,
	smtp: 0x39fe,
	senderSmtp: 0x5d01,
	behalfSmtp: 0x5d02,
	hidden: 0x7ffe,
} as const;

const TYPE_TEXT = 0x001f;
const TYPE_OLD_TEXT = 0x001e;
const TYPE_BYTES = 0x0102;
const TYPE_FOLDER = 0x000d;

/** Messages inside messages. */
const MAX_DEPTH = 8;

const hex = (n: number) => n.toString(16).toUpperCase().padStart(4, "0");

/** One folder's properties: a message, a recipient or an attachment. */
class Properties {
	/** The short ones, which stand in one stream together. */
	private fixed = new Map<number, number>();
	private view: DataView | null = null;

	constructor(
		readonly folder: CfbEntry,
		/** What stands before them, which differs by the kind of folder. */
		head: number,
		private codepage = "",
	) {
		const bytes = folder.children.get("__properties_version1.0")?.read();
		if (!bytes) return;
		this.view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
		for (let at = head; at + 16 <= bytes.length; at += 16)
			this.fixed.set(this.view.getUint16(at + 2, true), at + 8);
		const page = this.number(ID.messageCodepage);
		if (page) this.codepage = codepageName(page);
	}

	get encoding() {
		return this.codepage;
	}

	number(id: number): number {
		const at = this.fixed.get(id);
		return at === undefined ? 0 : (this.view?.getUint32(at, true) ?? 0);
	}

	date(id: number): Date | null {
		const at = this.fixed.get(id);
		if (at === undefined || !this.view) return null;
		// Counted from 1601, in tenths of a millionth of a second.
		const ticks = this.view.getBigUint64(at, true);
		const date = new Date(Number(ticks / 10000n) - 11_644_473_600_000);
		return ticks && !Number.isNaN(date.getTime()) ? date : null;
	}

	child(id: number, type: number): CfbEntry | undefined {
		return this.folder.children.get(`__substg1.0_${hex(id)}${hex(type)}`);
	}

	text(id: number): string {
		const wide = this.child(id, TYPE_TEXT)?.read();
		if (wide)
			return new TextDecoder("utf-16le").decode(wide).replace(/\0+$/, "");
		const old = this.child(id, TYPE_OLD_TEXT)?.read();
		return old ? decodeChars(old, this.codepage).replace(/\0+$/, "") : "";
	}

	bytes(id: number): Uint8Array | undefined {
		return this.child(id, TYPE_BYTES)?.read();
	}
}

/** The first that is a real address: inside a company Outlook writes one
 * of its own ("/O=COMPANY/OU=..."), which means nothing to a reader. */
const realAddress = (...found: string[]) =>
	found.find((text) => /^\S+@\S+$/.test(text)) ?? "";

const folders = (top: CfbEntry, start: string) =>
	[...top.children.values()].filter((entry) => entry.name.startsWith(start));

/** The message, as a web page where it was written as one. */
function pageOf(props: Properties): string {
	const page = codepageName(props.number(ID.internetCodepage));
	const html = props.bytes(ID.html);
	if (html?.length) return decodeChars(html, page);
	const wide = props.text(ID.html);
	if (wide) return wide;
	// Often it is kept only as RTF, with the page's own tags inside.
	const packed = props.bytes(ID.rtf);
	return packed ? (rtfToHtml(unpackRtf(packed)) ?? "") : "";
}

function readMessage(top: CfbEntry, head: number, depth: number): Mail {
	const props = new Properties(top, head);
	const sent = parseMime(
		Uint8Array.from(`${props.text(ID.headers)}\r\n\r\n`, (c) =>
			c.charCodeAt(0),
		),
	);

	const people: Record<number, Person[]> = {};
	for (const folder of folders(top, "__recip_version1.0_")) {
		const one = new Properties(folder, 8, props.encoding);
		const address = realAddress(one.text(ID.smtp), one.text(ID.address));
		const name = one.text(ID.displayName);
		const kind = one.number(ID.recipientType) || 1;
		people[kind] ??= [];
		people[kind].push({ name: name === address ? "" : name, address });
	}
	const listed = (id: number) =>
		props
			.text(id)
			.split(";")
			.map((name) => name.trim())
			.filter(Boolean)
			.map((name) => ({ name, address: "" }));

	const files: MailFile[] = [];
	const pictures = new Map<string, MailFile>();
	const html = pageOf(props);
	for (const folder of folders(top, "__attach_version1.0_")) {
		const one = new Properties(folder, 8, props.encoding);
		const inner = one.child(ID.data, TYPE_FOLDER);
		const data = one.child(ID.data, TYPE_BYTES);
		const name = one.text(ID.longName) || one.text(ID.shortName);
		if (inner?.children.has("__properties_version1.0")) {
			if (depth >= MAX_DEPTH) continue;
			const title = new Properties(inner, 24, props.encoding).text(ID.subject);
			files.push({
				name: mailName(title || one.text(ID.displayName) || "message"),
				type: "message/rfc822",
				size: 0,
				read: () => writeMail(readMessage(inner, 24, depth + 1)),
			});
			continue;
		}
		if (!data) continue;
		const file: MailFile = {
			name: name || one.text(ID.displayName) || "attachment",
			type: one.text(ID.mime).toLowerCase() || pictureType(name),
			size: data.size,
			read: () => data.read(),
		};
		const id = one.text(ID.contentId).replace(/^<|>$/g, "");
		const location = one.text(ID.contentLocation);
		if (id) pictures.set(`cid:${id}`, file);
		if (location) pictures.set(location, file);
		// Drawn in the message, so not listed under it again.
		const shown = (id && html.includes(`cid:${id}`)) || !!one.number(ID.hidden);
		if (!shown || !html) files.push(file);
	}

	return {
		subject: props.text(ID.subject),
		from: sender(props, sent.header("from")),
		to: people[1] ?? listed(ID.displayTo),
		cc: people[2] ?? listed(ID.displayCc),
		date: props.date(ID.sentAt) ?? props.date(ID.receivedAt),
		html,
		text: props.text(ID.body).replace(/\r\n/g, "\n").trimEnd(),
		files,
		picture: (ref) => {
			const file = pictures.get(ref);
			return (
				file && {
					type: file.type || "image/png",
					bytes: file.read(),
				}
			);
		},
		locked: false,
	};
}

function sender(props: Properties, header: string): Person[] {
	const said = parsePeople(header);
	const name = props.text(ID.behalfName) || props.text(ID.senderName);
	const address = realAddress(
		props.text(ID.behalfSmtp),
		props.text(ID.senderSmtp),
		said[0]?.address ?? "",
		props.text(ID.senderAddress),
	);
	if (!name && !address) return said;
	return [{ name: name === address ? "" : name, address }];
}

const pictureType = (name: string) => {
	const ext = /\.(png|jpe?g|gif|bmp|webp)$/i.exec(name)?.[1].toLowerCase();
	return ext ? `image/${ext === "jpg" ? "jpeg" : ext}` : "";
};

/** Read an Outlook message, or null when it is not a readable one. */
export function parseOutlook(bytes: Uint8Array): Mail | null {
	const top = readCfb(bytes);
	if (!top?.children.has("__properties_version1.0")) return null;
	return readMessage(top, 32, 0);
}

// ---------- a message inside a message ----------

/** Lines of 76 letters, as an email carries a file. */
const packed = (bytes: Uint8Array) =>
	btoa(binaryText(bytes)).replace(/.{1,76}/g, "$&\r\n");
const utf8 = (text: string) => new TextEncoder().encode(text);
const word = (text: string) =>
	/^[\x20-\x7e]*$/.test(text)
		? text
		: `=?utf-8?B?${btoa(binaryText(utf8(text)))}?=`;

/** A message as an email file. One that lies inside another has no file
 * of its own to open. */
export function writeMail(mail: Mail): Uint8Array {
	const people = (list: Person[]) =>
		list
			.map(({ name, address }) => {
				const said = name.replace(/["\\\r\n]/g, "");
				return address
					? `${said ? `${word(said) === said ? `"${said}"` : word(said)} ` : ""}<${address}>`
					: word(said);
			})
			.join(", ");
	const line = (name: string, value: string) =>
		value ? `${name}: ${value.replace(/[\r\n]+/g, " ")}\r\n` : "";
	const part = (type: string, more: string, bytes: Uint8Array) =>
		`--pw\r\nContent-Type: ${type}\r\n${more}Content-Transfer-Encoding: base64\r\n\r\n${packed(bytes)}`;
	// A picture in the message goes along with the page that shows it.
	const refs = new Set(
		[...mail.html.matchAll(/cid:([^"'\s)>]+)/gi)].map((m) => m[1]),
	);
	const pictures = [...refs].flatMap((ref) => {
		const found = mail.picture(`cid:${ref}`);
		return found
			? [part(found.type, `Content-ID: <${ref}>\r\n`, found.bytes)]
			: [];
	});
	return utf8(
		[
			line("From", people(mail.from)),
			line("To", people(mail.to)),
			line("Cc", people(mail.cc)),
			line("Subject", word(mail.subject)),
			line("Date", mail.date?.toUTCString() ?? ""),
			"MIME-Version: 1.0\r\nContent-Type: multipart/mixed; boundary=pw\r\n\r\n",
			mail.html
				? part("text/html; charset=utf-8", "", utf8(mail.html))
				: part("text/plain; charset=utf-8", "", utf8(mail.text)),
			...pictures,
			...mail.files.map((file) =>
				part(
					file.type || "application/octet-stream",
					`Content-Disposition: attachment; filename*=utf-8''${encodeURIComponent(file.name).replace(/['()*]/g, (c) => `%${c.charCodeAt(0).toString(16)}`)}\r\n`,
					file.read(),
				),
			),
			"--pw--\r\n",
		].join(""),
	);
}
