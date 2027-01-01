import { readFileSync } from "node:fs";
import { PDFDocument } from "@cantoo/pdf-lib";
import { type Page, expect, test } from "@playwright/test";
import * as pdfjs from "pdfjs-dist/legacy/build/pdf.mjs";
import { boot, openFixture, pickTool, toolDone } from "./helpers";

const PHONE = { width: 390, height: 844 };
const DESK = { width: 1280, height: 800 };

async function editor(
	page: Page,
	size = PHONE,
	fixture = "features/form.pdf",
	storage: Record<string, unknown> = {},
) {
	await page.setViewportSize(size);
	await boot(page, storage, size === DESK ? "?desktop&frame" : "");
	await openFixture(page, fixture);
	await expect(page.getByTestId("pdf-page")).toBeVisible({ timeout: 20_000 });
	await page.getByTestId("file-more").click();
	await page.getByTestId("pdf-fill-sign").click();
	const fill = page.getByTestId("fill-sign");
	await expect(fill.getByTestId("fill-page").first()).toBeVisible();
	return fill;
}

/** Tap the first page at this share of its width and height. */
async function tapPage(page: Page, x: number, y: number) {
	const box = await page.getByTestId("fill-page").first().boundingBox();
	if (!box) throw new Error("no page");
	await page.mouse.click(box.x + box.width * x, box.y + box.height * y);
}

async function typeLine(page: Page, text: string, y = 0.4) {
	await pickTool(page, "text");
	await tapPage(page, 0.1, y);
	await page.keyboard.type(text);
	await page.keyboard.press("Enter");
}

async function drawSignature(page: Page) {
	const pad = await page.getByTestId("signature-canvas").boundingBox();
	if (!pad) throw new Error("no pad");
	await page.mouse.move(pad.x + 30, pad.y + pad.height * 0.6);
	await page.mouse.down();
	for (let i = 0; i <= 20; i++)
		await page.mouse.move(
			pad.x + 30 + i * 10,
			pad.y + pad.height * (0.6 + 0.2 * Math.sin(i / 3)),
		);
	await page.mouse.up();
	await page.getByTestId("signature-done").click();
}

async function save(page: Page) {
	const download = page.waitForEvent("download");
	await page.getByTestId("fill-save").click();
	const go = page.getByTestId("fill-save-go");
	await Promise.race([download, go.waitFor()]);
	if (await go.isVisible()) await go.click();
	return new Uint8Array(readFileSync(await (await download).path()));
}

/** What each page of a saved copy says and how many pictures it draws. */
async function read(bytes: Uint8Array) {
	const doc = await pdfjs.getDocument({ data: bytes.slice(), verbosity: 0 })
		.promise;
	const pages: Array<{ text: string; pictures: number }> = [];
	for (let n = 1; n <= doc.numPages; n++) {
		const sheet = await doc.getPage(n);
		const { fnArray } = await sheet.getOperatorList();
		pages.push({
			text: (await sheet.getTextContent()).items
				.map((i) => ("str" in i ? i.str : ""))
				.join(" "),
			pictures: fnArray.filter((f) => f === pdfjs.OPS.paintImageXObject).length,
		});
	}
	await doc.destroy();
	return pages;
}

const spots = (page: Page) =>
	page.getByTestId("fill-item").evaluateAll((items) =>
		items.map((item) => {
			const box = item.getBoundingClientRect();
			const sheet = item
				.closest('[data-testid="fill-page"]')
				?.getBoundingClientRect();
			return {
				id: (item as HTMLElement).dataset.item,
				x: box.x,
				y: box.y,
				inside:
					!!sheet &&
					box.left >= sheet.left - 1 &&
					box.top >= sheet.top - 1 &&
					box.right <= sheet.right + 1 &&
					box.bottom <= sheet.bottom + 1,
			};
		}),
	);

test("a copied text is a mark of its own, in the saved file too", async ({
	page,
}) => {
	await editor(page);
	await typeLine(page, "First name");
	const items = page.getByTestId("fill-item");
	await expect(items).toHaveCount(1);
	await page.getByTestId("fill-duplicate").click();
	await expect(items).toHaveCount(2);

	const [one, two] = await spots(page);
	expect(two.id).not.toBe(one.id);
	expect(two.inside).toBe(true);
	expect(Math.hypot(two.x - one.x, two.y - one.y)).toBeGreaterThan(5);

	// The copy is the one picked: what is typed changes it alone.
	await items.nth(1).press("Enter");
	await page.keyboard.press("ControlOrMeta+a");
	await page.keyboard.type("Second name");
	await page.keyboard.press("Enter");
	await expect(items.nth(0)).toContainText("First name");
	await expect(items.nth(1)).toContainText("Second name");

	const [saved] = await read(await save(page));
	expect(saved.text).toContain("First name");
	expect(saved.text).toContain("Second name");
});

test("Escape cancels placement of a duplicate", async ({ page }) => {
	await editor(page, DESK);
	await typeLine(page, "Keep this here");
	await page.getByTestId("fill-duplicate").click();
	await expect(page.getByTestId("fill-item")).toHaveCount(2);
	await page.keyboard.press("Escape");
	const before = await spots(page);
	await tapPage(page, 0.6, 0.5);
	expect(await spots(page)).toEqual(before);
});

test("Undo and Redo step through what was put on", async ({ page }) => {
	const fill = await editor(page);
	const undo = page.getByTestId("fill-undo");
	const redo = page.getByTestId("fill-redo");
	const items = page.getByTestId("fill-item");
	await expect(undo).toBeDisabled();
	await expect(redo).toBeDisabled();

	// Put on and typed in is one step.
	await typeLine(page, "Kept words");
	await page.getByTestId("fill-duplicate").click();
	await items.nth(1).press("ArrowDown");
	await items.nth(1).press("ArrowDown");
	const moved = (await spots(page))[1];
	await undo.click();
	expect((await spots(page))[1].y).toBeLessThan(moved.y);
	await undo.click();
	await expect(items).toHaveCount(1);
	await undo.click();
	await expect(items).toHaveCount(0);
	await expect(undo).toBeDisabled();
	await expect(page.getByTestId("fill-save")).toBeDisabled();

	await redo.click();
	await expect(items).toContainText("Kept words");
	await redo.click();
	await redo.click();
	await expect(redo).toBeDisabled();
	expect((await spots(page))[1].y).toBeCloseTo(moved.y, 0);

	// Taken away by mistake.
	await items.nth(1).click();
	await fill.getByTestId("fill-item-remove").click();
	await expect(items).toHaveCount(1);
	await undo.click();
	await expect(items).toHaveCount(2);

	// A new mark ends what could be redone.
	await undo.click();
	await pickTool(page, "check");
	await tapPage(page, 0.8, 0.7);
	await expect(redo).toBeDisabled();
});

test("ticks, dates, stamps and drawn signatures can be copied", async ({
	page,
}) => {
	await editor(page);
	const items = page.getByTestId("fill-item");
	const copy = page.getByTestId("fill-duplicate");

	await pickTool(page, "check");
	await tapPage(page, 0.8, 0.5);
	await toolDone(page);
	await items.first().click();
	await copy.click();
	await copy.click();
	await expect(items).toHaveCount(3);
	const ticks = await spots(page);
	expect(new Set(ticks.map((s) => `${s.x},${s.y}`)).size).toBe(3);

	await pickTool(page, "date");
	await tapPage(page, 0.2, 0.6);
	const day = await items.nth(3).textContent();
	await copy.click();
	await expect(items.nth(4)).toHaveText(day ?? "");

	await pickTool(page, "sign");
	await drawSignature(page);
	await expect(items).toHaveCount(6);
	await copy.click();
	await expect(items).toHaveCount(7);
	// The copy goes where the page is tapped, and the first one stays.
	const before = await spots(page);
	await tapPage(page, 0.5, 0.85);
	const after = await spots(page);
	expect(after[5]).toEqual(before[5]);
	expect(after[6].y).not.toBeCloseTo(before[6].y, 0);

	const [saved] = await read(await save(page));
	expect(saved.text.split(day ?? "-").length - 1).toBe(2);
	expect(saved.pictures).toBeGreaterThanOrEqual(2);
});

test("a copied text or date goes to another page by a tap", async ({
	page,
}) => {
	const fill = await editor(page);
	await typeLine(page, "On both pages");
	await page.getByTestId("fill-duplicate").click();
	const second = fill.getByTestId("fill-page").nth(1);
	await second.scrollIntoViewIfNeeded();
	const box = await second.boundingBox();
	if (!box) throw new Error("no page");
	await page.mouse.click(box.x + box.width * 0.2, box.y + box.height * 0.5);
	await expect(second.getByTestId("fill-item")).toHaveCount(1);
	await expect(
		fill.getByTestId("fill-page").first().getByTestId("fill-item"),
	).toHaveCount(1);
	const saved = await read(await save(page));
	expect(saved[0].text).toContain("On both pages");
	expect(saved[1].text).toContain("On both pages");
});

test("a text with no words yet cannot be copied", async ({ page }) => {
	await editor(page);
	await pickTool(page, "text");
	await tapPage(page, 0.1, 0.4);
	await expect(page.getByTestId("fill-item")).toHaveCount(1);
	await expect(page.getByTestId("fill-duplicate")).toHaveCount(0);
	await page.keyboard.type("Now");
	await expect(page.getByTestId("fill-duplicate")).toBeVisible();
});

test("a copy made at the edge of the page stays on it", async ({ page }) => {
	await editor(page);
	await pickTool(page, "check");
	await tapPage(page, 0.99, 0.99);
	await toolDone(page);
	await page.getByTestId("fill-item").first().click();
	const copy = page.getByTestId("fill-duplicate");
	for (let i = 0; i < 4; i++) await copy.click();
	const all = await spots(page);
	expect(all).toHaveLength(5);
	expect(all.every((s) => s.inside)).toBe(true);
	expect(new Set(all.map((s) => `${s.x},${s.y}`)).size).toBe(5);
});

test("the keyboard copies, moves, deletes and steps back", async ({ page }) => {
	await editor(page, DESK);
	await typeLine(page, "Typed");
	const items = page.getByTestId("fill-item");
	await items.first().focus();
	await page.keyboard.press("ControlOrMeta+d");
	await expect(items).toHaveCount(2);
	await expect(items.nth(1)).toBeFocused();
	const [first, second] = await spots(page);
	await page.keyboard.press("ArrowRight");
	const now = await spots(page);
	expect(now[0]).toEqual(first);
	expect(now[1].x).toBeGreaterThan(second.x);
	await page.keyboard.press("Delete");
	await expect(items).toHaveCount(1);
	await page.keyboard.press("ControlOrMeta+z");
	await expect(items).toHaveCount(2);
	await page.keyboard.press("ControlOrMeta+Shift+z");
	await expect(items).toHaveCount(1);
	// Newly put on and typed, with Escape: Undo takes it off, Redo brings
	// it back.
	await pickTool(page, "text");
	await tapPage(page, 0.6, 0.45);
	await page.keyboard.type("Alpha");
	await page.keyboard.press("Escape");
	await expect(items.filter({ hasText: "Alpha" })).toHaveCount(1);
	await page.keyboard.press("ControlOrMeta+z");
	await expect(items.filter({ hasText: "Alpha" })).toHaveCount(0);
	await page.keyboard.press("ControlOrMeta+Shift+z");
	await expect(items.filter({ hasText: "Alpha" })).toHaveCount(1);
	await page.keyboard.press("ControlOrMeta+z");
	await expect(items.filter({ hasText: "Alpha" })).toHaveCount(0);
	// Typing over with Escape: the next key is the editor's again.
	await items.first().press("Enter");
	await page.keyboard.type("!");
	await page.keyboard.press("Escape");
	await page.keyboard.press("ControlOrMeta+z");
	await expect(items.first()).not.toContainText("!");
	// While a text is typed in, the keys are the text's own.
	await items.first().press("Enter");
	await page.keyboard.type(" on");
	await page.keyboard.press("ControlOrMeta+d");
	await expect(items).toHaveCount(1);
});

test("a digital signature has no Duplicate", async ({ page }) => {
	const fill = await editor(page);
	await page.evaluate((b64) => {
		const bytes = Uint8Array.from(atob(b64), (c) => c.charCodeAt(0));
		const w = window as { __paperwrenTestDigitalId?: File };
		w.__paperwrenTestDigitalId = new File([bytes], "id.p12");
	}, readFileSync("fixtures/digital-id/rsa-aes256.p12").toString("base64"));
	await pickTool(page, "digital");
	await page.getByTestId("digital-id-password").fill("wren");
	await page.getByTestId("digital-id-unlock").click();
	await page.getByTestId("digital-id-continue").click();
	await drawSignature(page);
	await tapPage(page, 0.5, 0.6);
	const mark = fill.getByTestId("fill-item");
	await expect(mark).toHaveCount(1);
	await mark.click();
	await expect(page.getByTestId("fill-item-remove")).toBeVisible();
	await expect(page.getByTestId("fill-duplicate")).toHaveCount(0);
	await page.keyboard.press("ControlOrMeta+d");
	await expect(mark).toHaveCount(1);
});

test("a PDF its author locked against changes is filled in and signed as any other, and says its copy has no limits", async ({
	page,
}) => {
	// It has no form: once, its editor opened with nothing in it.
	const plain = await PDFDocument.load(readFileSync("fixtures/sample.pdf"));
	plain.encrypt({
		ownerPassword: "owner",
		userPassword: "",
		permissions: { modifying: false, annotating: false, fillingForms: true },
	});
	const bytes = await plain.save();
	await page.setViewportSize(PHONE);
	await boot(page);
	await page.evaluate((b64) => {
		const data = Uint8Array.from(atob(b64), (c) => c.charCodeAt(0));
		window.__paperwrenTestFile = new File([data], "limited.pdf");
	}, Buffer.from(bytes).toString("base64"));
	await page.getByTestId("open-file").click();
	await expect(page.getByTestId("pdf-page")).toBeVisible({ timeout: 20_000 });
	await page.getByTestId("file-more").click();
	await page.getByTestId("pdf-fill-sign").click();
	const fill = page.getByTestId("fill-sign");
	await expect(fill.getByTestId("fill-page").first()).toBeVisible();
	await typeLine(page, "Agreed");
	await page.getByTestId("fill-duplicate").click();
	await expect(fill.getByTestId("fill-item")).toHaveCount(2);
	await page.getByTestId("fill-save").click();
	await expect(
		page.getByTestId("fill-save-ask").getByTestId("copy-note"),
	).toContainText("The copy will have no limits.");
	const download = page.waitForEvent("download");
	await page.getByTestId("fill-save-go").click();
	const copy = await read(
		new Uint8Array(readFileSync(await (await download).path())),
	);
	expect(copy[0].text.match(/Agreed/g)).toHaveLength(2);
});

for (const language of ["en", "ru", "ar", "it"])
	test(`the buttons for a mark fit a small phone in ${language}`, async ({
		page,
	}) => {
		await editor(page, { width: 320, height: 640 }, "features/form.pdf", {
			settings_v2: { language },
		});
		await pickTool(page, "check");
		await tapPage(page, 0.5, 0.5);
		await toolDone(page);
		await page.getByTestId("fill-item").first().click();
		for (const id of ["fill-duplicate", "fill-item-remove", "fill-item-done"]) {
			const button = page.getByTestId(id);
			await expect(button).toBeVisible();
			const box = await button.boundingBox();
			expect(box?.x).toBeGreaterThanOrEqual(0);
			expect((box?.x ?? 0) + (box?.width ?? 999)).toBeLessThanOrEqual(320);
			expect(box?.height).toBeGreaterThanOrEqual(44);
		}
		// Upright and on its side, with a mark picked and without, every one
		// of them is whole and nothing lies over it.
		const wanted = [
			"fill-undo",
			"fill-redo",
			"fill-save",
			"fill-duplicate",
			"fill-item-remove",
			"fill-item-done",
		];
		const reach = (ids: string[]) =>
			expect
				.poll(() =>
					page.evaluate(
						(ids) =>
							ids.flatMap((id) => {
								const el = document.querySelector(`[data-testid="${id}"]`);
								if (!el) return [`${id} is missing`];
								const box = el.getBoundingClientRect();
								const top = document.elementFromPoint(
									box.x + box.width / 2,
									box.y + box.height / 2,
								);
								if (box.left < 0 || box.right > innerWidth)
									return [`${id} is cut off`];
								return el.contains(top) ? [] : [`${id} is covered`];
							}),
						ids,
					),
				)
				.toEqual([]);
		for (const [width, height] of [
			[320, 568],
			[360, 640],
			[412, 800],
			[568, 320],
			[800, 360],
		]) {
			await page.setViewportSize({ width, height });
			await reach(wanted);
		}
		await page.getByTestId("fill-item-done").click();
		for (const [width, height] of [
			[320, 568],
			[568, 320],
		]) {
			await page.setViewportSize({ width, height });
			await reach(wanted.slice(0, 3));
		}
	});
