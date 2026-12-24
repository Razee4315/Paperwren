import { type Page, expect, test } from "@playwright/test";
import { boot, openFixture } from "./helpers";

/**
 * Every main screen in three shapes, looked at for what goes wrong
 * unnoticed: an error in the console, a page wider than its window, a
 * button with no name. Each is photographed into the test results, so a
 * change can be looked over without building the app.
 */

const LOOKS = [
	{ name: "phone", query: "", width: 360, height: 740, settings: {} },
	{
		name: "small-dark-ar",
		query: "",
		width: 320,
		height: 568,
		settings: { language: "ar", theme: "dark" },
	},
	{
		name: "desktop",
		query: "?desktop",
		width: 1100,
		height: 720,
		settings: {},
	},
];

const DOCUMENTS = [
	["sample.pdf", "pdf-scale"],
	["sample.docx", "doc-scale"],
	["sample.pptx", "slides-scale"],
	["sample.xlsx", ""],
	["sample.csv", ""],
	["sample.txt", ""],
	["sample.png", "image-scale"],
	["features/data.json", ""],
	["features/book.epub", ""],
	["features/comic.cbz", ""],
	["contacts-40.vcf", ""],
	["corrupt.pdf", ""],
	["archive.xyz", ""],
];

/** What is wrong with the screen as it stands. */
const faults = (page: Page) =>
	page.evaluate(() => {
		const out: string[] = [];
		const wide = document.documentElement.scrollWidth - innerWidth;
		if (wide > 1) out.push(`${wide}px wider than the window`);
		for (const el of document.querySelectorAll<HTMLElement>(
			"button, a[href], input:not([type=hidden]), select, textarea, [role=button]",
		)) {
			if (
				!el.getClientRects().length ||
				el.closest("[inert], [aria-hidden=true]")
			)
				continue;
			const labels = (el as HTMLInputElement).labels;
			const name =
				el.getAttribute("aria-label") ||
				el.getAttribute("aria-labelledby") ||
				el.getAttribute("title") ||
				el.getAttribute("placeholder") ||
				el.textContent?.trim() ||
				el.querySelector("img[alt]:not([alt=''])") ||
				labels?.length;
			if (!name) out.push(`no name: ${el.outerHTML.slice(0, 160)}`);
		}
		return out;
	});

for (const look of LOOKS) {
	test.describe(`screens, ${look.name}`, () => {
		test.use({ viewport: { width: look.width, height: look.height } });

		const start = async (page: Page) => {
			const errors: string[] = [];
			page.on("console", (m) => {
				if (m.type() === "error") errors.push(m.text());
			});
			page.on("pageerror", (e) => errors.push(String(e)));
			await boot(page, { settings_v2: look.settings }, look.query);
			return errors;
		};
		const check = async (page: Page, name: string) => {
			// Entrances end, and pictures are drawn, before the photograph.
			await page.waitForTimeout(700);
			await page.screenshot({
				path: test.info().outputPath(`${look.name}-${name}.png`),
			});
			expect.soft(await faults(page), name).toEqual([]);
		};

		test("Home, Settings, Notes and the tools", async ({ page }) => {
			const errors = await start(page);
			await check(page, "home-empty");
			await page.getByTestId("open-settings").first().click();
			await expect(page.getByTestId("settings")).toBeVisible();
			await check(page, "settings");
			await page.getByTestId("settings-back").click();
			await page.getByTestId("open-tools").first().click();
			await expect(page.getByTestId("tools")).toBeVisible();
			await check(page, "tools");
			await page.getByTestId("tools-back").click();
			await page.getByTestId("home-notes").first().click();
			await expect(page.getByTestId("notes")).toBeVisible();
			await check(page, "notes-empty");
			expect(errors).toEqual([]);
		});

		for (const [file, ready] of DOCUMENTS) {
			const name = file.replace(/^.*\//, "");
			test(`opens ${name}`, async ({ page }) => {
				const errors = await start(page);
				await openFixture(page, file);
				await expect(page.getByTestId("viewer")).toBeVisible({
					timeout: 20_000,
				});
				if (ready)
					await expect(page.getByTestId(ready)).toBeVisible({
						timeout: 20_000,
					});
				else await page.waitForTimeout(1500);
				await check(page, name);
				expect(errors).toEqual([]);
			});
		}
	});
}

test("in Arabic, a contact's number is under its label and a size reads in order", async ({
	page,
}) => {
	await boot(page, { settings_v2: { language: "ar" } });
	await openFixture(page, "contacts-40.vcf");
	const field = page
		.getByTestId("contact-card")
		.first()
		.getByRole("button")
		.filter({ hasText: "+92 300 1234567" });
	await expect(field).toBeVisible();
	// The words' own edges, not those of the boxes around them.
	const ends = await field.evaluate((el) =>
		[...el.querySelectorAll(":scope > span")].map((span) => {
			const range = document.createRange();
			range.selectNodeContents(span);
			return Math.round(range.getBoundingClientRect().right);
		}),
	);
	expect(Math.abs(ends[0] - ends[1])).toBeLessThanOrEqual(2);
	await page.getByTestId("viewer-back").click();
	await openFixture(page, "sample.png");
	// 320 wide and 200 high: the width is on the left, as in the file.
	const left = await page.getByTestId("image-size").evaluate((el) => {
		const node = document
			.createTreeWalker(el, NodeFilter.SHOW_TEXT)
			.nextNode() as Text;
		return ["320", "200"].map((n) => {
			const range = document.createRange();
			const at = node.data.indexOf(n);
			range.setStart(node, at);
			range.setEnd(node, at + n.length);
			return range.getBoundingClientRect().left;
		});
	});
	expect(left[0]).toBeLessThan(left[1]);
});
