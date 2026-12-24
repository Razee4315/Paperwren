import { readFileSync } from "node:fs";
import { zipSync } from "fflate";
import { describe, expect, it } from "vitest";
import { looksHeif, readPictures, validateTiffIfds } from "../pictures";

const file = (name: string) => new Uint8Array(readFileSync(`fixtures/${name}`));

describe("telling a HEIC from other pictures", () => {
	it("knows an iPhone photo", () => {
		expect(looksHeif(file("features/photo.heic"))).toBe(true);
	});

	it("leaves AVIF, JPEG and PNG to the webview", () => {
		expect(looksHeif(file("features/photo.avif"))).toBe(false);
		expect(looksHeif(file("features/photo.jpg"))).toBe(false);
		expect(looksHeif(file("sample.png"))).toBe(false);
		expect(looksHeif(new Uint8Array(4))).toBe(false);
	});
});

describe("TIFF IFD validation and CBZ on-demand extraction", () => {
	it("rejects a cyclic TIFF IFD chain before decoding", () => {
		// Little-endian TIFF with IFD at offset 8 whose next-IFD pointer loops back to 8.
		const buf = new ArrayBuffer(16);
		const view = new DataView(buf);
		view.setUint16(0, 0x4949, false);
		view.setUint16(2, 42, true);
		view.setUint32(4, 8, true);
		view.setUint16(8, 0, true); // 0 entries
		view.setUint32(10, 8, true); // next IFD = 8 (cycle)
		expect(() => validateTiffIfds(buf)).toThrow("cycle");
	});

	it("rejects a TIFF exceeding the maximum IFD count", () => {
		const count = 513;
		const buf = new ArrayBuffer(8 + count * 6);
		const view = new DataView(buf);
		view.setUint16(0, 0x4949, false);
		view.setUint16(2, 42, true);
		view.setUint32(4, 8, true);
		for (let i = 0; i < count; i++) {
			const at = 8 + i * 6;
			view.setUint16(at, 0, true);
			view.setUint32(at + 2, i + 1 < count ? at + 6 : 0, true);
		}
		expect(() => validateTiffIfds(buf)).toThrow("too many TIFF IFDs");
	});

	it("indexes CBZ pages on open and extracts requested pages on demand", async () => {
		const png = file("sample.png");
		const cbz = zipSync({
			"page2.jpg": file("features/photo.jpg"),
			"page10.png": png,
			"page1.png": png,
			"__MACOSX/._page1.png": new Uint8Array([1, 2, 3]),
		});
		const pics = await readPictures(
			cbz.buffer.slice(cbz.byteOffset, cbz.byteOffset + cbz.byteLength),
			"cbz",
		);
		expect(pics.count).toBe(3);
		expect(pics.type).toBe("application/vnd.comicbook+zip");
		const first = await pics.page(0);
		expect(first.type).toBe("image/png");
		expect(first.size).toBe(png.byteLength);
		// Natural order puts page2 before page10.
		expect((await pics.page(1)).type).toBe("image/jpeg");
	});
});
