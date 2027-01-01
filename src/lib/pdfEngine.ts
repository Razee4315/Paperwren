/**
 * pdf.js, loaded once when a PDF is first shown or a tool needs to
 * draw one, with the files it reads shipped inside the app.
 */

import type { PDFDocumentProxy } from "pdfjs-dist";
import { isDesktop } from "./env";
import workerUrl from "./pdfWorker?worker&url";
import { DESKTOP_MAX_PIXELS, MAX_PIXELS } from "./scanDecoder";
import { ON_DESKTOP } from "./workerPlace";

/** Our worker, told where it runs: a worker cannot see `isDesktop`. */
const workerSrc = isDesktop ? workerUrl + ON_DESKTOP : workerUrl;

/** Where pdf.js finds its character maps and standard fonts: beside
 * the app (see vite.config.ts), never on the network. */
export const pdfAsset = (dir: string) =>
	new URL(`pdfjs/${dir}/`, document.baseURI).toString();

/**
 * How every PDF is opened, by the viewer and by the tools alike.
 *
 * pdf.js hands JPEG pictures to the browser's ImageDecoder wherever it
 * finds no `window.chrome`, which is the case in Android's WebView (a
 * desktop WebView2 has it). That decoder turns a picture by its EXIF
 * orientation, which a PDF must ignore: a page that is a phone photo
 * came out turned on its side on Android only (#80). pdf.js's own
 * decoder draws the picture as stored, as every other reader does.
 * In the viewer that decoder took seconds for a camera scan (#130,
 * #131), so there the browser's is used after all, through
 * scanDecoder.ts, which takes the EXIF part out first.
 *
 * A phone downscales oversized embedded images in the PDF worker rather
 * than dropping them (#104) or allocating unbounded RGBA bitmaps in the
 * WebView (#94, #106): `canvasMaxAreaInBytes` (16 MiB RGBA = 4 MP)
 * matches `ImageResizer`'s 2048px floor and keeps decoded scans aligned
 * with what a phone canvas can draw, asking `ImageResizer` to shrink
 * larger camera scans into a compact `ImageBitmap`. A tool that rewrites
 * pages into a new file (`viewing = false`) keeps full input resolution.
 * A computer keeps as many pixels as a page is ever drawn into. Without a
 * limit pdf.js finds the browser's own by making canvases of growing size.
 */
export function documentOptions(viewing = false) {
	return {
		isEvalSupported: false,
		isImageDecoderSupported: viewing,
		maxImageSize: -1,
		canvasMaxAreaInBytes: viewing
			? (isDesktop ? DESKTOP_MAX_PIXELS : MAX_PIXELS) * 4
			: -1,
		cMapUrl: pdfAsset("cmaps"),
		cMapPacked: true,
		standardFontDataUrl: pdfAsset("standard_fonts"),
	};
}

let loadedEngine: Promise<{
	pdfjs: typeof import("pdfjs-dist/legacy/build/pdf.mjs");
	viewer: typeof import("pdfjs-dist/legacy/web/pdf_viewer.mjs");
}> | null = null;

/**
 * The legacy build, not the modern one: the modern build needs a
 * Chromium from late 2023 (Promise.withResolvers and more), and phones
 * whose WebView is not kept up to date, Huawei's among them, could open
 * no PDF at all. Its worker is built by Vite (pdfWorker.ts) so it is
 * lowered and filled in the same way as the app.
 */
export function loadEngine() {
	if (!loadedEngine) {
		loadedEngine = (async () => {
			const pdfjs = await import("pdfjs-dist/legacy/build/pdf.mjs");
			pdfjs.GlobalWorkerOptions.workerSrc = workerSrc;
			startSpare();
			// pdf_viewer.mjs reads the core library from this global.
			(globalThis as { pdfjsLib?: unknown }).pdfjsLib = pdfjs;
			const viewer = await import("pdfjs-dist/legacy/web/pdf_viewer.mjs");
			return { pdfjs, viewer };
		})().catch((err) => {
			loadedEngine = null;
			throw err;
		});
	}
	return loadedEngine;
}

/**
 * A worker started before it is needed. Starting one (fetching and
 * compiling pdf.js's worker script) is a good part of the wait for a
 * first page; with one ready, the document chosen next skips it. Each
 * document still has a worker of its own, ended with it.
 */
let spare: Worker | null = null;
let refill = 0;
let idleTimer = 0;
let activeDocs = 0;
const SPARE_AFTER = 5000;
/** Terminate an unused spare worker after the last PDF closes. */
const SPARE_IDLE_MS = 60_000;

function lowMemory(): boolean {
	const mem = (navigator as Navigator & { deviceMemory?: number }).deviceMemory;
	return typeof mem === "number" && mem <= 4;
}

/** Phones skip the idle spare worker: an extra PDF worker holds ~25–40 MiB
 * in the Android WebView renderer process even on high-RAM phones (#106). */
function canSpare(): boolean {
	return isDesktop && !lowMemory();
}

function dropSpare() {
	window.clearTimeout(refill);
	refill = 0;
	if (spare) {
		spare.terminate();
		spare = null;
	}
}

function scheduleIdle() {
	window.clearTimeout(idleTimer);
	idleTimer = window.setTimeout(() => {
		idleTimer = 0;
		if (activeDocs === 0) dropSpare();
	}, SPARE_IDLE_MS);
}

function startSpare() {
	if (spare || typeof Worker === "undefined" || !canSpare() || activeDocs > 1)
		return;
	try {
		spare = new Worker(workerSrc, { type: "module" });
		if (activeDocs === 0) scheduleIdle();
	} catch {
		spare = null;
	}
}

type Engine = Awaited<ReturnType<typeof loadEngine>>["pdfjs"];
type PdfWorker = InstanceType<Engine["PDFWorker"]>;

/** The worker for a document the viewer opens: the spare when there is
 * one (`worker` for getDocument; `release` ends it with the document),
 * else nothing, and pdf.js starts its own as usual. */
export function documentWorker(pdfjs: Engine): {
	worker?: PdfWorker;
	release: () => void;
} {
	activeDocs++;
	window.clearTimeout(idleTimer);
	idleTimer = 0;
	const port = spare;
	spare = null;
	// The next one, once this document has had the computer to itself,
	// unless multiple PDFs are open or the device has little memory.
	window.clearTimeout(refill);
	refill = 0;
	if (activeDocs <= 1 && canSpare())
		refill = window.setTimeout(startSpare, SPARE_AFTER);

	let released = false;
	const markClosed = () => {
		if (released) return;
		released = true;
		activeDocs = Math.max(0, activeDocs - 1);
		if (activeDocs === 0) scheduleIdle();
	};
	if (!port) return { release: markClosed };
	let worker: PdfWorker;
	try {
		// (pdf.js types the port as never given; it takes a Worker.)
		worker = new pdfjs.PDFWorker({ port: port as never });
	} catch {
		port.terminate();
		return { release: markClosed };
	}
	return {
		worker,
		release: () => {
			if (released) return;
			worker.destroy();
			port.terminate();
			markClosed();
		},
	};
}

/** A PDF opened for drawing its pages (a tool's thumbnails, Fill &
 * sign from a tool). pdf.js is handed a copy: the bytes stay usable. */
export async function openPdf(
	bytes: Uint8Array,
	password?: string,
): Promise<PDFDocumentProxy> {
	const { pdfjs } = await loadEngine();
	return pdfjs.getDocument({
		...documentOptions(),
		data: bytes.slice(),
		password,
	}).promise;
}
