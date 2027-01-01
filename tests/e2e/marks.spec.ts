import { readFileSync } from "node:fs";
import { PDFDict, PDFDocument, PDFName } from "@cantoo/pdf-lib";
import { type Page, expect, test } from "@playwright/test";
import { boot, longPdf, openBytes, openFixture, pickTool } from "./helpers";

async function openReader(page: Page) {
	await openFixture(page, "sample.pdf");
	await expect(
		page.locator('.page[data-page-number="1"] .textLayer span').first(),
	).toBeVisible({ timeout: 20_000 });
}

// The index is committed after the body. Reload only once both exist.
async function waitForHighlight(page: Page) {
	await expect
		.poll(() =>
			page.evaluate(() => {
				const [row] = JSON.parse(
					localStorage.getItem("paperwren.marks_v1") ?? "[]",
				);
				if (!row) return null;
				const body = localStorage.getItem(`paperwren.marks_${row.key}`);
				return body && JSON.parse(body).marks[0]?.kind;
			}),
		)
		.toBe("highlight");
}

/** Drag across a line of the page (the first by default), as a mouse does. */
async function selectLine(page: Page, which = 0) {
	const line = page.locator('.page[data-page-number="1"] .textLayer span');
	const box = await line.nth(which).boundingBox();
	if (!box) throw new Error("no line");
	const y = box.y + box.height / 2;
	await page.mouse.move(box.x + 4, y);
	await page.mouse.down();
	await page.mouse.move(box.x + box.width - 4, y, { steps: 5 });
	await page.mouse.up();
	await expect(page.getByTestId("selection-bar")).toBeVisible();
}

test.describe("marking while reading", () => {
	test("Fill & sign warns about the local highlight and leaves it on the source", async ({
		page,
	}) => {
		await boot(page);
		await openReader(page);
		await selectLine(page);
		await page.getByTestId("selection-color").first().click();
		const highlight = page.locator(".pw-marks-under rect");
		await expect(highlight).toHaveCount(1);
		await page.getByTestId("file-more").click();
		await page.getByTestId("pdf-fill-sign").click();
		await pickTool(page, "check");
		const editor = page.getByTestId("fill-sign");
		await editor
			.getByTestId("fill-page")
			.first()
			.click({
				position: { x: 90, y: 65 },
			});
		await expect(editor.getByTestId("fill-item")).toHaveCount(1);
		await page.getByTestId("fill-save").click();
		const review = page
			.getByTestId("fill-save-ask")
			.getByTestId("export-summary");
		await expect(review).toContainText("Page marks 1");
		await expect(review.locator("details")).not.toHaveAttribute("open");
		await expect(
			review.getByText(
				"Your local highlights and notes won’t be added to this copy.",
			),
		).toBeVisible();
		const saved = page.waitForEvent("download");
		await page.getByTestId("fill-save-go").click();
		const doc = await PDFDocument.load(
			readFileSync(await (await saved).path()),
		);
		expect(doc.getPage(0).node.Annots()?.size() ?? 0).toBe(0);
		await expect(editor).toHaveCount(0);
		await waitForHighlight(page);
		await page.reload();
		await expect(page.getByTestId("home")).toBeVisible();
		await openReader(page);
		await expect(highlight).toHaveCount(1);
	});

	test("print offers the original and defaults to visible marks only", async ({
		page,
	}) => {
		await boot(page, {}, "?desktop");
		await openReader(page);
		await selectLine(page);
		await page.getByTestId("selection-color").first().click();
		await expect(page.locator(".pw-marks-under rect")).toHaveCount(1);
		await page.keyboard.press("Control+p");
		await expect(page.getByTestId("print-with-marks")).toBeChecked();
		await page.getByTestId("print-original").check();
		await expect(page.getByTestId("print-with-marks")).not.toBeChecked();
		await page.keyboard.press("Escape");
		await expect(page.getByTestId("print-range")).toHaveCount(0);
		await page.getByTestId("side-toggle").click();
		await page.getByTestId("side-tab-highlights").click();
		await page.getByRole("button", { name: "Hide highlights" }).click();
		await page.keyboard.press("Control+p");
		await expect(page.getByTestId("print-original")).toBeChecked();
		await expect(page.getByTestId("print-with-marks")).not.toBeChecked();
		await page.keyboard.press("Escape");
	});

	test("one page with a note asks only how, and prints its words", async ({
		page,
	}) => {
		await page.addInitScript(() => {
			window.print = () => {
				document.body.dataset.printed = "yes";
			};
		});
		await boot(page, {}, "?desktop");
		const one = await PDFDocument.load(readFileSync("fixtures/sample.pdf"));
		one.removePage(2);
		one.removePage(1);
		await openBytes(page, await one.save(), "one.pdf");
		await expect(
			page.locator('.page[data-page-number="1"] .textLayer span').first(),
		).toBeVisible({ timeout: 20_000 });
		await selectLine(page);
		await page.getByTestId("selection-note").click();
		await page.getByTestId("reader-note-text").fill("Ask about this");
		await page.getByTestId("reader-note-keep").click();
		await page.keyboard.press("Control+p");
		const ask = page.getByTestId("print-range");
		await expect(ask.getByTestId("print-with-marks")).toBeChecked();
		// Nothing was turned, and there is no range of one page.
		await expect(ask).not.toContainText("°");
		await expect(ask.getByTestId("print-current")).toHaveCount(0);
		await expect(ask.getByTestId("print-from")).toHaveCount(0);
		await ask.getByTestId("print-all").click();
		await expect(page.locator("body")).toHaveAttribute("data-printed", "yes", {
			timeout: 20_000,
		});
		const paper = page.locator("#pw-print");
		await expect(paper.locator("img.pw-page")).toHaveCount(1);
		const notes = paper.locator(".pw-notes");
		await expect(notes).toContainText("Page 1");
		await expect(notes).toContainText("Paperwren test page 1 of 3");
		await expect(notes).toContainText("Ask about this");
	});

	test("a failed first read keeps the highlight and merges a new note on Retry", async ({
		page,
	}) => {
		await boot(page, {}, "?desktop");
		await openReader(page);
		await selectLine(page);
		await page.getByTestId("selection-color").first().click();
		await expect
			.poll(() =>
				page.evaluate(() => localStorage.getItem("paperwren.marks_v1")),
			)
			.toContain("sample.pdf");
		const key = await page.evaluate(() => {
			const rows = JSON.parse(
				localStorage.getItem("paperwren.marks_v1") ?? "[]",
			);
			return `paperwren.marks_${rows[0].key}`;
		});
		const saved = await page.evaluate((key) => localStorage.getItem(key), key);
		await page.reload();
		await expect(page.getByTestId("home")).toBeVisible();
		await page.evaluate((key) => {
			const get = Storage.prototype.getItem;
			Storage.prototype.getItem = function (name) {
				if (name === key && !sessionStorage.allowMarks)
					throw new Error("Storage unavailable");
				return get.call(this, name);
			};
		}, key);
		await openReader(page);
		await page.getByTestId("side-toggle").click();
		await page.getByTestId("side-tab-highlights").click();
		const panel = page.getByTestId("marks-panel");
		await expect(panel).toContainText("Couldn't load your marks");
		await expect(panel.getByTestId("marks-empty")).toHaveCount(0);
		await panel.getByTestId("doc-note").fill("Pending text");
		await page.evaluate(() => window.dispatchEvent(new Event("pagehide")));
		expect(await page.evaluate((key) => localStorage[key], key)).toBe(saved);

		await page.evaluate(() => sessionStorage.setItem("allowMarks", "1"));
		await panel.getByRole("button", { name: "Try again" }).click();
		await expect(panel.getByTestId("mark-card")).toHaveCount(1);
		await expect(panel.getByTestId("doc-note")).toHaveValue("Pending text");
		await expect
			.poll(() => page.evaluate((key) => JSON.parse(localStorage[key]), key))
			.toMatchObject({ note: "Pending text", marks: [{ kind: "highlight" }] });
	});

	test("a highlight is made in one click and comes back", async ({ page }) => {
		await boot(page, {}, "?desktop");
		await openReader(page);
		await selectLine(page);
		await page.getByTestId("selection-color").first().click();
		await expect(page.locator(".pw-marks-under rect")).toHaveCount(1);
		await expect(page.getByTestId("selection-bar")).toHaveCount(0);

		await waitForHighlight(page);
		await page.reload();
		await expect(page.getByTestId("home")).toBeVisible();
		await openReader(page);
		await expect(page.locator(".pw-marks-under rect")).toHaveCount(1);
	});

	test("the bar still comes after a tool, a list or a question closed", async ({
		page,
	}) => {
		await page.addInitScript(() => {
			window.print = () => {};
		});
		await boot(page);
		await page.evaluate((text) => {
			window.__paperwrenTestFile = new File([text], "long.pdf");
		}, longPdf(12));
		await page.getByTestId("open-file").click();
		await expect(
			page.locator('.page[data-page-number="1"] .textLayer span').first(),
		).toBeVisible({ timeout: 20_000 });
		for (const [item, layer, close] of [
			["pdf-mark-up", "mark-up", "Close"],
			["pdf-fill-sign", "fill-sign", "Close"],
			["pdf-highlights", "marks-sheet", "Close"],
			["file-print", "print-range", "Cancel"],
		]) {
			await page.getByTestId("file-more").click();
			await page.getByTestId(item).click();
			const over = page.getByTestId(layer);
			await expect(over).toBeVisible();
			await over.getByRole("button", { name: close, exact: true }).click();
			await expect(over).toHaveCount(0);
			await selectLine(page);
			await page.evaluate(() => window.getSelection()?.removeAllRanges());
			await expect(page.getByTestId("selection-bar")).toHaveCount(0);
		}
	});

	test("a note goes on the words, and into the list", async ({ page }) => {
		await boot(page, {}, "?desktop");
		await openReader(page);
		await selectLine(page);
		await page.getByTestId("selection-note").click();
		await page.getByTestId("reader-note-text").fill("Ask about this");
		await page.getByTestId("reader-note-keep").click();
		await page.getByTestId("side-toggle").click();
		await page.getByTestId("side-tab-highlights").click();
		await expect(page.getByTestId("mark-card")).toHaveCount(1);
		await expect(page.getByTestId("mark-card").locator("textarea")).toHaveValue(
			"Ask about this",
		);
	});

	test("a tap on a highlight changes or removes it", async ({ page }) => {
		await boot(page, {}, "?desktop");
		await openReader(page);
		await selectLine(page);
		await page.getByTestId("selection-color").first().click();
		const mark = await page.locator(".pw-marks-under rect").boundingBox();
		if (!mark) throw new Error("no mark");
		await page.mouse.click(mark.x + 10, mark.y + mark.height / 2);
		await expect(page.getByTestId("mark-menu")).toBeVisible();
		await page.getByTestId("mark-menu-remove").click();
		await expect(page.locator(".pw-marks-under rect")).toHaveCount(0);
		await page.getByRole("button", { name: "Undo" }).click();
		await expect(page.locator(".pw-marks-under rect")).toHaveCount(1);
	});

	test("Undo on a removed mark brings back that mark, not the newest", async ({
		page,
	}) => {
		await boot(page, {}, "?desktop");
		await openReader(page);
		const marks = page.locator(".pw-marks-under rect");
		await selectLine(page, 0);
		await page.getByTestId("selection-color").first().click();
		await expect(marks).toHaveCount(1);
		await selectLine(page, 1);
		await page.getByTestId("selection-color").first().click();
		await expect(marks).toHaveCount(2);
		// Remove the second, then make another before taking up the Undo.
		const second = await marks.nth(1).boundingBox();
		if (!second) throw new Error("no mark");
		await page.mouse.click(second.x + 10, second.y + second.height / 2);
		await page.getByTestId("mark-menu-remove").click();
		await expect(marks).toHaveCount(1);
		await selectLine(page, 1);
		await page.getByTestId("selection-color").nth(1).click();
		await expect(marks).toHaveCount(2);
		await page.getByRole("button", { name: "Undo" }).click();
		// The newest mark stays, and the removed one is back.
		await expect(marks).toHaveCount(3);
	});

	test("Undo from the marks list brings back that mark", async ({ page }) => {
		await boot(page, {}, "?desktop");
		await openReader(page);
		const marks = page.locator(".pw-marks-under rect");
		await selectLine(page, 0);
		await page.getByTestId("selection-color").first().click();
		await page.getByTestId("side-toggle").click();
		await page.getByTestId("side-tab-highlights").click();
		await page.getByTestId("mark-card-remove").first().click();
		await expect(marks).toHaveCount(0);
		await selectLine(page, 1);
		await page.getByTestId("selection-color").first().click();
		await expect(marks).toHaveCount(1);
		await page.getByRole("button", { name: "Undo" }).click();
		await expect(marks).toHaveCount(2);
		await expect(page.getByTestId("mark-card")).toHaveCount(2);
	});

	test("a saved copy carries them, or not, as asked; the file is left alone", async ({
		page,
	}) => {
		// Use the browser's download fallback rather than the system share sheet.
		await page.addInitScript(() => {
			Object.defineProperty(navigator, "canShare", { value: undefined });
			Object.defineProperty(navigator, "share", { value: undefined });
		});
		await boot(page, {}, "?desktop");
		await openReader(page);
		const original = readFileSync("fixtures/sample.pdf");
		const copy = async (choice?: string) => {
			await page.getByTestId("file-more").click();
			const saved = page.waitForEvent("download");
			await page.getByTestId("file-share").click();
			if (choice) await page.getByTestId(choice).click();
			return saved;
		};
		// Nothing marked: nothing to ask.
		expect(readFileSync(await (await copy()).path())).toEqual(original);
		await selectLine(page);
		await page.getByTestId("selection-color").first().click();
		expect(readFileSync(await (await copy("copy-original")).path())).toEqual(
			original,
		);
		const file = await copy("copy-marked");
		expect(file.suggestedFilename()).toBe("sample (marked up).pdf");
		const doc = await PDFDocument.load(readFileSync(await file.path()));
		const list = doc.getPage(0).node.Annots();
		expect(list?.size()).toBe(1);
		expect(
			doc.context
				.lookup(list?.get(0), PDFDict)
				.get(PDFName.of("Subtype"))
				?.toString(),
		).toBe("/Highlight");
	});

	test("a PDF with a password asks on leaving only for what no copy has", async ({
		page,
	}) => {
		const locked = await PDFDocument.load(readFileSync("fixtures/sample.pdf"));
		locked.encrypt({
			userPassword: "wren",
			ownerPassword: "owner",
			permissions: { modifying: true, annotating: true },
		});
		await page.addInitScript(() => {
			Object.defineProperty(navigator, "canShare", { value: undefined });
			Object.defineProperty(navigator, "share", { value: undefined });
		});
		await boot(page, {}, "?desktop");
		await openBytes(page, await locked.save(), "locked.pdf");
		await page.getByTestId("pdf-password").fill("wren");
		await page.getByTestId("pdf-password").press("Enter");
		await expect(
			page.locator('.page[data-page-number="1"] .textLayer span').first(),
		).toBeVisible({ timeout: 20_000 });
		await selectLine(page);
		await page.getByTestId("selection-color").first().click();
		const ask = page.getByTestId("reader-leave");
		await page.keyboard.press("Control+w");
		await expect(ask).toBeVisible();
		await ask.getByRole("button", { name: "Keep editing" }).click();

		await page.getByTestId("file-more").click();
		await page.getByTestId("file-share").click();
		await page.getByTestId("copy-marked").click();
		const warning = page.getByTestId("signed-warning");
		await expect(warning).toContainText("without a password");
		const saved = page.waitForEvent("download");
		await warning.getByRole("button", { name: "Save", exact: true }).click();
		await saved;
		await expect(warning).toHaveCount(0);
		await page.keyboard.press("Control+w");
		await expect(page.getByTestId("home")).toBeVisible();
		await expect(ask).toHaveCount(0);
	});

	test("saving a protected PDF on exit still offers to keep its document note", async ({
		page,
	}) => {
		const original = await PDFDocument.load(
			readFileSync("fixtures/sample.pdf"),
		);
		original.encrypt({
			userPassword: "wren",
			ownerPassword: "owner",
			permissions: { modifying: true, annotating: true },
		});
		await boot(page, {}, "?desktop");
		await openBytes(page, await original.save(), "meeting.pdf");
		await page.getByTestId("pdf-password").fill("wren");
		await page.getByTestId("pdf-password").press("Enter");
		await expect(page.locator(".page .textLayer span").first()).toBeVisible({
			timeout: 20000,
		});
		await selectLine(page);
		await page.getByTestId("selection-color").first().click();
		await page.getByTestId("file-more").click();
		await page.getByTestId("pdf-highlights").click();
		await page.getByTestId("doc-note").fill("Ask about the invoice");
		await page.keyboard.press("Control+w");
		const keep = page.getByTestId("reader-leave-save");
		await keep.click();
		const copy = page.waitForEvent("download");
		await page
			.getByTestId("signed-warning")
			.getByRole("button", { name: "Save", exact: true })
			.click();
		expect((await copy).suggestedFilename()).toMatch(/\.pdf$/);
		await expect(page.getByTestId("reader-leave")).toContainText("text file");
		const notes = page.waitForEvent("download");
		await keep.click();
		expect(readFileSync(await (await notes).path(), "utf8")).toContain(
			"Ask about the invoice",
		);
		await expect(page.getByTestId("viewer")).toHaveCount(0);
	});

	test("a mark made while they are hidden shows them again", async ({
		page,
	}) => {
		await boot(page, {}, "?desktop");
		await openReader(page);
		await selectLine(page);
		await page.getByTestId("selection-color").first().click();
		await page.getByTestId("file-more").click();
		await page.getByTestId("pdf-highlights").click();
		const pages = page.getByTestId("pdf-scroll");
		const hide = page.getByTestId("marks-visibility-toggle");
		await hide.click();
		await expect(pages).toHaveAttribute("data-marks-hidden", "");
		await selectLine(page, 1);
		await page.getByTestId("selection-color").first().click();
		await expect(pages).not.toHaveAttribute("data-marks-hidden");
		await expect(page.locator(".pw-marks-under rect").first()).toBeVisible();
		// Picked from the list, a mark is there to be seen as well.
		await hide.click();
		await page
			.getByTestId("mark-card")
			.first()
			.getByRole("button")
			.first()
			.click();
		await expect(pages).not.toHaveAttribute("data-marks-hidden");
	});

	test("search lists its pages", async ({ page }) => {
		await boot(page, {}, "?desktop");
		await openReader(page);
		await page.getByTestId("pdf-find").click();
		await page.getByTestId("find-input").fill("test page");
		await expect(page.getByTestId("find-list")).toBeEnabled({
			timeout: 10_000,
		});
		await page.getByTestId("find-list").click();
		await expect(page.getByTestId("find-result")).toHaveCount(3);
	});

	test("the sample opens from an empty Home", async ({ page }) => {
		await boot(page);
		await page.getByTestId("open-sample").click();
		await expect(
			page.locator('.page[data-page-number="1"] .textLayer span').first(),
		).toBeVisible({ timeout: 20_000 });
	});
});
