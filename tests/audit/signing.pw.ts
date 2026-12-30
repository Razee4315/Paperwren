import { readFileSync, writeFileSync } from "node:fs";
import { type Page, expect, test } from "@playwright/test";
import { boot } from "../e2e/helpers";

const languages = ["en", "zh", "hi", "es", "fr", "pt", "ru", "ar", "ur", "tr", "it"];
const themes = ["light", "sepia", "dark", "plain-light", "plain-dark"];

async function pick(page: Page, bytes: Buffer, control: string) {
	await page.evaluate((data) => {
		window.__paperwrenTestFile = new File(
			[Uint8Array.from(atob(data), (c) => c.charCodeAt(0))],
			"sample.pdf",
		);
	}, bytes.toString("base64"));
	await page.getByTestId(control).click();
}

async function capture(page: Page, name: string) {
	await page.evaluate(async () => {
		await document.fonts.ready;
	});
	// Save the evidence even if a removed selector reappears.
	await expect.soft(page.locator('[class*="penLabel"]')).toHaveCount(0);
	await page.screenshot({
		path: test.info().outputPath(`${name}.png`),
		fullPage: name === "print",
		animations: "disabled",
		caret: "hide",
	});
}

async function collectStyles(page: Page, phase: "signing" | "print") {
	const sheets = await page.coverage.stopCSSCoverage();
	return sheets.map(({ url, text, ranges }) => {
		const usedRule = (name: string) =>
			ranges.some(({ start, end }) => text.slice(start, end).includes(name));
		return {
			phase,
			url,
			bytes: Buffer.byteLength(text),
			used: ranges.reduce(
				(n, r) => n + Buffer.byteLength(text.slice(r.start, r.end)),
				0,
			),
			penWidths: usedRule("penWidths"),
			printPage: usedRule("#pw-print img.pw-page"),
			penLabel: text.includes("penLabel"),
		};
	});
}

// Every language on both layouts. Rotate the theme pairing so all five
// palettes are exercised on both layouts without a full Cartesian product.
for (const desktop of [false, true]) {
	for (const [i, language] of languages.entries()) {
		const layout = desktop ? "desktop" : "phone";
		const theme = themes[(i + Number(desktop)) % themes.length];
		test(`${layout} ${language} ${theme}`, async ({ page }) => {
			await page.setViewportSize(
				desktop ? { width: 1280, height: 800 } : { width: 390, height: 844 },
			);
			await page.emulateMedia({
				reducedMotion: i % 2 ? "reduce" : "no-preference",
			});
			await page.coverage.startCSSCoverage();
			await boot(
				page,
				{ settings_v2: { language, theme } },
				desktop ? "?desktop" : "",
			);
			const html = page.locator("html");
			await expect(html).toHaveAttribute("lang", language);
			await expect(html).toHaveAttribute(
				"dir",
				["ar", "ur"].includes(language) ? "rtl" : "ltr",
			);
			await expect(html).toHaveAttribute("data-theme", theme);
			await page.getByTestId("home-tool-sign").click();
			await pick(page, readFileSync("fixtures/features/form.pdf"), "tool-add");
			const editor = page.getByTestId("fill-sign");
			await editor.getByLabel("fullname").fill("Sample");
			await editor.getByLabel("fullname").blur();
			await editor.getByTestId("fill-sign-here").click();
			const pad = page.getByTestId("signature-pad");
			const pens = pad.locator('fieldset[role="toolbar"]');
			await expect(pens).toHaveAccessibleName(/\S/);
			const widths = pens.getByRole("button");
			await expect(widths).toHaveCount(3);
			await widths.last().click();
			await expect(widths.last()).toHaveAttribute("aria-pressed", "true");
			const canvas = page.getByTestId("signature-canvas");
			await expect(canvas).toBeInViewport();
			const box = await canvas.boundingBox();
			if (!box) throw new Error("Missing drawing surface");
			await page.mouse.move(box.x + box.width * 0.2, box.y + box.height * 0.6);
			await page.mouse.down();
			await page.mouse.move(box.x + box.width * 0.8, box.y + box.height * 0.4, {
				steps: 12,
			});
			await page.mouse.up();
			await expect(page.getByTestId("signature-done")).toBeEnabled();
			await capture(page, "drawing");
			await page.getByTestId("signature-done").click();
			await expect(editor.getByTestId("fill-item")).toHaveCount(1);
			await capture(page, "editing");
			await page.getByTestId("fill-save").click();
			await expect(page.getByTestId("fill-save-ask")).toBeVisible();
			await capture(page, "review");
			const download = page.waitForEvent("download");
			await page.getByTestId("fill-save-go").click();
			const output = readFileSync(await (await download).path());
			// Chromium drops rule usage for the old document on reload. Read
			// the signing styles while that document is still attached.
			const coverage = await collectStyles(page, "signing");

			if (desktop) {
				// Inspect the actual exported PDF, not the source fixture.
				await page.coverage.startCSSCoverage();
				await page.reload();
				await expect(page.getByTestId("home")).toBeVisible();
				await page.evaluate(() => {
					window.print = () => {
						document.documentElement.dataset.printRequested = "true";
					};
				});
				await pick(page, output, "open-file");
				await expect(page.getByTestId("pdf-page-field")).toHaveValue("1", {
					timeout: 20_000,
				});
				await expect(
					page.getByTestId("pdf-scroll").locator("canvas").first(),
				).toBeVisible({ timeout: 20_000 });
				await page.keyboard.press("Control+p");
				await expect(html).toHaveAttribute("data-print-requested", "true", {
					timeout: 30_000,
				});
				await page.emulateMedia({ media: "print" });
				// The form has a portrait page and a rotated annex.
				const images = page.locator("#pw-print img.pw-page");
				await expect(images).toHaveCount(2);
				for (const image of await images.all()) {
					await expect(image).toBeVisible();
					await image.evaluate((el: HTMLImageElement) => el.decode());
				}
				await capture(page, "print");
				coverage.push(...(await collectStyles(page, "print")));
				await page.evaluate(() => window.dispatchEvent(new Event("afterprint")));
				await expect(page.locator("#pw-print img")).toHaveCount(0);
			}

			writeFileSync(
				test.info().outputPath("css.json"),
				JSON.stringify({ layout, language, theme, coverage }, null, 2),
			);
			// Each document must have used its own rules.
			expect(
				coverage.some((sheet) => sheet.phase === "signing" && sheet.penWidths),
			).toBe(true);
			if (desktop) {
				expect(
					coverage.some((sheet) => sheet.phase === "print" && sheet.printPage),
				).toBe(true);
			}
			expect(coverage.some((sheet) => sheet.penLabel)).toBe(false);
		});
	}
}
