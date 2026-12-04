/**
 * A large PDF read a piece at a time. Read whole, a 350 MB file was held
 * three or four times over (Rust, the IPC message, the page, pdf.js's
 * worker) and the app ended (#97). pdf.js asks only for the pieces it
 * needs to draw what is on show, through a range transport, and the
 * file is never held whole.
 *
 * On a computer, and for a managed copy on a phone, Rust reads the
 * pieces (`read_file_range`, raw bytes). A phone's content:// document
 * is read by MainActivity (`readRange`, base64). Where neither can,
 * the file is read whole as before.
 */

import type { PDFDataRangeTransport } from "pdfjs-dist";
import { isDesktop, isTauri } from "./env";
import type { Reopen } from "./types";

/** What the viewer reads a streamed PDF through. */
export interface PdfStreamSource {
	/** The file's size in bytes. */
	size: number;
	/** `length` bytes from `offset`; fewer only at the end of the file. */
	readRange(offset: number, length: number): Promise<Uint8Array>;
	/** The same bytes `fileSample` in docMarks.ts takes of the whole
	 * file, so the marks of a document keep their key. */
	readSample(): Promise<Uint8Array>;
	/** Release any native descriptor kept open for range reads. */
	close?(): void;
}

/** A PDF larger than this is streamed: its first page shows before the
 * rest is read, and a file of any size opens. Desktop uses a higher
 * threshold (8 MiB) so small/medium files rebuilt on disk (e.g. LaTeX)
 * keep a consistent in-memory copy while large files stream. */
export const STREAM_OVER = isDesktop ? 8 * 1024 * 1024 : 2 * 1024 * 1024;
/** pdf.js's piece size, and the one asked for here. Using 256 KiB cuts
 * IPC / JNI bridge roundtrips ~4x on large streamed PDFs while keeping
 * mobile chunks comfortably under BRIDGE_PIECE (1 MiB). */
export const RANGE_CHUNK = 256 * 1024;
/** As in docMarks.ts: the first and last MiB name a file. */
const SAMPLE = 1 << 20;
/** The most asked of Rust in one call (its own cap is the same). */
const RUST_PIECE = 4 * 1024 * 1024;
/** The most asked of MainActivity in one call. Its answer is
 * synchronous, so each piece is kept short. */
const BRIDGE_PIECE = 1024 * 1024;

type AndroidExtras = NonNullable<Window["__paperwrenAndroidExtras"]>;
type RangeBridge = Required<Pick<AndroidExtras, "readRange" | "fileSize">> &
	Pick<AndroidExtras, "closeRange">;

const bridge = (): AndroidExtras | undefined =>
	typeof window === "undefined" ? undefined : window.__paperwrenAndroidExtras;

/** Whether this file can be read a piece at a time here. */
export function canStream(reopen: Reopen): boolean {
	if (!isTauri) return false;
	if (reopen.kind === "path" || reopen.kind === "managed") return true;
	if (reopen.kind === "uri") {
		const b = bridge();
		return !!b?.readRange && !!b.fileSize;
	}
	return false;
}

function fromBase64(text: string): Uint8Array {
	const raw = atob(text);
	const out = new Uint8Array(raw.length);
	for (let i = 0; i < raw.length; i++) out[i] = raw.charCodeAt(i);
	return out;
}

const nextTask = () => new Promise<void>((done) => window.setTimeout(done, 0));

/** One read of at most `piece` bytes, and the size of the file. */
type Reader = {
	size: number;
	piece: number;
	read(offset: number, length: number): Promise<Uint8Array>;
	/** Synchronous reads give the page a turn between pieces. */
	yields: boolean;
	close?(): void;
};

let coreApi: Promise<typeof import("@tauri-apps/api/core")> | null = null;

/** Readers open on each path. Rust keeps one open file a path
 * (`RangeCache`), so it is let go only when the last reader of that
 * path closes: a document open in two places is not cut off. */
const readersOn = new Map<string, number>();

async function rustReader(path: string): Promise<Reader> {
	if (!coreApi) coreApi = import("@tauri-apps/api/core");
	const { invoke } = await coreApi;
	const size = await invoke<number>("file_size", { path });
	readersOn.set(path, (readersOn.get(path) ?? 0) + 1);
	let closed = false;
	return {
		size,
		piece: RUST_PIECE,
		yields: false,
		async read(offset, length) {
			const bytes = await invoke<ArrayBuffer | number[]>("read_file_range", {
				path,
				offset,
				length,
			});
			return bytes instanceof ArrayBuffer
				? new Uint8Array(bytes)
				: Uint8Array.from(bytes);
		},
		// Rust kept the file open for the next piece; on Windows its folder
		// could not be renamed, nor a USB drive ejected, until another PDF
		// was read. Closing twice does nothing.
		close() {
			if (closed) return;
			closed = true;
			const left = (readersOn.get(path) ?? 1) - 1;
			if (left > 0) {
				readersOn.set(path, left);
				return;
			}
			readersOn.delete(path);
			invoke("close_file_range", { path }).catch(() => {});
		},
	};
}

function bridgeReader(uri: string, b: RangeBridge): Reader {
	const size = b.fileSize(uri);
	if (!(size >= 0)) throw new Error("size unknown");
	return {
		size,
		piece: BRIDGE_PIECE,
		yields: true,
		async read(offset, length) {
			const text = b.readRange(uri, offset, length);
			if (text == null) throw new Error("unreadable");
			return fromBase64(text);
		},
		close() {
			try {
				b.closeRange?.(uri);
			} catch {
				// Older shells may not expose closeRange.
			}
		},
	};
}

/** A source for the file, or null when it cannot be read in pieces here
 * (the caller reads it whole). Asking costs one size query. */
export async function streamSource(
	reopen: Reopen,
): Promise<PdfStreamSource | null> {
	if (!canStream(reopen)) return null;
	let reader: Reader;
	if (reopen.kind === "uri") {
		const b = bridge();
		if (!b?.readRange || !b.fileSize) return null;
		reader = bridgeReader(reopen.uri, {
			readRange: b.readRange.bind(b),
			fileSize: b.fileSize.bind(b),
			closeRange: b.closeRange?.bind(b),
		});
	} else if (reopen.kind === "path" || reopen.kind === "managed") {
		reader = await rustReader(reopen.path);
	} else return null;
	const { size } = reader;
	if (!Number.isFinite(size) || size <= 0) {
		reader.close?.();
		return null;
	}

	const readRange = async (offset: number, length: number) => {
		const end = Math.min(size, offset + Math.max(0, length));
		if (end <= offset) return new Uint8Array(0);
		// One piece, as most of pdf.js's asks are: its bytes as they
		// came, with no second buffer to copy them into.
		if (end - offset <= reader.piece) {
			const got = await reader.read(offset, end - offset);
			if (got.byteLength !== end - offset) throw new Error("short read");
			return got;
		}
		const out = new Uint8Array(end - offset);
		let at = offset;
		while (at < end) {
			if (reader.yields && at > offset) await nextTask();
			const want = Math.min(reader.piece, end - at);
			const got = await reader.read(at, want);
			// A short read before the end means the file changed under us.
			if (got.byteLength !== want) throw new Error("short read");
			out.set(got, at - offset);
			at += want;
		}
		return out;
	};

	const readSample = async () => {
		const tail = new TextEncoder().encode(`:${size}`);
		const whole = size <= SAMPLE * 2;
		const body = whole ? size : SAMPLE * 2;
		const out = new Uint8Array(body + tail.length);
		if (whole) out.set(await readRange(0, size));
		else {
			// The head and the tail at once: two waits on the disk, not
			// one after the other.
			const [head, end] = await Promise.all([
				readRange(0, SAMPLE),
				readRange(size - SAMPLE, SAMPLE),
			]);
			out.set(head);
			out.set(end, SAMPLE);
		}
		out.set(tail, body);
		return out;
	};

	return { size, readRange, readSample, close: () => reader.close?.() };
}

/**
 * A source for the file when it is a PDF larger than `over`, else null
 * and the caller reads it whole. Its first KiB is read to be sure it is a
 * PDF (`isPdf`; the header may follow some junk). A source not handed on
 * is closed here: asking for it opened the file (Rust's `RangeCache`, a
 * phone's descriptor), and nothing else would close it.
 */
export async function largePdfSource(
	reopen: Reopen,
	isPdf: (head: ArrayBuffer) => boolean,
	over: number = STREAM_OVER,
): Promise<PdfStreamSource | null> {
	const stream = await streamSource(reopen);
	if (!stream) return null;
	try {
		if (stream.size > over) {
			const head = (await stream.readRange(0, 1024)).slice()
				.buffer as ArrayBuffer;
			if (isPdf(head)) return stream;
		}
	} catch (err) {
		stream.close?.();
		throw err;
	}
	stream.close?.();
	return null;
}

/** What `getDocument` is given for a streamed PDF. */
export const STREAM_OPTIONS = {
	rangeChunkSize: RANGE_CHUNK,
	// Only what is drawn is read: no reading ahead of the reader...
	disableAutoFetch: true,
	// ...and no reading of the whole file from the start.
	disableStream: true,
} as const;

/**
 * pdf.js's range transport over a source. Each request is answered once,
 * with all its bytes, at the offset it asked from (pdf.js matches the
 * answer to the request by that). A read that fails is reported through
 * `onError`: pdf.js itself would only wait.
 */
export function createRangeTransport(
	pdfjs: { PDFDataRangeTransport: typeof PDFDataRangeTransport },
	source: PdfStreamSource,
	onError: (err: unknown) => void,
): PDFDataRangeTransport {
	class Transport extends pdfjs.PDFDataRangeTransport {
		private ended = false;

		requestDataRange(begin: number, end: number) {
			source.readRange(begin, end - begin).then(
				(chunk) => {
					if (this.ended) return;
					try {
						this.onDataRange(begin, chunk);
					} catch {
						// The request was given up meanwhile (the page moved on).
					}
				},
				(err) => {
					if (!this.ended) onError(err);
				},
			);
		}

		abort() {
			if (this.ended) return;
			this.ended = true;
			source.close?.();
		}
	}
	return new Transport(source.size, null);
}
