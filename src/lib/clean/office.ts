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

const utf8 = new TextDecoder("utf-8", { fatal: true });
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

/** Only serialize parts that actually changed. Parsing handles encoded
 * characters, non-default namespace prefixes and either XML quote. */
function parsePart(bytes: Uint8Array): Document {
	try {
		const little = bytes[0] === 0xff || (bytes[0] === 60 && bytes[1] === 0);
		const big = bytes[0] === 0xfe || (bytes[0] === 0 && bytes[1] === 60);
		const xml =
			little || big
				? new TextDecoder(little ? "utf-16le" : "utf-16be", {
						fatal: true,
					}).decode(bytes)
				: utf8.decode(bytes);
		const encoding = /^<\?xml\b[^?]*encoding\s*=\s*["']([^"']+)/i.exec(
			xml,
		)?.[1];
		if (
			(encoding && !/^(utf-8|utf-16(?:be|le)?|us-ascii)$/i.test(encoding)) ||
			/<!DOCTYPE\b/i.test(xml)
		)
			throw new CleanError("unreadable");
		const doc = new DOMParser().parseFromString(xml, "application/xml");
		if (doc.getElementsByTagNameNS("*", "parsererror").length)
			throw new CleanError("unreadable");
		return doc;
	} catch {
		throw new CleanError("unreadable");
	}
}

const elements = (doc: Document, name: string) =>
	Array.from(doc.getElementsByTagNameNS("*", name));

const WORD = "http://schemas.openxmlformats.org/wordprocessingml/2006/main";
const STRICT_WORD = "http://purl.oclc.org/ooxml/wordprocessingml/main";
const WORD15 = "http://schemas.microsoft.com/office/word/2012/wordml";
const CONFIG = "urn:oasis:names:tc:opendocument:xmlns:config:1.0";
const MANIFEST = "urn:oasis:names:tc:opendocument:xmlns:manifest:1.0";
const OFFICE = "urn:oasis:names:tc:opendocument:xmlns:office:1.0";
const REL =
	"http://schemas.openxmlformats.org/officeDocument/2006/relationships";
const STRICT_REL = "http://purl.oclc.org/ooxml/officeDocument/relationships";
const localPath = (value: string) =>
	/^(?:[a-z]:[\\/]|\\\\|file:)/i.test(value.trim());

const when = (text: string) => {
	const date = new Date(text);
	return text && !Number.isNaN(date.getTime()) ? date : undefined;
};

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

function noteDetails(doc: Document, found: Findings) {
	for (const [label, names, date] of DETAILS)
		for (const name of names) {
			const local = name.slice(name.indexOf(":") + 1);
			for (const el of elements(doc, local)) {
				const text = el.textContent?.trim();
				if (!text) continue;
				if (label === LABEL.other) found.add(label);
				else if (date) found.add(label, when(text) ?? "");
				else found.add(label, text);
			}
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
	if (names.size !== entries.length) throw new CleanError("unreadable");
	if (
		entries.some((e) =>
			/^(?:META-INF\/[^/]*signatures\.xml|_xmlsignatures\/)/i.test(e.name),
		)
	)
		throw new CleanError("signed");
	const found = new Findings();
	const stays = new Set<string>();
	const changes = new Map<string, Uint8Array | null>();
	const read = (entry: ZipEntryIndex) => extractZipEntry(source, entry);
	const xml = (entry: ZipEntryIndex) =>
		parsePart(changes.get(entry.name) ?? read(entry));
	const write = (entry: ZipEntryIndex, doc: Document) => {
		const value = new XMLSerializer().serializeToString(doc);
		changes.set(entry.name, encoder.encode(value));
	};
	const empty = (entry: ZipEntryIndex, doc: Document) => {
		const root = doc.documentElement;
		const odf = entry.name === "meta.xml";
		let fields: Element = root;
		if (odf) {
			if (root.localName !== "document-meta" || root.namespaceURI !== OFFICE)
				throw new CleanError("unreadable");
			const meta = root.firstElementChild;
			if (!meta) return;
			if (
				root.childElementCount !== 1 ||
				meta.localName !== "meta" ||
				meta.namespaceURI !== OFFICE
			)
				throw new CleanError("unreadable");
			fields = meta;
		}
		if (!fields.childNodes.length) return;
		if (fields.childElementCount) found.add(LABEL.other);
		fields.replaceChildren();
		write(entry, doc);
	};

	const dropped = new Set<string>();
	// OPC relationships may point at a differently named property part.
	// Validate its root before clearing anything at the declared target.
	const properties = new Map<string, string>();
	const rootLinks = entries.find((e) => e.name === "_rels/.rels");
	if (rootLinks) {
		const links = xml(rootLinks);
		for (const rel of elements(links, "Relationship")) {
			if (rel.namespaceURI !== links.documentElement.namespaceURI) continue;
			const type = rel.getAttribute("Type") ?? "";
			if (
				!/\/(core-properties|extended-properties|custom-properties)$/.test(type)
			)
				continue;
			const target = rel.getAttribute("Target");
			if (!target || rel.getAttribute("TargetMode") === "External")
				throw new CleanError("unreadable");
			try {
				const url = new URL(target, "https://package/");
				if (url.origin !== "https://package")
					throw new CleanError("unreadable");
				const raw = url.pathname.slice(1);
				const decoded = decodeURIComponent(raw);
				if (raw !== decoded && names.has(raw) && names.has(decoded))
					throw new CleanError("unreadable");
				const path = names.has(raw) ? raw : decoded;
				if (!names.has(path)) throw new CleanError("unreadable");
				properties.set(
					path,
					type.endsWith("/core-properties") ? "coreProperties" : "Properties",
				);
			} catch {
				throw new CleanError("unreadable");
			}
		}
	}

	const comments = entries.some((e) => COMMENTS.test(e.name));
	for (const entry of entries) {
		const { name } = entry;
		if (PROPERTIES.test(name) || properties.has(name)) {
			const part = xml(entry);
			const expected =
				properties.get(name) ??
				(name === "meta.xml"
					? undefined
					: name === "docProps/core.xml" || name.endsWith(".psmdcp")
						? "coreProperties"
						: "Properties");
			if (expected && part.documentElement.localName !== expected)
				throw new CleanError("unreadable");
			noteDetails(part, found);
			empty(entry, part);
		} else if (THUMBNAIL.test(name)) {
			changes.set(name, null);
			found.add(LABEL.other);
		} else if (DROPPED.test(name)) {
			changes.set(name, null);
			dropped.add(name);
			found.add(LABEL.other);
		} else if (/^customXml\/item\d+\.xml$/.test(name)) {
			const part = xml(entry);
			if (RECORDS.test(part.documentElement.namespaceURI ?? ""))
				empty(entry, part);
		} else if (PEOPLE.test(name)) {
			if (comments) stays.add(STAYS.comments);
			else empty(entry, xml(entry));
		} else if (COMMENTS.test(name)) {
			if (
				elements(xml(entry), "*").some((el) =>
					/^(comment|cm|threadedComment|userInfo|header)$/i.test(el.localName),
				)
			)
				stays.add(STAYS.comments);
		} else if (/\.tiff?$/i.test(name)) {
			stays.add(STAYS.pictures);
		} else if (/\.(jpe?g|jfif|png|webp|gif|heic|heif|avif)$/i.test(name)) {
			const bytes = read(entry);
			if (!pictureKind(bytes)) {
				stays.add(STAYS.pictures);
				continue;
			}
			try {
				// Each image owns its findings. Two equal-size HEIC rewrites can
				// report the same label, and the outer list deduplicates labels.
				const details = new Findings();
				const cleaned = cleanPicture(bytes, details);
				if (details.list.length || cleaned.length !== bytes.length) {
					changes.set(name, cleaned);
					found.add(LABEL.pictures);
				}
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
				// ZIP metadata and unlabelled fields can change without a finding.
				changes.set(name, inner.bytes);
				for (const f of inner.found) found.add(f.label, f.value);
				for (const s of inner.stays) stays.add(s);
			} catch {
				stays.add(STAYS.attached);
			}
		}
	}

	const owners = new Map<string, Set<string>>();
	for (const entry of entries) {
		const { name } = entry;
		if (!name.endsWith(".rels")) continue;
		const part = xml(entry);
		const [, folder, owner] = /^(.*?)_rels\/([^/]+)\.rels$/.exec(name) ?? [];
		const gone = new Set<string>();
		let dirty = false;
		for (const rel of elements(part, "Relationship")) {
			if (rel.namespaceURI !== part.documentElement.namespaceURI) continue;
			const type = rel.getAttribute("Type") ?? "";
			const target = rel.getAttribute("Target") ?? "";
			if (type.includes("/digital-signature/")) throw new CleanError("signed");
			if (type.endsWith("/metadata/thumbnail")) {
				// Removing only the relationship leaves the entire preview in
				// the archive. An arbitrary target may also be a visible image.
				if (
					name !== "_rels/.rels" ||
					rel.getAttribute("TargetMode") === "External" ||
					!THUMBNAIL.test(target.replace(/^\//, ""))
				)
					throw new CleanError("unreadable");
				rel.remove();
				dirty = true;
				continue;
			}
			if (localPath(target)) {
				if (
					name === "word/_rels/settings.xml.rels" &&
					type.endsWith("/attachedTemplate")
				) {
					found.add(LABEL.folder, target);
					rel.setAttribute("Target", "Normal.dotm");
					dirty = true;
				} else stays.add(STAYS.links);
				continue;
			}
			if (
				!dropped.size ||
				rel.getAttribute("TargetMode") === "External" ||
				/^(?:[a-z][\w+.-]*:|\/\/)/i.test(target.trim())
			)
				continue;
			try {
				const url = new URL(target, `https://package/${folder ?? ""}`);
				if (!dropped.has(decodeURIComponent(url.pathname.slice(1)))) continue;
			} catch {
				throw new CleanError("unreadable");
			}
			gone.add(rel.getAttribute("Id") ?? "");
			rel.remove();
			dirty = true;
		}
		if (gone.size && owner) owners.set(folder + owner, gone);
		if (dirty) write(entry, part);
	}

	for (const entry of entries) {
		const { name } = entry;
		const gone = owners.get(name);
		const word = /^word\/[^/]+\.xml$/.test(name);
		const drawing =
			/^(xl\/drawings|ppt\/(slides|slideLayouts|slideMasters|notesSlides))\/[^/]+\.xml$/.test(
				name,
			);
		if (
			!word &&
			!drawing &&
			!gone &&
			![
				"xl/workbook.xml",
				"settings.xml",
				"META-INF/manifest.xml",
				"content.xml",
				"[Content_Types].xml",
			].includes(name)
		)
			continue;
		const part = xml(entry);
		let dirty = false;
		if (name === "META-INF/manifest.xml") {
			if (elements(part, "encryption-data").length)
				throw new CleanError("locked");
			for (const file of elements(part, "file-entry"))
				if (
					file.getAttributeNS(MANIFEST, "full-path")?.startsWith("Thumbnails/")
				) {
					file.remove();
					dirty = true;
				}
		}
		if (
			name === "content.xml" &&
			(elements(part, "annotation").length ||
				elements(part, "tracked-changes").length)
		)
			stays.add(STAYS.comments);
		if (name === "[Content_Types].xml") {
			for (const el of elements(part, "Override")) {
				if (el.getAttribute("ContentType")?.includes("digital-signature"))
					throw new CleanError("signed");
				const path = el.getAttribute("PartName")?.slice(1);
				if (path && (dropped.has(path) || THUMBNAIL.test(path))) {
					el.remove();
					dirty = true;
				}
			}
		}
		if (name === "xl/workbook.xml") {
			for (const el of elements(part, "absPath")) {
				const value = el.getAttribute("url");
				if (!value) continue;
				found.add(LABEL.folder, value);
				el.setAttribute("url", "");
				dirty = true;
			}
			for (const el of elements(part, "fileSharing")) {
				if (el.namespaceURI !== part.documentElement.namespaceURI) continue;
				if (!el.hasAttribute("userName")) continue;
				found.add(LABEL.author, el.getAttribute("userName") ?? "");
				el.removeAttribute("userName");
				dirty = true;
			}
		}
		if (name === "settings.xml") {
			for (const el of elements(part, "config-item")) {
				const item = el.getAttributeNS(CONFIG, "name") ?? "";
				if (/^Printer(Name|Setup|FaxName)$/.test(item) && el.textContent) {
					el.textContent = "";
					found.add(LABEL.other);
					dirty = true;
				}
			}
		}
		if (gone)
			for (const tag of ["printerSettings", "pageSetup"])
				for (const el of elements(part, tag))
					for (const ns of [REL, STRICT_REL]) {
						const id = el.getAttributeNS(ns, "id");
						if (!id || !gone.has(id)) continue;
						if (tag === "printerSettings") el.remove();
						else el.removeAttributeNS(ns, "id");
						dirty = true;
					}
		if (word || drawing) {
			const ns = new Set([WORD, WORD15, STRICT_WORD]);
			for (const el of elements(part, "*")) {
				const path = el.getAttribute("descr");
				if (path && localPath(path)) {
					found.add(LABEL.folder, path);
					el.setAttribute("descr", "");
					dirty = true;
				}
				if (!word) continue;
				for (const uri of ns)
					if (el.getAttributeNS(uri, "author")) stays.add(STAYS.comments);
				// Untie metadata-bound cover text without changing its visible words.
				if (
					el.localName === "dataBinding" &&
					ns.has(el.namespaceURI ?? "") &&
					Array.from(el.attributes).some((a) =>
						/core-properties|extended-properties|coverPageProps|metadata\/properties/.test(
							a.value,
						),
					)
				) {
					el.remove();
					found.add(LABEL.other);
					dirty = true;
				}
			}
		}
		if (dirty) write(entry, part);
	}

	return {
		bytes: rewriteZip(source, entries, changes),
		found: found.list,
		stays: [...stays],
	};
}
