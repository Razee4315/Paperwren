import { type Page, expect, test } from "@playwright/test";
import { boot, longPdf, openFixture, openReadingAids } from "./helpers";

/** The buttons of the viewer's bars that are not whole on the screen, or
 * lie under the window's own buttons. */
const lost = (page: Page) =>
	page.evaluate(() => {
		const own = document
			.querySelector("[data-testid=window-controls]")
			?.getBoundingClientRect();
		return [
			...document.querySelectorAll<HTMLElement>(
				"[data-testid=viewer] :is(header, footer) button",
			),
		]
			.filter((el) => el.getClientRects().length)
			.filter((el) => {
				const box = el.getBoundingClientRect();
				return (
					box.left < 0 ||
					box.right > innerWidth ||
					(own && box.top < own.bottom && box.right > own.left + 1)
				);
			})
			.map((el) => el.dataset.testid ?? el.getAttribute("aria-label"));
	});
const boxOf = async (page: Page, id: string) => {
	const box = await page.getByTestId(id).boundingBox();
	if (!box) throw new Error(`${id} is not on the screen`);
	return box;
};

const FILES = [
	["sample.pdf", "pdf-scale"],
	["sample.docx", "doc-scale"],
	["sample.pptx", "slides-scale"],
	["sample.png", "image-scale"],
];

for (const width of [320, 412, 600, 800]) {
	test(`a desktop window ${width}px wide shows every button and the name`, async ({
		page,
	}) => {
		await page.setViewportSize({ width, height: 600 });
		for (const [file, ready] of FILES) {
			await boot(page, {}, "?desktop&frame");
			await openFixture(page, file);
			await expect(page.getByTestId(ready)).toBeVisible({ timeout: 20_000 });
			expect(await lost(page), file).toEqual([]);
			const stem = await page
				.getByTestId("viewer")
				.locator("header")
				.getByText("sample", { exact: true })
				.boundingBox();
			expect(stem?.width ?? 0, file).toBeGreaterThan(15);
		}
	});
}

for (const language of ["en", "ru"]) {
	test(`a 320px phone keeps every button of the bars (${language})`, async ({
		page,
	}) => {
		await page.setViewportSize({ width: 320, height: 640 });
		for (const [file, ready] of FILES) {
			await boot(page, { settings_v2: { language } });
			await openFixture(page, file);
			await expect(page.getByTestId(ready)).toBeVisible({ timeout: 20_000 });
			expect(await lost(page), file).toEqual([]);
		}
	});
}

test("find has room to type on a phone, and Back closes it first", async ({
	page,
}) => {
	await page.setViewportSize({ width: 320, height: 640 });
	await boot(page);
	await openFixture(page, "sample.pdf");
	await expect(page.getByTestId("pdf-page")).toHaveText("1 / 3", {
		timeout: 20_000,
	});
	const before = await boxOf(page, "viewer-body");
	await page.getByTestId("pdf-find").click();
	await page.getByTestId("find-input").fill("test page");
	await expect(page.getByTestId("find-count")).toHaveText("1 of 3", {
		timeout: 10_000,
	});
	expect((await boxOf(page, "find-input")).width).toBeGreaterThan(200);
	expect(await lost(page)).toEqual([]);
	// It stands where the name was, so the document loses one row, not two.
	const after = await boxOf(page, "viewer-body");
	expect(before.height - after.height).toBeLessThan(56);
	await page.goBack();
	await expect(page.getByTestId("find-input")).toHaveCount(0);
	await expect(page.getByTestId("pdf-find")).toBeVisible();
});

test("find brings a word into view on a page zoomed in on a phone", async ({
	page,
}) => {
	await page.setViewportSize({ width: 375, height: 812 });
	await boot(page);
	await page.evaluate((text) => {
		window.__paperwrenTestFile = new File([text], "long.pdf");
	}, longPdf(3));
	await page.getByTestId("open-file").click();
	await expect(page.getByTestId("pdf-page")).toHaveText("1 / 3", {
		timeout: 20_000,
	});
	for (let i = 0; i < 8; i++) await page.getByTestId("pdf-zoom-in").click();
	await expect(page.getByTestId("pdf-scale")).toHaveText(/^[2-9]\d\d%$/);
	await page.getByTestId("pdf-find").click();
	await page.getByTestId("find-input").fill("page 2");
	await expect(page.getByTestId("find-count")).toHaveText("1 of 1");
	const word = page.locator(".textLayer .highlight.selected");
	await expect
		.poll(async () => {
			const box = await word.boundingBox();
			return !!box && box.x >= 0 && box.x + box.width <= 375;
		})
		.toBe(true);
});

test("find on a desktop covers nothing of the document", async ({ page }) => {
	await page.setViewportSize({ width: 1000, height: 700 });
	await boot(page, {}, "?desktop&frame");
	await openFixture(page, "sample.xlsx");
	await expect(page.getByTestId("sheet-grid")).toBeVisible({ timeout: 20_000 });
	await page.getByTestId("sheet-find").click();
	const find = await page.getByRole("search").boundingBox();
	const body = await boxOf(page, "viewer-body");
	expect((find?.y ?? 0) + (find?.height ?? 0)).toBeLessThanOrEqual(body.y);
	// Nothing of the sheet is painted over the field either.
	const input = await boxOf(page, "find-input");
	expect(
		await page.evaluate(
			([x, y]) => document.elementFromPoint(x, y)?.getAttribute("data-testid"),
			[input.x + 8, input.y + 3],
		),
	).toBe("find-input");
});

test("a PDF's menu opens with what people use most", async ({ page }) => {
	await page.setViewportSize({ width: 375, height: 812 });
	await boot(page);
	await openFixture(page, "sample.pdf");
	await expect(page.getByTestId("pdf-page")).toHaveText("1 / 3", {
		timeout: 20_000,
	});
	await page.getByTestId("file-more").click();
	for (const id of [
		"pdf-fill-sign",
		"pdf-mark-up",
		"file-print",
		"file-share",
		"file-rename",
		"file-details-open",
	]) {
		// The sheet slides up first.
		await expect
			.poll(async () => {
				const box = await boxOf(page, id);
				return box.y + box.height;
			}, id)
			.toBeLessThan(400);
	}
});

for (const [query, size] of [
	["", { width: 375, height: 812 }],
	["", { width: 812, height: 375 }],
	["?desktop&frame", { width: 320, height: 480 }],
	["?desktop&frame", { width: 1280, height: 800 }],
] as const) {
	test(`the reading pen's controls are off the page, ${query || "phone"} ${size.width}`, async ({
		page,
	}) => {
		await page.setViewportSize(size);
		await boot(page, {}, query);
		await openFixture(page, "sample.pdf");
		await expect(page.locator(".pdfViewer canvas").first()).toBeVisible({
			timeout: 20_000,
		});
		await openReadingAids(page);
		await page.getByTestId("pdf-reading-pen").click();
		const bar = await boxOf(page, "reading-pen-bar");
		const pages = await boxOf(page, "pdf-scroll");
		const apart =
			bar.y + bar.height <= pages.y + 1 ||
			bar.y >= pages.y + pages.height - 1 ||
			bar.x >= pages.x + pages.width - 1;
		expect(apart).toBe(true);
		expect(await lost(page)).toEqual([]);
		await page.getByTestId("reading-pen-ink-1").click();
		await expect(page.getByTestId("reading-pen-ink-1")).toHaveAttribute(
			"aria-checked",
			"true",
		);
		await page.getByTestId("reading-pen-close").click();
		await expect(page.getByTestId("reading-pen-bar")).toHaveCount(0);
	});
}

test("the bar over a selection shows every tool on a 320px phone", async ({
	page,
}) => {
	await page.setViewportSize({ width: 320, height: 640 });
	await boot(page);
	await openFixture(page, "sample.pdf");
	const line = page.locator(".textLayer span", { hasText: "test page" });
	await expect(line.first()).toBeVisible({ timeout: 20_000 });
	await line.first().evaluate((el) => {
		getSelection()?.selectAllChildren(el);
	});
	const bar = page.getByTestId("selection-bar");
	await expect(bar).toBeVisible();
	for (const button of await bar.getByRole("button").all()) {
		const box = await button.boundingBox();
		expect(box?.width).toBeGreaterThanOrEqual(44);
		expect(box?.height).toBeGreaterThanOrEqual(44);
		expect(box?.x).toBeGreaterThanOrEqual(0);
		expect((box?.x ?? 0) + (box?.width ?? 0)).toBeLessThanOrEqual(320);
	}
});

test("the page counter reads 1 / 3 in Arabic too", async ({ page }) => {
	await boot(page, { settings_v2: { language: "ar" } });
	await openFixture(page, "sample.pdf");
	const pill = page.getByTestId("pdf-page");
	await expect(pill).toHaveText("1 / 3", { timeout: 20_000 });
	const [first, last] = await pill.evaluate((el) => {
		const walk = document.createTreeWalker(el, NodeFilter.SHOW_TEXT);
		const at: number[] = [];
		while (walk.nextNode()) {
			const text = walk.currentNode as Text;
			for (let i = 0; i < text.length; i++) {
				if (!/\d/.test(text.data[i])) continue;
				const range = document.createRange();
				range.setStart(text, i);
				range.setEnd(text, i + 1);
				at.push(range.getBoundingClientRect().left);
			}
		}
		return at;
	});
	expect(first).toBeLessThan(last);
});
