/**
 * The reader for each kind of document, each a chunk of its own: opening
 * a spreadsheet never loads pdf.js.
 *
 * A file's name says which one it needs, so that one, and the engine
 * behind it, is asked for with the file (`fetchReader`). They used to
 * follow one after another: the screen, then the bytes, then the reader,
 * then its engine, then its worker.
 */
import { type FileFormat, formatFromName } from "@/lib/formats";
import type { ComponentType } from "react";
import type { ViewerProps } from "./types";

type Load = () => Promise<{ default: ComponentType<ViewerProps> }>;

const sheet: Load = () => import("./SheetView");
const slides: Load = () => import("./SlidesView");
const reflow: Load = () => import("./ReflowView");
const text: Load = () => import("./TextView");
const image: Load = () => import("./ImageView");

export const READERS: Partial<Record<FileFormat, Load>> = {
	pdf: () => import("./PdfView"),
	docx: () => import("./DocxView"),
	xlsx: sheet,
	xls: sheet,
	ods: sheet,
	csv: sheet,
	pptx: slides,
	ppt: slides,
	odp: slides,
	doc: reflow,
	odt: reflow,
	rtf: reflow,
	epub: () => import("./EpubView"),
	md: text,
	txt: text,
	vcf: () => import("./ContactsView"),
	glb: () => import("./ModelView"),
	image,
	cbz: image,
};

/** What a reader itself waits for once it has the bytes. */
const worker = () => import("./runWorker").then((m) => m.readyWorker());
const ENGINES: Partial<Record<FileFormat, () => Promise<unknown>>> = {
	pdf: () => import("@/lib/pdfEngine").then((m) => m.loadEngine()),
	docx: () => import("docx-preview"),
	epub: () => import("@/lib/epub"),
	xlsx: worker,
	xls: worker,
	ods: worker,
	csv: worker,
	doc: worker,
	ppt: worker,
};

/** Ask for all that a file of this name will need. One whose bytes turn
 * out to be something else still opens; it only has not been helped. */
export function fetchReader(name: string) {
	const format = formatFromName(name);
	// A failure is met again, and said, by the screen that needs it.
	READERS[format]?.().catch(() => {});
	ENGINES[format]?.().catch(() => {});
}
