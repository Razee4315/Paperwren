import { describe, expect, it } from "vitest";
import { emfPicture, windowsPicture, wmfPicture } from "./emf";

/** An EMF of records given as [type, body bytes after type and size]. */
function emf(records: Array<[number, Uint8Array]>): Uint8Array {
	const header = new Uint8Array(80);
	new DataView(header.buffer).setUint32(32, 0x464d4520, true); // " EMF" at 40
	const all: Array<[number, Uint8Array]> = [
		[1, header],
		...records,
		[14, new Uint8Array(12)],
	];
	const size = all.reduce((n, [, body]) => n + 8 + body.length, 0);
	const out = new Uint8Array(size);
	const view = new DataView(out.buffer);
	let at = 0;
	for (const [type, body] of all) {
		view.setUint32(at, type, true);
		view.setUint32(at + 4, 8 + body.length, true);
		out.set(body, at + 8);
		at += 8 + body.length;
	}
	return out;
}

/** EMR_STRETCHDIBITS around a 1×1 24-bit bitmap. */
function stretch(compression = 0, bits = new Uint8Array([0, 0, 255, 0])) {
	const fixed = 80 - 8;
	const bmi = new Uint8Array(40);
	const info = new DataView(bmi.buffer);
	info.setUint32(0, 40, true);
	info.setInt32(4, 1, true);
	info.setInt32(8, 1, true);
	info.setUint16(12, 1, true);
	info.setUint16(14, 24, true);
	info.setUint32(16, compression, true);
	const body = new Uint8Array(fixed + bmi.length + bits.length);
	const view = new DataView(body.buffer);
	// Offsets are from the start of the record, 8 bytes before the body.
	view.setUint32(48 - 8, 80, true);
	view.setUint32(52 - 8, bmi.length, true);
	view.setUint32(56 - 8, 80 + bmi.length, true);
	view.setUint32(60 - 8, bits.length, true);
	body.set(bmi, fixed);
	body.set(bits, fixed + bmi.length);
	return body;
}

describe("the picture inside an EMF", () => {
	it("lifts out a lone bitmap as a BMP", () => {
		const picture = emfPicture(emf([[81, stretch()]]));
		expect(picture?.type).toBe("image/bmp");
		const bytes = picture?.bytes ?? new Uint8Array();
		expect(String.fromCharCode(bytes[0], bytes[1])).toBe("BM");
		const view = new DataView(bytes.buffer);
		expect(view.getUint32(2, true)).toBe(bytes.length);
		expect(view.getUint32(10, true)).toBe(14 + 40);
		expect(Array.from(bytes.subarray(54))).toEqual([0, 0, 255, 0]);
	});

	it("hands back a JPEG kept inside as it is", () => {
		const jpeg = new Uint8Array([0xff, 0xd8, 0xff, 0xd9]);
		expect(emfPicture(emf([[81, stretch(4, jpeg)]]))).toEqual({
			bytes: jpeg,
			type: "image/jpeg",
		});
	});

	it("leaves a real drawing alone", () => {
		// EMR_EXTTEXTOUTW: there is text besides the bitmap.
		expect(
			emfPicture(
				emf([
					[81, stretch()],
					[84, new Uint8Array(68)],
				]),
			),
		).toBeNull();
		expect(emfPicture(emf([]))).toBeNull();
		expect(emfPicture(new Uint8Array(200))).toBeNull();
	});
});

/** A WMF of records given as [function, parameters], with or without the
 * header that gives it a size. */
function wmf(records: Array<[number, Uint8Array]>, placeable = true) {
	const parts: Uint8Array[] = [];
	const push = (size: number, fill: (view: DataView) => void) => {
		const part = new Uint8Array(size);
		fill(new DataView(part.buffer));
		parts.push(part);
	};
	if (placeable) push(22, (v) => v.setUint32(0, 0x9ac6cdd7, true));
	push(18, (v) => {
		v.setUint16(0, 1, true);
		v.setUint16(2, 9, true);
	});
	for (const [type, body] of [...records, [0, new Uint8Array()] as const]) {
		push(6, (v) => {
			v.setUint32(0, (6 + body.length) / 2, true);
			v.setUint16(4, type, true);
		});
		parts.push(body);
	}
	return new Uint8Array(parts.flatMap((p) => Array.from(p)));
}

/** A 2 x 1 bitmap of `depth` bits after `lead` bytes of parameters. */
function packed(lead: number, depth = 24, usage?: { at: number }) {
	const colours = depth === 8 ? 2 : 0;
	const bits = depth === 8 ? [0, 1, 0, 0] : [1, 2, 3, 4, 5, 6, 0, 0];
	const body = new Uint8Array(lead + 40 + colours * 4 + bits.length);
	const view = new DataView(body.buffer);
	if (usage) view.setUint16(usage.at, 1, true);
	view.setUint32(lead, 40, true);
	view.setInt32(lead + 4, 2, true);
	view.setInt32(lead + 8, 1, true);
	view.setUint16(lead + 12, 1, true);
	view.setUint16(lead + 14, depth, true);
	view.setUint32(lead + 32, colours, true);
	body.set(bits, body.length - bits.length);
	return body;
}

describe("the picture inside a WMF", () => {
	it.each([
		["StretchDIB", 0x0f43, 22],
		["SetDIBToDev", 0x0d33, 18],
		["DIBStretchBlt", 0x0b41, 20],
		["DIBBitBlt", 0x0940, 16],
	])("lifts out the bitmap of a %s record", (_, type, lead) => {
		for (const placeable of [true, false]) {
			const file = wmf(
				[
					[0x020b, new Uint8Array(4)],
					[type, packed(lead)],
				],
				placeable,
			);
			const picture = windowsPicture(file);
			expect(picture?.type).toBe("image/bmp");
			const bytes = picture?.bytes ?? new Uint8Array();
			expect(new DataView(bytes.buffer).getUint32(10, true)).toBe(54);
			expect(Array.from(bytes.subarray(54))).toEqual([1, 2, 3, 4, 5, 6, 0, 0]);
		}
	});

	it("keeps the colours of a bitmap that has a list of them", () => {
		const bytes = wmfPicture(wmf([[0x0f43, packed(22, 8)]]))?.bytes;
		expect(new DataView((bytes as Uint8Array).buffer).getUint32(10, true)).toBe(
			54 + 8,
		);
	});

	it("leaves drawings, several bitmaps, borrowed colours and cut files alone", () => {
		const one: [number, Uint8Array] = [0x0f43, packed(22)];
		expect(wmfPicture(wmf([one, [0x0a32, new Uint8Array(8)]]))).toBeNull();
		expect(wmfPicture(wmf([one, one]))).toBeNull();
		expect(wmfPicture(wmf([]))).toBeNull();
		expect(wmfPicture(wmf([[0x0f43, packed(22, 24, { at: 4 })]]))).toBeNull();
		// The record can end before even the colour usage field.
		const short = wmf([[0x0f43, new Uint8Array()]]);
		expect(wmfPicture(short.subarray(0, short.length - 6))).toBeNull();
		const whole = wmf([one]);
		for (let n = 0; n < whole.length - 6; n += 3)
			expect(wmfPicture(whole.subarray(0, n))).toBeNull();
	});
});
