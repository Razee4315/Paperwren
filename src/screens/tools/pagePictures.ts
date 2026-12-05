/**
 * Pictures as a PDF page can hold them: a JPEG or a PNG. One that is
 * already either is kept as it is. Anything else is read the way the
 * picture viewer reads it (lib/pictures): a TIFF gives a picture for
 * each of its pages, an SVG is drawn at a size that prints sharply, and
 * a HEIC the webview cannot draw goes to Android, or to libheif in a
 * worker. Loaded only by Images to PDF.
 */

import { readPictures, systemDecode } from "@/lib/pictures";

export interface PagePicture {
	bytes: Uint8Array;
	type: "jpg" | "png";
}

/** A picture none of the ways could read. */
export class UnreadPicture extends Error {
	readonly reason = "unread";
	constructor(readonly file: string) {
		super(`${file} could not be read as a picture`);
	}
}

/** The longest side an SVG is drawn at: about 170 dpi on A4. */
const SVG_SIDE = 2000;

const isJpeg = (b: Uint8Array) => b[0] === 0xff && b[1] === 0xd8;
const isPng = (b: Uint8Array) => b[0] === 0x89 && b[1] === 0x50;

/** An SVG's own width and height, from its viewBox, for one that does
 * not say how big it is. */
async function svgShape(blob: Blob): Promise<[number, number] | null> {
	const head = await blob.slice(0, 4096).text();
	const box =
		/viewBox\s*=\s*["']\s*[-\d.e]+[\s,]+[-\d.e]+[\s,]+([\d.e]+)[\s,]+([\d.e]+)/i.exec(
			head,
		);
	const w = Number(box?.[1]);
	const h = Number(box?.[2]);
	return w > 0 && h > 0 ? [w, h] : null;
}

/** Drawn by the webview onto a white page: a JPEG for a photo, a PNG
 * for a drawing. Null when the webview cannot draw it. */
async function drawn(blob: Blob, vector: boolean): Promise<PagePicture | null> {
	const url = URL.createObjectURL(blob);
	const img = new Image();
	const canvas = document.createElement("canvas");
	try {
		img.src = url;
		try {
			await img.decode();
		} catch {
			return null;
		}
		let w = img.naturalWidth;
		let h = img.naturalHeight;
		if (vector) {
			if (!w || !h) [w, h] = (await svgShape(blob)) ?? [SVG_SIDE, SVG_SIDE];
			const scale = SVG_SIDE / Math.max(w, h);
			w = Math.max(1, Math.round(w * scale));
			h = Math.max(1, Math.round(h * scale));
		}
		if (!w || !h) return null;
		canvas.width = w;
		canvas.height = h;
		const ctx = canvas.getContext("2d");
		if (!ctx) return null;
		ctx.fillStyle = "#fff";
		ctx.fillRect(0, 0, w, h);
		ctx.drawImage(img, 0, 0, w, h);
		const out = await new Promise<Blob | null>((done) =>
			vector
				? canvas.toBlob(done, "image/png")
				: canvas.toBlob(done, "image/jpeg", 0.92),
		);
		if (!out) return null;
		return {
			bytes: new Uint8Array(await out.arrayBuffer()),
			type: vector ? "png" : "jpg",
		};
	} finally {
		URL.revokeObjectURL(url);
		img.src = "";
		canvas.width = 0;
		canvas.height = 0;
	}
}

async function asPage(blob: Blob): Promise<PagePicture | null> {
	const bytes = new Uint8Array(await blob.arrayBuffer());
	if (isJpeg(bytes)) return { bytes, type: "jpg" };
	if (isPng(bytes)) return { bytes, type: "png" };
	const shown = await drawn(blob, blob.type === "image/svg+xml");
	if (shown) return shown;
	// What the webview cannot draw (HEIC, mostly). These bytes are our
	// own copy, so handing them to a worker empties nothing else.
	const jpeg = await systemDecode(bytes);
	return jpeg
		? { bytes: new Uint8Array(await jpeg.arrayBuffer()), type: "jpg" }
		: null;
}

/** A picture file's pages, each a JPEG or a PNG. Throws UnreadPicture
 * when any of them cannot be read. */
export async function pagePictures(
	bytes: Uint8Array,
	name: string,
): Promise<PagePicture[]> {
	if (isJpeg(bytes)) return [{ bytes, type: "jpg" }];
	if (isPng(bytes)) return [{ bytes, type: "png" }];
	try {
		const whole =
			bytes.byteOffset === 0 && bytes.byteLength === bytes.buffer.byteLength
				? (bytes.buffer as ArrayBuffer)
				: (bytes.slice().buffer as ArrayBuffer);
		const pictures = await readPictures(whole, "image");
		const out: PagePicture[] = [];
		for (let i = 0; i < pictures.count; i++) {
			const page = await asPage(await pictures.page(i));
			if (!page) throw new UnreadPicture(name);
			out.push(page);
		}
		if (!out.length) throw new UnreadPicture(name);
		return out;
	} catch (err) {
		throw err instanceof UnreadPicture ? err : new UnreadPicture(name);
	}
}
