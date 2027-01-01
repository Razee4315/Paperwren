import { readFileSync } from "node:fs";
import { PDFDocument } from "@cantoo/pdf-lib";
import { type Page, expect, test } from "@playwright/test";
import {
	boot,
	longPdf,
	openBytes,
	openFixture,
	openPageView,
	openReadingAids,
	pdfOf,
} from "./helpers";

/** These cases reopen the first Recent. Wait for the saved position
 * after closing, including the last change made just before Back. */
function firstPosition(page: Page) {
	return page.evaluate(() => {
		const [row] = JSON.parse(
			localStorage.getItem("paperwren.recents_v2") ?? "[]",
		);
		return row?.position;
	});
}

/** The colour at the middle of the first copied picture of a PDF page. */
const pictureMiddle = (page: Page) =>
	page
		.locator(".pw-picture")
		.first()
		.evaluate((el) => {
			const canvas = el as HTMLCanvasElement;
			const ctx = canvas.getContext("2d");
			// The left third of the fixture's picture is red.
			const [r, g, b] =
				ctx?.getImageData(canvas.width / 6, canvas.height / 4, 1, 1).data ?? [];
			return [r, g, b];
		});

test.describe("page colour", () => {
	test("a PDF turns dark or sepia from its menu, and its pictures do not", async ({
		page,
	}) => {
		await boot(page);
		await openFixture(page, "features/pictures.pdf");
		await expect(page.getByTestId("pdf-page")).toHaveText("1 / 3", {
			timeout: 20_000,
		});
		const main = page.locator("[data-page-color]");
		await expect(main).toHaveAttribute("data-page-color", "original");

		await page.getByTestId("file-more").click();
		await page.getByTestId("page-color").click();
		await page.getByTestId("page-color-dark").click();
		await expect(main).toHaveAttribute("data-page-color", "dark");
		await expect(page.locator(".pw-picture")).toHaveCount(1);
		await expect(page.locator(".pw-pictures").first()).toBeVisible();
		const [r, g, b] = await pictureMiddle(page);
		expect(r).toBeGreaterThan(200);
		expect(g).toBeLessThan(70);
		expect(b).toBeLessThan(70);

		await page.getByTestId("file-more").click();
		await page.getByTestId("page-color").click();
		await page.getByTestId("page-color-sepia").click();
		await expect(main).toHaveAttribute("data-page-color", "sepia");
		await expect(page.locator(".pw-pictures").first()).toBeVisible();

		await page.getByTestId("file-more").click();
		await page.getByTestId("page-color").click();
		await page.getByTestId("page-color-original").click();
		await expect(page.locator(".pw-pictures").first()).toBeHidden();
	});

	test("dark pages are offered once in a dark theme, and taken back in the menu", async ({
		page,
	}) => {
		await boot(page, { settings_v2: { theme: "dark" } });
		await openFixture(page, "sample.pdf");
		const main = page.locator("[data-page-color]");
		const toast = page.getByTestId("toast");
		await expect(toast).toContainText("Dark pages too?", { timeout: 20_000 });
		await expect(main).toHaveAttribute("data-page-color", "original");
		await toast.getByRole("button", { name: "Turn on" }).click();
		await expect(main).toHaveAttribute("data-page-color", "dark");
		await page.getByTestId("file-more").click();
		await page.getByTestId("page-color").click();
		await page.getByTestId("page-color-original").click();
		await expect(main).toHaveAttribute("data-page-color", "original");
		await page.getByTestId("viewer-back").click();
		await openFixture(page, "sample.docx");
		await expect(page.locator("[data-page-color]")).toBeVisible({
			timeout: 20_000,
		});
		await page.waitForTimeout(2500);
		await expect(page.getByText("Dark pages too?")).toHaveCount(0);
	});

	test("the paper can follow the theme, and the old dark pages switch did", async ({
		page,
	}) => {
		await boot(page, {
			settings_v2: { theme: "dark", darkPages: true },
		});
		await openFixture(page, "sample.docx");
		await expect(page.locator("[data-page-color]")).toHaveAttribute(
			"data-page-color",
			"dark",
			{ timeout: 20_000 },
		);
		await page.getByTestId("viewer-back").click();
		await page.getByTestId("open-settings").click();
		await page.getByTestId("section-reading").click();
		await expect(page.getByTestId("page-color-theme")).toHaveAttribute(
			"aria-checked",
			"true",
		);
		await page.getByTestId("page-color-sepia").click();
		await page.getByTestId("settings-back").click();
		await openFixture(page, "sample.txt");
		await expect(page.getByTestId("text-scroll")).toHaveAttribute(
			"data-theme",
			"sepia",
		);
	});
});

test.describe("on a desktop", () => {
	test.use({ viewport: { width: 1280, height: 800 } });

	test("two pages side by side are still there after a restart", async ({
		page,
	}) => {
		await boot(page, {}, "?desktop");
		await openFixture(page, "sample.pdf");
		await expect(page.getByTestId("pdf-page-field")).toHaveValue("1", {
			timeout: 20_000,
		});
		await openPageView(page);
		await page.getByTestId("pdf-spread").click();
		const paired = () =>
			page
				.getByTestId("pdf-scroll")
				.locator(".page")
				.evaluateAll((pages) => {
					const [a, b] = pages.map((el) =>
						Math.round(el.getBoundingClientRect().top),
					);
					return pages.length >= 2 && a === b;
				});
		await expect.poll(paired).toBe(true);
		await page.getByTestId("viewer-back").click();
		await expect
			.poll(() => firstPosition(page))
			.toMatchObject({ kind: "pdf", spread: true });
		await page.reload();
		await page
			.getByTestId("recent")
			.first()
			.getByRole("button")
			.first()
			.click();
		await expect(page.getByTestId("pdf-page-field")).toHaveValue("1", {
			timeout: 20_000,
		});
		await expect.poll(paired).toBe(true);
	});
});

test.describe("PDF pages and links", () => {
	test("a scan with pages of many sizes opens again at its page, fitted to the width (#130)", async ({
		page,
	}) => {
		const scan = await PDFDocument.create();
		for (const width of [500, 520, 560, 540, 620, 580, 600, 510])
			scan
				.addPage([width, 760])
				.drawText(`Page ${scan.getPageCount()}`, { x: 60, y: 680, size: 40 });
		const bytes = Buffer.from(await scan.save()).toString("base64");
		// On a computer, whose bars do not resize the page as it opens: that
		// would fit it again, and hide the fault.
		await page.setViewportSize({ width: 760, height: 800 });
		await boot(page, {}, "?desktop&frame");
		await page.evaluate((b64) => {
			const data = Uint8Array.from(atob(b64), (c) => c.charCodeAt(0));
			window.__paperwrenTestFile = new File([data], "scan.pdf");
		}, bytes);
		await page.getByTestId("open-file").click();
		const counter = page.getByTestId("pdf-page-field");
		await expect(counter).toHaveValue("1", { timeout: 20_000 });
		const wide = page.locator('.page[data-page-number="5"]');
		await expect(async () => {
			await wide.evaluate((el) => el.scrollIntoView({ block: "start" }));
			await page.waitForTimeout(700);
			await expect(counter).toHaveValue("5", { timeout: 100 });
		}).toPass();
		await page.getByTestId("viewer-back").click();
		await expect
			.poll(() => firstPosition(page))
			.toMatchObject({ kind: "pdf", page: 5 });
		await page.reload();
		await page
			.getByTestId("recent")
			.first()
			.getByRole("button")
			.first()
			.click();
		await expect(counter).toHaveValue("5", { timeout: 20_000 });
		const room = await page
			.getByTestId("pdf-scroll")
			.evaluate((el) => el.clientWidth);
		await expect
			.poll(async () => (await wide.boundingBox())?.width ?? 0)
			.toBeLessThanOrEqual(room + 1);
		expect((await wide.boundingBox())?.width).toBeGreaterThan(room * 0.97);
	});

	test("pages laid sideways turn with a tap on either side", async ({
		page,
	}) => {
		await boot(page);
		await openFixture(page, "features/pictures.pdf");
		const counter = page.getByTestId("pdf-page");
		await expect(counter).toHaveText("1 / 3", { timeout: 20_000 });
		await page.getByTestId("file-more").click();
		await page.getByTestId("pdf-page-view").click();
		await page.getByTestId("page-view-across").click();
		const scroller = page.getByTestId("pdf-scroll");
		await expect(scroller).toHaveAttribute("data-flow", "across");
		await expect(page.getByTestId("pdf-scale")).toHaveText("Whole page");
		const box = await scroller.boundingBox();
		if (!box) throw new Error("no scroller");
		await page.mouse.click(box.x + box.width * 0.9, box.y + box.height / 2);
		await expect(counter).toHaveText("1 / 3");
		// Taps are a touch screen's: send one.
		await scroller.dispatchEvent("touchstart", {
			touches: [
				{ identifier: 0, clientX: box.x + box.width * 0.9, clientY: 300 },
			],
		});
		await scroller.dispatchEvent("touchend", {
			touches: [],
			changedTouches: [
				{ identifier: 0, clientX: box.x + box.width * 0.9, clientY: 300 },
			],
		});
		await expect(counter).toHaveText("2 / 3");
		// The choice holds for the next PDF.
		await page.getByTestId("viewer-back").click();
		await openFixture(page, "sample.pdf");
		await expect(page.getByTestId("pdf-scroll")).toHaveAttribute(
			"data-flow",
			"across",
			{ timeout: 20_000 },
		);
	});

	test("a page laid sideways sits in the middle of a phone's screen", async ({
		page,
	}) => {
		await page.setViewportSize({ width: 412, height: 892 });
		await boot(page);
		await openFixture(page, "sample.pdf");
		await expect(page.getByTestId("pdf-page")).toHaveText("1 / 3", {
			timeout: 20_000,
		});
		await page.getByTestId("file-more").click();
		await page.getByTestId("pdf-page-view").click();
		await page.getByTestId("page-view-across").click();
		await expect(page.getByTestId("pdf-scale")).toHaveText("Whole page");
		// A whole portrait page is as wide as the phone and shorter than it.
		const middles = () =>
			page.getByTestId("pdf-scroll").evaluate((el) => {
				const box = el.getBoundingClientRect();
				const sheet = el.querySelector(".page")?.getBoundingClientRect();
				return sheet
					? Math.abs(sheet.top + sheet.bottom - box.top - box.bottom) / 2
					: 999;
			});
		await expect.poll(middles).toBeLessThan(3);
	});

	test("Back retraces a link inside a PDF before it closes the document", async ({
		page,
	}) => {
		await boot(page);
		await openFixture(page, "features/pictures.pdf");
		const counter = page.getByTestId("pdf-page");
		await expect(counter).toHaveText("1 / 3", { timeout: 20_000 });
		await page.locator(".annotationLayer a").first().click();
		await expect(counter).toHaveText("3 / 3");
		await expect(page.getByTestId("pdf-trail")).toHaveText("Back to page 1");
		await page.goBack();
		await expect(counter).toHaveText("1 / 3");
		await expect(page.getByTestId("pdf-trail")).toHaveCount(0);
		await page.goBack();
		await expect(page.getByTestId("home")).toBeVisible();
	});

	test("a phone still draws a PDF page whose picture is larger than 16 MP (#104)", async ({
		page,
	}) => {
		await page.setViewportSize({ width: 390, height: 844 });
		await boot(page);
		const jpgBase64 = await page.evaluate(() => {
			const c = document.createElement("canvas");
			c.width = 4200;
			c.height = 4200;
			const ctx = c.getContext("2d");
			if (!ctx) throw new Error("no 2d context");
			ctx.fillStyle = "#dc2626";
			ctx.fillRect(0, 0, c.width, c.height);
			const url = c.toDataURL("image/jpeg", 0.5);
			c.width = 0;
			c.height = 0;
			return url.split(",")[1];
		});
		const doc = await PDFDocument.create();
		const img = await doc.embedJpg(Buffer.from(jpgBase64, "base64"));
		const pdfPage = doc.addPage([img.width, img.height]);
		pdfPage.drawImage(img, {
			x: 0,
			y: 0,
			width: img.width,
			height: img.height,
		});
		const pdfBase64 = Buffer.from(await doc.save()).toString("base64");
		await page.evaluate((b64) => {
			const bytes = Uint8Array.from(atob(b64), (c) => c.charCodeAt(0));
			window.__paperwrenTestFile = new File([bytes], "huge-photo.pdf");
		}, pdfBase64);
		await page.getByTestId("open-file").click();
		await expect(page.getByTestId("pdf-page")).toHaveText("1 / 1", {
			timeout: 20_000,
		});
		const viewerCenter = () =>
			page
				.getByTestId("pdf-scroll")
				.locator(".page canvas")
				.first()
				.evaluate((el) => {
					const c = el as HTMLCanvasElement;
					if (!c.width || !c.height) return [0, 0, 0];
					const [r, g, b] =
						c
							.getContext("2d")
							?.getImageData(
								Math.floor(c.width / 2),
								Math.floor(c.height / 2),
								1,
								1,
							).data ?? [];
					return [r, g, b];
				});
		await expect.poll(viewerCenter, { timeout: 20_000 }).toHaveLength(3);
		await expect
			.poll(async () => {
				const [r, g, b] = await viewerCenter();
				return r > 180 && g < 80 && b < 80;
			})
			.toBe(true);

		// Open Fill & sign on the same huge-image PDF: the base page stays drawn.
		await page.getByTestId("file-more").click();
		await page.getByTestId("pdf-fill-sign").click();
		await expect(page.getByTestId("fill-sign")).toBeVisible({
			timeout: 20_000,
		});
		const fillCanvas = page
			.getByTestId("fill-page")
			.first()
			.locator('canvas[data-drawn="1"]');
		await expect(fillCanvas).toBeVisible({ timeout: 20_000 });
		const [fr, fg, fb] = await fillCanvas.evaluate((el) => {
			const c = el as HTMLCanvasElement;
			const [r, g, b] =
				c
					.getContext("2d")
					?.getImageData(
						Math.floor(c.width / 2),
						Math.floor(c.height / 2),
						1,
						1,
					).data ?? [];
			return [r, g, b];
		});
		expect(fr).toBeGreaterThan(180);
		expect(fg).toBeLessThan(80);
		expect(fb).toBeLessThan(80);
	});
});

/** The file a "save as picture" hands over, and its size in pixels. */
async function savedPicture(page: Page, item: string) {
	const download = page.waitForEvent("download");
	await page.getByTestId("file-more").click();
	await page.getByTestId(item).click();
	const file = await download;
	const bytes = readFileSync((await file.path()) ?? "");
	return { name: file.suggestedFilename(), bytes };
}

test.describe("a page as a picture", () => {
	test("a PDF page is saved as a PNG, turned as it is shown", async ({
		page,
	}) => {
		await boot(page);
		await openFixture(page, "features/pictures.pdf");
		await expect(page.getByTestId("pdf-page")).toHaveText("1 / 3", {
			timeout: 20_000,
		});
		const first = await savedPicture(page, "pdf-save-page");
		expect(first.name).toBe("pictures - page 1.png");
		// A PNG, portrait: its width and height are in the header.
		expect(first.bytes.subarray(1, 4).toString()).toBe("PNG");
		expect(first.bytes.readUInt32BE(16)).toBeLessThan(
			first.bytes.readUInt32BE(20),
		);
		await expect(page.getByRole("status")).toContainText(
			"Saved as pictures - page 1.png",
		);
		await page.keyboard.press("Control+]");
		const turned = await savedPicture(page, "pdf-save-page");
		expect(turned.bytes.readUInt32BE(16)).toBeGreaterThan(
			turned.bytes.readUInt32BE(20),
		);
	});

	test("a comic's page is saved as it is stored", async ({ page }) => {
		await boot(page);
		await openFixture(page, "features/comic.cbz");
		await expect(page.locator("img").first()).toBeVisible({ timeout: 20_000 });
		const saved = await savedPicture(page, "image-save-page");
		expect(saved.name).toBe("comic - page 1.jpg");
		// JPEG bytes, as they were in the archive.
		expect(saved.bytes[0]).toBe(0xff);
		expect(saved.bytes[1]).toBe(0xd8);
	});
});

test.describe("PDF pages on a desktop", () => {
	test.use({ viewport: { width: 1280, height: 800 } });

	test("one page at a time: keys, the wheel, and a page zoomed past the screen", async ({
		page,
	}) => {
		await boot(page, { settings_v2: { pdfFlow: "one" } }, "?desktop");
		await openFixture(page, "sample.pdf");
		const field = page.getByTestId("pdf-page-field");
		await expect(field).toHaveValue("1", { timeout: 20_000 });
		const box = page.getByTestId("pdf-scroll");
		const fits = () =>
			box.evaluate((el) => el.scrollHeight <= el.clientHeight + 8);
		const top = () => box.evaluate((el) => el.scrollTop);
		// Only the page on show, and all of it.
		await expect(box.locator(".page")).toHaveCount(1);
		expect(await fits()).toBe(true);
		await page.keyboard.press("PageDown");
		await expect(field).toHaveValue("2");
		await page.keyboard.press("Space");
		await expect(field).toHaveValue("3");
		await page.keyboard.press("Shift+Space");
		await expect(field).toHaveValue("2");
		await page.keyboard.press("Home");
		await expect(field).toHaveValue("1");
		await page.mouse.move(640, 400);
		await page.mouse.wheel(0, 120);
		await expect(field).toHaveValue("2");
		await page.keyboard.press("End");
		await expect(field).toHaveValue("3");
		await page.keyboard.press("Home");
		await expect(field).toHaveValue("1");
		// The arrows beside the page come with the mouse, for whoever does
		// not know the keys.
		await page.mouse.move(500, 300);
		await page.mouse.move(520, 320);
		await expect(page.getByTestId("pdf-prev")).toBeDisabled();
		await page.getByTestId("pdf-next").click();
		await expect(field).toHaveValue("2");
		await page.getByTestId("pdf-prev").click();
		await expect(field).toHaveValue("1");

		// Zoomed past the screen: Page Down reads down the page, then turns
		// to the top of the next.
		for (let i = 0; i < 4; i++) await page.getByTestId("pdf-zoom-in").click();
		await expect.poll(fits).toBe(false);
		await box.evaluate((el) => {
			el.scrollTop = 0;
		});
		await page.keyboard.press("PageDown");
		await expect.poll(top).toBeGreaterThan(100);
		await expect(field).toHaveValue("1");
		for (let i = 0; i < 12 && (await field.inputValue()) === "1"; i++)
			await page.keyboard.press("PageDown");
		await expect(field).toHaveValue("2");
		await expect.poll(top).toBe(0);
		// Back from the top of a page: the one before, from its foot.
		await page.keyboard.press("PageUp");
		await expect(field).toHaveValue("1");
		await expect
			.poll(() =>
				box.evaluate((el) => el.scrollHeight - el.clientHeight - el.scrollTop),
			)
			.toBeLessThan(2);

		// The menu goes back to one long scroll.
		await page.getByTestId("file-more").click();
		await page.getByTestId("pdf-page-view").click();
		await page.getByTestId("page-view-down").click();
		await expect(box.locator(".page")).toHaveCount(3);
	});

	test("keys, the wheel and a book's cover turn pages laid sideways", async ({
		page,
	}) => {
		await boot(page, { settings_v2: { pdfFlow: "across" } }, "?desktop");
		await openFixture(page, "features/pictures.pdf");
		const field = page.getByTestId("pdf-page-field");
		await expect(field).toHaveValue("1", { timeout: 20_000 });
		await page.keyboard.press("PageDown");
		await expect(field).toHaveValue("2");
		await page.keyboard.press("End");
		await expect(field).toHaveValue("3");
		await page.keyboard.press("Home");
		await expect(field).toHaveValue("1");
		await page.mouse.move(640, 400);
		await page.mouse.wheel(0, 120);
		await expect(field).toHaveValue("2");

		// Two pages at a time, then the first on its own as a cover.
		await openPageView(page);
		await page.getByTestId("pdf-spread").click();
		await page.keyboard.press("Home");
		await expect(field).toHaveValue("1");
		await page.keyboard.press("ArrowRight");
		await expect(field).toHaveValue("3");
		await openPageView(page);
		await page.getByTestId("pdf-cover").click();
		await page.keyboard.press("Home");
		await page.keyboard.press("ArrowRight");
		await expect(field).toHaveValue("2");

		// Alt+Left after a link, Alt+Right to return; Ctrl+W still closes.
		await openPageView(page);
		await page.getByTestId("pdf-spread").click();
		await page.getByTestId("file-more").click();
		await page.getByTestId("pdf-page-view").click();
		await page.getByTestId("page-view-down").click();
		await page.keyboard.press("Home");
		await page.locator(".annotationLayer a").first().click();
		await expect(field).toHaveValue("3");
		await page.keyboard.press("Alt+ArrowLeft");
		await expect(field).toHaveValue("1");
		await page.keyboard.press("Alt+ArrowRight");
		await expect(field).toHaveValue("3");
		await page.keyboard.press("Control+w");
		await expect(page.getByTestId("home")).toBeVisible();
	});
});

test.describe("what a PDF carries besides its pages", () => {
	test("its comments, attachments, layers and details", async ({ page }) => {
		await boot(page);
		await openFixture(page, "features/extras.pdf");
		const counter = page.getByTestId("pdf-page");
		await expect(counter).toHaveText("1 / 2", { timeout: 20_000 });
		// The note's icon ships with the app.
		await expect(page.locator(".annotationLayer img").first()).toHaveJSProperty(
			"complete",
			true,
		);
		expect(
			await page
				.locator(".annotationLayer img")
				.first()
				.evaluate((img) => (img as HTMLImageElement).naturalWidth),
		).toBeGreaterThan(0);

		await page.getByTestId("file-more").click();
		await page.getByTestId("pdf-comments").click();
		const comments = page.getByTestId("pdf-comment");
		await expect(comments).toHaveCount(3);
		await expect(comments.first()).toContainText("Ayesha");
		await expect(comments.first()).toContainText("Check this figure");
		await expect(comments.nth(1)).toContainText("Highlight");
		await comments.nth(2).click();
		await expect(counter).toHaveText("2 / 2");

		await page.getByTestId("file-more").click();
		await page.getByTestId("pdf-layers").click();
		const layer = page.getByTestId("pdf-layer");
		await expect(layer).toHaveText("Watermark");
		await expect(layer).toHaveAttribute("aria-pressed", "true");
		await layer.click();
		await expect(layer).toHaveAttribute("aria-pressed", "false");
		await page.keyboard.press("Escape");

		await page.getByTestId("file-more").click();
		await page.getByTestId("file-details-open").click();
		await expect(page.getByTestId("file-details")).toContainText("Page size");
		await expect(page.getByTestId("file-details")).toContainText("A4");
		await expect(page.getByTestId("file-details")).toContainText("PDF version");
		await page.getByRole("button", { name: "Done" }).click();

		// An attachment opens over the PDF, and is not kept in recents.
		await page.getByTestId("file-more").click();
		await page.getByTestId("pdf-attachments").click();
		await page.getByTestId("pdf-attachment").click();
		await expect(page.getByTestId("viewer")).toContainText(
			"the figures are final",
		);
		await page.getByTestId("viewer-back").click();
		await expect(counter).toHaveText(/\/ 2/, { timeout: 20_000 });
		await page.getByTestId("viewer-back").click();
		await expect(page.getByTestId("recent")).toHaveCount(1);
		await expect(page.getByTestId("recent")).toContainText("extras.pdf");
	});

	test("a file pinned to a page opens from it, and is listed", async ({
		page,
	}) => {
		const text = (words: string) =>
			`<< /Length ${words.length} >>\nstream\n${words}\nendstream`;
		await boot(page);
		await openBytes(
			page,
			Buffer.from(
				pdfOf([
					"<< /Type /Catalog /Pages 2 0 R >>",
					"<< /Type /Pages /Count 2 /Kids [3 0 R 4 0 R] >>",
					"<< /Type /Page /Parent 2 0 R /MediaBox [0 0 595 842] /Annots [5 0 R] >>",
					"<< /Type /Page /Parent 2 0 R /MediaBox [0 0 595 842] >>",
					"<< /Type /Annot /Subtype /FileAttachment /Rect [60 740 90 770] /Name /Paperclip /FS 6 0 R >>",
					"<< /Type /Filespec /F (figures.txt) /UF (figures.txt) /EF << /F 7 0 R >> >>",
					text("the pinned figures"),
				]),
				"latin1",
			),
			"pinned.pdf",
		);
		const clip = page.getByRole("button", { name: "figures.txt" });
		await expect(clip).toBeVisible({ timeout: 20_000 });
		await clip.click();
		await expect(page.getByTestId("viewer")).toContainText(
			"the pinned figures",
		);
		await page.getByTestId("viewer-back").click();
		await page.getByTestId("file-more").click();
		// It has no comments, and the menu says so before it is asked.
		await expect(page.getByTestId("pdf-comments")).toBeDisabled();
		await page.getByTestId("pdf-attachments").click();
		await expect(page.getByTestId("pdf-attachment")).toContainText("Page 1");
	});

	test("a page that cannot be drawn says so; a form for Adobe alone is named", async ({
		page,
	}) => {
		const words = (text: string) => {
			const body = `BT /F1 12 Tf 60 760 Td (${text}) Tj ET`;
			return `<< /Length ${body.length} >>\nstream\n${body}\nendstream`;
		};
		const sheet = (body: string) =>
			`<< /Type /Page /Parent 2 0 R /MediaBox [0 0 595 842] /Contents ${body} 0 R /Resources << /Font << /F1 3 0 R >> >> >>`;
		const font = "<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>";
		await boot(page);
		await openBytes(
			page,
			Buffer.from(
				pdfOf([
					"<< /Type /Catalog /Pages 2 0 R >>",
					// The second page is not in the file.
					"<< /Type /Pages /Count 3 /Kids [4 0 R 20 0 R 6 0 R] >>",
					font,
					sheet("5"),
					words("First page"),
					sheet("7"),
					words("Last page"),
				]),
				"latin1",
			),
			"gap.pdf",
		);
		await expect(page.getByTestId("pdf-page")).toHaveText(/^1/, {
			timeout: 20_000,
		});
		await page.getByTestId("pdf-scroll").evaluate((el) => {
			el.scrollTop = el.scrollHeight;
		});
		await expect(page.getByText("This page couldn't be shown")).toBeVisible();
		await page.getByTestId("viewer-back").click();

		await openBytes(
			page,
			Buffer.from(
				pdfOf([
					"<< /Type /Catalog /Pages 2 0 R /NeedsRendering true /AcroForm << /Fields [] /XFA 6 0 R >> >>",
					"<< /Type /Pages /Count 1 /Kids [4 0 R] >>",
					font,
					sheet("5"),
					words(
						"Please wait... This form needs the latest version of Adobe Reader.",
					),
					"<< /Length 11 >>\nstream\n<xdp></xdp>\nendstream",
				]),
				"latin1",
			),
			"visa.pdf",
		);
		await expect(page.getByTestId("pdf-error")).toContainText(
			"made only for Adobe Reader",
			{ timeout: 20_000 },
		);
		await expect(page.getByTestId("pdf-sign")).toHaveCount(0);
	});

	test("a PDF that asks not to be copied says so", async ({ page }) => {
		await boot(page);
		await openFixture(page, "features/nocopy.pdf");
		await expect(page.getByText("This PDF restricts copying")).toBeVisible({
			timeout: 20_000,
		});
		await page.getByTestId("file-more").click();
		await page.getByTestId("file-details-open").click();
		await expect(page.getByTestId("file-details")).toContainText(
			"The author asks that its text not be copied",
		);
	});
});

test.describe("find, as a reader means it", () => {
	test("match case and whole words, on a phone, in each kind of file", async ({
		page,
	}) => {
		await boot(page);
		await openFixture(page, "features/pictures.pdf");
		await expect(page.getByTestId("pdf-page")).toHaveText("1 / 3", {
			timeout: 20_000,
		});
		await page.getByTestId("pdf-find").click();
		await page.getByTestId("find-input").fill("chapter");
		await expect(page.getByTestId("find-count")).toHaveText(/of 4\d/, {
			timeout: 10_000,
		});
		await page.getByTestId("find-case").click();
		await expect(page.getByTestId("find-count")).toHaveText("No results");
		// Find stands where Back was: closing it brings the bar again.
		await page.getByRole("button", { name: "Close find" }).click();
		await page.getByTestId("viewer-back").click();

		await openFixture(page, "sample.txt");
		await page.getByTestId("text-find").click();
		await page.getByTestId("find-input").fill("fix");
		await expect(page.getByTestId("find-count")).toHaveText("1 of 1");
		await page.getByTestId("find-words").click();
		await expect(page.getByTestId("find-count")).toHaveText("No results");
		await page.getByTestId("find-input").fill("fixture");
		await expect(page.getByTestId("find-count")).toHaveText("1 of 1");
		await page.getByRole("button", { name: "Close find" }).click();
		await page.getByTestId("viewer-back").click();

		await openFixture(page, "sample.xlsx");
		await page.getByTestId("sheet-find").click();
		await page.getByTestId("find-input").fill("a");
		await expect(page.getByTestId("find-count")).toHaveText(/of \d/);
		await page.getByTestId("find-words").click();
		await expect(page.getByTestId("find-count")).toHaveText("No results");
	});
});

test("crop margins fills the screen with text, cuts nothing and is remembered", async ({
	page,
}) => {
	await boot(page);
	await openFixture(page, "features/margins.pdf");
	const counter = page.getByTestId("pdf-page");
	await expect(counter).toHaveText("1 / 4", { timeout: 20_000 });
	// The first line of text, as tall as it is drawn.
	const lineHeight = () =>
		page
			.locator(".pdfViewer .page")
			.first()
			.locator(".textLayer span", { hasText: "line 1:" })
			.first()
			.evaluate((el) => el.getBoundingClientRect().height);
	await expect.poll(lineHeight).toBeGreaterThan(0);
	const before = await lineHeight();
	await openPageView(page);
	await page.getByTestId("pdf-crop").click();
	// The text grows to fill the width the margins took.
	await expect.poll(lineHeight).toBeGreaterThan(before * 1.5);
	// Every page keeps one width, so the text stays one size page after
	// page, and the page that prints further out keeps all of it.
	const pages = await page.locator(".pdfViewer .page").evaluateAll((els) =>
		els.map((el) => {
			const box = el.getBoundingClientRect();
			const cut = [...el.querySelectorAll(".textLayer span")].some((s) => {
				const r = s.getBoundingClientRect();
				return (
					r.width > 0 && (r.left < box.left - 1 || r.right > box.right + 1)
				);
			});
			return { width: box.width, cut };
		}),
	);
	for (const p of pages) {
		expect(Math.abs(p.width - pages[0].width)).toBeLessThan(2);
		expect(p.cut).toBe(false);
	}
	await page.getByTestId("viewer-back").click();
	await expect
		.poll(() => firstPosition(page))
		.toMatchObject({ kind: "pdf", crop: { auto: true } });
	await page.getByTestId("recent").first().getByRole("button").first().click();
	await expect(counter).toHaveText("1 / 4", { timeout: 20_000 });
	await expect.poll(lineHeight).toBeGreaterThan(before * 1.5);
	await openPageView(page);
	await expect(page.getByTestId("pdf-crop")).toHaveAttribute(
		"aria-pressed",
		"true",
	);
});

test("leaving a crop that is not saved offers to save a copy first", async ({
	page,
}) => {
	await boot(page);
	await openFixture(page, "features/margins.pdf");
	await expect(page.getByTestId("pdf-page")).toHaveText("1 / 4", {
		timeout: 20_000,
	});
	await openPageView(page);
	await page.getByTestId("pdf-crop-hand").click();
	await expect(page.getByTestId("crop-handle-7")).toBeVisible({
		timeout: 20_000,
	});
	await page.getByTestId("crop-reset").click();
	await page.keyboard.press("Escape");
	const leave = page.getByTestId("crop-leave");
	await expect(leave.getByRole("button")).toHaveText([
		"Save a copy",
		"Keep editing",
		"Leave without saving",
	]);
	const download = page.waitForEvent("download");
	await page.getByTestId("crop-leave-save").click();
	expect((await download).suggestedFilename()).toBe("margins (cropped).pdf");
	await expect(page.getByTestId("crop-pages")).toHaveCount(0);
	await expect(page.getByTestId("viewer")).toBeVisible();
});

test("crop by hand: a box for odd pages, another for even pages, remembered", async ({
	page,
}) => {
	await boot(page);
	await openFixture(page, "features/margins.pdf");
	await expect(page.getByTestId("pdf-page")).toHaveText("1 / 4", {
		timeout: 20_000,
	});
	const openCrop = async () => {
		await openPageView(page);
		await page.getByTestId("pdf-crop-hand").click();
		await expect(page.getByTestId("crop-handle-7")).toBeVisible({
			timeout: 20_000,
		});
	};
	/** The box as shares of the drawn page (left, top, right, bottom). */
	const box = () =>
		page.evaluate(() => {
			const s = document
				.querySelector("[data-testid=crop-stage]")
				?.getBoundingClientRect();
			const b = document
				.querySelector("[data-testid=crop-box]")
				?.getBoundingClientRect();
			if (!s || !b) return [];
			return [
				(b.left - s.left) / s.width,
				(b.top - s.top) / s.height,
				(b.right - s.left) / s.width,
				(b.bottom - s.top) / s.height,
			].map((v) => Math.round(v * 100) / 100);
		});
	const drag = async (id: string, dx: number) => {
		const h = await page.getByTestId(id).boundingBox();
		if (!h) throw new Error(id);
		const x = h.x + h.width / 2;
		const y = h.y + h.height / 2;
		await page.mouse.move(x, y);
		await page.mouse.down();
		await page.mouse.move(x + dx, y, { steps: 5 });
		await page.mouse.up();
	};

	await openCrop();
	await expect(page.getByTestId("crop-count")).toHaveText("Page 1 of 4");
	// Odd pages: the left edge in.
	await page.getByTestId("crop-scope-odd").click();
	const start = await box();
	await drag("crop-handle-7", 40);
	await expect.poll(async () => (await box())[0]).toBeGreaterThan(start[0]);
	const odd = await box();
	// The next page is even, and the box goes to even pages.
	await page.getByTestId("crop-next").click();
	await expect(page.getByTestId("crop-count")).toHaveText("Page 2 of 4");
	await expect(page.getByTestId("crop-scope-even")).toHaveAttribute(
		"aria-pressed",
		"true",
	);
	await expect(page.getByTestId("crop-handle-5")).toBeVisible();
	const evenStart = await box();
	await drag("crop-handle-5", -40);
	// The top edge, from the keyboard.
	await page.getByTestId("crop-handle-4").focus();
	for (let i = 0; i < 5; i++) await page.keyboard.press("ArrowDown");
	await expect.poll(async () => (await box())[1]).toBeGreaterThan(evenStart[1]);
	const even = await box();
	expect(even[2]).toBeLessThan(evenStart[2]);
	// Back on page 1, the odd box is as it was left.
	await page.getByTestId("crop-prev").click();
	await expect.poll(box).toEqual(odd);
	await page.getByTestId("crop-done").click();
	await expect(page.getByTestId("crop-pages")).toHaveCount(0);

	// Closed and opened again, the pages keep their boxes.
	await page.getByTestId("viewer-back").click();
	await expect
		.poll(() => firstPosition(page))
		.toMatchObject({ kind: "pdf", crop: expect.any(Object) });
	await page.getByTestId("recent").first().getByRole("button").first().click();
	await expect(page.getByTestId("pdf-page")).toHaveText(/\/ 4/, {
		timeout: 20_000,
	});
	await openPageView(page);
	await expect(page.getByTestId("pdf-crop")).toHaveAttribute(
		"aria-pressed",
		"true",
	);
	await page.keyboard.press("Escape");
	await openCrop();
	await expect(page.getByTestId("crop-count")).toHaveText("Page 1 of 4");
	await expect.poll(box).toEqual(odd);
	await page.getByTestId("crop-next").click();
	await expect.poll(box).toEqual(even);
});

test.describe("pages turned sideways", () => {
	test("a book turns page by page, and opens again on its page", async ({
		page,
	}) => {
		await boot(page);
		await openFixture(page, "features/book.epub");
		const scroller = page.getByTestId("epub-scroll");
		await expect(scroller).toBeVisible({ timeout: 20_000 });
		await page.getByTestId("file-more").click();
		await page.getByTestId("pages-sideways").click();
		await expect(scroller).toHaveAttribute("data-flow", "across");
		const count = page.getByTestId("paged-count");
		await expect(count).toHaveText(/^1 of \d+$/);
		// Each page is exactly one screen wide, and the keys turn them.
		const size = await scroller.evaluate((el) => [
			el.scrollWidth,
			el.clientWidth,
		]);
		expect(size[0] % size[1]).toBe(0);
		await page.keyboard.press("ArrowRight");
		await expect(count).toHaveText(/^2 of /);
		await page.keyboard.press("PageDown");
		await expect(count).toHaveText(/^3 of /);
		await page.keyboard.press("ArrowLeft");
		await expect(count).toHaveText(/^2 of /);
		// The place is kept: back to the shelf and in again.
		await page.getByTestId("viewer-back").click();
		await expect
			.poll(() => firstPosition(page))
			.toMatchObject({ kind: "scroll" });
		await page.getByText("book.epub").first().click();
		await expect(page.getByTestId("paged-count")).toHaveText(/^2 of /, {
			timeout: 20_000,
		});
	});

	test("one choice turns every flowing document sideways", async ({ page }) => {
		await boot(page, { settings_v2: { pdfFlow: "across" } });
		await openFixture(page, "features/notes.md");
		await expect(page.getByTestId("text-scroll")).toHaveAttribute(
			"data-flow",
			"across",
			{ timeout: 20_000 },
		);
		await page.getByTestId("viewer-back").click();
		await openFixture(page, "report.docx");
		await expect(page.getByTestId("doc-scroll")).toBeVisible({
			timeout: 20_000,
		});
		// A Word document's own pages scroll; its reading view turns.
		await expect(page.getByTestId("doc-scroll")).not.toHaveAttribute(
			"data-flow",
			"across",
		);
		await page.getByTestId("file-more").click();
		await page.getByTestId("doc-reading").click();
		await expect(page.getByTestId("doc-scroll")).toHaveAttribute(
			"data-flow",
			"across",
			{ timeout: 20_000 },
		);
		await expect(page.getByTestId("paged-count")).toHaveText(/^1 of [2-9]/);
	});
});

test.describe("bookmarks", () => {
	test("are added, named, gone back to, kept and deleted", async ({ page }) => {
		await boot(page);
		await openFixture(page, "features/pictures.pdf");
		const counter = page.getByTestId("pdf-page");
		await expect(counter).toHaveText("1 / 3", { timeout: 20_000 });
		const jump = async (n: string) => {
			await counter.click();
			await page.getByTestId("pdf-jump-input").fill(n);
			await page.getByTestId("pdf-jump-go").click();
			await expect(counter).toHaveText(`${n} / 3`);
		};
		await jump("2");
		await page.getByTestId("file-more").click();
		await page.getByTestId("bookmark-add").click();
		await expect(page.getByText("Bookmark added")).toBeVisible();
		await jump("1");
		await page.getByTestId("file-more").click();
		await page.getByTestId("bookmarks").click();
		const marks = page.getByTestId("bookmark");
		await expect(marks).toHaveText(["Page 2"]);
		await marks.first().getByRole("button").first().click();
		await expect(counter).toHaveText("2 / 3");

		// Kept on this device, with the file.
		await page.getByTestId("viewer-back").click();
		await page.reload();
		await page
			.getByTestId("recent")
			.first()
			.getByRole("button")
			.first()
			.click();
		await expect(counter).toHaveText(/\/ 3/, { timeout: 20_000 });
		await page.getByTestId("file-more").click();
		await page.getByTestId("bookmarks").click();
		await expect(marks).toHaveText(["Page 2"]);
		await page.getByTestId("bookmark-remove").click();
		await expect(marks).toHaveCount(0);
		await expect(page.getByTestId("bookmark-list")).toContainText(
			"No bookmarks yet",
		);
		// The empty list fills itself, without another trip to the menu.
		await page.getByTestId("bookmark-here").click();
		await expect(marks).toHaveCount(1);
		await expect(page.getByTestId("bookmark-here")).toHaveCount(0);
	});

	test("a Word document's bookmark is named after its words", async ({
		page,
	}) => {
		await boot(page);
		await openFixture(page, "viewer-regressions/multipage.docx");
		const scroller = page.getByTestId("doc-scroll");
		await expect(scroller).toBeVisible({ timeout: 20_000 });
		await expect
			.poll(() =>
				scroller.evaluate((el) => el.scrollHeight > el.clientHeight * 2),
			)
			.toBe(true);
		await scroller.evaluate((el) => {
			el.scrollTop = el.scrollHeight / 2;
		});
		await page.getByTestId("file-more").click();
		await page.getByTestId("bookmark-add").click();
		await page.getByTestId("file-more").click();
		await page.getByTestId("bookmarks").click();
		const label = (await page.getByTestId("bookmark").textContent()) ?? "";
		expect(label.length).toBeGreaterThan(3);
		expect(label).not.toContain("% through");
		await page.keyboard.press("Escape");
		await scroller.evaluate((el) => {
			el.scrollTop = 0;
		});
		await page.getByTestId("file-more").click();
		await page.getByTestId("bookmarks").click();
		await page.getByTestId("bookmark").getByRole("button").first().click();
		await expect
			.poll(() => scroller.evaluate((el) => el.scrollTop))
			.toBeGreaterThan(100);
	});
});

test.describe("bookmarks on a desktop", () => {
	test.use({ viewport: { width: 1280, height: 800 } });

	test("closing before the slide position timer keeps the latest slide", async ({
		page,
	}) => {
		await boot(page, { settings_v2: { rememberPosition: true } }, "?desktop");
		await openFixture(page, "sample.pptx");
		const field = page.getByTestId("slide-page-field");
		await expect(field).toBeVisible();
		await page.keyboard.press("ArrowRight");
		await expect(field).toHaveValue("2");
		await page.keyboard.press("Control+w");
		await expect(field).toHaveCount(0);
		await page
			.getByTestId("recent")
			.first()
			.getByRole("button")
			.first()
			.click();
		await expect(field).toHaveValue("2");
	});

	test("Ctrl+D adds one, and the side panel lists them", async ({ page }) => {
		await boot(page, {}, "?desktop");
		await openFixture(page, "sample.pptx");
		const field = page.getByTestId("slide-page-field");
		await expect(field).toBeVisible({ timeout: 20_000 });
		await expect(field).toHaveValue("1");
		await page.keyboard.press("ArrowRight");
		await expect(field).toHaveValue("2");
		await page.keyboard.press("PageDown");
		await expect(field).toHaveValue("3");
		await page.keyboard.press("ArrowLeft");
		await expect(field).toHaveValue("2");
		await page.keyboard.press("Control+d");
		await page.getByTestId("side-toggle").click();
		await page.getByTestId("side-tab-bookmarks").click();
		await expect(page.getByTestId("bookmark")).toHaveText(["Slide 2"]);
		// Return focus from the roving tablist to the slide deck so Home jumps to slide 1.
		await page.getByTestId("slides-scroll").click();
		await page.keyboard.press("Home");
		await page.getByTestId("bookmark").getByRole("button").first().click();
		await expect(field).toHaveValue("2");
	});

	test("the menu opens them, and the highlights, beside the document", async ({
		page,
	}) => {
		await boot(page, {}, "?desktop");
		await openFixture(page, "sample.pdf");
		await expect(page.getByTestId("pdf-page-field")).toHaveValue("1", {
			timeout: 20_000,
		});
		for (const [item, tab] of [
			["bookmarks", "side-tab-bookmarks"],
			["pdf-highlights", "side-tab-highlights"],
			["bookmarks", "side-tab-bookmarks"],
		]) {
			await page.getByTestId("file-more").click();
			await page.getByTestId(item).click();
			await expect(page.getByTestId(tab)).toHaveAttribute(
				"aria-selected",
				"true",
			);
			await expect(page.getByTestId("bookmark-list")).toHaveCount(0);
			await expect(page.getByTestId("marks-sheet")).toHaveCount(0);
		}
		await page.getByTestId("bookmark-here").click();
		await expect(page.getByTestId("bookmark")).toHaveText(["Page 1"]);
	});
});

test.describe("books", () => {
	test("an EPUB reads as one text, with its contents, pictures and notes", async ({
		page,
	}) => {
		await boot(page);
		await openFixture(page, "features/book.epub", "The Wren's Year.epub");
		const book = page.getByTestId("epub-scroll");
		await expect(book).toContainText("The first wren of spring", {
			timeout: 20_000,
		});
		// The book's own styles (and their web address) are left out.
		await expect(book.locator("link, style")).toHaveCount(0);
		// The cover picture, drawn from inside the book.
		const cover = book.locator("img").first();
		await expect(cover).toHaveAttribute("src", /^blob:/);
		await expect
			.poll(() =>
				cover.evaluate((img) => (img as HTMLImageElement).naturalWidth),
			)
			.toBe(300);
		// A right-to-left chapter reads from the right.
		await expect(book.locator('section[dir="rtl"]')).toContainText("بہار");

		await page.getByTestId("file-more").click();
		await page.getByTestId("epub-contents").click();
		await expect(page.getByTestId("epub-toc")).toHaveText([
			"Spring",
			"Summer",
			"The hot days",
			"بہار",
		]);
		await page.getByTestId("epub-toc").nth(1).click();
		await expect
			.poll(() =>
				page
					.locator('[id$="pw-c2"]')
					.evaluate((el) => Math.round(el.getBoundingClientRect().top)),
			)
			.toBeLessThan(160);

		// A note's link leads to the note.
		await page.locator('[id$="pw-c1"]').scrollIntoViewIfNeeded();
		await page.locator('a[href$="pw-c4-n1"]').click();
		await expect(page.locator('[id$="pw-c4-n1"]')).toBeInViewport();

		await page.getByTestId("epub-find").click();
		await page.getByTestId("find-input").fill("hedge");
		await expect(page.getByTestId("find-count")).toHaveText(/1 of 8\d/);
		await page.keyboard.press("Escape");

		await page.getByTestId("file-more").click();
		await page.getByTestId("file-details-open").click();
		await expect(page.getByTestId("file-details")).toContainText("Hedge Press");
	});

	test("a book locked by its store says so", async ({ page }) => {
		await boot(page);
		await openFixture(page, "features/locked.epub");
		await expect(page.getByTestId("epub-error")).toContainText(
			"This book is locked",
			{ timeout: 20_000 },
		);
	});
});

/** A speech engine that says each piece in a moment and notes it down,
 * with one voice on the device and one that would send text away. */
function fakeSpeech() {
	type Said = { text: string; rate: number; voice?: string };
	const w = window as unknown as {
		__spoken: Said[];
		SpeechSynthesisUtterance: unknown;
	};
	w.__spoken = [];
	let current: Record<string, unknown> | null = null;
	// No `constructor(public text)`: Node's own TypeScript stripping
	// (Node 22.6+) refuses parameter properties.
	w.SpeechSynthesisUtterance = class {
		text: string;
		constructor(text: string) {
			this.text = text;
		}
	};
	const synth = {
		getVoices: () => [
			{ lang: "en-US", localService: true, default: true, name: "Local" },
			{ lang: "en-US", localService: false, name: "Cloud" },
		],
		speak(u: Record<string, unknown>) {
			current = u;
			w.__spoken.push({
				text: u.text as string,
				rate: u.rate as number,
				voice: (u.voice as { name: string } | undefined)?.name,
			});
			u.timer = setTimeout(() => {
				if (current !== u) return;
				current = null;
				(u.onend as () => void)?.();
			}, 150);
		},
		cancel() {
			const u = current;
			current = null;
			if (!u) return;
			clearTimeout(u.timer as number);
			(u.onerror as (e: unknown) => void)?.({ error: "interrupted" });
		},
		addEventListener() {},
	};
	Object.defineProperty(window, "speechSynthesis", {
		value: synth,
		configurable: true,
	});
}

test.describe("read aloud", () => {
	test("reading aloud and scrolling by itself take turns, and cover no words", async ({
		page,
	}) => {
		await page.setViewportSize({ width: 360, height: 640 });
		await page.addInitScript(fakeSpeech);
		await boot(page);
		await openFixture(page, "features/book.epub");
		const text = page.getByTestId("epub-scroll");
		await expect(text).toContainText("Spring", { timeout: 20_000 });
		const more = page.getByTestId("file-more");
		/** In the bar at the foot, under the text, and all of it there. */
		const underTheText = async (id: string) => {
			const bar = page.getByTestId(id);
			await expect(bar).toBeInViewport({ ratio: 1 });
			const [a, b] = [await text.boundingBox(), await bar.boundingBox()];
			if (!a || !b) throw new Error("missing reading controls");
			expect(b.y).toBeGreaterThanOrEqual(a.y + a.height - 1);
		};
		await more.click();
		await page.getByTestId("read-aloud-start").click();
		await page.getByTestId("read-aloud-pause").click();
		await underTheText("read-aloud");
		await openReadingAids(page);
		await page.getByTestId("auto-scroll-start").click();
		await page.getByTestId("auto-scroll-pause").click();
		await underTheText("auto-scroll");
		await expect(page.getByTestId("read-aloud")).toHaveCount(0);
		await more.click();
		for (const id of ["reading-aids", "auto-scroll-start"]) {
			const item = page.getByTestId(id);
			await expect(item).toHaveAttribute("aria-pressed", "true");
			await expect(item.locator("svg.lucide-check")).toBeVisible();
			if (id === "reading-aids") await item.click();
		}
		await page.keyboard.press("Escape");
		await page.getByTestId("auto-scroll-stop").click();
		await expect(page.getByTestId("auto-scroll")).toHaveCount(0);
	});

	test("reads a book from the place on show, sentence by sentence", async ({
		page,
	}) => {
		await page.addInitScript(fakeSpeech);
		await boot(page);
		await openFixture(page, "features/book.epub");
		await expect(page.getByTestId("epub-scroll")).toContainText("Spring", {
			timeout: 20_000,
		});
		await page.locator('[id$="pw-c1"]').scrollIntoViewIfNeeded();
		await page.getByTestId("file-more").click();
		await page.getByTestId("read-aloud-start").click();
		await expect(page.getByTestId("read-aloud")).toBeVisible();
		const spoken = () =>
			page.evaluate(
				() =>
					(window as unknown as { __spoken: Array<{ text: string }> }).__spoken,
			);
		await expect.poll(async () => (await spoken()).length).toBeGreaterThan(2);
		const said = await spoken();
		// From the chapter on show, in a voice on the device.
		expect(said[0].text).toBe("Spring");
		expect(said[1].text).toContain("The first wren of spring");
		expect(
			await page.evaluate(
				() =>
					(window as unknown as { __spoken: Array<{ voice: string }> })
						.__spoken[0].voice,
			),
		).toBe("Local");

		await page.getByTestId("read-aloud-pause").click();
		const paused = (await spoken()).length;
		await page.waitForTimeout(500);
		expect((await spoken()).length).toBe(paused);
		await page.getByTestId("read-aloud-play").click();
		await page.getByTestId("read-aloud-rate").click();
		await expect(page.getByTestId("read-aloud-rate")).toHaveText("1.25×");
		await expect
			.poll(
				async () =>
					(
						await page.evaluate(
							() =>
								(window as unknown as { __spoken: Array<{ rate: number }> })
									.__spoken,
						)
					).at(-1)?.rate,
			)
			.toBe(1.25);
		await page.getByTestId("read-aloud-stop").click();
		await expect(page.getByTestId("read-aloud")).toHaveCount(0);
	});

	test("reads a PDF page after page, and leaves with the document", async ({
		page,
	}) => {
		await page.addInitScript(fakeSpeech);
		await boot(page);
		await openFixture(page, "features/pictures.pdf");
		await expect(page.getByTestId("pdf-page")).toHaveText("1 / 3", {
			timeout: 20_000,
		});
		await page.getByTestId("file-more").click();
		await page.getByTestId("read-aloud-start").click();
		await expect
			.poll(() =>
				page.evaluate(() =>
					(
						window as unknown as { __spoken: Array<{ text: string }> }
					).__spoken.map((s) => s.text),
				),
			)
			.toContainEqual(expect.stringContaining("Chapter two, line 1"));
		// The reading takes the pages with it.
		await expect(page.getByTestId("pdf-page")).toHaveText("2 / 3");
		await page.getByTestId("viewer-back").click();
		await expect(page.getByTestId("read-aloud")).toHaveCount(0);
	});

	test("reads a PDF from the line on show, and marks it there", async ({
		page,
	}) => {
		await page.addInitScript(fakeSpeech);
		await boot(page);
		await openFixture(page, "features/pictures.pdf");
		const two = page.locator('.page[data-page-number="2"]');
		await two.evaluate((el) => {
			const box = el.closest('[data-testid="pdf-scroll"]');
			if (box) box.scrollTop = (el as HTMLElement).offsetTop + 120;
		});
		await expect(page.getByTestId("pdf-page")).toHaveText("2 / 3");
		await expect(two.locator(".textLayer span").first()).toBeAttached();
		await page.getByTestId("file-more").click();
		await page.getByTestId("read-aloud-start").click();
		await page.getByTestId("read-aloud-pause").click();
		const [first] = await page.evaluate(
			() =>
				(window as unknown as { __spoken: Array<{ text: string }> }).__spoken,
		);
		expect(first.text).toContain("Chapter two, line");
		expect(first.text).not.toContain("line 1:");
		const marked = two.locator(".pw-spoken > div");
		await expect(marked.first()).toBeInViewport();
		// It stays where the words are as the page grows with the screen.
		const share = () =>
			marked.first().evaluate((el) => {
				const page = el.closest(".page")?.getBoundingClientRect();
				const box = el.getBoundingClientRect();
				return page ? (box.top - page.top) / page.height : 0;
			});
		const before = await share();
		const width = () => two.evaluate((el) => el.getBoundingClientRect().width);
		const narrow = await width();
		await page.setViewportSize({ width: 600, height: 915 });
		await expect.poll(width).toBeGreaterThan(narrow + 100);
		await expect.poll(share).toBeCloseTo(before, 2);
		await page.getByTestId("read-aloud-stop").click();
		await expect(page.locator(".pw-spoken")).toHaveCount(0);
	});

	test("is not offered where no voice speaks on the device", async ({
		page,
	}) => {
		await page.addInitScript(() => {
			Object.defineProperty(window, "speechSynthesis", {
				value: {
					getVoices: () => [{ lang: "en-US", localService: false }],
					addEventListener() {},
					cancel() {},
				},
				configurable: true,
			});
		});
		await boot(page);
		await openFixture(page, "sample.txt");
		await page.getByTestId("file-more").click();
		await expect(page.getByTestId("file-menu")).toBeVisible();
		await expect(page.getByTestId("read-aloud-start")).toHaveCount(0);
	});
});

test.describe("reading on a phone", () => {
	const tap = async (page: Page, testId: string, at: number) => {
		const box = await page.getByTestId(testId).boundingBox();
		if (!box) throw new Error(`no ${testId}`);
		await page.getByTestId(testId).dispatchEvent("touchstart", {
			touches: [
				{ identifier: 0, clientX: box.x + box.width * at, clientY: 400 },
			],
		});
		await page.getByTestId(testId).dispatchEvent("touchend", {
			touches: [],
			changedTouches: [
				{ identifier: 0, clientX: box.x + box.width * at, clientY: 400 },
			],
		});
	};
	const scrollTop = (page: Page, testId: string) =>
		page.getByTestId(testId).evaluate((el) => el.scrollTop);
	const barsHidden = (page: Page) =>
		page
			.getByTestId("viewer")
			.locator("header")
			.evaluate((h) => h.hasAttribute("inert"));

	test("a contact list keeps native volume and visible bars", async ({
		page,
	}) => {
		await page.addInitScript(() => {
			const target = window as unknown as {
				__paperwrenAndroidExtras: Record<string, unknown>;
				__volumeOn?: boolean;
			};
			target.__paperwrenAndroidExtras = {
				volumeKeys: (on: boolean) => {
					target.__volumeOn = on;
				},
			};
		});
		await boot(page, { settings_v2: { volumeKeys: true } }, "?touch");
		await openFixture(page, "contacts-40.vcf");
		await expect(page.getByTestId("contacts-scroll")).toBeVisible();
		expect(
			await page.evaluate(
				() => !!(window as unknown as { __volumeOn?: boolean }).__volumeOn,
			),
		).toBe(false);
		expect(await barsHidden(page)).toBe(false);
	});

	test("side taps scroll a book and volume keys turn its sideways pages", async ({
		page,
	}) => {
		await page.addInitScript(() => {
			const w = window as unknown as {
				__paperwrenAndroidExtras: Record<string, unknown>;
				__volumeOn: boolean;
			};
			w.__volumeOn = false;
			w.__paperwrenAndroidExtras = {
				volumeKeys: (on: boolean) => {
					w.__volumeOn = on;
				},
			};
		});
		await boot(page, { settings_v2: { volumeKeys: true, tapToTurn: true } });
		await openFixture(page, "features/book.epub");
		await expect(page.getByTestId("epub-scroll")).toContainText("Spring", {
			timeout: 20_000,
		});
		const volumeOn = () =>
			page.evaluate(
				() => (window as unknown as { __volumeOn: boolean }).__volumeOn,
			);
		// A scrolling book leaves volume alone. Side taps still scroll a screen.
		expect(await volumeOn()).toBe(false);
		await tap(page, "epub-scroll", 0.9);
		await expect
			.poll(() => scrollTop(page, "epub-scroll"))
			.toBeGreaterThan(300);
		await tap(page, "epub-scroll", 0.1);
		await expect.poll(() => scrollTop(page, "epub-scroll")).toBeLessThan(50);
		// The middle still shows and hides the bars.
		await tap(page, "epub-scroll", 0.5);
		await expect.poll(() => barsHidden(page)).toBe(true);
		await tap(page, "epub-scroll", 0.5);
		await expect.poll(() => barsHidden(page)).toBe(false);
		// With actual pages, each volume press turns exactly one.
		await page.getByTestId("file-more").click();
		await page.getByTestId("pages-sideways").click();
		const count = page.getByTestId("paged-count");
		await expect(count).toHaveText(/^1 of /);
		await expect.poll(volumeOn).toBe(true);
		const turn = (dir: 1 | -1) =>
			page.evaluate((d) => {
				const w = window as unknown as {
					__paperwrenVolumeKey: (direction: number) => void;
				};
				w.__paperwrenVolumeKey(d);
			}, dir);
		await turn(1);
		await expect(count).toHaveText(/^2 of /);
		await turn(-1);
		await expect(count).toHaveText(/^1 of /);
		// Leaving the document gives the keys back to the volume.
		await page.getByTestId("viewer-back").click();
		await expect.poll(volumeOn).toBe(false);
	});

	test("the bars go while reading on, and one tap brings them back", async ({
		page,
	}) => {
		await boot(page, { settings_v2: { autoHideBars: true } });
		await openFixture(page, "features/book.epub");
		const book = page.getByTestId("epub-scroll");
		await expect(book).toContainText("Spring", { timeout: 20_000 });
		await book.evaluate((el) => {
			el.scrollTop += 300;
		});
		await expect.poll(() => barsHidden(page)).toBe(true);
		await tap(page, "epub-scroll", 0.5);
		await expect.poll(() => barsHidden(page)).toBe(false);
		await book.evaluate((el) => {
			el.scrollTop += 300;
		});
		await expect.poll(() => barsHidden(page)).toBe(true);
		await book.evaluate((el) => {
			el.scrollTop -= 100;
		});
		await expect.poll(() => barsHidden(page)).toBe(false);
	});

	test("bars that go while reading slide over the page, which keeps its size", async ({
		page,
	}) => {
		await boot(page, { settings_v2: { autoHideBars: true } });
		const pdf = longPdf(12);
		await page.evaluate((text) => {
			window.__paperwrenTestFile = new File([text], "long.pdf");
		}, pdf);
		await page.getByTestId("open-file").click();
		await expect(page.getByTestId("pdf-page")).toContainText("/ 12", {
			timeout: 20_000,
		});
		const scroller = page.getByTestId("pdf-scroll");
		await expect(scroller.locator("canvas").first()).toBeVisible();
		const height = await scroller.evaluate((el) => el.clientHeight);
		// The first page's drawing, to tell whether it is drawn again.
		await scroller
			.locator("canvas")
			.first()
			.evaluate((c) => {
				c.dataset.first = "";
			});
		// Scroll, then the scroller's height on every frame while the bars
		// move.
		const scrollAndWatch = (by: number) =>
			scroller.evaluate(
				(el, by) =>
					new Promise<number[]>((done) => {
						const seen = [el.clientHeight];
						el.scrollTop += by;
						const start = performance.now();
						const frame = () => {
							seen.push(el.clientHeight);
							if (performance.now() - start < 700) requestAnimationFrame(frame);
							else done(seen);
						};
						requestAnimationFrame(frame);
					}),
				by,
			);
		const bars = () =>
			page.getByTestId("viewer").evaluate((shell) => {
				const top = shell.querySelector("header") as HTMLElement;
				const foot = shell.querySelector("footer") as HTMLElement;
				const [a, b] = [getComputedStyle(top), getComputedStyle(foot)];
				return {
					hidden: top.hasAttribute("inert") && foot.hasAttribute("inert"),
					margins: [a.marginTop, b.marginBottom],
					moved: a.transform !== "none" && b.transform !== "none",
				};
			});

		await expect.poll(bars).toEqual({
			hidden: false,
			margins: ["0px", "0px"],
			moved: false,
		});
		expect(new Set(await scrollAndWatch(500))).toEqual(new Set([height]));
		await expect.poll(bars).toEqual({
			hidden: true,
			margins: ["0px", "0px"],
			moved: true,
		});
		expect(new Set(await scrollAndWatch(-100))).toEqual(new Set([height]));
		await expect.poll(bars).toEqual({
			hidden: false,
			margins: ["0px", "0px"],
			moved: false,
		});
		await expect(scroller.locator("canvas[data-first]")).toHaveCount(1);

		// At the top, the first page starts below the bar over it.
		await scroller.evaluate((el) => {
			el.scrollTop = 0;
		});
		await expect.poll(() => barsHidden(page)).toBe(false);
		const under = await page.getByTestId("viewer").evaluate((shell) => {
			const bar = (shell.querySelector("header") as HTMLElement).offsetHeight;
			const first = shell.querySelector(".page") as HTMLElement;
			return (
				first.getBoundingClientRect().top -
				shell.getBoundingClientRect().top -
				bar
			);
		});
		expect(under).toBeGreaterThanOrEqual(0);

		// At the end, the last page ends above where the bottom bar shows.
		const above = await page.getByTestId("viewer").evaluate((shell) => {
			const foot = shell.querySelector("footer") as HTMLElement;
			const box = shell.querySelector(
				'[data-testid="pdf-scroll"]',
			) as HTMLElement;
			box.scrollTop = box.scrollHeight;
			const pages = box.querySelectorAll(".page");
			const last = pages[pages.length - 1].getBoundingClientRect();
			return foot.offsetTop - (last.bottom - shell.getBoundingClientRect().top);
		});
		expect(above).toBeGreaterThanOrEqual(0);
		expect(await scroller.evaluate((el) => el.clientHeight)).toBe(height);
	});

	test("Settings has three choices for the bars, and the old switch's is kept", async ({
		page,
	}) => {
		// "Hide the bars while reading" was on: that is hiding on scroll.
		await boot(page, { settings_v2: { autoHideBars: true } });
		await page.getByTestId("open-settings").click();
		await page.getByTestId("section-reading").click();
		const choice = (v: string) => page.getByTestId(`reading-bars-${v}`);
		await expect(choice("scroll")).toHaveAttribute("aria-checked", "true");
		await expect(choice("always")).toHaveAttribute("aria-checked", "false");
		await expect(page.getByTestId("reading-bars-hint")).toHaveText(
			"They go as you read on, and come back when you scroll back or tap",
		);
		await choice("tap").click();
		await expect(choice("tap")).toHaveAttribute("aria-checked", "true");
		await expect(page.getByTestId("reading-bars-hint")).toHaveText(
			"They go as you read on, and only a tap brings them back",
		);
		const saved = () =>
			page.evaluate(() =>
				JSON.parse(localStorage.getItem("paperwren.settings_v2") ?? "{}"),
			);
		await expect.poll(async () => (await saved()).readingBars).toBe("tap");
		expect(await saved()).not.toHaveProperty("autoHideBars");
	});

	test("bars always shown stay while the reader scrolls; a tap still hides them", async ({
		page,
	}) => {
		await boot(page, { settings_v2: { readingBars: "always" } });
		await openFixture(page, "features/book.epub");
		const book = page.getByTestId("epub-scroll");
		await expect(book).toContainText("Spring", { timeout: 20_000 });
		// In the layout, as they always were.
		await expect(page.getByTestId("viewer")).not.toHaveAttribute(
			"data-floating",
		);
		const height = await book.evaluate((el) => el.clientHeight);
		await book.evaluate((el) => {
			el.scrollTop += 300;
		});
		await page.waitForTimeout(400);
		expect(await barsHidden(page)).toBe(false);
		await book.evaluate((el) => {
			el.scrollTop -= 100;
		});
		await page.waitForTimeout(400);
		expect(await barsHidden(page)).toBe(false);
		expect(await book.evaluate((el) => el.clientHeight)).toBe(height);
		await tap(page, "epub-scroll", 0.5);
		await expect.poll(() => barsHidden(page)).toBe(true);
		await page.waitForTimeout(350);
		await tap(page, "epub-scroll", 0.5);
		await expect.poll(() => barsHidden(page)).toBe(false);
	});

	test("bars shown on a tap go as the reader scrolls on, and only a tap brings them back", async ({
		page,
	}) => {
		await boot(page, { settings_v2: { readingBars: "tap" } });
		await page.evaluate((text) => {
			window.__paperwrenTestFile = new File([text], "long.pdf");
		}, longPdf(12));
		await page.getByTestId("open-file").click();
		await expect(page.getByTestId("pdf-page")).toContainText("/ 12", {
			timeout: 20_000,
		});
		const scroller = page.getByTestId("pdf-scroll");
		await expect(scroller.locator("canvas").first()).toBeVisible();
		await expect(page.getByTestId("viewer")).toHaveAttribute(
			"data-floating",
			"",
		);
		// Shown as the document opens, so its controls can be found.
		expect(await barsHidden(page)).toBe(false);
		const height = await scroller.evaluate((el) => el.clientHeight);
		const scrollAndWatch = (by: number) =>
			scroller.evaluate(
				(el, by) =>
					new Promise<number[]>((done) => {
						const seen = [el.clientHeight];
						el.scrollTop += by;
						const start = performance.now();
						const frame = () => {
							seen.push(el.clientHeight);
							if (performance.now() - start < 700) requestAnimationFrame(frame);
							else done(seen);
						};
						requestAnimationFrame(frame);
					}),
				by,
			);
		expect(new Set(await scrollAndWatch(500))).toEqual(new Set([height]));
		await expect.poll(() => barsHidden(page)).toBe(true);
		// Scrolling back does not bring them.
		expect(new Set(await scrollAndWatch(-200))).toEqual(new Set([height]));
		expect(await barsHidden(page)).toBe(true);
		await scroller.evaluate((el) => {
			el.scrollTop = 0;
		});
		await page.waitForTimeout(400);
		expect(await barsHidden(page)).toBe(true);
		// A tap does, and the next one sends them away.
		await tap(page, "pdf-scroll", 0.5);
		await expect.poll(() => barsHidden(page)).toBe(false);
		await page.waitForTimeout(350);
		await tap(page, "pdf-scroll", 0.5);
		await expect.poll(() => barsHidden(page)).toBe(true);
		await page.waitForTimeout(350);
		await tap(page, "pdf-scroll", 0.5);
		await expect.poll(() => barsHidden(page)).toBe(false);
		// Reading on sends them away again.
		await scrollAndWatch(500);
		await expect.poll(() => barsHidden(page)).toBe(true);
		expect(await scroller.evaluate((el) => el.clientHeight)).toBe(height);
	});

	test.describe("full screen", () => {
		test.beforeEach(async ({ page }) => {
			// Stand in for the Android shell, which hides the system's bars.
			await page.addInitScript(() => {
				const calls: unknown[][] = [];
				(window as unknown as { __calls: unknown[][] }).__calls = calls;
				window.__paperwrenAndroidExtras = {
					immersive: (on: boolean, landscape: boolean) =>
						calls.push([on, landscape]),
				} as unknown as typeof window.__paperwrenAndroidExtras;
			});
		});
		const immersive = (page: Page) =>
			page.evaluate(
				() => (window as unknown as { __calls: unknown[][] }).__calls,
			);
		const back = (page: Page) =>
			page.evaluate(() => window.__paperwrenHandleBack?.());
		const enter = async (page: Page) => {
			await page.getByTestId("file-more").click();
			await expect(page.getByTestId("file-fullscreen")).toHaveText(
				"Full screen",
			);
			await page.getByTestId("file-fullscreen").click();
		};

		test("the keyboard can see and activate the show bars button", async ({
			page,
		}) => {
			await boot(page);
			await openFixture(page, "features/book.epub");
			await expect(page.getByTestId("epub-scroll")).toContainText("Spring", {
				timeout: 20_000,
			});
			await enter(page);
			const reveal = page.getByTestId("show-bars");
			await reveal.focus();
			await expect(reveal).toBeFocused();
			await expect(reveal).toHaveCSS("clip", "auto");
			await expect(reveal).toHaveCSS("width", "44px");
			await page.keyboard.press("Enter");
			await expect.poll(() => barsHidden(page)).toBe(false);
		});

		test("hides every bar, a tap shows the app's, and Back leaves it first", async ({
			page,
		}) => {
			await boot(page);
			await openFixture(page, "features/book.epub");
			const book = page.getByTestId("epub-scroll");
			await expect(book).toContainText("Spring", { timeout: 20_000 });
			expect(await immersive(page)).toEqual([]);
			await enter(page);
			await expect(
				page.getByText("Tap the page to show the bars"),
			).toBeVisible();
			await expect.poll(() => barsHidden(page)).toBe(true);
			expect(await immersive(page)).toEqual([[true, false]]);
			// The bars float in full screen: the page keeps its size as they
			// come and go.
			await expect(page.getByTestId("viewer")).toHaveAttribute(
				"data-floating",
				"",
			);
			const height = await book.evaluate((el) => el.clientHeight);
			// Scrolling does not bring them; a tap does, until the next.
			await book.evaluate((el) => {
				el.scrollTop += 300;
			});
			await book.evaluate((el) => {
				el.scrollTop -= 200;
			});
			await page.waitForTimeout(400);
			expect(await barsHidden(page)).toBe(true);
			await tap(page, "epub-scroll", 0.5);
			await expect.poll(() => barsHidden(page)).toBe(false);
			expect(await book.evaluate((el) => el.clientHeight)).toBe(height);
			await page.waitForTimeout(350);
			await tap(page, "epub-scroll", 0.5);
			await expect.poll(() => barsHidden(page)).toBe(true);
			expect(await book.evaluate((el) => el.clientHeight)).toBe(height);

			// Back leaves full screen, and the bars come back.
			expect(await back(page)).toBe(true);
			await expect.poll(() => barsHidden(page)).toBe(false);
			expect(await immersive(page)).toEqual([
				[true, false],
				[false, false],
			]);
			await expect(page.getByTestId("viewer")).toBeVisible();
			await expect(page.getByTestId("viewer")).not.toHaveAttribute(
				"data-immersed",
			);
			// The next Back closes the document.
			expect(await back(page)).toBe(true);
			await expect(page.getByTestId("viewer")).toHaveCount(0);
			expect(await immersive(page)).toHaveLength(2);
		});

		test("is kept for the next document, and left from the menu", async ({
			page,
		}) => {
			await boot(page);
			await openFixture(page, "features/book.epub");
			await expect(page.getByTestId("epub-scroll")).toContainText("Spring", {
				timeout: 20_000,
			});
			await enter(page);
			await expect.poll(() => barsHidden(page)).toBe(true);
			// A tap shows the bars and their close arrow.
			await tap(page, "epub-scroll", 0.5);
			await expect.poll(() => barsHidden(page)).toBe(false);
			await page.getByTestId("viewer-back").click();
			await expect(page.getByTestId("viewer")).toHaveCount(0);
			// Off the document, the system has its bars back.
			expect((await immersive(page)).at(-1)).toEqual([false, false]);

			await openFixture(page, "sample.pdf");
			await expect(page.getByTestId("pdf-page")).toHaveText("1 / 3", {
				timeout: 20_000,
			});
			await expect.poll(() => barsHidden(page)).toBe(true);
			expect((await immersive(page)).at(-1)).toEqual([true, false]);
			await tap(page, "pdf-scroll", 0.5);
			await expect.poll(() => barsHidden(page)).toBe(false);
			await page.getByTestId("file-more").click();
			await expect(page.getByTestId("file-fullscreen")).toHaveText(
				"Leave full screen",
			);
			await page.getByTestId("file-fullscreen").click();
			await expect(page.getByTestId("viewer")).not.toHaveAttribute(
				"data-immersed",
			);
			expect(await barsHidden(page)).toBe(false);
			expect((await immersive(page)).at(-1)).toEqual([false, false]);
		});

		test("is not kept past a restart", async ({ page }) => {
			await boot(page);
			await openFixture(page, "sample.pdf");
			await expect(page.getByTestId("pdf-page")).toHaveText("1 / 3", {
				timeout: 20_000,
			});
			await enter(page);
			await expect.poll(() => barsHidden(page)).toBe(true);
			await page.reload();
			await expect(page.getByTestId("home")).toBeVisible();
			await openFixture(page, "sample.pdf");
			await expect(page.getByTestId("pdf-page")).toHaveText("1 / 3", {
				timeout: 20_000,
			});
			await expect(
				page.locator('.page[data-page-number="1"] canvas').first(),
			).toBeInViewport();
			expect(await barsHidden(page)).toBe(false);
			await expect(page.getByTestId("viewer")).not.toHaveAttribute(
				"data-immersed",
			);
		});
	});

	test("the screen dims, and the document scrolls by itself", async ({
		page,
	}) => {
		await boot(page);
		await openFixture(page, "features/book.epub");
		await expect(page.getByTestId("epub-scroll")).toContainText("Spring", {
			timeout: 20_000,
		});
		await openReadingAids(page);
		await page.getByTestId("dim").click();
		await page.getByTestId("dim-range").fill("50");
		await page.keyboard.press("Escape");
		await expect(page.getByTestId("dim-layer")).toHaveCSS("opacity", "0.35");

		const before = await scrollTop(page, "epub-scroll");
		await openReadingAids(page);
		await page.getByTestId("auto-scroll-start").click();
		await expect
			.poll(() => scrollTop(page, "epub-scroll"))
			.toBeGreaterThan(before + 20);
		await page.getByTestId("auto-scroll-faster").click();
		await expect(page.getByTestId("auto-scroll-speed")).toHaveText("Speed 50");
		// Not while the reader searches; on again after.
		await page.getByTestId("epub-find").click();
		await expect(page.getByTestId("auto-scroll-play")).toBeVisible();
		await page.keyboard.press("Escape");
		await expect(page.getByTestId("auto-scroll-pause")).toBeVisible();
		await page.getByTestId("auto-scroll-pause").click();
		const paused = await scrollTop(page, "epub-scroll");
		await page.waitForTimeout(500);
		expect(await scrollTop(page, "epub-scroll")).toBe(paused);
		await page.getByTestId("auto-scroll-stop").click();
		await expect(page.getByTestId("auto-scroll")).toHaveCount(0);
	});
});

test.describe("a phone held sideways", () => {
	test.use({ viewport: { width: 844, height: 390 } });

	/** Where the bars are, and how much of the height they take: a bar
	 * across the screen takes its height, a rail beside the page none. */
	const bars = (page: Page) =>
		page.getByTestId("viewer").evaluate((shell) => {
			const top = (shell.querySelector("header") as HTMLElement)
				.getBoundingClientRect()
				.toJSON() as DOMRect;
			const foot = (shell.querySelector("footer") as HTMLElement)
				.getBoundingClientRect()
				.toJSON() as DOMRect;
			const rail = foot.height > foot.width;
			return {
				share: (top.height + (rail ? 0 : foot.height)) / window.innerHeight,
				rail,
				foot,
				width: window.innerWidth,
			};
		});

	/** Every button in the rail is on screen, a finger's size, and the
	 * topmost thing where it sits. */
	const railButtonsReachable = (page: Page) =>
		page.getByTestId("viewer").evaluate((shell) => {
			const wrong: string[] = [];
			for (const b of shell.querySelectorAll<HTMLElement>("footer button")) {
				const r = b.getBoundingClientRect();
				const name = b.getAttribute("aria-label") ?? b.textContent ?? "";
				if (
					r.left < 0 ||
					r.top < 0 ||
					r.right > window.innerWidth ||
					r.bottom > window.innerHeight
				)
					wrong.push(`off screen: ${name}`);
				if (r.width < 40 || r.height < 40) wrong.push(`small: ${name}`);
				const hit = document.elementFromPoint(
					r.left + r.width / 2,
					r.top + r.height / 2,
				);
				if (!hit || !b.contains(hit)) wrong.push(`covered: ${name}`);
			}
			return wrong;
		});

	test("the bottom bar is a rail at the side, and comes back upright", async ({
		page,
	}) => {
		await boot(page);
		const pdf = longPdf(12);
		await page.evaluate((text) => {
			window.__paperwrenTestFile = new File([text], "long.pdf");
		}, pdf);
		await page.getByTestId("open-file").click();
		const counter = page.getByTestId("pdf-page");
		await expect(counter).toContainText("/ 12", { timeout: 20_000 });

		const side = await bars(page);
		expect(side.rail).toBe(true);
		expect(side.share).toBeLessThanOrEqual(0.12);
		// At the right edge.
		expect(side.foot.right).toBeCloseTo(side.width, 0);
		expect(side.foot.width).toBeLessThan(64);
		expect(await railButtonsReachable(page)).toEqual([]);

		// The rail's buttons work.
		const scale = page.getByTestId("pdf-scale");
		const before = await scale.textContent();
		await page.getByTestId("pdf-zoom-in").click();
		await expect(scale).not.toHaveText(before ?? "");
		await counter.click();
		await page.getByTestId("pdf-jump-input").fill("3");
		await page.getByTestId("pdf-jump-go").click();
		await expect(counter).toContainText("3 / 12");

		// Upright again: a bar across the foot, as before.
		await page.setViewportSize({ width: 390, height: 844 });
		await expect.poll(async () => (await bars(page)).rail).toBe(false);
		const upright = await bars(page);
		expect(upright.foot.width).toBeCloseTo(390, 0);
		expect(upright.foot.bottom).toBeCloseTo(844, 0);
	});

	test("the rail is at the left in Arabic", async ({ page }) => {
		await boot(page, { settings_v2: { language: "ar" } });
		await openFixture(page, "sample.pdf");
		await expect(page.getByTestId("pdf-zoom-in")).toBeVisible({
			timeout: 20_000,
		});
		const side = await bars(page);
		expect(side.rail).toBe(true);
		expect(side.foot.left).toBeCloseTo(0, 0);
		expect(side.share).toBeLessThanOrEqual(0.12);
		expect(await railButtonsReachable(page)).toEqual([]);
	});

	test("bars that go while reading slide the rail aside, and the page keeps its size", async ({
		page,
	}) => {
		await boot(page, { settings_v2: { autoHideBars: true } });
		const pdf = longPdf(12);
		await page.evaluate((text) => {
			window.__paperwrenTestFile = new File([text], "long.pdf");
		}, pdf);
		await page.getByTestId("open-file").click();
		await expect(page.getByTestId("pdf-page")).toContainText("/ 12", {
			timeout: 20_000,
		});
		const scroller = page.getByTestId("pdf-scroll");
		await expect(scroller.locator("canvas").first()).toBeVisible();
		expect((await bars(page)).share).toBeLessThanOrEqual(0.12);
		expect(await railButtonsReachable(page)).toEqual([]);
		const size = () =>
			scroller.evaluate((el) => `${el.clientWidth}x${el.clientHeight}`);
		const at = await size();
		// The scroller's size on every frame while the rail goes.
		const seen = await scroller.evaluate(
			(el) =>
				new Promise<string[]>((done) => {
					const sizes = [`${el.clientWidth}x${el.clientHeight}`];
					el.scrollTop += 500;
					const start = performance.now();
					const frame = () => {
						sizes.push(`${el.clientWidth}x${el.clientHeight}`);
						if (performance.now() - start < 700) requestAnimationFrame(frame);
						else done(sizes);
					};
					requestAnimationFrame(frame);
				}),
		);
		expect(new Set(seen)).toEqual(new Set([at]));
		const rail = page.getByTestId("viewer").locator("footer");
		await expect(rail).toHaveAttribute("inert", "");
		// Moved sideways (a matrix whose fifth term is the x shift), not down.
		const moved = () =>
			rail.evaluate((el) => {
				const m = new DOMMatrix(getComputedStyle(el).transform);
				return { across: m.e > 40, down: m.f };
			});
		await expect.poll(moved).toEqual({ across: true, down: 0 });
		// Nothing is kept clear at the foot for a bar that is not there.
		expect(
			await page
				.getByTestId("viewer")
				.evaluate((el) => el.style.getPropertyValue("--bars-bottom")),
		).toBe("0px");
	});

	test("full screen hides the rail too, and the page takes the whole width", async ({
		page,
	}) => {
		await page.addInitScript(() => {
			const calls: unknown[][] = [];
			(window as unknown as { __calls: unknown[][] }).__calls = calls;
			window.__paperwrenAndroidExtras = {
				immersive: (on: boolean, landscape: boolean) =>
					calls.push([on, landscape]),
			} as unknown as typeof window.__paperwrenAndroidExtras;
		});
		await boot(page);
		await page.evaluate((text) => {
			window.__paperwrenTestFile = new File([text], "long.pdf");
		}, longPdf(12));
		await page.getByTestId("open-file").click();
		await expect(page.getByTestId("pdf-page")).toContainText("/ 12", {
			timeout: 20_000,
		});
		const scroller = page.getByTestId("pdf-scroll");
		await expect(scroller.locator("canvas").first()).toBeVisible();
		await page.getByTestId("file-more").click();
		await page.getByTestId("file-fullscreen").click();
		const viewer = page.getByTestId("viewer");
		const rail = viewer.locator("footer");
		await expect(rail).toHaveAttribute("inert", "");
		await expect(viewer.locator("header")).toHaveAttribute("inert", "");
		expect(
			await page.evaluate(
				() => (window as unknown as { __calls: unknown[][] }).__calls,
			),
		).toEqual([[true, false]]);
		// Off the screen's right edge, and the page across all of it.
		const railLeft = () =>
			rail.evaluate((el) => el.getBoundingClientRect().left);
		await expect.poll(railLeft).toBeGreaterThanOrEqual(843);
		const size = () =>
			scroller.evaluate((el) => `${el.clientWidth}x${el.clientHeight}`);
		await expect.poll(size).toBe("844x390");
		// A tap brings the rail back over the page's edge; the page keeps
		// its size.
		const at = { identifier: 0, clientX: 422, clientY: 200 };
		await scroller.dispatchEvent("touchstart", { touches: [at] });
		await scroller.dispatchEvent("touchend", {
			touches: [],
			changedTouches: [at],
		});
		await expect(rail).not.toHaveAttribute("inert", "");
		await expect.poll(railLeft).toBeLessThan(800);
		expect((await rail.boundingBox())?.x ?? 0).toBeGreaterThan(780);
		expect(await size()).toBe("844x390");
	});

	test("rotating upright from landscape and switching page view keeps the current page (#103)", async ({
		page,
	}) => {
		await boot(page);
		await page.evaluate((text) => {
			window.__paperwrenTestFile = new File([text], "long.pdf");
		}, longPdf(12));
		await page.getByTestId("open-file").click();
		const counter = page.getByTestId("pdf-page");
		await expect(counter).toContainText("/ 12", { timeout: 20_000 });
		await expect(
			page.getByTestId("pdf-scroll").locator("canvas").first(),
		).toBeVisible({ timeout: 20_000 });

		// Jump to page 5 in landscape.
		await counter.click();
		await page.getByTestId("pdf-jump-input").fill("5");
		await page.getByTestId("pdf-jump-go").click();
		await expect(counter).toHaveText("5 / 12");

		// Two-step portrait transition simulating Android window flip + inset update.
		await page.setViewportSize({ width: 390, height: 844 });
		await page.waitForTimeout(40);
		await page.setViewportSize({ width: 376, height: 812 });
		await page.waitForTimeout(500);
		await expect(counter).toHaveText("5 / 12");

		// Back to landscape, zoom in to a numeric zoom, and rotate upright again.
		await page.setViewportSize({ width: 844, height: 390 });
		await page.waitForTimeout(500);
		await expect(counter).toHaveText("5 / 12");
		await zoomAndWait(page, 5, 1);
		await page.setViewportSize({ width: 390, height: 844 });
		await page.waitForTimeout(40);
		await page.setViewportSize({ width: 376, height: 812 });
		await page.waitForTimeout(500);
		await expect(counter).toHaveText("5 / 12");

		// Switching between horizontal (across), one-page, and vertical (down) keeps page 5.
		for (const viewId of [
			"page-view-across",
			"page-view-down",
			"page-view-one",
			"page-view-down",
		]) {
			await page.getByTestId("file-more").click();
			await page.getByTestId("pdf-page-view").click();
			await page.getByTestId(viewId).click();
			const scroller = page.getByTestId("pdf-scroll");
			if (viewId === "page-view-down")
				await expect(scroller).not.toHaveAttribute("data-flow");
			else
				await expect(scroller).toHaveAttribute(
					"data-flow",
					viewId.slice("page-view-".length),
				);
			// The reader corrects the page on the frame after changing flow.
			await page.evaluate(
				() =>
					new Promise<void>((resolve) =>
						requestAnimationFrame(() => requestAnimationFrame(() => resolve())),
					),
			);
			await expect(
				scroller.locator('.page[data-page-number="5"]'),
			).toBeInViewport();
			await expect(counter).toHaveText("5 / 12");
		}
	});
});

test.describe("pictures and code", () => {
	const natural = (page: Page) =>
		page
			.getByTestId("image")
			.evaluate(
				(img) =>
					`${(img as HTMLImageElement).naturalWidth}x${(img as HTMLImageElement).naturalHeight}`,
			);

	test("SVG, AVIF and TIFF are drawn; a drawing's script never runs", async ({
		page,
	}) => {
		await boot(page);
		await openFixture(page, "features/drawing.svg");
		await expect.poll(() => natural(page), { timeout: 20_000 }).toBe("240x160");
		expect(
			await page.evaluate(
				() =>
					(window as unknown as { __svgScriptRan?: boolean }).__svgScriptRan,
			),
		).toBeUndefined();
		await page.getByTestId("viewer-back").click();

		await openFixture(page, "features/photo.avif");
		await expect.poll(() => natural(page), { timeout: 20_000 }).toBe("160x120");
		await page.getByTestId("viewer-back").click();

		// A TIFF's two pages, a page at a time.
		await openFixture(page, "features/scan.tif");
		await expect(page.getByTestId("picture-page")).toHaveText("1 / 2", {
			timeout: 20_000,
		});
		await expect.poll(() => natural(page)).toBe("200x260");
		await page.getByTestId("picture-page").click();
		await page.getByTestId("picture-jump-input").fill("2");
		await page.getByTestId("picture-jump-go").click();
		await expect(page.getByTestId("picture-page")).toHaveText("2 / 2");
	});

	test("a comic book turns its pages in order, and is remembered", async ({
		page,
	}) => {
		await boot(page);
		await openFixture(page, "features/comic.cbz");
		const counter = page.getByTestId("picture-page");
		await expect(counter).toHaveText("1 / 3", { timeout: 20_000 });
		const scroller = page.getByTestId("image-scroll");
		const box = await scroller.boundingBox();
		if (!box) throw new Error("no scroller");
		// A tap on the right side, its two halves sent together: a tap is
		// one only if it is quick. Its time is just after the page loaded,
		// when the first tap of all must not pass for the second of two.
		await scroller.evaluate(
			(el, x) => {
				const touch = new Touch({
					identifier: 0,
					target: el,
					clientX: x,
					clientY: 400,
				});
				const early = (event: TouchEvent) =>
					Object.defineProperty(event, "timeStamp", { value: 100 });
				el.dispatchEvent(
					early(
						new TouchEvent("touchstart", {
							touches: [touch],
							changedTouches: [touch],
							bubbles: true,
							cancelable: true,
						}),
					),
				);
				el.dispatchEvent(
					early(
						new TouchEvent("touchend", {
							touches: [],
							changedTouches: [touch],
							bubbles: true,
							cancelable: true,
						}),
					),
				);
			},
			box.x + box.width * 0.9,
		);
		await expect(counter).toHaveText("2 / 3");
		await counter.click();
		await page.getByTestId("picture-jump-input").fill("3");
		await page.getByTestId("picture-jump-go").click();
		await expect(counter).toHaveText("3 / 3");
		await page.getByTestId("viewer-back").click();
		await expect(page.getByTestId("recent").first()).toContainText("Page 3");
		await page
			.getByTestId("recent")
			.first()
			.getByRole("button")
			.first()
			.click();
		await expect(counter).toHaveText("3 / 3", { timeout: 20_000 });
	});

	test("a HEIC photo is drawn by the system where the webview cannot", async ({
		page,
	}) => {
		const jpeg = (await import("node:fs"))
			.readFileSync("fixtures/features/photo.jpg")
			.toString("base64");
		await page.addInitScript((answer) => {
			const w = window as unknown as {
				__paperwrenAndroidExtras: Record<string, unknown>;
				__paperwrenDecoded: (token: string, jpeg: string) => void;
			};
			w.__paperwrenAndroidExtras = {
				decodePicture: (_b64: string, token: string) => {
					setTimeout(() => w.__paperwrenDecoded(token, answer), 20);
					return true;
				},
			};
		}, jpeg);
		await boot(page);
		await openFixture(page, "features/photo.heic");
		await expect.poll(() => natural(page), { timeout: 20_000 }).toBe("320x200");
	});

	test("where the system cannot draw it, a HEIC photo is decoded by libheif", async ({
		page,
	}) => {
		await boot(page);
		await openFixture(page, "features/photo.heic");
		await expect.poll(() => natural(page), { timeout: 20_000 }).toBe("160x120");
		await expect(page.getByTestId("image")).toBeVisible();
		await expect(page.getByTestId("image-error")).toHaveCount(0);
	});

	test("a photo's camera details, and a mirror", async ({ page }) => {
		await boot(page);
		await openFixture(page, "features/photo.jpg");
		await expect.poll(() => natural(page), { timeout: 20_000 }).toBe("320x200");
		await page.getByTestId("file-more").click();
		// What is wanted most comes first; turning it is one group below.
		const order = await page
			.getByRole("button")
			.evaluateAll((all) =>
				all
					.map((el) => el.getAttribute("data-testid") ?? "")
					.filter((id) => /^image-(read-text|rotate|flip-x)$/.test(id)),
			);
		expect(order).toEqual(["image-read-text", "image-rotate", "image-flip-x"]);
		await page.getByTestId("image-flip-x").click();
		await expect(page.getByTestId("image")).toHaveCSS(
			"transform",
			"matrix(-1, 0, 0, 1, 0, 0)",
		);
		await page.getByTestId("file-more").click();
		await page.getByTestId("file-details-open").click();
		const details = page.getByTestId("file-details");
		await expect(details).toContainText("Canon EOS R6");
		await expect(details).toContainText("1/125 s · f/2.8 · ISO 400 · 50 mm");
		await expect(details).toContainText("34.0500° N, 118.2500° W");
	});

	test("code is coloured, with line numbers and in Markdown", async ({
		page,
	}) => {
		await boot(page);
		await openFixture(page, "features/wren.py");
		await expect(page.getByTestId("text-code")).toBeVisible({
			timeout: 20_000,
		});
		await expect(page.locator(".hljs-keyword").first()).toHaveText("import");
		// What the code says is text, never markup.
		await expect(page.getByTestId("text-code")).toContainText("<silent>");
		await page.getByTestId("file-more").click();
		await page.getByTestId("text-lines").click();
		await expect(
			page.getByTestId("text-numbered").locator("> div"),
		).toHaveCount(15);
		await expect(page.locator(".hljs-comment")).toHaveCount(1);
		await page.getByTestId("viewer-back").click();
		await openFixture(page, "features/notes.md");
		await expect(page.locator("article .hljs-keyword").first()).toHaveText(
			"def",
			{ timeout: 20_000 },
		);
	});
});

test.describe("tabs on a desktop", () => {
	test.use({ viewport: { width: 1280, height: 800 } });

	/** Open a fixture with Ctrl+O, as from inside a document. */
	const openMore = async (page: Page, fixture: string) => {
		const b64 = (await import("node:fs"))
			.readFileSync(`fixtures/${fixture}`)
			.toString("base64");
		await page.evaluate(
			({ b64, name }) => {
				const bytes = Uint8Array.from(atob(b64), (c) => c.charCodeAt(0));
				window.__paperwrenTestFile = new File([bytes], name);
			},
			{ b64, name: fixture.split("/").pop() ?? fixture },
		);
		await page.keyboard.press("Control+o");
	};

	test("documents open side by side, one on show, and close in turn", async ({
		page,
	}) => {
		await boot(page, {}, "?desktop&frame");
		await openFixture(page, "features/pictures.pdf");
		await expect(page.getByTestId("pdf-page-field")).toHaveValue("1", {
			timeout: 20_000,
		});
		// One document is just a document: no row of tabs.
		await expect(page.getByTestId("tab-strip")).toHaveCount(0);

		await openMore(page, "features/book.epub");
		const tabs = page.getByTestId("tab");
		await expect(tabs).toHaveText(["pictures.pdf", "book.epub"]);
		await expect(page.getByTestId("epub-scroll")).toBeVisible();
		await expect(page.getByTestId("pdf-scroll")).toBeHidden();
		// The window's buttons sit in the row of tabs.
		const strip = await page.getByTestId("tab-strip").boundingBox();
		const buttons = await page.getByTestId("window-controls").boundingBox();
		expect(Math.round(buttons?.y ?? -1)).toBe(Math.round(strip?.y ?? -2));

		await tabs.first().getByRole("tab").click();
		await expect(page.getByTestId("pdf-scroll")).toBeVisible();
		await page.keyboard.press("Control+Tab");
		await expect(page.getByTestId("epub-scroll")).toBeVisible();
		await page.keyboard.press("Control+1");
		await expect(page.getByTestId("pdf-scroll")).toBeVisible();

		// Home, with the tabs kept; a document already open is not opened twice.
		await page.getByTestId("tab-home").click();
		await expect(page.getByTestId("home")).toBeVisible();
		await expect(tabs).toHaveCount(2);
		await page
			.getByTestId("recent")
			.filter({ hasText: "book.epub" })
			.getByRole("button")
			.first()
			.click();
		await expect(tabs).toHaveCount(2);
		await expect(page.getByTestId("epub-scroll")).toBeVisible();

		// Closing shows the tab shown before it; the last one leaves Home.
		await page.keyboard.press("Control+w");
		await expect(tabs).toHaveCount(0);
		await expect(page.getByTestId("pdf-scroll")).toBeVisible();
		await page.getByTestId("viewer-back").click();
		await expect(page.getByTestId("home")).toBeVisible();
		await expect(page.getByTestId("tab-strip")).toHaveCount(0);
	});

	test("files opened one by one keep their own tab", async ({ page }) => {
		await boot(page, {}, "?desktop");
		await openFixture(page, "sample.pdf");
		await expect(page.getByTestId("pdf-page-field")).toHaveValue("1", {
			timeout: 20_000,
		});
		await openMore(page, "sample.docx");
		await openMore(page, "sample.txt");
		await expect(page.getByTestId("tab")).toHaveCount(3);
		await page.getByTestId("tab").nth(1).getByTestId("tab-close").click();
		await expect(page.getByTestId("tab")).toHaveText([
			"sample.pdf",
			"sample.txt",
		]);
	});

	test("mixed drops keep order and tabs move by key and drag", async ({
		page,
	}) => {
		await page.setViewportSize({ width: 1280, height: 800 });
		await boot(page, {}, "?desktop");
		await page.evaluate(() => {
			const data = new DataTransfer();
			data.items.add(new File(["First file"], "first.txt"));
			data.items.add(new File(["# Second file"], "second.md"));
			data.items.add(new File(["Last file"], "last.txt"));
			for (const type of ["dragenter", "dragover", "drop"]) {
				document.body.dispatchEvent(
					new DragEvent(type, {
						dataTransfer: data,
						bubbles: true,
						cancelable: true,
					}),
				);
			}
		});
		const tabs = page.getByTestId("tab");
		await expect(tabs).toHaveText(["first.txt", "second.md", "last.txt"]);
		const shown = page.getByTestId("text-scroll").filter({ visible: true });
		await expect(shown).toContainText("Last file");
		await page.keyboard.press("Control+Shift+PageUp");
		await expect(tabs).toHaveText(["first.txt", "last.txt", "second.md"]);
		const first = await tabs.first().boundingBox();
		const last = await tabs.last().boundingBox();
		if (!first || !last) throw new Error("Missing tab");
		const middle = first.y + first.height / 2;
		await page.mouse.move(first.x + first.width / 2, middle);
		await page.mouse.down();
		await page.mouse.move(last.x + last.width * 0.8, middle, {
			steps: 20,
		});
		await page.mouse.up();
		await expect(tabs).toHaveText(["last.txt", "second.md", "first.txt"]);
		await expect(shown).toContainText("First file");
	});
	test("a tab shown again is just as it was left: nothing drawn again, no entrance (#84)", async ({
		page,
	}) => {
		await boot(page, {}, "?desktop&frame");
		await openFixture(page, "features/margins.pdf");
		await expect(page.getByTestId("pdf-page-field")).toHaveValue("1", {
			timeout: 20_000,
		});
		const scroller = page.locator('[data-testid="pdf-scroll"]:visible');
		await scroller.evaluate((el) => {
			el.scrollTop = 900;
		});
		await page.waitForTimeout(600);
		const pageWidth = () =>
			page
				.locator('[data-testid="pdf-scroll"]:visible .page')
				.first()
				.evaluate((el) => el.getBoundingClientRect().width);
		const wide = await pageWidth();

		await openMore(page, "sample.pdf");
		const tabs = page.getByTestId("tab");
		await expect(tabs).toHaveText(["margins.pdf", "sample.pdf"]);
		await page.waitForTimeout(800);

		// From here on, count every page drawn again.
		await page.evaluate(() => {
			const w = window as unknown as { drawn: number };
			w.drawn = 0;
			new MutationObserver((list) => {
				for (const m of list)
					for (const n of m.addedNodes)
						if (
							n instanceof Element &&
							(n.nodeName === "CANVAS" || n.querySelector("canvas"))
						)
							w.drawn++;
			}).observe(document.body, { childList: true, subtree: true });
		});
		for (const at of [0, 1, 0]) {
			await tabs.nth(at).getByRole("tab").click();
			await page.waitForTimeout(400);
		}
		await expect(scroller).toHaveCount(1);
		// The first document: its place kept, nothing drawn again, and no
		// entrance played as if it had just been opened.
		expect(
			await scroller.evaluate((el) => Math.round(el.scrollTop)),
		).toBeGreaterThan(850);
		expect(
			await page.evaluate(() => (window as unknown as { drawn: number }).drawn),
		).toBe(0);
		const shown = page.locator('[data-testid="viewer"]:visible');
		await expect(shown).toHaveCount(1);
		expect(await shown.evaluate((el) => el.getAnimations().length)).toBe(0);
		// The one behind is out of reach, not out of the layout.
		const away = page.locator('[data-testid="viewer"][data-away]');
		await expect(away).toHaveCount(1);
		expect(await away.evaluate((el) => el.clientWidth)).toBeGreaterThan(0);

		// A window made narrower while a tab is behind: it fits again when
		// shown, not before.
		await tabs.nth(1).getByRole("tab").click();
		await page.setViewportSize({ width: 960, height: 800 });
		await page.waitForTimeout(400);
		await tabs.nth(0).getByRole("tab").click();
		await expect.poll(pageWidth).toBeLessThan(wide);
		expect(await pageWidth()).toBeLessThanOrEqual(960);
	});
	test("the active tab moves with taps and respects either end", async ({
		page,
	}) => {
		await boot(page, {}, "?desktop&frame");
		await openFixture(page, "sample.pdf");
		await expect(page.getByTestId("pdf-page-field")).toHaveValue("1", {
			timeout: 20_000,
		});
		await openMore(page, "sample.txt");
		const tabs = page.getByTestId("tab");
		await expect(tabs).toHaveText(["sample.pdf", "sample.txt"]);
		// By the count, and the menu of the tab on show from there.
		await expect(page.getByTestId("tab-actions")).toContainText("2");
		await page.getByTestId("tab-actions").click();
		await page.getByTestId("tab-list-menu").click();
		await expect(page.getByTestId("tab-move-right")).toBeDisabled();
		await page.getByTestId("tab-move-left").click();
		await expect(tabs).toHaveText(["sample.txt", "sample.pdf"]);
		await expect(page.getByTestId("toast")).toContainText("Tab 1 of 2");
		await tabs.first().getByRole("tab").press("Shift+F10");
		await expect(page.getByTestId("tab-move-left")).toBeDisabled();
		await page.getByTestId("tab-move-right").click();
		await expect(tabs).toHaveText(["sample.pdf", "sample.txt"]);
	});

	/** `count` text files dropped together, each in a tab of its own. */
	const dropMany = (page: Page, count: number) =>
		page.evaluate((count) => {
			const data = new DataTransfer();
			for (let i = 1; i <= count; i++)
				data.items.add(new File([`File ${i}`], `Report ${i}.txt`));
			for (const type of ["dragenter", "dragover", "drop"])
				document.body.dispatchEvent(
					new DragEvent(type, {
						dataTransfer: data,
						bubbles: true,
						cancelable: true,
					}),
				);
		}, count);
	const shownTab = (page: Page) =>
		page.getByTestId("tab-strip").locator('[role="tab"][aria-selected="true"]');

	test("open tabs are listed, found and closed by name (#167)", async ({
		page,
	}) => {
		await boot(page, {}, "?desktop&frame");
		await dropMany(page, 12);
		const tabs = page.getByTestId("tab");
		const rows = page.getByTestId("tab-row");
		await expect(tabs).toHaveCount(12);
		await page.keyboard.press("Control+Shift+a");
		await expect(rows).toHaveCount(12);
		await expect(
			page.getByTestId("tab-list").locator('[aria-current="true"]'),
		).toContainText("Report 12.txt");
		// Letters go to the search; Enter shows the first one found.
		await expect(page.getByTestId("tab-search")).toBeFocused();
		await page.keyboard.type("report 3");
		await expect(rows).toHaveCount(1);
		await page.keyboard.press("Enter");
		await expect(page.getByTestId("tab-list")).toHaveCount(0);
		await expect(shownTab(page)).toHaveAttribute("aria-label", "Report 3.txt");

		// Down to a tab, Delete closes it, and the list stays for the next.
		await page.getByTestId("tab-actions").click();
		await page.keyboard.press("ArrowDown");
		await page.keyboard.press("ArrowDown");
		await expect(rows.nth(1)).toBeFocused();
		await page.keyboard.press("Delete");
		await expect(tabs).toHaveCount(11);
		await expect(rows.nth(1)).toContainText("Report 3.txt");
		await expect(rows.nth(1)).toBeFocused();
		await page.getByTestId("tab-row-close").first().click();
		await expect(tabs).toHaveCount(10);
		// The one closed last comes back where it was.
		await expect(page.getByTestId("tab-list-reopen")).toContainText(
			"Report 1.txt",
		);
		await page.getByTestId("tab-list-reopen").click();
		await expect(shownTab(page)).toHaveAttribute("aria-label", "Report 1.txt");
		await expect(tabs.first()).toHaveText("Report 1.txt");
		await page.keyboard.press("Control+Shift+t");
		await expect(tabs.nth(1)).toHaveText("Report 2.txt");
		await expect(tabs).toHaveCount(12);
	});

	test("a closed document opens again where it was left", async ({ page }) => {
		await boot(page, {}, "?desktop&frame");
		await openFixture(page, "sample.pdf");
		const field = page.getByTestId("pdf-page-field");
		await expect(field).toHaveValue("1", { timeout: 20_000 });
		await field.fill("2");
		await field.press("Enter");
		await expect(field).toHaveValue("2");
		await page.waitForTimeout(600);
		await page.keyboard.press("Control+w");
		await expect(page.getByTestId("home")).toBeVisible();
		await page.keyboard.press("Control+Shift+t");
		await expect(field).toHaveValue("2", { timeout: 20_000 });
	});

	test("a tab held at the end of the row scrolls it, and lands there", async ({
		page,
	}) => {
		await boot(page, {}, "?desktop&frame");
		await dropMany(page, 14);
		const tabs = page.getByTestId("tab");
		await expect(tabs).toHaveCount(14);
		const row = page.getByTestId("tab-strip").getByRole("tablist");
		await expect
			.poll(() => row.evaluate((el) => el.scrollLeft))
			.toBeGreaterThan(0);
		const box = await row.boundingBox();
		const last = await tabs.last().boundingBox();
		if (!box || !last) throw new Error("no tabs");
		const y = last.y + last.height / 2;
		await page.mouse.move(last.x + last.width / 2, y);
		await page.mouse.down();
		await page.mouse.move(last.x, y, { steps: 4 });
		await page.mouse.move(box.x + 4, y, { steps: 8 });
		await expect.poll(() => row.evaluate((el) => el.scrollLeft)).toBe(0);
		await page.mouse.up();
		await expect(tabs.first()).toHaveText("Report 14.txt");
		// A middle click closes one, also in a row that could scroll.
		await tabs.nth(2).click({ button: "middle" });
		await expect(tabs).toHaveCount(13);
	});

	test("tabs drag into another order, move with keys, and have a menu (#79)", async ({
		page,
	}) => {
		await boot(page, {}, "?desktop&frame");
		await openFixture(page, "sample.pdf");
		await expect(page.getByTestId("pdf-page-field")).toHaveValue("1", {
			timeout: 20_000,
		});
		await openMore(page, "sample.docx");
		await openMore(page, "sample.txt");
		const tabs = page.getByTestId("tab");
		await expect(tabs).toHaveText(["sample.pdf", "sample.docx", "sample.txt"]);

		// Drag the first tab past the second: it lands after it, and is shown.
		const first = await tabs.nth(0).boundingBox();
		const second = await tabs.nth(1).boundingBox();
		if (!first || !second) throw new Error("no tabs");
		const y = first.y + first.height / 2;
		await page.mouse.move(first.x + 30, y);
		await page.mouse.down();
		await page.mouse.move(first.x + 60, y, { steps: 4 });
		await expect(page.getByTestId("tab-strip")).toHaveAttribute(
			"data-dragging",
			"",
		);
		await page.mouse.move(second.x + second.width - 10, y, { steps: 8 });
		// A second pointer lifted over the row does not finish the drag.
		await tabs.nth(1).dispatchEvent("pointerup", {
			pointerType: "touch",
			pointerId: 51,
		});
		await expect(page.getByTestId("tab-strip")).toHaveAttribute(
			"data-dragging",
			"",
		);
		await page.mouse.up();
		await expect(tabs).toHaveText(["sample.docx", "sample.pdf", "sample.txt"]);
		await expect(page.getByTestId("tab-strip")).not.toHaveAttribute(
			"data-dragging",
			"",
		);
		await expect(tabs.nth(1).getByRole("tab")).toHaveAttribute(
			"aria-selected",
			"true",
		);
		// A small slip of the mouse is a click, not a drag.
		const third = await tabs.nth(2).boundingBox();
		if (!third) throw new Error("no tab");
		await page.mouse.move(third.x + 30, y);
		await page.mouse.down();
		await page.mouse.move(third.x + 32, y);
		await page.mouse.up();
		await expect(tabs).toHaveText(["sample.docx", "sample.pdf", "sample.txt"]);
		await expect(tabs.nth(2).getByRole("tab")).toHaveAttribute(
			"aria-selected",
			"true",
		);

		// Ctrl+Shift+Page Up moves the tab on show one place back.
		await page.keyboard.press("Control+Shift+PageUp");
		await expect(tabs).toHaveText(["sample.docx", "sample.txt", "sample.pdf"]);
		await page.keyboard.press("Control+Shift+PageDown");
		await expect(tabs).toHaveText(["sample.docx", "sample.pdf", "sample.txt"]);

		// A right click: close the tabs after it, then the others.
		await tabs.nth(1).click({ button: "right" });
		await expect(page.getByTestId("tab-menu")).toBeVisible();
		await page.getByTestId("tab-menu-close-after").click();
		await expect(tabs).toHaveText(["sample.docx", "sample.pdf"]);
		await expect(tabs.nth(1).getByRole("tab")).toHaveAttribute(
			"aria-selected",
			"true",
		);
		await tabs.nth(1).click({ button: "right" });
		// Side by side, from the menu of a tab not on show.
		await expect(page.getByTestId("tab-menu-beside")).toHaveCount(0);
		await page.keyboard.press("Escape");
		await tabs.nth(0).click({ button: "right" });
		await page.getByTestId("tab-menu-beside").click();
		await expect(page.getByTestId("pane-left")).toBeVisible();
		await expect(page.getByTestId("pane-right")).toBeVisible();
		await tabs.nth(0).click({ button: "right" });
		await page.getByTestId("tab-menu-close-others").click();
		await expect(tabs).toHaveCount(0);
		await expect(page.getByTestId("tab-strip")).toHaveCount(0);
		await expect(page.locator('[data-testid="viewer"]:visible')).toHaveCount(1);
	});
});

test.describe("office details", () => {
	test("a deck and a document say who made them and when", async ({ page }) => {
		await boot(page);
		await openFixture(page, "sample.pptx");
		await page.getByTestId("file-more").click();
		await page.getByTestId("file-details-open").click();
		const details = page.getByTestId("file-details");
		await expect(details).toContainText("Last changed by");
		await expect(details).toContainText("Steve Canny");
		await expect(details).toContainText("2013");
		await page.keyboard.press("Escape");
		await page.getByTestId("viewer-back").click();

		await openFixture(page, "sample.odt");
		await page.getByTestId("file-more").click();
		await page.getByTestId("file-details-open").click();
		await expect(details).toContainText("Author");
		await expect(details).toContainText("python-docx");
	});
});

test.describe("markdown and JSON", () => {
	test("Markdown has its contents and its maths", async ({ page }) => {
		await boot(page);
		await openFixture(page, "features/notes.md");
		// KaTeX draws the maths: a line of it, and a block.
		await expect(page.locator("article .katex").first()).toBeVisible({
			timeout: 20_000,
		});
		await expect(page.locator("article .katex-display")).toHaveCount(1);
		await expect(page.locator("article .katex")).toHaveCount(2);
		// Prices are prose.
		await expect(page.locator("article")).toContainText("costs $5 or $10");
		await expect(page.locator("article .katex-error")).toHaveCount(0);

		await page.getByTestId("file-more").click();
		await page.getByTestId("doc-contents").click();
		await expect(page.getByTestId("heading")).toHaveText([
			"Notes",
			"Maths",
			"Data",
			"A small heading",
		]);
		await page.getByTestId("heading").nth(3).click();
		await expect(page.locator("article h3")).toBeInViewport();
	});

	test("Markdown contents sit in the side panel on a desktop", async ({
		page,
	}) => {
		await page.setViewportSize({ width: 1280, height: 800 });
		await boot(page, {}, "?desktop");
		await openFixture(page, "features/notes.md");
		await page.getByTestId("side-toggle").click();
		await expect(page.getByTestId("heading")).toHaveCount(4);
		await page.getByTestId("heading").nth(1).click();
		await expect(page.locator("article h2").first()).toBeInViewport();
	});

	test("JSON folds as a tree, and can be text again", async ({ page }) => {
		await boot(page);
		await openFixture(page, "features/data.json");
		const tree = page.getByTestId("json-tree");
		await expect(tree).toBeVisible();
		await expect(tree).toContainText("9007199254740993");
		await expect(tree).toContainText('"tags": [');
		// Deep branches start folded, saying what they hold.
		await expect(tree.getByText("found me")).toBeHidden();
		await expect(tree).toContainText("1 key");
		await tree.locator("summary", { hasText: '"deep"' }).click();
		await tree.locator("summary", { hasText: '"deeper"' }).click();
		await expect(tree.getByText("found me")).toBeVisible();

		await page.getByTestId("file-more").click();
		await page.getByTestId("tree-fold").click();
		await expect(tree.locator("details[open]")).toHaveCount(0);

		// Find unfolds what it looks through.
		await page.getByTestId("text-find").click();
		await page.getByTestId("find-input").fill("found");
		await expect(page.getByTestId("find-count")).toHaveText("1 of 1");
		await expect(tree.getByText("found me")).toBeVisible();
		await page.keyboard.press("Escape");

		await page.getByTestId("file-more").click();
		await page.getByTestId("text-tree").click();
		await expect(tree).toHaveCount(0);
		await expect(page.getByTestId("text-code")).toContainText('"found me"');
	});
});

test.describe("sheets", () => {
	/** The values down a column of the grid, top to bottom. */
	const column = (page: Page, c: number) =>
		page
			.locator(`[data-testid="sheet-grid"] [data-c="${c}"]`)
			.evaluateAll((cells) =>
				cells
					.map((el) => ({
						r: Number(el.getAttribute("data-r")),
						text: el.textContent ?? "",
					}))
					.sort((a, b) => a.r - b.r)
					.filter((cell, i, all) => i === 0 || cell.r !== all[i - 1].r)
					.map((cell) => cell.text),
			);
	const cell = (page: Page, r: number, c: number) =>
		page.locator(`[data-testid="sheet-grid"] [data-r="${r}"][data-c="${c}"]`);

	test("rows sort and filter for reading, and the file's gridlines are kept", async ({
		page,
	}) => {
		await boot(page);
		await openFixture(page, "features/birds.xlsx");
		await expect(page.getByTestId("sheet-grid")).toBeVisible({
			timeout: 20_000,
		});
		// The file turns its gridlines off.
		const borders = () =>
			cell(page, 1, 0).evaluate((el) => getComputedStyle(el).borderRightColor);
		expect(await borders()).toBe("rgba(0, 0, 0, 0)");

		// Sorting needs a column: until a cell is picked, it says so.
		await page.getByTestId("file-more").click();
		await expect(page.getByTestId("sheet-sort-up")).toBeDisabled();
		await page.keyboard.press("Escape");

		await cell(page, 1, 1).click();
		await page.getByTestId("file-more").click();
		await page.getByTestId("sheet-sort-down").click();
		await expect(page.getByTestId("sheet-arranged")).toContainText(
			"Sorted by column B",
		);
		expect(await column(page, 0)).toEqual([
			"Bird",
			"Owl",
			"Kite",
			"Wren",
			"robin",
			"Finch",
		]);
		// A cell keeps its own address.
		await cell(page, 1, 0).click();
		await expect(page.getByTestId("cell-detail")).toContainText("A5");

		await cell(page, 1, 2).click();
		await page.getByTestId("file-more").click();
		await page.getByTestId("sheet-filter").click();
		await page.getByTestId("sheet-filter-input").fill("lahore");
		await page.getByTestId("sheet-filter-input").press("Enter");
		await expect(page.getByTestId("sheet-arranged")).toContainText(
			"Showing 4 of 6 rows",
		);
		expect(await column(page, 0)).toEqual(["Bird", "Kite", "Wren", "Finch"]);

		// Find looks through the rows as shown.
		await page.getByTestId("sheet-find").click();
		await page.getByTestId("find-input").fill("owl");
		await expect(page.getByTestId("find-count")).toHaveText("No results");
		await page.keyboard.press("Escape");

		await page.getByTestId("sheet-arranged-clear").click();
		await expect(page.getByTestId("sheet-arranged")).toHaveCount(0);
		expect(await column(page, 0)).toEqual([
			"Bird",
			"Wren",
			"robin",
			"Finch",
			"Owl",
			"Kite",
		]);

		await page.getByTestId("file-more").click();
		await page.getByTestId("sheet-gridlines").click();
		expect(await borders()).not.toBe("rgba(0, 0, 0, 0)");
		// The file's conditional formatting: over 100 in light red, and a
		// white-to-green scale.
		await expect(cell(page, 4, 1)).toHaveCSS(
			"background-color",
			"rgb(255, 199, 206)",
		);
		await expect(cell(page, 5, 3)).toHaveCSS(
			"background-color",
			"rgb(99, 190, 123)",
		);
	});

	test("a CSV in another encoding can be read in it", async ({ page }) => {
		await boot(page);
		await openFixture(page, "features/towns.csv");
		await expect(page.getByTestId("sheet-grid")).toBeVisible({
			timeout: 20_000,
		});
		await page.getByTestId("file-more").click();
		await page.getByTestId("sheet-encoding").click();
		await page
			.getByRole("button", { name: "WINDOWS-1252", exact: true })
			.click();
		await expect(cell(page, 1, 0)).toHaveText("Zoë");
		await expect(cell(page, 1, 1)).toHaveText("Saint-Étienne");
	});
});

test.describe("reading font", () => {
	const face = (page: Page, selector: string) =>
		page
			.locator(selector)
			.first()
			.evaluate((el) => getComputedStyle(el).fontFamily);

	test("books and Markdown take the face picked; code keeps its own", async ({
		page,
	}) => {
		await boot(page, { settings_v2: { readingFont: "sans" } });
		await openFixture(page, "features/book.epub");
		await expect(page.locator('[id$="pw-c1"]')).toBeVisible({
			timeout: 20_000,
		});
		expect(await face(page, '[id$="pw-c1"] p')).toContain("Manrope");
		await page.getByTestId("viewer-back").click();

		await page.getByTestId("open-settings").click();
		await page.getByTestId("section-reading").click();
		await page.getByTestId("reading-font-serif").click();
		await page.getByTestId("settings-back").click();
		await openFixture(page, "features/notes.md");
		await expect(page.locator("article h1")).toBeVisible();
		expect(await face(page, "article p")).toContain("Georgia");
		expect(await face(page, "article pre code")).not.toContain("Georgia");
	});
});

test("the whole document is copied, not the pages that are drawn", async ({
	page,
	context,
}) => {
	await context.grantPermissions(["clipboard-read", "clipboard-write"]);
	await boot(page, {}, "?desktop");
	await openBytes(page, Buffer.from(longPdf(40), "latin1"), "long.pdf");
	await expect(
		page.locator('.page[data-page-number="1"] .textLayer span').first(),
	).toBeVisible({ timeout: 20_000 });
	const clipboard = () =>
		page.evaluate(() => navigator.clipboard.readText().catch(() => ""));
	const all = Array.from({ length: 40 }, (_, i) => `Long page ${i + 1}`);
	const lines = async () =>
		(await clipboard()).split(/\r?\n/).filter((line) => line.trim());

	await page.keyboard.press("Control+a");
	await page.keyboard.press("Control+c");
	await expect(page.getByTestId("toast")).toContainText("Copied", {
		timeout: 20_000,
	});
	expect(await lines()).toEqual(all);

	// The right-click menu too, on the same selection.
	await page.evaluate(() => navigator.clipboard.writeText("before"));
	await page
		.locator('.page[data-page-number="1"] .textLayer span')
		.first()
		.click({ button: "right" });
	await page
		.getByTestId("selection-menu")
		.getByTestId("selection-copy")
		.click();
	await expect.poll(lines, { timeout: 20_000 }).toEqual(all);
});

test("save a cropped copy matches the screen and leaves the opened file unchanged", async ({
	page,
}) => {
	// Use the browser's download fallback rather than the system share sheet.
	await page.addInitScript(() => {
		Object.defineProperty(navigator, "canShare", { value: undefined });
		Object.defineProperty(navigator, "share", { value: undefined });
	});
	await boot(page);
	await openFixture(page, "features/margins.pdf");
	await expect(page.getByTestId("pdf-page")).toHaveText("1 / 4", {
		timeout: 20_000,
	});
	await openPageView(page);
	await page.getByTestId("pdf-crop-hand").click();
	await expect(page.getByTestId("crop-handle-7")).toBeVisible({
		timeout: 20_000,
	});
	await page.getByTestId("crop-reset").click();
	await page.getByTestId("crop-scope-page").click();
	await page.getByTestId("crop-handle-7").focus();
	await page.keyboard.press("Shift+ArrowRight");
	await page.keyboard.press("Shift+ArrowRight");
	const shares = await page.getByTestId("crop-box").evaluate((el) => {
		const box = el.getBoundingClientRect();
		const stage = document
			.querySelector("[data-testid=crop-stage]")
			?.getBoundingClientRect();
		if (!stage) throw new Error("no crop stage");
		return [
			(box.left - stage.left) / stage.width,
			(box.top - stage.top) / stage.height,
			(box.right - stage.left) / stage.width,
			(box.bottom - stage.top) / stage.height,
		];
	});
	const original = readFileSync("fixtures/features/margins.pdf");
	const full = (await PDFDocument.load(original)).getPage(0).getCropBox();
	const download = page.waitForEvent("download");
	await page.getByTestId("crop-save").click();
	const saved = await download;
	expect(saved.suggestedFilename()).toBe("margins (cropped).pdf");
	const bytes = readFileSync(await saved.path());
	const copy = await PDFDocument.load(bytes);
	const box = copy.getPage(0).getCropBox();
	const expected = [
		full.x + shares[0] * full.width,
		full.y + (1 - shares[3]) * full.height,
		(shares[2] - shares[0]) * full.width,
		(shares[3] - shares[1]) * full.height,
	];
	for (const [i, value] of [box.x, box.y, box.width, box.height].entries())
		expect(Math.abs(value - expected[i])).toBeLessThan(1);
	expect(copy.getPage(1).getCropBox()).toEqual(
		(await PDFDocument.load(original)).getPage(1).getCropBox(),
	);
	await expect(page.getByTestId("crop-pages")).toHaveCount(0);
	await page.getByTestId("file-more").click();
	const unchanged = page.waitForEvent("download");
	await page.getByTestId("file-share").click();
	expect(readFileSync(await (await unchanged).path())).toEqual(original);
	await page.getByTestId("viewer-back").click();
	await page.evaluate(
		({ b64, name }) => {
			window.__paperwrenTestFile = new File(
				[Uint8Array.from(atob(b64), (c) => c.charCodeAt(0))],
				name,
			);
		},
		{ b64: bytes.toString("base64"), name: saved.suggestedFilename() },
	);
	await page.getByTestId("open-file").click();
	await expect(page.getByTestId("pdf-page")).toHaveText("1 / 4", {
		timeout: 20_000,
	});
	await expect
		.poll(async () =>
			page
				.locator(".pdfViewer .page")
				.first()
				.evaluate((el) => el.clientWidth / el.clientHeight),
		)
		.toBeCloseTo(box.width / box.height, 2);
});

// The old canvas may already intersect the viewport before the zoom.
async function zoomAndWait(page: Page, number: number, steps: number) {
	const sheet = page.locator(`.page[data-page-number="${number}"]`);
	const width = () => sheet.evaluate((el) => el.getBoundingClientRect().width);
	await expect(sheet).toBeInViewport();
	const before = await width();
	for (let i = 0; i < steps; i++) await page.getByTestId("pdf-zoom-in").click();
	await expect.poll(width).toBeGreaterThan(before);
	await expect(sheet.locator("canvas").first()).toBeInViewport();
}

test.describe("with reduced motion", () => {
	test.use({ contextOptions: { reducedMotion: "reduce" } });

	test("zooming stays on the page being read", async ({ page }) => {
		await boot(page);
		await page.evaluate((text) => {
			(window as unknown as { __paperwrenTestFile: File }).__paperwrenTestFile =
				new File([text], "long.pdf");
		}, longPdf(12));
		await page.getByTestId("open-file").first().click();
		const counter = page.getByTestId("pdf-page");
		await expect(counter).toHaveText("1 / 12", { timeout: 20_000 });
		await counter.click();
		await page.keyboard.type("7");
		await page.keyboard.press("Enter");
		await expect(counter).toHaveText("7 / 12");
		await zoomAndWait(page, 7, 4);
		await expect(counter).toHaveText("7 / 12");
	});
});
