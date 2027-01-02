import { readFileSync } from "node:fs";
import { PDFDocument } from "@cantoo/pdf-lib";
import { expect, test } from "@playwright/test";
import { boot } from "./helpers";

test("rotate a spread, adjust the seam and keep two editable pages", async ({
	page,
}) => {
	await page.emulateMedia({ reducedMotion: "reduce" });
	await boot(page, {}, "?touch");
	await page.getByTestId("open-tools").click();
	await page.getByTestId("tool-scan").click();
	// A clockwise turn puts the larger red page on the left.
	const png = await page.evaluate(() => {
		const canvas = document.createElement("canvas");
		canvas.width = 600;
		canvas.height = 800;
		const ctx = canvas.getContext("2d");
		if (!ctx) throw new Error("Cannot draw spread");
		ctx.fillStyle = "#264bbd";
		ctx.fillRect(0, 0, 600, 320);
		ctx.fillStyle = "#b52222";
		ctx.fillRect(0, 320, 600, 480);
		return canvas.toDataURL().split(",")[1];
	});
	await page.getByTestId("scan-photos-input").setInputFiles({
		name: "spread.png",
		mimeType: "image/png",
		buffer: Buffer.from(png, "base64"),
	});
	await page.getByTestId("scan-whole").click();
	await page.getByTestId("scan-next").click();
	await page.getByTestId("scan-look-original").click();
	await page.getByTestId("scan-split").click();
	await page.getByTestId("scan-turn-right").click();
	const slider = page.getByTestId("scan-divider");
	await expect(slider).toHaveValue("50");
	const box = await slider.boundingBox();
	if (!box) throw new Error("Missing divider");
	const x = box.x + box.width / 2;
	const y = box.y + box.height / 2;
	await page.mouse.move(x, y);
	await page.mouse.down();
	await page.mouse.move(x + (box.width - 44) / 6, y, { steps: 5 });
	await page.mouse.up();
	expect(Number(await slider.inputValue())).toBeGreaterThan(55);
	await slider.press("End");
	await expect(slider).toHaveValue("80");
	for (let i = 0; i < 20; i++) await slider.press("ArrowLeft");
	await expect(slider).toHaveValue("60");
	await page.getByTestId("scan-done").click();
	const ready = page.getByTestId("scan-page").locator('[data-state="ready"]');
	await expect(ready).toHaveCount(2, { timeout: 30000 });
	const colours = await ready.locator("img").evaluateAll((imgs) =>
		Promise.all(
			imgs.map(async (node) => {
				const img = node as HTMLImageElement;
				await img.decode();
				const canvas = document.createElement("canvas");
				const ctx = canvas.getContext("2d");
				if (!ctx) throw new Error("Cannot inspect thumbnail");
				ctx.drawImage(img, 0, 0, 1, 1);
				const [r, , b] = ctx.getImageData(0, 0, 1, 1).data;
				return r > b ? "red" : "blue";
			}),
		),
	);
	expect(colours).toEqual(["red", "blue"]);
	await ready.first().click();
	const y0 = await page.getByTestId("scan-corner-0").getAttribute("cy");
	expect(Number(y0)).toBeCloseTo(320, 2);
	await page.getByTestId("scan-back").click();
	const saved = page.waitForEvent("download");
	await page.getByTestId("tool-go").click();
	const pdf = await PDFDocument.load(readFileSync(await (await saved).path()));
	expect(pdf.getPageCount()).toBe(2);
	const ratios = pdf.getPages().map((p) => p.getWidth() / p.getHeight());
	expect(ratios[0]).toBeCloseTo(480 / 600, 2);
	expect(ratios[1]).toBeCloseTo(320 / 600, 2);
});
