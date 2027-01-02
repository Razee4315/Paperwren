/**
 * Tesseract in a worker of its own, so a page being read never holds up
 * the screen. It works on files in the module's own memory and has no
 * way of reaching the network.
 */

import plainWasm from "tesseract.js-core/tesseract-core-lstm.wasm?url";
import simdWasm from "tesseract.js-core/tesseract-core-simd-lstm.wasm?url";
import {
	type OcrData,
	type OcrReply,
	type OcrRequest,
	cleanPage,
	linesOfTable,
} from "./ocr";

/** A wasm module of one SIMD instruction: valid only where the engine
 * has SIMD (Chrome 91). An older WebView gets the plain build, slower
 * but the same words. */
const SIMD = new Uint8Array([
	0, 97, 115, 109, 1, 0, 0, 0, 1, 5, 1, 96, 0, 1, 123, 3, 2, 1, 0, 10, 10, 1, 8,
	0, 65, 0, 253, 15, 253, 98, 11,
]);
const hasSimd = () => {
	try {
		return WebAssembly.validate(SIMD);
	} catch {
		return false;
	}
};

async function loadCore(): Promise<{ factory: Factory; wasm: string }> {
	if (hasSimd()) {
		// @ts-expect-error the core ships no types
		const m = await import("tesseract.js-core/tesseract-core-simd-lstm.js");
		return { factory: m.default, wasm: simdWasm };
	}
	// @ts-expect-error the core ships no types
	const m = await import("tesseract.js-core/tesseract-core-lstm.js");
	return { factory: m.default, wasm: plainWasm };
}

interface Api {
	Init(path: null, language: string, engine: number): number;
	SetVariable(name: string, value: string): boolean;
	SetImageFile(exif: number, angle: number): number;
	Recognize(monitor: null): number;
	GetTSVText(page: number): string;
}

interface Core {
	FS: {
		writeFile(path: string, data: Uint8Array): void;
		unlink(path: string): void;
	};
	TessBaseAPI: new () => Api;
}

type Factory = (options: {
	locateFile: () => string;
	TesseractProgress: (percent: number) => void;
}) => Promise<unknown>;

/** Tesseract's neural network engine, the only one in this build. */
const LSTM = 1;
/** Find the page's own layout: blocks, columns and lines. */
const AUTO_LAYOUT = "3";

let core: Core | null = null;
let api: Api | null = null;

const post = (reply: OcrReply) => self.postMessage(reply);

async function start(files: OcrData[]) {
	const { factory, wasm } = await loadCore();
	core = (await factory({
		locateFile: () => wasm,
		// The engine says how far through a page it is as it reads.
		TesseractProgress: (percent: number) => post({ kind: "progress", percent }),
	})) as Core;
	const names = files.map(({ name }) => name);
	for (const { name, data } of files)
		core.FS.writeFile(`./${name}.traineddata`, new Uint8Array(data));
	api = new core.TessBaseAPI();
	// Both models share one layout pass. Release the input files as soon
	// as Tesseract has loaded them into its own memory.
	try {
		if (api.Init(null, names.join("+"), LSTM))
			throw new Error("language not loaded");
	} finally {
		for (const name of names) core.FS.unlink(`./${name}.traineddata`);
	}
}

/** The picture with its shading and speckle cleaned away, as a JPEG. */
async function cleaned(picture: Uint8Array): Promise<Uint8Array> {
	const bitmap = await createImageBitmap(
		new Blob([picture as BlobPart], { type: "image/jpeg" }),
	);
	let canvas: OffscreenCanvas | undefined;
	try {
		canvas = new OffscreenCanvas(bitmap.width, bitmap.height);
		const context = canvas.getContext("2d", { willReadFrequently: true });
		if (!context) throw new Error("no canvas");
		context.drawImage(bitmap, 0, 0);
		const image = context.getImageData(0, 0, canvas.width, canvas.height);
		cleanPage(image.data, image.width, image.height);
		context.putImageData(image, 0, 0);
		const blob = await canvas.convertToBlob({
			type: "image/jpeg",
			quality: 0.9,
		});
		return new Uint8Array(await blob.arrayBuffer());
	} finally {
		bitmap.close();
		// A page's pixels are let go now, not when the worker ends.
		if (canvas) canvas.width = canvas.height = 0;
	}
}

function recognize(picture: Uint8Array, layout: string): string {
	if (!core || !api) throw new Error("not started");
	api.SetVariable("tessedit_pageseg_mode", layout);
	core.FS.writeFile("/input", picture);
	let failed: boolean;
	try {
		failed = api.SetImageFile(1, 0) === 1;
	} finally {
		// Tesseract has read the file into its own picture: the copy in
		// its memory file system is not kept beside it for the next page.
		try {
			core.FS.unlink("/input");
		} catch {
			// Already gone.
		}
	}
	if (failed) throw new Error("picture not read");
	if (api.Recognize(null) < 0) throw new Error("recognition failed");
	return api.GetTSVText(0);
}

async function read(picture: Uint8Array): Promise<string> {
	// Some WebViews can run Tesseract but cannot encode an OffscreenCanvas.
	const prepared = await cleaned(picture).catch(() => picture);
	const table = recognize(prepared, AUTO_LAYOUT);
	if (linesOfTable(table, 1, 1).length) return table;
	// Isolated labels and short lines can be rejected as background by
	// automatic layout. Sparse text mode also keeps thin, unblurred strokes.
	return recognize(picture, "11");
}

self.onmessage = async ({ data: request }: MessageEvent<OcrRequest>) => {
	if (request.kind === "start") {
		try {
			await start(request.files);
			post({ kind: "ready" });
		} catch (err) {
			post({ kind: "failed", message: String(err) });
		}
		return;
	}
	try {
		post({ kind: "read", id: request.id, table: await read(request.picture) });
	} catch (err) {
		post({ kind: "failed", id: request.id, message: String(err) });
	}
};
