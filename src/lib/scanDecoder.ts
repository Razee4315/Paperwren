/**
 * How the viewer reads the large JPEG pictures of a scanned PDF.
 *
 * pdf.js reads a JPEG in JavaScript: a page photographed at 12 MP kept
 * its worker busy for seconds, and pages the reader had already passed
 * waited in line before the one on show (#130, #131). The browser has
 * an ImageDecoder that takes about a tenth of a second, and pdf.js can
 * use it, but it was turned off because it obeys a photo's EXIF turn,
 * which a PDF must ignore (#80).
 *
 * This stands in for it inside the worker. It takes the EXIF part out
 * first, has the picture made smaller while it is read, so the full
 * size never stands in memory, and reads one picture at a time.
 * Anything it cannot read goes to pdf.js's own decoder, as before.
 */

/** The most pixels kept of a picture. A phone draws a page into 2 MP. */
export const MAX_PIXELS = 4 * 1024 * 1024;
/** On a computer: as many as a page is ever drawn into there, so a page
 * zoomed in is as sharp as it was. */
export const DESKTOP_MAX_PIXELS = 2 ** 25;

const u16 = (d: Uint8Array, at: number) => (d[at] << 8) | d[at + 1];

/** The size of a JPEG and its bytes without EXIF, or null when it does
 * not read as one. */
export function plainJpeg(
	data: Uint8Array,
): { bytes: Uint8Array; width: number; height: number } | null {
	if (u16(data, 0) !== 0xffd8) return null;
	const cuts: Array<[number, number]> = [];
	let at = 2;
	while (at + 4 <= data.length) {
		if (data[at] !== 0xff) return null;
		const marker = data[at + 1];
		// Padding, and the marks that carry nothing.
		if (marker === 0xff) {
			at++;
			continue;
		}
		if (marker === 0x01 || (marker >= 0xd0 && marker <= 0xd8)) {
			at += 2;
			continue;
		}
		const end = at + 2 + u16(data, at + 2);
		if (end > data.length) return null;
		// SOF0 to SOF15, but for DHT, JPG and DAC, which share the range.
		if (
			marker >= 0xc0 &&
			marker <= 0xcf &&
			marker !== 0xc4 &&
			marker !== 0xc8 &&
			marker !== 0xcc
		) {
			const height = u16(data, at + 5);
			const width = u16(data, at + 7);
			if (!width || !height) return null;
			return { bytes: without(data, cuts), width, height };
		}
		if (marker === 0xda || marker === 0xd9) return null;
		if (
			marker === 0xe1 &&
			String.fromCharCode(...data.subarray(at + 4, at + 8)) === "Exif"
		)
			cuts.push([at, end]);
		at = end;
	}
	return null;
}

/** A copy without some parts. The original belongs to the open file. */
function without(data: Uint8Array, cuts: Array<[number, number]>) {
	if (cuts.length === 0) return data;
	const gone = cuts.reduce((sum, [from, to]) => sum + to - from, 0);
	const out = new Uint8Array(data.length - gone);
	let from = 0;
	let to = 0;
	for (const [start, end] of [...cuts, [data.length, data.length]]) {
		out.set(data.subarray(from, start), to);
		to += start - from;
		from = end;
	}
	return out;
}

/** The size to ask for: a JPEG is read at eighths of its size, so the
 * largest eighth within the limit, or one more when that is too soft
 * (`fit` then says what to shrink it to). */
export function readSize(width: number, height: number, max = MAX_PIXELS) {
	const pixels = width * height;
	if (pixels <= max) return { width, height, fit: 1 };
	const at = (eighths: number) => ({
		width: Math.ceil((width * eighths) / 8),
		height: Math.ceil((height * eighths) / 8),
	});
	const eighths = Math.floor(Math.sqrt(max / pixels) * 8);
	const under = at(Math.max(1, eighths));
	if (eighths >= 1 && under.width * under.height >= max / 2)
		return { ...under, fit: 1 };
	const over = at(Math.max(1, eighths) + (eighths >= 1 ? 1 : 0));
	return {
		...over,
		fit: Math.min(1, Math.sqrt(max / (over.width * over.height))),
	};
}

interface Frame {
	displayWidth: number;
	displayHeight: number;
	close(): void;
}
interface Decoder {
	decode(): Promise<{ image: Frame }>;
	close(): void;
}
interface DecoderClass {
	new (init: object): Decoder;
	isTypeSupported(type: string): Promise<boolean>;
}

/** Kept of a shadow on a computer: see `isSmooth`. */
const SHADOW_PIXELS = 2 * 1024 * 1024;

/**
 * A picture with next to nothing in it: under a byte for each square of
 * 8 x 8 pixels a JPEG is made of. A web page's shadows are printed to PDF
 * as masks like this, 15 MP of blur in 100 KB and two to a picture, and
 * reading them whole took longer than the rest of the page.
 */
export const isSmooth = (bytes: number, width: number, height: number) =>
	bytes * 64 < width * height;

/** How many pictures a computer reads at once. A phone reads one: each
 * needs a few times its size while it is read. */
export const DESKTOP_AT_ONCE = 4;

async function read(
	Native: DecoderClass,
	data: Uint8Array,
	limit: number,
	onlyMask = false,
) {
	const jpeg = plainJpeg(data);
	if (!jpeg) throw new Error("not a plain JPEG");
	const max =
		onlyMask && isSmooth(data.length, jpeg.width, jpeg.height)
			? Math.min(limit, SHADOW_PIXELS)
			: limit;
	const size = readSize(jpeg.width, jpeg.height, max);
	const decoder = new Native({
		data: jpeg.bytes,
		type: "image/jpeg",
		preferAnimation: false,
		// A PDF names its own colours; pdf.js ignores a picture's profile.
		colorSpaceConversion: "none",
		desiredWidth: size.width,
		desiredHeight: size.height,
	});
	try {
		const { image } = await decoder.decode();
		try {
			// Drawn once more in any case: pdf.js cannot rely on a video
			// frame outliving its decoder in every WebView. A browser that
			// takes no notice of the wanted size is made to fit here.
			const shown = image.displayWidth * image.displayHeight;
			const fit = Math.min(size.fit, Math.sqrt(max / shown), 1);
			const canvas = new OffscreenCanvas(
				Math.max(1, Math.round(image.displayWidth * fit)),
				Math.max(1, Math.round(image.displayHeight * fit)),
			);
			const pen = canvas.getContext("2d", { alpha: false });
			if (!pen) throw new Error("no canvas");
			pen.imageSmoothingQuality = "medium";
			pen.drawImage(
				image as unknown as CanvasImageSource,
				0,
				0,
				canvas.width,
				canvas.height,
			);
			return { image: canvas.transferToImageBitmap() };
		} finally {
			image.close();
		}
	} finally {
		decoder.close();
	}
}

/** Puts the stand-in where pdf.js looks for the browser's decoder. */
export function installScanDecoder(
	scope: { ImageDecoder?: unknown } = globalThis as object,
	max = MAX_PIXELS,
	atOnce = 1,
) {
	const Native = scope.ImageDecoder as DecoderClass | undefined;
	if (typeof Native !== "function") return;
	const lines: Promise<unknown>[] = Array.from({ length: atOnce }, () =>
		Promise.resolve(),
	);
	let next = 0;
	scope.ImageDecoder = class {
		private data: Uint8Array;
		private onlyMask?: boolean;
		constructor(init: { data: Uint8Array; onlyMask?: boolean }) {
			this.data = init.data;
			this.onlyMask = init.onlyMask;
		}
		/** JPEG only: pdf.js also asks about BMP, its own way to shrink. */
		static isTypeSupported(type: string) {
			return type === "image/jpeg"
				? Native.isTypeSupported(type)
				: Promise.resolve(false);
		}
		decode() {
			const line = next++ % atOnce;
			const mine = lines[line].then(() =>
				read(Native, this.data, max, this.onlyMask),
			);
			lines[line] = mine.catch(() => {});
			return mine;
		}
		close() {}
	};
}
