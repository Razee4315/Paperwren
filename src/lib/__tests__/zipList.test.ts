import { strToU8, zipSync } from "fflate";
import { describe, expect, it } from "vitest";
import { sniffFormat } from "../sniff";
import { listZip, readZipItem } from "../zipList";

const buffer = (bytes: Uint8Array) => bytes.slice().buffer as ArrayBuffer;
const PDF = strToU8(`${String.fromCharCode(37)}PDF-1.4 a lease`);

/** One stored file, written by hand: `name` in any encoding. With `big`,
 * its sizes stand where ZIP64 puts them, as OneDrive writes them. */
function handmade(name: number[], flags = 0, big = false): Uint8Array {
	const data = strToU8("hello");
	const out: number[] = [];
	const u16 = (n: number) => out.push(n & 255, (n >> 8) & 255);
	const u32 = (n: number) => {
		u16(n & 0xffff);
		u16(n >>> 16);
	};
	const u64 = (n: number) => {
		u32(n);
		u32(0);
	};
	const size = () => u32(big ? 0xffffffff : data.length);
	u32(0x04034b50);
	u16(45);
	u16(flags);
	for (let i = 0; i < 3; i++) u16(0);
	u32(0);
	size();
	size();
	u16(name.length);
	u16(0);
	out.push(...name, ...data);
	const directory = out.length;
	u32(0x02014b50);
	u16(45);
	u16(45);
	u16(flags);
	for (let i = 0; i < 3; i++) u16(0);
	u32(0);
	size();
	size();
	u16(name.length);
	u16(big ? 28 : 0);
	for (let i = 0; i < 3; i++) u16(0);
	u32(0);
	u32(big ? 0xffffffff : 0);
	out.push(...name);
	if (big) {
		u16(1);
		u16(24);
		u64(data.length);
		u64(data.length);
		u64(0);
	}
	const end = out.length;
	if (big) {
		u32(0x06064b50);
		u64(44);
		u16(45);
		u16(45);
		u32(0);
		u32(0);
		u64(1);
		u64(1);
		u64(end - directory);
		u64(directory);
		u32(0x07064b50);
		u32(0);
		u64(end);
		u32(1);
	}
	u32(0x06054b50);
	u16(0);
	u16(0);
	u16(big ? 0xffff : 1);
	u16(big ? 0xffff : 1);
	u32(big ? 0xffffffff : end - directory);
	u32(big ? 0xffffffff : directory);
	u16(0);
	return Uint8Array.from(out);
}

describe("the files in a ZIP", () => {
	it("are listed with their folders, without a system's own", async () => {
		const zip = zipSync({
			"Lease/Lease.pdf": PDF,
			"notes.txt": strToU8("notes"),
			"__MACOSX/._notes.txt": strToU8("x"),
			".DS_Store": strToU8("x"),
			"Empty/": new Uint8Array(0),
		});
		const list = listZip(zip) ?? [];
		expect(list.map(({ folder, name, size }) => [folder, name, size])).toEqual([
			["Lease", "Lease.pdf", PDF.length],
			["", "notes.txt", 5],
		]);
		expect(await readZipItem(zip, list[0])).toEqual(PDF);
	});

	it("are read from the kind OneDrive writes", async () => {
		const zip = handmade([...strToU8("a.txt")], 0, true);
		const [item] = listZip(zip) ?? [];
		expect(item).toMatchObject({ name: "a.txt", size: 5, locked: false });
		expect(await readZipItem(zip, item)).toEqual(strToU8("hello"));
		expect(sniffFormat(buffer(zip), "files.zip")).toBe("zip");
	});

	it("keep their names, whatever letters they were written in", () => {
		const name = (codes: number[]) => listZip(handmade(codes))?.[0].name;
		// "Übersicht" and "Straße" on a German computer.
		expect(name([0x9a, ...strToU8("bersicht.txt")])).toBe("Übersicht.txt");
		expect(name([...strToU8("Stra"), 0xe1, ...strToU8("e.txt")])).toBe(
			"Straße.txt",
		);
		expect(name([...new TextEncoder().encode("договор.txt")])).toBe(
			"договор.txt",
		);
	});

	it("say when they have a password", async () => {
		const zip = handmade([...strToU8("a.pdf")], 1);
		const [item] = listZip(zip) ?? [];
		expect(item.locked).toBe(true);
		await expect(readZipItem(zip, item)).rejects.toThrow("locked");
	});

	it("are not guessed at when the archive is cut short", () => {
		const zip = zipSync({ "a.txt": strToU8("a".repeat(500)) });
		expect(listZip(zip.slice(0, zip.length >> 1))).toBeNull();
		expect(listZip(new Uint8Array(0))).toBeNull();
	});
});

describe("what a ZIP is opened as", () => {
	const zip = (files: Record<string, string | Uint8Array>, level: 0 | 6 = 6) =>
		buffer(
			zipSync(
				Object.fromEntries(
					Object.entries(files).map(([name, data]) => [
						name,
						typeof data === "string" ? strToU8(data) : data,
					]),
				),
				{ level },
			),
		);

	it("is a list, even when its first file is a PDF as it is", () => {
		expect(
			sniffFormat(zip({ "Lease.pdf": PDF, "b.txt": "b" }, 0), "a.zip"),
		).toBe("zip");
	});

	it("is a comic when it holds only pictures", () => {
		const pictures = Object.fromEntries(
			Array.from({ length: 9 }, (_, i) => [`${i}.jpg`, "x"]),
		);
		expect(sniffFormat(zip(pictures), "photos.zip")).toBe("cbz");
		// A contract among the photos would be lost in one.
		const mixed = { ...pictures, "Contract.pdf": PDF };
		expect(sniffFormat(zip(mixed), "photos.zip")).toBe("zip");
		expect(sniffFormat(zip(mixed), "book.cbz")).toBe("cbz");
	});

	it("is Apple's document by what is in it", () => {
		const pages = { "Index/Document.iwa": "x", "preview.jpg": "x" };
		expect(sniffFormat(zip(pages), "Letter.pages")).toBe("pages");
		expect(sniffFormat(zip(pages), "Budget.numbers")).toBe("numbers");
		expect(sniffFormat(zip({ ...pages, "Index/Slide-1.iwa": "x" }))).toBe(
			"key",
		);
	});

	it("is not a list of a program's parts, or of a broken document's", () => {
		expect(sniffFormat(zip({ "AndroidManifest.xml": "x" }), "")).toBe(
			"unknown",
		);
		expect(sniffFormat(zip({ "a.txt": "x" }), "app.jar")).toBe("unknown");
		expect(sniffFormat(zip({ "a.txt": "x" }), "letter.docx")).toBe("unknown");
	});
});
