/**
 * Off-main-thread parsing: spreadsheets (SheetJS), legacy binary Word
 * and PowerPoint files, and RTF; and unlocking password-protected
 * Office files. The UI posts bytes and gets plain data back;
 * terminating the worker cancels the work.
 */

import type { PackedCells } from "./cellPack";
import type { OdsMeta } from "./odsMeta";
import type { Extracted } from "./office/model";
import type { RawDeck } from "./office/ppt";
import type { GridSheet, ParseResult, TextTable } from "./workbookModel";

export type WorkerRequest =
	| {
			type: "workbook";
			/** The file's bytes, or its text where it is a text file. */
			buffer: ArrayBuffer | string;
			/** A web page's tables, read where there is a DOM, in place of it. */
			table?: TextTable;
			/** How the reader writes a date (sheetDates.ts). */
			shortDate?: string;
	  }
	| { type: "doc" | "ppt" | "rtf"; buffer: ArrayBuffer }
	| { type: "decrypt"; buffer: ArrayBuffer; password: string };

/** A workbook as it reaches the screen: each sheet's cells packed
 * (lib/cellPack.ts), so a big one is not hundreds of thousands of
 * objects to unpack. */
export type PackedParseResult =
	| (Omit<Extract<ParseResult, { ok: true }>, "sheets"> & {
			ok: true;
			sheets: Array<Omit<GridSheet, "cells"> & { packed: PackedCells }>;
	  })
	| Extract<ParseResult, { ok: false }>;

export type DecryptResult =
	| { ok: true; data: ArrayBuffer }
	| { ok: false; reason: "password" | "unsupported" | "corrupt" };

export type DocResult =
	| { ok: true; doc: Extracted }
	| { ok: false; reason: "corrupt" | "password" };

export type DeckResult =
	| { ok: true; deck: RawDeck; textOnly: boolean }
	| { ok: false; reason: "corrupt" | "password" };

const OLE_MAGIC = [0xd0, 0xcf, 0x11, 0xe0, 0xa1, 0xb1, 0x1a, 0xe1];
const ENDOFCHAIN = 0xfffffffe;
const FREESECT = 0xffffffff;
const MAX_CFB_SECTORS = 2_000_000;
const MAX_DIR_SECTORS = 4096;
const MAX_DIR_ENTRIES = 16_384;

const u16 = (b: Uint8Array, o: number) => b[o] | (b[o + 1] << 8);
const u32 = (b: Uint8Array, o: number) =>
	(b[o] | (b[o + 1] << 8) | (b[o + 2] << 16) | (b[o + 3] << 24)) >>> 0;

function isOle(bytes: Uint8Array): boolean {
	if (bytes.length < 8) return false;
	for (let i = 0; i < 8; i++) if (bytes[i] !== OLE_MAGIC[i]) return false;
	return true;
}

/**
 * Lightweight OLE/CFB structural check before handing bytes to XLSX.CFB.read:
 * verifies header magic, sector size, DIFAT/FAT bounds, directory entry counts,
 * and ensures FAT chains contain no cycles or out-of-range sector pointers.
 */
function validateCfb(bytes: Uint8Array): void {
	if (bytes.length < 512 || !isOle(bytes))
		throw new Error("corrupt: invalid CFB header");
	if (u16(bytes, 0x1c) !== 0xfffe)
		throw new Error("corrupt: invalid CFB byte order");
	const shift = u16(bytes, 0x1e);
	if (shift !== 9 && shift !== 12)
		throw new Error("corrupt: unsupported CFB sector size");
	const sectorSize = 1 << shift;
	if (bytes.length < sectorSize)
		throw new Error("corrupt: truncated CFB header");
	const totalSectors = Math.ceil((bytes.length - sectorSize) / sectorSize);
	if (totalSectors <= 0 || totalSectors > MAX_CFB_SECTORS)
		throw new Error("corrupt: invalid CFB sector count");

	const numFat = u32(bytes, 0x2c);
	const firstDir = u32(bytes, 0x30);
	const miniCutoff = u32(bytes, 0x38);
	const firstMiniFat = u32(bytes, 0x3c);
	const numMiniFat = u32(bytes, 0x40);
	const firstDifat = u32(bytes, 0x44);
	const numDifat = u32(bytes, 0x48);

	if (numFat === 0 || numFat > totalSectors)
		throw new Error("corrupt: invalid FAT sector count");
	if (firstDir >= totalSectors)
		throw new Error("corrupt: invalid directory sector");
	if (numMiniFat > totalSectors || numDifat > totalSectors)
		throw new Error("corrupt: invalid CFB auxiliary sector count");

	const sectorOffset = (sid: number) => (sid + 1) * sectorSize;
	const entriesPerSector = sectorSize / 4;

	// Collect FAT sector IDs from header (109 entries) + DIFAT chain.
	const fatSectors: number[] = [];
	const seenFat = new Set<number>();
	const addFat = (sid: number): boolean => {
		if (sid === FREESECT || sid === ENDOFCHAIN) return false;
		if (
			sid >= totalSectors ||
			sectorOffset(sid) + sectorSize > bytes.length ||
			seenFat.has(sid)
		)
			throw new Error("corrupt: invalid FAT sector pointer");
		seenFat.add(sid);
		fatSectors.push(sid);
		return true;
	};
	for (let i = 0; i < 109 && fatSectors.length < numFat; i++) {
		addFat(u32(bytes, 0x4c + i * 4));
	}
	let difatSid = firstDifat;
	const seenDifat = new Set<number>();
	for (let i = 0; i < numDifat; i++) {
		if (difatSid === ENDOFCHAIN || difatSid === FREESECT) break;
		if (
			difatSid >= totalSectors ||
			sectorOffset(difatSid) + sectorSize > bytes.length ||
			seenDifat.has(difatSid)
		)
			throw new Error("corrupt: DIFAT cycle or out of bounds");
		seenDifat.add(difatSid);
		const base = sectorOffset(difatSid);
		const perDifat = entriesPerSector - 1;
		for (let j = 0; j < perDifat && fatSectors.length < numFat; j++) {
			addFat(u32(bytes, base + j * 4));
		}
		difatSid = u32(bytes, base + perDifat * 4);
	}
	if (fatSectors.length === 0) throw new Error("corrupt: no FAT sectors found");

	const fatNext = (sid: number): number => {
		const idx = Math.floor(sid / entriesPerSector);
		if (idx >= fatSectors.length)
			throw new Error("corrupt: FAT lookup out of bounds");
		const base = sectorOffset(fatSectors[idx]);
		return u32(bytes, base + (sid % entriesPerSector) * 4);
	};

	const walkChain = (startSid: number, maxSteps: number): number[] => {
		const chain: number[] = [];
		const visited = new Set<number>();
		let sid = startSid;
		while (sid !== ENDOFCHAIN) {
			if (sid >= totalSectors || visited.has(sid) || chain.length >= maxSteps)
				throw new Error("corrupt: FAT cycle or invalid sector");
			visited.add(sid);
			chain.push(sid);
			sid = fatNext(sid);
		}
		return chain;
	};

	// Verify directory chain, miniFAT chain, and stream FAT chains.
	const dirSectors = walkChain(
		firstDir,
		Math.min(totalSectors, MAX_DIR_SECTORS),
	);
	if (firstMiniFat !== ENDOFCHAIN && firstMiniFat !== FREESECT) {
		walkChain(firstMiniFat, totalSectors);
	}

	const dirsPerSector = sectorSize / 128;
	let dirCount = 0;
	for (const sid of dirSectors) {
		const base = sectorOffset(sid);
		for (let i = 0; i < dirsPerSector; i++) {
			const entry = base + i * 128;
			if (entry + 128 > bytes.length) break;
			const type = bytes[entry + 66];
			if (type === 0) continue;
			if (++dirCount > MAX_DIR_ENTRIES)
				throw new Error("corrupt: too many CFB directory entries");
			const startSid = u32(bytes, entry + 116);
			const sizeLo = u32(bytes, entry + 120);
			const sizeHi = shift === 12 ? u32(bytes, entry + 124) : 0;
			const size = sizeLo + sizeHi * 2 ** 32;
			if (startSid === ENDOFCHAIN || startSid === FREESECT || size === 0)
				continue;
			// Root entry (type 5) holds the mini-stream in regular FAT; regular
			// streams (type 2) with size >= miniCutoff also use regular FAT.
			if (type === 5 || (type === 2 && size >= miniCutoff)) {
				walkChain(startSid, totalSectors);
			}
		}
	}
}

/** SheetJS, fetched only by the jobs that need it: an RTF never loads
 * it. The legacy readers and unlocking use its CFB reader; workbooks
 * use the whole of it. */
const loadXlsx = () => import("xlsx");

async function cfbLookup(buffer: ArrayBuffer) {
	const bytes = new Uint8Array(buffer);
	validateCfb(bytes);
	const XLSX = await loadXlsx();
	const cfb = XLSX.CFB.read(bytes, { type: "array" });
	return (name: string): Uint8Array | null => {
		const entry = XLSX.CFB.find(cfb, name);
		if (!entry?.content) return null;
		return entry.content instanceof Uint8Array
			? entry.content
			: Uint8Array.from(entry.content as number[]);
	};
}

const isPassword = (err: unknown) => String(err).includes("password");

/** Run the faithful reader; if the file defeats it (but is not
 * locked), fall back to the plain-text one. */
function withFallback<T>(rich: () => T, plain: () => T): T {
	try {
		return rich();
	} catch (err) {
		if (isPassword(err)) throw err;
		return plain();
	}
}

async function unlock(buffer: ArrayBuffer, password: string) {
	try {
		const [{ decryptPackage }, lookup] = await Promise.all([
			import("./office/crypto"),
			cfbLookup(buffer),
		]);
		const data = await decryptPackage(lookup, password);
		// A copy sized to the file: the plain bytes sit inside a larger buffer.
		const out = data.slice().buffer as ArrayBuffer;
		(self as unknown as Worker).postMessage(
			{ ok: true, data: out } satisfies DecryptResult,
			[out],
		);
	} catch (err) {
		self.postMessage({
			ok: false,
			reason: isPassword(err)
				? "password"
				: String(err).includes("unsupported")
					? "unsupported"
					: "corrupt",
		} satisfies DecryptResult);
	}
}

/** A ZIP-based workbook (xlsx, xlsm, ods): it starts "PK". */
const isZip = (bytes: Uint8Array) =>
	bytes.length >= 4 && bytes[0] === 0x50 && bytes[1] === 0x4b;

self.onmessage = async (event: MessageEvent<WorkerRequest>) => {
	const msg = event.data;
	if (msg.type === "decrypt") {
		unlock(msg.buffer, msg.password);
		return;
	}
	try {
		if (msg.type === "workbook") {
			const bytes =
				typeof msg.buffer === "string" ? null : new Uint8Array(msg.buffer);
			// SheetJS unzips every part itself, with no limit of its own:
			// refuse a bomb before it starts. Legacy binary .xls uses CFB.
			let ods: OdsMeta | null = null;
			if (bytes && isZip(bytes)) {
				const { validateZipAsync } = await import("./safeZip");
				await validateZipAsync(bytes);
				ods = (await import("./odsMeta")).readOdsMeta(bytes);
				// Its parts are enciphered: read on, they would look damaged.
				if (ods?.locked) throw new Error("password");
			} else if (bytes && isOle(bytes)) {
				validateCfb(bytes);
			}
			const [{ readXlsxStyles }, { parseWorkbook }, { packCells }, XLSX] =
				await Promise.all([
					import("./sheetStyles"),
					import("./workbookModel"),
					import("./cellPack"),
					loadXlsx(),
				]);
			const styles = bytes ? readXlsxStyles(bytes) : null;
			const result = parseWorkbook(XLSX, msg.table ?? msg.buffer, styles, {
				dense: !!bytes && isZip(bytes) && !ods,
				shortDate: msg.shortDate,
				systemDates: ods?.systemDates,
				activeSheet: ods?.activeSheet,
			});
			if (!result.ok) {
				self.postMessage(result satisfies PackedParseResult);
				return;
			}
			// The lists of places and styles are handed over, not copied.
			const moved: ArrayBuffer[] = [];
			const sheets = result.sheets.map(({ cells, ...sheet }) => {
				const packed = packCells(cells);
				if (packed.numbers) moved.push(packed.numbers.buffer as ArrayBuffer);
				moved.push(
					packed.keys.buffer as ArrayBuffer,
					packed.styles.buffer as ArrayBuffer,
				);
				return { ...sheet, packed };
			});
			(self as unknown as Worker).postMessage(
				{ ...result, sheets } satisfies PackedParseResult,
				moved,
			);
		} else if (msg.type === "rtf") {
			const { extractRtf } = await import("./office/rtf");
			self.postMessage({
				ok: true,
				doc: extractRtf(new Uint8Array(msg.buffer)),
			} satisfies DocResult);
		} else if (msg.type === "doc") {
			const [{ parseDoc }, { extractDoc }, lookup] = await Promise.all([
				import("./office/doc"),
				import("./office/legacy"),
				cfbLookup(msg.buffer),
			]);
			self.postMessage({
				ok: true,
				doc: withFallback<Extracted>(
					() => parseDoc(lookup),
					() => extractDoc(lookup),
				),
			} satisfies DocResult);
		} else {
			const [{ parsePpt }, { extractPpt }, { textDeck }, lookup] =
				await Promise.all([
					import("./office/ppt"),
					import("./office/legacy"),
					import("./office/deck"),
					cfbLookup(msg.buffer),
				]);
			let textOnly = false;
			const deck = withFallback(
				() => parsePpt(lookup),
				() => {
					const text = extractPpt(lookup);
					textOnly = true;
					return textDeck(text.kind === "slides" ? text.slides : []);
				},
			);
			self.postMessage({ ok: true, deck, textOnly } satisfies DeckResult);
		}
	} catch (err) {
		self.postMessage({
			ok: false,
			reason: isPassword(err) ? "password" : "corrupt",
			detail: String(err),
		});
	}
};
