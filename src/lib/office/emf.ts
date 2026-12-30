/**
 * The picture inside an EMF or WMF, where there is one to take out.
 *
 * Word keeps a picture pasted from some apps (a scanned logo, a
 * screenshot) as an EMF: a Windows drawing no browser can show. Most
 * such files are only a wrapper around one ordinary bitmap. That bitmap
 * is lifted out here as a BMP (or the JPEG or PNG it holds), so the
 * picture shows instead of a broken one. A real drawing (lines, shapes,
 * text) is left alone: showing only its bitmap would be wrong.
 */

const HEADER = 1;
const EOF = 14;
const SET_DIBITS_TO_DEVICE = 80;
const STRETCH_DIBITS = 81;
/** Records that draw something other than the bitmap. */
const DRAWS = new Set([
	2, 3, 4, 5, 6, 7, 8, 42, 43, 44, 45, 46, 47, 54, 55, 56, 57, 58, 59, 60, 61,
	62, 63, 64, 65, 66, 67, 68, 76, 77, 79, 83, 84, 85, 86, 87, 88, 89, 90, 91,
	92, 96, 97, 98, 99, 100, 101, 102, 103, 104, 105, 106, 107, 108, 114, 115,
	116, 117, 118,
]);
/** biCompression values that carry a whole JPEG or PNG. */
const BI_JPEG = 4;
const BI_PNG = 5;
/** iUsageSrc: colours are indexes into a palette the EMF selected. */
const DIB_PAL_COLORS = 1;

export interface EmfPicture {
	bytes: Uint8Array;
	type: "image/bmp" | "image/jpeg" | "image/png";
}

export function emfPicture(emf: Uint8Array): EmfPicture | null {
	if (emf.length < 88) return null;
	const view = new DataView(emf.buffer, emf.byteOffset, emf.byteLength);
	// " EMF" at byte 40 of the header record.
	if (
		view.getUint32(0, true) !== HEADER ||
		view.getUint32(40, true) !== 0x464d4520
	)
		return null;
	let found: { at: number; size: number } | null = null;
	for (let at = 0; at + 8 <= emf.length; ) {
		const type = view.getUint32(at, true);
		const size = view.getUint32(at + 4, true);
		if (size < 8 || at + size > emf.length) return null;
		if (DRAWS.has(type)) return null;
		if (type === STRETCH_DIBITS || type === SET_DIBITS_TO_DEVICE) {
			if (found) return null;
			found = { at, size };
		}
		if (type === EOF) break;
		at += size;
	}
	if (!found) return null;
	const { at, size } = found;
	if (size < 80) return null;
	const offBmi = view.getUint32(at + 48, true);
	const cbBmi = view.getUint32(at + 52, true);
	const offBits = view.getUint32(at + 56, true);
	const cbBits = view.getUint32(at + 60, true);
	const usage = view.getUint32(at + 64, true);
	if (
		cbBmi < 40 ||
		!cbBits ||
		usage === DIB_PAL_COLORS ||
		offBmi + cbBmi > size ||
		offBits + cbBits > size
	)
		return null;
	const info = emf.subarray(at + offBmi, at + offBmi + cbBmi);
	const bits = emf.subarray(at + offBits, at + offBits + cbBits);
	return bitmap(info, bits);
}

/** A device-independent bitmap as a file of its own. `info` is its header
 * with any colours, `bits` its pixels. */
function bitmap(info: Uint8Array, bits: Uint8Array): EmfPicture {
	const header = new DataView(info.buffer, info.byteOffset, info.byteLength);
	const compression = header.getUint32(16, true);
	if (compression === BI_JPEG)
		return { bytes: bits.slice(), type: "image/jpeg" };
	if (compression === BI_PNG) return { bytes: bits.slice(), type: "image/png" };
	// A BMP is the same bitmap with a 14-byte file header in front.
	const bmp = new Uint8Array(14 + info.length + bits.length);
	const out = new DataView(bmp.buffer);
	bmp[0] = 0x42;
	bmp[1] = 0x4d;
	out.setUint32(2, bmp.length, true);
	out.setUint32(10, 14 + info.length, true);
	bmp.set(info, 14);
	bmp.set(bits, 14 + info.length);
	return { bytes: bmp, type: "image/bmp" };
}

const PLACEABLE = 0x9ac6cdd7;
/** WMF records that hold a bitmap, and where in them it starts. */
const WMF_BITMAPS = new Map([
	[0x0f43, 22], // StretchDIB
	[0x0d33, 18], // SetDIBToDev
	[0x0b41, 20], // DIBStretchBlt
	[0x0940, 16], // DIBBitBlt
]);
/** WMF records that hold colour use first, before any size. */
const WMF_USAGE = new Map([
	[0x0f43, 4],
	[0x0d33, 0],
]);
/** WMF records that draw something other than such a bitmap. */
const WMF_DRAWS = new Set([
	0x012a, 0x012b, 0x0213, 0x0228, 0x0324, 0x0325, 0x0418, 0x0419, 0x041b,
	0x041f, 0x0429, 0x0521, 0x0538, 0x0548, 0x061c, 0x061d, 0x0817, 0x081a,
	0x0830, 0x0922, 0x0a32, 0x0b23,
]);

/** The same for the older WMF, which PowerPoint and Word still keep
 * pictures from old documents in. */
export function wmfPicture(wmf: Uint8Array): EmfPicture | null {
	if (wmf.length < 40) return null;
	const view = new DataView(wmf.buffer, wmf.byteOffset, wmf.byteLength);
	const start = view.getUint32(0, true) === PLACEABLE ? 22 : 0;
	const kind = view.getUint16(start, true);
	if ((kind !== 1 && kind !== 2) || view.getUint16(start + 2, true) !== 9)
		return null;
	let found: { at: number; end: number; type: number } | null = null;
	for (let at = start + 18; at + 6 <= wmf.length; ) {
		const size = view.getUint32(at, true) * 2;
		const type = view.getUint16(at + 4, true);
		if (type === 0) break;
		if (size < 6 || at + size > wmf.length || WMF_DRAWS.has(type)) return null;
		if (WMF_BITMAPS.has(type)) {
			if (found) return null;
			found = { at: at + 6, end: at + size, type };
		}
		at += size;
	}
	if (!found) return null;
	const dib = found.at + (WMF_BITMAPS.get(found.type) ?? 0);
	if (dib + 40 > found.end) return null;
	const usage = WMF_USAGE.get(found.type);
	if (
		usage !== undefined &&
		view.getUint16(found.at + usage, true) === DIB_PAL_COLORS
	)
		return null;
	const header = view.getUint32(dib, true);
	const depth = view.getUint16(dib + 14, true);
	if (header < 40 || ![1, 4, 8, 16, 24, 32].includes(depth)) return null;
	// The colours stand between the header and the pixels.
	const used = view.getUint32(dib + 32, true);
	const colours = depth <= 8 ? used || 1 << depth : used;
	const masks = view.getUint32(dib + 16, true) === 3 && header === 40 ? 12 : 0;
	const pixels = dib + header + masks + colours * 4;
	if (colours > 256 || pixels >= found.end) return null;
	return bitmap(wmf.subarray(dib, pixels), wmf.subarray(pixels, found.end));
}

/** The picture inside a Windows drawing of either kind. */
export const windowsPicture = (bytes: Uint8Array) =>
	emfPicture(bytes) ?? wmfPicture(bytes);
