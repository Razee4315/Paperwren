import { type Page, expect, test } from "@playwright/test";
import { boot, longPdf, openFixture } from "./helpers";

/** A touch screen with room for a panel beside the page
 * (src/lib/sideRoom.ts): a tablet held sideways. */
const SIDEWAYS = { width: 1200, height: 800 };
const UPRIGHT = { width: 800, height: 1200 };

test.use({ viewport: SIDEWAYS, hasTouch: true });

async function openLong(page: Page) {
	await page.evaluate((text) => {
		window.__paperwrenTestFile = new File([text], "long.pdf");
	}, longPdf(30));
	await page.getByTestId("open-file").click();
	await expect(page.getByTestId("pdf-scroll")).toBeVisible({
		timeout: 20_000,
	});
	await expect(page.getByTestId("pdf-page")).toContainText("/ 30", {
		timeout: 20_000,
	});
}
const boxOf = async (page: Page, id: string) => {
	const box = await page.getByTestId(id).boundingBox();
	if (!box) throw new Error(`${id} is not on the screen`);
	return box;
};
const back = (page: Page) =>
	page.evaluate(() => window.__paperwrenHandleBack?.());

test("a tablet held sideways keeps a panel open beside the page", async ({
	page,
}) => {
	await boot(page);
	await openLong(page);
	await expect(page.getByTestId("side-panel")).toHaveCount(0);
	await page.getByTestId("side-toggle").tap();
	const panel = await boxOf(page, "side-panel");
	const paper = await boxOf(page, "pdf-scroll");
	expect(paper.x).toBeGreaterThanOrEqual(panel.x + panel.width - 1);
	expect(paper.width).toBeGreaterThan(640);
	// A finger's sizes, in one row.
	const tabs = await page
		.getByTestId("side-panel")
		.getByRole("tab")
		.evaluateAll((all) => all.map((el) => el.getBoundingClientRect()));
	expect(tabs).toHaveLength(5);
	for (const tab of tabs) {
		expect(Math.min(tab.width, tab.height)).toBeGreaterThanOrEqual(44);
		expect(tab.top).toBe(tabs[0].top);
	}
	await page
		.getByTestId("pdf-thumbs")
		.getByRole("button", { name: "Page 3", exact: true })
		.tap();
	const field = page.getByTestId("pdf-page-field");
	await expect(field).toHaveValue("3");
	await field.fill("12");
	await field.press("Enter");
	await expect(field).toHaveValue("12");
	// It is no layer over the page: it stays, and Back leaves the document.
	await expect(page.getByTestId("side-panel")).toBeVisible();
	await back(page);
	await expect(page.getByTestId("viewer")).toHaveCount(0);
});

test("the file menu hangs at its button, and its lists open the panel", async ({
	page,
}) => {
	await boot(page);
	await openLong(page);
	await page.getByTestId("file-more").tap();
	const button = await boxOf(page, "file-more");
	const menu = await boxOf(page, "file-menu");
	expect(menu.x).toBeGreaterThan(SIDEWAYS.width / 2);
	expect(Math.abs(menu.y - (button.y + button.height))).toBeLessThan(12);
	// The next menu takes the same place, not the middle of the page.
	await page.getByTestId("pdf-page-view").tap();
	const view = await boxOf(page, "page-view-menu");
	expect(view.y).toBeCloseTo(menu.y, 0);
	expect(view.x + view.width).toBeCloseTo(menu.x + menu.width, 0);
	await back(page);
	await expect(page.getByTestId("page-view-menu")).toHaveCount(0);
	for (const [item, tab] of [
		["pdf-pages", "side-tab-pages"],
		["pdf-highlights", "side-tab-highlights"],
		["bookmarks", "side-tab-bookmarks"],
	]) {
		await page.getByTestId("file-more").tap();
		await page.getByTestId(item).tap();
		await expect(page.getByRole("dialog")).toHaveCount(0);
		await expect(page.getByTestId(tab)).toHaveAttribute(
			"aria-selected",
			"true",
		);
	}
});

test("turned upright the panel closes, and turned back nothing is lost", async ({
	page,
}) => {
	await boot(page);
	await openLong(page);
	await page.getByTestId("side-toggle").tap();
	await page
		.getByTestId("pdf-thumbs")
		.getByRole("button", { name: "Page 9", exact: true })
		.tap();
	await expect(page.getByTestId("pdf-page-field")).toHaveValue("9");
	await page.getByTestId("side-tab-highlights").tap();
	const note = page.getByTestId("doc-note");
	await note.fill("Ask about the deposit");
	// The on-screen keyboard: less height, as wide as before.
	await note.focus();
	await page.setViewportSize({ width: SIDEWAYS.width, height: 420 });
	await expect(note).toBeFocused();
	await page.setViewportSize(SIDEWAYS);
	await expect(note).toHaveValue("Ask about the deposit");

	await page.setViewportSize(UPRIGHT);
	await expect(page.getByTestId("side-panel")).toHaveCount(0);
	await expect(page.getByTestId("side-toggle")).toHaveCount(0);
	await expect(page.getByTestId("pdf-page")).toHaveText("9 / 30");
	// Upright the lists are sheets, as on a phone.
	await page.getByTestId("file-more").tap();
	await page.getByTestId("pdf-pages").tap();
	await expect(page.getByRole("dialog")).toBeVisible();
	await back(page);
	await expect(page.getByRole("dialog")).toHaveCount(0);

	await page.setViewportSize(SIDEWAYS);
	await expect(note).toHaveValue("Ask about the deposit");
	await expect(page.getByTestId("pdf-page-field")).toHaveValue("9");
});

test("a menu open while a tablet is turned stays open", async ({ page }) => {
	await boot(page);
	await openLong(page);
	await page.getByTestId("file-more").tap();
	await expect(page.getByTestId("file-menu")).toBeVisible();
	await page.setViewportSize(UPRIGHT);
	const menu = await boxOf(page, "file-menu");
	expect(menu.x).toBeGreaterThanOrEqual(0);
	expect(menu.x + menu.width).toBeLessThanOrEqual(UPRIGHT.width);
	await back(page);
	await expect(page.getByTestId("file-menu")).toHaveCount(0);
	await expect(page.getByTestId("viewer")).toHaveCount(1);
});

test("a message with an action clears a tall menu on a tablet", async ({
	page,
}) => {
	await page.setViewportSize({ width: 968, height: 614 });
	await boot(page, { settings_v2: { language: "ar" } });
	await page.evaluate(() => {
		const root = document.documentElement.style;
		root.setProperty("--native-inset-top", "22px");
		root.setProperty("--native-inset-left", "28px");
	});
	await openLong(page);
	await page.getByTestId("file-more").tap();
	await page.getByTestId("bookmark-add").tap();
	await expect(page.getByTestId("toast")).toBeVisible();
	await page.getByTestId("file-more").tap();
	const menu = await boxOf(page, "file-menu");
	const message = await boxOf(page, "toast");
	expect(menu.x).toBeGreaterThanOrEqual(28);
	expect(menu.y).toBeGreaterThanOrEqual(22);
	expect(message.x).toBeGreaterThanOrEqual(menu.x + menu.width);
});

test("a large phone held sideways has no panel", async ({ page }) => {
	await page.setViewportSize({ width: 1000, height: 460 });
	await boot(page, { settings_v2: { sidePanel: true } });
	await openLong(page);
	await expect(page.getByTestId("side-panel")).toHaveCount(0);
	await expect(page.getByTestId("side-toggle")).toHaveCount(0);
	await page.getByTestId("file-more").tap();
	// A sheet at the foot, not a menu.
	const sheet = await boxOf(page, "file-menu");
	expect(sheet.y + sheet.height).toBeGreaterThanOrEqual(459);
});

test("the panel lists a Word file's headings and a deck's slides", async ({
	page,
}) => {
	await boot(page);
	await openFixture(page, "report.docx");
	await expect(page.getByTestId("doc-scale")).toBeVisible({ timeout: 20_000 });
	await page.getByTestId("side-toggle").tap();
	await expect(page.getByTestId("side-tab-contents")).toHaveAttribute(
		"aria-selected",
		"true",
	);
	// Opened at the top, the notice over the first page is still there.
	await page.waitForTimeout(600);
	expect(
		await page.getByTestId("doc-scroll").evaluate((el) => el.scrollTop),
	).toBe(0);
	await page.getByTestId("viewer-back").tap();

	// It stays open for the next document.
	await openFixture(page, "sample.pptx");
	await expect(page.getByTestId("slides-scale")).toBeVisible({
		timeout: 20_000,
	});
	await page.getByTestId("slide-thumb").nth(1).tap();
	await expect(page.locator("[data-page-field]")).toHaveValue("2");
});
