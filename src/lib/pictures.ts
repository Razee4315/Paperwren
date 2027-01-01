/**
 * A file as a run of pictures to show one at a time: a photo is one,
 * a scanned TIFF holds a page each, a comic book archive (CBZ) a picture
 * each. Each is drawn only when it is asked for, so a long comic is not
 * unpacked into memory whole.
 */

import type { FileFormat } from "./formats";
import { type ZipEntryIndex, extractZipEntryAsync, indexZip } from "./safeZip";
import { COMIC_PAGE, isJunk, sniffImageType } from "./sniff";
import { PictureTooLarge, type Utif, drawTiff, shrinkFor } from "./tiffPixels";
import type {
	PageSize,
	TiffWorkerRequest,
	TiffWorkerResponse,
} from "./tiffWorker";

export interface Pictures {
	count: number;
	/** The type of the file's pictures ("image/tiff", "image/heic"...). */
	type: string;
	/** Picture `i` as something an <img> shows. */
	page(i: number): Promise<Blob>;
	/** Its own size in pixels, where `page` drew it smaller to fit in
	 * memory. Known once it is drawn. */
	full?(i: number): PageSize | undefined;
}

const byName = new Intl.Collator(undefined, {
	numeric: true,
	sensitivity: "base",
});

/** A comic's pages, in the order their names count up ("page2" before
 * "page10"). */
export function comicPages(names: string[]): string[] {
	return names
		.filter((n) => COMIC_PAGE.test(n) && !isJunk(n))
		.sort(byName.compare);
}

/** How many extracted CBZ pages stay cached at once. */
const COMIC_KEPT = 6;

function comic(bytes: Uint8Array): Pictures {
	const indexed = indexZip(bytes);
	const byPageName = new Map<string, ZipEntryIndex>();
	for (const entry of indexed) {
		if (COMIC_PAGE.test(entry.name) && !isJunk(entry.name)) {
			byPageName.set(entry.name, entry);
		}
	}
	const names = comicPages([...byPageName.keys()]);
	const cache = new Map<number, Promise<Blob>>();
	return {
		count: names.length,
		type: "application/vnd.comicbook+zip",
		page: (i) => {
			let hit = cache.get(i);
			if (hit) {
				cache.delete(i);
				cache.set(i, hit);
				return hit;
			}
			hit = (async () => {
				const entry = byPageName.get(names[i]);
				if (!entry) throw new Error("comic page out of range");
				const data = await extractZipEntryAsync(bytes, entry);
				return new Blob([data as BlobPart], {
					type: sniffImageType(data) ?? "image/jpeg",
				});
			})();
			hit.catch(() => {
				if (cache.get(i) === hit) cache.delete(i);
			});
			cache.set(i, hit);
			if (cache.size > COMIC_KEPT) {
				const oldest = cache.keys().next().value;
				if (oldest !== undefined) cache.delete(oldest);
			}
			return hit;
		},
	};
}

/** How many drawn TIFF pages are kept at once. */
const TIFF_KEPT = 8;
const MAX_TIFF_IFDS = 512;
/** A colour page at 600 dpi takes a slow phone most of this. One that takes
 * longer is too much for the device, not damaged. */
const TIFF_WORKER_TIMEOUT_MS = 60_000;

/** Pre-walk a TIFF's IFD chain to reject cycles, out-of-bounds offsets,
 * and excessive IFD counts before UTIF.decode() runs. */
export function validateTiffIfds(buffer: ArrayBuffer): void {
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

async function rgbaToPngBlob(
	rgba: Uint8Array,
	width: number,
	height: number,
): Promise<Blob> {
	const canvas = document.createElement("canvas");
	try {
		canvas.width = width;
		canvas.height = height;
		const ctx = canvas.getContext("2d");
		if (!ctx) throw new Error("no canvas");
		ctx.putImageData(
			new ImageData(
				new Uint8ClampedArray(
					rgba.buffer as ArrayBuffer,
					rgba.byteOffset,
					rgba.byteLength,
				),
				width,
				height,
			),
			0,
			0,
		);
		const png = await new Promise<Blob | null>((resolve) =>
			canvas.toBlob(resolve, "image/png"),
		);
		if (!png) throw new Error("not drawn");
		return png;
	} finally {
		canvas.width = canvas.height = 0;
	}
}

let tiffWorker: Worker | null = null;
let tiffJobs = 0;
const tiffWaiting = new Map<
	number,
	{
		resolve: (res: TiffWorkerResponse) => void;
		reject: (err: Error) => void;
		timer: ReturnType<typeof setTimeout>;
	}
>();

function stopTiffWorker(reason?: Error) {
	if (reason) {
		for (const job of tiffWaiting.values()) {
			clearTimeout(job.timer);
			job.reject(reason);
		}
		tiffWaiting.clear();
	}
	tiffWorker?.terminate();
	tiffWorker = null;
}

function callTiffWorker(
	req:
		| { op: "count"; buffer: ArrayBuffer }
		| { op: "page"; buffer: ArrayBuffer; index: number },
): Promise<TiffWorkerResponse> {
	if (!tiffWorker) {
		tiffWorker = new Worker(new URL("./tiffWorker.ts", import.meta.url), {
			type: "module",
		});
		tiffWorker.onmessage = (event: MessageEvent<TiffWorkerResponse>) => {
			const job = tiffWaiting.get(event.data.id);
			if (!job) return;
			clearTimeout(job.timer);
			tiffWaiting.delete(event.data.id);
			job.resolve(event.data);
			if (!tiffWaiting.size) stopTiffWorker();
		};
		tiffWorker.onerror = (event) => {
			stopTiffWorker(new Error(event.message || "TIFF worker failed"));
		};
	}
	const id = ++tiffJobs;
	return new Promise((resolve, reject) => {
		const timer = setTimeout(() => {
			if (!tiffWaiting.has(id)) return;
			tiffWaiting.delete(id);
			const late = new PictureTooLarge("TIFF worker timed out");
			stopTiffWorker(late);
			reject(late);
		}, TIFF_WORKER_TIMEOUT_MS);
		tiffWaiting.set(id, { resolve, reject, timer });
		try {
			const copy = req.buffer.slice(0);
			const message: TiffWorkerRequest =
				req.op === "count"
					? { id, op: "count", buffer: copy }
					: { id, op: "page", buffer: copy, index: req.index };
			tiffWorker?.postMessage(message, [copy]);
		} catch (err) {
			clearTimeout(timer);
			tiffWaiting.delete(id);
			if (!tiffWaiting.size) stopTiffWorker();
			reject(err instanceof Error ? err : new Error(String(err)));
		}
	});
}

/** A TIFF's pages, each drawn when it is shown. Reduced copies a scanner
 * adds as thumbnails (subfile type 1) are not pages. */
async function tiff(buffer: ArrayBuffer): Promise<Pictures> {
	validateTiffIfds(buffer);
	if (typeof Worker !== "undefined") {
		try {
			const res = await callTiffWorker({ op: "count", buffer });
			if (!res.ok) throw new Error(res.error);
			if ("count" in res) {
				const drawn = new Map<number, Promise<Blob>>();
				const sizes = new Map<number, PageSize>();
				return {
					count: res.count,
					type: "image/tiff",
					full: (i) => sizes.get(i),
					page: (i) => {
						let blob = drawn.get(i);
						if (blob) {
							drawn.delete(i);
							drawn.set(i, blob);
						} else {
							blob = (async () => {
								const pageRes = await callTiffWorker({
									op: "page",
									buffer,
									index: i,
								});
								if (!pageRes.ok)
									throw pageRes.large
										? new PictureTooLarge(pageRes.error)
										: new Error(pageRes.error);
								if ("full" in pageRes && pageRes.full)
									sizes.set(i, pageRes.full);
								if ("blob" in pageRes) return pageRes.blob;
								if ("rgba" in pageRes) {
									return rgbaToPngBlob(
										new Uint8Array(pageRes.rgba),
										pageRes.width,
										pageRes.height,
									);
								}
								throw new Error("not drawn");
							})();
							blob.catch(() => {
								if (drawn.get(i) === blob) drawn.delete(i);
							});
							drawn.set(i, blob);
							if (drawn.size > TIFF_KEPT) {
								const oldest = drawn.keys().next().value;
								if (oldest !== undefined) drawn.delete(oldest);
							}
						}
						return blob;
					},
				};
			}
		} catch (err) {
			// Validation / corrupt-file errors must propagate rather than falling back.
			if (err instanceof Error && /corrupt:|timed out/i.test(err.message)) {
				throw err;
			}
		}
	}

	// Main-thread fallback for non-Worker / jsdom test environments.
	const imported = (await import("utif2")) as unknown as {
		default?: Utif;
	} & Utif;
	const UTIF = imported.default ?? imported;
	const ifds = UTIF.decode(buffer);
	const pages = ifds.filter((ifd) => {
		const kind = (ifd.t254 as number[] | undefined)?.[0] ?? 0;
		return Boolean(ifd.t256 && ifd.t257 && (kind & 1) === 0);
	});
	// The last few pages drawn, kept to turn back to: a long scan is
	// not held as hundreds of PNGs.
	const drawn = new Map<number, Promise<Blob>>();
	const sizes = new Map<number, PageSize>();
	return {
		count: pages.length,
		type: "image/tiff",
		full: (i) => sizes.get(i),
		page: (i) => {
			let blob = drawn.get(i);
			if (blob) {
				// Most recently used goes to the back of the line.
				drawn.delete(i);
				drawn.set(i, blob);
			} else {
				blob = (async () => {
					const ifd = pages[i];
					if (!ifd) throw new Error("TIFF page out of range");
					const shrink = shrinkFor(ifd);
					UTIF.decodeImage(buffer, ifd, ifds);
					if (shrink > 1) sizes.set(i, { w: ifd.width, h: ifd.height });
					let rgba = new Uint8Array(0);
					let w = 0;
					let h = 0;
					drawTiff(
						UTIF,
						ifd,
						shrink,
						(width, height) => {
							w = width;
							h = height;
							rgba = new Uint8Array(w * h * 4);
						},
						(band, top) => rgba.set(band, top * w * 4),
					);
					// The decoded pixels are the heavy part: let them go.
					ifd.data = undefined;
					return rgbaToPngBlob(rgba, w, h);
				})();
				blob.catch(() => {
					if (drawn.get(i) === blob) drawn.delete(i);
				});
				drawn.set(i, blob);
				if (drawn.size > TIFF_KEPT) {
					const oldest = drawn.keys().next().value;
					if (oldest !== undefined) drawn.delete(oldest);
				}
			}
			return blob;
		},
	};
}

/** The pictures of a file Paperwren shows as pictures. */
export async function readPictures(
	data: ArrayBuffer,
	format: FileFormat,
): Promise<Pictures> {
	const bytes = new Uint8Array(data);
	if (format === "cbz") return comic(bytes);
	const type = sniffImageType(bytes) ?? "image/png";
	if (type === "image/tiff") return tiff(data);
	const one = new Blob([data], { type });
	return { count: 1, type, page: async () => one };
}

declare global {
	interface Window {
		/** MainActivity's answer to decodePicture: the token, and the
		 * picture as a base64 JPEG, or null. */
		__paperwrenDecoded?: (token: string, jpeg: string | null) => void;
	}
}

/** Above this, a picture is not passed across to be drawn. */
const DECODE_MAX = 40 * 1024 * 1024;
let decodes = 0;

function toBase64(bytes: Uint8Array): string {
	let out = "";
	for (let i = 0; i < bytes.length; i += 0x8000)
		out += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
	return btoa(out);
}

/** HEIF brands that hold HEVC pictures: iPhone photos and the like. */
const HEIC_BRANDS = new Set(["heic", "heix", "heim", "heis", "hevc", "hevx"]);

/** Whether the bytes are a HEIC (an "ftyp" box naming a HEVC brand,
 * or a plain HEIF one). AVIF shares the box and the plain "mif1" brand,
 * and is left out: webviews draw it themselves. */
export function looksHeif(bytes: Uint8Array): boolean {
	if (bytes.length < 16) return false;
	const text = (at: number) =>
		String.fromCharCode(bytes[at], bytes[at + 1], bytes[at + 2], bytes[at + 3]);
	if (text(4) !== "ftyp") return false;
	const size = Math.min(
		bytes.length,
		new DataView(bytes.buffer, bytes.byteOffset).getUint32(0),
	);
	const brands: string[] = [];
	for (let at = 8; at + 4 <= size; at += 4) brands.push(text(at));
	if (brands.some((b) => b === "avif" || b === "avis")) return false;
	return (
		brands.some((b) => HEIC_BRANDS.has(b)) ||
		brands[0] === "mif1" ||
		brands[0] === "msf1"
	);
}

let heicWorker: Worker | null = null;
let heicJobs = 0;
const heicWaiting = new Map<number, (jpeg: Blob | null) => void>();

/** A HEIC decoded by libheif in a worker (lib/heicWorker.ts), as a
 * JPEG; null when it cannot be. The worker is made on first use. The
 * bytes are handed over, not copied: `bytes` is empty afterwards when
 * it was the whole of its buffer. */
function libheifDecode(bytes: Uint8Array): Promise<Blob | null> {
	if (typeof Worker === "undefined") return Promise.resolve(null);
	if (!heicWorker) {
		heicWorker = new Worker(new URL("./heicWorker.ts", import.meta.url), {
			type: "module",
		});
		heicWorker.onmessage = (
			event: MessageEvent<{ id: number; jpeg: Blob | null }>,
		) => {
			heicWaiting.get(event.data.id)?.(event.data.jpeg);
			heicWaiting.delete(event.data.id);
			if (!heicWaiting.size) {
				heicWorker?.terminate();
				heicWorker = null;
			}
		};
		heicWorker.onerror = () => {
			for (const done of heicWaiting.values()) done(null);
			heicWaiting.clear();
			heicWorker?.terminate();
			heicWorker = null;
		};
	}
	const id = ++heicJobs;
	return new Promise((resolve) => {
		heicWaiting.set(id, resolve);
		// A view into a larger buffer is cut out first: handing that
		// buffer over would empty whatever else it holds.
		const own =
			bytes.byteOffset === 0 && bytes.byteLength === bytes.buffer.byteLength
				? bytes
				: bytes.slice();
		heicWorker?.postMessage({ id, bytes: own }, [own.buffer as ArrayBuffer]);
	});
}

/**
 * A picture the webview cannot draw, handed back as a JPEG: drawn by
 * Android itself where it can, and a HEIC decoded by libheif where the
 * system cannot (Windows). Null where nothing can. The bytes may be
 * handed to a worker: do not read them afterwards.
 */
export async function systemDecode(bytes: Uint8Array): Promise<Blob | null> {
	const drawn = await androidDecode(bytes);
	if (drawn) return drawn;
	if (!looksHeif(bytes) || bytes.byteLength > DECODE_MAX) return null;
	return libheifDecode(bytes);
}

/** The decodes MainActivity has not answered yet, by token. One
 * answerer reads them all: decodes that overlap and end out of order
 * each still reach their own caller. */
const decodeWaiting = new Map<string, (jpeg: string | null) => void>();

function hearDecoded() {
	if (window.__paperwrenDecoded) return;
	window.__paperwrenDecoded = (token, jpeg) => {
		const done = decodeWaiting.get(token);
		decodeWaiting.delete(token);
		done?.(jpeg);
	};
}

/** Android draws it (HEIC among others) and hands back a JPEG. */
function androidDecode(bytes: Uint8Array): Promise<Blob | null> {
	const bridge = window.__paperwrenAndroidExtras;
	if (!bridge?.decodePicture || bytes.byteLength > DECODE_MAX)
		return Promise.resolve(null);
	hearDecoded();
	const token = `d${++decodes}`;
	return new Promise((resolve) => {
		decodeWaiting.set(token, (jpeg) => {
			if (!jpeg) return resolve(null);
			const raw = atob(jpeg);
			const out = new Uint8Array(raw.length);
			for (let i = 0; i < raw.length; i++) out[i] = raw.charCodeAt(i);
			resolve(new Blob([out], { type: "image/jpeg" }));
		});
		let asked = false;
		try {
			asked = !!bridge.decodePicture?.(toBase64(bytes), token);
		} catch {
			// The bridge refused it: as if it had said no.
		}
		if (!asked) {
			decodeWaiting.delete(token);
			resolve(null);
		}
	});
}
