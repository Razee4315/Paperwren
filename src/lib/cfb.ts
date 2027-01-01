/**
 * The container of old Office files and Outlook messages: a small file
 * system in one file ("compound file"). Read as a tree of folders and
 * streams; a stream's bytes are put together only when asked for.
 */

export interface CfbEntry {
	name: string;
	size: number;
	/** What a folder holds, by name; empty for a stream. */
	children: Map<string, CfbEntry>;
	/** A stream's bytes. */
	read(): Uint8Array;
}

/** From here on a number is a mark (the end of a chain), not a place. */
const MARKS = 0xfffffffa;
/** Far more entries than any message or document has. */
const MAX_ENTRIES = 65_536;
const NOTHING = new Uint8Array(0);

/** The top folder of a compound file, or null when it cannot be read. */
export function readCfb(bytes: Uint8Array): CfbEntry | null {
	if (bytes.length < 1536) return null;
	const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
	const u32 = (o: number) => view.getUint32(o, true);
	try {
		const shift = view.getUint16(0x1e, true);
		if (shift !== 9 && shift !== 12) return null;
		const size = 1 << shift;
		const perSector = size / 4;
		const most = Math.ceil(bytes.length / size);
		const place = (n: number) => (n + 1) * size;

		// Where the allocation table is: 109 places in the header, the rest
		// in a chain of their own.
		const tables: number[] = [];
		for (let i = 0; i < 109; i++) tables.push(u32(0x4c + i * 4));
		const wanted = Math.min(u32(0x2c), most);
		let more = u32(0x44);
		while (tables.length < wanted && more < MARKS) {
			for (let i = 0; i < perSector - 1; i++)
				tables.push(u32(place(more) + i * 4));
			more = u32(place(more) + size - 4);
		}
		const next = (n: number) =>
			u32(place(tables[Math.floor(n / perSector)]) + (n % perSector) * 4);
		/** The sectors of a stream. It has no more than the file has, so a
		 * chain that runs in a circle ends. */
		const chain = (first: number, limit = most): number[] => {
			const out: number[] = [];
			for (let n = first; n < MARKS && out.length < limit; n = next(n))
				out.push(n);
			return out;
		};
		const gather = (sectors: number[], length: number) => {
			const out = new Uint8Array(Math.min(length, sectors.length * size));
			sectors.forEach((n, i) => {
				const at = i * size;
				// The file was cut short before this.
				if (place(n) >= bytes.length) throw new Error("corrupt: cut short");
				if (at < out.length)
					out.set(
						bytes.subarray(
							place(n),
							place(n) + Math.min(size, out.length - at),
						),
						at,
					);
			});
			return out;
		};

		const places: number[] = [];
		for (const n of chain(u32(0x30)))
			for (let i = 0; i < size && places.length < MAX_ENTRIES; i += 128)
				places.push(place(n) + i);
		const root = places[0];

		// Streams under 4,096 bytes share the sectors of one stream, in
		// pieces of 64, with a table of their own.
		const cutoff = u32(0x38);
		let small: { data: Uint8Array; next: DataView } | null = null;
		const smallParts = () => {
			if (!small) {
				const table = gather(chain(u32(0x3c)), most * size);
				small = {
					data: gather(chain(u32(root + 0x74)), u32(root + 0x78)),
					next: new DataView(table.buffer),
				};
			}
			return small;
		};
		const readStream = (first: number, length: number) => {
			if (!length) return NOTHING;
			if (length >= cutoff)
				return gather(chain(first, Math.ceil(length / size)), length);
			const { data, next: after } = smallParts();
			const out = new Uint8Array(length);
			let at = 0;
			for (let n = first; n < MARKS && at < length; at += 64) {
				out.set(data.subarray(n * 64, n * 64 + Math.min(64, length - at)), at);
				n = after.getUint32(n * 4, true);
			}
			return out;
		};

		const seen = new Set<number>();
		/** A folder's entries hang from each other as a tree. */
		const folder = (first: number): Map<string, CfbEntry> => {
			const out = new Map<string, CfbEntry>();
			const left = [first];
			while (left.length) {
				const at = left.pop() as number;
				if (at >= places.length || seen.has(at)) continue;
				seen.add(at);
				const entry = places[at];
				left.push(u32(entry + 0x44), u32(entry + 0x48));
				const length = Math.min(64, view.getUint16(entry + 0x40, true));
				let name = "";
				for (let i = 0; i + 2 < length; i += 2)
					name += String.fromCharCode(view.getUint16(entry + i, true));
				const kind = bytes[entry + 0x42];
				if (kind !== 1 && kind !== 2) continue;
				const start = u32(entry + 0x74);
				const long = Math.min(u32(entry + 0x78), bytes.length);
				out.set(name, {
					name,
					size: kind === 2 ? long : 0,
					children: kind === 1 ? folder(u32(entry + 0x4c)) : new Map(),
					read: () => (kind === 2 ? readStream(start, long) : NOTHING),
				});
			}
			return out;
		};
		return {
			name: "",
			size: 0,
			children: folder(u32(root + 0x4c)),
			read: () => NOTHING,
		};
	} catch {
		// Cut short or damaged.
		return null;
	}
}
