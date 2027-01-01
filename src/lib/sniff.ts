/**
 * Recognising a file from its bytes. Bytes decide; the name is only a
 * hint (Android pickers hand out extension-less content URIs, and file
 * managers lie about extensions). Kept apart from the format registry
 * so Home's first paint does not carry the unzip code.
 */

import { readCfb } from "./cfb";
import { otherKind } from "./fileKinds";
import { type FileFormat, extensionOf, formatFromName } from "./formats";
import { isGlb } from "./glb";
import { looksLikeMail, looksLikePage, looksLikeSavedPage } from "./markup";
import { oleTop } from "./oleTop";
import { guardedUnzip } from "./safeZip";
import { isSheetText } from "./sheetText";
import { decodeText } from "./text";
import { utf16WithoutMark } from "./textEncoding";
import { listZip } from "./zipList";

/** ISO media brands of pictures (the box after "ftyp"). */
const AVIF = ["avif", "avis"];
const HEIC = ["heic", "heix", "hevc", "hevx", "heim", "heis", "hevm", "hevs"];

/** A picture in an ISO media file (AVIF, HEIC): its brands decide. */
function isoPicture(bytes: Uint8Array): string | null {
	if (bytes.length < 16 || latin1.decode(bytes.subarray(4, 8)) !== "ftyp")
		return null;
	const size = Math.min(
		bytes.length,
		((bytes[0] << 24) | (bytes[1] << 16) | (bytes[2] << 8) | bytes[3]) >>> 0,
	);
	const brands: string[] = [latin1.decode(bytes.subarray(8, 12))];
	for (let at = 16; at + 4 <= size; at += 4)
		brands.push(latin1.decode(bytes.subarray(at, at + 4)));
	if (brands.some((b) => AVIF.includes(b))) return "image/avif";
	if (brands.some((b) => HEIC.includes(b) || b === "mif1" || b === "msf1"))
		return "image/heic";
	return null;
}

function skipWs(text: string, start: number): number {
	let i = start;
	while (i < text.length) {
		const c = text.charCodeAt(i);
		if (c === 32 || c === 9 || c === 10 || c === 13 || c === 12) i++;
		else break;
	}
	return i;
}

function skipComments(text: string, start: number): number {
	let i = skipWs(text, start);
	while (text.startsWith("<!--", i)) {
		const end = text.indexOf("-->", i + 4);
		if (end < 0) return -1;
		i = skipWs(text, end + 3);
	}
	return i;
}

/** An SVG drawing: XML text whose first element is <svg>. Forward-only
 * linear scan so repeated comments cannot trigger regex backtracking. */
function isSvg(bytes: Uint8Array): boolean {
	const head = new TextDecoder("utf-8")
		.decode(bytes.subarray(0, 2048))
		.replace(/^\uFEFF/, "");
	let i = skipWs(head, 0);
	if (head.slice(i, i + 5).toLowerCase() === "<?xml") {
		const end = head.indexOf(">", i + 5);
		if (end < 0) return false;
		i = end + 1;
	}
	i = skipComments(head, i);
	if (i < 0) return false;
	if (head.slice(i, i + 9).toUpperCase() === "<!DOCTYPE") {
		const after = skipWs(head, i + 9);
		if (after > i + 9 && head.slice(after, after + 3).toLowerCase() === "svg") {
			const nextCh = head[after + 3];
			if (!nextCh || /[\s>[\]]/.test(nextCh)) {
				const end = head.indexOf(">", after + 3);
				if (end < 0) return false;
				i = end + 1;
			}
		}
	}
	i = skipComments(head, i);
	if (i < 0) return false;
	return /^<svg[\s>]/i.test(head.slice(i, i + 5));
}

/** A picture's type from its first bytes, or null. */
export function sniffImageType(bytes: Uint8Array): string | null {
	if (startsWith(bytes, [0x89, 0x50, 0x4e, 0x47])) return "image/png";
	if (startsWith(bytes, [0xff, 0xd8, 0xff])) return "image/jpeg";
	if (startsWith(bytes, [0x47, 0x49, 0x46, 0x38])) return "image/gif";
	if (
		startsWith(bytes, [0x52, 0x49, 0x46, 0x46]) &&
		bytes[8] === 0x57 &&
		bytes[9] === 0x45 &&
		bytes[10] === 0x42 &&
		bytes[11] === 0x50
	)
		return "image/webp";
	if (
		startsWith(bytes, [0x49, 0x49, 0x2a, 0x00]) ||
		startsWith(bytes, [0x4d, 0x4d, 0x00, 0x2a])
	)
		return "image/tiff";
	const iso = isoPicture(bytes);
	if (iso) return iso;
	if (isSvg(bytes)) return "image/svg+xml";
	// "BM" alone is two letters; a real bitmap also states its own size.
	if (startsWith(bytes, [0x42, 0x4d]) && bytes.length > 26) {
		const size =
			(bytes[2] | (bytes[3] << 8) | (bytes[4] << 16) | (bytes[5] << 24)) >>> 0;
		if (size === bytes.length || size === 0) return "image/bmp";
	}
	return null;
}

// ---------- Sniffing ----------

const latin1 = new TextDecoder("latin1");

function startsWith(bytes: Uint8Array, magic: number[]): boolean {
	if (bytes.length < magic.length) return false;
	return magic.every((b, i) => bytes[i] === b);
}

const OLE_MAGIC = [0xd0, 0xcf, 0x11, 0xe0, 0xa1, 0xb1, 0x1a, 0xe1];

/** Contains the UTF-16LE encoding of `name` (OLE directory entries
 * store stream names that way). The engine's own search jumps to each
 * candidate first byte, which is several times faster than stepping
 * through a large file one byte at a time on the main thread. */
function hasUtf16(bytes: Uint8Array, name: string): boolean {
	const first = name.charCodeAt(0);
	const limit = bytes.length - name.length * 2;
	for (
		let i = bytes.indexOf(first);
		i !== -1 && i <= limit;
		i = bytes.indexOf(first, i + 1)
	) {
		if (bytes[i + 1] !== 0) continue;
		let match = true;
		for (let j = 1; j < name.length; j++) {
			if (
				bytes[i + j * 2] !== name.charCodeAt(j) ||
				bytes[i + j * 2 + 1] !== 0
			) {
				match = false;
				break;
			}
		}
		if (match) return true;
	}
	return false;
}

/**
 * A password-protected .docx/.xlsx/.pptx: not a zip but an OLE
 * container around the enciphered file. What it holds is only known
 * once it is unlocked (see office/crypto.ts).
 */
export function isEncryptedPackage(buffer: ArrayBuffer): boolean {
	const bytes = new Uint8Array(buffer);
	if (!startsWith(bytes, OLE_MAGIC)) return false;
	// (Not one that only has a protected file placed in it.)
	const top = oleTop(bytes);
	return ["EncryptedPackage", "EncryptionInfo"].every((name) =>
		top.length ? top.includes(name) : hasUtf16(bytes, name),
	);
}

const OLE_FAMILIES: Array<[string, FileFormat]> = [
	["WordDocument", "doc"],
	["PowerPoint Document", "ppt"],
	["Workbook", "xls"],
	["Book", "xls"],
];
/** An Outlook message. Only the top of the container says so: a letter
 * may be attached to one, and one may be placed in a letter. */
function isOutlook(bytes: Uint8Array): boolean {
	return (
		hasUtf16(bytes, "__properties_version1.0") &&
		!!readCfb(bytes)?.children.has("__properties_version1.0")
	);
}

function oleFamily(bytes: Uint8Array): FileFormat {
	// What lies at the top of the container is the file itself. A
	// workbook with a Word object in it holds a WordDocument as well, a
	// level down.
	const top = oleTop(bytes);
	// (A directory that can't be read: whatever the bytes mention.)
	const has = (name: string) =>
		top.length ? top.includes(name) : hasUtf16(bytes, name);
	return OLE_FAMILIES.find(([name]) => has(name))?.[1] ?? "unknown";
}

/**
 * Which Office family a package is, from its [Content_Types].xml.
 * Only the MAIN part decides: a deck with a chart embeds a workbook
 * (and a report may embed a deck), so merely mentioning another
 * family's content type says nothing about the file itself.
 */
export function ooxmlFamily(xml: string): FileFormat {
	const families: Array<[FileFormat, RegExp, RegExp]> = [
		[
			"pptx",
			/(presentationml\.(presentation|slideshow|template)|ms-powerpoint\.[a-z.]+)\.main\+xml/i,
			/PartName="\/ppt\/presentation\.xml"/i,
		],
		[
			"docx",
			/(wordprocessingml\.(document|template)|ms-word\.[a-z.]+)\.main\+xml/i,
			/PartName="\/word\/document\.xml"/i,
		],
		[
			"xlsx",
			/(spreadsheetml\.(sheet|template)|ms-excel\.[a-z.]+)\.main(\+xml)?"/i,
			/PartName="\/xl\/workbook\.(xml|bin)"/i,
		],
	];
	for (const [format, mainType] of families)
		if (mainType.test(xml)) return format;
	for (const [format, , mainPart] of families)
		if (mainPart.test(xml)) return format;
	// Unusual writers: fall back to whichever family is named at all.
	if (xml.includes("presentationml")) return "pptx";
	if (xml.includes("wordprocessingml")) return "docx";
	if (xml.includes("spreadsheetml")) return "xlsx";
	return "unknown";
}

/** Pictures a comic book archive is made of. */
export const COMIC_PAGE = /\.(png|jpe?g|gif|webp|bmp|avif)$/i;
/** What else a comic archive carries: notes about it, not pages. */
const COMIC_NOTES = /(^|\/)(comicinfo\.xml|[^/]*\.(txt|nfo|sfv|url|md))$/i;

/** Documents that are a zip inside. One that holds none of its own parts
 * is a damaged document, not an archive to look through. */
const PACKED: ReadonlySet<FileFormat> = new Set<FileFormat>([
	"docx",
	"xlsx",
	"pptx",
	"odt",
	"ods",
	"odp",
	"epub",
]);

const APPLE: ReadonlySet<FileFormat> = new Set<FileFormat>([
	"pages",
	"numbers",
	"key",
]);

/** A document of Apple's Pages, Numbers or Keynote, by the files in it. */
function appleFamily(names: string[], hinted: FileFormat): FileFormat | null {
	const made = names.some(
		(n) =>
			/^Index\/.+\.iwa$/.test(n) ||
			/^(Index\.zip|index\.apxl|buildVersionHistory\.plist)$/.test(n),
	);
	if (APPLE.has(hinted)) return hinted;
	if (!made) return null;
	return names.some((n) => /^(Index\/\w*Slide|index\.apxl$)/.test(n))
		? "key"
		: "pages";
}

/** Parts only a program has (an Android or iPhone app, Java). */
const PROGRAM_PART = /^(AndroidManifest\.xml|Payload\/[^/]+\.app\/|.+\.class$)/;

function zipFamily(bytes: Uint8Array, nameHint: string): FileFormat {
	const hinted = formatFromName(nameHint);
	const names: string[] = [];
	try {
		const entries = guardedUnzip(bytes, {
			filter: (f) => {
				names.push(f.name);
				return f.name === "[Content_Types].xml" || f.name === "mimetype";
			},
		});
		const odf = entries.mimetype && latin1.decode(entries.mimetype);
		if (odf) {
			if (odf.includes("opendocument.text")) return "odt";
			if (odf.includes("opendocument.spreadsheet")) return "ods";
			if (odf.includes("opendocument.presentation")) return "odp";
			if (odf.includes("application/epub+zip")) return "epub";
		}
		const types = entries["[Content_Types].xml"];
		if (types) return ooxmlFamily(latin1.decode(types));
		const apple = appleFamily(names, hinted);
		if (apple) return apple;
		// A comic book: an archive of pictures, and little else (what is
		// said about it: ComicInfo.xml, a note, a checksum list).
		const files = names.filter(
			(n) => !n.endsWith("/") && !isJunk(n) && !COMIC_NOTES.test(n),
		);
		const pages = files.filter((n) => COMIC_PAGE.test(n));
		// A document among the pictures would be lost in a comic.
		const papers =
			extensionOf(nameHint) !== "cbz" &&
			files.some((n) => {
				const inside = formatFromName(n);
				return inside !== "unknown" && inside !== "image";
			});
		if (pages.length && !papers && pages.length >= files.length * 0.8)
			return "cbz";
	} catch {
		// Not one that can be read that way.
	}
	if (
		PACKED.has(hinted) ||
		otherKind(nameHint) ||
		names.some((n) => PROGRAM_PART.test(n))
	)
		return "unknown";
	return listZip(bytes) ? "zip" : "unknown";
}

/** What an archive carries besides its contents (a Mac's resource
 * forks, a folder's thumbnails). */
export const isJunk = (name: string) =>
	/(^|\/)(__MACOSX\/|\.|Thumbs\.db$)/i.test(name);

function looksLikeText(head: Uint8Array): boolean {
	if (head.length === 0) return true;
	let control = 0;
	for (const c of head) {
		if (c === 0) return false;
		if (c < 9 || (c > 13 && c < 32)) control++;
	}
	return control / head.length < 0.05;
}

/**
 * Decide the real format from the bytes. The name refines only what
 * bytes cannot say (CSV vs Markdown vs plain text).
 */
export function sniffFormat(buffer: ArrayBuffer, nameHint = ""): FileFormat {
	const bytes = new Uint8Array(buffer);
	const head = bytes.subarray(0, 1024);
	const hinted = formatFromName(nameHint);

	// Before the PDF header is looked for: a PDF that is the first file of a
	// ZIP, and not compressed, has its header near the start of it.
	// (An archive with nothing in it is only its own end.)
	if (
		startsWith(bytes, [0x50, 0x4b, 0x03, 0x04]) ||
		startsWith(bytes, [0x50, 0x4b, 0x05, 0x06])
	)
		return zipFamily(bytes, nameHint);
	// The PDF header may follow junk; keep its magic out of served JS.
	if (latin1.decode(head).includes(String.fromCharCode(37, 80, 68, 70, 45)))
		return "pdf";
	if (startsWith(bytes, OLE_MAGIC))
		return isOutlook(bytes) ? "msg" : oleFamily(bytes);
	if (latin1.decode(head.subarray(0, 5)) === "{\\rtf") return "rtf";
	if (sniffImageType(bytes)) return "image";
	if (isGlb(bytes)) return "glb";

	const utf16 =
		startsWith(bytes, [0xff, 0xfe]) ||
		startsWith(bytes, [0xfe, 0xff]) ||
		utf16WithoutMark(head) !== null;
	const opening = decodeText(bytes.slice(0, 8192).buffer);
	const card =
		/^\uFEFF?(?:[ \t]*\r?\n)*BEGIN:(VCARD|VCALENDAR)[ \t]*(?:\r?\n|$)/i.exec(
			opening,
		)?.[1];
	if (card) return card.toUpperCase() === "VCARD" ? "vcf" : "ics";
	if (hinted === "vcf") return "vcf";
	// Named a model but not one by its bytes: the viewer says so, which
	// is plainer than "unsupported".
	if (hinted === "glb") return "glb";
	if (!utf16 && !looksLikeText(head)) return "unknown";
	if (hinted === "csv" || hinted === "md") return hinted;
	// A bank's web page or columns of text, which Excel opens as a sheet.
	if ((hinted === "xls" || hinted === "xlsx") && isSheetText(bytes))
		return "xls";
	if (hinted === "html") return "html";
	// A text file or source code is shown as it was written, whatever is in
	// it. Any other name only says what the file was meant to be: what came
	// down as "invoice.pdf" may be a shop's page asking to sign in.
	if (hinted === "txt") return "txt";
	const named = hinted === "eml" || hinted === "msg";
	if (!named && looksLikeSavedPage(opening)) return "html";
	if ((named || hinted === "unknown") && looksLikeMail(opening, named))
		return "eml";
	if (looksLikePage(opening, hinted !== "unknown")) return "html";
	return "txt";
}
