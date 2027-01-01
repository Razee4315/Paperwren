/**
 * The names at the top level of an OLE container, which is what the old
 * Office files are: a small file system, where an object placed in a
 * document is a folder holding a whole document of its own.
 */

const NONE = 0xffffffff;
/** Far more than any document's directory has. */
const MAX_ENTRIES = 16_384;

/** The names, or an empty list when the directory can't be read. */
export function oleTop(bytes: Uint8Array): string[] {
	if (bytes.length < 1024) return [];
	const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
	try {
		const size = 1 << view.getUint16(0x1e, true);
		if (size !== 512 && size !== 4096) return [];
		const sector = (n: number) => (n + 1) * size;
		// Each sector's successor is in the allocation table, whose own
		// sectors are listed in the header, then in a chain of lists.
		const table: number[] = [];
		for (let i = 0; i < 109; i++)
			table.push(view.getUint32(0x4c + i * 4, true));
		const tables = Math.min(view.getUint32(0x2c, true), bytes.length / size);
		let list = view.getUint32(0x44, true);
		while (table.length < tables && list < NONE - 4) {
			for (let i = 0; i < size / 4 - 1; i++)
				table.push(view.getUint32(sector(list) + i * 4, true));
			list = view.getUint32(sector(list) + size - 4, true);
		}
		const next = (n: number) =>
			view.getUint32(
				sector(table[Math.floor(n / (size / 4))]) + (n % (size / 4)) * 4,
				true,
			);
		const places: number[] = [];
		for (
			let at = view.getUint32(0x30, true);
			at < NONE - 4 && places.length < MAX_ENTRIES;
			at = next(at)
		)
			for (let i = 0; i < size; i += 128) places.push(sector(at) + i);
		// The first entry is the root. Its children are a tree of siblings.
		const names: string[] = [];
		const seen = new Set<number>([NONE]);
		const left = [view.getUint32(places[0] + 0x4c, true)];
		while (left.length) {
			const at = left.pop() as number;
			if (seen.has(at) || at >= places.length) continue;
			seen.add(at);
			const entry = places[at];
			const length = Math.min(64, view.getUint16(entry + 0x40, true));
			let name = "";
			for (let i = 0; i + 2 < length; i += 2)
				name += String.fromCharCode(view.getUint16(entry + i, true));
			names.push(name);
			left.push(
				view.getUint32(entry + 0x44, true),
				view.getUint32(entry + 0x48, true),
			);
		}
		return names;
	} catch {
		// Cut short or damaged.
		return [];
	}
}
