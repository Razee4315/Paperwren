/**
 * Off-main-thread TIFF decoding (utif2): validates the IFD chain for
 * cycles and count limits, enforces the pixel budget before allocating
 * RGBA buffers, and renders PNG blobs via OffscreenCanvas when available
 * (or transfers raw RGBA bytes back to the main thread).
 */

import {
	type Ifd,
	PictureTooLarge,
	type Utif,
	drawTiff,
	shrinkFor,
} from "./tiffPixels";

// The library looks on `window` for a colour table of its own as it reads
// a CMYK page, and a worker has none: every such page failed.
(self as unknown as { window: unknown }).window ??= self;

export type TiffWorkerRequest =
	| { id: number; op: "count"; buffer: ArrayBuffer }
	| { id: number; op: "page"; buffer: ArrayBuffer; index: number };

export type TiffWorkerResponse =
	| { id: number; ok: true; count: number }
	/** `full`: the page's own size, where it is drawn smaller. */
	| { id: number; ok: true; blob: Blob; full?: PageSize }
	| {
			id: number;
			ok: true;
			rgba: ArrayBuffer;
			width: number;
			height: number;
			full?: PageSize;
	  }
	| { id: number; ok: false; error: string; large?: boolean };

export interface PageSize {
	w: number;
	h: number;
}

const MAX_TIFF_IFDS = 512;

function validateTiffIfds(buffer: ArrayBuffer): void {
	if (buffer.byteLength < 8) throw new Error("corrupt: truncated TIFF");
	const view = new DataView(buffer);
	const order = view.getUint16(0, false);
	if (order !== 0x4949 && order !== 0x4d4d)
		throw new Error("corrupt: not a TIFF");
	const little = order === 0x4949;
	if (view.getUint16(2, little) !== 42)
		throw new Error("corrupt: unsupported TIFF version");
	const visitedOffsets = new Set<number>();
	let offset = view.getUint32(4, little);
	let count = 0;
	while (offset !== 0) {
		if (visitedOffsets.has(offset)) throw new Error("corrupt: TIFF IFD cycle");
		if (++count > MAX_TIFF_IFDS) throw new Error("corrupt: too many TIFF IFDs");
		if (offset < 8 || offset + 2 > buffer.byteLength)
			throw new Error("corrupt: TIFF IFD out of bounds");
		visitedOffsets.add(offset);
		const numEntries = view.getUint16(offset, little);
		const nextPos = offset + 2 + numEntries * 12;
		if (nextPos + 4 > buffer.byteLength)
			throw new Error("corrupt: TIFF IFD truncated");
		offset = view.getUint32(nextPos, little);
	}
}

function pageIfds(ifds: Ifd[]): Ifd[] {
	return ifds.filter((ifd) => {
		const kind = (ifd.t254 as number[] | undefined)?.[0] ?? 0;
		return Boolean(ifd.t256 && ifd.t257 && (kind & 1) === 0);
	});
}

let utifPromise: Promise<Utif> | null = null;
function loadUtif(): Promise<Utif> {
	if (!utifPromise) {
		utifPromise = import("utif2").then((imported) => {
			const mod = imported as unknown as { default?: Utif } & Utif;
			return mod.default ?? mod;
		});
	}
	return utifPromise;
}

self.onmessage = async (event: MessageEvent<TiffWorkerRequest>) => {
	const req = event.data;
	try {
		validateTiffIfds(req.buffer);
		const UTIF = await loadUtif();
		const ifds = UTIF.decode(req.buffer);
		const pages = pageIfds(ifds);
		if (req.op === "count") {
			self.postMessage({
				id: req.id,
				ok: true,
				count: pages.length,
			} satisfies TiffWorkerResponse);
			return;
		}
		const ifd = pages[req.index];
		if (!ifd) throw new Error("TIFF page out of range");
		const shrink = shrinkFor(ifd);
		UTIF.decodeImage(req.buffer, ifd, ifds);
		const full = shrink > 1 ? { w: ifd.width, h: ifd.height } : undefined;

		if (typeof OffscreenCanvas !== "undefined") {
			const canvas = new OffscreenCanvas(1, 1);
			try {
				const ctx = canvas.getContext("2d");
				if (!ctx) throw new Error("no canvas");
				drawTiff(
					UTIF,
					ifd,
					shrink,
					(width, height) => {
						canvas.width = width;
						canvas.height = height;
					},
					(rgba, top, rows) =>
						ctx.putImageData(
							new ImageData(
								new Uint8ClampedArray(
									rgba.buffer as ArrayBuffer,
									rgba.byteOffset,
									rgba.byteLength,
								),
								canvas.width,
								rows,
							),
							0,
							top,
						),
				);
				ifd.data = undefined;
				const blob = await canvas.convertToBlob({ type: "image/png" });
				self.postMessage({
					id: req.id,
					ok: true,
					blob,
					full,
				} satisfies TiffWorkerResponse);
				return;
			} finally {
				canvas.width = canvas.height = 0;
			}
		}

		let drawn = new Uint8Array(0);
		const size = { width: 0, height: 0 };
		drawTiff(
			UTIF,
			ifd,
			shrink,
			(width, height) => {
				Object.assign(size, { width, height });
				drawn = new Uint8Array(width * height * 4);
			},
			(rgba, top) => drawn.set(rgba, top * size.width * 4),
		);
		ifd.data = undefined;
		(self as unknown as Worker).postMessage(
			{
				id: req.id,
				ok: true,
				rgba: drawn.buffer,
				...size,
				full,
			} satisfies TiffWorkerResponse,
			[drawn.buffer],
		);
	} catch (err) {
		self.postMessage({
			id: req.id,
			ok: false,
			error: err instanceof Error ? err.message : String(err),
			large: err instanceof PictureTooLarge,
		} satisfies TiffWorkerResponse);
	}
};
