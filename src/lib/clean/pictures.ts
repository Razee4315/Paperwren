/**
 * Pictures without what the camera or an app wrote beside the pixels.
 * The pixels are never touched or stored again: the parts of the file
 * that hold details are left out (JPEG, PNG, WebP, GIF) or blanked where
 * they lie (HEIC, AVIF). Colour profiles stay, as the colours need them,
 * and so does which way up the photo is.
 */
import { type PhotoFacts, exifDate, readExif, readTiffFacts } from "../exif";
import { CleanError, type Findings, LABEL } from "./types";

const latin = (bytes: Uint8Array, at: number, n: number) => {
	let out = "";
	for (let i = at; i < Math.min(bytes.length, at + n); i++)
		out += String.fromCharCode(bytes[i]);
	return out;
};
const view = (b: Uint8Array) =>
	new DataView(b.buffer, b.byteOffset, b.byteLength);

function join(parts: Uint8Array[]): Uint8Array {
	const out = new Uint8Array(parts.reduce((sum, p) => sum + p.length, 0));
	let at = 0;
	for (const p of parts) {
		out.set(p, at);
		at += p.length;
	}
	return out;
}

/** An EXIF block that says only which way up the photo is. */
function turnOnly(turn: number): Uint8Array {
	const b = new Uint8Array(TURN_ONLY);
	const v = view(b);
	b.set([0x4d, 0x4d, 0, 0x2a, 0, 0, 0, 8, 0, 1]);
	v.setUint16(10, 0x0112);
	v.setUint16(12, 3);
	v.setUint32(14, 1);
	v.setUint16(18, turn);
	return b;
}

/** The length of that block, by which it is known again. */
const TURN_ONLY = 26;

function note(found: Findings, facts: PhotoFacts) {
	if (facts.place)
		found.add(LABEL.place, facts.place.map((d) => d.toFixed(4)).join(", "));
	found.add(LABEL.camera, facts.camera ?? "");
	found.add(LABEL.lens, facts.lens ?? "");
	const taken = exifDate(facts.taken);
	if (taken) found.add(LABEL.taken, taken);
	found.add(LABEL.author, facts.artist ?? "");
	found.add(LABEL.software, facts.software ?? "");
}

const turned = (facts: PhotoFacts) =>
	facts.turn &&
	Number.isInteger(facts.turn) &&
	facts.turn > 1 &&
	facts.turn <= 8
		? facts.turn
		: 0;

function jpeg(
	bytes: Uint8Array,
	found?: Findings,
	facts = readExif(bytes),
): Uint8Array {
	const parts = [bytes.subarray(0, 2)];
	const turn = turned(facts);
	let other = false;
	let at = 2;
	let turnAt = 1;
	for (;;) {
		// Fill bytes may stand before a marker.
		while (bytes[at] === 0xff && bytes[at + 1] === 0xff) at++;
		if (at + 2 > bytes.length || bytes[at] !== 0xff)
			throw new CleanError("unreadable");
		const marker = bytes[at + 1];
		if (marker === 0xd9) {
			parts.push(bytes.subarray(at, at + 2));
			at += 2;
			break;
		}
		if (at + 4 > bytes.length) throw new CleanError("unreadable");
		const end = at + 2 + ((bytes[at + 2] << 8) | bytes[at + 3]);
		if (end < at + 4 || end > bytes.length) throw new CleanError("unreadable");
		const head = latin(bytes, at + 4, 12);
		const keep =
			// The picture's own tables, and the few notes it is drawn by:
			// JFIF, its colour profile and Adobe's colour transform.
			marker < 0xe0 ||
			(marker === 0xe0 && head.startsWith("JFIF\0")) ||
			(marker === 0xe2 && head === "ICC_PROFILE\0") ||
			(marker === 0xee && head.startsWith("Adobe"));
		if (keep && marker === 0xe0 && end - at > 18) {
			// JFIF thumbnails can show a different, uncropped picture.
			const jfif = new Uint8Array(bytes.subarray(at, at + 18));
			jfif.set([0, 16], 2);
			jfif.set([0, 0], 16);
			parts.push(jfif);
			turnAt = parts.length;
			other = true;
		} else if (keep && marker === 0xee && end - at > 16) {
			// Adobe's colour transform occupies twelve payload bytes.
			const adobe = new Uint8Array(bytes.subarray(at, at + 16));
			adobe.set([0, 14], 2);
			parts.push(adobe);
			other = true;
		} else if (keep) {
			parts.push(bytes.subarray(at, end));
			if (marker === 0xe0) turnAt = parts.length;
		} else if (
			marker !== 0xe1 ||
			!head.startsWith("Exif") ||
			end - at !== TURN_ONLY + 10
		)
			other = true;
		at = end;
		if (marker !== 0xda) continue;
		// The picture's data runs to the next marker that is not a restart
		// or a stuffed 0xFF; a progressive photo then has more tables.
		const from = at;
		for (;;) {
			at = bytes.indexOf(0xff, at);
			if (at < 0 || at + 1 >= bytes.length) {
				// Cut short, as some cameras and downloads leave it.
				at = bytes.length;
				break;
			}
			const next = bytes[at + 1];
			if (next === 0 || (next >= 0xd0 && next <= 0xd7)) at += 2;
			else if (next === 0xff) at++;
			else break;
		}
		parts.push(bytes.subarray(from, at));
		if (at >= bytes.length) break;
	}
	// What follows the picture: a second picture, a short film, a maker's
	// own notes.
	if (at < bytes.length) other = true;
	if (turn && found) {
		const tiff = turnOnly(turn);
		const head = new Uint8Array(10);
		head.set([0xff, 0xe1, 0, tiff.length + 8, 0x45, 0x78, 0x69, 0x66, 0, 0]);
		parts.splice(turnAt, 0, head, tiff);
	}
	if (found) note(found, facts);
	if (other) found?.add(LABEL.other);
	return join(parts);
}

/** A PDF places the pixels itself, so it must not leave an orientation
 * tag for a second reader to act on. No decoding or recompression. */
export function jpegForPdf(bytes: Uint8Array) {
	const facts = readExif(bytes);
	return { bytes: jpeg(bytes, undefined, facts), turn: turned(facts) || 1 };
}

/** The PDF encoder embeds only a PNG's pixels and transparency. Read
 * orientation before that step discards the eXIf chunk. */
export function pngTurnForPdf(bytes: Uint8Array): number {
	const data = view(bytes);
	for (let at = 8; at + 12 <= bytes.length; ) {
		const end = at + 12 + data.getUint32(at);
		if (end > bytes.length) break;
		const kind = latin(bytes, at + 4, 4);
		if (kind === "IEND") break;
		if (kind === "eXIf")
			return turned(readTiffFacts(bytes.subarray(at + 8, end - 4))) || 1;
		at = end;
	}
	return 1;
}

const PNG_KEEP = new Set(
	"IHDR PLTE IDAT IEND tRNS gAMA cHRM sRGB iCCP cICP sBIT bKGD pHYs hIST sPLT mDCV cLLI acTL fcTL fdAT".split(
		" ",
	),
);

let crcTable: Uint32Array | null = null;
export function crc32(...parts: Uint8Array[]): number {
	if (!crcTable) {
		crcTable = new Uint32Array(256);
		for (let n = 0; n < 256; n++) {
			let c = n;
			for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
			crcTable[n] = c;
		}
	}
	let c = -1;
	for (const part of parts)
		for (let i = 0; i < part.length; i++)
			c = crcTable[(c ^ part[i]) & 255] ^ (c >>> 8);
	return (c ^ -1) >>> 0;
}

function png(bytes: Uint8Array, found: Findings): Uint8Array {
	const v = view(bytes);
	const parts = [bytes.subarray(0, 8)];
	let other = false;
	let at = 8;
	for (;;) {
		if (at + 12 > bytes.length) throw new CleanError("unreadable");
		const size = v.getUint32(at);
		const kind = latin(bytes, at + 4, 4);
		const end = at + 12 + size;
		if (end > bytes.length) throw new CleanError("unreadable");
		if (PNG_KEEP.has(kind)) parts.push(bytes.subarray(at, end));
		else if (kind === "eXIf") {
			const facts = readTiffFacts(bytes.subarray(at + 8, at + 8 + size));
			note(found, facts);
			const turn = turned(facts);
			if (turn) {
				const tiff = turnOnly(turn);
				const chunk = new Uint8Array(12 + tiff.length);
				view(chunk).setUint32(0, tiff.length);
				chunk.set([0x65, 0x58, 0x49, 0x66], 4);
				chunk.set(tiff, 8);
				view(chunk).setUint32(
					8 + tiff.length,
					crc32(chunk.subarray(4, 8 + tiff.length)),
				);
				parts.push(chunk);
			}
			if (size !== TURN_ONLY) other = true;
		} else if (kind === "tEXt") {
			const [key, ...rest] = latin(bytes, at + 8, Math.min(size, 400)).split(
				"\0",
			);
			const text = rest.join(" ");
			if (key === "Author") found.add(LABEL.author, text);
			else if (key === "Software") found.add(LABEL.software, text);
			else if (key === "Title") found.add(LABEL.title, text);
			else other = true;
		} else other = true;
		at = end;
		if (kind === "IEND") break;
	}
	if (at < bytes.length) other = true;
	if (other) found.add(LABEL.other);
	return join(parts);
}

function webp(bytes: Uint8Array, found: Findings): Uint8Array {
	const v = view(bytes);
	const KEEP = new Set([
		"VP8 ",
		"VP8L",
		"VP8X",
		"ALPH",
		"ANIM",
		"ANMF",
		"ICCP",
	]);
	const parts: Uint8Array[] = [];
	const stop = Math.min(bytes.length, 8 + v.getUint32(4, true));
	let other = stop < bytes.length;
	let turn = 0;
	let header: Uint8Array | null = null;
	for (let at = 12; at + 8 <= stop; ) {
		const kind = latin(bytes, at, 4);
		const size = v.getUint32(at + 4, true);
		const end = at + 8 + size + (size & 1);
		if (at + 8 + size > bytes.length) throw new CleanError("unreadable");
		if (KEEP.has(kind)) {
			const part = bytes.slice(at, Math.min(end, bytes.length));
			if (kind === "VP8X") header = part;
			parts.push(part);
		} else if (kind === "EXIF") {
			// Some writers put JPEG's "Exif\0\0" before the block.
			const from = at + 8 + (latin(bytes, at + 8, 4) === "Exif" ? 6 : 0);
			const facts = readTiffFacts(bytes.subarray(from, at + 8 + size));
			note(found, facts);
			turn = turned(facts);
			if (size !== TURN_ONLY) other = true;
		} else other = true;
		at = end;
	}
	// The header says which parts follow: bit 3 EXIF, bit 2 XMP.
	if (header) header[8] = (header[8] & ~0x0c) | (turn ? 0x08 : 0);
	if (header && turn) {
		const tiff = turnOnly(turn);
		const chunk = new Uint8Array(8 + tiff.length);
		chunk.set([0x45, 0x58, 0x49, 0x46]);
		view(chunk).setUint32(4, tiff.length, true);
		chunk.set(tiff, 8);
		parts.push(chunk);
	}
	const body = join(parts);
	const head = bytes.slice(0, 12);
	view(head).setUint32(4, body.length + 4, true);
	if (other) found.add(LABEL.other);
	return join([head, body]);
}

function gif(bytes: Uint8Array, found: Findings): Uint8Array {
	const table = (flags: number) => (flags & 0x80 ? 3 << ((flags & 7) + 1) : 0);
	const blocks = (from: number) => {
		let at = from;
		while (at < bytes.length && bytes[at]) at += bytes[at] + 1;
		if (at >= bytes.length) throw new CleanError("unreadable");
		return at + 1;
	};
	let at = 13 + table(bytes[10]);
	const parts = [bytes.subarray(0, at)];
	let other = false;
	for (;;) {
		const kind = bytes[at];
		if (kind === 0x3b) {
			parts.push(bytes.subarray(at, at + 1));
			at++;
			break;
		}
		let end: number;
		let keep = true;
		if (kind === 0x2c) end = blocks(at + 10 + table(bytes[at + 9]) + 1);
		else if (kind === 0x21) {
			end = blocks(at + 2);
			const label = bytes[at + 1];
			// Only how it loops and its colour profile are part of the picture.
			keep =
				label === 0xf9 ||
				label === 0x01 ||
				(label === 0xff &&
					/^(NETSCAPE2\.0|ANIMEXTS1\.0|ICCRGBG1012)$/.test(
						latin(bytes, at + 3, 11),
					));
		} else throw new CleanError("unreadable");
		if (keep) parts.push(bytes.subarray(at, end));
		else other = true;
		at = end;
	}
	if (at < bytes.length || other) found.add(LABEL.other);
	return join(parts);
}

interface Box {
	kind: string;
	/** Where its contents start and end. */
	from: number;
	to: number;
	at: number;
}

function* boxes(bytes: Uint8Array, start: number, stop: number) {
	const v = view(bytes);
	for (let at = start; at + 8 <= stop; ) {
		let size = v.getUint32(at);
		let head = 8;
		if (size === 1) {
			size = v.getUint32(at + 8) * 2 ** 32 + v.getUint32(at + 12);
			head = 16;
		} else if (size === 0) size = stop - at;
		if (size < head || at + size > stop) throw new CleanError("unreadable");
		yield {
			kind: latin(bytes, at + 4, 4),
			from: at + head,
			to: at + size,
			at,
		} as Box;
		at += size;
	}
}

/** HEIC and AVIF keep EXIF and XMP as items somewhere in the file, found
 * through tables of offsets. Each is blanked where it lies, so no offset
 * moves and the picture is the same bytes. */
function heif(source: Uint8Array, found: Findings): Uint8Array {
	const bytes = source.slice();
	const v = view(bytes);
	let other = false;
	const top = [...boxes(bytes, 0, bytes.length)];
	const meta = top.find((b) => b.kind === "meta");
	// A film or a run of pictures keeps dates of its own elsewhere.
	if (!meta || top.some((b) => b.kind === "moov"))
		throw new CleanError("unreadable");
	const inside = [...boxes(bytes, meta.from + 4, meta.to)];
	const items = new Map<number, string>();
	const iinf = inside.find((b) => b.kind === "iinf");
	if (iinf) {
		const long = bytes[iinf.from] > 0;
		for (const b of boxes(bytes, iinf.from + (long ? 8 : 6), iinf.to)) {
			const version = bytes[b.from];
			if (b.kind !== "infe" || version < 2) continue;
			const wide = version === 3 ? 4 : 2;
			const id = wide === 4 ? v.getUint32(b.from + 4) : v.getUint16(b.from + 4);
			items.set(id, latin(bytes, b.from + 4 + wide + 2, 4));
		}
	}
	const idat = inside.find((b) => b.kind === "idat");
	const iloc = inside.find((b) => b.kind === "iloc");
	if (iloc) {
		const version = bytes[iloc.from];
		let at = iloc.from + 4;
		const sizes = v.getUint16(at);
		at += 2;
		const wide = {
			offset: sizes >> 12,
			length: (sizes >> 8) & 15,
			base: (sizes >> 4) & 15,
			index: version ? sizes & 15 : 0,
		};
		const read = (n: number) => {
			const value =
				n === 8
					? v.getUint32(at) * 2 ** 32 + v.getUint32(at + 4)
					: n === 4
						? v.getUint32(at)
						: 0;
			at += n;
			return value;
		};
		const long = version >= 2;
		const count = long ? v.getUint32(at) : v.getUint16(at);
		at += long ? 4 : 2;
		for (let i = 0; i < count; i++) {
			const id = long ? v.getUint32(at) : v.getUint16(at);
			at += long ? 4 : 2;
			let way = 0;
			if (version) {
				way = v.getUint16(at) & 15;
				at += 2;
			}
			at += 2; // which file the data is in: this one
			const base = read(wide.base);
			const extents = v.getUint16(at);
			at += 2;
			const kind = items.get(id);
			for (let e = 0; e < extents; e++) {
				read(wide.index);
				const from =
					base + read(wide.offset) + (way === 1 && idat ? idat.from : 0);
				const length = read(wide.length);
				if (kind !== "Exif" && kind !== "mime") continue;
				if (way > 1 || !length || from + length > bytes.length)
					throw new CleanError("unreadable");
				const data = bytes.subarray(from, from + length);
				if (kind === "Exif") {
					const skip = v.getUint32(from) + 4;
					note(found, readTiffFacts(data.slice(skip)));
					data.fill(0);
					// An EXIF block that says nothing, for readers that look.
					if (length >= 18)
						data.set([0, 0, 0, 0, 0x4d, 0x4d, 0, 0x2a, 0, 0, 0, 8]);
				} else data.fill(0x20);
				other = true;
			}
		}
	}
	for (const b of top)
		if (!["ftyp", "meta", "mdat", "free", "skip"].includes(b.kind)) {
			// A maker's own box, or a moving photo's film.
			bytes.set([0x66, 0x72, 0x65, 0x65], b.at + 4);
			bytes.fill(0, b.from, b.to);
			other = true;
		}
	if (other) found.add(LABEL.other);
	return bytes;
}

/** Which of the pictures this can clean the bytes are, or null. */
export function pictureKind(bytes: Uint8Array) {
	if (bytes[0] === 0xff && bytes[1] === 0xd8 && bytes[2] === 0xff) return jpeg;
	if (latin(bytes, 0, 8) === "\x89PNG\r\n\x1a\n") return png;
	if (latin(bytes, 0, 4) === "RIFF" && latin(bytes, 8, 4) === "WEBP")
		return webp;
	if (/^GIF8[79]a/.test(latin(bytes, 0, 6))) return gif;
	if (
		latin(bytes, 4, 4) === "ftyp" &&
		/heic|heix|heim|heis|mif1|avif/.test(latin(bytes, 8, 32))
	)
		return heif;
	return null;
}

/** The picture without its details; `found` gets what was in it. */
export function cleanPicture(bytes: Uint8Array, found: Findings): Uint8Array {
	const clean = pictureKind(bytes);
	if (!clean) throw new CleanError("unreadable");
	try {
		return clean(bytes, found);
	} catch (err) {
		if (err instanceof CleanError) throw err;
		throw new CleanError("unreadable");
	}
}
