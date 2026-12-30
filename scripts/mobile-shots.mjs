/**
 * Screenshot every screen on an emulated phone (touch, DPR 2).
 * Usage: node scripts/mobile-shots.mjs [baseUrl] [outDir]
 * Run npm ci and install Playwright's Chromium first.
 */
import { readFileSync } from "node:fs";
import { chromium, devices, expect } from "@playwright/test";

const base = process.argv[2] ?? "http://127.0.0.1:1420";
const out = process.argv[3] ?? "mobile-shots";
const browser = await chromium.launch({
	executablePath: process.env.PW_CHROMIUM || undefined,
});

async function run(theme) {
	const ctx = await browser.newContext({
		...devices["Pixel 7"],
		colorScheme: theme === "dark" ? "dark" : "light",
	});
	const page = await ctx.newPage();
	const errors = [];
	page.on("pageerror", (e) => errors.push(e.message));
	const checkTheme = (name) =>
		expect(page.locator("html")).toHaveAttribute("data-theme", name);
	const shot = async (n, expected = theme, prefix = theme) => {
		await checkTheme(expected);
		await page.evaluate(() => document.fonts.ready.then(() => true));
		await page.screenshot({
			path: `${out}/${prefix}-${n}.png`,
			animations: "disabled",
		});
	};
	await page.goto(base);
	// First run: the welcome.
	await page.waitForSelector("[data-testid=onboarding]");
	for (let i = 0; i < 3; i++) {
		const welcome = page.getByTestId("onboarding");
		await expect(welcome.getByRole("tab").nth(i)).toHaveAttribute(
			"aria-selected",
			"true",
		);
		await shot(`00-onboarding-${i + 1}`, `plain-${theme}`);
		if (i < 2) await page.getByTestId("onboarding-next").tap();
	}
	const picked = theme === "dark" ? "plain-dark" : "sepia";
	const choice = page.getByTestId(`theme-${picked}`);
	await choice.tap();
	await expect(choice).toHaveAttribute("aria-checked", "true");
	await shot("00-onboarding-3-picked", picked);
	await page.getByTestId(theme === "dark" ? "theme-dark" : "theme-light").tap();
	await page.getByTestId("onboarding-next").tap();
	await page.waitForSelector("[data-testid=onboarding]", { state: "detached" });
	await expect(page.getByTestId("empty-state")).toBeVisible();
	await shot("01-home-empty");
	const open = async (f, selector) => {
		const b64 = readFileSync(`fixtures/${f}`).toString("base64");
		await page.evaluate(
			({ b64, f }) => {
				window.__paperwrenTestFile = new File(
					[Uint8Array.from(atob(b64), (c) => c.charCodeAt(0))],
					f,
				);
			},
			{ b64, f },
		);
		await page.getByTestId("open-file").tap();
		await page.locator(selector).first().waitFor({ state: "visible" });
		await checkTheme(theme);
	};
	const shots = [
		["sample.pdf", "pdf", ".page canvas"],
		["report.docx", "docx", "section.docx"],
		["sample.xlsx", "xlsx", "[data-testid=sheet-grid] [data-r][data-c]"],
		["sample.pptx", "pptx", "[data-testid=slide]"],
		["sample.doc", "doc", "[data-testid=reflow-scroll] p"],
		["sample.txt", "txt", "[data-testid=text-scroll] pre"],
	];
	for (const [f, n, selector] of shots) {
		await open(f, selector);
		if (n === "pdf")
			await expect(page.getByTestId("viewer")).toContainText(
				"Paperwren test page 1 of 3",
				{ timeout: 20_000 },
			);
		if (n === "pptx")
			await expect(page.getByTestId("slide").first()).toContainText(
				"Quarterly Review",
			);
		await shot(`02-view-${n}`);
		if (n === "pdf") {
			await page.getByTestId("pdf-find").tap();
			await page.getByTestId("find-input").fill("test page");
			await expect(page.getByTestId("find-count")).toHaveText("1 of 3");
			await expect(page.getByTestId("find-next")).toBeEnabled();
			await shot("03-pdf-find");
			await page.getByRole("button", { name: "Close find" }).tap();
			await page.getByTestId("file-more").tap();
			await expect(page.getByTestId("file-menu")).toBeVisible();
			await shot("04-pdf-menu");
			await page.keyboard.press("Escape");
			await expect(page.getByTestId("file-menu")).toBeHidden();
		}
		await page.getByTestId("viewer-back").tap();
		await expect(page.getByTestId("viewer")).toBeHidden();
		await expect(page.getByTestId("recent").first()).toContainText(f);
	}
	await expect(page.getByTestId("recent").first()).toBeVisible();
	await shot("05-home-list");
	await page
		.getByRole("button", { name: /More actions/ })
		.first()
		.tap();
	await expect(page.getByTestId("menu-details")).toBeVisible();
	await shot("06-row-menu");
	await page.keyboard.press("Escape");
	await expect(page.getByTestId("menu-details")).toBeHidden();
	await page.getByTestId("open-settings").tap();
	await expect(page.getByTestId("settings")).toBeVisible();
	await shot("07-settings");
	await page.getByTestId("settings-back").tap();
	await open("not-a-document.zip", "[data-testid=open-error]");
	await expect(page.getByTestId("open-error")).toContainText(
		"Paperwren can't open this kind of file",
	);
	await shot("08-error");
	if (theme === "light") {
		await page.getByTestId("error-ok").tap();
		for (const t of ["light", "sepia", "plain-light", "plain-dark", "dark"]) {
			await page.getByTestId("open-settings").tap();
			const radio = page.getByTestId(`theme-${t}`);
			await radio.tap();
			await expect(radio).toHaveAttribute("aria-checked", "true");
			await page.getByTestId("settings-back").tap();
			await expect(page.getByTestId("settings")).toBeHidden();
			await expect(page.getByTestId("recent").first()).toBeVisible();
			await shot(t, t, "theme");
		}
	}
	expect(errors).toEqual([]);
	await ctx.close();
}
try {
	await run("light");
	await run("dark");
} finally {
	await browser.close();
}
