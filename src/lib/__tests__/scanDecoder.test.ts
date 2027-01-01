import { readFileSync } from "node:fs";
import { afterEach, describe, expect, it, vi } from "vitest";
import {
	DESKTOP_MAX_PIXELS,
	MAX_PIXELS,
	installScanDecoder,
	isSmooth,
	plainJpeg,
	readSize,
} from "../scanDecoder";

const seg = (marker: number, body: number[]) => [
	0xff,
	marker,
	(body.length + 2) >> 8,
	(body.length + 2) & 255,
	...body,
];
const chars = (s: string) => [...s].map((c) => c.charCodeAt(0));
const frame = (w: number, h: number) =>
	seg(0xc0, [8, h >> 8, h & 255, w >> 8, w & 255, 3, 1, 0x22, 0]);
const jpeg = (...parts: number[][]) =>
	new Uint8Array([0xff, 0xd8, ...parts.flat(), 0xff, 0xda, 0, 2, 9, 9]);

describe("large JPEG pictures of a scan (#130, #131)", () => {
	it("takes the EXIF part out and nothing else (#80)", () => {
		const jfif = seg(0xe0, chars("JFIF\0"));
		const exif = seg(0xe1, [...chars("Exif\0\0"), 1, 2, 3]);
		const xmp = seg(0xe1, chars("http://ns"));
		const adobe = seg(0xee, chars("Adobe"));
		const data = jpeg(jfif, exif, xmp, adobe, frame(3000, 4240));
		const before = data.slice();
		const read = plainJpeg(data);
		expect(read).toMatchObject({ width: 3000, height: 4240 });
		expect(read?.bytes).toEqual(jpeg(jfif, xmp, adobe, frame(3000, 4240)));
		// The bytes are the open file's own: they are never changed.
		expect(data).toEqual(before);
	});

	it("leaves a picture without EXIF as it is", () => {
		const data = jpeg(frame(10, 20));
		expect(plainJpeg(data)?.bytes).toBe(data);
	});

	it("gives up on what is not a whole JPEG", () => {
		expect(plainJpeg(new Uint8Array([1, 2, 3, 4]))).toBeNull();
		expect(plainJpeg(new Uint8Array([0xff, 0xd8, 0xff, 0xe0, 9, 9]))).toBe(
			null,
		);
		expect(plainJpeg(jpeg())).toBeNull();
	});

	it("asks for an eighth step within the limit, never a soft one", () => {
		expect(readSize(1600, 2000)).toEqual({ width: 1600, height: 2000, fit: 1 });
		expect(readSize(3000, 4240)).toEqual({ width: 1500, height: 2120, fit: 1 });
		for (const [w, h] of [
			[2100, 2100],
			[2480, 3508],
			[6000, 8000],
			[9000, 12000],
			[20000, 30000],
		]) {
			const { width, height, fit } = readSize(w, h);
			const pixels = width * height * fit * fit;
			expect(pixels).toBeLessThanOrEqual(MAX_PIXELS + 1);
			expect(pixels).toBeGreaterThan(2 * 1024 * 1024 - 1);
		}
	});

	describe("standing in for the browser's decoder", () => {
		afterEach(() => vi.unstubAllGlobals());

		it("reads one at a time, at the size asked, and frees the frame", async () => {
			let open = 0;
			let most = 0;
			const asked: object[] = [];
			const closed = vi.fn();
			class Native {
				static isTypeSupported = async () => true;
				constructor(init: object) {
					asked.push(init);
				}
				async decode() {
					most = Math.max(most, ++open);
					await new Promise((done) => setTimeout(done, 5));
					open--;
					// A browser that takes no notice of the size asked for.
					return {
						image: { displayWidth: 3000, displayHeight: 4240, close: closed },
					};
				}
				close() {}
			}
			vi.stubGlobal(
				"OffscreenCanvas",
				class {
					constructor(
						public width: number,
						public height: number,
					) {}
					getContext = () => ({ drawImage() {} });
					transferToImageBitmap = () => ({
						width: this.width,
						height: this.height,
					});
				},
			);
			const scope: { ImageDecoder?: unknown } = { ImageDecoder: Native };
			installScanDecoder(scope);
			const Ours = scope.ImageDecoder as {
				new (
					init: object,
				): {
					decode(): Promise<{ image: { width: number; height: number } }>;
				};
				isTypeSupported(type: string): Promise<boolean>;
			};
			expect(await Ours.isTypeSupported("image/jpeg")).toBe(true);
			expect(await Ours.isTypeSupported("image/bmp")).toBe(false);
			const data = jpeg(frame(3000, 4240));
			const broken = new Ours({ data: new Uint8Array(4) }).decode();
			const pages = [1, 2, 3].map(() => new Ours({ data }).decode());
			// pdf.js's own decoder takes over from a failure.
			await expect(broken).rejects.toThrow();
			for (const { image } of await Promise.all(pages))
				expect(image.width * image.height).toBeLessThanOrEqual(
					MAX_PIXELS * 1.001,
				);
			expect(most).toBe(1);
			expect(closed).toHaveBeenCalledTimes(3);
			expect(asked[0]).toMatchObject({
				desiredWidth: 1500,
				desiredHeight: 2120,
				colorSpaceConversion: "none",
			});
		});

		it("reads several at once on a computer, and only shadows small", async () => {
			let open = 0;
			let most = 0;
			const asked: { desiredWidth: number }[] = [];
			class Native {
				static isTypeSupported = async () => true;
				private size: { desiredWidth: number; desiredHeight: number };
				constructor(init: { desiredWidth: number; desiredHeight: number }) {
					this.size = init;
					asked.push(init);
				}
				async decode() {
					most = Math.max(most, ++open);
					await new Promise((done) => setTimeout(done, 5));
					open--;
					return {
						image: {
							displayWidth: this.size.desiredWidth,
							displayHeight: this.size.desiredHeight,
							close() {},
						},
					};
				}
				close() {}
			}
			vi.stubGlobal(
				"OffscreenCanvas",
				class {
					getContext = () => ({ drawImage() {} });
					transferToImageBitmap = () => ({});
				},
			);
			const scope: { ImageDecoder?: unknown } = { ImageDecoder: Native };
			installScanDecoder(scope, DESKTOP_MAX_PIXELS, 4);
			const Ours = scope.ImageDecoder as {
				new (init: object): { decode(): Promise<unknown> };
			};
			const empty = jpeg(frame(4972, 2616));
			const detailed = new Uint8Array(4972 * 2616 * 0.1);
			detailed.set(empty);
			await Promise.all([
				new Ours({ data: empty, onlyMask: true }).decode(),
				new Ours({ data: empty }).decode(),
				new Ours({ data: detailed, onlyMask: true }).decode(),
			]);
			expect(most).toBe(3);
			expect(asked.map((x) => x.desiredWidth)).toEqual([1865, 4972, 4972]);
		});

		it("tells a shadow from a picture by how little is in it", () => {
			// The shadow of a web page's picture, and a screenshot of one.
			expect(isSmooth(90_531, 4972, 2616)).toBe(true);
			expect(isSmooth(36_109, 1327, 2630)).toBe(true);
			expect(isSmooth(392_220, 3200, 2000)).toBe(false);
		});

		it("does nothing where the browser has none", () => {
			const scope = {};
			installScanDecoder(scope);
			expect(scope).toEqual({});
		});
	});

	it("still finds the places it edits in pdf.js's worker", () => {
		// vite.config.ts stops a build when these change; this says so sooner.
		const worker = readFileSync(
			"node_modules/pdfjs-dist/legacy/build/pdf.worker.mjs",
			"utf8",
		).replace(/\r\n/g, "\n");
		for (const text of [
			"!this.needsDecode) {\n        let imageLength = originalHeight * rowBytes;",
			"const bitmap = await this.image.getTransferableImage();",
			"operatorList.addOp(OPS.paintFormXObjectBegin, args);\n    await this.getOperatorList({",
			"args, optionalContent, hasMask);\n    if (cacheGlobally) {",
			'type: "image/jpeg",\n        preferAnimation: false\n      });',
		])
			expect(worker.split(text)).toHaveLength(2);
	});
});
