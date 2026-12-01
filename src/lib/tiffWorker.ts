/**
 * Off-main-thread TIFF decoding (utif2): validates the IFD chain for
 * cycles and count limits, enforces the pixel budget before allocating
 * RGBA buffers, and renders PNG blobs via OffscreenCanvas when available
 * (or transfers raw RGBA bytes back to the main thread).
 */

interface Ifd {
	width: number;
	height: number;
	[tag: string]: unknown;
}
interface Utif {
	decode(buffer: ArrayBuffer): Ifd[];
	decodeImage(buffer: ArrayBuffer, ifd: Ifd, ifds?: Ifd[]): void;
	toRGBA8(ifd: Ifd): Uint8Array;
}

export type TiffWorkerRequest =
	| { id: number; op: "count"; buffer: ArrayBuffer }
	| { id: number; op: "page"; buffer: ArrayBuffer; index: number };

export type TiffWorkerResponse =
	| { id: number; ok: true; count: number }
	| { id: number; ok: true; blob: Blob }
	| {
			id: number;
			ok: true;
			rgba: ArrayBuffer;
			width: number;
			height: number;
	  }
	| { id: number; ok: false; error: string };

const MAX_TIFF_IFDS = 512;
const MAX_TIFF_PIXELS = 32_000_000;
const MAX_TIFF_DIM = 16_384;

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

function checkDimensions(width: number, height: number): void {
	if (
		!Number.isFinite(width) ||
		!Number.isFinite(height) ||
		width <= 0 ||
		height <= 0 ||
		width > MAX_TIFF_DIM ||
		height > MAX_TIFF_DIM ||
		width * height > MAX_TIFF_PIXELS
	) {
		throw new Error("TIFF image exceeds pixel budget");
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
		const tagW = (ifd.t256 as number[] | undefined)?.[0] ?? 0;
		const tagH = (ifd.t257 as number[] | undefined)?.[0] ?? 0;
		checkDimensions(tagW, tagH);
		UTIF.decodeImage(req.buffer, ifd, ifds);
		checkDimensions(ifd.width, ifd.height);
		const rgba = UTIF.toRGBA8(ifd);
		(ifd as { data?: unknown }).data = undefined;

		if (typeof OffscreenCanvas !== "undefined") {
			const canvas = new OffscreenCanvas(ifd.width, ifd.height);
			try {
				const ctx = canvas.getContext("2d");
				if (!ctx) throw new Error("no canvas");
				const pixels = new Uint8ClampedArray(
					rgba.buffer as ArrayBuffer,
					rgba.byteOffset,
					rgba.byteLength,
				);
				ctx.putImageData(new ImageData(pixels, ifd.width, ifd.height), 0, 0);
				const blob = await canvas.convertToBlob({ type: "image/png" });
				self.postMessage({
					id: req.id,
					ok: true,
					blob,
				} satisfies TiffWorkerResponse);
				return;
			} finally {
				canvas.width = canvas.height = 0;
			}
		}

		const copy = new Uint8Array(rgba.byteLength);
		copy.set(rgba);
		(self as unknown as Worker).postMessage(
			{
				id: req.id,
				ok: true,
				rgba: copy.buffer,
				width: ifd.width,
				height: ifd.height,
			} satisfies TiffWorkerResponse,
			[copy.buffer],
		);
	} catch (err) {
		self.postMessage({
			id: req.id,
			ok: false,
			error: err instanceof Error ? err.message : String(err),
		} satisfies TiffWorkerResponse);
	}
};
