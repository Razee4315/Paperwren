import { type Page, expect, test } from "@playwright/test";
import { boot } from "./helpers";

async function openScan(page: Page) {
	await page.emulateMedia({ reducedMotion: "reduce" });
	await boot(page, {}, "?touch");
	await page.getByTestId("open-tools").click();
	await page.getByTestId("tool-scan").click();
	await expect(page.getByTestId("scan-photos")).toBeVisible();
}

const ready = (page: Page) =>
	page.getByTestId("scan-page").locator('[data-state="ready"]');

/** A simulated interruption must wait for the IndexedDB commit, not just
 * the thumbnail. The two originals have different shapes. */
async function makeScan(page: Page) {
	await openScan(page);
	const images = await page.evaluate(() =>
		[240, 280].map((width) => {
			const canvas = document.createElement("canvas");
			canvas.width = width;
			canvas.height = 360;
			const ctx = canvas.getContext("2d");
			if (!ctx) throw new Error("No canvas");
			ctx.fillStyle = "white";
			ctx.fillRect(0, 0, width, 360);
			ctx.fillStyle = "blue";
			ctx.fillRect(60, 100, 70, 80);
			return canvas.toDataURL().split(",")[1];
		}),
	);
	await page.getByTestId("scan-photos-input").setInputFiles(
		images.map((image, index) => ({
			name: `page-${index}.png`,
			mimeType: "image/png",
			buffer: Buffer.from(image, "base64"),
		})),
	);
	await expect(ready(page)).toHaveCount(2, { timeout: 30000 });
	await expect.poll(() => draft(page)).toMatchObject({ photos: 2 });
}

function draft(page: Page, change?: "lose" | "expire") {
	return page.evaluate(
		(action) =>
			new Promise<{
				photos: number;
				paper?: string;
				look?: string;
				turn?: number;
			}>((done, fail) => {
				const opening = indexedDB.open("paperwren-scan");
				opening.onerror = () => fail(opening.error);
				opening.onsuccess = () => {
					const tx = opening.result.transaction(
						["scans", "photos"],
						action ? "readwrite" : "readonly",
					);
					const scans = tx.objectStore("scans");
					const photos = tx.objectStore("photos");
					const count = photos.count();
					const records = scans.getAll();
					records.onsuccess = () => {
						const [scan] = records.result;
						if (action === "lose")
							photos.delete(`${scan.id}/${scan.pages[0].key}`);
						if (action === "expire")
							scans.put({ ...scan, touched: Date.now() - 3600001 });
					};
					tx.onabort = () => fail(tx.error);
					tx.oncomplete = () => {
						opening.result.close();
						const [scan] = records.result;
						const first = scan?.pages[0];
						done({
							photos: count.result,
							paper: scan?.paper,
							look: first?.look,
							turn: first?.quarters,
						});
					};
				};
			}),
		change,
	);
}

test("an interrupted scan retains page order, crop, turn, look and paper", async ({
	page,
}) => {
	await makeScan(page);
	await page.getByRole("button", { name: "Move earlier" }).last().click();
	await ready(page).first().click();
	await page.getByTestId("scan-whole").click();
	await page.getByTestId("scan-edge-0").press("Shift+ArrowDown");
	const outline = page.getByTestId("scan-corners").locator("polygon");
	const points = await outline.getAttribute("points");
	expect(points).toContain("280,360");
	await page.getByTestId("scan-next").click();
	await page.getByTestId("scan-turn-right").click();
	await page.getByTestId("scan-look-gray").click();
	await page.getByTestId("scan-done").click();
	await expect(ready(page)).toHaveCount(2);
	await page.getByTestId("scan-paper-letter").click();
	await expect
		.poll(() => draft(page))
		.toEqual({ photos: 2, paper: "letter", look: "gray", turn: 1 });
	await openScan(page);
	await page.getByTestId("scan-kept-go").click();
	await expect(ready(page)).toHaveCount(2, { timeout: 30000 });
	await expect(page.getByTestId("scan-paper-letter")).toHaveAttribute(
		"aria-checked",
		"true",
	);
	await ready(page).first().click();
	await expect(outline).toHaveAttribute("points", points ?? "");
	await page.getByTestId("scan-next").click();
	await expect(page.getByTestId("scan-look-gray")).toHaveAttribute(
		"aria-pressed",
		"true",
	);
	await expect
		.poll(() =>
			page.getByTestId("scan-preview").evaluate((el) => {
				const image = el as HTMLCanvasElement;
				return image.width > image.height;
			}),
		)
		.toBe(true);
});

test("a missing original does not prevent recovery of the remaining page", async ({
	page,
}) => {
	await makeScan(page);
	await page.reload();
	await draft(page, "lose");
	await openScan(page);
	await expect(page.getByTestId("scan-kept")).toContainText("1 page");
	await page.getByTestId("scan-kept-go").click();
	await expect(ready(page)).toHaveCount(1, { timeout: 30000 });
	await expect.poll(() => draft(page)).toMatchObject({ photos: 1 });
});

test("a second window cannot adopt an offered draft and expired originals are removed", async ({
	page,
	context,
}) => {
	await makeScan(page);
	await openScan(page);
	await expect(page.getByTestId("scan-kept")).toBeVisible();
	const other = await context.newPage();
	await openScan(other);
	// Verify that Continue really owns the reservation, even if the second
	// window has not yet finished looking through its IndexedDB records.
	const reserved = await other.evaluate(async () => {
		const { held } = await navigator.locks.query();
		const name = held?.find((lock) =>
			lock.name?.startsWith("paperwren-scan-"),
		)?.name;
		if (!name) return false;
		return navigator.locks.request(
			name,
			{ ifAvailable: true },
			(lock) => !lock,
		);
	});
	expect(reserved).toBe(true);
	await expect(other.getByTestId("scan-kept")).toHaveCount(0);
	await other.close();
	await page.reload();
	await draft(page, "expire");
	await openScan(page);
	await expect.poll(() => draft(page)).toMatchObject({ photos: 0 });
	await expect(page.getByTestId("scan-kept")).toHaveCount(0);
});
