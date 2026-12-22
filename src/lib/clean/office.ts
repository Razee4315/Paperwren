/**
 * Word, Excel, PowerPoint and OpenDocument files without what they say
 * about their maker. Such a file is a ZIP: the few parts that hold
 * details are replaced, and every other part is carried over as it is
 * stored, so the document itself is the same bytes.
 */
import { deflateSync } from "fflate";
import {
	type ZipEntryIndex,
	extractZipEntry,
	indexZip,
	validateZip,
} from "../safeZip";
import { cleanPicture, crc32, pictureKind } from "./pictures";
import { CleanError, type Cleaned, Findings, LABEL, STAYS } from "./types";

const utf8 = new TextDecoder();
const encoder = new TextEncoder();

/** The archive again, with some entries replaced (or left out, for
 * null). The rest keep their stored bytes; no entry keeps its date or
 * its extra fields, which can tell when and on what it was written. */
export function rewriteZip(
	source: Uint8Array,
	entries: ZipEntryIndex[],
	changes: Map<string, Uint8Array | null>,
): Uint8Array {
	const parts: Uint8Array[] = [];
	const directory: Uint8Array[] = [];
	let at = 0;
	let count = 0;
	for (const entry of entries) {
		const change = changes.get(entry.name);
		if (change === null) continue;
		const name = encoder.encode(entry.name);
		const stored = entry.method === 0;
		const plain = change ?? null;
		const data = plain
			? stored
				? plain
				: deflateSync(plain)
			: source.subarray(entry.dataStart, entry.dataEnd);
		const crc = plain ? crc32(plain) : crc32(extractZipEntry(source, entry));
		const size = plain ? plain.length : entry.original;
		const fields = new Uint8Array(26);
		const f = new DataView(fields.buffer);
		f.setUint16(0, 20, true); // version needed
		f.setUint16(2, 0x800, true); // names in UTF-8
		f.setUint16(4, entry.method, true);
		f.setUint16(8, 0x21, true); // 1 January 1980
		f.setUint32(10, crc, true);
		f.setUint32(14, data.length, true);
		f.setUint32(18, size, true);
		f.setUint16(22, name.length, true);
		parts.push(new Uint8Array([0x50, 0x4b, 3, 4]), fields, name, data);
		const rest = new Uint8Array(14);
		new DataView(rest.buffer).setUint32(10, at, true);
		directory.push(
			new Uint8Array([0x50, 0x4b, 1, 2, 20, 0]),
			fields,
			rest,
			name,
		);
		at += 30 + name.length + data.length;
		count++;
	}
	const length = directory.reduce((sum, p) => sum + p.length, 0);
	const end = new Uint8Array(22);
	const e = new DataView(end.buffer);
	e.setUint32(0, 0x06054b50, true);
	e.setUint16(8, count, true);
	e.setUint16(10, count, true);
	e.setUint32(12, length, true);
	e.setUint32(16, at, true);
	const out = new Uint8Array(at + length + 22);
	let to = 0;
	for (const part of [...parts, ...directory, end]) {
		out.set(part, to);
		to += part.length;
	}
	return out;
}

const plain = (xml: string) =>
	xml
		.replace(/<[^>]*>/g, "")
		.replace(/&lt;/g, "<")
		.replace(/&gt;/g, ">")
		.replace(/&quot;/g, '"')
		.replace(/&apos;/g, "'")
		.replace(/&amp;/g, "&")
		.replace(/\s+/g, " ")
		.trim();

/** What an element of this name holds; "" when it is not there. */
const said = (xml: string, name: string) =>
	plain(
		new RegExp(`<(${name})(?:\\s[^>]*)?>([\\s\\S]*?)</\\1>`).exec(xml)?.[2] ??
			"",
	);

const when = (text: string) => {
	const date = new Date(text);
	return text && !Number.isNaN(date.getTime()) ? date : undefined;
};

/** The part with its root element and nothing in it. */
function emptied(xml: string): string {
	const root = /<(?![?!])([\w:.-]+)([^>]*?)\/?>/.exec(xml);
	if (!root) throw new CleanError("unreadable");
	return `${xml.slice(0, root.index)}<${root[1]}${root[2]}></${root[1]}>`;
}
const hasChildren = (xml: string) =>
	/<(?![?!])[\w:.-]+[^>]*?[^/]>\s*<[^/]/.test(xml);

const DETAILS: Array<[label: string, names: string[], date?: boolean]> = [
	[LABEL.title, ["dc:title"]],
	[LABEL.subject, ["dc:subject"]],
	[LABEL.author, ["dc:creator", "meta:initial-creator"]],
	[LABEL.editor, ["cp:lastModifiedBy"]],
	[LABEL.organisation, ["Company"]],
	[LABEL.created, ["dcterms:created", "meta:creation-date"], true],
	[LABEL.changed, ["dcterms:modified", "dc:date"], true],
	[LABEL.software, ["Application", "meta:generator"]],
	[
		LABEL.other,
		[
			"cp:keywords",
			"dc:description",
			"cp:category",
			"Manager",
			"meta:keyword",
			"meta:printed-by",
			"meta:user-defined",
			"property",
		],
	],
];

function noteDetails(xml: string, found: Findings) {
	for (const [label, names, date] of DETAILS)
		for (const name of names) {
			const text = said(xml, name);
			if (!text) continue;
			if (label === LABEL.other) found.add(label);
			else if (date) found.add(label, when(text) ?? "");
			else found.add(label, text);
		}
}

/** Parts that hold only details. */
const PROPERTIES =
	/^(docProps\/(core|app|custom)\.xml|meta\.xml|[^/]+\/metadata\/core-properties\/[^/]+\.psmdcp)$/;
/** Parts nothing on a page needs, dropped whole: who changed which slide
 * and when, and the printer's own settings with its name. */
const DROPPED =
	/^(ppt\/(changesInfos\/[^/]+|revisionInfo\.xml)|(word|xl|ppt)\/printerSettings\/[^/]+)$/;
/** What a company's file store wrote about a document (who it is shared
 * with, for one), and the address and dates typed on a cover page. */
const RECORDS =
	/office\/2006\/(metadata\/properties|coverPageProps)|sharepoint\/v3\/contenttype/;
/** The people who wrote comments; kept only while there are comments. */
const PEOPLE =
	/^(word\/people\.xml|xl\/persons\/[^/]+\.xml|ppt\/(commentAuthors|authors)\.xml)$/;
const COMMENTS =
	/^(word\/comments\.xml|xl\/(comments[^/]*\.xml|revisions\/[^/]+|comments\/[^/]+|threadedComments\/[^/]+)|ppt\/comments\/[^/]+)$/;
const THUMBNAIL = /^(docProps\/thumbnail\.[^/]+|Thumbnails\/[^/]+)$/;
const NESTED = /\.(docx|docm|xlsx|xlsm|pptx|pptm)$/i;

export function cleanOffice(source: Uint8Array, depth = 0): Cleaned {
	// A file with a password is not a ZIP but a locked box around one.
	if (source[0] === 0xd0 && source[1] === 0xcf) throw new CleanError("locked");
	let entries: ZipEntryIndex[];
	try {
		validateZip(source);
		entries = indexZip(source);
	} catch {
		throw new CleanError("unreadable");
	}
	const names = new Set(entries.map((e) => e.name));
	if (
		names.has("META-INF/documentsignatures.xml") ||
		entries.some((e) => e.name.startsWith("_xmlsignatures/"))
	)
		throw new CleanError("signed");
	const found = new Findings();
	const inPictures = new Findings();
	const stays = new Set<string>();
	const changes = new Map<string, Uint8Array | null>();
	/** Older Office wrote where a picture came from as its description. */
	const withoutPaths = (xml: string) =>
		xml.replace(
			/(\bdescr=")((?:[A-Za-z]:\\|\\\\|file:)[^"]*)"/g,
			(_all, a, path) => {
				found.add(LABEL.folder, plain(path));
				return `${a}"`;
			},
		);
	const read = (entry: ZipEntryIndex) => extractZipEntry(source, entry);
	const text = (entry: ZipEntryIndex) => utf8.decode(read(entry));
	const write = (entry: ZipEntryIndex, xml: string) =>
		changes.set(entry.name, encoder.encode(xml));

	const dropped = new Set<string>();

	const comments = entries.some((e) => COMMENTS.test(e.name));
	for (const entry of entries) {
		const { name } = entry;
		if (PROPERTIES.test(name)) {
			const xml = text(entry);
			noteDetails(xml, found);
			if (name === "meta.xml") {
				// OpenDocument wants its (empty) meta element.
				const root = /<office:document-meta\b[^>]*>/.exec(xml)?.[0];
				if (!root) throw new CleanError("unreadable");
				write(
					entry,
					`<?xml version="1.0" encoding="UTF-8"?>${root}<office:meta/></office:document-meta>`,
				);
			} else write(entry, emptied(xml));
		} else if (THUMBNAIL.test(name)) {
			changes.set(name, null);
			found.add(LABEL.other);
		} else if (DROPPED.test(name)) {
			changes.set(name, null);
			dropped.add(name);
			found.add(LABEL.other);
		} else if (/^customXml\/item\d+\.xml$/.test(name)) {
			const xml = text(entry);
			const root = /<(?![?!])[^>]*>/.exec(xml)?.[0] ?? "";
			if (RECORDS.test(root) && hasChildren(xml)) {
				write(entry, emptied(xml));
				found.add(LABEL.other);
			}
		} else if (PEOPLE.test(name)) {
			const xml = text(entry);
			if (comments) stays.add(STAYS.comments);
			else if (hasChildren(xml)) {
				write(entry, emptied(xml));
				found.add(LABEL.other);
			}
		} else if (COMMENTS.test(name)) {
			if (
				/<(?:\w+:)?(comment|cm|threadedComment|userInfo|header)\b/.test(
					text(entry),
				)
			)
				stays.add(STAYS.comments);
		} else if (/\.tiff?$/i.test(name)) {
			stays.add(STAYS.pictures);
		} else if (/\.(jpe?g|jfif|png|webp|gif|heic|heif|avif)$/i.test(name)) {
			const bytes = read(entry);
			if (!pictureKind(bytes)) continue;
			const before = inPictures.list.length;
			try {
				const cleaned = cleanPicture(bytes, inPictures);
				if (inPictures.list.length > before || cleaned.length < bytes.length)
					changes.set(name, cleaned);
			} catch {
				// A picture that can't be read is left as it is, and said.
				stays.add(STAYS.pictures);
			}
		} else if (/^(word|xl|ppt)\/embeddings\//.test(name)) {
			if (!NESTED.test(name) || depth) {
				stays.add(STAYS.attached);
				continue;
			}
			// A chart's or an inserted workbook, with an author of its own.
			try {
				const inner = cleanOffice(read(entry), depth + 1);
				if (inner.found.length) {
					changes.set(name, inner.bytes);
					for (const f of inner.found) found.add(f.label, f.value);
				}
				for (const s of inner.stays) stays.add(s);
			} catch {
				stays.add(STAYS.attached);
			}
		}
	}

	/** Changes on top of any change already made to that part. */
	const edit = (name: string, change: (xml: string) => string) => {
		const entry = entries.find((e) => e.name === name);
		const made = changes.get(name);
		if (!entry || made === null) return;
		const before = made ? utf8.decode(made) : text(entry);
		const after = change(before);
		if (after !== before) write(entry, after);
	};
	// The thumbnail's line in the file's list of parts goes with it.
	edit("_rels/.rels", (xml) =>
		xml.replace(/<Relationship\b[^>]*metadata\/thumbnail"[^>]*\/>/g, ""),
	);
	edit("META-INF/manifest.xml", (xml) => {
		if (/encryption-data/.test(xml)) throw new CleanError("locked");
		return xml.replace(
			/<manifest:file-entry\b[^>]*full-path="Thumbnails\/[^>]*\/>/g,
			"",
		);
	});
	// Excel keeps the folder the workbook was last saved in, which often
	// holds the person's name.
	edit("xl/workbook.xml", (xml) =>
		xml.replace(
			/(<(?:\w+:)?absPath\b[^>]*\burl=")([^"]*)"/g,
			(all, a, path) => {
				if (!path) return all;
				found.add(LABEL.folder, plain(path));
				return `${a}"`;
			},
		),
	);
	// Word keeps the folder of the template.
	edit("word/_rels/settings.xml.rels", (xml) =>
		xml.replace(/(\bTarget=")(file:[^"]*)"/g, (_all, a, path) => {
			found.add(LABEL.folder, plain(path));
			return `${a}Normal.dotm"`;
		}),
	);
	// Who locked a workbook against changes.
	edit("xl/workbook.xml", (xml) =>
		xml.replace(
			/(<(?:\w+:)?fileSharing\b[^>]*?)\s+userName="([^"]*)"/g,
			(_all, a, name) => {
				found.add(LABEL.author, plain(name));
				return a;
			},
		),
	);
	// The printer an OpenDocument file was last set up for.
	edit("settings.xml", (xml) =>
		xml.replace(
			/(<config:config-item\b[^>]*config:name="Printer(?:Name|Setup|FaxName)"[^>]*>)[^<]+/g,
			(_all, a) => {
				found.add(LABEL.other);
				return a;
			},
		),
	);
	for (const { name } of entries) {
		if (name.endsWith(".rels")) {
			// A part that is gone takes the lines that lead to it along, and
			// the mark in the sheet or section that used it.
			const [, folder, owner] = /^(.*?)_rels\/([^/]+)\.rels$/.exec(name) ?? [];
			const gone: string[] = [];
			edit(name, (xml) =>
				xml.replace(/<Relationship\b[^>]*\/>/g, (line) => {
					const target = /\bTarget="([^"]*)"/.exec(line)?.[1] ?? "";
					if (/^file:/i.test(target)) stays.add(STAYS.links);
					if (!dropped.size || /TargetMode="External"/.test(line)) return line;
					const path = new URL(target, `http://x/${folder ?? ""}`).pathname;
					if (!dropped.has(decodeURIComponent(path.slice(1)))) return line;
					gone.push(/\bId="([^"]*)"/.exec(line)?.[1] ?? "");
					return "";
				}),
			);
			if (gone.length)
				edit(`${folder}${owner}`, (xml) =>
					xml
						.replace(/<w:printerSettings\b[^>]*\/>/g, "")
						.replace(/<(?:\w+:)?pageSetup\b[^>]*>/g, (tag) =>
							tag.replace(/\s+r:id="([^"]*)"/, (all, id) =>
								gone.includes(id) ? "" : all,
							),
						),
				);
		} else if (/^word\/[^/]+\.xml$/.test(name)) {
			edit(name, (xml) => {
				if (/\sw:author="[^"]/.test(xml)) stays.add(STAYS.comments);
				// A title or a name on a cover page can be tied to the details
				// taken out, and Word would then clear it. Untied, the words
				// stay as they are written there.
				return withoutPaths(xml).replace(
					/<w(?:15)?:dataBinding\b[^>]*(?:core-properties|extended-properties|coverPageProps|metadata\/properties)[^>]*\/>/g,
					"",
				);
			});
		} else if (
			/^(xl\/drawings|ppt\/(slides|slideLayouts|slideMasters|notesSlides))\/[^/]+\.xml$/.test(
				name,
			)
		)
			edit(name, withoutPaths);
	}
	if (dropped.size)
		edit("[Content_Types].xml", (xml) =>
			xml.replace(
				/<Override\b[^>]*\bPartName="\/([^"]*)"[^>]*\/>/g,
				(line, part) => (dropped.has(part) ? "" : line),
			),
		);
	const odf = entries.find((e) => e.name === "content.xml");
	if (odf && /<(office:annotation|text:tracked-changes)\b/.test(text(odf)))
		stays.add(STAYS.comments);

	if (inPictures.list.length) found.add(LABEL.pictures);
	return {
		bytes: rewriteZip(source, entries, changes),
		found: found.list,
		stays: [...stays],
	};
}
