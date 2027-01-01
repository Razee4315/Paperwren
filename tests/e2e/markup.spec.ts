import { readFileSync } from "node:fs";
import { PDFDict, PDFDocument, PDFName } from "@cantoo/pdf-lib";
import { type Page, expect, test } from "@playwright/test";
import { boot, openFixture } from "./helpers";

async function openMarkUp(page: Page) {
	await boot(page);
	await openFixture(page, "sample.pdf");
	await expect(page.getByTestId("pdf-page")).toHaveText("1 / 3", {
		timeout: 20_000,
	});
	await page.getByTestId("file-more").click();
	await page.getByTestId("pdf-mark-up").click();
	await expect(page.locator('[data-page="0"] canvas[data-drawn]')).toHaveCount(
		1,
		{ timeout: 20_000 },
	);
	const pen = page.getByTestId("mark-tool-pen");
	if ((await pen.getAttribute("aria-pressed")) !== "true") await pen.click();
	return page.locator('[data-page="0"]');
}

/** Take a tool from the row, or from More, where the rarer ones wait. */
async function pickMark(page: Page, kind: string) {
	const tool = page.getByTestId(`mark-tool-${kind}`);
	if (!(await tool.count())) await page.getByTestId("mark-tool-more").click();
	await tool.click();
}

const strokes = (page: Page) => page.locator('[data-testid="mark-layer"] path');

/** The kinds of annotation on the first page of a saved PDF. */
async function savedKinds(path: string) {
	const doc = await PDFDocument.load(readFileSync(path));
	const list = doc.getPage(0).node.Annots();
	return Array.from({ length: list?.size() ?? 0 }, (_, i) =>
		doc.context
			.lookup(list?.get(i), PDFDict)
			.get(PDFName.of("Subtype"))
			?.toString(),
	);
}

test.describe("mark up", () => {
	test("pen, highlight and a note end up in the saved copy", async ({
		page,
	}) => {
		const sheet = await openMarkUp(page);
		const box = await sheet.boundingBox();
		if (!box) throw new Error("no page");
		const at = (u: number, v: number) =>
			[box.x + u * box.width, box.y + v * box.height] as const;

		await page.mouse.move(...at(0.2, 0.6));
		await page.mouse.down();
		await page.mouse.move(...at(0.5, 0.7), { steps: 5 });
		await page.mouse.up();
		await expect(strokes(page)).toHaveCount(1);

		await page.getByTestId("mark-undo").click();
		await expect(strokes(page)).toHaveCount(0);
		await page.getByTestId("mark-redo").click();
		await expect(strokes(page)).toHaveCount(1);

		// The line under the heading of the fixture.
		await page.getByTestId("mark-tool-highlight").click();
		await page.mouse.move(...at(0.13, 0.135));
		await page.mouse.down();
		await page.mouse.move(...at(0.4, 0.135), { steps: 5 });
		await page.mouse.up();

		await page.getByTestId("mark-tool-note").click();
		await page.mouse.click(...at(0.8, 0.5));
		await page.getByTestId("mark-note-text").fill("Check this");
		await page.getByTestId("mark-note-keep").click();
		await expect(page.getByTestId("mark-note-pin")).toHaveCount(1);

		// Nothing to warn of: it saves at once, and says what became of both.
		const download = page.waitForEvent("download");
		await page.getByTestId("mark-save").click();
		const saved = await download;
		expect(saved.suggestedFilename()).toBe("sample (marked up).pdf");
		await expect(
			page.getByText(
				"Saved as sample (marked up).pdf. The original is unchanged.",
			),
		).toBeVisible();
		expect(await savedKinds(await saved.path())).toEqual([
			"/Ink",
			"/Highlight",
			"/Text",
		]);
	});

	test("the eraser takes a stroke away", async ({ page }) => {
		const sheet = await openMarkUp(page);
		const box = await sheet.boundingBox();
		if (!box) throw new Error("no page");
		await page.mouse.move(box.x + 100, box.y + 200);
		await page.mouse.down();
		await page.mouse.move(box.x + 250, box.y + 200, { steps: 4 });
		await page.mouse.up();
		await expect(strokes(page)).toHaveCount(1);
		await page.getByTestId("mark-tool-erase").click();
		await page.mouse.click(box.x + 170, box.y + 200);
		await expect(strokes(page)).toHaveCount(0);
	});

	test("leaving asks nothing: the marks are kept", async ({ page }) => {
		const sheet = await openMarkUp(page);
		const box = await sheet.boundingBox();
		if (!box) throw new Error("no page");
		await page.mouse.move(box.x + 100, box.y + 200);
		await page.mouse.down();
		await page.mouse.move(box.x + 250, box.y + 200, { steps: 4 });
		await page.mouse.up();
		// On a phone the arrow is the one way out, and it keeps the marks.
		await page.getByTestId("mark-close").click();
		await expect(page.getByTestId("mark-up")).toHaveCount(0);
		await expect(page.locator(".pw-marks-over path")).toHaveCount(1);
	});

	test("leaving with new marks says once that they are kept", async ({
		page,
	}) => {
		const sheet = await openMarkUp(page);
		const box = await sheet.boundingBox();
		if (!box) throw new Error("no page");
		const said = page.getByText("Your marks are kept with this PDF");
		const draw = async (y: number) => {
			await page.mouse.move(box.x + 100, box.y + y);
			await page.mouse.down();
			await page.mouse.move(box.x + 250, box.y + y, { steps: 4 });
			await page.mouse.up();
		};
		await draw(200);
		await page.getByTestId("mark-close").click();
		await expect(said).toBeVisible();
		await expect(said).toHaveCount(0, { timeout: 15_000 });
		await page.getByTestId("file-more").click();
		await page.getByTestId("pdf-mark-up").click();
		await expect(page.getByTestId("mark-up")).toBeVisible();
		await page.getByTestId("mark-close").click();
		await expect(page.getByTestId("mark-up")).toHaveCount(0);
		await expect(said).toHaveCount(0);
	});

	test("what is under a black box is not in the saved copy", async ({
		page,
	}) => {
		const sheet = await openMarkUp(page);
		const box = await sheet.boundingBox();
		if (!box) throw new Error("no page");
		const at = (u: number, v: number) =>
			[box.x + u * box.width, box.y + v * box.height] as const;
		await pickMark(page, "blackout");
		await expect(page.getByTestId("mark-hint")).toContainText("gone for good");
		await expect(page.getByTestId("mark-box-remove")).toBeDisabled();
		const black = page.getByTestId("mark-black");
		await page.mouse.move(...at(0.1, 0.1));
		await page.mouse.down();
		await page.mouse.move(...at(0.6, 0.16), { steps: 5 });
		await page.mouse.up();
		await expect(black).toHaveCount(1);
		await expect(black).toHaveAttribute("aria-pressed", "true");
		await page.getByTestId("mark-box-remove").click();
		await expect(black).toHaveCount(0);
		await page.getByTestId("mark-undo").click();
		await expect(black).toHaveCount(1);

		const download = page.waitForEvent("download");
		await page.getByTestId("mark-save").click();
		const doc = await PDFDocument.load(
			readFileSync(await (await download).path()),
		);
		expect(doc.getPageCount()).toBe(3);
		// The first page is one picture. The others are as they were.
		const pictures = (n: number) =>
			doc
				.getPage(n)
				.node.Resources()
				?.lookupMaybe(PDFName.of("XObject"), PDFDict)
				?.keys().length ?? 0;
		const fonts = (n: number) =>
			doc
				.getPage(n)
				.node.Resources()
				?.lookupMaybe(PDFName.of("Font"), PDFDict)
				?.keys().length ?? 0;
		expect([pictures(0), fonts(0)]).toEqual([1, 0]);
		expect(fonts(1)).toBeGreaterThan(0);
	});

	test("a note and a text box are moved by drag and by the arrows", async ({
		page,
	}) => {
		const sheet = await openMarkUp(page);
		const box = await sheet.boundingBox();
		if (!box) throw new Error("no page");
		await page.getByTestId("mark-tool-text").click();
		await page.mouse.click(box.x + 60, box.y + 300);
		await page.getByTestId("mark-note-text").fill("Checked");
		await page.getByTestId("mark-note-keep").click();
		const text = page.getByTestId("mark-text");
		const place = async () => {
			const r = await text.locator("rect").first().boundingBox();
			return [Math.round(r?.x ?? 0), Math.round(r?.y ?? 0)];
		};
		const [x, y] = await place();
		await page.mouse.move(x + 20, y + 5);
		await page.mouse.down();
		await page.mouse.move(x + 80, y + 65, { steps: 5 });
		await page.mouse.up();
		await expect.poll(place).toEqual([x + 60, y + 60]);
		// The drag does not open it. A click does.
		await expect(page.getByTestId("mark-note")).toHaveCount(0);
		await page.getByTestId("mark-undo").click();
		await expect.poll(place).toEqual([x, y]);

		await text.focus();
		await page.keyboard.press("Shift+ArrowRight");
		await expect.poll(async () => (await place())[0]).toBeGreaterThan(x + 10);
		await page.keyboard.press("Enter");
		await expect(page.getByTestId("mark-note-text")).toHaveValue("Checked");
	});

	test("edits during PDF generation keep the editor open", async ({ page }) => {
		const sheet = await openMarkUp(page);
		const box = await sheet.boundingBox();
		if (!box) throw new Error("no page");
		await page.getByTestId("mark-tool-text").click();
		await page.mouse.click(box.x + 100, box.y + 300);
		const label = "LongLabel".repeat(12);
		await page.getByTestId("mark-note-text").fill(label);
		await page.getByTestId("mark-note-keep").click();
		const lines = page.getByTestId("mark-text").locator("text");
		expect(await lines.count()).toBeGreaterThan(1);
		expect((await lines.allTextContents()).join("")).toBe(label);
		await page.evaluate(() => {
			const draw = HTMLCanvasElement.prototype.toBlob;
			HTMLCanvasElement.prototype.toBlob = function (done, type, quality) {
				if (type !== "image/png") return draw.call(this, done, type, quality);
				HTMLCanvasElement.prototype.toBlob = draw;
				document.body.dataset.waitingForMark = "true";
				window.addEventListener(
					"finish-mark",
					() => draw.call(this, done, type, quality),
					{ once: true },
				);
			};
		});
		await page.getByTestId("mark-save").click();
		await expect(page.locator("body")).toHaveAttribute(
			"data-waiting-for-mark",
			"true",
		);
		await page.getByTestId("mark-undo").click();
		await expect(lines).toHaveCount(0);
		const download = page.waitForEvent("download");
		await page.evaluate(() => window.dispatchEvent(new Event("finish-mark")));
		await download;
		await expect(page.getByTestId("mark-up")).toBeVisible();
		await expect(page.getByTestId("toast")).toContainText("latest changes");
		await page.getByTestId("mark-redo").click();
		await expect(page.getByTestId("mark-text")).toHaveCount(1);
	});

	test("a text box and a measurement end up in the saved copy", async ({
		page,
	}) => {
		const sheet = await openMarkUp(page);
		const box = await sheet.boundingBox();
		if (!box) throw new Error("no page");
		await page.getByTestId("mark-tool-text").click();
		await page.mouse.click(box.x + 100, box.y + 300);
		await page.getByTestId("mark-note-text").fill("In any language: اردو");
		await page.getByTestId("mark-note-keep").click();
		await expect(page.getByTestId("mark-text")).toHaveCount(1);

		await pickMark(page, "measure");
		await page.mouse.move(box.x + 100, box.y + 400);
		await page.mouse.down();
		await page.mouse.move(box.x + 300, box.y + 400, { steps: 4 });
		await page.mouse.up();
		await expect(page.getByTestId("measure-label")).toHaveCount(1);
		await page.getByTestId("measure-area").click();
		await page.mouse.click(box.x + 140, box.y + 320);
		await expect(page.getByTestId("mark-save")).toBeDisabled();
		await page.getByTestId("measure-discard").click();
		await expect(page.getByTestId("mark-save")).toBeEnabled();

		// Nothing to warn of: it saves at once, and says what became of both.
		const download = page.waitForEvent("download");
		await page.getByTestId("mark-save").click();
		const saved = await download;
		expect(await savedKinds(await saved.path())).toEqual([
			"/FreeText",
			"/Line",
		]);
	});

	test("on a phone each tool has its word, and the page most of the screen", async ({
		page,
	}) => {
		await page.setViewportSize({ width: 320, height: 640 });
		await openMarkUp(page);
		const tools = page.locator('[data-testid^="mark-tool-"]');
		await expect(tools).toHaveText([
			"Highlight",
			"Pen",
			"Note",
			"Text",
			"Eraser",
			"More",
		]);
		for (const box of await tools.evaluateAll((els) =>
			els.map((el) => el.getBoundingClientRect().toJSON()),
		)) {
			expect(box.left).toBeGreaterThanOrEqual(0);
			expect(box.right).toBeLessThanOrEqual(320);
			expect(box.height).toBeGreaterThanOrEqual(44);
		}
		const pages = await page.getByTestId("mark-pages").boundingBox();
		expect(pages?.height ?? 0).toBeGreaterThan(640 * 0.68);
		await pickMark(page, "marker");
		await expect(page.getByTestId("mark-more")).toHaveCount(0);
		await expect(page.getByTestId("mark-hint")).toContainText("Colour over");
	});

	test.describe("on a touch screen", () => {
		test.use({ hasTouch: true });

		test("two fingers zoom the page, and put nothing on it", async ({
			page,
		}) => {
			const sheet = await openMarkUp(page);
			await page.getByTestId("mark-tool-note").click();
			const box = await sheet.boundingBox();
			if (!box) throw new Error("no page");
			const cdp = await page.context().newCDPSession(page);
			const [x, y] = [box.x + box.width / 2, box.y + 200];
			const touch = (type: string, apart: number[]) =>
				cdp.send("Input.dispatchTouchEvent", {
					type,
					touchPoints: apart.map((by, id) => ({ x: x + by, y, id })),
				});
			await touch("touchStart", [-40]);
			await touch("touchStart", [-40, 40]);
			for (const by of [50, 60, 70, 80]) await touch("touchMove", [-by, by]);
			await touch("touchEnd", []);
			await expect
				.poll(async () => (await sheet.boundingBox())?.width ?? 0)
				.toBeGreaterThan(box.width * 1.5);
			await expect(page.getByTestId("mark-note-text")).toHaveCount(0);
		});

		test("one finger moves a note, and beside it the page", async ({
			page,
		}) => {
			const sheet = await openMarkUp(page);
			await page.getByTestId("mark-tool-note").click();
			const box = await sheet.boundingBox();
			if (!box) throw new Error("no page");
			const [x, y] = [box.x + 200, box.y + 300];
			await page.touchscreen.tap(x, y);
			await page.getByTestId("mark-note-text").fill("Here");
			await page.getByTestId("mark-note-keep").click();
			const cdp = await page.context().newCDPSession(page);
			const swipe = async (x: number, y: number, by: number) => {
				const touch = (type: string, points: Array<{ x: number; y: number }>) =>
					cdp.send("Input.dispatchTouchEvent", { type, touchPoints: points });
				await touch("touchStart", [{ x, y }]);
				for (let i = 1; i <= 6; i++)
					await touch("touchMove", [{ x, y: y + (by * i) / 6 }]);
				await touch("touchEnd", []);
			};
			const pin = page.getByTestId("mark-note-pin").locator("rect");
			const top = async () => (await pin.boundingBox())?.y ?? 0;
			const pages = page.getByTestId("mark-pages");
			const scrolled = () => pages.evaluate((el) => el.scrollTop);
			const before = await top();
			await swipe(x, y, 60);
			await expect.poll(top).toBeGreaterThan(before + 50);
			expect(await scrolled()).toBe(0);
			await expect(page.getByTestId("mark-note")).toHaveCount(0);
			await swipe(x - 120, y + 150, -140);
			await expect.poll(scrolled).toBeGreaterThan(20);
		});

		test("a finger pulls a black box by its corner", async ({ page }) => {
			const sheet = await openMarkUp(page);
			await pickMark(page, "blackout");
			const box = await sheet.boundingBox();
			if (!box) throw new Error("no page");
			const cdp = await page.context().newCDPSession(page);
			const drag = async (x: number, y: number, dx: number, dy: number) => {
				const touch = (type: string, points: Array<{ x: number; y: number }>) =>
					cdp.send("Input.dispatchTouchEvent", { type, touchPoints: points });
				await touch("touchStart", [{ x, y }]);
				for (let i = 1; i <= 6; i++)
					await touch("touchMove", [
						{ x: x + (dx * i) / 6, y: y + (dy * i) / 6 },
					]);
				await touch("touchEnd", []);
			};
			await drag(box.x + 60, box.y + 200, 100, 40);
			const black = page.getByTestId("mark-black").locator('[fill="#000"]');
			await expect(black).toHaveCount(1);
			const size = async () => {
				const r = await black.boundingBox();
				return [Math.round(r?.x ?? 0), Math.round(r?.width ?? 0)];
			};
			const [x, width] = await size();
			const corner = await page.getByTestId("mark-black-size").boundingBox();
			if (!corner) throw new Error("no corner");
			await drag(
				corner.x + corner.width / 2,
				corner.y + corner.height / 2,
				60,
				20,
			);
			await expect
				.poll(async () => (await size())[1])
				.toBeGreaterThan(width + 50);
			expect((await size())[0]).toBe(x);
		});

		test("one finger writes, two fingers move the page", async ({ page }) => {
			const sheet = await openMarkUp(page);
			const box = await sheet.boundingBox();
			if (!box) throw new Error("no page");
			const cdp = await page.context().newCDPSession(page);
			const touch = (
				type: string,
				points: Array<{ x: number; y: number; id: number }>,
			) => cdp.send("Input.dispatchTouchEvent", { type, touchPoints: points });
			const x = box.x + 80;
			const y = box.y + 120;

			await touch("touchStart", [{ x, y, id: 1 }]);
			await touch("touchMove", [{ x: x + 60, y: y + 30, id: 1 }]);
			await touch("touchMove", [{ x: x + 120, y: y + 10, id: 1 }]);
			await touch("touchEnd", []);
			await expect(strokes(page)).toHaveCount(1);

			const pages = page.getByTestId("mark-pages");
			const before = await pages.evaluate((el) => el.scrollTop);
			await touch("touchStart", [{ x, y: y + 200, id: 1 }]);
			await touch("touchStart", [
				{ x, y: y + 200, id: 1 },
				{ x: x + 80, y: y + 200, id: 2 },
			]);
			for (const step of [40, 80, 120, 160])
				await touch("touchMove", [
					{ x, y: y + 200 - step, id: 1 },
					{ x: x + 80, y: y + 200 - step, id: 2 },
				]);
			await touch("touchEnd", []);
			await expect
				.poll(() => pages.evaluate((el) => el.scrollTop))
				.toBeGreaterThan(before);
			await expect(strokes(page)).toHaveCount(1);
		});
	});
});

test.describe("notes", () => {
	// Two real editors with one browser store, like two desktop windows.
	async function openTogether(page: Page) {
		await boot(page, {}, "?desktop");
		await page.getByTestId("home-notes").click();
		await page.getByTestId("note-new").click();
		await page.getByTestId("note-text").fill("First draft");
		await page.getByTestId("note-back").click();
		await page.getByTestId("note-row").click();
		await expect(page.getByTestId("note-text")).toHaveValue("First draft");
		const other = await page.context().newPage();
		await boot(other, {}, "?desktop");
		await other.getByTestId("home-notes").click();
		await other.getByTestId("note-row").click();
		await expect(other.getByTestId("note-text")).toHaveValue("First draft");
		return other;
	}

	async function deleteOpenNote(page: Page) {
		await page.getByTestId("note-more").click();
		await page.getByTestId("note-delete").click();
		await page.getByTestId("note-delete-go").click();
	}

	async function requestFirstLock(page: Page) {
		await page.getByTestId("note-more").click();
		await page.getByTestId("note-lock").click();
		await page.getByTestId("notes-new-password").fill("wren-secret");
		await page.getByTestId("notes-new-password-again").fill("wren-secret");
		await page.getByTestId("notes-password-understood").check();
		await page.getByTestId("notes-set-password-go").click();
	}

	async function refuseNextRead(page: Page, target: string) {
		await page.evaluate((target) => {
			const get = Storage.prototype.getItem;
			Storage.prototype.getItem = function (key) {
				if (key === target) {
					Storage.prototype.getItem = get;
					throw new Error("Could not read the record");
				}
				return get.call(this, key);
			};
		}, target);
	}

	async function refuseNextNoteWrite(page: Page) {
		await page.evaluate(() => {
			const set = Storage.prototype.setItem;
			Storage.prototype.setItem = function (key, value) {
				if (key.startsWith("paperwren.note_")) {
					Storage.prototype.setItem = set;
					throw new DOMException("full", "QuotaExceededError");
				}
				return set.call(this, key, value);
			};
		});
	}

	test("a stale editor keeps its draft across Back and a failed copy", async ({
		page,
	}) => {
		const other = await openTogether(page);
		await other.getByTestId("note-text").fill("Saved in the other window");
		await other.getByTestId("note-back").click();
		await expect(other.getByTestId("note-row")).toContainText("Saved in");

		await page.getByTestId("note-text").fill("Local edits");
		const draft = page.getByTestId("note-draft");
		await expect(draft).toContainText("This note changed elsewhere");
		await page.keyboard.press("Escape");
		await expect(page.getByTestId("note-text")).toHaveValue("Local edits");
		await page.getByTestId("note-back").click();
		await page.getByTestId("note-draft-keep").click();
		await page.getByTestId("note-text").fill("Local edits continued");
		await page.getByTestId("note-back").click();
		await refuseNextNoteWrite(page);
		const copy = page.getByTestId("note-draft-copy");
		await copy.click();
		await expect(copy).toHaveText("Try again");
		await copy.click();
		const rows = page.getByTestId("note-row");
		await expect(rows).toHaveCount(2);
		await expect(rows.filter({ hasText: "Local edits continued" })).toHaveCount(
			1,
		);
		await expect(
			rows.filter({ hasText: "Saved in the other window" }),
		).toHaveCount(1);
	});

	test("a stale Delete cannot remove a newer note", async ({ page }) => {
		const other = await openTogether(page);
		await other.getByTestId("note-text").fill("Newer");
		await other.getByTestId("note-back").click();
		await expect(other.getByTestId("note-row")).toContainText("Newer");
		await deleteOpenNote(page);
		await expect(page.getByTestId("note-draft")).toContainText(
			"changed elsewhere",
		);
		await page.getByTestId("note-draft-discard").click();
		await expect(page.getByTestId("note-row")).toContainText("Newer");
	});

	test("emptying a stale editor keeps the other window's changes", async ({
		page,
	}) => {
		const other = await openTogether(page);
		await other.getByTestId("note-text").fill("Keep me");
		await other.getByTestId("note-back").click();
		await expect(other.getByTestId("note-row")).toContainText("Keep me");
		await page.getByTestId("note-text").fill("");
		await expect(page.getByTestId("note-draft")).toBeVisible();
		await page.getByTestId("note-draft-copy").click();
		await expect(page.getByTestId("note-row").locator("strong")).toHaveText([
			"Note",
			"Keep me",
		]);
	});

	test("discarding a stale draft leaves a deleted note deleted", async ({
		page,
	}) => {
		const other = await openTogether(page);
		await deleteOpenNote(other);
		await expect(other.getByTestId("notes-empty")).toBeVisible();
		await page.getByTestId("note-text").fill("Typed after the deletion");
		await page.getByTestId("note-draft-discard").click();
		await expect(page.getByTestId("notes-empty")).toBeVisible();
		await page.reload();
		await page.getByTestId("home-notes").click();
		await expect(page.getByTestId("notes-empty")).toBeVisible();
	});

	test("locking a note closes a clean editor in the other window", async ({
		page,
	}) => {
		const other = await openTogether(page);
		await requestFirstLock(other);
		await expect(other.getByTestId("note-locked")).toBeVisible({
			timeout: 20_000,
		});
		await expect(page.getByTestId("note-editor")).toHaveCount(0);
		await expect(page.getByTestId("note-row")).toContainText("Locked note");
		await expect(page.getByTestId("notes")).not.toContainText("First draft");
	});

	test("a note locked in the other window only allows a locked copy", async ({
		page,
	}) => {
		const other = await openTogether(page);
		await blockNoteWrites(page);
		await page.getByTestId("note-text").fill("Protected copy");
		await page.getByTestId("note-back").click();
		await expect(page.getByTestId("note-draft-retry")).toBeVisible();
		await requestFirstLock(other);
		await expect(other.getByTestId("note-locked")).toBeVisible({
			timeout: 20_000,
		});
		await other.getByTestId("note-text").fill("Protected original");
		await other.getByTestId("note-back").click();
		await expect(other.getByTestId("note-row")).toContainText(
			"Protected original",
		);
		const paused = page.getByTestId("note-paused");
		await expect(paused).toBeVisible();
		await expect(page.getByTestId("note-editor")).toHaveCount(0);
		await page.evaluate(() => sessionStorage.setItem("space", "1"));
		await paused.getByRole("button", { name: "Unlock notes" }).click();
		await page.getByTestId("notes-password").fill("wren-secret");
		await page.getByTestId("notes-password-go").click();
		await expect(page.getByTestId("note-draft")).toContainText("locked copy", {
			timeout: 20_000,
		});
		await page.getByTestId("note-draft-copy").click();
		const locked = page.locator('[data-testid="note-row"][data-locked]');
		await expect(locked).toHaveCount(2, { timeout: 20_000 });
		await expect(locked.filter({ hasText: "Protected copy" })).toHaveCount(1);
		await expect(locked.filter({ hasText: "Protected original" })).toHaveCount(
			1,
		);
		const raw = await page.evaluate(() => JSON.stringify(localStorage));
		expect(raw).not.toContain("Protected copy");
		expect(raw).not.toContain("Protected original");
	});

	test("locking an old version leaves the newer text intact", async ({
		page,
	}) => {
		const other = await openTogether(page);
		await other.getByTestId("note-text").fill("Newer");
		await other.getByTestId("note-back").click();
		await expect(other.getByTestId("note-row")).toContainText("Newer");
		await requestFirstLock(page);
		await expect(page.getByTestId("note-draft")).toContainText("locked copy", {
			timeout: 20_000,
		});
		await page.getByTestId("note-draft-discard").click();
		await expect(page.getByTestId("note-row")).toContainText("Newer");
		const locked = page.locator('[data-testid="note-row"][data-locked]');
		await expect(locked).toHaveCount(0);
	});

	test("an emptied note can be written again in the same editor", async ({
		page,
	}) => {
		const other = await openTogether(page);
		await page.getByTestId("note-text").fill("Second draft");
		await other.getByTestId("note-back").click();
		await expect(other.getByTestId("note-row")).toContainText("Second draft");
		await page.getByTestId("note-text").fill("");
		const name = other.getByTestId("note-row").locator("strong");
		await expect(name).toHaveText("Note");
		await other.reload();
		await other.getByTestId("home-notes").click();
		await other.getByTestId("note-row").click();
		await expect(other.getByTestId("note-text")).toHaveValue("");
		await page.getByTestId("note-text").fill("Rewritten");
		await page.getByTestId("note-back").click();
		await expect(page.getByTestId("note-row")).toContainText("Rewritten");
		// The editor that opened the blank still holds that older revision.
		await other.getByTestId("note-text").fill("From the blank");
		await other.getByTestId("note-draft-discard").click();
		await expect(other.getByTestId("note-row")).toContainText("Rewritten");
	});

	test("whitespace skips only a new draft, never a saved note", async ({
		page,
	}) => {
		await boot(page);
		await page.getByTestId("home-notes").click();
		const title = page.getByTestId("note-title");
		const text = page.getByTestId("note-text");
		const row = page.getByTestId("note-row");
		await page.getByTestId("note-new").click();
		await title.fill("   ");
		await text.fill(" \n ");
		await page.getByTestId("note-back").click();
		await expect(page.getByTestId("notes-empty")).toBeVisible();

		await page.getByTestId("note-new").click();
		await text.fill("Original");
		await page.getByTestId("note-back").click();
		await row.click();
		await title.fill("   ");
		await text.fill(" \n ");
		await page.getByTestId("note-back").click();
		await expect(row.locator("strong")).toHaveText("Note");
		await page.reload();
		await page.getByTestId("home-notes").click();
		await row.click();
		await expect(title).toHaveValue("   ");
		await expect(text).toHaveValue(" \n ");

		await page.getByTestId("note-more").click();
		await page.getByTestId("note-delete").click();
		await page.getByTestId("note-delete-ask").getByText("Cancel").click();
		await page.getByTestId("note-back").click();
		await expect(row.locator("strong")).toHaveText("Note");
		await row.click();
		await deleteOpenNote(page);
		await expect(page.getByTestId("notes-empty")).toBeVisible();
	});

	test("erasing the last stroke keeps the empty sketch after reload", async ({
		page,
	}) => {
		await boot(page);
		await page.getByTestId("home-notes").click();
		await page.getByTestId("note-new").click();
		await page.getByTestId("note-add-drawing").click();
		const sheet = page.getByTestId("note-sketch");
		const dot = { position: { x: 60, y: 50 } };
		await sheet.click(dot);
		await expect(sheet.locator("path")).toHaveCount(1);
		await page.getByTestId("note-back").click();
		const row = page.getByTestId("note-row");
		await expect(row.locator("strong")).toHaveText("Drawing");
		await row.click();
		await page.getByTestId("note-draw").click();
		await page.getByTestId("note-eraser").click();
		await sheet.click(dot);
		await expect(sheet.locator("path")).toHaveCount(0);
		await page.getByTestId("note-back").click();
		await expect(row.locator("strong")).toHaveText("Note");
		await page.reload();
		await page.getByTestId("home-notes").click();
		await row.click();
		await expect(sheet).toBeVisible();
		await expect(sheet.locator("path")).toHaveCount(0);
	});

	test("clearing the last words keeps the note locked after reload", async ({
		page,
	}) => {
		await boot(page);
		await page.getByTestId("home-notes").click();
		await page.getByTestId("note-new").click();
		const text = page.getByTestId("note-text");
		await text.fill("Locked words");
		await requestFirstLock(page);
		await expect(page.getByTestId("note-locked")).toBeVisible({
			timeout: 20_000,
		});
		await text.fill("");
		await page.getByTestId("note-back").click();
		const row = page.getByTestId("note-row");
		await expect(row).toHaveAttribute("data-locked", "true");
		await page.reload();
		await page.getByTestId("home-notes").click();
		await expect(row.locator("strong")).toHaveText("Locked note");
		await row.click();
		await page.getByTestId("notes-password").fill("wren-secret");
		await page.getByTestId("notes-password-go").click();
		await expect(page.getByTestId("note-locked")).toBeVisible({
			timeout: 20_000,
		});
		await expect(text).toHaveValue("");
		await deleteOpenNote(page);
		await expect(page.getByTestId("notes-empty")).toBeVisible();
	});

	test("a failed restore offers a retry without announcing success", async ({
		page,
	}) => {
		await boot(page);
		await page.getByTestId("home-notes").click();
		await page.getByTestId("notes-more").click();
		await page.getByTestId("notes-restore").click();
		const choose = async () => {
			await page.evaluate(() => {
				const backup = JSON.stringify({
					kind: "paperwren-notes",
					version: 3,
					notes: [
						{
							id: "restored",
							title: "Recovered",
							createdAt: 4,
							updatedAt: 5,
							blocks: [{ id: "text", kind: "text", text: "Practice" }],
						},
					],
					marks: [],
				});
				window.__paperwrenTestFile = new File([backup], "notes.json");
			});
			await page.getByTestId("notes-restore-go").click();
		};
		await refuseNextNoteWrite(page);
		await choose();
		await expect(page.getByTestId("notes-restore-ask")).toContainText(
			"Couldn't bring everything back",
		);
		await expect(page.getByTestId("notes-restore-go")).toHaveText("Try again");
		await expect(
			page.getByTestId("toast").filter({ hasText: "brought back" }),
		).toHaveCount(0);
		await choose();
		await expect(page.getByTestId("note-row")).toContainText("Recovered");
	});

	test("a failed list read offers Retry instead of an empty list", async ({
		page,
	}) => {
		await boot(page);
		await refuseNextRead(page, "paperwren.notes_v1");
		await page.getByTestId("home-notes").click();
		await expect(page.getByTestId("notes-retry")).toBeVisible();
		await expect(page.getByTestId("notes-empty")).toHaveCount(0);
		await page.getByTestId("notes-retry").click();
		await expect(page.getByTestId("notes-empty")).toBeVisible();
	});

	test("a failed repair hides stale summaries", async ({ page }) => {
		await boot(page, {
			notes_restore_v1: ["waiting"],
			notes_v1: [
				{ id: "waiting", title: "Stale", text: "", drawn: false, updatedAt: 1 },
			],
			note_waiting: {
				id: "waiting",
				title: "Repaired",
				createdAt: 1,
				updatedAt: 2,
				blocks: [{ id: "text", kind: "text", text: "Current" }],
			},
		});
		await refuseNextRead(page, "paperwren.note_waiting");
		await page.getByTestId("home-notes").click();
		await expect(page.getByTestId("notes-retry")).toBeVisible();
		await expect(page.getByTestId("note-row")).toHaveCount(0);
		await page.getByTestId("notes-retry").click();
		await expect(page.getByTestId("note-row")).toContainText("Repaired");
	});

	test("a failed backup read offers a fresh attempt", async ({ page }) => {
		await boot(page);
		await page.getByTestId("home-notes").click();
		await page.getByTestId("note-new").click();
		await page.getByTestId("note-text").fill("Keep this");
		await page.getByTestId("note-back").click();
		await expect(page.getByTestId("note-row")).toContainText("Keep this");
		await page.getByTestId("notes-more").click();
		await refuseNextRead(page, "paperwren.notes_v1");
		const downloads: string[] = [];
		page.on("download", (file) => downloads.push(file.suggestedFilename()));
		await page.getByTestId("notes-backup").click();
		const toast = page.getByTestId("toast");
		await expect(toast).toContainText("Couldn't prepare the backup");
		await expect(page.getByTestId("notes-backup-review")).toHaveCount(0);
		expect(downloads).toEqual([]);
		await toast.getByRole("button", { name: "Try again" }).click();
		await expect(page.getByTestId("backup-notes-count")).toHaveText("1");
		await expect(page.getByTestId("backup-documents-count")).toHaveText("0");
		const download = page.waitForEvent("download");
		await page.getByTestId("notes-backup-save").click();
		const saved = await download;
		expect(readFileSync(await saved.path(), "utf8")).toContain("Keep this");
		expect(downloads).toHaveLength(1);
	});

	test("a reader with only PDF marks can back up and restore them", async ({
		page,
	}) => {
		const key = "a".repeat(32);
		const doc = {
			key,
			name: "Reading.pdf",
			updatedAt: 5,
			note: "Check the final page",
			marks: [],
		};
		await boot(page, {
			marks_v1: [{ key, name: doc.name, count: 0, updatedAt: 5 }],
			[`marks_${key}`]: doc,
		});
		await page.getByTestId("home-notes").click();
		await expect(page.getByTestId("notes-empty")).toBeVisible();
		await page.getByTestId("notes-more").click();
		await page.getByTestId("notes-backup").click();
		await expect(page.getByTestId("backup-notes-count")).toHaveText("0");
		await expect(page.getByTestId("backup-documents-count")).toHaveText("1");
		const download = page.waitForEvent("download");
		await page.getByTestId("notes-backup-save").click();
		const contents = readFileSync(await (await download).path(), "utf8");
		expect(JSON.parse(contents)).toMatchObject({ notes: [], marks: [doc] });
		await page.evaluate(
			({ key, contents }) => {
				localStorage.removeItem("paperwren.marks_v1");
				localStorage.removeItem(`paperwren.marks_${key}`);
				window.__paperwrenTestFile = new File([contents], "backup.json");
			},
			{ key, contents },
		);
		await page.getByTestId("notes-more").click();
		await page.getByTestId("notes-restore").click();
		await page.getByTestId("notes-restore-go").click();
		await expect(page.getByTestId("toast")).toContainText(
			"Marks restored for 1 PDF",
		);
		expect(
			await page.evaluate(
				(key) => JSON.parse(localStorage[`paperwren.marks_${key}`]),
				key,
			),
		).toMatchObject(doc);
	});

	test("an empty store offers no backup file", async ({ page }) => {
		await boot(page);
		await page.getByTestId("home-notes").click();
		await page.getByTestId("notes-more").click();
		await page.getByTestId("notes-backup").click();
		await expect(page.getByTestId("toast")).toContainText(
			"nothing to back up yet",
		);
		await expect(page.getByTestId("notes-backup-review")).toHaveCount(0);
	});

	async function blockNoteWrites(page: Page) {
		await page.evaluate(() => {
			const set = Storage.prototype.setItem;
			Storage.prototype.setItem = function (key, value) {
				if (key.startsWith("paperwren.note_") && !sessionStorage.space)
					throw new DOMException("full", "QuotaExceededError");
				return set.call(this, key, value);
			};
		});
	}

	test("a full disk needs explicit discard or a successful retry", async ({
		page,
	}) => {
		await boot(page);
		await page.getByTestId("home-notes").click();
		await page.getByTestId("note-new").click();
		await blockNoteWrites(page);
		await page.getByTestId("note-text").fill("Keep trying");
		await page.getByTestId("note-back").click();
		await page.getByTestId("note-draft-keep").click();
		await page.getByTestId("note-text").fill("Keep trying again");
		await page.getByTestId("note-back").click();
		await expect(page.getByTestId("note-draft-retry")).toBeVisible();
		await expect(page.getByTestId("note-text")).toHaveValue(
			"Keep trying again",
		);
		await page.evaluate(() => sessionStorage.setItem("space", "1"));
		await page.getByTestId("note-draft-retry").click();
		await expect(page.getByTestId("note-row")).toContainText(
			"Keep trying again",
		);
	});

	test("Escape and Ctrl+W keep a failed draft through file recovery", async ({
		page,
	}) => {
		await boot(page, {}, "?desktop");
		await page.getByTestId("home-notes").click();
		await page.getByTestId("note-new").click();
		await blockNoteWrites(page);
		const field = page.getByTestId("note-text");
		await field.fill("First attempt");
		await page.keyboard.press("Escape");
		await expect(page.getByTestId("note-draft-export")).toBeVisible();
		await page.keyboard.press("Escape");
		await field.fill("Latest edits");
		await page.keyboard.press("Control+w");
		const download = page.waitForEvent("download");
		await page.getByTestId("note-draft-export").click();
		const saved = await download;
		const file = JSON.parse(readFileSync(await saved.path(), "utf8"));
		expect(file).toMatchObject({
			version: 3,
			notes: [{ blocks: [{ text: "Latest edits" }] }],
			marks: [],
		});
		await expect(page.getByTestId("note-draft")).toContainText(
			"Download started",
		);
		await page.getByTestId("note-draft-keep").click();
		await expect(field).toHaveValue("Latest edits");
		await page.keyboard.press("Control+w");
		await page.getByTestId("note-draft-discard").click();
		await expect(page.getByTestId("home")).toBeVisible();
		expect(
			await page.evaluate(() => localStorage.getItem("paperwren.notes_v1")),
		).toBeNull();
	});

	test("idle lock keeps the last edit if autosave fails", async ({ page }) => {
		await page.clock.install();
		await boot(page);
		await page.getByTestId("home-notes").click();
		await page.getByTestId("note-new").click();
		const text = page.getByTestId("note-text");
		await text.fill("On disk");
		await requestFirstLock(page);
		await expect(page.getByTestId("note-locked")).toBeVisible({
			timeout: 20_000,
		});
		await blockNoteWrites(page);
		await text.fill("After the last successful save");
		await page.clock.fastForward(301_000);
		const paused = page.getByTestId("note-paused");
		await expect(paused).toBeVisible();
		await expect(text).toHaveCount(0);
		await paused.getByRole("button", { name: "Unlock notes" }).click();
		await page.getByTestId("notes-password").fill("wren-secret");
		await page.getByTestId("notes-password-go").click();
		await page.getByTestId("note-draft-keep").click();
		await expect(text).toHaveValue("After the last successful save");
	});

	test("a locked draft stays sealed in a file and survives hiding", async ({
		page,
	}) => {
		await boot(page);
		await page.getByTestId("home-notes").click();
		await page.getByTestId("note-new").click();
		await page.getByTestId("note-text").fill("Original");
		await requestFirstLock(page);
		await expect(page.getByTestId("note-locked")).toBeVisible({
			timeout: 20_000,
		});
		await blockNoteWrites(page);
		await page.getByTestId("note-title").fill("Private title");
		await page.getByTestId("note-text").fill("Private edit");
		await page.getByTestId("note-back").click();
		const download = page.waitForEvent("download");
		await page.getByTestId("note-draft-export").click();
		const saved = await download;
		expect(saved.suggestedFilename()).not.toContain("Private");
		const contents = readFileSync(await saved.path(), "utf8");
		expect(contents).not.toContain("Private");
		expect(JSON.parse(contents)).toMatchObject({
			notes: [{ locked: true }],
			lock: { salt: expect.any(String) },
		});
		await page.evaluate(() => {
			Object.defineProperty(document, "hidden", {
				configurable: true,
				value: true,
			});
			document.dispatchEvent(new Event("visibilitychange"));
		});
		await expect(page.getByTestId("note-paused")).toBeVisible();
		await expect(page.getByTestId("note-editor")).toHaveCount(0);
		expect(
			await page.evaluate(() => JSON.stringify(localStorage)),
		).not.toContain("Private");
		await page.evaluate(() => {
			Reflect.deleteProperty(document, "hidden");
			document.dispatchEvent(new Event("visibilitychange"));
		});
		await page
			.getByTestId("note-paused")
			.getByRole("button", { name: "Unlock notes" })
			.click();
		await page.getByTestId("notes-password").fill("wren-secret");
		await page.getByTestId("notes-password-go").click();
		await page.getByTestId("note-draft-keep").click();
		await expect(page.getByTestId("note-text")).toHaveValue("Private edit");
		await page.evaluate(() => sessionStorage.setItem("space", "1"));
		await page.getByTestId("note-back").click();
		await expect(page.getByTestId("note-row")).toContainText("Private title");
	});

	test("a note keeps itself, and is found again", async ({ page }) => {
		await boot(page);
		await page.getByTestId("home-notes").click();
		await expect(page.getByTestId("notes-empty")).toBeVisible();

		await page.getByTestId("note-new").click();
		await page.getByTestId("note-title").fill("Lecture 4");
		await page.getByTestId("note-text").first().fill("Mitochondria");
		await page.getByTestId("note-add-drawing").click();
		const sheet = await page.getByTestId("note-sketch").boundingBox();
		if (!sheet) throw new Error("no sheet");
		await page.mouse.move(sheet.x + 40, sheet.y + 40);
		await page.mouse.down();
		await page.mouse.move(sheet.x + 120, sheet.y + 90, { steps: 4 });
		await page.mouse.up();
		await page.getByTestId("note-back").click();

		await expect(page.getByTestId("note-row")).toContainText("Lecture 4");
		await page.getByTestId("notes-search").fill("ribosome");
		await expect(page.getByTestId("note-row")).toHaveCount(0);
		await page.getByTestId("notes-search").fill("MITOCHONDRIA");
		await expect(page.getByTestId("note-row")).toHaveCount(1);

		await page.reload();
		await page.getByTestId("home-notes").click();
		await page.getByTestId("note-row").click();
		await expect(page.getByTestId("note-title")).toHaveValue("Lecture 4");
		await expect(page.locator('[data-testid="note-sketch"] path')).toHaveCount(
			1,
		);

		await page.getByTestId("note-more").click();
		const download = page.waitForEvent("download");
		await page.getByTestId("note-pdf").click();
		expect((await download).suggestedFilename()).toBe("Lecture 4.pdf");
	});

	test("drawing Undo leaves words typed since", async ({ page }) => {
		await boot(page);
		await page.getByTestId("home-notes").click();
		await page.getByTestId("note-new").click();
		await page.getByTestId("note-text").first().fill("Before the drawing");
		await page.getByTestId("note-add-drawing").click();
		const sheet = await page.getByTestId("note-sketch").boundingBox();
		if (!sheet) throw new Error("no sheet");
		await page.mouse.move(sheet.x + 40, sheet.y + 40);
		await page.mouse.down();
		await page.mouse.move(sheet.x + 120, sheet.y + 90, { steps: 4 });
		await page.mouse.up();
		const strokes = page.locator('[data-testid="note-sketch"] path');
		await expect(strokes).toHaveCount(1);
		await page.getByTestId("note-draw-done").click();
		await page.getByTestId("note-text").last().fill("After the drawing");
		await page.getByTestId("note-draw").click();
		await page.getByTestId("note-undo").click();
		await expect(strokes).toHaveCount(0);
		await expect(page.getByTestId("note-text").last()).toHaveValue(
			"After the drawing",
		);
		await expect(page.getByTestId("note-undo")).toBeDisabled();

		// And it is written down that way.
		await page.getByTestId("note-draw-done").click();
		await page.getByTestId("note-back").click();
		await page.getByTestId("note-row").click();
		await expect(page.getByTestId("note-text").last()).toHaveValue(
			"After the drawing",
		);
		await expect(strokes).toHaveCount(0);
	});

	test("an empty note leaves nothing behind", async ({ page }) => {
		await boot(page);
		await page.getByTestId("home-notes").click();
		await page.getByTestId("note-new").click();
		await page.getByTestId("note-back").click();
		await expect(page.getByTestId("notes-empty")).toBeVisible();
	});

	test("a deleted note is gone", async ({ page }) => {
		await boot(page);
		await page.getByTestId("home-notes").click();
		await page.getByTestId("note-new").click();
		await page.getByTestId("note-title").fill("Shopping");
		await page.getByTestId("note-more").click();
		await page.getByTestId("note-delete").click();
		await page.getByTestId("note-delete-go").click();
		await expect(page.getByTestId("notes-empty")).toBeVisible();
	});

	test("a forgotten password is not a dead end", async ({ page }) => {
		await boot(page);
		await page.getByTestId("home-notes").click();
		const row = page.getByTestId("note-row");
		const wait = { timeout: 20_000 };
		for (const words of ["Open words", "First secret", "Second secret"]) {
			await page.getByTestId("note-new").click();
			await page.getByTestId("note-text").fill(words);
			if (words === "First secret") await requestFirstLock(page);
			else if (words === "Second secret") {
				await page.getByTestId("note-more").click();
				await page.getByTestId("note-lock").click();
			}
			if (words !== "Open words")
				await expect(page.getByTestId("note-locked")).toBeVisible(wait);
			await page.getByTestId("note-back").click();
		}
		await page.reload();
		await page.getByTestId("home-notes").click();
		await expect(row).toHaveCount(3);

		// One of them, from the list, after a question.
		await page.getByTestId("note-locked-delete").first().click();
		await page.getByTestId("note-locked-ask").getByText("Cancel").click();
		await expect(row).toHaveCount(3);
		await page.getByTestId("note-locked-delete").first().click();
		await page.getByTestId("note-locked-delete-go").click();
		await expect(row).toHaveCount(2);

		// The rest with the password, and the open note stays.
		await row.filter({ hasText: "Locked note" }).click();
		await page.getByTestId("notes-forgot").click();
		await expect(page.getByTestId("notes-forgot-ask")).toContainText(
			"deleted for good",
		);
		await page.getByTestId("notes-forgot-go").click();
		await expect(row).toHaveCount(1);
		await expect(row).toContainText("Open words");
		expect(
			await page.evaluate(
				() => JSON.parse(localStorage["paperwren.notes_lock_v1"]).lock,
			),
		).toBeNull();
		// A new one can be set.
		await row.click();
		await requestFirstLock(page);
		await expect(page.getByTestId("note-locked")).toBeVisible(wait);
	});

	test("the Notes password can be changed", async ({ page }) => {
		await boot(page);
		await page.getByTestId("home-notes").click();
		await page.getByTestId("note-new").click();
		await page.getByTestId("note-text").fill("Kept words");
		await requestFirstLock(page);
		const wait = { timeout: 20_000 };
		await expect(page.getByTestId("note-locked")).toBeVisible(wait);
		await page.getByTestId("note-back").click();
		await page.getByTestId("notes-more").click();
		await page.getByTestId("notes-change-password").click();
		await page.getByTestId("notes-old-password").fill("not-the-one");
		await page.getByTestId("notes-new-password").fill("another-secret");
		await page.getByTestId("notes-new-password-again").fill("another-secret");
		await page.getByTestId("notes-set-password-go").click();
		await expect(page.getByTestId("notes-set-password")).toContainText(
			"That password didn't work",
			wait,
		);
		await page.getByTestId("notes-old-password").fill("wren-secret");
		await page.getByTestId("notes-set-password-go").click();
		await expect(page.getByTestId("notes-set-password")).toHaveCount(0, wait);

		await page.reload();
		await page.getByTestId("home-notes").click();
		await page.getByTestId("note-row").click();
		await page.getByTestId("notes-password").fill("wren-secret");
		await page.getByTestId("notes-password-go").click();
		await expect(page.getByTestId("notes-unlock")).toContainText(
			"That password didn't work",
			wait,
		);
		await page.getByTestId("notes-password").fill("another-secret");
		await page.getByTestId("notes-password-go").click();
		await expect(page.getByTestId("note-text")).toHaveValue("Kept words", wait);
	});

	test("search finds a word at the end of a long note", async ({ page }) => {
		await boot(page);
		await page.getByTestId("home-notes").click();
		await page.getByTestId("note-new").click();
		await page.getByTestId("note-title").fill("Long");
		await page
			.getByTestId("note-text")
			.fill(`${"start ".repeat(1000)}the hidden wren`);
		await page.getByTestId("note-back").click();
		await expect(page.getByTestId("note-row")).toHaveCount(1);
		await page.getByTestId("notes-search").fill("hidden wren");
		await expect(page.getByTestId("note-row")).toContainText("Long");
		await page.getByTestId("notes-search").fill("hidden robin");
		await expect(page.getByTestId("note-row")).toHaveCount(0);
	});

	test("a backup from Settings moves to another device", async ({ page }) => {
		const png =
			"data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==";
		const place = {
			kind: "pdf",
			page: 2,
			top: 700,
			left: 0,
			scale: "auto",
			rotation: 0,
		};
		await boot(page, {
			bookmarks_v1: { gone: [{ id: "b", label: "Page 2", position: place }] },
			signatures_v2: [{ id: "s", w: 20, h: 8, created: 1 }],
			sig_s: png,
		});
		await page.getByTestId("open-settings").click();
		await page.getByTestId("section-files").click();
		await page.getByTestId("settings-backup").click();
		await expect(page.getByTestId("backup-bookmarks-count")).toHaveText("1");
		// Signatures only when asked for.
		await expect(page.getByTestId("backup-signatures")).not.toBeChecked();
		const save = async () => {
			const download = page.waitForEvent("download");
			await page.getByTestId("notes-backup-save").click();
			return readFileSync(await (await download).path(), "utf8");
		};
		expect(await save()).not.toContain("iVBORw0KGgo");
		await page.getByTestId("settings-backup").click();
		await page.getByTestId("backup-signatures").check();
		const file = await save();
		expect(JSON.parse(file).signatures).toMatchObject([{ id: "s", src: png }]);

		// There, by opening the file itself.
		await page.getByTestId("settings-back").click();
		await page.evaluate((file) => {
			for (const key of ["signatures_v2", "sig_s"])
				localStorage.removeItem(`paperwren.${key}`);
			window.__paperwrenTestFile = new File([file], "backup.json");
		}, file);
		await page.getByTestId("open-file").first().click();
		await expect(page.getByTestId("notes-restore-ask")).toContainText(
			"is a Paperwren backup",
		);
		await page.getByTestId("notes-restore-go").click();
		await expect(page.getByTestId("toast")).toContainText(
			"1 signature or stamp brought back",
		);
		expect(
			await page.evaluate(() => localStorage["paperwren.sig_s"]),
		).toContain("iVBORw0KGgo");
	});

	test("a locked note keeps its words out of the list and the store", async ({
		page,
	}) => {
		await boot(page);
		await page.getByTestId("home-notes").click();
		await page.getByTestId("note-new").click();
		await page.getByTestId("note-title").fill("Bank");
		await page.getByTestId("note-text").first().fill("Hint: the river");
		await page.getByTestId("note-more").click();
		await page.getByTestId("note-lock").click();

		// The password is set twice, and only once the loss is understood.
		await page.getByTestId("notes-new-password").fill("wren-secret");
		await page.getByTestId("notes-new-password-again").fill("wren-secret");
		await expect(page.getByTestId("notes-set-password-go")).toBeDisabled();
		await page.getByTestId("notes-password-understood").check();
		await page.getByTestId("notes-set-password-go").click();
		await expect(page.getByTestId("note-locked")).toBeVisible({
			timeout: 20_000,
		});
		await page.getByTestId("note-back").click();

		const row = page.getByTestId("note-row");
		await expect(row).toHaveAttribute("data-locked", "true");
		await page.getByTestId("notes-lock").click();
		await expect(row).toContainText("Locked note");
		await expect(row).not.toContainText("Bank");
		await page.getByTestId("notes-search").fill("river");
		await expect(row).toHaveCount(0);
		await page.getByTestId("notes-search").fill("");

		const kept = await page.evaluate(() =>
			Object.keys(localStorage)
				.filter((key) => key.startsWith("paperwren.note"))
				.map((key) => localStorage.getItem(key))
				.join("\n"),
		);
		expect(kept).not.toContain("river");
		expect(kept).not.toContain("Bank");

		await page.reload();
		await page.getByTestId("home-notes").click();
		await expect(row).toContainText("Locked note");
		await row.click();
		await page.getByTestId("notes-password").fill("not-the-one");
		await page.getByTestId("notes-password-go").click();
		await expect(page.getByTestId("notes-unlock")).toContainText(
			"That password didn't work",
			{ timeout: 20_000 },
		);
		await page.getByTestId("notes-password").fill("wren-secret");
		await page.getByTestId("notes-password-go").click();
		await expect(page.getByTestId("note-title")).toHaveValue("Bank", {
			timeout: 20_000,
		});
		await expect(page.getByTestId("note-text").first()).toHaveValue(
			"Hint: the river",
		);
	});
});

test.describe("more tools", () => {
	test("Compress says when a file cannot get smaller", async ({ page }) => {
		await boot(page);
		await page.getByTestId("open-tools").click();
		await page.getByTestId("tool-compress").click();
		const b64 = readFileSync("fixtures/sample.pdf").toString("base64");
		await page.evaluate((b64) => {
			const bytes = Uint8Array.from(atob(b64), (c) => c.charCodeAt(0));
			window.__paperwrenTestFile = new File([bytes], "sample.pdf");
		}, b64);
		await page.getByTestId("tool-add").click();
		await page.getByTestId("tool-go").click();
		await expect(page.getByTestId("compress-outcome")).toContainText(
			"no copy was made",
		);
	});
});
