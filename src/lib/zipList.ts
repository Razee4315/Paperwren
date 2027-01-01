/**
 * What is inside a ZIP, as a list. Only its directory is read: nothing is
 * unpacked until a file is opened, and then that one only, under the
 * limits of safeZip.ts.
 *
 * It has a reader of its own, as the one in safeZip.ts is made to refuse
 * what no document should be. A folder of papers is more varied: OneDrive
 * writes every download as ZIP64, an older program writes names in the
 * letters of its own country, and a file inside may have a password.
 */

import {
	ZIP_LIMITS,
	type ZipEntryIndex,
	extractZipEntryAsync,
} from "./safeZip";
import { guessEncoding } from "./textEncoding";

export interface ZipItem {
	/** The file's own name. */
	name: string;
	/** The folder it is in, "" for the top. */
	folder: string;
	size: number;
	/** Written with a password: it cannot be read here. */
	locked: boolean;
	entry: ZipEntryIndex;
}

/** Codes 128 to 175 of a Western computer's old code page, which Windows
 * writes accented names in, and the other letters in it. */
const WESTERN = "ÇüéâäàåçêëèïîìÄÅÉæÆôöòûùÿÖÜø£Ø×ƒáíóúñÑªº¿®¬½¼¡«»";
const WESTERN_REST: Record<number, string> = {
	181: "Á",
	182: "Â",
	183: "À",
	198: "ã",
	199: "Ã",
	210: "Ê",
	214: "Í",
	224: "Ó",
	225: "ß",
	226: "Ô",
	228: "õ",
	229: "Õ",
	233: "Ú",
};
/** An end record, and the comment that may follow it. */
const TAIL = 22 + 0xffff;
const IN_64 = 0xffffffff;

/** What an archive carries besides its contents (a Mac's resource forks,
 * a folder's thumbnails). */
const JUNK = /(^|\/)(__MACOSX\/|\.|Thumbs\.db$|desktop\.ini$)/i;

/** The names of an archive that does not say how they are written. */
function decodeNames(raw: Uint8Array[], marked: boolean[]): string[] {
	const utf8 = new TextDecoder("utf-8", { fatal: true });
	const read = (bytes: Uint8Array) => {
		try {
			return utf8.decode(bytes);
		} catch {
			return null;
		}
	};
	const names = raw.map(read);
	if (names.every((name) => name !== null)) return names as string[];
	// One guess for them all: a single short name says too little.
	const rest = raw.filter((_, i) => names[i] === null);
	const joined = new Uint8Array(rest.reduce((n, b) => n + b.length + 1, 0));
	let at = 0;
	for (const bytes of rest) {
		joined.set(bytes, at);
		at += bytes.length + 1;
	}
	const guess = guessEncoding(joined);
	const other =
		guess === "windows-1252" || guess === "utf-8"
			? null
			: new TextDecoder(guess);
	return names.map((name, i) => {
		if (name !== null) return name;
		if (marked[i]) return new TextDecoder().decode(raw[i]);
		if (other) return other.decode(raw[i]);
		return Array.from(raw[i], (b) =>
			b < 0x80
				? String.fromCharCode(b)
				: (WESTERN[b - 0x80] ?? WESTERN_REST[b] ?? "_"),
		).join("");
	});
}

/** The files in an archive, or null when its directory cannot be read (it
 * is cut short, or not a ZIP). Folders and junk are left out. */
export function listZip(bytes: Uint8Array): ZipItem[] | null {
	const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
	try {
		const u16 = (o: number) => view.getUint16(o, true);
		const u32 = (o: number) => view.getUint32(o, true);
		const u64 = (o: number) => u32(o) + u32(o + 4) * 2 ** 32;
		let end = bytes.length - 22;
		const last = Math.max(0, bytes.length - TAIL);
		while (end >= last && u32(end) !== 0x06054b50) end--;
		if (end < last) return null;
		let count = u16(end + 10);
		let at = u32(end + 16);
		if (end >= 20 && u32(end - 20) === 0x07064b50) {
			const big = u64(end - 20 + 8);
			if (u32(big) !== 0x06064b50) return null;
			count = u64(big + 32);
			at = u64(big + 48);
		}
		if (count > ZIP_LIMITS.maxEntries) return null;
		const raw: Uint8Array[] = [];
		const marked: boolean[] = [];
		const found: Array<Omit<ZipItem, "name" | "folder">> = [];
		for (let n = 0; n < count; n++) {
			if (u32(at) !== 0x02014b50) return null;
			const flags = u16(at + 8);
			const nameAt = at + 46;
			const extraAt = nameAt + u16(at + 28);
			const after = extraAt + u16(at + 30);
			let compressed = u32(at + 20);
			let original = u32(at + 24);
			let start = u32(at + 42);
			// Sizes too long for the old fields stand in an extra one, each
			// only if its old field says so.
			for (let x = extraAt; x + 4 <= after; x += 4 + u16(x + 2)) {
				if (u16(x) !== 1) continue;
				let field = x + 4;
				if (original === IN_64) {
					original = u64(field);
					field += 8;
				}
				if (compressed === IN_64) {
					compressed = u64(field);
					field += 8;
				}
				if (start === IN_64) start = u64(field);
				break;
			}
			if (u32(start) !== 0x04034b50) return null;
			const dataStart = start + 30 + u16(start + 26) + u16(start + 28);
			const dataEnd = dataStart + compressed;
			if (dataEnd > bytes.length) return null;
			raw.push(bytes.subarray(nameAt, extraAt));
			marked.push((flags & 0x800) !== 0);
			found.push({
				size: original,
				locked: (flags & 1) !== 0,
				entry: {
					name: "",
					method: u16(at + 10),
					compressed,
					original,
					dataStart,
					dataEnd,
				},
			});
			at = after + u16(at + 32);
		}
		const names = decodeNames(raw, marked);
		return found.flatMap((item, i) => {
			// Windows programs have written paths their own way.
			const path = names[i].replace(/\\/g, "/").replace(/^\/+/, "");
			if (!path || path.endsWith("/") || JUNK.test(path)) return [];
			const cut = path.lastIndexOf("/");
			return [
				{
					...item,
					entry: { ...item.entry, name: path },
					name: path.slice(cut + 1),
					folder: cut < 0 ? "" : path.slice(0, cut),
				},
			];
		});
	} catch {
		// Something points outside the file.
		return null;
	}
}

/** One file's bytes. Throws when it is damaged, or packed in a way that
 * cannot be read here. */
export async function readZipItem(
	bytes: Uint8Array,
	item: ZipItem,
): Promise<Uint8Array> {
	if (item.locked) throw new Error("locked");
	const out = await extractZipEntryAsync(bytes, item.entry);
	if (out.length !== item.size) throw new Error("corrupt: cut short");
	return out;
}
