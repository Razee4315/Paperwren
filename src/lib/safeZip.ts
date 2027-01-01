/**
 * What an archive may be allowed to inflate to.
 *
 * The app unzips documents a reader chose to open: EPUBs, comic books,
 * Office and OpenDocument files. A hostile archive can be tiny on disk
 * and expand to gigabytes (a "decompression bomb"), which would run the
 * webview out of memory before any viewer gets a say. So every inflate
 * goes through here, which checks three times:
 *
 * 1. **Before inflating anything**, the archive's end record and
 *    central directory are read directly: a ZIP64 archive, an absurd
 *    number of entries, or an entry claiming to be enormous is refused
 *    without spending a byte.
 * 2. **Per entry**, as fflate walks the directory and asks the filter
 *    whether to inflate each one: past `maxEntries` the walk stops.
 *    An entry is skipped when its sizes cannot be true (a compressed
 *    size longer than the archive, a stored entry whose two sizes
 *    differ, a deflated one claiming to expand past `maxRatio`), when
 *    it is past the per-entry cap, or when the entries before it
 *    already fill `maxBytes`. Each entry is charged what fflate will
 *    really allocate for it: a stored entry is a copy of its compressed
 *    bytes, a deflated one a buffer of its claimed size. A caller's own
 *    filter runs first, so a caller that only wanted `content.xml`
 *    still gets exactly that.
 * 3. **After inflating**, the decoded bytes are summed once more.
 *
 * fflate decodes a deflated entry into a buffer of exactly its claimed
 * size and stops there, so a header that lies small cannot inflate
 * past (2); one that lies large is held to the caps. The worst a lying
 * archive can then do is allocate up to `maxBytes`, which may crash a
 * tab on a small phone but touches no reader data and runs nothing.
 */

import { Inflate, type UnzipFileInfo, type Unzipped, unzipSync } from "fflate";

/** Raised when an archive is refused, before or after inflating. */
export class ZipTooLarge extends Error {
	/** What `explainFailure` knows it by (lib/errors.ts). */
	override name = "TooLarge";
}

export interface ZipLimits {
	/** Most entries an archive may hold. */
	maxEntries: number;
	/** Most bytes the entries a caller inflates may allocate in total. */
	maxBytes: number;
	/** Most bytes a single entry may allocate. */
	maxEntryBytes: number;
	/** How far past its compressed size one deflated entry may claim to
	 * expand. Stored entries never expand, so only those are checked. */
	maxRatio: number;
}

const MB = 1024 * 1024;
const GB = 1024 * MB;

/** Room for any real book or workbook: an unpacked archive far past a
 * gigabyte is not a document, it is an attack. Deflate itself cannot
 * expand past about 1032 times, so `maxRatio` sits just above that:
 * a blank picture or a repetitive stylesheet honestly comes close. */
export const ZIP_LIMITS: ZipLimits = {
	maxEntries: 8192,
	maxBytes: 1 * GB,
	maxEntryBytes: 512 * MB,
	maxRatio: 1100,
};

/** The stored method: its bytes are the file, so it cannot expand. */
const STORED = 0;
const DEFLATED = 8;
/** Compressed input slice size for streaming inflate verification: at deflate's
 * ~1032x ceiling, each step expands to at most ~2 MiB before checking limits. */
const VERIFY_CHUNK = 2048;

const utf8 = new TextDecoder("utf-8");

export interface ZipEntryIndex {
	name: string;
	method: number;
	compressed: number;
	original: number;
	dataStart: number;
	dataEnd: number;
}

/**
 * `unzipSync`, guarded: the same entries the caller's own `filter`
 * would have chosen, and nothing an archive could stretch into a
 * memory problem. Reads `filter` and `limits`; everything else goes to
 * fflate as given.
 */
export function guardedUnzip(
	bytes: Uint8Array,
	options: {
		filter?: (file: UnzipFileInfo) => boolean;
		limits?: Partial<ZipLimits>;
	} & Omit<Parameters<typeof unzipSync>[1], "filter"> = {},
): Unzipped {
	const limits = { ...ZIP_LIMITS, ...options.limits };
	scanCentralDirectory(bytes, limits);
	let budget = limits.maxBytes;
	// Counted here as well as in the scan: these are the entries fflate
	// actually walks, whatever the end record said.
	let seen = 0;
	const filter = (file: UnzipFileInfo): boolean => {
		if (++seen > limits.maxEntries)
			throw new ZipTooLarge("archive holds too many entries");
		if (options.filter && !options.filter(file)) return false;
		// A compressed size past the archive's own end is a lie.
		if (file.size > bytes.length) return false;
		// A stored entry is its bytes, so its two sizes agree.
		if (file.compression === STORED && file.size !== file.originalSize)
			return false;
		const cost = file.compression === STORED ? file.size : file.originalSize;
		if (cost > limits.maxEntryBytes) return false;
		if (
			file.compression !== STORED &&
			file.size > 0 &&
			file.originalSize / file.size > limits.maxRatio
		)
			return false;
		if (cost > budget) return false;
		budget -= cost;
		return true;
	};
	const out = unzipSync(bytes, { ...options, filter });
	let actual = 0;
	for (const data of Object.values(out)) actual += data.length;
	if (actual > limits.maxBytes)
		throw new ZipTooLarge("archive unpacks to too much to hold");
	return out;
}

/**
 * Refuse, before any other library unzips it, an archive this module
 * would not trust: for a reader (docx-preview's JSZip, SheetJS) that
 * inflates every entry itself and has no filter to ask. Unlike the
 * scan in `guardedUnzip`, it fails closed: an archive whose end record
 * or central directory cannot be read whole, or that spans disks, is
 * refused as invalid, and every deflated entry is stream-verified with
 * fflate.Inflate so lying headers cannot smuggle a decompression bomb.
 * Throws `ZipTooLarge` or an `Error`; returns nothing when the archive
 * may be opened.
 */
export function validateZip(
	bytes: Uint8Array,
	limits: Partial<ZipLimits> = {},
): void {
	const resolved = { ...ZIP_LIMITS, ...limits };
	const entries = readDirectory(bytes, resolved, true, false);
	if (!entries) throw new Error("Invalid archive");
	let totalActual = 0;
	for (const entry of entries) {
		if (entry.method === STORED) {
			totalActual += entry.compressed;
			if (totalActual > resolved.maxBytes)
				throw new ZipTooLarge("archive unpacks to too much to hold");
			continue;
		}
		if (entry.compressed === 0) continue;
		let entryActual = 0;
		const inflater = new Inflate((chunk) => {
			entryActual += chunk.length;
			totalActual += chunk.length;
			if (entryActual > resolved.maxEntryBytes)
				throw new ZipTooLarge("an entry unpacks to too much to hold");
			if (totalActual > resolved.maxBytes)
				throw new ZipTooLarge("archive unpacks to too much to hold");
			if (entry.original > 0 && entryActual > entry.original)
				throw new ZipTooLarge("an entry unpacks past its claimed size");
		});
		for (let off = entry.dataStart; off < entry.dataEnd; off += VERIFY_CHUNK) {
			const next = Math.min(off + VERIFY_CHUNK, entry.dataEnd);
			inflater.push(bytes.subarray(off, next), next === entry.dataEnd);
		}
		if (
			entry.compressed > 0 &&
			entryActual > MB &&
			entryActual / entry.compressed > resolved.maxRatio
		) {
			throw new ZipTooLarge("an entry expands past belief");
		}
	}
}

/** Compressed bytes handed to the browser's inflater at a time: at
 * deflate's ceiling it makes at most ~33 MB of them before it is asked
 * whether to go on. */
const NATIVE_CHUNK = 32 * 1024;
/** Milliseconds of unpacking before the page gets a turn. */
const TURN = 12;

const canInflate = (() => {
	let can: boolean | undefined;
	return () => {
		if (can === undefined)
			try {
				new DecompressionStream("deflate-raw");
				can = true;
			} catch {
				can = false;
			}
		return can;
	};
})();

const turn = () =>
	new Promise<void>((resolve) => {
		const channel = new MessageChannel();
		channel.port1.onmessage = () => {
			channel.port1.close();
			resolve();
		};
		channel.port2.postMessage(0);
	});

/** Gives the page a turn when one is due. */
function breather(): () => Promise<void> | undefined {
	let since = performance.now();
	return () =>
		performance.now() - since < TURN
			? undefined
			: turn().then(() => {
					since = performance.now();
				});
}

/**
 * One deflated entry, by the browser's own inflater: many times faster
 * than fflate in steps, which copies its 32 KB window and a 128 KB buffer
 * for each step (26 s for 80 MB of photos). Each piece that comes out is
 * counted before more goes in, and nothing past `most` is ever kept.
 */
async function inflateNative(
	data: Uint8Array,
	most: number,
	each: (piece: Uint8Array) => void,
	rest: () => Promise<void> | undefined,
): Promise<void> {
	const stream = new DecompressionStream("deflate-raw");
	const writer = stream.writable.getWriter();
	const reader = stream.readable.getReader();
	let made = 0;
	const feed = (async () => {
		for (let at = 0; at < data.length; at += NATIVE_CHUNK) {
			await writer.ready;
			await writer.write(
				data.subarray(at, at + NATIVE_CHUNK) as Uint8Array<ArrayBuffer>,
			);
		}
		await writer.close();
	})();
	// A fault in the data reaches the reader too, and is thrown there.
	feed.catch(() => {});
	try {
		for (;;) {
			const { done, value } = await reader.read();
			if (done) return;
			made += value.length;
			if (made > most)
				throw new ZipTooLarge("an entry unpacks past its claimed size");
			each(value);
			await rest();
		}
	} catch (err) {
		reader.cancel().catch(() => {});
		throw err;
	}
}

/**
 * `validateZip` without holding the page: the same limits, counted on the
 * same bytes. Without the browser's inflater (Chromium before 103), or for
 * an entry it will not read, `validateZip` has the last word. Returns the
 * entries `keep` names, so what was unpacked to be counted is not unpacked
 * again; empty when `validateZip` did the work.
 */
export async function validateZipAsync(
	bytes: Uint8Array,
	limits: Partial<ZipLimits> = {},
	keep?: (name: string) => boolean,
): Promise<Map<string, Blob>> {
	const kept = new Map<string, Blob>();
	const slowly = () => {
		validateZip(bytes, limits);
		return new Map<string, Blob>();
	};
	if (!canInflate()) return slowly();
	const resolved = { ...ZIP_LIMITS, ...limits };
	const entries = readDirectory(bytes, resolved, true, !!keep);
	if (!entries) throw new Error("Invalid archive");
	const rest = breather();
	let total = 0;
	for (const entry of entries) {
		const wanted = keep?.(entry.name);
		if (entry.method === STORED) {
			total += entry.compressed;
			if (wanted)
				kept.set(
					entry.name,
					new Blob([bytes.slice(entry.dataStart, entry.dataEnd)]),
				);
		} else if (entry.compressed > 0) {
			// Says it is empty and is not: nothing to hold it to.
			if (entry.original === 0) return slowly();
			let made = 0;
			const pieces: BlobPart[] = [];
			try {
				await inflateNative(
					bytes.subarray(entry.dataStart, entry.dataEnd),
					Math.min(entry.original, resolved.maxEntryBytes),
					(piece) => {
						made += piece.length;
						if (wanted) pieces.push(piece as BlobPart);
					},
					rest,
				);
			} catch (err) {
				if (err instanceof ZipTooLarge) throw err;
				return slowly();
			}
			total += made;
			if (wanted) kept.set(entry.name, new Blob(pieces));
		}
		if (total > resolved.maxBytes)
			throw new ZipTooLarge("archive unpacks to too much to hold");
	}
	return kept;
}

/**
 * The entries `want` names, unpacked without holding the page, under the
 * limits of `guardedUnzip`. One the browser's inflater will not read is
 * left to `guardedUnzip`.
 */
export async function unzipNamed(
	bytes: Uint8Array,
	want: (name: string) => boolean,
	signal?: AbortSignal,
): Promise<Unzipped> {
	const whole = () => guardedUnzip(bytes, { filter: (f) => want(f.name) });
	if (!canInflate()) return whole();
	const limits = ZIP_LIMITS;
	const entries = readDirectory(bytes, limits, false, true);
	if (!entries) return whole();
	const rest = breather();
	const out: Unzipped = {};
	let budget = limits.maxBytes;
	for (const entry of entries) {
		if (!want(entry.name)) continue;
		if (signal?.aborted) throw new DOMException("aborted", "AbortError");
		const { method, compressed, original, dataStart, dataEnd } = entry;
		const cost = method === STORED ? compressed : original;
		if (cost > limits.maxEntryBytes || cost > budget) continue;
		if (method === STORED) {
			if (compressed !== original) continue;
			out[entry.name] = bytes.slice(dataStart, dataEnd);
		} else if (method === DEFLATED) {
			if (compressed > 0 && original / compressed > limits.maxRatio) continue;
			const made = new Uint8Array(original);
			let at = 0;
			try {
				await inflateNative(
					bytes.subarray(dataStart, dataEnd),
					original,
					(piece) => {
						made.set(piece, at);
						at += piece.length;
					},
					rest,
				);
			} catch {
				if (signal?.aborted) throw new DOMException("aborted", "AbortError");
				return whole();
			}
			out[entry.name] = made.subarray(0, at);
		} else continue;
		budget -= cost;
	}
	return out;
}

/** Index a ZIP's central directory without inflating any entry, for
 * on-demand readers (such as comic book archives). */
export function indexZip(
	bytes: Uint8Array,
	limits: Partial<ZipLimits> = {},
): ZipEntryIndex[] {
	const resolved = { ...ZIP_LIMITS, ...limits };
	const entries = readDirectory(bytes, resolved, false, true);
	if (!entries) throw new Error("Invalid archive");
	return entries;
}

/** `extractZipEntry` without holding the page, for a picture turned to. */
export async function extractZipEntryAsync(
	bytes: Uint8Array,
	entry: ZipEntryIndex,
): Promise<Uint8Array> {
	const { method, compressed, original, dataStart, dataEnd } = entry;
	if (
		method === DEFLATED &&
		compressed > 0 &&
		original > 0 &&
		original <= ZIP_LIMITS.maxEntryBytes &&
		original / compressed <= ZIP_LIMITS.maxRatio &&
		canInflate()
	)
		try {
			const made = new Uint8Array(original);
			let at = 0;
			await inflateNative(
				bytes.subarray(dataStart, dataEnd),
				original,
				(piece) => {
					made.set(piece, at);
					at += piece.length;
				},
				breather(),
			);
			return made.subarray(0, at);
		} catch (err) {
			if (err instanceof ZipTooLarge) throw err;
		}
	return extractZipEntry(bytes, entry);
}

/** Extract a single indexed entry with streaming size enforcement. */
export function extractZipEntry(
	bytes: Uint8Array,
	entry: ZipEntryIndex,
	limits: Partial<ZipLimits> = {},
): Uint8Array {
	const resolved = { ...ZIP_LIMITS, ...limits };
	if (entry.method === STORED) {
		if (entry.compressed > resolved.maxEntryBytes)
			throw new ZipTooLarge("an entry is too large to unpack");
		return bytes.slice(entry.dataStart, entry.dataEnd);
	}
	if (entry.method !== DEFLATED)
		throw new Error("Unsupported compression method");
	if (entry.compressed === 0) return new Uint8Array(0);
	const chunks: Uint8Array[] = [];
	let entryActual = 0;
	const inflater = new Inflate((chunk) => {
		entryActual += chunk.length;
		if (entryActual > resolved.maxEntryBytes)
			throw new ZipTooLarge("an entry unpacks to too much to hold");
		if (entry.original > 0 && entryActual > entry.original)
			throw new ZipTooLarge("an entry unpacks past its claimed size");
		if (chunk.length > 0) chunks.push(chunk);
	});
	for (let off = entry.dataStart; off < entry.dataEnd; off += VERIFY_CHUNK) {
		const next = Math.min(off + VERIFY_CHUNK, entry.dataEnd);
		inflater.push(bytes.subarray(off, next), next === entry.dataEnd);
	}
	const out = new Uint8Array(entryActual);
	let offset = 0;
	for (const chunk of chunks) {
		out.set(chunk, offset);
		offset += chunk.length;
	}
	return out;
}

/** Read the archive's end record and central directory and refuse,
 * before anything is inflated, what no document should be. Without
 * `strict`, quiet about archives it cannot read at all: unzipSync
 * reports those its own way, and the filter above still sees every
 * entry it walks (and charges only the ones a caller wants). With
 * `strict`, for `validateZip`, what it cannot read is refused, and
 * every entry is charged. */
function scanCentralDirectory(
	bytes: Uint8Array,
	limits: ZipLimits,
	strict = false,
): void {
	if (!readDirectory(bytes, limits, strict, false) && strict)
		throw new Error("Invalid archive");
}

/** The scan itself: throws `ZipTooLarge` for what is too much, and is
 * null where the end record or directory cannot be read whole (or,
 * when `strict`, holds sizes no real entry has). */
function readDirectory(
	bytes: Uint8Array,
	limits: ZipLimits,
	strict: boolean,
	withNames: boolean,
): ZipEntryIndex[] | null {
	// The end-of-central-directory record sits at the end, followed only
	// by a comment of at most 65535 bytes. The record is 22 bytes; find
	// its signature 0x06054b50 from the back, as fflate does.
	let at = -1;
	const from = Math.max(0, bytes.length - 22 - 65535);
	for (let i = bytes.length - 22; i >= from; i--) {
		if (
			bytes[i] === 0x50 &&
			bytes[i + 1] === 0x4b &&
			bytes[i + 2] === 0x05 &&
			bytes[i + 3] === 0x06
		) {
			at = i;
			break;
		}
	}
	if (at < 0) return null;
	const u16 = (o: number) => bytes[o] | (bytes[o + 1] << 8);
	const u32 = (o: number) =>
		(bytes[o] |
			(bytes[o + 1] << 8) |
			(bytes[o + 2] << 16) |
			(bytes[o + 3] << 24)) >>>
		0;
	// The EOCD comment must reach the exact end of the archive: blocks
	// EOCD comment smuggling and trailing garbage after a fake EOCD.
	if (at + 22 + u16(at + 20) !== bytes.length) return null;
	// fflate follows a ZIP64 locator 20 bytes before the end record to a
	// second, 64-bit directory this scan would never see. No document a
	// reader opens needs ZIP64.
	if (at >= 20 && u32(at - 20) === 0x07064b50)
		throw new ZipTooLarge("archive is past the ZIP64 line");
	// An archive spread over disks is out of scope for a viewer.
	if (u16(at + 4) !== 0 || u16(at + 6) !== 0) return null;
	// fflate counts the entries on this disk (offset 8); the total
	// (offset 10) should agree, and the larger is the one to believe.
	const onDisk = u16(at + 8);
	const entries = Math.max(onDisk, u16(at + 10));
	// 65535 means ZIP64: too big for a document reader anyway.
	if (entries > limits.maxEntries)
		throw new ZipTooLarge(`archive holds ${entries} entries`);
	if (strict && onDisk !== entries) return null;
	// Walk the entries: each is 46 bytes of fixed fields, then its name,
	// extra field and comment.
	const start = u32(at + 16);
	let p = start;
	const end = p + u32(at + 12);
	if (p > bytes.length || end > bytes.length || (strict && end > at))
		return null;
	let totalOriginal = 0;
	const indexed: ZipEntryIndex[] = [];
	for (let n = 0; n < entries; n++) {
		if (p + 46 > end || u32(p) !== 0x02014b50) return null;
		const method = u16(p + 10);
		const compressed = u32(p + 20);
		const original = u32(p + 24);
		const nameLen = u16(p + 28);
		const extraLen = u16(p + 30);
		const commentLen = u16(p + 32);
		const lfh = u32(p + 42);
		if (p + 46 + nameLen + extraLen + commentLen > end) return null;
		if (compressed === 0xffffffff || original === 0xffffffff)
			throw new ZipTooLarge("archive is past the ZIP64 line");
		if (original > limits.maxEntryBytes)
			throw new ZipTooLarge("an entry claims to be too large to unpack");
		if (strict) {
			if (method !== STORED && method !== DEFLATED) return null;
			// Every entry, whichever a reader will want: a library with no
			// filter inflates them all.
			totalOriginal += Math.max(original, compressed);
			if (totalOriginal > limits.maxBytes)
				throw new ZipTooLarge("archive unpacks to too much to hold");
			if (
				compressed > 0 &&
				original > MB &&
				original / compressed > limits.maxRatio
			)
				throw new ZipTooLarge("an entry claims to expand past belief");
			// Sizes no real entry has: a stored entry is its own bytes,
			// a compressed one cannot be read past the directory, nor
			// inflate something out of nothing.
			if (method === STORED && compressed !== original) return null;
			if (compressed > start) return null;
			if (compressed === 0 && original > 0) return null;
			if (lfh + 30 > start) return null;
		}
		// Verify Local File Header matches Central Directory method/sizes
		// when present (accounting for bit 3 data descriptors).
		let dataStart = 0;
		let dataEnd = 0;
		if (lfh + 30 <= start) {
			if (u32(lfh) !== 0x04034b50) return null;
			const lfhFlags = u16(lfh + 6);
			const lfhMethod = u16(lfh + 8);
			const lfhCompressed = u32(lfh + 18);
			const lfhOriginal = u32(lfh + 22);
			if (lfhMethod !== method) return null;
			const usesDataDescriptor =
				(lfhFlags & 0x08) !== 0 && lfhCompressed === 0 && lfhOriginal === 0;
			if (
				!usesDataDescriptor &&
				(lfhCompressed !== compressed || lfhOriginal !== original)
			)
				return null;
			dataStart = lfh + 30 + u16(lfh + 26) + u16(lfh + 28);
			dataEnd = dataStart + compressed;
			if (dataStart > start || dataEnd > start) return null;
		} else if (strict || withNames) {
			return null;
		}
		indexed.push({
			name: withNames
				? utf8.decode(bytes.subarray(p + 46, p + 46 + nameLen))
				: "",
			method,
			compressed,
			original,
			dataStart,
			dataEnd,
		});
		p += 46 + nameLen + extraLen + commentLen;
	}
	return p <= end ? indexed : null;
}
