import type { FileFormat } from "@/lib/formats";
import type { PdfStreamSource } from "@/lib/pdfRange";
import type { Position } from "@/lib/types";
import type { KeptMarks } from "./carriedMarks";

export interface ViewerProps {
	/** The file's bytes; empty when a PDF is streamed (`stream`). */
	data: ArrayBuffer;
	/** A large PDF, read a piece at a time instead of whole (PdfView
	 * only). */
	stream?: PdfStreamSource;
	name: string;
	format: FileFormat;
	position?: Position;
	onPosition: (position: Position) => void;
	onClose: () => void;
	/** False while another viewer is stacked above this one. */
	active: boolean;
	/** The file turned out not to open (a damaged PDF). Opened for the
	 * first time, it is then left out of Recent files. */
	onBroken?: () => void;
	/** Read the file again, from where the reader was: a drive that was
	 * pulled out is back. */
	onRetry?: () => void;
	/** True when the file was opened with a password. */
	passwordProtected?: boolean;
	/** The file was read again after another app changed it: what the
	 * reader had marked in the version before (PdfView only). */
	kept?: KeptMarks | null;
	/** The reader does not want it brought over. */
	onKeptDone?: () => void;
	/** Where to leave what takes the marks of this version, for the next. */
	takeMarks?: { current: (() => Promise<KeptMarks | null>) | null };
}
