/**
 * What a TIFF's page costs to show, and how its pixels are drawn: a band
 * at a time, and smaller where the whole would be too much. Shared by the
 * worker (tiffWorker.ts) and by the page where there is none (pictures.ts).
 */

export interface Ifd {
	width: number;
	height: number;
	data?: Uint8Array;
	[tag: string]: unknown;
}
export interface Utif {
	decode(buffer: ArrayBuffer): Ifd[];
	decodeImage(buffer: ArrayBuffer, ifd: Ifd, ifds?: Ifd[]): void;
	toRGBA8(ifd: Ifd): Uint8Array;
}

/** A good picture that is more than can be held. The name is what
 * `explainFailure` knows it by. */
export class PictureTooLarge extends Error {
	override name = "TooLarge";
}

/** Most bytes a page may unpack to: a colour page of A3 at 400 dpi. */
const MAX_UNPACKED = 160_000_000;
/** Most pixels drawn: A4 or Letter scanned at 600 dpi is 35 million. */
const MAX_DRAWN = 36_000_000;
/** And on a device with 4 GB of memory or less: 400 dpi. */
const MAX_DRAWN_SMALL = 16_000_000;
/** Longest side every webview can draw. */
const MAX_SIDE = 16_384;
/** `averaged` counts no further than this. */
const MAX_SHRINK = 16;
/** Lines of the drawn picture made at a time. */
const BAND = 64;

const tag = (ifd: Ifd, id: number, usual: number) =>
	(ifd[`t${id}`] as number[] | undefined)?.[0] ?? usual;

/** How many times smaller to draw a page, from what the file says of it
 * (1: as it is). Throws for one that is too large to unpack at all. */
export function shrinkFor(
	ifd: Ifd,
	memory = (globalThis.navigator as { deviceMemory?: number } | undefined)
		?.deviceMemory,
): number {
	const width = tag(ifd, 256, 0);
	const height = tag(ifd, 257, 0);
	if (!(width > 0) || !(height > 0))
		throw new Error("corrupt: a TIFF page with no size");
	const bits = tag(ifd, 258, 1) * tag(ifd, 277, 1);
	if (Math.ceil((width * bits) / 8) * height > MAX_UNPACKED)
		throw new PictureTooLarge("TIFF page unpacks to too much to hold");
	const most = memory && memory <= 4 ? MAX_DRAWN_SMALL : MAX_DRAWN;
	const shrink = Math.ceil(
		Math.max(
			1,
			Math.sqrt((width * height) / most),
			width / MAX_SIDE,
			height / MAX_SIDE,
		),
	);
	if (shrink > MAX_SHRINK)
		throw new PictureTooLarge("TIFF page is too long to draw");
	return shrink;
}

/** Draws an unpacked page, each `shrink` by `shrink` pixels averaged into
 * one: first its size as drawn, then its lines from the top down. */
export function drawTiff(
	utif: Utif,
	ifd: Ifd,
	shrink: number,
	size: (width: number, height: number) => void,
	put: (rgba: Uint8Array, top: number, rows: number) => void,
) {
	const width = Math.max(1, Math.floor(ifd.width / shrink));
	const height = Math.max(1, Math.floor(ifd.height / shrink));
	size(width, height);
	const bits = Math.min(32, tag(ifd, 258, 1));
	const samples = tag(
		ifd,
		277,
		(ifd.t258 as number[] | undefined)?.length ?? 1,
	);
	const line = Math.ceil((samples * bits * ifd.width) / 8);
	// Bilevel, grey, colour, palette and CMYK keep whole lines side by
	// side. What does not is turned into colours in one go.
	const banded =
		bits <= 16 && [0, 1, 2, 3, 5].includes(tag(ifd, 262, 2)) && !!ifd.data;
	if (!banded && ifd.width * ifd.height * 4 > MAX_UNPACKED)
		throw new PictureTooLarge("TIFF page is too much to hold in colour");
	const band = banded ? BAND : height;
	for (let top = 0; top < height; top += band) {
		const rows = Math.min(band, height - top);
		const from = top * shrink;
		const lines = banded ? rows * shrink : ifd.height;
		const rgba = utif.toRGBA8(
			banded
				? {
						...ifd,
						height: Math.min(lines, ifd.height - from),
						data: ifd.data?.slice(from * line, (from + lines) * line),
					}
				: ifd,
		);
		put(
			shrink === 1 ? rgba : averaged(rgba, ifd.width, width, rows, shrink),
			top,
			rows,
		);
	}
}

/** Two of a pixel's four colours are added up at once, in the halves of
 * one number: it holds 257 of them (MAX_SHRINK). */
function averaged(
	from: Uint8Array,
	across: number,
	width: number,
	rows: number,
	shrink: number,
): Uint8Array {
	const pixels = new Uint32Array(from.buffer, from.byteOffset, from.length / 4);
	const out = new Uint32Array(width * rows);
	const even = new Uint32Array(width);
	const odd = new Uint32Array(width);
	const many = shrink * shrink;
	const mean = (sum: number) =>
		(((sum & 0xffff) / many) & 0xff) | ((((sum >>> 16) / many) & 0xff) << 16);
	for (let y = 0; y < rows; y++) {
		even.fill(0);
		odd.fill(0);
		for (let k = 0; k < shrink; k++) {
			let at = (y * shrink + k) * across;
			for (let x = 0; x < width; x++)
				for (let j = 0; j < shrink; j++) {
					const pixel = pixels[at++];
					even[x] += pixel & 0xff00ff;
					odd[x] += (pixel >>> 8) & 0xff00ff;
				}
		}
		const to = y * width;
		for (let x = 0; x < width; x++)
			out[to + x] = mean(even[x]) | (mean(odd[x]) << 8);
	}
	return new Uint8Array(out.buffer);
}
