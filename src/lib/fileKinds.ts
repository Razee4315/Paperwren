/**
 * Files Paperwren does not open, by what they are: so that the reader is
 * told "this is a video" and what to do, not only that it can't be done.
 * The bytes are asked first, then the name.
 */

import { extensionOf } from "./formats";
import { t } from "./i18n";

export type OtherKind =
	| "video"
	| "sound"
	| "program"
	| "archive"
	| "disk"
	| "font"
	| "drawing"
	| "design"
	| "book"
	| "document"
	| "photo"
	| "data"
	| "partial";

const EXTENSIONS: Record<OtherKind, string> = {
	video: "mp4 m4v mov avi mkv webm wmv flv 3gp 3g2 mpg mpeg ogv mts m2ts vob",
	sound: "mp3 m4a m4b aac wav ogg oga opus flac wma amr aif aiff mid midi",
	program:
		"exe msi msix appx apk apks xapk aab ipa jar com scr cmd vbs wsf hta lnk dll sys reg pif cpl appimage deb rpm pkg xpi crx",
	archive: "rar 7z tar gz tgz bz2 tbz2 xz txz zst cab arj lzh cbr cb7",
	disk: "iso img dmg vhd vhdx vmdk",
	font: "ttf otf ttc woff woff2 eot",
	drawing:
		"dwg dxf dwf dgn stp step igs iges sldprt sldasm rvt rfa skp 3dm stl obj fbx 3mf blend",
	design:
		"psd psb ai eps indd idml cdr xd sketch fig afdesign afphoto afpub xcf kra",
	book: "mobi azw azw3 azw4 kfx prc lit djvu djv",
	document:
		"xps oxps pub vsd vsdx vsdm one mpp wpd wps hwp hwpx odg odf odb pdb",
	photo: "cr2 cr3 nef arw dng raf orf rw2 pef srw jxl jp2 j2k jpx",
	data: "db sqlite sqlite3 mdb accdb pst ost dbf dat bin bak",
	partial: "crdownload part partial download opdownload",
};

const BY_NAME = new Map(
	Object.entries(EXTENSIONS).flatMap(([kind, list]) =>
		list.split(" ").map((ext) => [ext, kind as OtherKind] as const),
	),
);

/** What a file is by its name, when it is none of Paperwren's types. */
export const otherKind = (name: string): OtherKind | undefined =>
	BY_NAME.get(extensionOf(name));

/** How files begin. The first that fits says what it is. */
const BEGINNINGS: Array<[at: number, start: string, kind: OtherKind]> = [
	[0, "MZ", "program"],
	[0, "\x7fELF", "program"],
	[0, "\xcf\xfa\xed\xfe", "program"],
	[0, "\xca\xfe\xba\xbe", "program"],
	[8, "WAVE", "sound"],
	[8, "AVI ", "video"],
	[4, "ftypM4A", "sound"],
	[4, "ftypM4B", "sound"],
	[4, "ftypcrx", "photo"],
	[4, "ftyp", "video"],
	[4, "moov", "video"],
	[0, "\x1a\x45\xdf\xa3", "video"],
	[0, "\x30\x26\xb2\x75", "video"],
	[0, "FLV\x01", "video"],
	[0, "\x00\x00\x01\xba", "video"],
	[0, "\x00\x00\x01\xb3", "video"],
	[0, "ID3", "sound"],
	[0, "OggS", "sound"],
	[0, "fLaC", "sound"],
	[0, "#!AMR", "sound"],
	[0, "MThd", "sound"],
	[0, "Rar!", "archive"],
	[0, "7z\xbc\xaf", "archive"],
	[0, "\x1f\x8b", "archive"],
	[0, "BZh", "archive"],
	[0, "\xfd7zXZ", "archive"],
	[0, "\x28\xb5\x2f\xfd", "archive"],
	[0, "MSCF", "archive"],
	[0, "8BPS", "design"],
	[0, "AC10", "drawing"],
	[4, "Standard Jet DB", "data"],
	[4, "Standard ACE DB", "data"],
	[0, "SQLite format 3", "data"],
	[0, "!BDN", "data"],
	[0, "OTTO", "font"],
	[0, "ttcf", "font"],
	[0, "wOFF", "font"],
	[0, "wOF2", "font"],
	[0, "\x00\x01\x00\x00\x00", "font"],
	[0, "AT&TFORM", "book"],
	[60, "BOOKMOBI", "book"],
	[0, "\x00\x00\x00\x0cjP", "photo"],
	[0, "\x00\x00\x00\x0cJXL", "photo"],
	[0, "\xff\x0a", "photo"],
];

/** What a file that could not be opened is, when that is known. */
export function otherKindOf(
	name: string,
	bytes?: Uint8Array,
): OtherKind | undefined {
	// A download under way is that first, whatever has come of it so far.
	const named = otherKind(name);
	if (named === "partial") return named;
	if (bytes?.length) {
		const head = String.fromCharCode(...bytes.subarray(0, 80));
		const found = BEGINNINGS.find(([at, start]) => head.startsWith(start, at));
		if (found) return found[2];
	}
	return named;
}

/** What to tell the reader about it: what it is, and what to do. */
export function otherKindWords(kind: OtherKind): string {
	switch (kind) {
		case "video":
			return t("This is a video. Open it in an app that plays videos.");
		case "sound":
			return t("This is a sound file. Open it in an app that plays music.");
		case "program":
			return t(
				"This is a program or an installer, not a document. Paperwren never runs programs. If you did not expect it, delete it.",
			);
		case "archive":
			return t(
				"This is a packed archive of a kind Paperwren can't look into. Unpack it with another app, or ask for a ZIP.",
			);
		case "disk":
			return t("This is a disk image, not a document.");
		case "font":
			return t("This is a font, not a document.");
		case "drawing":
			return t(
				"This is a CAD drawing or a 3D model. Ask whoever sent it for a PDF.",
			);
		case "design":
			return t(
				"This is a design file, from Photoshop or an app like it. Ask whoever sent it for a PDF or a picture.",
			);
		case "book":
			return t(
				"This is an e-book of a kind Paperwren can't read. Look for it as EPUB or PDF.",
			);
		case "document":
			return t(
				"This is a document only the app it was made with can read. Ask whoever sent it for a PDF.",
			);
		case "photo":
			return t(
				"This is a picture of a kind Paperwren can't show. Ask whoever sent it for a JPG.",
			);
		case "data":
			return t("This file holds data for another app, not pages to read.");
		case "partial":
			return t(
				"This download has not finished. Wait for it to end, or download the file again.",
			);
	}
}

/** Kinds a computer hands to the app made for them, as a double-click
 * would. Never a program, a disk image (which can start one), or a
 * document that can hold one. */
const HANDED_ON: readonly OtherKind[] = [
	"video",
	"sound",
	"archive",
	"font",
	"drawing",
	"design",
	"book",
	"photo",
];

/** Their extensions. Matches HANDED_ON_ONLY in src-tauri/src/open.rs,
 * which has the last word: it goes by the name alone, and so does this. */
export const HANDED_ON_EXTENSIONS: string[] = HANDED_ON.flatMap((kind) =>
	EXTENSIONS[kind].split(" "),
);

/** Whether a file Paperwren can't open may be given to another app. A
 * phone asks the reader which app, so there only what could run or hold a
 * program is kept back. */
export function mayHandOn(
	name: string,
	kind: OtherKind | undefined,
	computer: boolean,
): boolean {
	if (kind === "program" || kind === "disk") return false;
	return !computer || HANDED_ON_EXTENSIONS.includes(extensionOf(name));
}

/** The media type other apps know it by. */
export function otherMime(kind: OtherKind | undefined): string {
	if (kind === "video") return "video/*";
	if (kind === "sound") return "audio/*";
	return "application/octet-stream";
}
