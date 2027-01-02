import { readFileSync } from "node:fs";
import { PDFDocument, PDFHexString } from "@cantoo/pdf-lib";
import { type Page, expect, test } from "@playwright/test";
import { strFromU8, unzipSync } from "fflate";
import * as pdfjs from "pdfjs-dist/legacy/build/pdf.mjs";
import { boot, openBytes, openFixture } from "./helpers";

test.setTimeout(120_000);

const LINES = [
	"The council met on Tuesday to review the budget.",
	"Members agreed that the library should stay open.",
	"Repairs to the old bridge will begin in the spring.",
];

/** Pages of words as pictures inside a PDF, as a scanner makes them, each
 * put in turned clockwise by so many degrees; null for an empty one. */
async function scan(
	page: Page,
	sheets: Array<number | null> = [0],
): Promise<Uint8Array> {
	const doc = await PDFDocument.create();
	for (const turn of sheets) {
		const b64 = await page.evaluate(
			({ lines, turn }) => {
				const canvas = document.createElement("canvas");
				canvas.width = 1654;
				canvas.height = 2339;
				const context = canvas.getContext("2d");
				if (!context) throw new Error("no canvas");
				context.fillStyle = "#f6f4ef";
				context.fillRect(0, 0, canvas.width, canvas.height);
				if (turn) {
					context.translate(827, 1170);
					context.rotate((turn * Math.PI) / 180);
					context.translate(-827, -1170);
				}
				context.fillStyle = "#1c1c1c";
				context.font = '40px "Times New Roman", serif';
				if (turn !== null)
					for (let i = 0; i < 15; i++)
						context.fillText(lines[i % lines.length], 300, 680 + i * 70);
				return canvas.toDataURL("image/jpeg", 0.85).split(",")[1];
			},
			{ lines: LINES, turn },
		);
		const picture = await doc.embedJpg(Buffer.from(b64, "base64"));
		doc
			.addPage([595.28, 841.89])
			.drawImage(picture, { x: 0, y: 0, width: 595.28, height: 841.89 });
	}
	return doc.save();
}

async function openTool(page: Page, bytes: Uint8Array, name = "scan.pdf") {
	await page.getByTestId("open-tools").click();
	await page.getByTestId("tool-ocr").click();
	await page.evaluate(
		({ b64, name }) => {
			const data = Uint8Array.from(atob(b64), (c) => c.charCodeAt(0));
			window.__paperwrenTestFile = new File([data], name);
		},
		{ b64: Buffer.from(bytes).toString("base64"), name },
	);
	await page.getByTestId("tool-add").click();
	await expect(page.getByTestId("read-start")).toBeVisible({ timeout: 20_000 });
}

async function downloadWord(page: Page, name: string) {
	const saved = page.waitForEvent("download");
	await page.getByTestId("read-save-word").click();
	const file = await saved;
	expect(file.suggestedFilename()).toBe(name);
	const parts = unzipSync(new Uint8Array(readFileSync(await file.path())));
	expect(strFromU8(parts["_rels/.rels"])).toContain(
		'Target="word/document.xml"',
	);
	return strFromU8(parts["word/document.xml"]);
}

test.describe("read text", () => {
	test("reads two scripts together offline and only reuses matching languages", async ({
		page,
	}) => {
		await boot(page);
		const asked: string[] = [];
		page.on("request", (r) => asked.push(r.url()));
		const picture = await page.evaluate(() => {
			const canvas = document.createElement("canvas");
			canvas.width = 1000;
			canvas.height = 490;
			const ctx = canvas.getContext("2d");
			if (!ctx) throw new Error("no canvas");
			ctx.fillStyle = "white";
			ctx.fillRect(0, 0, canvas.width, canvas.height);
			ctx.fillStyle = "black";
			ctx.font = "46px sans-serif";
			ctx.fillText("Central Hotel booking details", 90, 100);
			ctx.fillText("Reference number 48291", 90, 176);
			ctx.fillText("Гостиница Москва", 90, 310);
			ctx.fillText("Подтверждение бронирования", 90, 386);
			return canvas.toDataURL().split(",")[1];
		});
		await openTool(page, Buffer.from(picture, "base64"), "booking.png");
		const first = page.getByTestId("read-language");
		const second = page.getByTestId("read-second-language");
		await expect(second).toHaveValue("");
		await expect(second.locator('option[value="en"]')).toHaveCount(0);
		await second.selectOption("ru");
		await page.getByTestId("read-start").click();
		const result = page.getByTestId("read-result");
		await expect(page.getByTestId("read-copy")).toBeVisible({
			timeout: 60_000,
		});
		await expect(result).toContainText("48291");
		await expect(result).toContainText(/Москва|Гостиница|бронирования/i);
		const word = await downloadWord(page, "booking.docx");
		expect(word).toContain("48291");
		expect(word).toMatch(/Москва|Гостиница|бронирования/i);
		const packs = () => asked.filter((url) => url.endsWith(".traineddata"));
		expect(packs().map((url) => new URL(url).pathname)).toEqual([
			"/ocr/eng.traineddata",
			"/ocr/rus.traineddata",
		]);
		expect(
			asked.filter(
				(url) =>
					url.startsWith("http") &&
					new URL(url).origin !== new URL(page.url()).origin,
			),
		).toEqual([]);
		await second.selectOption("");
		await expect(result).toHaveCount(0);
		await expect(page.getByTestId("read-save-text")).toHaveCount(0);
		await expect(page.getByTestId("read-save-word")).toHaveCount(0);
		await second.selectOption("ru");
		await expect(result).toContainText("48291");
		expect(packs()).toHaveLength(2);
		await first.selectOption("ru");
		await expect(second).toHaveValue("");
		await expect(result).toHaveCount(0);
	});

	for (const degrees of [-90, 90, 11]) {
		test(`reads the reference on a picture rotated by ${degrees} degrees`, async ({
			page,
		}) => {
			await boot(page);
			const image = await page.evaluate((degrees) => {
				const canvas = document.createElement("canvas");
				canvas.width = canvas.height = 1000;
				const ctx = canvas.getContext("2d");
				if (!ctx) throw new Error("no canvas");
				ctx.translate(500, 500);
				ctx.rotate((degrees * Math.PI) / 180);
				ctx.font = "32px sans-serif";
				ctx.fillText("Central Hotel booking confirmation", -320, -70);
				ctx.fillText("Reference number 48291", -320, 0);
				ctx.fillText("Please keep this for your records", -320, 70);
				return canvas.toDataURL().split(",")[1];
			}, degrees);
			await openTool(page, Buffer.from(image, "base64"), "booking.png");
			await page.getByTestId("read-start").click();
			await expect(page.getByTestId("read-result")).toContainText("48291", {
				timeout: 45000,
			});
		});
	}

	test("a small picture can be read again in a second language", async ({
		page,
	}) => {
		await boot(page);
		const image = await page.evaluate(() => {
			const canvas = document.createElement("canvas");
			canvas.width = 360;
			canvas.height = 90;
			const ctx = canvas.getContext("2d");
			if (!ctx) throw new Error("no canvas");
			ctx.fillStyle = "black";
			ctx.font = "18px sans-serif";
			ctx.fillText("Central Hotel 2026", 40, 50);
			return canvas.toDataURL().split(",")[1];
		});
		await openTool(page, Buffer.from(image, "base64"), "sign.png");
		for (const language of ["en", "fr"]) {
			await page.getByTestId("read-language").selectOption(language);
			await page.getByTestId("read-start").click();
			await expect(page.getByTestId("read-copy")).toBeVisible({
				timeout: 45_000,
			});
			await expect(page.getByTestId("read-result")).toContainText("2026");
		}
	});

	test("a blank picture stays available for another read", async ({ page }) => {
		await boot(page);
		const image = await page.evaluate(() => {
			const canvas = document.createElement("canvas");
			canvas.width = 400;
			canvas.height = 300;
			return canvas.toDataURL().split(",")[1];
		});
		await openTool(page, Buffer.from(image, "base64"), "blank.png");
		for (const action of ["read-start", "read-more"]) {
			await page.getByTestId(action).click();
			await expect(page.getByTestId("read-result")).toContainText(
				"No words on this page.",
				{ timeout: 45_000 },
			);
			await expect(page.getByTestId("read-more")).toBeVisible({
				timeout: 45_000,
			});
			await expect(page.getByTestId("read-copy")).toHaveCount(0);
		}
	});

	test("the Italian interface offers only bundled OCR languages", async ({
		page,
	}) => {
		await boot(page, { settings_v2: { language: "it" } });
		await expect(page.getByTestId("open-file")).toContainText("Apri file");
		await openTool(page, await scan(page));
		const language = page.getByTestId("read-language");
		await expect(language).toHaveValue("en");
		await expect(language.locator("option")).toHaveCount(10);
		await expect(language.locator('option[value="it"]')).toHaveCount(0);
	});

	test("a scan is read on the screen, offline", async ({ page }) => {
		const asked: string[] = [];
		page.on("request", (r) => asked.push(r.url()));
		await boot(page);
		await openTool(page, await scan(page));
		await expect(page.getByTestId("read-language")).toHaveValue("en");
		await page.getByTestId("read-start").click();
		await expect(page.getByTestId("read-beam")).toBeVisible();
		await expect(page.getByTestId("read-copy")).toBeVisible({
			timeout: 90_000,
		});
		const text = await page.getByTestId("read-result").innerText();
		expect(text.replace(/\s+/g, " ")).toContain("old bridge");
		expect(text).toContain("library");

		// Everything it needed came from the app itself.
		const origin = new URL(page.url()).origin;
		expect(asked.filter((url) => url.startsWith("http"))).toEqual(
			asked.filter((url) => url.startsWith(origin)),
		);
		expect(asked.some((url) => url.endsWith("/ocr/eng.traineddata"))).toBe(
			true,
		);
	});

	test("the searchable copy holds the words", async ({ page }) => {
		await boot(page);
		await openTool(page, await scan(page));
		await page.getByTestId("read-start").click();
		await expect(page.getByTestId("read-save-pdf")).toBeVisible({
			timeout: 90_000,
		});
		const saved = page.waitForEvent("download");
		await page.getByTestId("read-save-pdf").click();
		const file = await saved;
		expect(file.suggestedFilename()).toBe("scan (searchable).pdf");
		const out = new Uint8Array(readFileSync(await file.path()));
		const doc = await pdfjs.getDocument({ data: out.slice(), verbosity: 0 })
			.promise;
		const { items } = await (await doc.getPage(1)).getTextContent();
		const text = items.map((i) => ("str" in i ? i.str : "")).join(" ");
		expect(text.replace(/\s+/g, " ")).toContain("old bridge");
	});

	for (const degrees of [7, -90])
		test(`a page scanned ${degrees} degrees off is read, and its words are put where they are`, async ({
			page,
		}) => {
			await boot(page);
			await openTool(page, await scan(page, [degrees]));
			await page.getByTestId("read-start").click();
			await expect(page.getByTestId("read-save-pdf")).toBeVisible({
				timeout: 90_000,
			});
			const text = await page.getByTestId("read-result").innerText();
			for (const words of ["review the budget", "stay open", "old bridge"])
				expect(text.replace(/\s+/g, " ")).toContain(words);
			const saved = page.waitForEvent("download");
			await page.getByTestId("read-save-pdf").click();
			const out = new Uint8Array(readFileSync(await (await saved).path()));
			const doc = await pdfjs.getDocument({ data: out, verbosity: 0 }).promise;
			const { items } = await (await doc.getPage(1)).getTextContent();
			const council = items.find(
				(i) => "str" in i && i.str.includes("council"),
			);
			if (!council || !("transform" in council)) throw new Error("no word");
			const [a, b] = council.transform;
			const lean = (Math.atan2(-b, a) * 180) / Math.PI;
			expect(Math.abs(lean - degrees)).toBeLessThanOrEqual(1);
		});

	test("the empty back of a sheet counts as read", async ({ page }) => {
		await boot(page);
		const bytes = await scan(page, [0, null]);
		await openTool(page, bytes);
		await page.getByTestId("read-start").click();
		await expect(page.getByTestId("read-copy")).toBeVisible({
			timeout: 90_000,
		});
		const chips = page.getByTestId("read-pages").getByRole("button");
		const settled = async () => {
			await expect(chips.nth(1)).toHaveAccessibleName("Page 2, read");
			await expect(page.getByTestId("read-more")).toHaveCount(0);
			await expect(page.getByTestId("read-failed")).toHaveCount(0);
		};
		await settled();
		// Nor is it offered when the scan is opened again.
		await page.getByTestId("read-close").click();
		await page.evaluate((b64) => {
			const data = Uint8Array.from(atob(b64), (c) => c.charCodeAt(0));
			window.__paperwrenTestFile = new File([data], "scan.pdf");
		}, Buffer.from(bytes).toString("base64"));
		await page.getByTestId("tool-add").click();
		await expect(page.getByTestId("read-copy")).toBeVisible({
			timeout: 20_000,
		});
		await settled();
	});

	test("a page that fails is named, the others are read, and it can be tried again", async ({
		page,
	}) => {
		await boot(page);
		await openTool(page, await scan(page, [0, 0, 0]));
		// The second page to be drawn for reading gives no picture.
		await page.evaluate(() => {
			const encode = HTMLCanvasElement.prototype.toBlob;
			let sharp = 0;
			HTMLCanvasElement.prototype.toBlob = function (done, ...rest) {
				if (this.width > 1600 && ++sharp === 2) return done(null);
				return encode.call(this, done, ...rest);
			};
		});
		await page.getByTestId("read-start").click();
		const failed = page.getByTestId("read-failed");
		await expect(failed).toContainText("Couldn't read page 2", {
			timeout: 90_000,
		});
		const pages = page.getByTestId("read-result").locator("article");
		await expect(pages).toHaveCount(2);
		await expect(page.getByTestId("read-more")).toHaveCount(0);
		await page.getByTestId("read-again").click();
		await expect(failed).toHaveCount(0);
		await expect(pages).toHaveCount(3, { timeout: 90_000 });
		await expect(failed).toHaveCount(0);
	});

	test("a signed scan asks before its searchable copy is saved", async ({
		page,
	}) => {
		await boot(page);
		// A signature dictionary as a signed file carries one. Its bytes
		// are not really signed: the app looks only for its /ByteRange,
		// which is never inside an object stream.
		const doc = await PDFDocument.load(await scan(page));
		doc.context.register(
			doc.context.obj({
				Type: "Sig",
				Filter: "Adobe.PPKLite",
				SubFilter: "adbe.pkcs7.detached",
				ByteRange: [0, 0, 0, 0],
				Contents: PDFHexString.of("00"),
			}),
		);
		await openTool(
			page,
			await doc.save({ useObjectStreams: false }),
			"signed.pdf",
		);
		await page.getByTestId("read-start").click();
		await expect(page.getByTestId("read-save-pdf")).toBeVisible({
			timeout: 90_000,
		});
		let saved = false;
		page.on("download", () => {
			saved = true;
		});
		await page.getByTestId("read-save-pdf").click();
		const ask = page.getByTestId("read-signed-warning");
		await expect(ask).toContainText(
			"This PDF has a digital signature. A changed copy won't keep it valid.",
		);
		await expect(ask).toContainText(
			"A new PDF is made; the file you opened stays as it was.",
		);
		// Cancelled: nothing is saved.
		await ask.getByRole("button", { name: "Cancel" }).click();
		await expect(ask).toHaveCount(0);
		expect(saved).toBe(false);
		await page.getByTestId("read-save-pdf").click();
		const download = page.waitForEvent("download");
		await page.getByTestId("read-signed-save").click();
		expect((await download).suggestedFilename()).toBe(
			"signed (searchable).pdf",
		);
	});

	test("Word export includes only the requested pages, in order", async ({
		page,
	}) => {
		await boot(page);
		await openTool(
			page,
			new Uint8Array(readFileSync("fixtures/sample.pdf")),
			"sample.pdf",
		);
		await page.getByTestId("read-start").click();
		await expect(page.getByTestId("read-save-word")).toBeVisible({
			timeout: 30_000,
		});
		const all = await downloadWord(page, "sample.docx");
		expect(all.match(/Paperwren test page \d of 3/g)).toEqual([
			"Paperwren test page 1 of 3",
			"Paperwren test page 2 of 3",
			"Paperwren test page 3 of 3",
		]);
		expect(all.match(/<w:br w:type="page"/g)).toHaveLength(2);
		await page.getByTestId("read-scope-this").click();
		const one = await downloadWord(page, "sample.docx");
		expect(one).toContain("Paperwren test page 1 of 3");
		expect(one).not.toContain("Paperwren test page 2 of 3");
		expect(one).not.toContain('<w:br w:type="page"');
	});

	test("the words can be saved as a text file", async ({ page }) => {
		await boot(page);
		await openTool(
			page,
			new Uint8Array(readFileSync("fixtures/sample.pdf")),
			"sample.pdf",
		);
		await page.getByTestId("read-start").click();
		await expect(page.getByTestId("read-save-text")).toBeVisible({
			timeout: 30_000,
		});
		// A PDF's own words need no reading, and no searchable copy.
		await expect(page.getByTestId("read-save-pdf")).toHaveCount(0);
		// A read page keeps its number, and says it is read.
		const chips = page.getByTestId("read-pages").getByRole("button");
		await expect(chips).toHaveCount(3);
		await expect(chips.nth(1)).toHaveAccessibleName("Page 2, read");
		await expect(chips.nth(1)).toHaveText("2");
		const saved = page.waitForEvent("download");
		await page.getByTestId("read-save-text").click();
		const file = await saved;
		expect(file.suggestedFilename()).toBe("sample.txt");
		expect(readFileSync(await file.path(), "utf-8")).toContain(
			"Paperwren test page 2 of 3",
		);

		// Native text needs no language change or second OCR run to narrow
		// an already finished result. The next export follows that scope.
		await page.getByTestId("read-scope-this").click();
		const result = page.getByTestId("read-result");
		await expect(result.locator("article")).toHaveCount(1);
		const one = page.waitForEvent("download");
		await page.getByTestId("read-save-text").click();
		const content = readFileSync(await (await one).path(), "utf-8");
		expect(content).toContain("Paperwren test page 1 of 3");
		expect(content).not.toContain("Paperwren test page 2 of 3");
		await page.getByTestId("read-scope-all").click();
		await expect(result.locator("article")).toHaveCount(3);
	});

	test("stopping keeps what was read and asks nothing", async ({ page }) => {
		await boot(page);
		await openTool(page, await scan(page));
		await page.getByTestId("read-start").click();
		await expect(page.getByTestId("read-stop")).toBeVisible();
		await page.getByTestId("read-stop").click();
		await expect(page.getByTestId("read-stop")).toHaveCount(0);
		await expect(page.getByTestId("read-more")).toBeVisible();
		await expect(page.getByRole("alert")).toHaveCount(0);
	});

	test("a scan offers to be read where it is opened", async ({ page }) => {
		await boot(page);
		const bytes = await scan(page);
		await page.evaluate((b64) => {
			const data = Uint8Array.from(atob(b64), (c) => c.charCodeAt(0));
			window.__paperwrenTestFile = new File([data], "scan.pdf");
		}, Buffer.from(bytes).toString("base64"));
		await page.getByTestId("open-file").click();
		await expect(page.getByTestId("scan-offer-go")).toBeVisible({
			timeout: 30_000,
		});
		await page.getByTestId("scan-offer-go").click();
		await expect(page.getByTestId("read-start")).toBeVisible();
	});

	test("Find says a scan has no words, and finds them once it is read", async ({
		page,
	}) => {
		await boot(page, {}, "?desktop");
		await openBytes(page, await scan(page), "scan.pdf");
		await expect(page.getByTestId("scan-offer-go")).toBeVisible({
			timeout: 30_000,
		});
		// At this width Read text takes Find's place in the toolbar.
		await page.getByRole("button", { name: "More", exact: true }).click();
		await page.getByTestId("pdf-find-tile").click();
		await page.getByTestId("find-input").fill("library");
		const note = page.getByTestId("find-note");
		await expect(note).toContainText("This is a scan", { timeout: 20_000 });
		await expect(page.getByTestId("find-count")).toHaveText("No results");
		await page.getByTestId("find-read-text").click();
		await page.getByTestId("read-start").click();
		await expect(page.getByTestId("read-copy")).toBeVisible({
			timeout: 90_000,
		});
		await page.getByTestId("read-close").click();
		// The scan repeats its three lines five times. Each group has one "library".
		await expect(page.getByTestId("find-count")).toHaveText("1 of 5", {
			timeout: 20_000,
		});
		await expect(note).toBeEmpty();
		await expect(page.locator(".pw-scan-hits > div")).toHaveCount(5);
		// And what is not in it is not, without more about scans.
		await page.getByTestId("find-input").fill("zebra");
		await expect(page.getByTestId("find-count")).toHaveText("No results");
		await expect(note).toBeEmpty();
	});

	test("a PDF with words of its own offers nothing", async ({ page }) => {
		await boot(page);
		await openFixture(page, "sample.pdf");
		await expect(page.getByTestId("pdf-page")).toHaveText("1 / 3", {
			timeout: 20_000,
		});
		await page.waitForTimeout(1000);
		await expect(page.getByTestId("scan-offer-go")).toHaveCount(0);
	});
});
