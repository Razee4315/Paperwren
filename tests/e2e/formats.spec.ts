import { readFileSync } from "node:fs";
import { type Locator, type Page, expect, test } from "@playwright/test";
import { boot, openBytes, openFixture } from "./helpers";

test("vCard contacts open, copy, find and sniff with Unicode names", async ({
	page,
	context,
}) => {
	await context.grantPermissions(["clipboard-read", "clipboard-write"]);
	await boot(page);
	await openFixture(page, "contacts-40.vcf", "contacts.wrong");
	const cards = page.getByTestId("contact-card");
	await expect(cards).toHaveCount(2);
	await expect(cards.first()).toContainText("Aisha Khan");
	await expect(cards.nth(1)).toContainText("Rafael Silva");
	await expect(cards.first()).toContainText("+92 300 1234567");
	await expect(cards.first()).toContainText("Phone· Mobile");
	await expect(cards.first()).toContainText("Address· Work");
	await cards
		.first()
		.getByRole("button")
		.filter({ hasText: "aisha@example.com" })
		.click();
	await expect
		.poll(() => page.evaluate(() => navigator.clipboard.readText()))
		.toBe("aisha@example.com");
	await page
		.getByRole("button", { name: "Find in document", exact: true })
		.click();
	await page.getByTestId("find-input").fill("Rafael");
	await expect(page.getByTestId("find-count")).toContainText("1");
	await page.getByRole("button", { name: "Close find" }).click();
	await page.getByTestId("viewer-back").click();
	await openFixture(page, "contacts-21.vcf");
	await expect(page.getByTestId("contact-card")).toContainText("عائشہ خان");
	await page.getByTestId("viewer-back").click();
	await openFixture(page, "contacts-30.vcf");
	await expect(page.getByTestId("contact-photo")).toBeVisible();
	expect(
		await page
			.getByTestId("contact-photo")
			.evaluate(
				(img: HTMLImageElement) => img.complete && img.naturalWidth > 0,
			),
	).toBe(true);
});

test("on Android a contact can be called or written to, in the phone's own apps", async ({
	page,
}) => {
	await boot(page);
	// No shell to hand them to: only Copy.
	await openFixture(page, "contacts-40.vcf");
	await expect(page.getByTestId("contact-card")).toHaveCount(2);
	await expect(page.getByTestId("contact-call")).toHaveCount(0);
	await page.getByTestId("viewer-back").click();
	await page.evaluate(() => {
		const asked: string[] = [];
		(window as unknown as { __asked: string[] }).__asked = asked;
		window.__paperwrenAndroidExtras = {
			reach: (kind: string, to: string) => {
				asked.push(`${kind}:${to}`);
				return kind === "tel";
			},
		} as unknown as typeof window.__paperwrenAndroidExtras;
	});
	await openFixture(page, "contacts-40.vcf");
	await page.getByTestId("contact-call").first().click();
	await page.getByTestId("contact-email").first().click();
	await expect(
		page.getByText("No app on this phone can do that"),
	).toBeVisible();
	expect(
		await page.evaluate(
			() => (window as unknown as { __asked: string[] }).__asked,
		),
	).toEqual(["tel:+923001234567", "mailto:aisha@example.com"]);
});

/** How many pixels of a canvas differ from its corner: a drawn model
 * has some, an empty room has none. */
async function inkOf(page: Page, canvas: Locator): Promise<number> {
	const png = (await canvas.screenshot()).toString("base64");
	return page.evaluate(async (b64) => {
		const image = new Image();
		image.src = `data:image/png;base64,${b64}`;
		await image.decode();
		const flat = document.createElement("canvas");
		flat.width = image.width;
		flat.height = image.height;
		const context = flat.getContext("2d");
		if (!context) return 0;
		context.drawImage(image, 0, 0);
		const { data } = context.getImageData(0, 0, flat.width, flat.height);
		let ink = 0;
		for (let i = 0; i < data.length; i += 4)
			if (
				Math.abs(data[i] - data[0]) +
					Math.abs(data[i + 1] - data[1]) +
					Math.abs(data[i + 2] - data[2]) >
				24
			)
				ink++;
		return ink;
	}, png);
}

const hasWebGL = (page: Page) =>
	page.evaluate(() => !!document.createElement("canvas").getContext("webgl2"));

test("a 3D model opens, turns, zooms, plays and resets", async ({ page }) => {
	const errors: string[] = [];
	page.on("pageerror", (e) => errors.push(e.message));
	page.on("console", (m) => {
		if (m.type() === "error") errors.push(m.text());
	});
	await boot(page);
	test.skip(!(await hasWebGL(page)), "this browser cannot draw WebGL");
	await openFixture(page, "model-animated.glb");
	const stage = page.getByTestId("model-stage");
	await expect(stage).toHaveAttribute("data-phase", "ready", {
		timeout: 20_000,
	});
	const canvas = page.getByTestId("model-canvas");
	await expect(canvas).toBeVisible();
	expect(await inkOf(page, canvas)).toBeGreaterThan(2000);

	// Dragging turns it, and Reset view frames it again. The bars that
	// come with the model change the room's size once; wait for that.
	await expect
		.poll(async () => {
			const seen = await stage.getAttribute("data-view");
			await page.waitForTimeout(250);
			return seen === (await stage.getAttribute("data-view"));
		})
		.toBe(true);
	const first = await stage.getAttribute("data-view");
	const box = (await canvas.boundingBox()) ?? {
		x: 0,
		y: 0,
		width: 0,
		height: 0,
	};
	const [x, y] = [box.x + box.width / 2, box.y + box.height / 2];
	await page.mouse.move(x, y);
	await page.mouse.down();
	await page.mouse.move(x + 90, y + 30, { steps: 6 });
	await page.mouse.up();
	await expect(stage).not.toHaveAttribute("data-view", first ?? "");
	await page.getByTestId("model-reset").click();
	await expect(stage).toHaveAttribute("data-view", first ?? "");

	// Zoom from the shared control; its level is a share of the first fit.
	const scale = page.getByTestId("model-scale");
	await expect(scale).toContainText("Fit");
	await page.getByTestId("model-zoom-in").click();
	await expect(scale).toContainText("125%");
	await page.getByTestId("model-zoom-out").click();
	await page.getByTestId("model-zoom-out").click();
	await expect(scale).toContainText("80%");
	await scale.click();
	await expect(scale).toContainText("Fit");
	await expect(stage).toHaveAttribute("data-view", first ?? "");

	// The keys: an arrow turns it, + comes closer, 0 goes back.
	await page.keyboard.press("ArrowRight");
	await expect(stage).not.toHaveAttribute("data-view", first ?? "");
	await page.keyboard.press("+");
	await expect(scale).toContainText("125%");
	await page.keyboard.press("0");
	await expect(stage).toHaveAttribute("data-view", first ?? "");

	// It plays from the start; paused, the picture holds still.
	const play = page.getByTestId("model-play");
	await expect(play).toHaveAttribute("data-playing", "");
	const before = await canvas.screenshot();
	await expect
		.poll(async () => !(await canvas.screenshot()).equals(before))
		.toBe(true);
	await play.click();
	await expect(play).not.toHaveAttribute("data-playing", "");
	await page.waitForTimeout(300);
	const held = await canvas.screenshot();
	await page.waitForTimeout(500);
	expect((await canvas.screenshot()).equals(held)).toBe(true);

	// What the file holds is in its details.
	await page.getByTestId("file-more").click();
	await page.getByTestId("file-details-open").click();
	const details = page.getByTestId("file-details");
	await expect(details).toContainText("Triangles");
	await expect(details).toContainText("12");
	await expect(details).toContainText("Animations");
	await details.getByRole("button", { name: "Done" }).click();

	await page.getByTestId("viewer-back").click();
	await expect(page.getByTestId("viewer")).toBeHidden();
	expect(errors).toEqual([]);
});

test("a still model, named with no extension, has no play button", async ({
	page,
}) => {
	await boot(page);
	test.skip(!(await hasWebGL(page)), "this browser cannot draw WebGL");
	await openFixture(page, "model.glb", "download");
	await expect(page.getByTestId("model-stage")).toHaveAttribute(
		"data-phase",
		"ready",
		{ timeout: 20_000 },
	);
	await expect(page.getByTestId("model-reset")).toBeVisible();
	await expect(page.getByTestId("model-play")).toHaveCount(0);
});

for (const [file, words] of [
	["model-truncated.glb", "damaged"],
	["model-compressed.glb", "Draco"],
	["model-external.glb", "never fetches"],
]) {
	test(`${file} says why it is not shown`, async ({ page }) => {
		const asked: string[] = [];
		page.on("request", (r) => {
			if (r.url().includes("example.invalid")) asked.push(r.url());
		});
		await boot(page);
		await openFixture(page, file);
		const error = page.getByTestId("model-error");
		await expect(error).toContainText("show this model", {
			timeout: 20_000,
		});
		await expect(error).toContainText(words);
		await expect(page.getByTestId("model-canvas")).toHaveCount(0);
		await error.getByRole("button", { name: "Close" }).click();
		await expect(page.getByTestId("home")).toBeVisible();
		expect(asked).toEqual([]);
	});
}

test("with no WebGL a model says so", async ({ page }) => {
	await page.addInitScript(() => {
		const original = HTMLCanvasElement.prototype.getContext;
		HTMLCanvasElement.prototype.getContext = function (
			this: HTMLCanvasElement,
			type: string,
			...rest: unknown[]
		) {
			if (/webgl/i.test(type)) return null;
			return (original as (...args: unknown[]) => unknown).call(
				this,
				type,
				...rest,
			);
		} as typeof original;
	});
	await boot(page);
	await openFixture(page, "model.glb");
	await expect(page.getByTestId("model-error")).toContainText("WebGL", {
		timeout: 20_000,
	});
});

const CASES: Array<[string, string]> = [
	["sample.pdf", "Paperwren test page 1 of 3"],
	["sample.docx", ""],
	["sample.doc", "The quick brown fox jumps over the lazy dog."],
	["sample.odt", "The quick brown fox jumps over the lazy dog."],
	["sample.rtf", "The quick brown fox jumps over the lazy dog."],
	["sample.xlsx", ""],
	["sample.xls", ""],
	["sample.ods", ""],
	["sample.csv", "Aisha"],
	["sample.pptx", "Quarterly Review"],
	["sample.ppt", "Quarterly Review"],
	["sample.odp", "Quarterly Review"],
	["sample.txt", "The quick brown fox jumps over the lazy dog."],
];

for (const [file, text] of CASES) {
	test(`opens ${file}`, async ({ page }) => {
		const errors: string[] = [];
		page.on("pageerror", (e) => errors.push(e.message));
		await boot(page);
		await openFixture(page, file);
		const viewer = page.getByTestId("viewer");
		await expect(viewer).toBeVisible({ timeout: 20_000 });
		await expect(viewer.locator("header")).toContainText(
			file.replace(/\.[^.]+$/, ""),
		);
		if (text) await expect(viewer).toContainText(text, { timeout: 20_000 });
		await expect(page.getByTestId("open-error")).toHaveCount(0);
		await page.getByTestId("viewer-back").click();
		await expect(viewer).toBeHidden();
		await expect(page.getByTestId("recent").first()).toContainText(file);
		expect(errors).toEqual([]);
	});
}

test("spreadsheet grid shows cells and sheet details", async ({ page }) => {
	await boot(page);
	await openFixture(page, "sample.csv");
	const grid = page.getByTestId("sheet-grid");
	await expect(grid).toContainText("Ravi");
	await grid.getByText("Ravi").click();
	await expect(page.getByTestId("cell-detail")).toContainText("A3");
});

test("an unsupported file says so", async ({ page }) => {
	await boot(page);
	await openBytes(page, Uint8Array.from([0, 1, 2, 3, 250, 0]), "strange.zzz");
	await expect(page.getByTestId("open-error")).toContainText(
		"Paperwren can't open this kind of file",
	);
	await page.getByTestId("error-ok").click();
	await expect(page.getByTestId("home")).toBeVisible();
});

test("a cut-short PowerPoint file is called damaged, not unsupported", async ({
	page,
}) => {
	await boot(page);
	// The first half of a real file: the archive's index at its end is gone.
	const whole = readFileSync("fixtures/sample.pptx");
	const b64 = whole.subarray(0, whole.length >> 1).toString("base64");
	await page.evaluate((b64) => {
		const bytes = Uint8Array.from(atob(b64), (c) => c.charCodeAt(0));
		window.__paperwrenTestFile = new File([bytes], "cut-short.pptx");
	}, b64);
	await page.getByTestId("open-file").click();
	const error = page.getByTestId("open-error");
	await expect(error).toContainText("File is damaged", { timeout: 20_000 });
	await expect(error).not.toContainText(
		"Paperwren can't open this kind of file",
	);
	await page.getByTestId("error-ok").click();
	await expect(page.getByTestId("home")).toBeVisible();
});

test("a damaged PDF shows an honest error", async ({ page }) => {
	await boot(page);
	await openFixture(page, "corrupt.pdf");
	const error = page.getByTestId("pdf-error");
	await expect(error).toBeVisible({ timeout: 20_000 });
	// It says what to do, and offers no tool that could not work.
	await expect(error).toContainText("Download it again");
	await expect(page.getByTestId("pdf-sign")).toHaveCount(0);
	await expect(page.getByTestId("pdf-mark-button")).toHaveCount(0);
});

test("text with an unknown extension still opens as text", async ({ page }) => {
	await boot(page);
	await openFixture(page, "archive.xyz");
	await expect(page.getByTestId("viewer")).toContainText("just some bytes");
});

test("spreadsheets zoom from the shared control", async ({ page }) => {
	await boot(page);
	await openFixture(page, "sample.csv");
	await expect(page.getByTestId("sheet-grid")).toContainText("Ravi");
	const scale = page.getByTestId("sheet-scale");
	await expect(scale).toHaveText("100%");
	await page.getByTestId("sheet-zoom-in").click();
	await expect(scale).toHaveText("120%");
	// Cells still answer taps at the new size.
	await page.getByTestId("sheet-grid").getByText("Ravi").click();
	await expect(page.getByTestId("cell-detail")).toContainText("A3");
	await scale.click();
	await expect(scale).toHaveText("100%");
});

test("Word documents zoom and return to fit width", async ({ page }) => {
	await boot(page);
	await openFixture(page, "sample.docx");
	const scale = page.getByTestId("doc-scale");
	await expect(scale).toHaveText("Fit width", { timeout: 20_000 });
	await page.getByTestId("doc-zoom-in").click();
	await expect(scale).not.toHaveText("Fit width");
	await scale.click();
	await expect(scale).toHaveText("Fit width");
});

test("a Word file with no page settings is read on a whole page", async ({
	page,
}) => {
	await boot(page, {}, "?desktop");
	// sample.docx names no page size or margins, as some exports write.
	await openFixture(page, "sample.docx");
	const sheet = page.locator("section.docx").first();
	await expect(sheet).toBeVisible({ timeout: 20_000 });
	const laid = await sheet.evaluate((el) => {
		const style = getComputedStyle(el);
		return {
			width: Number.parseFloat(style.width),
			margin: Number.parseFloat(style.paddingLeft),
		};
	});
	// Letter or A4 (816 or 794 CSS pixels), with inch margins.
	expect(laid.width).toBeGreaterThan(780);
	expect(laid.margin).toBe(96);
});

test("slide charts are drawn from the file's own numbers", async ({ page }) => {
	await boot(page);
	await openFixture(page, "viewer-regressions/charts.pptx");
	const charts = page.getByTestId("slide-chart");
	await expect(charts).toHaveCount(5, { timeout: 20_000 });
	await expect(charts.first()).toContainText("Quarterly results");
	await expect(charts.first()).toContainText("Revenue");
	// A radar chart is not drawn; it says so instead.
	await expect(page.getByTestId("slide").last()).toContainText("Chart");
});

test("spreadsheet cells keep their bold, colours and fills", async ({
	page,
}) => {
	await boot(page);
	await openFixture(page, "viewer-regressions/styled.xlsx");
	const header = page.getByTestId("sheet-grid").getByText("Owner");
	await expect(header).toBeVisible({ timeout: 20_000 });
	await expect(header).toHaveCSS("background-color", "rgb(31, 78, 120)");
	await expect(header).toHaveCSS("color", "rgb(255, 255, 255)");
	await expect(header).toHaveCSS("font-weight", "700");
	const plain = page.getByTestId("sheet-grid").getByText("Aisha");
	await expect(plain).not.toHaveCSS("font-weight", "700");
});

test("a file dropped on the window opens", async ({ page }) => {
	await boot(page);
	const drag = (type: string) =>
		page.evaluate((type) => {
			const data = new DataTransfer();
			data.items.add(new File(["dropped text"], "dropped.txt"));
			document.body.dispatchEvent(
				new DragEvent(type, {
					dataTransfer: data,
					bubbles: true,
					cancelable: true,
				}),
			);
		}, type);
	await drag("dragenter");
	await expect(page.getByTestId("drop-hint")).toBeVisible();
	await drag("drop");
	await expect(page.getByTestId("drop-hint")).toHaveCount(0);
	await expect(page.getByTestId("viewer")).toContainText("dropped text");
});

test("a page that is a phone photo is shown as stored, not turned by its EXIF (#80)", async ({
	page,
}) => {
	// Android's WebView has no window.chrome, and pdf.js then lets the
	// browser decode JPEGs, which turns them by their EXIF orientation.
	await page.addInitScript(() => {
		(window as { chrome?: unknown }).chrome = undefined;
	});
	await boot(page);
	// The photo is stored 600×400 with a red band along its top, and its
	// EXIF says "turn 90°". On the page it must keep the band on top.
	await openFixture(page, "viewer-regressions/photo-page.pdf");
	const canvas = page.locator(".page canvas").first();
	await expect(canvas).toBeVisible({ timeout: 20_000 });
	await expect
		.poll(
			() =>
				canvas.evaluate((c: HTMLCanvasElement) => {
					const ctx = c.getContext("2d");
					if (!ctx) return "none";
					const red = (x: number, y: number) => {
						const [r, g, b] = ctx.getImageData(x, y, 1, 1).data;
						return r > 150 && g < 80 && b < 80;
					};
					const w = c.width;
					const h = c.height;
					if (red(w / 2, h * 0.04) && !red(w * 0.98, h / 2)) return "top";
					if (red(w * 0.98, h / 2)) return "right";
					return "none";
				}),
			{ timeout: 15_000 },
		)
		.toBe("top");
});
