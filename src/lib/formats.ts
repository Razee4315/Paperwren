/**
 * The format registry: every file type Paperwren opens, its family,
 * names and media types. Recognising a file from its bytes lives in
 * sniff.ts, which only the viewer needs (it brings the unzip code).
 */

import { msg, t } from "./i18n";

export type FileFormat =
	| "pdf"
	| "docx"
	| "doc"
	| "odt"
	| "rtf"
	| "epub"
	| "xlsx"
	| "xls"
	| "ods"
	| "csv"
	| "pptx"
	| "ppt"
	| "odp"
	| "md"
	| "vcf"
	| "txt"
	| "image"
	| "cbz"
	| "glb"
	| "html"
	| "eml"
	| "msg"
	| "ics"
	| "zip"
	| "pages"
	| "numbers"
	| "key"
	| "unknown";

/** The family drives colour, icon, and filter chips. */
export type FormatKind =
	| "pdf"
	| "doc"
	| "sheet"
	| "slides"
	| "text"
	| "image"
	| "other";

export const ALL_FORMATS: FileFormat[] = [
	"pdf",
	"docx",
	"doc",
	"odt",
	"rtf",
	"epub",
	"xlsx",
	"xls",
	"ods",
	"csv",
	"pptx",
	"ppt",
	"odp",
	"md",
	"vcf",
	"txt",
	"image",
	"cbz",
	"glb",
	"html",
	"eml",
	"msg",
	"ics",
	"zip",
	"pages",
	"numbers",
	"key",
	"unknown",
];

/** Source code and configuration, shown as text with its syntax
 * coloured (viewer/TextView.tsx). */
export const CODE_EXTENSIONS = [
	"js",
	"mjs",
	"cjs",
	"jsx",
	"ts",
	"tsx",
	"py",
	"rb",
	"go",
	"rs",
	"java",
	"kt",
	"kts",
	"swift",
	"c",
	"h",
	"cpp",
	"cc",
	"hpp",
	"cs",
	"php",
	"sh",
	"bash",
	"zsh",
	"ps1",
	"bat",
	"sql",
	"css",
	"scss",
	"less",
	"vue",
	"toml",
	"gradle",
	"dart",
	"lua",
	"r",
	"pl",
	"diff",
	"patch",
	"properties",
	"conf",
	"cfg",
	"env",
	"csproj",
	"plist",
];

/** Code a system may run when its default app opens it (a script):
 * shown here as text, never handed to another app. Matches
 * SCRIPT_EXTENSIONS in src-tauri/src/open.rs. */
export const SCRIPT_EXTENSIONS = [
	"js",
	"mjs",
	"cjs",
	"py",
	"rb",
	"pl",
	"php",
	"sh",
	"bash",
	"zsh",
	"ps1",
	"bat",
	"kts",
	"lua",
	"r",
];

/** Other files that can run something where they are opened (a page in a
 * browser, a macro, a build): shown here, never handed on by a computer.
 * Matches NOT_HANDED_OFF in src-tauri/src/open.rs. */
export const KEPT_EXTENSIONS = [
	"html",
	"htm",
	"xhtml",
	"mht",
	"mhtml",
	"svg",
	"docm",
	"dotm",
	"xlsm",
	"xlsb",
	"xltm",
	"pptm",
	"ppsm",
	"potm",
	"csproj",
	"gradle",
];

const EXTENSIONS: Record<string, FileFormat> = {
	pdf: "pdf",
	docx: "docx",
	docm: "docx",
	dotx: "docx",
	dotm: "docx",
	doc: "doc",
	dot: "doc",
	odt: "odt",
	ott: "odt",
	rtf: "rtf",
	epub: "epub",
	xlsx: "xlsx",
	xlsm: "xlsx",
	xlsb: "xlsx",
	xltx: "xlsx",
	xltm: "xlsx",
	xls: "xls",
	xlt: "xls",
	ods: "ods",
	ots: "ods",
	csv: "csv",
	tsv: "csv",
	pptx: "pptx",
	pptm: "pptx",
	ppsx: "pptx",
	ppsm: "pptx",
	potx: "pptx",
	potm: "pptx",
	ppt: "ppt",
	pps: "ppt",
	pot: "ppt",
	odp: "odp",
	otp: "odp",
	md: "md",
	markdown: "md",
	vcf: "vcf",
	txt: "txt",
	text: "txt",
	log: "txt",
	json: "txt",
	xml: "txt",
	yml: "txt",
	yaml: "txt",
	ini: "txt",
	png: "image",
	jpg: "image",
	jpeg: "image",
	// What Windows often calls a photo saved from a web page.
	jfif: "image",
	gif: "image",
	webp: "image",
	bmp: "image",
	svg: "image",
	avif: "image",
	heic: "image",
	heif: "image",
	tif: "image",
	tiff: "image",
	cbz: "cbz",
	glb: "glb",
	html: "html",
	htm: "html",
	xhtml: "html",
	mht: "html",
	mhtml: "html",
	eml: "eml",
	msg: "msg",
	ics: "ics",
	zip: "zip",
	pages: "pages",
	numbers: "numbers",
	key: "key",
	...Object.fromEntries(CODE_EXTENSIONS.map((ext) => [ext, "txt" as const])),
};

/** Extensions offered by the file picker. */
export const PICKER_EXTENSIONS = Object.keys(EXTENSIONS);

export function extensionOf(name: string): string {
	const dot = name.lastIndexOf(".");
	return dot > 0 ? name.slice(dot + 1).toLowerCase() : "";
}

export function formatFromName(name: string): FileFormat {
	return EXTENSIONS[extensionOf(name)] ?? "unknown";
}

export function kindOf(format: FileFormat): FormatKind {
	switch (format) {
		case "pdf":
			return "pdf";
		case "docx":
		case "doc":
		case "odt":
		case "rtf":
		case "epub":
		case "pages":
			return "doc";
		case "xlsx":
		case "xls":
		case "ods":
		case "csv":
		case "numbers":
			return "sheet";
		case "pptx":
		case "ppt":
		case "odp":
		case "key":
			return "slides";
		case "md":
		case "vcf":
		case "ics":
		case "html":
		case "eml":
		case "msg":
		case "txt":
			return "text";
		case "image":
		case "cbz":
			return "image";
		default:
			return "other";
	}
}

const MB = 1024 * 1024;

/**
 * The size above which opening a file is slow, or more than a phone
 * can hold: the reader is asked first. A PDF is drawn page by page, so
 * it can be far larger than an Office file, which is unpacked and laid
 * out whole (and is several times its size once unpacked).
 */
export function largeFileLimit(format: FileFormat): number {
	switch (kindOf(format)) {
		case "pdf":
			return 200 * MB;
		case "image":
			return 60 * MB;
		case "other":
			return 100 * MB;
		default:
			return 40 * MB;
	}
}

/** Cumulative byte cap (250 MiB) for whole-file reads when a provider
 * omits or cannot report size upfront. Matches MAX_INGEST_BYTES on Android. */
export const MAX_WHOLE_READ_BYTES = 250 * MB;

/** True when a provider did not report a file's byte size (negative or
 * non-finite). Distinct from a known 0-byte file. */
export function isUnknownSize(size: number): boolean {
	return !Number.isFinite(size) || size < 0;
}

/** Going by the name: the bytes have not been read yet. An unknown
 * size (some providers do not say) is never called large here; whole-file
 * reads enforce MAX_WHOLE_READ_BYTES separately. */
export function isLargeFile(name: string, size: number): boolean {
	return size > largeFileLimit(formatFromName(name));
}

const KIND_LABEL: Record<FormatKind, string> = {
	pdf: msg("PDF"),
	doc: msg("Documents"),
	sheet: msg("Sheets"),
	slides: msg("Slides"),
	text: msg("Text"),
	image: msg("Pictures"),
	other: msg("Other"),
};

/** A family's name, in the interface language. */
export const kindLabel = (kind: FormatKind): string => t(KIND_LABEL[kind]);

export function formatLabel(format: FileFormat): string {
	return format === "unknown"
		? "FILE"
		: format === "image"
			? "IMG"
			: format.toUpperCase();
}

const FRIENDLY: Record<string, string> = {
	html: "Web page",
	eml: "Email",
	msg: "Email",
	ics: "Calendar",
	zip: "ZIP",
	pdf: "PDF document",
	doc: "Document",
	sheet: "Spreadsheet",
	slides: "Presentation",
	text: "Text file",
	image: "Picture",
	other: "File",
};

/** True for names that are really provider ids ("1234",
 * "msf:1234", "document:5521", "image%3A88"): no word in any script
 * ("договор", "报告" and "عقد" are words; one Chinese or Japanese
 * character can be one too). */
export function isOpaqueName(name: string): boolean {
	const stem = name.replace(/\.[a-z0-9]{1,5}$/i, "");
	if (!stem.trim()) return true;
	return !/\p{L}{2,}|[\p{Script=Han}\p{Script=Hiragana}\p{Script=Katakana}\p{Script=Hangul}]/u.test(
		stem.replace(/^(msf|document|raw|primary|image|video|audio)(%3a|:)/i, ""),
	);
}

/**
 * The name shown for a file whose provider did not tell us one.
 * A real name keeps its words and gains the right extension; an
 * opaque id becomes "PDF document.pdf" instead of "1234".
 */
export function friendlyName(raw: string, format: FileFormat): string {
	// A picture's real type is in its bytes, not in "image".
	const ext = format === "unknown" || format === "image" ? "" : `.${format}`;
	if (isOpaqueName(raw))
		return `${FRIENDLY[format] ?? FRIENDLY[kindOf(format)]}${ext}`;
	return extensionOf(raw) ? raw : `${raw}${ext}`;
}

const MIME: Record<FileFormat, string> = {
	pdf: "application/pdf",
	docx: "application/vnd.openxmlformats-officedocument.wordprocessingml.document",
	doc: "application/msword",
	odt: "application/vnd.oasis.opendocument.text",
	rtf: "application/rtf",
	epub: "application/epub+zip",
	xlsx: "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
	xls: "application/vnd.ms-excel",
	ods: "application/vnd.oasis.opendocument.spreadsheet",
	csv: "text/csv",
	pptx: "application/vnd.openxmlformats-officedocument.presentationml.presentation",
	ppt: "application/vnd.ms-powerpoint",
	odp: "application/vnd.oasis.opendocument.presentation",
	md: "text/markdown",
	vcf: "text/vcard",
	txt: "text/plain",
	image: "image/*",
	cbz: "application/vnd.comicbook+zip",
	glb: "model/gltf-binary",
	html: "text/html",
	eml: "message/rfc822",
	msg: "application/vnd.ms-outlook",
	ics: "text/calendar",
	zip: "application/zip",
	pages: "application/vnd.apple.pages",
	numbers: "application/vnd.apple.numbers",
	key: "application/vnd.apple.keynote",
	unknown: "application/octet-stream",
};

const IMAGE_MIME: Record<string, string> = {
	png: "image/png",
	jpg: "image/jpeg",
	jpeg: "image/jpeg",
	jfif: "image/jpeg",
	gif: "image/gif",
	webp: "image/webp",
	bmp: "image/bmp",
	svg: "image/svg+xml",
	avif: "image/avif",
	heic: "image/heic",
	heif: "image/heif",
	tif: "image/tiff",
	tiff: "image/tiff",
};

/** The media type other apps expect for a file of this format. A
 * picture's exact type comes from its name, and so does a web page saved
 * with its pictures in one file. */
export function mimeOf(format: FileFormat, name = ""): string {
	const ext = extensionOf(name);
	if (format === "image") return IMAGE_MIME[ext] ?? MIME.image;
	if (ext === "mht" || ext === "mhtml") return "multipart/related";
	return MIME[format];
}
