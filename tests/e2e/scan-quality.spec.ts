import { readFileSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { PDFDocument } from "@cantoo/pdf-lib";
import { type Page, expect, test } from "@playwright/test";
import { type Corners, measure } from "../scan-quality/measure";
import { boot } from "./helpers";

const corpus = !process.env.CI && process.env.PW_SCAN_LABELS;
test.use({
	reducedMotion: "reduce",
	trace: corpus ? "off" : "retain-on-failure",
});

test("crop measurements distinguish lost page area from extra background", () => {
	const page: Corners = [
		[0, 0],
		[10, 0],
		[10, 10],
		[0, 10],
	];
	const half: Corners = [
		[0, 0],
		[5, 0],
		[5, 10],
		[0, 10],
	];
	expect(measure(half, page)).toEqual({
		iou: 0.5,
		clipped: 0.5,
		worstCornerPx: 5,
	});
	expect(measure(page, half)).toEqual({
		iou: 0.5,
		clipped: 0,
		worstCornerPx: 5,
	});
	const diamond: Corners = [
		[5, -5],
		[15, 5],
		[5, 15],
		[-5, 5],
	];
	expect(measure(diamond, page).iou).toBeCloseTo(0.5);
});

interface Label {
	file: string;
	width: number;
	height: number;
	corners: Corners;
	aspect?: number;
}

// Pixel coordinates in the upright photo, starting at the top left.
const book: Label = {
	file: "tests/scan-quality/Blank_book_on_a_table.jpg",
	width: 500,
	height: 500,
	corners: [
		[196, 39],
		[417, 80],
		[342, 420],
		[94, 362],
	],
};

const scenes = ["paper", "tinted", "header", "tilt", "receipt"] as const;
type Scene = (typeof scenes)[number];

/** Project the sheet independently of the scanner. The lens is centred and
 * the middle of the A4 sheet is 450 mm away in the tilted scene. */
async function draw(page: Page, scene: Scene) {
	return page.evaluate((kind) => {
		const canvas = document.createElement("canvas");
		canvas.width = 800;
		canvas.height = 1000;
		const { width, height } = canvas;
		const ctx = canvas.getContext("2d");
		if (!ctx) throw new Error("No canvas");
		const angle = kind === "tilt" ? Math.PI / 6 : 0;
		const w = kind === "receipt" ? 80 : 210;
		const h = 297;
		const distance = kind === "tilt" ? 450 : 320;
		function at(x: number, y: number): [number, number] {
			const k = (0.75 * height) / (distance - y * Math.sin(angle));
			return [width / 2 + x * k, height / 2 + y * k * Math.cos(angle)];
		}
		function fill(
			x: number,
			y: number,
			dx: number,
			dy: number,
			colour: string,
		) {
			const corners: Corners = [
				at(x, y),
				at(x + dx, y),
				at(x + dx, y + dy),
				at(x, y + dy),
			];
			ctx.fillStyle = colour;
			ctx.beginPath();
			for (const p of corners) ctx.lineTo(...p);
			ctx.closePath();
			ctx.fill();
			return corners;
		}
		// Both surfaces have brightness 239 under (R + 2G + B) / 4.
		ctx.fillStyle = kind === "tinted" ? "#d7f3ff" : "#534435";
		ctx.fillRect(0, 0, width, height);
		const corners = fill(-w / 2, -h / 2, w, h, "#efefef");
		if (kind === "header") fill(-w / 2, -h / 2, w, 46, "#00395a");
		for (let i = 0; i < 19; i++) {
			fill(
				-w / 2 + 12,
				-90 + i * 12,
				(w - 24) * (1 - (i % 4) * 0.08),
				2,
				"#474747",
			);
		}
		return {
			width,
			height,
			corners,
			aspect: w / h,
			image: canvas.toDataURL("image/jpeg", 0.95).split(",")[1],
		};
	}, scene);
}

test("a turned scan keeps the tilted sheet's proportions in its PDF", async ({
	page,
}) => {
	await page.setViewportSize({ width: 1024, height: 768 });
	await boot(page, {}, "?desktop");
	await page.getByTestId("open-tools").click();
	await page.getByTestId("tool-scan").click();
	const { image, aspect } = await draw(page, "tilt");
	await page.getByTestId("scan-photos-input").setInputFiles({
		name: "tilted.jpg",
		mimeType: "image/jpeg",
		buffer: Buffer.from(image, "base64"),
	});
	await page.getByTestId("scan-next").click();
	await page.getByTestId("scan-turn-right").click();
	await page.getByTestId("scan-done").click();
	const saved = page.waitForEvent("download");
	await page.getByTestId("tool-go").click();
	const pdf = await PDFDocument.load(readFileSync(await (await saved).path()));
	const { width, height } = pdf.getPage(0).getSize();
	expect(Math.abs(height / width / aspect - 1)).toBeLessThan(0.04);
});

async function scan(
	page: Page,
	label: Omit<Label, "file">,
	bytes: Buffer,
	mimeType: string,
) {
	const started = performance.now();
	await page.getByTestId("scan-photos-input").setInputFiles({
		name: mimeType === "image/png" ? "page.png" : "page.jpg",
		mimeType,
		buffer: bytes,
	});
	const polygon = page.getByTestId("scan-corners").locator("polygon");
	await page.getByTestId("scan-corner-0").waitFor();
	const edgesMs = Math.round(performance.now() - started);
	const crop = await polygon.evaluate(
		(el, size) => {
			const shape = el as SVGPolygonElement;
			const box = shape.ownerSVGElement?.viewBox.baseVal;
			if (
				!box ||
				Math.abs(box.width / box.height - size.width / size.height) > 0.005
			) {
				throw new Error("Check the upright photo dimensions in the label");
			}
			return Array.from(shape.points, (p) => [
				(p.x * size.width) / box.width,
				(p.y * size.height) / box.height,
			]) as Corners;
		},
		{ width: label.width, height: label.height },
	);
	const startedPreview = performance.now();
	await page.getByTestId("scan-next").click();
	// React paints the canvas in an effect after mounting it.
	const aspect = await page.getByTestId("scan-preview").evaluate(async (el) => {
		const canvas = el as HTMLCanvasElement;
		const image = canvas.getContext("2d");
		if (!image) throw new Error("No preview canvas");
		for (let i = 0; i < 120; i++) {
			if (image.getImageData(0, 0, 1, 1).data[3])
				return canvas.width / canvas.height;
			await new Promise(requestAnimationFrame);
		}
		throw new Error("Blank scan preview");
	});
	const previewMs = Math.round(performance.now() - startedPreview);
	await page.getByTestId("scan-edges").click();
	await page.getByTestId("scan-back").click();
	await expect(page.getByTestId("scan-editor")).toBeHidden();
	return {
		...measure(crop, label.corners),
		aspectError: label.aspect ? Math.abs(aspect / label.aspect - 1) : null,
		edgesMs,
		previewMs,
	};
}

test("measure automatic scan boundaries and straightened proportions", async ({
	page,
}, info) => {
	const labels: Label[] = corpus
		? JSON.parse(readFileSync(corpus, "utf8"))
		: [book];
	test.setTimeout(60_000 + labels.length * 10_000);
	await boot(page, {}, "?touch");
	await page.getByTestId("open-tools").click();
	await page.getByTestId("tool-scan").click();
	const rows = [];
	for (const [i, label] of labels.entries()) {
		const path = corpus ? resolve(dirname(corpus), label.file) : label.file;
		const result = await scan(
			page,
			label,
			readFileSync(path),
			/\.png$/i.test(path) ? "image/png" : "image/jpeg",
		);
		rows.push({ scene: corpus ? `photo-${i + 1}` : "book", ...result });
		if (!corpus) {
			expect.soft(result.iou).toBeGreaterThan(0.85);
			expect.soft(result.clipped).toBeLessThan(0.08);
			expect.soft(result.worstCornerPx).toBeLessThan(35);
		}
	}
	for (const scene of scenes) {
		const { image, ...label } = await draw(page, scene);
		const result = await scan(
			page,
			label,
			Buffer.from(image, "base64"),
			"image/jpeg",
		);
		rows.push({ scene, ...result });
		expect.soft(result.iou, scene).toBeGreaterThan(0.94);
		expect.soft(result.clipped, scene).toBeLessThan(0.04);
		expect.soft(result.worstCornerPx, scene).toBeLessThan(15);
		expect.soft(result.aspectError, scene).toBeLessThan(0.04);
	}
	const json = JSON.stringify(rows, (_, value) =>
		typeof value === "number" ? Number(value.toFixed(5)) : value,
	);
	console.log(`scan-quality ${json}`);
	await info.attach("scan-quality.json", {
		body: json,
		contentType: "application/json",
	});
});
