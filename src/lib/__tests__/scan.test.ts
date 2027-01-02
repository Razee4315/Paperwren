// @vitest-environment node
import { PDFDocument } from "@cantoo/pdf-lib";
import * as pdfjs from "pdfjs-dist/legacy/build/pdf.mjs";
import { describe, expect, it } from "vitest";
import { SCAN_MARK, scansToPdf } from "../pdfTools";
import {
	type Quad,
	area,
	clampQuad,
	fullQuad,
	isConvex,
	moveHandle,
	orderCorners,
	pageSize,
	project,
	quadGap,
	rectToQuad,
	validCrop,
} from "../scan/geometry";
import { choosePage } from "../scan/pageEdges";
import {
	type Pixels,
	allLooks,
	applyLook,
	clean,
	toBlackWhite,
	toGray,
	turn,
	warp,
} from "../scan/pixels";

pdfjs.GlobalWorkerOptions.workerSrc = new URL(
	"../../../node_modules/pdfjs-dist/legacy/build/pdf.worker.mjs",
	import.meta.url,
).toString();

const tilted: Quad = [
	{ x: 30, y: 20 },
	{ x: 170, y: 40 },
	{ x: 160, y: 230 },
	{ x: 20, y: 210 },
];

/** A width × height picture painted by `paint(x, y) -> [r, g, b]`. */
function picture(
	width: number,
	height: number,
	paint: (x: number, y: number) => [number, number, number],
): Pixels {
	const data = new Uint8ClampedArray(width * height * 4);
	for (let y = 0; y < height; y++)
		for (let x = 0; x < width; x++) {
			const i = (y * width + x) * 4;
			const [r, g, b] = paint(x, y);
			data[i] = r;
			data[i + 1] = g;
			data[i + 2] = b;
			data[i + 3] = 255;
		}
	return { data, width, height };
}

const at = (p: Pixels, x: number, y: number) => {
	const i = (Math.round(y) * p.width + Math.round(x)) * 4;
	return [p.data[i], p.data[i + 1], p.data[i + 2]];
};

describe("scan geometry", () => {
	it("orders four points clockwise from the top left", () => {
		const shuffled = [tilted[2], tilted[0], tilted[3], tilted[1]];
		expect(orderCorners(shuffled)).toEqual(tilted);
	});

	it("tells a page shape from a crossed one", () => {
		expect(isConvex(tilted)).toBe(true);
		expect(isConvex([tilted[0], tilted[3], tilted[2], tilted[1]])).toBe(false);
		const crossed: Quad = [tilted[0], tilted[2], tilted[1], tilted[3]];
		expect(isConvex(crossed)).toBe(false);
		const flat: Quad = [
			{ x: 0, y: 0 },
			{ x: 5, y: 0 },
			{ x: 10, y: 0 },
			{ x: 0, y: 10 },
		];
		expect(isConvex(flat)).toBe(false);
	});

	it("rejects collapsed corners, tiny boxes and strips, but keeps narrow receipts", () => {
		expect(validCrop(fullQuad(30, 30), 1000, 1000)).toBe(false);
		expect(validCrop(fullQuad(1000, 5), 1000, 1000)).toBe(false);
		expect(validCrop(fullQuad(45, 1000), 1000, 1000)).toBe(true);
		expect(validCrop(fullQuad(4, 3), 4, 3)).toBe(true);
		const dent = fullQuad(1000, 1000);
		dent[0] = { x: 499, y: 500 };
		expect(validCrop(dent, 1000, 1000)).toBe(false);
		dent[0].y = Number.NaN;
		expect(validCrop(dent, 1000, 1000)).toBe(false);
	});

	it("stops a fast corner drag just before the opposite diagonal", () => {
		const start = fullQuad(600, 800);
		const moved = moveHandle(start, 0, 600, 800, 600, 800);
		expect(validCrop(moved, 600, 800)).toBe(true);
		expect(moved[0].x).toBeGreaterThan(290);
		expect(moved[0].x).toBeLessThan(300);
		expect(moved.slice(1)).toEqual(start.slice(1));
		expect(start[0]).toEqual({ x: 0, y: 0 });
	});

	it("keeps a dragged edge in front of its opposite, including repeated key steps", () => {
		const start = fullQuad(600, 800, 0.1);
		let moved = moveHandle(start, 4, 0, 1000, 600, 800);
		for (let i = 0; i < 5; i++) moved = moveHandle(moved, 4, 0, 16, 600, 800);
		expect(validCrop(moved, 600, 800)).toBe(true);
		expect(moved[0].y).toBeCloseTo(714, 1);
		expect(moved[0].y).toEqual(moved[1].y);
		expect(moved.slice(2)).toEqual(start.slice(2));
		const back = moveHandle(moved, 4, 0, -16, 600, 800);
		expect(back[0].y).toBeCloseTo(698, 1);
	});

	it("moves both ends of a tilted edge only as far as the frame", () => {
		const moved = moveHandle(tilted, 7, -100, 0, 200, 250);
		expect(moved[3].x).toBe(0);
		expect(moved[0].x).toBe(10);
		expect(moved.slice(1, 3)).toEqual(tilted.slice(1, 3));
	});

	it("measures area, size and gaps", () => {
		expect(area(fullQuad(100, 50))).toBe(5000);
		expect(fullQuad(100, 100, 0.1)[0]).toEqual({ x: 10, y: 10 });
		const size = pageSize(fullQuad(400, 300));
		expect(size).toEqual({ width: 400, height: 300 });
		expect(pageSize(fullQuad(4000, 3000), 1000)).toEqual({
			width: 1000,
			height: 750,
		});
		expect(quadGap(tilted, tilted)).toBe(0);
		expect(clampQuad(fullQuad(10, 10, -0.5), 10, 10)).toEqual(fullQuad(10, 10));
	});

	it("recovers an off-centre sheet at different angles without increasing the pixel budget", () => {
		const photo = { width: 2400, height: 3000 };
		for (const tilt of [-35, 0, 30]) {
			const angle = (tilt * Math.PI) / 180;
			const q = fullQuad(210, 297).map(({ x, y }) => {
				const d = 2250 / (450 - (y - 148.5) * Math.sin(angle));
				return {
					x: 1200 + (x - 90) * d,
					y: 1500 + ((y - 148.5) * Math.cos(angle) - 25) * d,
				};
			}) as Quad;
			const simple = pageSize(q);
			const corrected = pageSize(q, 3200, photo);
			expect(corrected.width / corrected.height).toBeCloseTo(210 / 297, 2);
			expect(corrected.width * corrected.height).toBeLessThanOrEqual(
				(simple.width + 2) * (simple.height + 2),
			);
			const preview = pageSize(q, 600, photo);
			expect(preview.height).toBe(600);
			expect(preview.width / preview.height).toBeCloseTo(210 / 297, 2);
			const sideways = q.map(({ x, y }) => ({ x: 3000 - y, y: x })) as Quad;
			sideways.unshift(sideways.pop() as Quad[number]);
			const turned = pageSize(sideways, 3200, { width: 3000, height: 2400 });
			expect(turned).toEqual({
				width: corrected.height,
				height: corrected.width,
			});
		}
	});

	it("leaves a strongly skewed nonrectangular selection alone", () => {
		const q: Quad = [
			{ x: 100, y: 100 },
			{ x: 800, y: 100 },
			{ x: 520, y: 600 },
			{ x: 0, y: 600 },
		];
		expect(pageSize(q, 1200, { width: 800, height: 1000 })).toEqual(
			pageSize(q),
		);
	});

	it("maps the rectangle's corners onto the quad", () => {
		const h = rectToQuad(140, 190, tilted);
		const corners = [
			[0, 0],
			[140, 0],
			[140, 190],
			[0, 190],
		];
		corners.forEach(([x, y], i) => {
			const p = project(h, x, y);
			expect(p.x).toBeCloseTo(tilted[i].x, 6);
			expect(p.y).toBeCloseTo(tilted[i].y, 6);
		});
	});
});

describe("scan edges", () => {
	it("finds a small page on a pale desk", () => {
		const photo = picture(600, 400, (x, y) =>
			x >= 216 && x < 384 && y >= 144 && y < 256
				? [210, 210, 210]
				: [196, 196, 196],
		);
		const page = fullQuad(600, 400, 0.36);
		const result = choosePage(photo, page, null);
		expect(result.found).toBe(true);
		expect(quadGap(result.quad, page)).toBeLessThan(3);
	});

	it("fits tilted sides even when the model prefers an inner box", () => {
		const photo = picture(200, 250, (x, y) => {
			const inside = tilted.every((p, i) => {
				const n = tilted[(i + 1) % 4];
				return (n.x - p.x) * (y - p.y) >= (n.y - p.y) * (x - p.x);
			});
			const ink = y % 25 < 3 && x > 55 && x < 130;
			const grey = inside && !ink ? 220 - y / 4 : 40;
			return [grey, grey, grey];
		});
		const guess = tilted.map((p, i) => ({
			x: p.x + (i % 2 ? 4 : -4),
			y: p.y + (i < 2 ? 4 : -4),
		})) as Quad;
		const result = choosePage(photo, fullQuad(200, 250, 0.265), guess);
		expect(result.by).toBe("edges");
		expect(quadGap(result.quad, tilted)).toBeLessThan(3);
	});

	it("recovers a corner pulled in by the lines of a notepad", () => {
		const photo = picture(400, 480, (x, y) => {
			const paper = x >= 40 && x < 360 && y >= 48 && y < 432;
			const grey = paper ? (y % 20 === 0 ? 160 : 235) : 145;
			return [grey, grey, grey];
		});
		const page = fullQuad(400, 480, 0.1);
		const guess = fullQuad(400, 480, 0.1);
		guess[3].x += 85;
		const result = choosePage(photo, guess, null);
		expect(result.found).toBe(true);
		expect(quadGap(result.quad, page)).toBeLessThan(3);
	});

	it("preserves the whole image when neither proposal has support", () => {
		const blank = picture(200, 250, () => [220, 220, 220]);
		const result = choosePage(blank, tilted, fullQuad(200, 250, 0.4));
		expect(result.found).toBe(false);
		expect(result.quad).toEqual(fullQuad(200, 250));
	});
});

describe("scan pixels", () => {
	it("straightens a tilted page", () => {
		// A white page with a black mark near its top left, on a dark desk.
		const photo = picture(200, 250, (x, y) => {
			const h = rectToQuad(140, 190, tilted);
			// Inside the page? Test against the four edges.
			const inside = tilted.every((p, i) => {
				const n = tilted[(i + 1) % 4];
				return (n.x - p.x) * (y - p.y) - (n.y - p.y) * (x - p.x) >= 0;
			});
			if (!inside) return [40, 30, 20];
			const mark = project(h, 20, 20);
			return Math.hypot(x - mark.x, y - mark.y) < 6
				? [0, 0, 0]
				: [240, 240, 240];
		});
		const page = warp(photo, tilted, 140, 190);
		expect(page.width).toBe(140);
		expect(page.height).toBe(190);
		// The mark lands where it was drawn on the page...
		expect(at(page, 20, 20)[0]).toBeLessThan(60);
		// ...and the rest is paper: no desk got in.
		for (const [x, y] of [
			[3, 3],
			[136, 3],
			[136, 186],
			[3, 186],
			[70, 95],
		])
			expect(at(page, x, y)[0]).toBeGreaterThan(200);
	});

	it("turns a page a quarter at a time", () => {
		const p = picture(3, 2, (x, y) => [x * 10 + y, 0, 0]);
		const right = turn(p, 1);
		expect([right.width, right.height]).toEqual([2, 3]);
		// The bottom-left pixel comes to the top left.
		expect(at(right, 0, 0)[0]).toBe(at(p, 0, 1)[0]);
		const back = turn(turn(right, 1), 2);
		expect(back.data).toEqual(p.data);
		expect(turn(p, 4)).toBe(p);
	});

	it("whitens shaded, tinted paper and keeps the ink dark", () => {
		// Yellowish paper, darker to the right (a shadow), with a line of ink.
		const photo = picture(300, 200, (x, y) => {
			const light = 1 - (x / 300) * 0.45;
			if (y >= 95 && y <= 99 && x > 40 && x < 260)
				return [40 * light, 38 * light, 35 * light];
			return [220 * light, 205 * light, 160 * light];
		});
		const out = clean(photo);
		for (const x of [10, 150, 290]) {
			const [r, g, b] = at(out, x, 40);
			expect(Math.min(r, g, b)).toBeGreaterThan(235);
		}
		for (const x of [60, 150, 240]) {
			const [r] = at(out, x, 97);
			expect(r).toBeLessThan(90);
		}
	});

	it("does not lift a large dark area to white", () => {
		// A page with a big black box on it, wider than the paper search.
		const photo = picture(300, 300, (x, y) =>
			x > 60 && x < 240 && y > 60 && y < 240 ? [10, 10, 10] : [230, 230, 230],
		);
		const out = clean(photo);
		expect(at(out, 150, 150)[0]).toBeLessThan(80);
		expect(at(out, 20, 20)[0]).toBeGreaterThan(235);
	});

	it("makes grey and black & white pages", () => {
		const photo = picture(120, 80, (x) =>
			x < 40 ? [200, 40, 40] : x < 60 ? [20, 20, 20] : [230, 225, 215],
		);
		const gray = toGray(clean(photo));
		const [r, g, b] = at(gray, 20, 40);
		expect(r).toBe(g);
		expect(g).toBe(b);
		const bw = toBlackWhite(toGray(clean(photo)));
		expect(at(bw, 50, 40)[0]).toBe(0);
		expect(at(bw, 100, 40)[0]).toBe(255);
		for (let i = 0; i < bw.data.length; i += 4)
			expect(bw.data[i]).toBe(bw.data[i + 2]);
	});

	it("keeps faint pencil in black & white beside a strip of dark desk", () => {
		const photo = picture(300, 300, (x, y) => {
			if (y < 30) return [15, 12, 10];
			if (y >= 150 && y <= 152 && x > 40 && x < 260) return [150, 150, 150];
			return [235, 233, 228];
		});
		const bw = toBlackWhite(toGray(clean(photo)));
		expect(at(bw, 150, 151)[0]).toBe(0);
		expect(at(bw, 150, 100)[0]).toBe(255);
		expect(at(bw, 150, 10)[0]).toBe(0);
	});

	it("gives every look, the original untouched", () => {
		const photo = picture(40, 40, () => [180, 170, 150]);
		const before = new Uint8ClampedArray(photo.data);
		const all = allLooks(photo);
		expect(Object.keys(all).sort()).toEqual([
			"bw",
			"clean",
			"gray",
			"original",
		]);
		expect(all.original.data).toEqual(before);
		expect(applyLook(photo, "original")).toBe(photo);
		expect(applyLook(photo, "bw").data).toEqual(all.bw.data);
	});
});

/** A small real JPEG: a white page, as the scanner hands it over. */
async function jpeg(): Promise<Uint8Array> {
	// The smallest baseline JPEG (1 × 1, white), hand-built.
	const hex =
		"ffd8ffe000104a46494600010100000100010000ffdb004300080606070605080707070909080a0c140d0c0b0b0c1912130f141d1a1f1e1d1a1c1c20242e2720222c231c1c2837292c30313434341f27393d38323c2e333432ffc0000b080001000101011100ffc4001f0000010501010101010100000000000000000102030405060708090a0bffc400b5100002010303020403050504040000017d01020300041105122131410613516107227114328191a1082342b1c11552d1f02433627282090a161718191a25262728292a3435363738393a434445464748494a535455565758595a636465666768696a737475767778797a838485868788898a92939495969798999aa2a3a4a5a6a7a8a9aab2b3b4b5b6b7b8b9bac2c3c4c5c6c7c8c9cad2d3d4d5d6d7d8d9dae1e2e3e4e5e6e7e8e9eaf1f2f3f4f5f6f7f8f9faffda0008010100003f00fbfcffd9";
	return Uint8Array.from(hex.match(/../g) ?? [], (h) => Number.parseInt(h, 16));
}

async function words(bytes: Uint8Array) {
	const doc = await pdfjs.getDocument({ data: bytes.slice() }).promise;
	const out: string[] = [];
	for (let i = 1; i <= doc.numPages; i++) {
		const page = await doc.getPage(i);
		const text = await page.getTextContent();
		out.push(
			text.items
				.map((item) => ("str" in item ? item.str : ""))
				.join(" ")
				.trim(),
		);
	}
	return out;
}

describe("scans to PDF", () => {
	it("gives each page its picture's shape, A4 wide, with the mark", async () => {
		const bytes = await jpeg();
		const pdf = await scansToPdf(
			[
				{ bytes, width: 1000, height: 1400 },
				{ bytes, width: 1600, height: 1000 },
			],
			{ mark: SCAN_MARK },
		);
		const doc = await PDFDocument.load(pdf);
		expect(doc.getPageCount()).toBe(2);
		const [a, b] = doc.getPages().map((p) => p.getSize());
		expect(Math.round(a.width)).toBe(595);
		expect(Math.round(a.height)).toBe(Math.round(595.28 * 1.4));
		// Lying down: as tall as A4 is wide.
		expect(Math.round(b.height)).toBe(595);
		expect(Math.round(b.width)).toBe(Math.round(595.28 * 1.6));
		expect(await words(pdf)).toEqual([SCAN_MARK, SCAN_MARK]);
	});

	it("fits pages to Letter, and leaves the mark off when asked", async () => {
		const bytes = await jpeg();
		const pdf = await scansToPdf([{ bytes, width: 800, height: 1200 }], {
			paper: "letter",
		});
		const doc = await PDFDocument.load(pdf);
		const { width, height } = doc.getPage(0).getSize();
		expect([Math.round(width), Math.round(height)]).toEqual([612, 792]);
		expect(await words(pdf)).toEqual([""]);
	});

	it("fits both card sides on one A4 sheet with a single footer", async () => {
		const bytes = await jpeg();
		const front = { bytes, width: 856, height: 540 };
		const back = { bytes, width: 540, height: 856 };
		const pdf = await scansToPdf([front, back], {
			paper: "card",
			mark: SCAN_MARK,
		});
		const doc = await PDFDocument.load(pdf);
		expect(doc.getPageCount()).toBe(1);
		expect(doc.getPage(0).getSize()).toEqual({ width: 595.28, height: 841.89 });
		expect(await words(pdf)).toEqual([SCAN_MARK]);
		for (const pages of [[front], [front, back, front]]) {
			await expect(scansToPdf(pages, { paper: "card" })).rejects.toThrow();
		}
	});

	it("refuses no pages", async () => {
		await expect(scansToPdf([])).rejects.toThrow();
	});
});
