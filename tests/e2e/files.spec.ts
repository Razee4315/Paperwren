import {
	copyFileSync,
	mkdirSync,
	mkdtempSync,
	readFileSync,
	writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { type Page, expect, test } from "@playwright/test";
import { boot, longPdf, openFixture } from "./helpers";

// ---------- the file menu ----------

test("the file menu shows details and saves a copy", async ({ page }) => {
	await boot(page);
	await openFixture(page, "sample.xlsx");
	await expect(page.getByTestId("sheet-grid")).toBeVisible({ timeout: 20_000 });
	await page.getByTestId("file-more").click();
	const menu = page.getByTestId("file-menu");
	await expect(menu).toContainText("sample.xlsx");
	// A browser cannot open another app or show a folder: not offered.
	await expect(page.getByTestId("file-open-with")).toHaveCount(0);
	await expect(page.getByTestId("file-reveal")).toHaveCount(0);
	await expect(page.getByTestId("file-print")).toBeVisible();

	await page.getByTestId("file-details-open").click();
	const details = page.getByTestId("file-details");
	await expect(details).toContainText("sample.xlsx");
	await expect(details).toContainText("XLSX · Sheets");
	await expect(details).toContainText("KB");
	await expect(details).toContainText("This browser");
	await details.getByRole("button", { name: "Done" }).click();
	await expect(details).toHaveCount(0);

	// With no share sheet in this browser, sharing is "Save a copy".
	await page.getByTestId("file-more").click();
	const share = page.getByTestId("file-share");
	await expect(share).toHaveText("Save a copy");
	const [download] = await Promise.all([
		page.waitForEvent("download"),
		share.click(),
	]);
	expect(download.suggestedFilename()).toBe("sample.xlsx");
	await expect(menu).toHaveCount(0);
});

test("a recent's menu shows when it was last opened", async ({ page }) => {
	await boot(page);
	await openFixture(page, "sample.txt");
	await expect(page.getByTestId("viewer")).toContainText("quick brown fox");
	await page.getByTestId("viewer-back").click();
	await page
		.getByRole("button", { name: "More actions for sample.txt" })
		.click();
	await expect(page.getByTestId("menu-share")).toHaveText("Save a copy");
	await page.getByTestId("menu-details").click();
	const details = page.getByTestId("file-details");
	await expect(details).toContainText("TXT · Text");
	await expect(details).toContainText("Last opened");
	await expect(details).toContainText(String(new Date().getFullYear()));
});

// ---------- printing ----------

/** Hold the print dialog open: the paper layout stays in the page
 * until the test "closes" it. */
async function holdPrint(page: Page) {
	await page.addInitScript(() => {
		window.print = () => {
			(window as unknown as { __printing: boolean }).__printing = true;
		};
	});
}
async function startPrint(page: Page) {
	await page.getByTestId("file-more").click();
	await page.getByTestId("file-print").click();
	await page.waitForFunction(
		() => (window as unknown as { __printing?: boolean }).__printing,
		null,
		{ timeout: 30_000 },
	);
	await page.emulateMedia({ media: "print" });
}
async function endPrint(page: Page) {
	await page.emulateMedia({ media: "screen" });
	await page.evaluate(() => window.dispatchEvent(new Event("afterprint")));
	await expect(page.locator("#pw-print > *")).toHaveCount(0);
}

async function waitForDocument(page: Page, file: string) {
	const selectors: Record<string, string> = {
		xlsx: '[data-testid="sheet-grid"] [data-r][data-c]',
		docx: '[data-testid="doc-scroll"] section.docx',
		pdf: '[data-page-number="1"] canvas',
		pptx: '[data-testid="slide"]',
		txt: '[data-testid="text-scroll"] pre',
		doc: '[data-testid="reflow-scroll"] p',
		png: '[data-testid="image-size"]',
		cbz: '[data-testid="picture-page"]',
	};
	const selector = selectors[file.split(".").pop() ?? ""];
	await expect(page.locator(selector).first()).toBeVisible({ timeout: 20_000 });
}

const PRINTS: Array<[string, string, number, string]> = [
	// (Its chart lies beside the table, which makes it too wide for one
	// page: laid out for paper either way round, and one of them shows.)
	["viewer-regressions/grid.xlsx", "table:visible tbody tr", 64, "Region 60"],
	["viewer-regressions/multipage.docx", "section.docx", 3, "the last page"],
	["sample.pdf", "img.pw-page", 3, ""],
	["viewer-regressions/effects.pptx", '[data-testid="slide"]', 3, "Build"],
	["sample.txt", "pre", 1, "quick brown fox"],
	["sample.doc", "p", 1, "quick brown fox"],
	["sample.png", "img.pw-page", 1, ""],
];

for (const [file, unit, count, text] of PRINTS) {
	test(`printing ${file} lays the whole document out for paper`, async ({
		page,
	}) => {
		await holdPrint(page);
		await boot(page);
		await openFixture(page, file);
		await expect(page.getByTestId("viewer")).toBeVisible({ timeout: 20_000 });
		await expect(page.getByTestId("file-more")).toBeVisible();
		// Wait for the document itself, not only its frame.
		await waitForDocument(page, file);
		await startPrint(page);
		const paper = page.locator("#pw-print");
		// Only the paper layout shows; the app is hidden.
		await expect(paper).toBeVisible();
		await expect(page.getByTestId("viewer")).toBeHidden();
		await expect(page.getByTestId("home")).toBeHidden();
		const units = paper.locator(unit);
		if (count > 1) await expect(units).toHaveCount(count);
		else expect(await units.count()).toBeGreaterThanOrEqual(1);
		if (text) await expect(paper).toContainText(text);
		// Nothing is wider than the sheet of paper.
		const width = await paper.evaluate((el) => el.scrollWidth);
		expect(width).toBeLessThanOrEqual(
			(page.viewportSize()?.width ?? 0) > 800
				? (page.viewportSize()?.width ?? 0)
				: 800,
		);
		await endPrint(page);
		await expect(page.getByTestId("viewer")).toBeVisible();
	});
}

/** An A4 page is taller than Letter, and either is taller than a sheet
 * on its side: the strip with the footer took a sheet of its own (#136). */
for (const [file, sheets] of [
	["a4.pdf", 3],
	["viewer-regressions/multipage.docx", 3],
	["report.docx", 1],
	["features/comic.cbz", 3],
] as const) {
	test(`${file} prints one sheet a page on any paper`, async ({ page }) => {
		await holdPrint(page);
		// Each PDF made here ends a print job, as the dialog would.
		await page.addInitScript(() =>
			window.addEventListener(
				"afterprint",
				(e) => {
					if (e.isTrusted) e.stopImmediatePropagation();
				},
				true,
			),
		);
		await boot(page);
		if (file === "a4.pdf")
			await page.evaluate((text) => {
				window.__paperwrenTestFile = new File([text], "a4.pdf");
			}, longPdf(3));
		if (file === "a4.pdf") await page.getByTestId("open-file").click();
		else await openFixture(page, file);
		await expect(page.getByTestId("file-more")).toBeVisible({
			timeout: 20_000,
		});
		await waitForDocument(page, file);
		await startPrint(page);
		for (const format of ["A4", "Letter"])
			for (const landscape of [false, true]) {
				const pdf = await page.pdf({ format, landscape });
				const made = pdf.toString("latin1").match(/\/Type\s*\/Page\b(?!s)/g);
				expect(
					made?.length,
					`${format}${landscape ? ", on its side" : ""}`,
				).toBe(sheets);
			}
		await endPrint(page);
	});
}

// ---------- pictures ----------

test("a picture opens, zooms and is filed under Pictures", async ({ page }) => {
	await boot(page);
	await openFixture(page, "sample.png");
	await expect(page.getByTestId("image-size")).toHaveText("320 × 200", {
		timeout: 20_000,
	});
	const picture = page.getByTestId("image");
	// Fitted, never blown up past its own pixels.
	await expect.poll(async () => (await picture.boundingBox())?.width).toBe(320);
	const scale = page.getByTestId("image-scale");
	await expect(scale).toHaveText("Fit");
	await page.getByTestId("image-zoom-in").click();
	await expect(scale).toHaveText("125%");
	await expect.poll(async () => (await picture.boundingBox())?.width).toBe(400);
	await scale.click();
	await expect(scale).toHaveText("Fit");
	await page.getByTestId("viewer-back").click();
	await expect(page.getByTestId("recent").first()).toContainText("sample.png");
	// One family of files: nothing to choose between until there is a second.
	await expect(page.getByTestId("filter-image")).toHaveCount(0);
	await openFixture(page, "sample.pdf");
	await page.getByTestId("viewer-back").click();
	await expect(page.getByTestId("filter-image")).toContainText("Pictures");
});

test("a picture with the wrong extension is still a picture", async ({
	page,
}) => {
	await boot(page);
	await openFixture(page, "sample.png", "scan.pdf");
	await expect(page.getByTestId("image-size")).toHaveText("320 × 200", {
		timeout: 20_000,
	});
});

// ---------- folders ----------

async function storedCopies(page: Page) {
	return page.evaluate(async () => {
		if (
			!(await indexedDB.databases()).some((db) => db.name === "paperwren-files")
		)
			return { files: 0, bytes: 0 };
		return new Promise<{ files: number; bytes: number }>((resolve, reject) => {
			const open = indexedDB.open("paperwren-files");
			open.onerror = () => reject(open.error);
			open.onsuccess = () => {
				const db = open.result;
				const files = db.transaction("files").objectStore("files").getAll();
				files.onerror = () => reject(files.error);
				files.onsuccess = () =>
					resolve({
						files: files.result.length,
						bytes: files.result.reduce((sum, file) => sum + file.blob.size, 0),
					});
				db.close();
			};
		});
	});
}

test("browsing a folder stores nothing and repeated opens keep one recent copy", async ({
	page,
}) => {
	const folder = mkdtempSync(join(tmpdir(), "paperwren-storage-"));
	for (let i = 0; i < 12; i++)
		writeFileSync(join(folder, `page-${i}.txt`), Buffer.alloc(1024 * 1024, 65));
	copyFileSync("fixtures/sample.txt", join(folder, "notes.txt"));
	await boot(page);
	const [chooser] = await Promise.all([
		page.waitForEvent("filechooser"),
		page.getByTestId("browse-folder").click(),
	]);
	await chooser.setFiles(folder);
	await expect(page.getByTestId("folder-file")).toHaveCount(13);
	expect(await storedCopies(page)).toEqual({ files: 0, bytes: 0 });
	for (let i = 0; i < 5; i++) {
		await page
			.getByTestId("folder-file")
			.filter({ hasText: "notes.txt" })
			.getByRole("button")
			.first()
			.click();
		await expect(page.getByTestId("text-scroll")).toContainText(
			"quick brown fox",
		);
		await page.getByTestId("viewer-back").click();
		await expect
			.poll(() => storedCopies(page))
			.toEqual({
				files: 1,
				bytes: readFileSync("fixtures/sample.txt").length,
			});
	}
	await page.getByTestId("place-recent").click();
	await expect(page.getByTestId("recent")).toHaveCount(1);
	await page.reload();
	await page.getByTestId("recent").getByRole("button").first().click();
	await expect(page.getByTestId("text-scroll")).toContainText(
		"quick brown fox",
	);
	await page.getByTestId("viewer-back").click();
	await page.getByTestId("open-settings").click();
	await page.getByTestId("section-files").click();
	const clear = page.getByRole("button", { name: /Delete stored copies/ });
	await expect(clear).toBeEnabled();
	await clear.click();
	await page.getByRole("button", { name: "Delete", exact: true }).click();
	await expect(clear).toBeDisabled();
	expect(await storedCopies(page)).toEqual({ files: 0, bytes: 0 });
});

test("cleanup drops only the removed copy and keeps the restored PDF on its page", async ({
	page,
}) => {
	await boot(page, { settings_v2: { pdfFlow: "one" } }, "?desktop");
	await openFixture(page, "sample.pdf");
	const field = page.getByTestId("pdf-page-field");
	await expect(field).toHaveValue("1", { timeout: 20_000 });
	await page.keyboard.press("PageDown");
	await expect(field).toHaveValue("2");
	await page.getByTestId("viewer-back").click();
	await openFixture(page, "sample.txt");
	await expect(page.getByTestId("text-scroll")).toContainText(
		"quick brown fox",
	);
	await page.getByTestId("viewer-back").click();
	await expect.poll(async () => (await storedCopies(page)).files).toBe(2);
	const remove = async (name: string) => {
		await page
			.getByRole("button", { name: `More actions for ${name}` })
			.click();
		await page.getByTestId("menu-remove").click();
	};
	await remove("sample.pdf");
	await page.getByRole("button", { name: "Undo" }).click();
	await remove("sample.txt");
	await page.mouse.move(0, 0);
	await expect
		.poll(() => storedCopies(page), { timeout: 15_000 })
		.toEqual({
			files: 1,
			bytes: readFileSync("fixtures/sample.pdf").length,
		});
	await page.reload();
	await page.getByTestId("recent").getByRole("button").first().click();
	await expect(field).toHaveValue("2", { timeout: 20_000 });
});

test("turning off Recent leaves no browser document copies after a read", async ({
	page,
}) => {
	await boot(page, { settings_v2: { keepRecents: false } });
	await openFixture(page, "sample.txt");
	await expect(page.getByTestId("text-scroll")).toContainText(
		"quick brown fox",
	);
	await page.getByTestId("viewer-back").click();
	await expect(page.getByTestId("recent")).toHaveCount(0);
	expect(await storedCopies(page)).toEqual({ files: 0, bytes: 0 });
});

test("a folder of hundreds of documents opens a page of them at a time", async ({
	page,
}) => {
	const folder = join(mkdtempSync(join(tmpdir(), "paperwren-")), "Scans");
	mkdirSync(folder);
	for (let i = 1; i <= 300; i++)
		writeFileSync(join(folder, `scan ${i}.txt`), `page ${i}`);
	await boot(page);
	const [chooser] = await Promise.all([
		page.waitForEvent("filechooser"),
		page.getByTestId("browse-folder").click(),
	]);
	await chooser.setFiles(folder);
	// The first rows at once, the rest of the page a moment later; more on
	// asking.
	const files = page.getByTestId("folder-file");
	await expect(files).toHaveCount(200);
	const more = page.getByTestId("folder-more");
	await expect(more).toContainText("100");
	await more.click();
	await expect(files).toHaveCount(300);
	await expect(more).toHaveCount(0);
	// Named the way a person counts: scan 2 before scan 10.
	await page.getByTestId("folder-search").fill("scan 1");
	await expect(files.first()).toContainText("scan 1");
});

test("next picture follows the visible order of a nested search", async ({
	page,
}) => {
	const root = mkdtempSync(join(tmpdir(), "paperwren-"));
	const folder = join(root, "Pictures");
	mkdirSync(join(folder, "2026"), { recursive: true });
	for (const name of ["day 1.png", "day 2.png", "night.png"])
		copyFileSync("fixtures/sample.png", join(folder, "2026", name));
	await boot(page);
	const [chooser] = await Promise.all([
		page.waitForEvent("filechooser"),
		page.getByTestId("browse-folder").click(),
	]);
	await chooser.setFiles(folder);
	await page.getByTestId("folder-search").fill("day");
	const rows = page.getByTestId("folder-file");
	await expect(rows).toHaveCount(2);
	const second = await rows
		.last()
		.getByText(/day [12]\.png/)
		.innerText();
	await rows
		.first()
		.getByText(/day [12]\.png/)
		.click();
	await expect(page.getByTestId("image-prev")).toBeDisabled();
	await page.getByTestId("image-next").click();
	await expect(page.getByTestId("image-next")).toBeDisabled();
	await expect(page.getByTestId("image-prev")).toBeEnabled();
	await expect(page.getByTestId("image")).toHaveAttribute("alt", second);
});

test("a folder's documents are listed, searched and opened", async ({
	page,
}) => {
	const root = mkdtempSync(join(tmpdir(), "paperwren-"));
	const folder = join(root, "Reports");
	mkdirSync(join(folder, "2026"), { recursive: true });
	copyFileSync("fixtures/sample.pdf", join(folder, "budget.pdf"));
	copyFileSync("fixtures/sample.csv", join(folder, "people.csv"));
	copyFileSync("fixtures/sample.txt", join(folder, "2026", "notes.txt"));
	copyFileSync("fixtures/not-a-document.zip", join(folder, "backup.bak"));

	await boot(page);
	const [chooser] = await Promise.all([
		page.waitForEvent("filechooser"),
		page.getByTestId("browse-folder").click(),
	]);
	await chooser.setFiles(folder);
	const place = page.getByTestId("place-folder");
	await expect(place).toHaveText("Reports");
	await expect(place).toHaveAttribute("aria-pressed", "true");
	const files = page.getByTestId("folder-file");
	const folders = page.getByTestId("folder-subfolder");
	// The backup is not a document: left out. A subfolder opens as a folder.
	await expect(files).toHaveCount(2);
	await expect(folders).toHaveCount(1);
	await expect(folders).toContainText("2026");
	await expect(folders).toContainText("1 document");
	await folders.click();
	await expect(page.getByTestId("folder-crumb")).toHaveText([
		"Reports",
		"2026",
	]);
	await expect(files).toHaveCount(1);
	await expect(files).toContainText("notes.txt");
	await expect(page.getByTestId("filter-pdf")).toHaveCount(0);
	await page.getByTestId("folder-search").fill("budget");
	await expect(files).toHaveCount(0);
	await expect(page.getByTestId("folder-crumb").last()).toHaveText("2026");
	await page.getByTestId("folder-search").fill("");
	// Back goes up a folder before it leaves the list.
	await page.goBack();
	await expect(page.getByTestId("folder-crumb")).toHaveText(["Reports"]);
	await expect(page.getByTestId("place-folder")).toHaveAttribute(
		"aria-pressed",
		"true",
	);
	// Every document at once, with the folder each one is in.
	await page.getByTestId("folder-view").click();
	await expect(files).toHaveCount(3);
	await expect(files.filter({ hasText: "notes.txt" })).toContainText("2026");

	await page.getByTestId("folder-search").fill("budget");
	await expect(files).toHaveCount(1);
	await page.getByTestId("folder-search").fill("nothing-like-this");
	await expect(page.getByTestId("folder-empty")).toContainText(
		"Nothing matches",
	);
	await page.getByTestId("folder-search").fill("");

	// A folder's file has the same menu as a recent.
	const people = files.filter({ hasText: "people.csv" });
	await people.getByTestId("folder-file-more").click();
	await page.getByTestId("folder-details").click();
	await expect(page.getByTestId("file-details")).toContainText("people.csv");
	await page.keyboard.press("Escape");

	await people.getByRole("button").first().click();
	await expect(page.getByTestId("sheet-grid")).toContainText("Ravi", {
		timeout: 20_000,
	});
	await page.getByTestId("viewer-back").click();
	// Opening from a folder adds the file to recents.
	await page.getByTestId("place-recent").click();
	await expect(page.getByTestId("recent").first()).toContainText("people.csv");

	// The Recents query stays with Recents. A folder has its own search.
	await page.getByTestId("search-input").fill("not-in-history");
	await expect(page.getByTestId("no-match")).toBeVisible();
	// From there the same words can be looked for in the folder.
	await page.getByTestId("look-in-folder").click();
	await expect(page.getByTestId("folder-search")).toHaveValue("not-in-history");
	await page.getByTestId("place-recent").click();
	await expect(page.getByTestId("search-input")).toHaveValue("not-in-history");
	await place.click();
	await expect(page.getByTestId("folder-search")).toHaveValue("");
	await expect(files).toHaveCount(3);
	await page.getByTestId("place-recent").click();
	await expect(page.getByTestId("search-input")).toHaveValue("not-in-history");
	await page.getByTestId("search-input").fill("");

	// A saved folder is reachable from the visible folder list too.
	await page.getByTestId("show-folders").click();
	await expect(page.getByTestId("remove-saved-folder")).toBeVisible();
	await page.getByTestId("browse-saved-folder").click();
	await expect(files).toHaveCount(3);
	// Removing the folder forgets it; its files are untouched.
	await expect(page.getByTestId("folder-remove")).toBeVisible();
	await page.getByTestId("show-folders").click();
	await page.getByTestId("remove-saved-folder").click();
	await expect(page.getByTestId("place-folder")).toHaveCount(0);
	await expect(page.getByText("Its files are untouched")).toBeVisible();
});

// ---------- a copy without its hidden details ----------

test("a copy leaves out the names and dates a file keeps, and says what stays", async ({
	page,
}) => {
	await boot(page);
	await openFixture(page, "features/extras.pdf");
	await expect(page.locator(".pdfViewer canvas").first()).toBeVisible({
		timeout: 20_000,
	});
	await page.getByTestId("file-more").click();
	await page.getByTestId("file-hidden-details").click();
	// What is in the file is shown before anything is saved.
	const dialog = page.getByRole("dialog", { name: "Remove hidden details" });
	await expect(dialog).toContainText("ReportLab PDF Library");
	await expect(dialog).toContainText("Your own file stays as it is");
	const saving = page.waitForEvent("download");
	await page.getByTestId("hidden-save").click();
	const copy = await saving;
	expect(copy.suggestedFilename()).toBe("extras (no details).pdf");
	await expect(page.getByTestId("hidden-removed")).toContainText("Author");
	// The comment and the file kept inside are the document's: said, not
	// taken out.
	await expect(page.getByTestId("hidden-stays")).toContainText(
		"Comments and marked changes",
	);
	const bytes = readFileSync(await copy.path());
	expect(bytes.includes("ReportLab")).toBe(false);
	expect(bytes.includes("/Producer")).toBe(false);
	expect(bytes.includes("/CreationDate")).toBe(false);
	await page.getByTestId("hidden-done").click();
	await expect(dialog).toHaveCount(0);
	await expect(page.getByTestId("file-more")).toBeFocused();
});
