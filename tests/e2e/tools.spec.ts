import { X509Certificate, createHash, verify } from "node:crypto";
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { deflateSync } from "node:zlib";
import {
	PDFDocument,
	PDFName,
	PDFString,
	concatTransformationMatrix,
	drawObject,
	popGraphicsState,
	pushGraphicsState,
} from "@cantoo/pdf-lib";
import { type Page, expect, test } from "@playwright/test";
import * as pdfjs from "pdfjs-dist/legacy/build/pdf.mjs";
import {
	boot,
	keptSignatures,
	longPdf,
	openFixture,
	openPageView,
	pickTool,
	solidPng,
	toolDone,
} from "./helpers";

test("the camera keeps each photo until Done", async ({ page }) => {
	await page.addInitScript(() => {
		// Exercise the file chooser used by phones without a live viewfinder.
		Object.defineProperty(navigator, "mediaDevices", { value: undefined });
	});
	await boot(page, {}, "?touch");
	await page.getByTestId("open-tools").click();
	await page.getByTestId("tool-scan").click();
	await page.getByTestId("scan-camera").click();
	const session = page.getByTestId("scan-session");
	for (const count of [1, 2]) {
		const [chooser] = await Promise.all([
			page.waitForEvent("filechooser"),
			session.getByTestId("scan-shutter").click(),
		]);
		await chooser.setFiles("fixtures/sample.png");
		await expect(session.locator("output")).toContainText(String(count));
	}
	await page.getByTestId("scan-finish").click();
	await expect(session).toBeHidden();
	await expect(page.getByTestId("scan-page")).toHaveCount(2);
	await page.getByTestId("scan-remove").first().click();
	await page.getByTestId("scan-discard-go").click();
	await expect(page.getByTestId("scan-page")).toHaveCount(1);
	await page.getByTestId("scan-remove").click();
	await page.getByTestId("scan-discard").getByText("Cancel").click();
	await expect(page.getByTestId("scan-page")).toHaveCount(1);
	await page.getByTestId("tools-back").click();
	await page.getByTestId("leave-discard").click();
	await expect(page.getByTestId("tool-scan")).toBeVisible();
});

test("transparent scans have white paper and antialiased ink", async ({
	page,
}) => {
	await boot(page, {}, "?touch");
	await page.getByTestId("open-tools").click();
	await page.getByTestId("tool-scan").click();
	const png = await page.evaluate(() => {
		const canvas = document.createElement("canvas");
		canvas.width = 320;
		canvas.height = 480;
		const ctx = canvas.getContext("2d");
		if (!ctx) throw new Error("Cannot draw the scan fixture");
		ctx.fillStyle = "rgba(0,0,0,0.5)";
		ctx.fillRect(160, 0, 160, 480);
		return canvas.toDataURL().split(",")[1];
	});
	await page.getByTestId("scan-photos-input").setInputFiles({
		name: "transparent.png",
		mimeType: "image/png",
		buffer: Buffer.from(png, "base64"),
	});
	await page.getByTestId("scan-whole").click();
	await page.getByTestId("scan-next").click();
	await page.getByTestId("scan-look-original").click();
	await expect
		.poll(() =>
			page.getByTestId("scan-preview").evaluate((node) => {
				const canvas = node as HTMLCanvasElement;
				const ctx = canvas.getContext("2d");
				if (!ctx) throw new Error("Cannot read the scan preview");
				return [0.25, 0.75].map((x) =>
					Math.round(
						ctx.getImageData(canvas.width * x, canvas.height / 2, 1, 1)
							.data[0] / 10,
					),
				);
			}),
		)
		.toEqual([26, 13]);
});

test("a missed edge search keeps the hand crop and a drag cannot flip it", async ({
	page,
}) => {
	await page.emulateMedia({ reducedMotion: "reduce" });
	await boot(page, {}, "?touch");
	await page.getByTestId("open-tools").click();
	await page.getByTestId("tool-scan").click();
	// A blank photo has no detectable sides, even with the model loaded.
	const blank = await page.evaluate(() => {
		const canvas = document.createElement("canvas");
		canvas.width = 400;
		canvas.height = 500;
		return canvas.toDataURL().split(",")[1];
	});
	await page.getByTestId("scan-photos-input").setInputFiles({
		name: "blank.png",
		mimeType: "image/png",
		buffer: Buffer.from(blank, "base64"),
	});
	const next = page.getByTestId("scan-next");
	await expect(next).toBeEnabled({ timeout: 30_000 });
	const top = page.getByTestId("scan-edge-0");
	const bottom = page.getByTestId("scan-edge-2");
	const outline = page.getByTestId("scan-corners").locator("polygon");
	const whole = await outline.getAttribute("points");
	await top.press("Shift+ArrowDown");
	for (let i = 0; i < 10; i++) await bottom.press("Shift+ArrowUp");
	const hand = await outline.getAttribute("points");
	expect(hand).not.toBe(whole);
	const start = await page.evaluate(() => performance.now());
	await page.getByTestId("scan-find").click();
	await expect(next).toBeEnabled();
	const elapsed = (await page.evaluate(() => performance.now())) - start;
	console.log(`Repeat edge search including UI: ${Math.round(elapsed)} ms`);
	await expect(outline).toHaveAttribute("points", hand ?? "");
	const box = await top.boundingBox();
	const other = await bottom.boundingBox();
	if (!box || !other) throw new Error("Missing scan handles");
	const x = box.x + box.width / 2;
	await page.mouse.move(x, box.y + box.height / 2);
	await page.mouse.down();
	await page.mouse.move(x, other.y + other.height + 15);
	await page.mouse.up();
	const y = async () => Number(await top.getAttribute("cy"));
	expect(await y()).toBeGreaterThan(10);
	expect(await y()).toBeLessThan(Number(await bottom.getAttribute("cy")));
	await expect(next).toBeEnabled();
	await page.getByTestId("scan-whole").click();
	await expect(outline).toHaveAttribute("points", whole ?? "");
});

test("returning to scan edges invalidates a delayed look", async ({ page }) => {
	await boot(page, {}, "?touch");
	await page.getByTestId("open-tools").click();
	await page.getByTestId("tool-scan").click();
	await page
		.getByTestId("scan-photos-input")
		.setInputFiles("fixtures/sample.png");
	for (const control of ["scan-edges", "scan-back"]) {
		await page.getByTestId("scan-next").click();
		await page.getByTestId(control).click();
		await page.waitForTimeout(550);
		await expect(page.getByTestId("scan-next")).toBeVisible();
	}
});

/** Photos of a page with a coloured mark on it, for the scanner. */
async function scanPhotos(page: Page, count: number) {
	const pictures = await page.evaluate(
		(count) =>
			Array.from({ length: count }, (_, i) => {
				const canvas = document.createElement("canvas");
				canvas.width = 600;
				canvas.height = 800;
				const ctx = canvas.getContext("2d");
				if (!ctx) throw new Error("Cannot draw the scan fixture");
				ctx.fillStyle = "#4a4038";
				ctx.fillRect(0, 0, 600, 800);
				ctx.fillStyle = "#fbfaf6";
				ctx.fillRect(60, 60, 480, 680);
				ctx.fillStyle = i % 2 ? "#2060d0" : "#d04020";
				ctx.fillRect(240, 340, 120, 120);
				return canvas.toDataURL("image/jpeg", 0.9).split(",")[1];
			}),
		count,
	);
	await page.getByTestId("scan-photos-input").setInputFiles(
		pictures.map((b64, i) => ({
			name: `page ${i + 1}.jpg`,
			mimeType: "image/jpeg",
			buffer: Buffer.from(b64, "base64"),
		})),
	);
}
const scanned = (page: Page, state: "ready" | "working") =>
	page.getByTestId("scan-page").locator(`[data-state=${state}]`);

/** How much colour the middle of each page shows. */
const scanColour = (page: Page) =>
	page
		.getByTestId("scan-page")
		.locator("img")
		.evaluateAll((images) =>
			Promise.all(
				(images as HTMLImageElement[]).map(async (image) => {
					await image.decode();
					const canvas = document.createElement("canvas");
					canvas.width = canvas.height = 1;
					const ctx = canvas.getContext("2d");
					if (!ctx) throw new Error("Cannot read the scan");
					ctx.drawImage(
						image,
						image.naturalWidth / 2,
						image.naturalHeight / 2,
						1,
						1,
						0,
						0,
						1,
						1,
					);
					const [r, g, b] = ctx.getImageData(0, 0, 1, 1).data;
					return Math.max(r, g, b) - Math.min(r, g, b) > 40;
				}),
			),
		);

test("one look goes to every page of a scan, and to the next scan", async ({
	page,
}) => {
	await boot(page, {}, "?touch");
	await page.getByTestId("open-tools").click();
	await page.getByTestId("tool-scan").click();
	await scanPhotos(page, 3);
	await expect(scanned(page, "ready")).toHaveCount(3, { timeout: 30_000 });
	expect(await scanColour(page)).toEqual([true, true, true]);
	await scanned(page, "ready").nth(1).click();
	await page.getByTestId("scan-next").click();
	await page.getByTestId("scan-look-bw").click();
	await page.getByTestId("scan-every").check();
	await page.getByTestId("scan-done").click();
	await expect.poll(() => scanColour(page)).toEqual([false, false, false]);
	await expect(scanned(page, "ready")).toHaveCount(3, { timeout: 30_000 });
	const saved = page.waitForEvent("download");
	await page.getByTestId("tool-go").click();
	await saved;
	await expect(page.getByTestId("tool-saved")).toBeVisible();

	await page.getByTestId("tools-back").click();
	await page.getByTestId("tool-scan").click();
	// Saved: there is nothing to go on with.
	await expect(page.getByTestId("scan-photos")).toBeVisible();
	await expect(page.getByTestId("scan-kept")).toHaveCount(0);
	await scanPhotos(page, 2);
	await expect(scanned(page, "ready")).toHaveCount(2, { timeout: 30_000 });
	expect(await scanColour(page)).toEqual([false, false]);
});

test("two ID sides share one sheet only when requested", async ({ page }) => {
	await boot(page, {}, "?touch");
	await page.getByTestId("open-tools").click();
	await page.getByTestId("tool-scan").click();
	await scanPhotos(page, 2);
	await expect(scanned(page, "ready")).toHaveCount(2, { timeout: 30_000 });
	const card = page.getByTestId("scan-paper-card");
	await expect(card).toHaveAttribute("aria-checked", "false");
	await card.click();
	await expect(page.getByTestId("scan-card-hint")).toBeVisible();
	const saved = page.waitForEvent("download");
	await page.getByTestId("tool-go").click();
	const bytes = readFileSync(await (await saved).path());
	const doc = await pdfjs.getDocument({ data: new Uint8Array(bytes) }).promise;
	try {
		expect(doc.numPages).toBe(1);
		const sheet = await doc.getPage(1);
		const ops = await sheet.getOperatorList();
		const placements = ops.argsArray.filter(
			(_, i) => ops.fnArray[i] === pdfjs.OPS.transform,
		);
		// Two portraits at card size, each centred and within its own half.
		const scales = placements.filter((m) => m[0] > 100 && m[3] > 100);
		expect(scales).toHaveLength(2);
		for (const [w, , , h] of scales) {
			expect(w).toBeLessThanOrEqual((54 * 72) / 25.4 + 0.01);
			expect(h).toBeLessThanOrEqual((85.6 * 72) / 25.4 + 0.01);
		}
		const offsets = placements.filter((m) => m[4] > 0 && m[5] > 0);
		expect(offsets[0][5]).toBeGreaterThan(420);
		expect(offsets[1][5] + scales[1][3]).toBeLessThan(420);
	} finally {
		await doc.destroy();
	}
	await page.getByTestId("scan-remove").first().click();
	await expect(card).toHaveCount(0);
	await expect(page.getByTestId("scan-paper-fit")).toHaveAttribute(
		"aria-checked",
		"true",
	);
});

test("a scan the app was stopped in can be carried on with", async ({
	page,
}) => {
	await boot(page, {}, "?touch");
	const openScan = async () => {
		await page.getByTestId("open-tools").click();
		await page.getByTestId("tool-scan").click();
		await expect(page.getByTestId("scan-photos")).toBeVisible();
	};
	const kept = () =>
		page.evaluate(
			() =>
				new Promise<number>((done, fail) => {
					const opening = indexedDB.open("paperwren-scan");
					opening.onerror = () => fail(opening.error);
					opening.onsuccess = () => {
						const count = opening.result
							.transaction("photos")
							.objectStore("photos")
							.count();
						count.onsuccess = () => {
							opening.result.close();
							done(count.result);
						};
					};
				}),
		);
	await openScan();
	await scanPhotos(page, 2);
	await expect(scanned(page, "ready")).toHaveCount(2, { timeout: 30_000 });
	await expect.poll(kept).toBe(2);
	// As Android does behind the camera: the page goes, and starts again.
	await page.reload();
	// An older editor could save a whole edge beyond the opposite one.
	// Recover that page for review while keeping the other page intact.
	await page.evaluate(
		() =>
			new Promise<void>((done, fail) => {
				const open = indexedDB.open("paperwren-scan");
				open.onerror = () => fail(open.error);
				open.onsuccess = () => {
					const tx = open.result.transaction("scans", "readwrite");
					const scans = tx.objectStore("scans");
					const all = scans.getAll();
					all.onsuccess = () => {
						const [scan] = all.result;
						scan.pages[0].quad = [
							{ x: 10, y: 750 },
							{ x: 590, y: 750 },
							{ x: 590, y: 700 },
							{ x: 10, y: 700 },
						];
						scan.pages[0].checkEdges = false;
						scans.put(scan);
					};
					tx.onabort = () => fail(tx.error);
					tx.oncomplete = () => {
						open.result.close();
						done();
					};
				};
			}),
	);
	await openScan();
	await expect(page.getByTestId("scan-kept")).toContainText("2 pages");
	await page.getByTestId("scan-kept-go").click();
	await expect(scanned(page, "ready")).toHaveCount(2, { timeout: 30_000 });
	await expect(page.getByTestId("scan-page").first()).toContainText(
		"Check the edges",
	);
	expect(await scanColour(page)).toEqual([true, true]);

	// Discarded with its question: gone from the device too.
	await page.getByTestId("tools-back").click();
	await page.getByTestId("leave-discard").click();
	await expect.poll(kept).toBe(0);
	await page.getByTestId("tool-scan").click();
	await expect(page.getByTestId("scan-photos")).toBeVisible();
	await expect(page.getByTestId("scan-kept")).toHaveCount(0);
});

test.describe("rename", () => {
	test("a file is renamed from its menu, keeping its extension", async ({
		page,
	}) => {
		await boot(page);
		await openFixture(page, "sample.pdf");
		await expect(page.getByTestId("pdf-page")).toHaveText("1 / 3", {
			timeout: 20_000,
		});
		await page.getByTestId("file-more").click();
		await page.getByTestId("file-rename").click();
		const field = page.getByTestId("rename-input");
		await expect(field).toHaveValue("sample");
		await expect(page.getByTestId("rename")).toContainText(".pdf");

		// What a file name cannot be is said before anything is tried.
		await field.fill("a/b");
		await expect(page.getByTestId("rename-error")).toContainText(
			"can't contain",
		);
		await expect(page.getByTestId("rename-go")).toBeDisabled();
		// A browser holds a copy: it says before and after that only the
		// app's name changes, never that the file itself was renamed.
		await expect(page.getByTestId("rename-in-app")).toContainText(
			"in Paperwren only",
		);
		await field.fill("Quarterly report ");
		await field.press("Enter");
		await expect(page.getByTestId("rename")).toHaveCount(0);
		await expect(page.getByTestId("toast")).toContainText(
			"Renamed to Quarterly report.pdf in Paperwren. The original file keeps its name.",
		);
		await expect(page.getByTestId("viewer").locator("header")).toContainText(
			"Quarterly report.pdf",
		);
		await expect(page.getByTestId("pdf-page")).toHaveText("1 / 3", {
			timeout: 20_000,
		});

		await page.getByTestId("viewer-back").click();
		const recent = page.getByTestId("recent").first();
		await expect(recent).toContainText("Quarterly report.pdf");
		await expect(page.getByTestId("recent")).toHaveCount(1);

		// And from Home.
		await recent.getByRole("button", { name: /More actions/ }).click();
		await page.getByTestId("menu-rename").click();
		await page.getByTestId("rename-input").fill("Q3");
		await page.getByTestId("rename-go").click();
		await expect(recent).toContainText("Q3.pdf");
		// It still opens.
		await recent.getByRole("button").first().click();
		await expect(page.getByTestId("pdf-page")).toHaveText("1 / 3", {
			timeout: 20_000,
		});
	});

	/** Stand in for a system that renames the file itself: every rename
	 * asked for is kept, and `fail` (a desktop refusal's kind and words)
	 * refuses them. */
	async function systemRenames(
		page: Page,
		fail?: { kind: string; message: string },
	) {
		await page.evaluate((fail) => {
			window.__paperwrenTestRenames = [];
			window.__paperwrenTestRename = async (reopen) => {
				if (fail) throw fail;
				return reopen;
			};
		}, fail);
	}

	test("the file itself is renamed, through the backend", async ({ page }) => {
		await boot(page);
		await systemRenames(page);
		await openFixture(page, "sample.pdf");
		await expect(page.getByTestId("pdf-page")).toHaveText("1 / 3", {
			timeout: 20_000,
		});
		await page.getByTestId("file-more").click();
		await page.getByTestId("file-rename").click();
		// The file itself is renamed: nothing to warn about.
		await expect(page.getByTestId("rename-in-app")).toHaveCount(0);
		await page.getByTestId("rename-input").fill("Q3");
		await page.getByTestId("rename-go").click();
		await expect(page.getByTestId("rename")).toHaveCount(0);
		const toast = page.getByTestId("toast");
		await expect(toast).toContainText("Renamed to Q3.pdf");
		await expect(toast).not.toContainText("in Paperwren");
		const asked = await page.evaluate(() => window.__paperwrenTestRenames);
		expect(asked).toHaveLength(1);
		expect(asked?.[0].name).toBe("Q3.pdf");
		expect(asked?.[0].reopen.kind).toBe("browser");
		await expect(page.getByTestId("viewer").locator("header")).toContainText(
			"Q3.pdf",
		);
	});

	test("a tab follows its file renamed from Home", async ({ page }) => {
		await page.setViewportSize({ width: 1280, height: 800 });
		await boot(page, {}, "?desktop&frame");
		await systemRenames(page);
		await openFixture(page, "sample.pdf");
		await expect(page.getByTestId("pdf-page-field")).toHaveValue("1", {
			timeout: 20_000,
		});
		// A second document, so the tabs show at Home.
		const text = readFileSync("fixtures/sample.txt").toString("base64");
		await page.evaluate((b64) => {
			const bytes = Uint8Array.from(atob(b64), (c) => c.charCodeAt(0));
			window.__paperwrenTestFile = new File([bytes], "sample.txt");
		}, text);
		await page.keyboard.press("Control+o");
		const tabs = page.getByTestId("tab");
		await expect(tabs).toHaveText(["sample.pdf", "sample.txt"]);
		await page.getByTestId("tab-home").click();
		const recent = page.getByTestId("recent").filter({ hasText: "sample.pdf" });
		await recent.getByRole("button", { name: /More actions/ }).click();
		await page.getByTestId("menu-rename").click();
		await page.getByTestId("rename-input").fill("Q3");
		await page.getByTestId("rename-go").click();
		const renamed = page.getByTestId("recent").filter({ hasText: "Q3.pdf" });
		await expect(renamed).toHaveCount(1);
		await expect(tabs).toHaveText(["Q3.pdf", "sample.txt"]);
		// Opened again, it is the same tab, under its new name.
		await renamed.getByRole("button").first().click();
		await expect(tabs).toHaveCount(2);
		await expect(page).toHaveTitle(/Q3\.pdf/);
	});

	/** Stand in for the Android shell: `picker` gives it the system's own
	 * document picker (as 1.8 does; without it, the old picker is used),
	 * `refuse` is what its provider answers a rename with. What the page
	 * asks of it is kept in window.__shell. */
	async function androidShell(
		page: Page,
		shell: { picker?: "works" | "fails"; refuse?: string } = {},
	) {
		await page.addInitScript((shell) => {
			const w = window as unknown as Record<string, unknown>;
			const asked = {
				picks: [] as unknown[],
				renames: [] as string[][],
				kept: [] as string[],
				released: [] as string[],
			};
			w.__shell = asked;
			const docs: Record<string, { name: string; bytes: string }> = {};
			w.__shellDocs = docs;
			const copies: Record<string, Blob> = {};
			window.__paperwrenTestCopies = copies;
			const later = (fn: () => void) => window.setTimeout(fn, 10);
			w.__paperwrenAndroid = {
				displayName: (uri: string) => docs[uri]?.name ?? "",
				contentSize: () => 0,
				importPicked(uri: string, token: string) {
					const doc = docs[uri];
					const path = `/data/files/imports/${Object.keys(docs).indexOf(uri)}/${doc.name}`;
					copies[path] = new Blob([
						Uint8Array.from(atob(doc.bytes), (c) => c.charCodeAt(0)),
					]);
					later(() =>
						window.__paperwrenImported?.(token, {
							path,
							name: doc.name,
							size: copies[path].size,
						}),
					);
					return true;
				},
			};
			const extras: Record<string, unknown> = {
				keepAwake() {},
				releaseFolder: (uri: string) => asked.released.push(uri),
				renameDocument(uri: string, name: string, token: string) {
					asked.renames.push([uri, name]);
					later(() =>
						window.__paperwrenRenamed?.(
							token,
							shell.refuse ?? { uri: `${uri}-renamed`, name },
						),
					);
					return true;
				},
			};
			if (shell.picker) {
				extras.pickDocuments = (
					token: string,
					pictures: boolean,
					multiple: boolean,
				) => {
					asked.picks.push({ pictures, multiple });
					if (shell.picker === "fails") return false;
					later(() => window.__paperwrenPicked?.(token, Object.keys(docs)));
					return true;
				};
				extras.keepDocument = (uri: string) => asked.kept.push(uri);
				extras.canRenameDocument = () => !shell.refuse;
			}
			w.__paperwrenAndroidExtras = extras;
		}, shell);
	}

	/** A document the shell's picker gives, at `uri`. */
	async function inPicker(page: Page, uri: string, fixture: string) {
		const bytes = readFileSync(`fixtures/${fixture}`).toString("base64");
		await page.evaluate(
			({ uri, name, bytes }) => {
				const w = window as unknown as {
					__shellDocs: Record<string, { name: string; bytes: string }>;
				};
				w.__shellDocs[uri] = { name, bytes };
			},
			{ uri, name: fixture, bytes },
		);
	}

	const shellAsked = (page: Page) =>
		page.evaluate(
			() =>
				(
					window as unknown as {
						__shell: {
							picks: unknown[];
							renames: string[][];
							kept: string[];
							released: string[];
						};
					}
				).__shell,
		);

	const ORIGINAL =
		"content://com.android.providers.downloads.documents/document/msf%3A31";

	test("Android: a file picked with Open file is renamed where it is", async ({
		page,
	}) => {
		await androidShell(page, { picker: "works" });
		await boot(page);
		await inPicker(page, ORIGINAL, "sample.pdf");
		await page.getByTestId("open-file").click();
		await expect(page.getByTestId("pdf-page")).toHaveText("1 / 3", {
			timeout: 20_000,
		});
		// Its original is kept over restarts, as Recent files names it.
		await expect
			.poll(async () => (await shellAsked(page)).kept)
			.toEqual([ORIGINAL]);
		expect((await shellAsked(page)).picks).toEqual([
			{ pictures: false, multiple: false },
		]);

		await page.getByTestId("file-more").click();
		await page.getByTestId("file-rename").click();
		// The original is renamed: nothing to warn about.
		await expect(page.getByTestId("rename-input")).toHaveValue("sample");
		await expect(page.getByTestId("rename-in-app")).toHaveCount(0);
		await page.getByTestId("rename-input").fill("Q3");
		await page.getByTestId("rename-go").click();
		const toast = page.getByTestId("toast");
		await expect(toast).toContainText("Renamed to Q3.pdf");
		await expect(toast).not.toContainText("in Paperwren");
		const asked = await shellAsked(page);
		expect(asked.renames).toEqual([[ORIGINAL, "Q3.pdf"]]);
		await expect(page.getByTestId("viewer").locator("header")).toContainText(
			"Q3.pdf",
		);
		// Its new address is held, and the old one let go.
		await expect
			.poll(async () => (await shellAsked(page)).kept)
			.toEqual([ORIGINAL, `${ORIGINAL}-renamed`]);
		expect((await shellAsked(page)).released).toEqual([ORIGINAL]);
		await expect(page.getByTestId("pdf-page")).toHaveText("1 / 3", {
			timeout: 20_000,
		});

		// Recent files has it under its new name, and a second rename asks
		// for the original at its new address.
		await page.getByTestId("viewer-back").click();
		const recent = page.getByTestId("recent");
		await expect(recent).toHaveCount(1);
		await expect(recent.first()).toContainText("Q3.pdf");
		const stored = await page.evaluate(() =>
			JSON.parse(localStorage.getItem("paperwren.recents_v2") ?? "[]"),
		);
		expect(stored[0].reopen).toMatchObject({
			kind: "managed",
			origin: `${ORIGINAL}-renamed`,
		});
		await recent
			.first()
			.getByRole("button", { name: /More actions/ })
			.click();
		await page.getByTestId("menu-rename").click();
		await expect(page.getByTestId("rename-in-app")).toHaveCount(0);
		await page.getByTestId("rename-input").fill("Q4");
		await page.getByTestId("rename-go").click();
		await expect(recent.first()).toContainText("Q4.pdf");
		expect((await shellAsked(page)).renames[1]).toEqual([
			`${ORIGINAL}-renamed`,
			"Q4.pdf",
		]);

		// Removed from Recent files, its original is let go once Undo has
		// passed.
		await recent
			.first()
			.getByRole("button", { name: /More actions/ })
			.click();
		await page.getByTestId("menu-remove").click();
		await expect(recent).toHaveCount(0);
		await expect
			.poll(async () => (await shellAsked(page)).released, { timeout: 10_000 })
			.toContain(`${ORIGINAL}-renamed-renamed`);
	});

	test("Android: a provider that will not rename the original says so", async ({
		page,
	}) => {
		await androidShell(page, { picker: "works", refuse: "unsupported" });
		await boot(page);
		await inPicker(page, ORIGINAL, "sample.pdf");
		await page.getByTestId("open-file").click();
		await expect(page.getByTestId("pdf-page")).toHaveText("1 / 3", {
			timeout: 20_000,
		});
		await page.getByTestId("file-more").click();
		await page.getByTestId("file-rename").click();
		await expect(page.getByTestId("rename-in-app")).toContainText(
			"in Paperwren only",
		);
		await page.getByTestId("rename-input").fill("Q3");
		await page.getByTestId("rename-go").click();
		await expect(page.getByTestId("toast")).toContainText(
			"Renamed to Q3.pdf in Paperwren. The original file keeps its name.",
		);
		await expect(page.getByTestId("viewer").locator("header")).toContainText(
			"Q3.pdf",
		);
		// The original out of reach for good, its address is let go.
		await expect
			.poll(async () => (await shellAsked(page)).released)
			.toEqual([ORIGINAL]);
		await page.getByTestId("viewer-back").click();
		await expect(page.getByTestId("recent").first()).toContainText("Q3.pdf");
	});

	for (const picker of [undefined, "fails"] as const)
		test(`Android: ${picker ? "a picker that fails" : "an older shell"} still opens the file the old way`, async ({
			page,
		}) => {
			await androidShell(page, { picker });
			await boot(page);
			await openFixture(page, "sample.pdf");
			await expect(page.getByTestId("pdf-page")).toHaveText("1 / 3", {
				timeout: 20_000,
			});
			expect((await shellAsked(page)).picks).toHaveLength(picker ? 1 : 0);
			await page.getByTestId("file-more").click();
			await page.getByTestId("file-rename").click();
			await expect(page.getByTestId("rename-in-app")).toContainText(
				"in Paperwren only",
			);
			await page.getByTestId("rename-input").fill("Q3");
			await page.getByTestId("rename-go").click();
			await expect(page.getByTestId("toast")).toContainText(
				"in Paperwren. The original file keeps its name.",
			);
			expect((await shellAsked(page)).renames).toEqual([]);
		});

	test("a refused rename keeps the old name everywhere", async ({ page }) => {
		await boot(page);
		await systemRenames(page, {
			kind: "io",
			message:
				"The process cannot access the file because it is being used by another process. (os error 32)",
		});
		await openFixture(page, "sample.pdf");
		await expect(page.getByTestId("pdf-page")).toHaveText("1 / 3", {
			timeout: 20_000,
		});
		await page.getByTestId("file-more").click();
		await page.getByTestId("file-rename").click();
		await page.getByTestId("rename-input").fill("Q3");
		await page.getByTestId("rename-go").click();
		await expect(page.getByTestId("rename-error")).toContainText(
			"Another app is using this file",
		);
		const asked = await page.evaluate(() => window.__paperwrenTestRenames);
		expect(asked?.map((a) => a.name)).toEqual(["Q3.pdf"]);
		// Nothing changed: the dialog stays to try again, and the old name
		// is the one shown and kept.
		await expect(page.getByTestId("rename")).toBeVisible();
		await page.getByRole("button", { name: "Cancel" }).click();
		await expect(page.getByTestId("viewer").locator("header")).toContainText(
			"sample.pdf",
		);
		await page.getByTestId("viewer-back").click();
		await expect(page.getByTestId("recent").first()).toContainText(
			"sample.pdf",
		);
	});
});

/** Draw a wave on the signature pad. */
async function sign(page: Page) {
	const pad = await page.getByTestId("signature-canvas").boundingBox();
	if (!pad) throw new Error("no pad");
	await page.mouse.move(pad.x + 30, pad.y + pad.height * 0.6);
	await page.mouse.down();
	for (let i = 0; i <= 24; i++)
		await page.mouse.move(
			pad.x + 30 + i * 10,
			pad.y + pad.height * (0.6 + 0.2 * Math.sin(i / 3)),
		);
	await page.mouse.up();
}

/** Save the editor's copy and return its bytes. A question comes first
 * only when there is something to say. */
async function saveCopy(page: Page) {
	const download = page.waitForEvent("download");
	await page.getByTestId("fill-save").click();
	const go = page.getByTestId("fill-save-go");
	await Promise.race([download, go.waitFor()]);
	if (await go.isVisible()) await go.click();
	const file = await download;
	const path = await file.path();
	return {
		name: file.suggestedFilename(),
		bytes: new Uint8Array(readFileSync(path)),
	};
}

test.describe("fill & sign", () => {
	test("the review predicts which answers remain editable in the copy", async ({
		page,
	}) => {
		const original = await PDFDocument.create();
		const sheet = original.addPage([500, 600]);
		const field = original.getForm().createTextField("Reference");
		field.addToPage(sheet, { x: 60, y: 450, width: 240, height: 36 });
		field.setText("Draft");
		const source = await original.save();
		await boot(page);
		await page.getByTestId("home-tool-sign").click();
		await addFile(page, source, "editable.pdf");
		const reference = page.getByTestId("fill-sign").getByLabel("Reference");
		await reference.fill("Final");
		await reference.blur();
		await page.getByTestId("fill-save").click();
		const review = page
			.getByTestId("fill-save-ask")
			.getByTestId("export-summary");
		const option = page.getByTestId("fill-flatten");
		await expect(option).not.toBeChecked();
		await expect(review).toContainText("Form fields kept");
		await option.check();
		await expect(review).toContainText("Form flattened");
		await expect(review).not.toContainText("Form fields kept");
		await option.uncheck();
		await expect(review).toContainText("Form fields kept");
		await option.check();
		const download = page.waitForEvent("download");
		await page.getByTestId("fill-save-go").click();
		const bytes = readFileSync(await (await download).path());
		const copy = await PDFDocument.load(bytes);
		expect(copy.getForm().getFields()).toHaveLength(0);
		expect((await texts(new Uint8Array(bytes)))[0].text).toContain("Final");
		const before = await PDFDocument.load(source);
		expect(before.getForm().getTextField("Reference").getText()).toBe("Draft");
	});

	test("a canceled flatten choice cannot flatten a later mark-only copy", async ({
		page,
	}) => {
		await boot(page);
		await page.getByTestId("home-tool-sign").click();
		await addFile(page, "features/form.pdf");
		const editor = page.getByTestId("fill-sign");
		const name = editor.getByLabel("fullname");
		const initial = await name.inputValue();
		await name.fill("Ayesha");
		await page.getByTestId("fill-save").click();
		await page.getByTestId("fill-flatten").check();
		await page
			.getByTestId("fill-save-ask")
			.getByRole("button", { name: "Cancel" })
			.click();
		await name.fill(initial);
		await name.blur();
		const save = page.getByTestId("fill-save");
		await expect(save).toBeDisabled();
		const pages = editor.getByTestId("fill-pages");
		await expect(pages).not.toHaveAttribute("data-typing");
		await pickTool(page, "check");
		await editor
			.getByTestId("fill-page")
			.first()
			.click({ position: { x: 90, y: 65 } });
		const mark = editor.getByTestId("fill-item");
		await expect(save).toBeEnabled();
		await toolDone(page);
		// Wait for the new mark to settle before starting the real drag.
		await mark.hover();
		const box = await mark.boundingBox();
		if (!box) throw new Error("Missing check mark");
		await page.mouse.down();
		await expect(save).toBeDisabled();
		await page.mouse.move(box.x + 50, box.y + 50);
		await expect(save).toBeDisabled();
		await mark.dispatchEvent("pointercancel", {
			pointerId: 88,
			pointerType: "touch",
		});
		await expect(save).toBeDisabled();
		await page.mouse.up();
		await expect(save).toBeEnabled();
		const copy = await PDFDocument.load((await saveCopy(page)).bytes);
		expect(copy.getForm().getTextField("fullname").getText() ?? "").toBe(
			initial,
		);
	});

	test("a Yes or No question keeps the box that was tapped, and says what is missing before it saves", async ({
		page,
	}) => {
		await boot(page);
		await page.getByTestId("home-tool-sign").click();
		await addFile(page, "features/questions.pdf");
		const editor = page.getByTestId("fill-sign");
		const box = (name: string) =>
			editor.getByRole("checkbox", { name, exact: true });
		await box("Allergies · No").click();
		await expect(box("Allergies · No")).toBeChecked();
		await expect(box("Allergies · Yes")).not.toBeChecked();
		await box("Allergies · No").click();
		await expect(box("Allergies · No")).not.toBeChecked();
		await expect(page.getByTestId("fill-save")).toBeDisabled();
		await box("Allergies · Yes").click();
		await box("Allergies · No").click();
		// What the file had: shown, in any script, and taken away again.
		await expect(box("Licence · Нет")).toBeChecked();
		await expect(box("Smoker · No")).toBeChecked();
		await box("Smoker · No").click();
		await expect(box("Smoker · No")).not.toBeChecked();
		// One question drawn twice is one answer.
		await editor.getByLabel("Copy", { exact: true }).first().click();
		await expect(
			editor.getByRole("checkbox", { name: "Copy", checked: true }),
		).toHaveCount(2);

		await page.getByTestId("fill-save").click();
		await expect(page.getByTestId("fill-needed")).toContainText(
			"1 required box is empty.",
		);
		await expect(page.getByTestId("fill-sums")).toBeVisible();
		await page.getByTestId("fill-needed-show").click();
		await expect(page.getByTestId("fill-save-ask")).toHaveCount(0);
		const legal = editor.getByLabel("Full legal name");
		await expect(legal).toBeFocused();
		await expect(legal).toHaveAttribute("aria-required", "true");
		await legal.fill("Ada");
		await page.getByTestId("fill-save").click();
		await expect(page.getByTestId("fill-save-go")).toBeVisible();
		await expect(page.getByTestId("fill-needed")).toHaveCount(0);
		const download = page.waitForEvent("download");
		await page.getByTestId("fill-save-go").click();
		const form = (
			await PDFDocument.load(readFileSync(await (await download).path()))
		).getForm();
		const saved = (name: string) => {
			const { acroField } = form.getCheckBox(name);
			return [
				acroField.getValue(),
				...acroField.getWidgets().map((w) => w.getAppearanceState()),
			].map((state) => state?.decodeText());
		};
		expect(saved("Allergies")).toEqual(["No", "Off", "No"]);
		expect(saved("Smoker")).toEqual(["Off", "Off", "Off"]);
		expect(saved("Copy")).toEqual(["On", "On", "On"]);
		expect(
			form.getTextField("topmostSubform[0].Page1[0].f1_01[0]").getText(),
		).toBe("Ada");
		// The box for formatted text that nobody touched.
		expect(form.getTextField("Comments").isRichFormatted()).toBe(true);
	});

	test("a form left half done comes back when the app starts again, until it is saved or discarded", async ({
		page,
	}) => {
		const open = async () => {
			await page.getByTestId("home-tool-sign").click();
			await addFile(page, "features/form.pdf");
		};
		const kept = () =>
			page.evaluate(() =>
				Object.keys(localStorage).filter((key) => key.includes("fill_")),
			);
		await boot(page);
		await open();
		const editor = page.getByTestId("fill-sign");
		const name = editor.getByLabel("fullname");
		const items = editor.getByTestId("fill-item");
		await name.fill("Ada Lovelace");
		await editor.getByTestId("fill-sign-here").click();
		await sign(page);
		await page.getByTestId("signature-done").click();
		await expect(items).toHaveCount(1);
		await expect.poll(async () => (await kept()).length).toBe(2);

		// The phone ends the app, as it does behind a picker.
		await page.reload();
		await open();
		await expect(name).toHaveValue("Ada Lovelace");
		await expect(items).toHaveCount(1);
		const said = page.getByTestId("toast");
		await expect(said).toContainText("Your unsaved work is back.");
		await said.getByRole("button", { name: "Start over" }).click();
		await expect(name).toHaveValue("");
		await expect(items).toHaveCount(0);
		await said.getByRole("button", { name: "Undo" }).click();
		await expect(name).toHaveValue("Ada Lovelace");
		await expect(items).toHaveCount(1);

		// Saved on the way out: the copy has it all, and nothing is kept.
		await page.getByTestId("fill-close").click();
		await page.getByTestId("fill-leave-save").click();
		await expect(page.getByTestId("fill-leave")).toHaveCount(0);
		const download = page.waitForEvent("download");
		await page.getByTestId("fill-save-go").click();
		const copy = await PDFDocument.load(
			readFileSync(await (await download).path()),
		);
		expect(copy.getForm().getTextField("fullname").getText()).toBe(
			"Ada Lovelace",
		);
		await expect(editor).toHaveCount(0);
		await expect.poll(kept).toEqual([]);

		// Discarded: nothing is kept either, and nothing comes back.
		await page.getByTestId("tool-go").click();
		await name.fill("Bob");
		await expect.poll(async () => (await kept()).length).toBe(1);
		await page.getByTestId("fill-close").click();
		await page.getByTestId("fill-discard").click();
		await expect(editor).toHaveCount(0);
		await expect.poll(kept).toEqual([]);
		await page.getByTestId("tool-go").click();
		await expect(name).toHaveValue("");
	});

	test("initials go on every page at once, and into the file once", async ({
		page,
	}) => {
		const source = await PDFDocument.create();
		const shapes: Array<[number, number]> = [
			[595, 842],
			[612, 792],
			[842, 595],
			[298, 420],
		];
		for (const size of shapes) source.addPage(size).drawText("A page");
		await boot(page);
		await page.getByTestId("home-tool-sign").click();
		await addFile(page, await source.save(), "lease.pdf");
		const editor = page.getByTestId("fill-sign");
		const items = editor.getByTestId("fill-item");
		await pickTool(page, "initials");
		await sign(page);
		await page.getByTestId("signature-done").click();
		await expect(items).toHaveCount(1);
		await editor.getByTestId("fill-everywhere").click();
		await expect(items).toHaveCount(4);
		await expect(page.getByTestId("toast")).toContainText(
			"Also put on 3 other pages",
		);
		await expect(editor.getByTestId("fill-everywhere")).toHaveCount(0);
		await page.getByTestId("fill-undo").click();
		await expect(items).toHaveCount(1);
		await page.getByTestId("fill-redo").click();
		await expect(items).toHaveCount(4);
		const doc = await PDFDocument.load((await saveCopy(page)).bytes);
		const pictures = new Set(
			doc.getPages().map(
				(sheet) =>
					sheet.node
						.Resources()
						?.lookup(PDFName.of("XObject"))
						?.toString()
						.match(/\d+ 0 R/)?.[0],
			),
		);
		expect(pictures.size).toBe(1);
		expect([...pictures][0]).toBeTruthy();
	});

	test("a place someone has signed is left alone, and the free one is signed", async ({
		page,
	}) => {
		const source = await PDFDocument.create();
		const sheet = source.addPage([600, 800]);
		const form = source.catalog.getOrCreateAcroForm();
		for (const [name, y] of [
			["Landlord", 600],
			["Tenant", 450],
		] as const) {
			const place = source.context.register(
				source.context.obj({
					Type: "Annot",
					Subtype: "Widget",
					FT: "Sig",
					T: PDFString.of(name),
					Rect: [100, y, 400, y + 60],
					F: 4,
					P: sheet.ref,
					...(name === "Landlord" && {
						V: {
							Type: "Sig",
							ByteRange: [0, 1, 2, 3],
							Contents: PDFString.of("signed"),
						},
					}),
				}),
			);
			sheet.node.addAnnot(place);
			form.addField(place);
		}
		await boot(page);
		await page.getByTestId("home-tool-sign").click();
		await addFile(
			page,
			await source.save({
				useObjectStreams: false,
				updateFieldAppearances: false,
			}),
			"lease.pdf",
		);
		const editor = page.getByTestId("fill-sign");
		await expect(editor.getByTestId("fill-sign-here")).toHaveCount(1);
		await expect(
			editor.getByRole("img", { name: "This place is already signed" }),
		).toHaveCount(1);
		// Put on by itself, the signature goes to the free place.
		const free = await editor.getByTestId("fill-sign-here").boundingBox();
		await editor.getByTestId("fill-tool-sign").click();
		await sign(page);
		await page.getByTestId("signature-done").click();
		const item = await editor.getByTestId("fill-item").boundingBox();
		if (!free || !item) throw new Error("Missing the place or the signature");
		const middle = item.y + item.height / 2;
		expect(middle).toBeGreaterThan(free.y);
		expect(middle).toBeLessThan(free.y + free.height);
		await expect(editor.getByTestId("fill-sign-here")).toHaveCount(0);
	});

	test("optional prefilled choices can be cleared from the keyboard", async ({
		page,
	}) => {
		const source = await PDFDocument.create();
		const sheet = source.addPage([500, 600]);
		const form = source.getForm();
		const radio = form.createRadioGroup("size");
		radio.enableOffToggling();
		radio.addOptionToPage("Small", sheet, {
			x: 20,
			y: 500,
			width: 20,
			height: 20,
		});
		radio.addOptionToPage("Large", sheet, {
			x: 80,
			y: 500,
			width: 20,
			height: 20,
		});
		radio.select("Small");
		const pick = form.createDropdown("plan");
		pick.addOptions(["Monthly", "Yearly"]);
		pick.addToPage(sheet, { x: 20, y: 450, width: 120, height: 24 });
		pick.select("Yearly");
		await boot(page);
		await page.getByTestId("home-tool-sign").click();
		await addFile(page, await source.save(), "choices.pdf");
		const group = page.getByRole("radiogroup", { name: "size" });
		const options = group.getByRole("radio");
		await expect(options.first()).toBeChecked();
		await options.first().press("ArrowRight");
		await expect(options.last()).toBeChecked();
		await options.last().press("Space");
		await expect(options.last()).not.toBeChecked();
		await page.getByLabel("plan").selectOption("");
		const result = (
			await PDFDocument.load((await saveCopy(page)).bytes)
		).getForm();
		expect(result.getRadioGroup("size").getSelected()).toBeUndefined();
		expect(result.getDropdown("plan").getSelected()).toEqual([]);
	});

	test("desktop signing keeps its controls above the page and adapts to narrow windows", async ({
		page,
	}, testInfo) => {
		await page.setViewportSize({ width: 1536, height: 824 });
		await boot(page, { settings_v2: { theme: "dark" } }, "?desktop&frame");
		await page.getByTestId("home-tool-sign").click();
		await addFile(page, "features/form.pdf");
		const editor = page.getByTestId("fill-sign");
		const pages = page.getByTestId("fill-pages");
		const actions = page.getByTestId("fill-actions");
		await expect(page.getByTestId("fill-sign-here")).toBeVisible();
		for (const width of [1536, 1340, 1280, 1100, 1000, 700]) {
			await page.setViewportSize({ width, height: 824 });
			await expect
				.poll(async () => (await pages.boundingBox())?.y)
				.toBeLessThan(width >= 1340 ? 80 : 120);
			// The last tool is whole, not cut off at the end of its row.
			await expect(page.getByTestId("fill-tool-digital")).toBeInViewport({
				ratio: 1,
			});
			const pageBox = await pages.boundingBox();
			if (!pageBox) throw new Error("No document area");
			expect(pageBox.y + pageBox.height).toBe(824);
			const controls = [
				page.getByTestId("fill-close"),
				...["sign", "initials", "text", "date", "check", "cross"].map((kind) =>
					page.getByTestId(`fill-tool-${kind}`),
				),
				actions,
				page.getByTestId("window-controls"),
			];
			const boxes = await Promise.all(
				controls.map((control) => control.boundingBox()),
			);
			for (const box of boxes) {
				if (!box) throw new Error("Missing control");
				expect(box.x).toBeGreaterThanOrEqual(0);
				expect(box.x + box.width).toBeLessThanOrEqual(width);
				expect(box.y + box.height).toBeLessThanOrEqual(pageBox.y);
			}
			const save = await page.getByTestId("fill-save").boundingBox();
			expect((save?.x ?? 0) + (save?.width ?? 0)).toBeLessThanOrEqual(
				width - 138,
			);
		}
		await page.setViewportSize({ width: 1536, height: 824 });
		await page.getByTestId("fill-tool-text").click();
		await expect(page.getByTestId("fill-hint")).toContainText(
			"where the text goes",
		);
		await page
			.getByTestId("fill-guidance")
			.getByRole("button", { name: "Cancel", exact: true })
			.click();
		await expect(page.getByTestId("fill-tool-text")).toHaveAttribute(
			"aria-pressed",
			"false",
		);
		await actions.getByRole("button", { name: "Zoom in", exact: true }).click();
		await expect(actions).toContainText("150%");
		await actions
			.getByRole("button", { name: "Zoom out", exact: true })
			.click();
		await editor.getByLabel("fullname").fill("Ayesha Khan");
		await expect(page.getByTestId("fill-save")).toBeEnabled();
		await page.screenshot({
			path: testInfo.outputPath("compact-signing-desktop.png"),
		});
		// The native Windows controls must also stay clear of the title in RTL.
		await page.evaluate(() => {
			document.documentElement.dir = "rtl";
		});
		const close = await page.getByTestId("fill-close").boundingBox();
		expect((close?.x ?? 0) + (close?.width ?? 0)).toBeLessThanOrEqual(
			1536 - 138,
		);
		await page.evaluate(() => {
			document.documentElement.dir = "ltr";
		});
		await page.setViewportSize({ width: 360, height: 800 });
		await expect(page.getByTestId("fill-save")).toBeInViewport();
		// A window as narrow as a phone gets the phone's layout: Save above
		// the page, the tools under it.
		const smallPage = await pages.boundingBox();
		const smallSave = await page.getByTestId("fill-save").boundingBox();
		const smallTool = await page.getByTestId("fill-tool-sign").boundingBox();
		expect(
			(smallSave?.y ?? 999) + (smallSave?.height ?? 0),
		).toBeLessThanOrEqual(smallPage?.y ?? 0);
		expect(smallTool?.y).toBeGreaterThanOrEqual(
			(smallPage?.y ?? 0) + (smallPage?.height ?? 0),
		);
		await page.getByTestId("fill-save").click();
		await expect(page.getByTestId("fill-save-go")).toBeVisible();
	});

	test("ink swatches stay round and pen widths survive expansion, undo and export", async ({
		page,
	}) => {
		await page.setViewportSize({ width: 1280, height: 800 });
		await boot(page, {}, "?desktop");
		await page.getByTestId("home-tool-sign").click();
		await addFile(page, "features/form.pdf");
		await pickTool(page, "initials");
		const canvas = page.getByTestId("signature-canvas");
		const drawLine = async (x: number) => {
			const box = await canvas.boundingBox();
			if (!box) throw new Error("No signature canvas");
			await page.mouse.move(box.x + box.width * x, box.y + box.height * 0.3);
			await page.mouse.down();
			await page.mouse.move(box.x + box.width * x, box.y + box.height * 0.7, {
				steps: 12,
			});
			await page.mouse.up();
		};
		const pixels = () =>
			canvas.evaluate((el: HTMLCanvasElement) => el.toDataURL());
		const blue = page.getByRole("button", { name: "Blue ink", exact: true });
		for (const swatch of [
			blue,
			page.getByRole("button", { name: "Black ink", exact: true }),
		]) {
			const outer = await swatch.boundingBox();
			const inner = await swatch.locator("span").boundingBox();
			if (!outer || !inner) throw new Error("Missing ink swatch");
			expect(outer.width).toBeCloseTo(outer.height, 2);
			expect(inner.width).toBeCloseTo(inner.height, 2);
		}
		await expect(
			page.getByRole("button", { name: "Medium pen", exact: true }),
		).toHaveAttribute("aria-pressed", "true");
		await drawLine(0.2);
		await page.getByTestId("signature-fullscreen").click();
		await expect
			.poll(async () => (await canvas.boundingBox())?.width)
			.toBeGreaterThan(1000);
		await drawLine(0.65);
		await page.getByRole("button", { name: "Thick pen", exact: true }).click();
		await drawLine(0.85);
		await page.getByRole("button", { name: "Thin pen", exact: true }).click();
		await drawLine(0.45);
		await blue.click();
		await expect(blue).toHaveAttribute("aria-pressed", "true");
		const beforeUndo = await pixels();
		await page.getByTestId("signature-undo").click();
		expect(await pixels()).not.toBe(beforeUndo);
		await page.getByTestId("signature-redo").click();
		expect(await pixels()).toBe(beforeUndo);
		await page.getByTestId("signature-fullscreen-done").click();
		await expect(
			page.getByRole("button", { name: "Thin pen", exact: true }),
		).toHaveAttribute("aria-pressed", "true");
		await page.getByTestId("signature-keep").check();
		await page.getByTestId("signature-done").click();
		// Inspect the saved image itself: four separate blue strokes, with the
		// two medium strokes equally thick despite being drawn at different zooms.
		const [saved] = await keptSignatures(page);
		const widths = await page.evaluate(async (saved) => {
			const image = new Image();
			image.src = saved.src;
			await image.decode();
			const out = document.createElement("canvas");
			out.width = image.width;
			out.height = image.height;
			const ctx = out.getContext("2d");
			if (!ctx) throw new Error("No canvas context");
			ctx.drawImage(image, 0, 0);
			const row = ctx.getImageData(
				0,
				Math.floor(out.height / 2),
				out.width,
				1,
			).data;
			const runs: number[] = [];
			let length = 0;
			for (let x = 0; x <= out.width; x++) {
				if (x < out.width && row[x * 4 + 3] > 128) {
					if (row[x * 4 + 2] < row[x * 4] * 3)
						throw new Error("Ink is not blue");
					length++;
				} else if (length) {
					runs.push(length);
					length = 0;
				}
			}
			return runs;
		}, saved);
		expect(widths).toHaveLength(4);
		expect(Math.abs(widths[0] - widths[2])).toBeLessThanOrEqual(1);
		expect(widths[1]).toBeLessThan(widths[0] * 0.7);
		expect(widths[3]).toBeGreaterThan(widths[2] * 1.5);
	});

	test("initials accept touch strokes and the pad stays whole in landscape", async ({
		page,
	}) => {
		await page.setViewportSize({ width: 320, height: 568 });
		await boot(page);
		await page.getByTestId("home-tool-sign").click();
		await addFile(page, "features/form.pdf");
		await pickTool(page, "initials");
		// A phone draws on the whole screen: no toggle, nothing to scroll.
		await expect(page.getByTestId("signature-fullscreen")).toHaveCount(0);
		await expect(page.getByTestId("signature-done")).toBeInViewport();
		const canvas = page.getByTestId("signature-canvas");
		const box = await canvas.boundingBox();
		if (!box) throw new Error("No signature canvas");
		const touch = await page.context().newCDPSession(page);
		await touch.send("Emulation.setTouchEmulationEnabled", { enabled: true });
		await touch.send("Input.dispatchTouchEvent", {
			type: "touchStart",
			touchPoints: [{ x: box.x + 40, y: box.y + 40 }],
		});
		for (let n = 1; n <= 12; n++) {
			await touch.send("Input.dispatchTouchEvent", {
				type: "touchMove",
				touchPoints: [{ x: box.x + 40 + n * 12, y: box.y + 40 + n * 16 }],
			});
		}
		await touch.send("Input.dispatchTouchEvent", {
			type: "touchEnd",
			touchPoints: [],
		});
		await touch.detach();
		await expect(page.getByTestId("signature-undo")).toBeEnabled();
		const before = await canvas.evaluate((el: HTMLCanvasElement) =>
			el.toDataURL(),
		);
		await page.getByTestId("signature-undo").click();
		await page.getByTestId("signature-redo").click();
		expect(
			await canvas.evaluate((el: HTMLCanvasElement) => el.toDataURL()),
		).toBe(before);
		await page.setViewportSize({ width: 568, height: 320 });
		await expect(page.getByTestId("signature-done")).toBeInViewport();
		await expect
			.poll(async () => (await canvas.boundingBox())?.height)
			.toBeGreaterThan(100);
		await page.getByTestId("signature-keep").check();
		await page.getByTestId("signature-done").click();
		await expect(page.getByTestId("signature-pad")).toHaveCount(0);
		const [kept] = await keptSignatures(page);
		expect(kept.initials).toBe(true);
		expect(Math.max(kept.w, kept.h)).toBeGreaterThan(1000);
	});

	test("a stray touch cannot remove the stroke already on the signature pad", async ({
		page,
	}) => {
		await boot(page);
		await page.getByTestId("home-tool-sign").click();
		await addFile(page, "features/form.pdf");
		await pickTool(page, "initials");
		const pad = page.getByTestId("signature-canvas");
		const box = await pad.boundingBox();
		if (!box) throw new Error("No signature canvas");
		await page.mouse.move(box.x + 40, box.y + 40);
		await page.mouse.down();
		await page.mouse.move(box.x + 80, box.y + 60);
		for (const event of ["pointerdown", "pointercancel"])
			await pad.dispatchEvent(event, {
				pointerType: "touch",
				pointerId: 88,
				button: 0,
			});
		await page.mouse.move(box.x + 120, box.y + 40);
		await page.mouse.up();
		const undo = page.getByTestId("signature-undo");
		await expect(undo).toBeEnabled();
		await undo.click();
		await expect(undo).toBeDisabled();
		await expect(page.getByTestId("signature-done")).toBeDisabled();
	});

	test("a phone signature fills the screen, keeps its shape on rotation, and supports redo", async ({
		page,
	}) => {
		await page.setViewportSize({ width: 360, height: 800 });
		await boot(page);
		await page.getByTestId("home-tool-sign").click();
		await addFile(page, "features/form.pdf");
		await page.getByTestId("fill-sign-here").click();
		const canvas = page.getByTestId("signature-canvas");
		const pixels = () =>
			canvas.evaluate((el: HTMLCanvasElement) => el.toDataURL());
		const inkShape = () =>
			canvas.evaluate((el: HTMLCanvasElement) => {
				const ctx = el.getContext("2d");
				if (!ctx) throw new Error("No canvas context");
				const data = ctx.getImageData(0, 0, el.width, el.height).data;
				let left = el.width;
				let right = -1;
				let top = el.height;
				let bottom = -1;
				for (let y = 0; y < el.height; y++)
					for (let x = 0; x < el.width; x++) {
						if (data[(y * el.width + x) * 4 + 3] < 32) continue;
						left = Math.min(left, x);
						right = Math.max(right, x);
						top = Math.min(top, y);
						bottom = Math.max(bottom, y);
					}
				return {
					width: right - left + 1,
					ratio: (right - left + 1) / (bottom - top + 1),
				};
			});
		await expect
			.poll(async () => (await canvas.boundingBox())?.height)
			.toBeGreaterThan(400);
		await expect(page.getByTestId("signature-done")).toBeInViewport();
		await sign(page);
		const portrait = await inkShape();
		const drawn = await pixels();
		await page.getByTestId("signature-undo").click();
		await expect(page.getByTestId("signature-undo")).toBeDisabled();
		await page.getByTestId("signature-redo").click();
		expect(await pixels()).toBe(drawn);
		await page.setViewportSize({ width: 800, height: 360 });
		await expect
			.poll(async () => (await canvas.boundingBox())?.width)
			.toBeGreaterThan(700);
		await expect
			.poll(async () => (await inkShape()).ratio)
			.toBeCloseTo(portrait.ratio, 1);
		await expect(page.getByTestId("signature-done")).toBeInViewport();
		await page.setViewportSize({ width: 360, height: 800 });
		await expect
			.poll(async () => (await canvas.boundingBox())?.height)
			.toBeGreaterThan(400);
		await expect
			.poll(async () => (await inkShape()).ratio)
			.toBeCloseTo(portrait.ratio, 1);
		// Turning the phone back and forth cannot shrink the signature.
		const small = await inkShape();
		await page.setViewportSize({ width: 800, height: 360 });
		await page.setViewportSize({ width: 360, height: 800 });
		await expect
			.poll(async () => (await inkShape()).width)
			.toBeCloseTo(small.width, 0);
		await page.getByTestId("signature-undo").click();
		await expect(page.getByTestId("signature-done")).toBeDisabled();
		await sign(page);
		await expect(page.getByTestId("signature-redo")).toBeDisabled();
		await page.getByTestId("signature-clear").click();
		await expect(page.getByTestId("signature-done")).toBeDisabled();
		await expect(page.getByTestId("signature-redo")).toBeDisabled();
		await sign(page);
		await page.getByTestId("signature-keep").check();
		await page.getByTestId("signature-done").click();
		await expect(page.getByTestId("fill-item")).toHaveCount(1);
		const [kept] = await keptSignatures(page);
		expect(Math.max(kept.w, kept.h)).toBeGreaterThan(1000);
		const saved = await saveCopy(page);
		const doc = await pdfjs.getDocument({
			data: saved.bytes.slice(),
			verbosity: 0,
		}).promise;
		expect((await (await doc.getPage(1)).getOperatorList()).fnArray).toContain(
			pdfjs.OPS.paintImageXObject,
		);
		await doc.destroy();
	});

	test("marks are placed, moved, resized and removed from the keyboard", async ({
		page,
	}) => {
		await page.setViewportSize({ width: 1280, height: 800 });
		await boot(page, {}, "?desktop");
		await openFixture(page, "features/form.pdf");
		await expect(page.getByTestId("pdf-page-field")).toHaveValue("1", {
			timeout: 20_000,
		});
		await page.getByTestId("file-more").click();
		await page.getByTestId("pdf-fill-sign").click();
		const editor = page.getByTestId("fill-sign");
		await expect(editor.getByTestId("fill-field")).toHaveCount(5);

		// A tool chosen from the keyboard is placed at once, in the middle
		// of the page on screen; typed text goes into it.
		await editor.getByTestId("fill-tool-text").focus();
		await page.keyboard.press("Enter");
		const item = editor.getByTestId("fill-item");
		await expect(item).toHaveCount(1);
		await expect(editor.getByTestId("fill-item-text")).toBeFocused();
		await page.keyboard.type("Hello");
		await page.keyboard.press("Enter");
		// The mark keeps the keyboard: the arrows move it, + makes it larger.
		await expect(item).toBeFocused();
		await expect(editor.getByTestId("fill-hint")).toContainText("arrow keys");
		const box = () =>
			item.evaluate((el) => ({
				left: Number.parseFloat((el as HTMLElement).style.left),
				width: Number.parseFloat((el as HTMLElement).style.width),
			}));
		const from = await box();
		await page.keyboard.press("ArrowRight");
		await page.keyboard.press("Shift+ArrowRight");
		expect((await box()).left).toBeGreaterThan(from.left + 4);
		await page.keyboard.press("+");
		expect((await box()).width).toBeGreaterThan(from.width);
		await expect(item).toHaveAttribute("aria-label", "Hello");

		// A tick, chosen with Space; Delete takes it away again.
		await editor.getByTestId("fill-tool-check").focus();
		await page.keyboard.press("Space");
		await expect(item).toHaveCount(2);
		await expect(item.nth(1)).toBeFocused();
		await expect(item.nth(1)).toHaveAttribute("aria-label", "Tick");
		await page.keyboard.press("Delete");
		await expect(item).toHaveCount(1);
	});

	test("a form is filled in and signed, and saved as a copy", async ({
		page,
	}) => {
		await boot(page);
		await openFixture(page, "features/form.pdf");
		await expect(page.getByTestId("pdf-page")).toHaveText("1 / 2", {
			timeout: 20_000,
		});
		await page.getByTestId("file-more").click();
		await page.getByTestId("pdf-fill-sign").click();
		const editor = page.getByTestId("fill-sign");
		await expect(editor.getByTestId("fill-field")).toHaveCount(5);
		await expect(page.getByTestId("fill-save")).toBeDisabled();

		const name = editor.getByLabel("fullname");
		await name.fill("Ayesha Khan");
		// Too small to read on a screen this narrow, it came closer.
		await expect
			.poll(() =>
				name.evaluate((el) => Number.parseFloat(getComputedStyle(el).fontSize)),
			)
			.toBeGreaterThanOrEqual(15);
		// Done typing: the page is whole again, to put things on it.
		await name.blur();
		await expect
			.poll(() =>
				name.evaluate((el) => Number.parseFloat(getComputedStyle(el).fontSize)),
			)
			.toBeLessThan(12);
		await editor.getByLabel("agree").click();
		await editor.getByLabel("plan").selectOption("Yearly");
		const sizes = editor.getByRole("radiogroup", { name: "size" });
		await sizes
			.getByRole("radio", { name: /^size · / })
			.nth(1)
			.click();

		// The file's signature field: drawn once, kept for next time.
		await editor.getByTestId("fill-sign-here").click();
		await sign(page);
		await page.getByTestId("signature-keep").check();
		await page.getByTestId("signature-done").click();
		await expect(editor.getByTestId("fill-item")).toHaveCount(1);
		await expect(editor.getByTestId("fill-sign-here")).toHaveCount(0);

		// A line of text, typed where it was put.
		await pickTool(page, "text");
		const first = await editor.getByTestId("fill-page").first().boundingBox();
		if (!first) throw new Error("no page");
		await page.mouse.click(
			first.x + first.width * 0.1,
			first.y + first.height * 0.4,
		);
		await page.keyboard.type("Approved by the club");
		await page.keyboard.press("Enter");
		// A tick, then taken away again.
		await pickTool(page, "check");
		await page.mouse.click(
			first.x + first.width * 0.8,
			first.y + first.height * 0.6,
		);
		await expect(editor.getByTestId("fill-item")).toHaveCount(3);
		await toolDone(page);
		await editor.getByTestId("fill-item").last().click();
		await editor.getByTestId("fill-item-remove").click();
		await expect(editor.getByTestId("fill-item")).toHaveCount(2);

		// The page on its side is signed with the same signature: the tool
		// puts it on the page, and a tap says where.
		await editor.getByTestId("fill-page").nth(1).scrollIntoViewIfNeeded();
		await editor.getByTestId("fill-tool-sign").click();
		await expect(editor.getByTestId("fill-item")).toHaveCount(3);
		const second = await editor.getByTestId("fill-page").nth(1).boundingBox();
		if (!second) throw new Error("no page");
		await page.mouse.click(
			second.x + second.width / 2,
			second.y + second.height / 2,
		);
		await expect(editor.getByTestId("fill-item")).toHaveCount(3);

		const saved = await saveCopy(page);
		expect(saved.name).toBe("form (signed).pdf");
		await expect(editor).toHaveCount(0);
		await expect(page.getByText("Saved as form (signed).pdf")).toBeVisible();

		const form = (await PDFDocument.load(saved.bytes)).getForm();
		expect(form.getTextField("fullname").getText()).toBe("Ayesha Khan");
		expect(form.getCheckBox("agree").isChecked()).toBe(true);
		expect(form.getDropdown("plan").getSelected()).toEqual(["Yearly"]);
		expect(form.getRadioGroup("size").getSelected()).toBe("L");
		const doc = await PDFDocument.load(saved.bytes);
		expect(doc.getPage(1).getRotation().angle).toBe(90);
		// The text went in as text, the signatures as pictures.
		const read = await pdfjs.getDocument({
			data: saved.bytes.slice(),
			verbosity: 0,
		}).promise;
		const words = async (n: number) =>
			(await (await read.getPage(n)).getTextContent()).items
				.map((i) => ("str" in i ? i.str : ""))
				.join(" ");
		expect(await words(1)).toContain("Approved by the club");
		for (const n of [1, 2]) {
			const ops = await (await read.getPage(n)).getOperatorList();
			expect(ops.fnArray).toContain(pdfjs.OPS.paintImageXObject);
		}
		await read.destroy();
	});

	test("typed text is saved in its handwriting face as real text, and other scripts as a picture", async ({
		page,
	}) => {
		await page.setViewportSize({ width: 1280, height: 800 });
		await boot(page, {}, "?desktop");
		await page.getByTestId("home-tool-sign").click();
		await addFile(page, "features/form.pdf");
		const editor = page.getByTestId("fill-sign");
		await expect(editor.getByTestId("fill-field")).toHaveCount(5);
		// The lettering is there with the text tool in hand, not before.
		await expect(page.getByTestId("fill-face-neat")).toBeHidden();
		await editor.getByTestId("fill-tool-text").click();
		await page.getByTestId("fill-face-neat").click();
		await expect(page.getByTestId("fill-face-neat")).toHaveAttribute(
			"aria-checked",
			"true",
		);
		await toolDone(page);
		const first = await editor.getByTestId("fill-page").first().boundingBox();
		if (!first) throw new Error("no page");
		const type = async (text: string, at: number) => {
			await editor.getByTestId("fill-tool-text").click();
			await page.mouse.click(
				first.x + first.width * 0.1,
				first.y + first.height * at,
			);
			await page.keyboard.type(text);
			await page.keyboard.press("Enter");
		};
		await type("Approved by Ayesha Khan", 0.4);
		await type("سلام دنیا", 0.47);
		const words = editor.getByTestId("fill-item").locator("span[dir]");
		await expect(words).toHaveCount(2);
		// Shown as saved: the face for a line it writes, Plain for one it
		// cannot.
		const families = await words.evaluateAll((all) =>
			all.map((el) => getComputedStyle(el).fontFamily),
		);
		expect(families[0]).toContain("Patrick Hand");
		expect(families[1]).toContain("Helvetica");

		const saved = await saveCopy(page);
		const read = await pdfjs.getDocument({
			data: saved.bytes.slice(),
			verbosity: 0,
		}).promise;
		const one = await read.getPage(1);
		const text = await one.getTextContent();
		const line = text.items.find(
			(i) => "str" in i && i.str === "Approved by Ayesha Khan",
		);
		if (!line || !("fontName" in line)) throw new Error("no typed line");
		const ops = await one.getOperatorList();
		expect(one.commonObjs.get(line.fontName).name).toContain("PatrickHand");
		// The Urdu line is a picture of it, in its own order.
		expect(text.items.some((i) => "str" in i && i.str.includes("سلام"))).toBe(
			false,
		);
		expect(ops.fnArray).toContain(pdfjs.OPS.paintImageXObject);
		await read.destroy();
	});

	test("form fields are drawn once, and their text follows the zoom", async ({
		page,
	}) => {
		await page.setViewportSize({ width: 1280, height: 800 });
		await boot(page, {}, "?desktop");
		await page.getByTestId("home-tool-sign").click();
		await addFile(page, "features/form.pdf");
		const editor = page.getByTestId("fill-sign");
		const plan = editor.getByLabel("plan");
		await expect(plan).toBeVisible();
		const size = () =>
			plan.evaluate((el) => Number.parseFloat(getComputedStyle(el).fontSize));
		const at100 = await size();
		await editor.getByLabel("Zoom in").click();
		await editor.getByLabel("Zoom in").click();
		await expect.poll(size).toBeCloseTo(at100 * 2, 0);
		await plan.scrollIntoViewIfNeeded();
		const canvas = editor.locator("canvas[data-drawn]").first();
		await expect(canvas).toBeAttached();
		// Under the field, the page's picture is bare paper: the file's own
		// "Monthly" is not drawn there too.
		await expect
			.poll(() =>
				plan.evaluate((field) => {
					const page = field.closest("[data-page]");
					const art = page?.querySelector("canvas");
					const ctx = art?.getContext("2d");
					if (!page || !art || !ctx || !art.dataset.drawn) return -1;
					const p = page.getBoundingClientRect();
					const f = field.getBoundingClientRect();
					const k = art.width / p.width;
					const data = ctx.getImageData(
						(f.left - p.left + 4) * k,
						(f.top - p.top + 4) * k,
						(f.width - 8) * k,
						(f.height - 8) * k,
					).data;
					let dark = 0;
					for (let i = 0; i < data.length; i += 4)
						if (data[i] + data[i + 1] + data[i + 2] < 450) dark++;
					return dark;
				}),
			)
			.toBe(0);
	});

	test("leaving with changes asks first; a typed signature works too", async ({
		page,
	}) => {
		await boot(page);
		await openFixture(page, "features/form.pdf");
		await expect(page.getByTestId("pdf-page")).toHaveText("1 / 2", {
			timeout: 20_000,
		});
		await page.getByTestId("file-more").click();
		await page.getByTestId("pdf-fill-sign").click();
		const editor = page.getByTestId("fill-sign");
		await editor.getByTestId("fill-tool-sign").click();
		await page.getByTestId("signature-type").click();
		// The same three faces on every system, bundled; a long name
		// shrinks to show whole.
		await page
			.getByTestId("signature-name")
			.fill("Ayesha Khan Siddiqui Rahman");
		const hands = page.getByTestId("signature-hand");
		await expect(hands).toHaveCount(3);
		await expect
			.poll(() =>
				page.evaluate(() =>
					["Dancing Script", "Great Vibes", "Caveat"].every((face) =>
						document.fonts.check(`20px "${face}"`),
					),
				),
			)
			.toBe(true);
		const sizes = await hands.evaluateAll((els) =>
			els.map((el) => Number.parseFloat(getComputedStyle(el).fontSize)),
		);
		expect(Math.min(...sizes)).toBeLessThan(38);
		await page.getByTestId("signature-name").fill("Ayesha Khan");
		await expect(page.getByTestId("signature-keep")).not.toBeChecked();
		await page.getByTestId("signature-done").click();
		const box = await editor.getByTestId("fill-page").first().boundingBox();
		if (!box) throw new Error("no page");
		await page.mouse.click(box.x + box.width / 2, box.y + box.height * 0.7);
		await expect(editor.getByTestId("fill-item")).toHaveCount(1);

		// Dragged by its corner it grows, keeping its shape.
		const item = editor.getByTestId("fill-item");
		const before = await item.boundingBox();
		const corner = await editor.getByTestId("fill-item-size").boundingBox();
		if (!before || !corner) throw new Error("no item");
		await page.mouse.move(corner.x + 9, corner.y + 9);
		await page.mouse.down();
		await page.mouse.move(corner.x + 69, corner.y + 40, { steps: 5 });
		await page.mouse.up();
		const after = await item.boundingBox();
		expect(after?.width ?? 0).toBeGreaterThan(before.width * 1.3);
		expect((after?.width ?? 0) / (after?.height ?? 1)).toBeCloseTo(
			before.width / before.height,
			1,
		);

		await page.keyboard.press("Escape");
		await page.getByTestId("fill-close").click();
		await expect(page.getByTestId("fill-leave")).toBeVisible();
		await page.getByRole("button", { name: "Keep editing" }).click();
		await expect(editor).toBeVisible();
		await page.getByTestId("fill-close").click();
		await page.getByTestId("fill-discard").click();
		await expect(editor).toHaveCount(0);

		// The signature was not kept.
		await page.getByTestId("file-more").click();
		await page.getByTestId("pdf-fill-sign").click();
		await editor.getByTestId("fill-tool-sign").click();
		await expect(page.getByTestId("signature-pad")).toBeVisible();
	});
});

test.describe("fill & sign by touch", () => {
	test.use({
		viewport: { width: 390, height: 844 },
		isMobile: true,
		hasTouch: true,
	});

	test("a phone keeps the page first: Save on top, four tools and More, one ink", async ({
		page,
	}) => {
		await page.setViewportSize({ width: 360, height: 640 });
		await boot(page);
		await page.getByTestId("home-tool-sign").click();
		await addFile(page, "features/form.pdf");
		const editor = page.getByTestId("fill-sign");
		await expect(editor.getByTestId("fill-field")).toHaveCount(5);
		// Save in the top bar, above the page; the tools below it.
		const pages = await page.getByTestId("fill-pages").boundingBox();
		const save = await page.getByTestId("fill-save").boundingBox();
		expect((save?.y ?? 999) + (save?.height ?? 0)).toBeLessThanOrEqual(
			pages?.y ?? 0,
		);
		const bar = editor.locator("[role=toolbar] button");
		await expect(bar).toHaveCount(5);
		for (const box of await bar.evaluateAll((els) =>
			els.map((el) => el.getBoundingClientRect().toJSON()),
		)) {
			expect(box.left).toBeGreaterThanOrEqual(0);
			expect(box.right).toBeLessThanOrEqual(360);
			expect(box.top).toBeGreaterThanOrEqual(
				(pages?.y ?? 0) + (pages?.height ?? 0) - 1,
			);
		}
		// No hint until there is a next step.
		await expect(page.getByTestId("fill-guidance")).toHaveCount(0);
		await page.getByTestId("fill-tool-text").click();
		await expect(page.getByTestId("fill-hint")).toContainText(
			"where the text goes",
		);
		await page
			.getByTestId("fill-guidance")
			.getByRole("button", { name: "Cancel", exact: true })
			.click();
		await expect(page.getByTestId("fill-guidance")).toHaveCount(0);
		// The rarer tools are in More, and nothing else is.
		await page.getByTestId("fill-tool-more").click();
		const more = page.getByTestId("fill-more");
		for (const id of ["initials", "stamp", "cross", "digital"])
			await expect(more.getByTestId(`fill-tool-${id}`)).toBeVisible();
		await expect(more.locator("button")).toHaveCount(5);
		await page.keyboard.press("Escape");
		// The ink and the lettering come with what is written in them.
		await expect(page.getByTestId("fill-style")).toHaveCount(0);
		await page.getByTestId("fill-tool-text").click();
		await expect(page.getByTestId("fill-face-cursive")).toBeVisible();
		await page.getByTestId("fill-ink-black").click();
		await toolDone(page);
		await expect(page.getByTestId("fill-style")).toHaveCount(0);
		// Out of the way, the zoom is there for the keyboard.
		const zoom = page.getByTestId("fill-zoom-in");
		const shown = () =>
			zoom.evaluate((el) =>
				el.parentElement ? getComputedStyle(el.parentElement).opacity : "",
			);
		expect(await shown()).toBe("0");
		await zoom.focus();
		await expect.poll(shown).toBe("1");
		const wide = () =>
			editor
				.getByTestId("fill-page")
				.first()
				.evaluate((el) => el.getBoundingClientRect().width);
		const before = await wide();
		await page.keyboard.press("Enter");
		await expect.poll(wide).toBeGreaterThan(before * 1.3);
		// The signature takes the same ink.
		await page.getByTestId("fill-tool-sign").click();
		await expect(
			page
				.getByTestId("signature-pad")
				.getByRole("button", { name: "Black ink" }),
		).toHaveAttribute("aria-pressed", "true");
	});

	test("typed words read on a phone while they are typed", async ({ page }) => {
		await boot(page);
		await page.getByTestId("home-tool-sign").click();
		await addFile(page, "features/form.pdf");
		const editor = page.getByTestId("fill-sign");
		await expect(editor.getByTestId("fill-field")).toHaveCount(5);
		await page.getByTestId("fill-tool-text").click();
		const box = await editor.getByTestId("fill-page").first().boundingBox();
		if (!box) throw new Error("no page");
		await page.mouse.click(box.x + box.width * 0.3, box.y + box.height * 0.75);
		const field = page.getByTestId("fill-item-text");
		await expect(field).toBeFocused();
		await page.keyboard.type("Ayesha Khan, Lahore");
		// At a size that reads, every word in view.
		const typing = await field.evaluate((el: HTMLInputElement) => ({
			size: Number.parseFloat(getComputedStyle(el).fontSize),
			whole: el.scrollWidth <= el.clientWidth + 1 && el.scrollLeft === 0,
		}));
		expect(typing.size).toBeGreaterThanOrEqual(16);
		expect(typing.whole).toBe(true);
		// Typed, the mark is its own size on the page again.
		await page.keyboard.press("Enter");
		await expect(field).toHaveCount(0);
		const placed = await editor
			.getByTestId("fill-item")
			.first()
			.evaluate((el) =>
				Number.parseFloat(
					getComputedStyle(el.querySelector("span") ?? el).fontSize,
				),
			);
		expect(placed).toBeLessThan(16);
	});

	test("a finger scroll places nothing; one tap places one mark", async ({
		page,
	}) => {
		await boot(page);
		await page.getByTestId("home-tool-sign").click();
		await addFile(page, "features/form.pdf");
		const editor = page.getByTestId("fill-sign");
		await expect(editor.getByTestId("fill-field")).toHaveCount(5);
		await editor.getByTestId("fill-tool-sign").click();
		await page.getByTestId("signature-type").click();
		await page.getByTestId("signature-name").fill("Ayesha Khan");
		await expect(page.getByTestId("signature-keep")).not.toBeChecked();
		await page.getByTestId("signature-done").click();

		const pages = editor.getByTestId("fill-pages");
		const box = await pages.boundingBox();
		if (!box) throw new Error("no pages");
		await page.touchscreen.tap(box.x + box.width / 2, box.y + 300);
		const items = editor.getByTestId("fill-item");
		await expect(items).toHaveCount(1);
		// The tool is put down: a later touch can't add another.
		await expect(pages).not.toHaveAttribute("data-tool", /./);

		const cdp = await page.context().newCDPSession(page);
		const swipe = async (x: number, y: number, dy: number) => {
			await cdp.send("Input.dispatchTouchEvent", {
				type: "touchStart",
				touchPoints: [{ x, y }],
			});
			for (let i = 1; i <= 10; i++)
				await cdp.send("Input.dispatchTouchEvent", {
					type: "touchMove",
					touchPoints: [{ x, y: y + (i * dy) / 10 }],
				});
			await cdp.send("Input.dispatchTouchEvent", {
				type: "touchEnd",
				touchPoints: [],
			});
		};
		// Let go of the signature, then swipe on it, on paper and on a field.
		await page.touchscreen.tap(box.x + 20, box.y + 100);
		const mark = await items.boundingBox();
		if (!mark) throw new Error("no mark");
		const from = await items.evaluate((el) => el.style.left + el.style.top);
		await swipe(mark.x + mark.width / 2, mark.y + mark.height / 2, -250);
		await expect
			.poll(() => pages.evaluate((el) => el.scrollTop))
			.toBeGreaterThan(50);
		for (let k = 0; k < 5; k++) {
			await swipe(box.x + box.width / 2, box.y + box.height - 80, -250);
			await swipe(box.x + box.width / 2, box.y + 200, 200);
		}
		await cdp.detach();
		await expect(items).toHaveCount(1);
		// The signature scrolled with the page, it was not dragged.
		expect(await items.evaluate((el) => el.style.left + el.style.top)).toBe(
			from,
		);
		await pages.evaluate((el) => {
			el.scrollTop = 0;
		});

		// Signing again is one tap on the tool, then one on the page.
		await editor.getByTestId("fill-tool-sign").tap();
		await expect(items).toHaveCount(2);
		await page.touchscreen.tap(box.x + box.width / 2, box.y + 450);
		await expect(items).toHaveCount(2);
	});

	test("one box after another is ticked, and a swipe ticks none", async ({
		page,
	}) => {
		await boot(page);
		await page.getByTestId("home-tool-sign").tap();
		await addFile(page, "features/pictures.pdf");
		const editor = page.getByTestId("fill-sign");
		const items = editor.getByTestId("fill-item");
		const sheet = editor.getByTestId("fill-page").first();
		await expect(sheet).toBeVisible();
		await editor.getByTestId("fill-tool-check").tap();
		const box = await sheet.boundingBox();
		if (!box) throw new Error("no page");
		// A line apart, as printed boxes are: the second is not taken for a
		// tap on the first.
		const line = (20 / 842) * box.height;
		const at = (n: number): [number, number] => [
			box.x + box.width / 2,
			box.y + 200 + n * line,
		];
		for (const n of [0, 1, 2]) {
			await page.touchscreen.tap(...at(n));
			await expect(items).toHaveCount(n + 1);
		}
		// 12 points wide on a page 595 wide, with the finger in its middle.
		const first = await items.first().boundingBox();
		if (!first) throw new Error("no tick");
		expect((first.width / box.width) * 595).toBeCloseTo(12, 0);
		expect(first.x + first.width / 2).toBeCloseTo(at(0)[0], 0);

		const pages = editor.getByTestId("fill-pages");
		const cdp = await page.context().newCDPSession(page);
		for (const dy of [-220, 220, -60, 60]) {
			const [x, y] = [box.x + box.width / 2, 420];
			await cdp.send("Input.dispatchTouchEvent", {
				type: "touchStart",
				touchPoints: [{ x, y }],
			});
			for (let i = 1; i <= 6; i++)
				await cdp.send("Input.dispatchTouchEvent", {
					type: "touchMove",
					touchPoints: [{ x, y: y + (i * dy) / 6 }],
				});
			await cdp.send("Input.dispatchTouchEvent", {
				type: "touchEnd",
				touchPoints: [],
			});
		}
		await cdp.detach();
		await expect(items).toHaveCount(3);
		await expect(pages).toHaveAttribute("data-tool", "check");
		await editor.getByTestId("fill-tool-done").tap();
		await expect(pages).not.toHaveAttribute("data-tool");
	});

	test("a page that asks for a signature is signed in three taps, and in two the next time", async ({
		page,
	}) => {
		await boot(page);
		await page.evaluate(
			(text) => {
				window.__paperwrenTestFile = new File([text], "lease.pdf");
			},
			longPdf(1, "Signature: ______________"),
		);
		await page.getByTestId("open-file").tap();
		// The button says so in words while the page has a place to sign.
		const button = page.getByTestId("pdf-sign");
		await expect(button).toHaveText("Sign", { timeout: 20_000 });
		await button.tap();
		await sign(page);
		await page.getByTestId("signature-keep").check();
		await page.getByTestId("signature-done").tap();
		const editor = page.getByTestId("fill-sign");
		await expect(editor.getByTestId("fill-item")).toHaveCount(1);
		await expect(editor.getByTestId("fill-sign-here")).toHaveCount(0);
		// Nothing to ask: Save saves.
		const saves = async () => {
			const download = page.waitForEvent("download");
			await page.getByTestId("fill-save").tap();
			await expect(page.getByTestId("fill-save-ask")).toHaveCount(0);
			expect((await download).suggestedFilename()).toBe("lease (signed).pdf");
			await expect(editor).toHaveCount(0);
		};
		await saves();
		// One is kept now: it is on the page at once.
		await button.tap();
		await expect(editor.getByTestId("fill-item")).toHaveCount(1);
		await expect(page.getByTestId("signature-pad")).toHaveCount(0);
		await saves();
	});

	test("a tap on a field of a form fills it in, and the button says so", async ({
		page,
	}) => {
		await boot(page);
		await openFixture(page, "features/form.pdf");
		const button = page.getByTestId("pdf-sign");
		await expect(button).toHaveText("Fill in", { timeout: 20_000 });
		const box = await button.boundingBox();
		expect(box?.height).toBeGreaterThanOrEqual(44);
		// The button opens the form, not the signature pad.
		await button.tap();
		const editor = page.getByTestId("fill-sign");
		await expect(editor.getByTestId("fill-field")).toHaveCount(5);
		await expect(page.getByTestId("signature-pad")).toHaveCount(0);
		await editor.getByRole("button", { name: "Close" }).tap();
		await expect(editor).toHaveCount(0);

		// "Full name" is at 160-460, 722-744 of an A4 page.
		const paper = await page
			.locator('.page[data-page-number="1"]')
			.boundingBox();
		if (!paper) throw new Error("no page");
		const at = (x: number, y: number) =>
			page.touchscreen.tap(
				paper.x + (x / 595.28) * paper.width,
				paper.y + ((841.89 - y) / 841.89) * paper.height,
			);
		await at(310, 733);
		await expect(editor.getByTestId("fill-field").first()).toBeFocused();
		await page.keyboard.type("Ada");
		await expect(editor.getByTestId("fill-field").first()).toHaveValue("Ada");
	});

	test("nothing covers anything in the editor, and the page keeps most of the screen", async ({
		page,
	}) => {
		await boot(page, { settings_v2: { language: "ru" } });
		await openFixture(page, "features/form.pdf");
		await expect(page.getByTestId("pdf-sign")).toHaveAttribute(
			"data-here",
			"true",
			{ timeout: 20_000 },
		);
		await page.getByTestId("pdf-sign").tap();
		await page.getByTestId("fill-sign-here").tap();
		await sign(page);
		await page.getByTestId("signature-done").tap();
		await expect(page.getByTestId("fill-item")).toHaveCount(1);
		for (const picked of [true, false]) {
			if (!picked) await page.getByTestId("fill-item-done").tap();
			for (const [width, height] of [
				[375, 812],
				[812, 375],
				[320, 568],
				[568, 320],
			]) {
				await page.setViewportSize({ width, height });
				const look = () =>
					page.getByTestId("fill-sign").evaluate((editor) => {
						const pages = editor.querySelector('[data-testid="fill-pages"]');
						if (!pages) return { problems: ["no pages"], share: 0 };
						const named = [
							...editor.querySelectorAll("header button, [role=toolbar] > *"),
							pages,
						].map((el) => ({
							name: (el as HTMLElement).dataset.testid ?? el.textContent,
							box: el.getBoundingClientRect(),
						}));
						const problems: string[] = [];
						named.forEach((a, i) => {
							if (a.box.left < -1 || a.box.right > innerWidth + 1)
								problems.push(`${a.name} is off the side`);
							if (a.box.top < -1 || a.box.bottom > innerHeight + 1)
								problems.push(`${a.name} is off the end`);
							for (const b of named.slice(i + 1))
								if (
									Math.min(a.box.right, b.box.right) -
										Math.max(a.box.left, b.box.left) >
										1 &&
									Math.min(a.box.bottom, b.box.bottom) -
										Math.max(a.box.top, b.box.top) >
										1
								)
									problems.push(`${a.name} over ${b.name}`);
						});
						const paper = pages.getBoundingClientRect();
						return {
							problems,
							share: (paper.width * paper.height) / (innerWidth * innerHeight),
						};
					});
				await expect
					.poll(async () => (await look()).problems, {
						message: `${width}x${height}`,
					})
					.toEqual([]);
				expect((await look()).share).toBeGreaterThan(0.7);
			}
		}
	});

	test("the pad fits a phone on its side, and two fingers draw nothing", async ({
		page,
	}) => {
		await page.setViewportSize({ width: 740, height: 360 });
		await boot(page);
		await page.getByTestId("home-tool-sign").click();
		await addFile(page, "features/form.pdf");
		await page.getByTestId("fill-tool-sign").click();
		const pad = page.getByTestId("signature-pad");
		await expect(page.getByTestId("signature-done")).toBeInViewport();
		// Nothing in the dialog scrolls.
		expect(
			await pad.evaluate((d) =>
				[d, ...d.querySelectorAll("*")].some(
					(e) =>
						e.scrollHeight > e.clientHeight + 2 &&
						["auto", "scroll"].includes(getComputedStyle(e).overflowY),
				),
			),
		).toBe(false);
		const box = await page.getByTestId("signature-canvas").boundingBox();
		if (!box) throw new Error("no pad");
		expect(box.height).toBeGreaterThan(100);
		const cdp = await page.context().newCDPSession(page);
		const a = { x: box.x + 60, y: box.y + 30, id: 1 };
		const b = { x: box.x + 200, y: box.y + 30, id: 2 };
		await cdp.send("Input.dispatchTouchEvent", {
			type: "touchStart",
			touchPoints: [a],
		});
		await cdp.send("Input.dispatchTouchEvent", {
			type: "touchStart",
			touchPoints: [a, b],
		});
		for (let i = 1; i <= 8; i++)
			await cdp.send("Input.dispatchTouchEvent", {
				type: "touchMove",
				touchPoints: [
					{ ...a, y: a.y + i * 8 },
					{ ...b, y: b.y + i * 8 },
				],
			});
		await cdp.send("Input.dispatchTouchEvent", {
			type: "touchEnd",
			touchPoints: [],
		});
		await cdp.detach();
		await expect(page.getByTestId("signature-done")).toBeDisabled();
	});
});

/** Hand the next pick a fixture (or bytes). */
async function nextPick(
	page: Page,
	fixture: string | Uint8Array,
	name?: string,
) {
	const bytes =
		typeof fixture === "string"
			? readFileSync(`fixtures/${fixture}`)
			: Buffer.from(fixture);
	await page.evaluate(
		({ b64, name }) => {
			const data = Uint8Array.from(atob(b64), (c) => c.charCodeAt(0));
			window.__paperwrenTestFile = new File([data], name);
		},
		{
			b64: bytes.toString("base64"),
			name:
				name ??
				(typeof fixture === "string" ? fixture.split("/").pop() : "file.pdf"),
		},
	);
}

/** Hand the next pick of several these files, in this order. */
async function nextPicks(
	page: Page,
	files: Array<{ name: string; bytes: Uint8Array }>,
) {
	await page.evaluate(
		(list) => {
			window.__paperwrenTestFiles = list.map(
				({ name, b64 }) =>
					new File([Uint8Array.from(atob(b64), (c) => c.charCodeAt(0))], name),
			);
		},
		files.map(({ name, bytes }) => ({
			name,
			b64: Buffer.from(bytes).toString("base64"),
		})),
	);
}

/** A fixture, to be picked with others. */
function fixtureFile(fixture: string, name = fixture.split("/").pop() ?? "") {
	return { name, bytes: new Uint8Array(readFileSync(`fixtures/${fixture}`)) };
}

/** The names in the tool's list of files, top to bottom. */
const listed = (page: Page) =>
	page.getByTestId("tool-file").locator("span[dir=auto]");

/** Add a file to the open tool. */
async function addFile(
	page: Page,
	fixture: string | Uint8Array,
	name?: string,
) {
	const before = await page.getByTestId("tool-file").count();
	await nextPick(page, fixture, name);
	await page.getByTestId("tool-add").click();
	await expect(page.getByTestId("tool-file")).toHaveCount(before + 1);
}

/** Run the tool and return what it saved. */
async function runTool(page: Page) {
	const download = page.waitForEvent("download");
	await page.getByTestId("tool-go").click();
	const file = await download;
	return {
		name: file.suggestedFilename(),
		bytes: new Uint8Array(readFileSync(await file.path())),
	};
}

async function texts(bytes: Uint8Array, password?: string) {
	const doc = await pdfjs.getDocument({
		data: bytes.slice(),
		password,
		verbosity: 0,
	}).promise;
	const out: Array<{ text: string; rotate: number }> = [];
	for (let n = 1; n <= doc.numPages; n++) {
		const page = await doc.getPage(n);
		out.push({
			text: (await page.getTextContent()).items
				.map((i) => ("str" in i ? i.str : ""))
				.join(" "),
			rotate: page.rotate,
		});
	}
	await doc.destroy();
	return out;
}

async function openTool(page: Page, id: string) {
	await page.getByTestId("open-tools").click();
	await expect(page.getByTestId("tools")).toBeVisible();
	await page.getByTestId(`tool-${id}`).click();
}

test("home exposes labeled shortcuts and the complete tools collection on a small phone", async ({
	page,
}) => {
	await page.setViewportSize({ width: 320, height: 568 });
	await boot(page);
	for (const id of ["scan", "sign", "merge", "compress"] as const) {
		const shortcut = page.getByTestId(`home-tool-${id}`);
		await expect(shortcut).toBeInViewport();
		await shortcut.click();
		await expect(page.getByTestId("tools")).toBeVisible();
		await expect(page.getByTestId("tools").locator("h1")).toHaveText(
			{
				scan: "Scan a document",
				sign: "Fill & sign",
				merge: "Merge PDFs",
				compress: "Compress PDF",
			}[id],
		);
		await page.getByTestId("tools-back").click();
		await expect(page.getByTestId("home")).toBeVisible();
	}
	await page.getByRole("button", { name: "All tools" }).click();
	for (const id of [
		"sign",
		"scan",
		"merge",
		"organize",
		"extract",
		"images",
		"pictures",
		"numbers",
		"watermark",
		"protect",
		"unlock",
	])
		await expect(page.getByTestId(`tool-${id}`)).toBeAttached();
});

test.describe("PDF tools", () => {
	test("saving from Back keeps the pictures in the downloaded PDF", async ({
		page,
	}) => {
		await boot(page);
		await openTool(page, "images");
		await addFile(page, "sample.png");
		await page.getByTestId("tools-back").click();
		await page
			.getByRole("button", { name: "Keep editing", exact: true })
			.click();
		await expect(page.getByTestId("tool-file")).toHaveCount(1);
		await page.getByTestId("tools-back").click();
		const download = page.waitForEvent("download");
		await page.getByTestId("leave-save").click();
		const pdf = await PDFDocument.load(
			readFileSync(await (await download).path()),
		);
		expect(pdf.getPageCount()).toBe(1);
		await expect(page.getByTestId("tool-images")).toBeVisible();
	});

	test("saving from Back writes the new page rotation", async ({ page }) => {
		await boot(page);
		await openTool(page, "organize");
		await addFile(page, "sample.pdf");
		await page.getByTestId("tool-page").first().click();
		await page.getByTestId("tool-turn-right").click();
		await expect(page.getByTestId("tool-go")).toBeEnabled();
		await page.getByTestId("tools-back").click();
		const download = page.waitForEvent("download");
		await page.getByTestId("leave-save").click();
		const pdf = await PDFDocument.load(
			readFileSync(await (await download).path()),
		);
		expect(pdf.getPage(0).getRotation().angle).toBe(90);
		await expect(page.getByTestId("tool-organize")).toBeVisible();
	});

	test("merge puts PDFs together in the order set", async ({ page }) => {
		await boot(page);
		await openTool(page, "merge");
		await addFile(page, "features/pictures.pdf");
		await addFile(page, "sample.pdf");
		await expect(page.getByText("6 pages in all")).toBeVisible();
		// sample.pdf first.
		await page.getByTestId("tool-file-up").nth(1).click();
		await expect(page.getByTestId("tool-file").first()).toContainText(
			"sample.pdf",
		);
		const out = await runTool(page);
		expect(out.name).toBe("sample (merged).pdf");
		const pages = await texts(out.bytes);
		expect(pages).toHaveLength(6);
		expect(pages[0].text).toContain("Paperwren test page 1 of 3");
		expect(pages[3].text).not.toContain("Paperwren test page");
		await expect(page.getByTestId("tools").getByRole("status")).toContainText(
			"Saved as sample (merged).pdf",
		);
		await page.getByTestId("tool-file-up").nth(1).click();
		await expect(page.getByText("Saved as sample (merged).pdf")).toHaveCount(0);
		await addFile(page, "features/extras.pdf");
		await expect(page.getByTestId("tool-export-details")).toContainText(
			"Attachments 1",
		);
		await page.getByTestId("tool-file-remove").last().click();
		await expect(page.getByTestId("tool-export-details")).toHaveCount(0);
	});

	test("pages are organized from inside a PDF", async ({ page }) => {
		await boot(page);
		await openFixture(page, "sample.pdf");
		await expect(page.getByTestId("pdf-page")).toHaveText("1 / 3", {
			timeout: 20_000,
		});
		await page.getByTestId("file-more").click();
		await page.getByTestId("pdf-tools").click();
		await page.getByTestId("tool-organize").click();
		await expect(page.getByTestId("tool-page")).toHaveCount(3);
		// Page 3 turned and moved to the front; page 2 taken out.
		await page.getByTestId("tool-page").nth(2).click();
		await page.getByTestId("tool-turn-right").click();
		await page.getByTestId("tool-earlier").click();
		await page.getByTestId("tool-earlier").click();
		await page.getByTestId("tool-page").nth(0).click();
		await page.getByTestId("tool-page").nth(2).click();
		await page.getByTestId("tool-delete").click();
		await expect(page.getByTestId("tool-page")).toHaveCount(2);
		const out = await runTool(page);
		expect(out.name).toBe("sample (organized).pdf");
		const pages = await texts(out.bytes);
		expect(pages.map((p) => p.text.match(/page (\d) of 3/)?.[1])).toEqual([
			"3",
			"1",
		]);
		expect(pages.map((p) => p.rotate)).toEqual([90, 0]);
		// Back leaves the tool, then the tools, back to the document.
		await page.getByTestId("tools-back").click();
		await expect(page.getByTestId("tool-organize")).toBeVisible();
		await page.getByTestId("tools-back").click();
		await expect(page.getByTestId("tools")).toHaveCount(0);
		await expect(page.getByTestId("pdf-scroll")).toBeVisible();
	});

	test("replacing an organized PDF clears the old page order and selection", async ({
		page,
	}) => {
		await boot(page);
		await openTool(page, "organize");
		await addFile(page, "sample.pdf");
		await expect(page.getByTestId("tool-page")).toHaveCount(3);
		await page.getByTestId("tool-page").nth(2).click();
		await page.getByTestId("tool-delete").click();
		await expect(page.getByTestId("tool-page")).toHaveCount(2);
		await page.getByRole("button", { name: "Reset pages" }).click();
		await expect(page.getByTestId("tool-page")).toHaveCount(3);
		await expect(page.getByTestId("tool-go")).toBeDisabled();
		await page.getByTestId("tool-page").nth(2).click();
		await page.getByTestId("tool-turn-right").click();
		await page.getByTestId("tool-file-remove").click();
		await expect(page.getByTestId("leave")).toBeVisible();
		await page.getByTestId("leave-discard").click();
		// Discard lets the file go a task later (askLeave), so wait for it
		// before addFile counts the list; counted early, it saw the old file.
		await expect(page.getByTestId("tool-file")).toHaveCount(0);
		await addFile(page, "features/form.pdf");
		await expect(page.getByTestId("tool-page")).toHaveCount(2);
		await expect(page.getByTestId("tool-page").first()).toHaveAttribute(
			"aria-pressed",
			"false",
		);
		await expect(page.getByTestId("tool-turn-right")).toHaveCount(0);
		await expect(page.getByTestId("tool-go")).toBeDisabled();
	});

	test("organize shows page actions only with pages selected, and keeps focus", async ({
		page,
	}) => {
		await boot(page);
		await openTool(page, "organize");
		await addFile(page, "sample.pdf");
		await expect(page.getByTestId("tool-page")).toHaveCount(3);
		const bar = page.getByRole("toolbar", { name: "Pages" });
		// Nothing selected: only Select all, and the hint.
		await expect(bar.getByRole("button")).toHaveCount(1);
		await expect(bar.getByRole("button", { name: "Select all" })).toBeVisible();
		await expect(page.getByText("Tap pages to select them")).toBeVisible();
		// One page selected: the actions come.
		await page.getByTestId("tool-page").nth(1).click();
		await expect(page.getByTestId("tool-turn-right")).toBeEnabled();
		await expect(page.getByTestId("tool-earlier")).toBeEnabled();
		await expect(page.getByTestId("tool-delete")).toBeEnabled();
		// Earlier to the front turns Earlier off; focus goes to Later.
		await page.getByTestId("tool-earlier").focus();
		await page.keyboard.press("Enter");
		await expect(page.getByTestId("tool-earlier")).toBeDisabled();
		await expect(bar.getByRole("button", { name: "Later" })).toBeFocused();
		// Arrow keys still move along the toolbar.
		await page.keyboard.press("Home");
		await expect(bar.getByRole("button", { name: "Select all" })).toBeFocused();
		// Take out by keyboard: its button goes, focus stays in the toolbar.
		await page.getByTestId("tool-delete").focus();
		await page.keyboard.press("Enter");
		await expect(page.getByTestId("tool-page")).toHaveCount(2);
		await expect(page.getByTestId("tool-delete")).toHaveCount(0);
		await expect(bar.getByRole("button", { name: "Select all" })).toBeFocused();
		// Reset pages by keyboard: the same.
		await bar.getByRole("button", { name: "Reset pages" }).focus();
		await page.keyboard.press("Enter");
		await expect(page.getByTestId("tool-page")).toHaveCount(3);
		await expect(bar.getByRole("button", { name: "Select all" })).toBeFocused();
	});

	test("pages move to a place by number, and every change can be undone", async ({
		page,
	}) => {
		await boot(page);
		await openTool(page, "organize");
		await addFile(page, "sample.pdf");
		const pages = page.getByTestId("tool-page");
		await expect(pages).toHaveCount(3);
		await pages.nth(2).click();
		await page.getByTestId("tool-move-to").click();
		await page.getByTestId("tool-move-field").fill("7");
		await page.getByTestId("tool-move-go").click();
		await expect(page.getByTestId("tool-move")).toContainText(
			"Page number, 1 to 3",
		);
		await page.getByTestId("tool-move-field").fill("1");
		await page.keyboard.press("Enter");
		await expect(page.getByTestId("tool-move")).toHaveCount(0);
		await expect(pages).toHaveText(["3", "1", "2"]);
		// The pages moved stay selected, where they are now.
		await expect(pages.first()).toHaveAttribute("aria-pressed", "true");
		await page.getByTestId("tool-turn-right").click();
		await page.getByTestId("tool-delete").click();
		await expect(pages).toHaveText(["1", "2"]);

		await page.getByTestId("tool-undo").click();
		await expect(pages).toHaveText(["3", "1", "2"]);
		await page.keyboard.press("Control+z");
		await page.keyboard.press("Control+z");
		await expect(pages).toHaveText(["1", "2", "3"]);
		await expect(page.getByTestId("tool-go")).toBeDisabled();
		await expect(page.getByTestId("tool-undo")).toBeDisabled();
		await page.keyboard.press("Control+y");
		await page.getByTestId("tool-redo").click();
		await expect(pages).toHaveText(["3", "1", "2"]);

		const out = await runTool(page);
		const saved = await texts(out.bytes);
		expect(saved.map((p) => p.text.match(/page (\d) of 3/)?.[1])).toEqual([
			"3",
			"1",
			"2",
		]);
		expect(saved.map((p) => p.rotate)).toEqual([90, 0, 0]);
	});

	test("page extraction omits attachments unless explicitly included", async ({
		page,
	}) => {
		await boot(page);
		await openTool(page, "extract");
		await addFile(page, "features/extras.pdf");
		await page.getByTestId("tool-pages-field").fill("1");
		const choice = page.getByTestId("tool-attachments");
		await expect(choice).not.toBeChecked();
		const review = page.getByTestId("export-summary");
		const details = review.getByTestId("tool-export-details");
		const summary = details.locator("summary");
		await expect(summary).toContainText("Attachments 0");
		await expect(details).not.toHaveAttribute("open");
		await summary.press("Enter");
		await expect(details).toHaveAttribute("open", "");
		await expect(details.locator("p").last()).toBeVisible();
		await summary.press("Space");
		await expect(details).not.toHaveAttribute("open");
		const first = await runTool(page);
		const plain = await pdfjs.getDocument({ data: first.bytes }).promise;
		try {
			expect(plain.numPages).toBe(1);
			expect(Object.keys((await plain.getAttachments()) ?? {})).toEqual([]);
		} finally {
			await plain.destroy();
		}
		await choice.check();
		await expect(summary).toContainText("Attachments 1");
		const second = await runTool(page);
		const attached = await pdfjs.getDocument({ data: second.bytes }).promise;
		try {
			expect(Object.keys((await attached.getAttachments()) ?? {})).toEqual([
				"notes.txt",
			]);
		} finally {
			await attached.destroy();
		}
		await page.getByTestId("tool-pages-field").fill("1, 1");
		await page.getByTestId("tool-each").check();
		await expect(summary).toContainText("2 pages · 1, 1");
		await expect(summary).toContainText("ZIP");
		await expect(summary).toContainText("Attachments per PDF 1");
		const { unzipSync } = await import("fflate");
		const files = Object.values(unzipSync((await runTool(page)).bytes));
		expect(files).toHaveLength(2);
		for (const data of files) {
			const part = await pdfjs.getDocument({ data }).promise;
			try {
				expect(part.numPages).toBe(1);
				expect(Object.keys((await part.getAttachments()) ?? {})).toEqual([
					"notes.txt",
				]);
			} finally {
				await part.destroy();
			}
		}
		await page.getByTestId("tool-pages-field").fill("0");
		await expect(review).toHaveCount(0);
		await expect(page.getByTestId("tool-go")).toBeDisabled();
	});

	test("pages are extracted, or split one to a file", async ({ page }) => {
		await boot(page);
		await openTool(page, "extract");
		await addFile(page, "sample.pdf");
		await page.getByTestId("tool-pages-field").fill("9");
		await expect(page.getByTestId("tool-go")).toBeDisabled();
		await expect(page.getByText("The document has 3 pages")).toBeVisible();
		await page.getByTestId("tool-pages-field").fill("-");
		await expect(page.getByTestId("tool-go")).toBeDisabled();
		await page.getByTestId("tool-pages-field").fill("٣، ١ – ٢");
		await expect(page.getByTestId("tool-page-summary")).toHaveText(
			"3 pages · 3, 1–2",
		);
		const some = await runTool(page);
		expect(
			(await texts(some.bytes)).map((p) => p.text.match(/page (\d)/)?.[1]),
		).toEqual(["3", "1", "2"]);
		await page.getByTestId("tool-pages-field").fill("1 - 3, 1");
		await page.getByTestId("tool-each").check();
		const review = page.getByTestId("export-summary");
		await expect(review).toContainText("4 pages · 1–3, 1");
		await expect(review).toContainText("ZIP · One PDF per page");
		await expect(review.locator("details")).toHaveCount(0);
		const all = await runTool(page);
		expect(all.name).toBe("sample (pages).zip");
		const { unzipSync } = await import("fflate");
		const parts = unzipSync(all.bytes);
		expect(Object.keys(parts).sort()).toEqual([
			"sample - page 1 (2).pdf",
			"sample - page 1.pdf",
			"sample - page 2.pdf",
			"sample - page 3.pdf",
		]);
		expect((await texts(parts["sample - page 2.pdf"]))[0].text).toContain(
			"page 2 of 3",
		);
	});

	test("pictures become a PDF, and a PDF becomes pictures", async ({
		page,
	}) => {
		await boot(page);
		await openTool(page, "images");
		await addFile(page, "sample.png");
		await addFile(page, "features/photo.jpg");
		await addFile(page, "features/photo.avif");
		const made = await runTool(page);
		expect(made.name).toBe("sample (pictures).pdf");
		const doc = await PDFDocument.load(made.bytes);
		expect(doc.getPageCount()).toBe(3);
		// A4, turned to suit each picture: the sample is wide.
		const { width, height } = doc.getPage(0).getSize();
		expect([Math.round(width), Math.round(height)]).toEqual([842, 595]);

		await page.getByTestId("tools-back").click();
		await page.getByTestId("tool-pictures").click();
		await addFile(page, "sample.pdf");
		const shots = await runTool(page);
		expect(shots.name).toBe("sample (pictures).zip");
		const { unzipSync } = await import("fflate");
		const jpegs = Object.values(unzipSync(shots.bytes));
		expect(jpegs).toHaveLength(3);
		expect([jpegs[0][0], jpegs[0][1]]).toEqual([0xff, 0xd8]);
	});

	test("a HEIC, each page of a TIFF and an SVG become pages; a picture nothing reads is refused", async ({
		page,
	}) => {
		await boot(page);
		await openTool(page, "images");
		// A HEIC the webview cannot draw goes to libheif; the TIFF has two
		// pages; the SVG is drawn, not handed over as it is.
		await addFile(page, "features/photo.heic");
		await addFile(page, "features/scan.tif");
		await addFile(page, "features/drawing.svg");
		// A HEIC header with nothing after it is said when it comes in,
		// not after Make a PDF.
		const broken = new Uint8Array(256);
		broken.set([0, 0, 0, 24], 0);
		broken.set(new TextEncoder().encode("ftypheic\0\0\0\0mif1heic"), 4);
		await nextPick(page, broken, "broken.heic");
		await page.getByTestId("tool-add").click();
		await expect(page.getByTestId("tool-refused")).toHaveText(
			"broken.heic isn't a picture",
		);
		await expect(page.getByTestId("tool-file")).toHaveCount(3);
		// Trying it again could not help, so that is not offered.
		await expect(page.getByTestId("tool-missing")).toHaveCount(0);
		await page.getByTestId("tool-paper-fit").click();
		const made = await runTool(page);
		expect(made.name).toBe("photo (pictures).pdf");
		const doc = await PDFDocument.load(made.bytes);
		expect(doc.getPageCount()).toBe(4);
		// Each page is its picture's own shape: 160×120, 200×260 twice,
		// and the 3:2 drawing.
		const shapes = doc
			.getPages()
			.map((p) => Math.round((p.getWidth() / p.getHeight()) * 100) / 100);
		expect(shapes).toEqual([1.33, 0.77, 0.77, 1.5]);
	});

	test("page numbers and a watermark", async ({ page }) => {
		await boot(page);
		await openTool(page, "numbers");
		await addFile(page, "sample.pdf");
		await expect(page.getByTestId("tool-style-of")).toHaveText("Page 1 of 9");
		await page.getByTestId("tool-style-of").click();
		const numbered = await texts((await runTool(page)).bytes);
		expect(numbered[2].text).toContain("Page 3 of 3");

		await page.getByTestId("tools-back").click();
		await page.getByTestId("tool-watermark").click();
		await addFile(page, "sample.pdf");
		await page.getByTestId("tool-mark").fill("CONFIDENTIAL");
		const marked = await texts((await runTool(page)).bytes);
		expect(marked.every((p) => p.text.includes("CONFIDENTIAL"))).toBe(true);
	});

	test("a password is added, and taken off again", async ({ page }) => {
		await boot(page);
		await openTool(page, "protect");
		await addFile(page, "sample.pdf");
		await page.getByTestId("tool-new-password").fill("wren-42");
		await page.getByTestId("tool-new-password-again").fill("wren-43");
		await expect(page.getByTestId("tool-go")).toBeDisabled();
		await page.getByTestId("tool-new-password-again").fill("wren-42");
		const locked = await runTool(page);
		expect(locked.name).toBe("sample (locked).pdf");
		await expect(texts(locked.bytes)).rejects.toThrow();
		expect(await texts(locked.bytes, "wren-42")).toHaveLength(3);

		await page.getByTestId("tools-back").click();
		await page.getByTestId("tool-unlock").click();
		await nextPick(page, locked.bytes, "sample (locked).pdf");
		await page.getByTestId("tool-add").click();
		await page.getByTestId("tool-password").fill("nope");
		await page.getByTestId("tool-unlock").click();
		await expect(page.getByText("That password didn't work")).toBeVisible();
		await page.getByTestId("tool-password").fill("wren-42");
		await page.getByTestId("tool-unlock").click();
		await expect(page.getByTestId("tool-file")).toHaveCount(1);
		const open = await runTool(page);
		expect(
			(await texts(open.bytes)).map((p) => p.text.match(/page (\d)/)?.[1]),
		).toEqual(["1", "2", "3"]);
	});

	test("Pictures to PDF asks before losing an unsaved draft", async ({
		page,
	}) => {
		await boot(page);
		await openTool(page, "images");
		await addFile(page, "sample.png");
		await page.getByTestId("tool-paper-letter").click();
		await page.getByTestId("tools-back").click();
		await page.getByRole("button", { name: "Keep editing" }).click();
		await expect(listed(page)).toHaveText(["sample.png"]);
		await runTool(page);
		await page.getByTestId("tools-back").click();
		await expect(page.getByTestId("tool-images")).toBeVisible();
	});

	test("several pictures come in at once, sort by name, and make a PDF in that order", async ({
		page,
	}) => {
		await boot(page);
		await openTool(page, "images");
		// Wider pictures are later: the width shows which page is which.
		const wide = (name: string, px: number) => ({
			name,
			bytes: solidPng(px, 40),
		});
		await nextPicks(page, [
			wide("Scan 10.png", 160),
			wide("Scan 2.png", 80),
			wide("scan 1.png", 40),
			wide("Scan 3.png", 120),
		]);
		await page.getByTestId("tool-add").click();
		// In the order the picker gave them, none of them lost.
		await expect(listed(page)).toHaveText([
			"Scan 10.png",
			"Scan 2.png",
			"scan 1.png",
			"Scan 3.png",
		]);
		await expect(page.getByTestId("tool-add")).toHaveText("Add pictures");
		// Sorted as a person reads: 2 before 10, whatever the case.
		await page.getByTestId("tool-files-sort").click();
		await expect(listed(page)).toHaveText([
			"scan 1.png",
			"Scan 2.png",
			"Scan 3.png",
			"Scan 10.png",
		]);
		// Moved, and one taken away.
		await page
			.getByTestId("tool-file")
			.first()
			.getByRole("button", { name: "Move down" })
			.click();
		await page.getByRole("button", { name: "Remove Scan 10.png" }).click();
		await expect(listed(page)).toHaveText([
			"Scan 2.png",
			"scan 1.png",
			"Scan 3.png",
		]);
		await page.getByTestId("tool-paper-fit").click();
		const made = await runTool(page);
		expect(made.name).toBe("Scan 2 (pictures).pdf");
		const doc = await PDFDocument.load(made.bytes);
		expect(doc.getPageCount()).toBe(3);
		// 96 pixels to the inch, as points: 80, 40 and 120 pixels wide.
		expect(doc.getPages().map((p) => Math.round(p.getWidth()))).toEqual([
			60, 30, 90,
		]);
	});

	test("a pending final PDF blocks an otherwise ready merge", async ({
		page,
	}) => {
		await boot(page);
		await openTool(page, "merge");
		await nextPicks(page, [
			fixtureFile("sample.pdf"),
			fixtureFile("features/form.pdf"),
			fixtureFile("viewer-regressions/locked.pdf"),
		]);
		await page.getByTestId("tool-add").click();
		await expect(page.getByTestId("tool-password")).toBeVisible();
		await expect(listed(page)).toHaveText(["sample.pdf", "form.pdf"]);
		await expect(page.getByTestId("tool-go")).toBeDisabled();
		await page.getByTestId("tool-password").fill("wren");
		await page.getByTestId("tool-unlock").click();
		const result = await texts((await runTool(page)).bytes);
		expect(result).toHaveLength(7);
		expect(result[5].text).toContain("Locked fixture, page 1");
	});

	test("a file a merge cannot take is said and left out, the rest of the pick still comes in", async ({
		page,
	}) => {
		await boot(page);
		await openTool(page, "merge");
		await nextPicks(page, [
			fixtureFile("sample.pdf"),
			fixtureFile("sample.txt"),
			fixtureFile("features/form.pdf"),
			fixtureFile("features/pictures.pdf"),
		]);
		await page.getByTestId("tool-add").click();
		await expect(page.getByTestId("tool-refused")).toHaveText(
			"sample.txt isn't a PDF or a picture",
		);
		await expect(listed(page)).toHaveText([
			"sample.pdf",
			"form.pdf",
			"pictures.pdf",
		]);
		await expect(page.getByText("8 pages in all")).toBeVisible();
		// Nothing waits for a file that can never come in.
		await expect(page.getByTestId("tool-missing")).toHaveCount(0);
		const out = await runTool(page);
		expect(out.name).toBe("sample (merged).pdf");
		const pages = await texts(out.bytes);
		expect(pages).toHaveLength(8);
		expect(pages[0].text).toContain("Paperwren test page 1 of 3");
		expect(pages[2].text).toContain("Paperwren test page 3 of 3");
		expect(pages[3].text).not.toContain("Paperwren test page");
		expect(pages[5].text).not.toContain("Paperwren test page");
	});

	test("pictures are merged with PDFs, each as a page", async ({ page }) => {
		await boot(page);
		await openTool(page, "merge");
		await addFile(page, "sample.pdf");
		await addFile(page, "features/photo.jpg");
		await addFile(page, "features/scan.tif");
		await expect(page.getByText("6 pages in all")).toBeVisible();
		await page.getByTestId("tool-file-up").nth(1).click();
		const out = await runTool(page);
		expect(out.name).toBe("photo (merged).pdf");
		const pages = await texts(out.bytes);
		expect(pages).toHaveLength(6);
		expect(pages[0].text).toBe("");
		expect(pages[1].text).toContain("Paperwren test page 1 of 3");
		// On A4, as Pictures to PDF makes them: the photo lies on its side.
		const doc = await PDFDocument.load(out.bytes);
		const sizes = doc
			.getPages()
			.map((p) => [Math.round(p.getWidth()), Math.round(p.getHeight())]);
		expect(sizes[0]).toEqual([842, 595]);
		expect(sizes[4]).toEqual([595, 842]);
	});

	test("recent files are offered where a tool starts", async ({ page }) => {
		await boot(page);
		// Nothing read yet: nothing is offered.
		await openTool(page, "sign");
		await expect(page.getByTestId("tool-add")).toBeVisible();
		await expect(page.getByTestId("tool-recents")).toHaveCount(0);
		await page.getByTestId("tools-back").click();
		await page.getByTestId("tools-back").click();
		for (const [name, view] of [
			["sample.pdf", "pdf-scroll"],
			["features/form.pdf", "pdf-scroll"],
			["sample.txt", "viewer"],
		]) {
			await openFixture(page, name);
			await expect(page.getByTestId(view)).toBeVisible({ timeout: 20_000 });
			await page.getByTestId("viewer-back").click();
		}
		const names = page.getByTestId("tool-recent");
		// A merge takes one after another, and offers each once.
		await openTool(page, "merge");
		await expect(names).toHaveCount(2);
		await names.filter({ hasText: "sample.pdf" }).click();
		await expect(listed(page)).toHaveText(["sample.pdf"]);
		await expect(names).toHaveCount(1);
		await names.click();
		await expect(listed(page)).toHaveText(["sample.pdf", "form.pdf"]);
		await expect(names).toHaveCount(0);
		await page.getByTestId("tools-back").click();
		// Fill & sign goes straight to the pages.
		await page.getByTestId("tool-sign").click();
		await names.filter({ hasText: "sample.pdf" }).click();
		await expect(page.getByTestId("fill-sign")).toBeVisible({
			timeout: 20_000,
		});
	});

	test("a recent file that is gone is said, and no longer offered", async ({
		page,
	}) => {
		await boot(page);
		await openFixture(page, "sample.pdf");
		await expect(page.getByTestId("pdf-page")).toHaveText("1 / 3", {
			timeout: 20_000,
		});
		await page.getByTestId("viewer-back").click();
		await expect(page.getByTestId("recent")).toHaveCount(1);
		// The browser's copy of it goes, as a file on a disk can.
		await page.evaluate(
			() =>
				new Promise<void>((done, fail) => {
					const opening = indexedDB.open("paperwren-files");
					opening.onerror = () => fail(opening.error);
					opening.onsuccess = () => {
						const work = opening.result.transaction("files", "readwrite");
						work.objectStore("files").clear();
						work.oncomplete = () => {
							opening.result.close();
							done();
						};
					};
				}),
		);
		await page.reload();
		await openTool(page, "compress");
		await page.getByTestId("tool-recent").click();
		await expect(page.getByTestId("toast")).toContainText(
			"“sample.pdf” has been moved, renamed or deleted",
		);
		await expect(page.getByTestId("tool-recents")).toHaveCount(0);
		await expect(page.getByTestId("tool-file")).toHaveCount(0);
		await expect(page.getByTestId("tool-add")).toBeEnabled();
	});

	test("a protected PDF in a pick asks for its password, and can be skipped or tried again", async ({
		page,
	}) => {
		await boot(page);
		await openTool(page, "merge");
		await nextPicks(page, [
			fixtureFile("sample.pdf"),
			fixtureFile("viewer-regressions/locked.pdf"),
			fixtureFile("features/form.pdf"),
		]);
		await page.getByTestId("tool-add").click();
		await expect(page.getByText("Enter the password for")).toBeVisible();
		// Cancelled: that one is left out, the one after it still comes in.
		await page.getByRole("button", { name: "Cancel" }).click();
		await expect(listed(page)).toHaveText(["sample.pdf", "form.pdf"]);
		await expect(page.getByTestId("tool-add")).toHaveText("Add files");

		await expect(page.getByTestId("tool-go")).toBeDisabled();
		await page.getByTestId("tool-missing").getByText("Try again").click();
		await page.getByTestId("tool-password").fill("sparrow");
		await page.getByTestId("tool-unlock").click();
		await expect(page.getByText("That password didn't work")).toBeVisible();
		await page.getByTestId("tool-password").fill("wren");
		await page.getByTestId("tool-unlock").click();
		await expect(listed(page)).toHaveText([
			"sample.pdf",
			"locked.pdf",
			"form.pdf",
		]);
		await expect(page.getByText("7 pages in all")).toBeVisible();
		const pages = await texts((await runTool(page)).bytes);
		expect(pages).toHaveLength(7);
		expect(pages[3].text).toContain("Locked fixture, page 1");
	});

	test("a copy of a protected PDF is said to open without its password, before it is saved", async ({
		page,
	}) => {
		await boot(page);
		await openTool(page, "merge");
		const note = page.getByTestId("copy-note");
		await nextPicks(page, [fixtureFile("sample.pdf")]);
		await page.getByTestId("tool-add").click();
		await expect(listed(page)).toHaveText(["sample.pdf"]);
		// A PDF that needs nothing to open says nothing.
		await expect(note).toHaveCount(0);

		await nextPicks(page, [fixtureFile("viewer-regressions/locked.pdf")]);
		await page.getByTestId("tool-add").click();
		await page.getByTestId("tool-password").fill("wren");
		await page.getByTestId("tool-unlock").click();
		await expect(listed(page)).toHaveText(["sample.pdf", "locked.pdf"]);
		const review = page.getByTestId("export-summary");
		await expect(review).toContainText("5 pages in all");
		await expect(review.getByTestId("copy-note")).toBeVisible();
		await expect(note).toHaveText(
			"The copy will open without a password. To lock it again, use Add a password.",
		);
		// What the note says is so: the copy needs no password.
		const pages = await texts((await runTool(page)).bytes);
		expect(pages).toHaveLength(5);

		// Taken out again, there is nothing left to say.
		await page.getByTestId("tool-file-remove").nth(1).click();
		await expect(note).toHaveCount(0);
	});

	test("a PDF that only limits what a reader may do says its copy has no limits", async ({
		page,
	}) => {
		await boot(page);
		await openTool(page, "extract");
		// It opens freely, so no password is asked for.
		await nextPick(page, "features/nocopy.pdf");
		await page.getByTestId("tool-add").click();
		await expect(listed(page)).toHaveText(["nocopy.pdf"]);
		await expect(page.getByTestId("tool-password")).toHaveCount(0);
		await expect(page.getByTestId("copy-note")).toHaveText(
			"This PDF limits what a reader may do, such as copying. The copy will have no limits.",
		);
		await page.getByTestId("tool-pages-field").fill("1");
		const out = await runTool(page);
		expect(Buffer.from(out.bytes).includes("/Encrypt")).toBe(false);
		expect((await texts(out.bytes))[0].text).toContain("do not copy me");
	});

	test("the tools about a password itself, and the one that makes pictures, say nothing about it", async ({
		page,
	}) => {
		await boot(page);
		await page.getByTestId("open-tools").click();
		for (const tool of ["unlock", "protect", "pictures"]) {
			await page.getByTestId(`tool-${tool}`).click();
			await nextPick(page, "viewer-regressions/locked.pdf");
			await page.getByTestId("tool-add").click();
			await page.getByTestId("tool-password").fill("wren");
			await page.getByTestId("tool-unlock").click();
			await expect(listed(page)).toHaveText(["locked.pdf"]);
			await expect(page.getByTestId("copy-note")).toHaveCount(0);
			await page.getByTestId("tools-back").click();
		}
	});

	// fixtures/signed/ holds real, intact signatures by a throwaway
	// certificate (scripts/make-signed-fixtures.py).
	const signedNote = (name: string) =>
		`“${name}” has a digital signature. The copy won't keep it valid. The original file is unchanged.`;

	test("removing the password of a signed PDF says the copy won't keep the signature", async ({
		page,
	}) => {
		await boot(page);
		await openTool(page, "unlock");
		await nextPick(page, "signed/signed-locked.pdf");
		await page.getByTestId("tool-add").click();
		await page.getByTestId("tool-password").fill("wren");
		await page.getByTestId("tool-unlock").click();
		await expect(listed(page)).toHaveText(["signed-locked.pdf"]);
		// Said before anything is saved.
		await expect(page.getByTestId("signed-note")).toHaveText(
			signedNote("signed-locked.pdf"),
		);
		const out = await runTool(page);
		expect(out.name).toBe("signed-locked (unlocked).pdf");
		// What the note says is so: the copy opens freely, and its old byte
		// range no longer ends where the signature's /Contents begins.
		expect(Buffer.from(out.bytes).includes("/Encrypt")).toBe(false);
		const text = Buffer.from(out.bytes).toString("latin1");
		const range = /\/ByteRange\s*\[\s*0\s+(\d+)/.exec(text);
		if (range) expect(text[Number(range[1])]).not.toBe("<");
	});

	test("every tool that writes a signed PDF anew says so before it runs", async ({
		page,
	}) => {
		await boot(page);
		await page.getByTestId("open-tools").click();
		for (const tool of [
			"compress",
			"organize",
			"extract",
			"numbers",
			"watermark",
			"protect",
		]) {
			await page.getByTestId(`tool-${tool}`).click();
			await nextPick(page, "signed/signed.pdf");
			await page.getByTestId("tool-add").click();
			await expect(listed(page)).toHaveText(["signed.pdf"]);
			await expect(page.getByTestId("signed-note")).toHaveText(
				signedNote("signed.pdf"),
			);
			await page.getByTestId("tools-back").click();
		}
		// Pictures of the pages are not a copy of the PDF; Fill & sign and
		// Mark up say it in their own save dialog.
		for (const tool of ["pictures", "sign", "markup"]) {
			await page.getByTestId(`tool-${tool}`).click();
			await nextPick(page, "signed/signed.pdf");
			await page.getByTestId("tool-add").click();
			await expect(listed(page)).toHaveText(["signed.pdf"]);
			await expect(page.getByTestId("signed-note")).toHaveCount(0);
			await page.getByTestId("tools-back").click();
		}
	});

	test("merging names the signed PDF, and says nothing once it is taken out", async ({
		page,
	}) => {
		await boot(page);
		await openTool(page, "merge");
		const note = page.getByTestId("signed-note");
		await nextPicks(page, [fixtureFile("sample.pdf")]);
		await page.getByTestId("tool-add").click();
		await expect(listed(page)).toHaveText(["sample.pdf"]);
		await expect(note).toHaveCount(0);
		await nextPicks(page, [fixtureFile("signed/signed.pdf")]);
		await page.getByTestId("tool-add").click();
		await expect(listed(page)).toHaveText(["sample.pdf", "signed.pdf"]);
		await expect(note).toHaveText(signedNote("signed.pdf"));
		await page.getByTestId("tool-file-remove").nth(1).click();
		await expect(note).toHaveCount(0);
	});

	test("mark up says it before a copy of a protected PDF is saved", async ({
		page,
	}) => {
		await boot(page);
		await openTool(page, "markup");
		await nextPick(page, "viewer-regressions/locked.pdf");
		await page.getByTestId("tool-add").click();
		await page.getByTestId("tool-password").fill("wren");
		await page.getByTestId("tool-unlock").click();
		await expect(page.getByTestId("copy-note")).toContainText(
			"The copy will open without a password",
		);
		const sheet = page.locator('[data-page="0"]');
		await expect(sheet.locator("canvas[data-drawn]")).toHaveCount(1, {
			timeout: 20_000,
		});
		await page.getByTestId("mark-tool-pen").click();
		const box = await sheet.boundingBox();
		if (!box) throw new Error("no page");
		await page.mouse.move(box.x + box.width * 0.2, box.y + box.height * 0.6);
		await page.mouse.down();
		await page.mouse.move(box.x + box.width * 0.5, box.y + box.height * 0.7, {
			steps: 5,
		});
		await page.mouse.up();
		await page.getByTestId("mark-save").click();
		await expect(
			page.getByTestId("mark-save-ask").getByTestId("copy-note"),
		).toContainText("The copy will open without a password");
		const download = page.waitForEvent("download");
		await page.getByTestId("mark-save-go").click();
		const saved = new Uint8Array(readFileSync(await (await download).path()));
		expect(Buffer.from(saved).includes("/Encrypt")).toBe(false);
	});

	test("a cropped copy of a PDF opened with a password, or one with limits, says so first", async ({
		page,
	}) => {
		// Use the browser's download fallback rather than the system share sheet.
		await page.addInitScript(() => {
			Object.defineProperty(navigator, "canShare", { value: undefined });
			Object.defineProperty(navigator, "share", { value: undefined });
		});
		await boot(page);
		const askToCrop = async (fixture: string, password?: string) => {
			await openFixture(page, fixture);
			if (password) {
				await page.getByTestId("pdf-password").fill(password);
				await page.getByTestId("pdf-password").press("Enter");
			}
			await expect(page.getByTestId("pdf-page")).toHaveText(/1 \/ \d/, {
				timeout: 20_000,
			});
			await openPageView(page);
			await page.getByTestId("pdf-crop-hand").click();
			await expect(page.getByTestId("crop-handle-7")).toBeVisible({
				timeout: 20_000,
			});
			await expect(page.getByTestId("crop-save")).toBeEnabled();
			await page.getByTestId("crop-save").click();
		};
		await askToCrop("viewer-regressions/locked.pdf", "wren");
		const dialog = page.getByTestId("crop-signed-warning");
		await expect(dialog.getByTestId("copy-note")).toHaveText(
			"The copy will open without a password. To lock it again, use Add a password.",
		);
		const download = page.waitForEvent("download");
		await dialog.getByRole("button", { name: "Save" }).click();
		const saved = new Uint8Array(readFileSync(await (await download).path()));
		expect(Buffer.from(saved).includes("/Encrypt")).toBe(false);
		await page.getByTestId("viewer-back").click();

		await askToCrop("features/nocopy.pdf");
		await expect(dialog.getByTestId("copy-note")).toContainText(
			"The copy will have no limits",
		);
		await dialog.getByRole("button", { name: "Cancel" }).click();
		await expect(dialog).toHaveCount(0);
	});

	test("a cancelled pick changes nothing, and one pick adds no more than 200", async ({
		page,
	}) => {
		await boot(page);
		await openTool(page, "images");
		await nextPicks(page, [
			{ name: "one.png", bytes: solidPng(8, 8) },
			{ name: "two.png", bytes: solidPng(8, 8) },
		]);
		await page.getByTestId("tool-add").click();
		await expect(page.getByTestId("tool-file")).toHaveCount(2);
		// Cancelled: the list stays, and the button can be used again.
		await nextPicks(page, []);
		await page.getByTestId("tool-add").click();
		await expect(page.getByTestId("tool-add")).toBeEnabled();
		await expect(listed(page)).toHaveText(["one.png", "two.png"]);

		// What the button said while the files came in.
		await page.evaluate(() => {
			const seen: string[] = [];
			(window as unknown as { seen: string[] }).seen = seen;
			new MutationObserver(() => {
				const text = document.querySelector(
					'[data-testid="tool-add"]',
				)?.textContent;
				if (text) seen.push(text.trim());
			}).observe(document.body, {
				subtree: true,
				childList: true,
				characterData: true,
			});
		});
		const tiny = solidPng(1, 1);
		await nextPicks(
			page,
			Array.from({ length: 203 }, (_, i) => ({
				name: `page ${i + 1}.png`,
				bytes: tiny,
			})),
		);
		await page.getByTestId("tool-add").click();
		await expect(page.getByTestId("toast")).toContainText(
			"Only the first 200 were added",
		);
		await expect(page.getByTestId("tool-file")).toHaveCount(202, {
			timeout: 30_000,
		});
		await expect(page.getByTestId("tool-add")).toHaveText("Add pictures");
		await expect(listed(page).last()).toHaveText("page 200.png");
		await expect(page.getByTestId("tool-go")).toBeDisabled();
		await page.getByTestId("tool-missing").getByText("Skip").click();
		await expect(page.getByTestId("tool-go")).toBeEnabled();
		const seen = await page.evaluate(
			() => (window as unknown as { seen: string[] }).seen,
		);
		expect(seen).toContain("Adding 200 of 200…");
	});

	/** A PDF of `pages` pages, each a large photo-like picture: soft
	 * colour with a little grain, stored packed but not as a JPEG. */
	async function photoPdf(pages: number) {
		const doc = await PDFDocument.create();
		const [w, h] = [1200, 900];
		let seed = 7;
		for (let p = 0; p < pages; p++) {
			const rgb = new Uint8Array(w * h * 3);
			for (let y = 0, i = 0; y < h; y++)
				for (let x = 0; x < w; x++, i += 3) {
					seed = (seed * 1103515245 + 12345) >>> 0;
					const grain = (seed >>> 28) - 8;
					rgb[i] = (x * 200) / w + 30 + grain;
					rgb[i + 1] = (y * 180) / h + 40 + grain;
					rgb[i + 2] = ((x + y + p * 300) % 255) * 0.6 + grain;
				}
			const ref = doc.context.register(
				doc.context.stream(deflateSync(rgb), {
					Type: "XObject",
					Subtype: "Image",
					Width: w,
					Height: h,
					BitsPerComponent: 8,
					ColorSpace: "DeviceRGB",
					Filter: "FlateDecode",
				}),
			);
			const page = doc.addPage([600, 450]);
			const name = page.node.newXObject("Photo", ref);
			page.pushOperators(
				pushGraphicsState(),
				concatTransformationMatrix(600, 0, 0, 450, 0, 0),
				drawObject(name),
				popGraphicsState(),
			);
		}
		return doc.save();
	}

	test("compress aims under a size and keeps every page", async ({ page }) => {
		test.setTimeout(120_000);
		await boot(page);
		await openTool(page, "compress");
		const photos = await photoPdf(2);
		expect(photos.length).toBeGreaterThan(2_000_000);
		await addFile(page, photos, "photos.pdf");
		await page.getByTestId("compress-way-lossless").click();
		await expect(page.getByTestId("compress-mode-hint")).toContainText(
			"No picture is changed",
		);
		await page.getByTestId("compress-size-200k").click();
		await expect(page.getByTestId("compress-mode-hint")).toContainText(
			"may reduce picture quality",
		);
		await expect(page.getByTestId("compress-size-200k")).toHaveAttribute(
			"aria-checked",
			"true",
		);
		const small = await runTool(page);
		expect(small.name).toBe("photos (compressed).pdf");
		expect(small.bytes.length).toBeLessThanOrEqual(200_000);
		expect((await PDFDocument.load(small.bytes)).getPageCount()).toBe(2);
		await expect(page.getByTestId("compress-outcome")).toContainText("smaller");
		// A size typed in, in megabytes: a larger copy, still under it.
		await page.getByTestId("compress-typed").fill("1.5");
		await page.getByTestId("compress-unit").selectOption("mb");
		await expect(page.getByTestId("compress-size-200k")).toHaveAttribute(
			"aria-checked",
			"false",
		);
		const typed = await runTool(page);
		expect(typed.bytes.length).toBeLessThanOrEqual(1_500_000);
		expect(typed.bytes.length).toBeGreaterThan(small.bytes.length);
		expect((await PDFDocument.load(typed.bytes)).getPageCount()).toBe(2);
	});
});

test("a long file name does not stretch fill & sign past a narrow phone", async ({
	page,
}) => {
	await page.setViewportSize({ width: 360, height: 780 });
	await boot(page);
	await openFixture(
		page,
		"features/form.pdf",
		"Документы_для_подписи_заявление_на_получение_пособия_2026_окончательная_версия.pdf",
	);
	await expect(page.getByTestId("pdf-page")).toHaveText("1 / 2", {
		timeout: 20_000,
	});
	await page.getByTestId("file-more").click();
	await page.getByTestId("pdf-fill-sign").click();
	const editor = page.getByTestId("fill-sign");
	await expect(editor.getByTestId("fill-field")).toHaveCount(5);
	expect(
		await editor.evaluate((el) => el.scrollWidth - el.clientWidth),
	).toBeLessThanOrEqual(0);
	const save = await page.getByTestId("fill-save").boundingBox();
	expect((save?.x ?? 999) + (save?.width ?? 0)).toBeLessThanOrEqual(360);
});

test("the PDF bar keeps every button in view in a narrow window", async ({
	page,
}) => {
	for (const mode of ["", "?desktop", "?desktop&frame"]) {
		await page.setViewportSize({ width: 412, height: 760 });
		await boot(page, {}, mode);
		await openFixture(page, "features/form.pdf");
		await expect(page.getByTestId("pdf-sign")).toHaveAttribute(
			"data-here",
			"true",
			{ timeout: 20_000 },
		);
		for (const width of [412, 360, 320]) {
			await page.setViewportSize({ width, height: 760 });
			await expect
				.poll(
					() =>
						page.getByTestId("viewer").evaluate((viewer) => {
							const frame = document
								.querySelector('[data-testid="window-controls"]')
								?.getBoundingClientRect();
							const end = frame ? frame.left : innerWidth;
							return [...viewer.querySelectorAll("header button")]
								.map((el) => ({
									name: (el as HTMLElement).dataset.testid,
									box: el.getBoundingClientRect(),
								}))
								.filter(
									({ name, box }) =>
										name &&
										box.width > 0 &&
										(box.left < -1 || box.right > end + 1),
								)
								.map(({ name }) => name);
						}),
					{ message: `${mode || "phone"} at ${width}` },
				)
				.toEqual([]);
		}
	}
});

test("fill & sign starts from the tools too", async ({ page }) => {
	await boot(page);
	await openTool(page, "sign");
	await expect(page.getByTestId("tool-go")).toHaveCount(0);
	await addFile(page, "features/form.pdf");
	const editor = page.getByTestId("fill-sign");
	await expect(editor.getByTestId("fill-field")).toHaveCount(5);
	await editor.getByLabel("fullname").fill("Lena");
	const saved = await saveCopy(page);
	expect(saved.name).toBe("form (filled in).pdf");
	expect(
		(await PDFDocument.load(saved.bytes))
			.getForm()
			.getTextField("fullname")
			.getText(),
	).toBe("Lena");
});

test("editor keeps window controls separate and nested dialogs keep keyboard focus", async ({
	page,
}) => {
	await page.setViewportSize({ width: 1280, height: 800 });
	await boot(page, {}, "?desktop&frame");
	await openTool(page, "sign");
	await addFile(page, "features/form.pdf");
	const editor = page.getByTestId("fill-sign");
	await expect(editor.getByTestId("fill-field")).toHaveCount(5);
	const save = await page.getByTestId("fill-save").boundingBox();
	const controls = await page.getByTestId("window-controls").boundingBox();
	if (!save || !controls) throw new Error("Missing Save or window controls");
	expect(save.x + save.width).toBeLessThanOrEqual(controls.x);
	await expect(page.locator("#root")).toHaveAttribute("inert", "");
	await editor.getByLabel("fullname").fill("Ayesha");
	await page.getByTestId("fill-save").click();
	await expect(page.getByTestId("fill-save-ask")).toBeVisible();
	await page.keyboard.press("Escape");
	await expect(page.getByTestId("fill-save-ask")).toHaveCount(0);
	await expect(page.getByTestId("fill-leave")).toHaveCount(0);
	await expect(editor).toBeVisible();
	await expect(page.locator("#root")).toHaveAttribute("inert", "");
	await expect(page.getByTestId("fill-save")).toBeFocused();
	// Nothing to write yet: the page is next, with no ink on the way.
	await page.keyboard.press("Tab");
	await expect(editor.getByLabel("fullname")).toBeFocused();
	// With the text tool in hand the ink is one stop on the way.
	await page.getByTestId("fill-tool-text").click();
	await page.getByTestId("fill-save").focus();
	await page.keyboard.press("Tab");
	await expect(page.getByTestId("fill-ink-blue")).toBeFocused();
	await page.keyboard.press("ArrowRight");
	await expect(page.getByTestId("fill-ink-black")).toBeFocused();
	await expect(page.getByTestId("fill-ink-black")).toHaveAttribute(
		"aria-checked",
		"true",
	);
	// The face of typed text is the next stop, and the arrows choose.
	await page.keyboard.press("Tab");
	await expect(page.getByTestId("fill-face-plain")).toBeFocused();
	await page.keyboard.press("End");
	await expect(page.getByTestId("fill-face-quick")).toBeFocused();
	await expect(page.getByTestId("fill-face-quick")).toHaveAttribute(
		"aria-checked",
		"true",
	);
	await page.keyboard.press("Tab");
	await expect(page.getByTestId("fill-tool-done")).toBeFocused();
	await page.keyboard.press("Enter");
	await expect(page.getByTestId("fill-tool-done")).toHaveCount(0);
	await page.getByTestId("fill-close").focus();
	await page.keyboard.press("Shift+Tab");
	await expect(editor.getByTestId("fill-sign-here")).toBeFocused();
	await page.keyboard.press("Tab");
	await expect(page.getByTestId("fill-close")).toBeFocused();
});

test("kept signatures can be forgotten in Settings", async ({ page }) => {
	await boot(page, {
		signatures_v1: [
			{ id: "s1", src: "data:image/png;base64,iVBORw0KGgo=", w: 10, h: 4 },
		],
	});
	await page.getByTestId("open-settings").click();
	await page.getByTestId("section-files").click();
	const forget = page.getByTestId("clear-signatures");
	await expect(forget).toContainText("1 signature or initials");
	// Cancel leaves it alone.
	await forget.click();
	const question = page.getByTestId("delete-question");
	await expect(question).toContainText("Delete 1 signature or initials?");
	await question.getByRole("button", { name: "Cancel" }).click();
	await expect(question).toHaveCount(0);
	await expect(forget).toBeEnabled();
	await forget.click();
	await page.getByTestId("delete-confirm").click();
	await expect(forget).toBeDisabled();
	await expect(page.getByText("Signatures deleted")).toBeVisible();
	await page.getByRole("button", { name: "Undo" }).click();
	await expect(forget).toBeEnabled();
});

test("kept signatures move to their own keys, each with its own name, and a failed keep is said", async ({
	page,
}) => {
	const png = "data:image/png;base64,iVBORw0KGgo=";
	// Kept as 1.11 kept them: whole pictures in one value.
	await boot(page, {
		signatures_v1: Array.from({ length: 6 }, (_, i) => ({
			id: `s${i}`,
			src: `${png}${"A".repeat(i)}`,
			w: 10,
			h: 4,
		})),
	});
	await page.getByTestId("home-tool-sign").click();
	await addFile(page, "features/form.pdf");
	const editor = page.getByTestId("fill-sign");
	await expect(editor.getByTestId("fill-field")).toHaveCount(5);
	// Moved over, nothing lost, and the old value let go.
	const moved = await keptSignatures(page, 6);
	expect(moved.map((s) => s.id)).toEqual(["s0", "s1", "s2", "s3", "s4", "s5"]);
	expect(moved.every((s, i) => s.src === `${png}${"A".repeat(i)}`)).toBe(true);
	expect(
		await page.evaluate(() => localStorage.getItem("paperwren.signatures_v1")),
	).toBeNull();

	const newSignature = async (from: string, typed: string, label?: string) => {
		await editor.getByTestId(from).click();
		await page.getByTestId("signature-new").click();
		await page.getByTestId("signature-type").click();
		await page.getByTestId("signature-name").fill(typed);
		await page.getByTestId("signature-keep").check();
		if (label) await page.getByTestId("signature-label").fill(label);
		await page.getByTestId("signature-done").click();
		await expect(page.getByTestId("signature-pad")).toHaveCount(0);
		await expect(editor.getByTestId("fill-item")).toHaveCount(1);
	};
	await newSignature("fill-tool-sign", "Ayesha Khan", "Work");
	// Past the old limit of 6: none is dropped.
	await expect.poll(async () => (await keptSignatures(page)).length).toBe(7);
	expect((await keptSignatures(page))[0].name).toBe("Work");
	// It is on the page; "Change" shows them all.
	await editor.getByTestId("fill-change").click();
	const kept = page.getByTestId("signature-kept");
	await expect(kept).toHaveCount(7);
	// Each by its own name: the one given, or its place.
	await expect(kept.first()).toHaveAccessibleName("Work");
	for (let n = 2; n <= 7; n++)
		await expect(kept.nth(n - 1)).toHaveAccessibleName(`Signature ${n}`);
	// Seven: no search yet.
	await expect(page.getByTestId("kept-search")).toHaveCount(0);

	// Delete takes away one, and Undo puts it back where it was.
	await page.getByRole("button", { name: "Delete Signature 7" }).click();
	await expect(kept).toHaveCount(6);
	await expect.poll(async () => (await keptSignatures(page)).length).toBe(6);
	await expect(page.getByTestId("toast")).toContainText("Signature deleted");
	await page
		.getByTestId("toast")
		.getByRole("button", { name: "Undo", exact: true })
		.click();
	await expect(kept).toHaveCount(7);
	expect((await keptSignatures(page, 7)).at(-1)?.id).toBe("s5");
	// From the keys: arrows move between tiles, Delete forgets.
	await kept.first().focus();
	await page.keyboard.press("ArrowRight");
	await expect(kept.nth(1)).toBeFocused();
	await page.keyboard.press("End");
	await expect(kept.last()).toBeFocused();
	await page.keyboard.press("Home");
	await expect(kept.first()).toBeFocused();
	await page.keyboard.press("Delete");
	await expect(kept).toHaveCount(6);
	await expect(page.getByTestId("toast")).toContainText("Signature deleted");
	await page.keyboard.press("Escape");

	// A store that refuses the list: said at once, and nothing listed.
	await page.evaluate(() => {
		const set = Storage.prototype.setItem;
		Storage.prototype.setItem = function (key, value) {
			if (key.includes("signatures"))
				throw new DOMException("full", "QuotaExceededError");
			return set.call(this, key, value);
		};
	});
	await newSignature("fill-change", "Lena Park");
	await expect(page.getByTestId("toast")).toContainText(
		"Couldn't keep it on this device",
	);
	await editor.getByTestId("fill-change").click();
	await expect(kept).toHaveCount(6);
});

test("a tall kept signature stands over its name, not on it", async ({
	page,
}) => {
	const picture = (w: number, h: number) =>
		`data:image/png;base64,${Buffer.from(solidPng(w, h)).toString("base64")}`;
	// Two: one alone goes onto the page without a list.
	await boot(page, {
		signatures_v2: [
			{ id: "tall", w: 260, h: 520, name: "Bank", created: 2 },
			{ id: "wide", w: 600, h: 200, name: "Work", created: 1 },
		],
		sig_tall: picture(260, 520),
		sig_wide: picture(600, 200),
	});
	await page.getByTestId("home-tool-sign").click();
	await addFile(page, "features/form.pdf");
	await page.getByTestId("fill-sign").getByTestId("fill-tool-sign").click();
	const tiles = page.getByTestId("signature-kept");
	await expect(tiles.locator("img")).toHaveCount(2);
	// Both measured at once: the sheet may still be sliding up.
	const gaps = await tiles.evaluateAll((all) =>
		all.map((tile) => {
			const image = tile.querySelector("img")?.getBoundingClientRect();
			const name = tile
				.querySelector("span[aria-hidden]")
				?.getBoundingClientRect();
			return image && name ? name.top - image.bottom : -1;
		}),
	);
	expect(Math.min(...gaps)).toBeGreaterThanOrEqual(0);
});

test("deleting the ninth signature clears the disappearing search", async ({
	page,
}) => {
	await boot(page, {
		...Object.fromEntries(
			Array.from({ length: 9 }, (_, i) => [
				`sig_f${i}`,
				"data:image/png;base64,iVBORw0KGgo=",
			]),
		),
		signatures_v2: Array.from({ length: 9 }, (_, i) => ({
			id: `f${i}`,
			w: 10,
			h: 4,
			name: i === 3 ? "Bank" : `Home ${i}`,
			created: 9 - i,
		})),
	});
	await page.getByTestId("home-tool-sign").click();
	await addFile(page, "features/form.pdf");
	await page.getByTestId("fill-sign").getByTestId("fill-tool-sign").click();
	await page.getByTestId("kept-search").fill("bank");
	await page.getByTestId("signature-kept").press("Delete");
	await expect(page.getByTestId("kept-search")).toHaveCount(0);
	await expect(page.getByTestId("signature-kept")).toHaveCount(8);
});

test("a full list of signatures says how to make room, and the chooser can be searched", async ({
	page,
}) => {
	const png = "data:image/png;base64,iVBORw0KGgo=";
	const storage: Record<string, unknown> = {
		signatures_v2: Array.from({ length: 50 }, (_, i) => ({
			id: `f${i}`,
			w: 10,
			h: 4,
			name: i === 3 ? "Bank" : undefined,
			created: 50 - i,
		})),
	};
	for (let i = 0; i < 50; i++) storage[`sig_f${i}`] = png;
	await boot(page, storage);
	await page.getByTestId("home-tool-sign").click();
	await addFile(page, "features/form.pdf");
	const editor = page.getByTestId("fill-sign");
	await expect(editor.getByTestId("fill-field")).toHaveCount(5);
	await editor.getByTestId("fill-tool-sign").click();
	const kept = page.getByTestId("signature-kept");
	await expect(kept).toHaveCount(50);
	// Pictures are read as their tiles come near: not all fifty at once.
	expect(await kept.locator("img").count()).toBeLessThan(50);
	const search = page.getByTestId("kept-search");
	await expect(search).toHaveAttribute("spellcheck", "false");
	await search.fill("bank");
	await expect(kept).toHaveCount(1);
	await expect(kept).toHaveAccessibleName("Bank");
	await search.fill("nothing like it");
	await expect(kept).toHaveCount(0);
	await search.fill("");

	// Full: the pad says so and does not offer to keep it.
	await page.getByTestId("signature-new").click();
	await expect(page.getByTestId("signature-full")).toContainText(
		"50 signatures are saved, the most there can be. Delete one in the list to save another.",
	);
	await expect(page.getByTestId("signature-keep")).toBeDisabled();
	await expect(page.getByTestId("signature-keep")).not.toBeChecked();
	await page.getByTestId("signature-type").click();
	await page.getByTestId("signature-name").fill("Ayesha Khan");
	await page.getByTestId("signature-done").click();
	await expect(page.getByTestId("signature-pad")).toHaveCount(0);
	// Used on this page, and nothing dropped to make room.
	expect(
		JSON.parse(
			(await page.evaluate(() =>
				localStorage.getItem("paperwren.signatures_v2"),
			)) ?? "[]",
		),
	).toHaveLength(50);
	// Initials have room of their own.
	await pickTool(page, "initials");
	await expect(page.getByTestId("signature-pad")).toBeVisible();
	await expect(page.getByTestId("signature-full")).toHaveCount(0);
	await expect(page.getByTestId("signature-keep")).not.toBeChecked();
});

/** Hand the next digital ID picked a fixture of fixtures/digital-id. */
async function nextDigitalId(page: Page, fixture: string) {
	const b64 = readFileSync(`fixtures/digital-id/${fixture}`).toString("base64");
	await page.evaluate(
		({ b64, name }) => {
			const data = Uint8Array.from(atob(b64), (c) => c.charCodeAt(0));
			window.__paperwrenTestDigitalId = new File([data], name);
		},
		{ b64, name: fixture },
	);
}

/** The PDF's text as bytes, for finding its dictionaries. */
const latin1 = (bytes: Uint8Array) => Buffer.from(bytes).toString("latin1");

/** Every /ByteRange in the file, as numbers. */
function byteRanges(bytes: Uint8Array) {
	return [
		...latin1(bytes).matchAll(
			/\/ByteRange\s*\[\s*(\d+)\s+(\d+)\s+(\d+)\s+(\d+)\s*\]/g,
		),
	].map((m) => m.slice(1, 5).map(Number));
}

/** One DER element: its tag, where it starts, where its content starts
 * and where it ends. Read here without the app's own reader, so the
 * check does not lean on the code it checks. */
interface Element {
	tag: number;
	start: number;
	body: number;
	end: number;
}
function element(der: Uint8Array, at: number): Element {
	const tag = der[at];
	let length = der[at + 1];
	let body = at + 2;
	if (length & 0x80) {
		const count = length & 0x7f;
		length = 0;
		for (let i = 0; i < count; i++) length = length * 256 + der[body++];
	}
	if (body + length > der.length) throw new Error("DER runs past its end");
	return { tag, start: at, body, end: body + length };
}
function children(der: Uint8Array, parent: Element): Element[] {
	const out: Element[] = [];
	for (let at = parent.body; at < parent.end; ) {
		const child = element(der, at);
		out.push(child);
		at = child.end;
	}
	return out;
}
const hex = (der: Uint8Array, node: Element) =>
	Buffer.from(der.subarray(node.body, node.end)).toString("hex");

const HASHES: Record<string, string> = {
	"608648016503040201": "sha256",
	"608648016503040202": "sha384",
	"608648016503040203": "sha512",
};
const MESSAGE_DIGEST = "2a864886f70d010904";

/**
 * Check the signature at `index` of a signed PDF: its byte range covers
 * everything but its own /Contents, the digest in its CMS is that of
 * those bytes, and the signature over its signed attributes verifies
 * with the public key of the fixture certificate `pem`.
 */
function checkSignature(pdf: Uint8Array, index: number, pem: string) {
	const text = latin1(pdf);
	const [start, a, b, rest] = byteRanges(pdf)[index];
	expect(start).toBe(0);
	expect(text[a]).toBe("<");
	expect(text[b - 1]).toBe(">");
	expect(b + rest).toBeLessThanOrEqual(pdf.length);
	const padded = Uint8Array.from(Buffer.from(text.slice(a + 1, b - 1), "hex"));
	const info = element(padded, 0);
	expect(padded.subarray(info.end).every((n) => n === 0)).toBe(true);
	const cms = padded.subarray(0, info.end);
	const content = Buffer.concat([
		pdf.subarray(0, a),
		pdf.subarray(b, b + rest),
	]);
	const [type, wrapped] = children(cms, element(cms, 0));
	expect(hex(cms, type)).toBe("2a864886f70d010702");
	const signedData = children(cms, children(cms, wrapped)[0]);
	const signerInfos = signedData[signedData.length - 1];
	expect(signerInfos.tag).toBe(0x31);
	const signer = children(cms, children(cms, signerInfos)[0]);
	const hash = HASHES[hex(cms, children(cms, signer[2])[0])];
	expect(hash).toBeTruthy();
	const attributes = signer[3];
	expect(attributes.tag).toBe(0xa0);
	const digest = children(cms, attributes)
		.map((attribute) => children(cms, attribute))
		.find(([id]) => hex(cms, id) === MESSAGE_DIGEST);
	if (!digest) throw new Error("no message digest");
	const stored = children(cms, digest[1])[0];
	expect(hex(cms, stored)).toBe(createHash(hash).update(content).digest("hex"));
	// The signature is over the attributes as a SET, not as [0].
	const signed = Buffer.from(cms.subarray(attributes.start, attributes.end));
	signed[0] = 0x31;
	const signature = signer[5];
	expect(signature.tag).toBe(4);
	const key = new X509Certificate(readFileSync(`fixtures/digital-id/${pem}`))
		.publicKey;
	expect(
		verify(hash, signed, key, cms.subarray(signature.body, signature.end)),
	).toBe(true);
	// And not over anything else.
	signed[signed.length - 1] ^= 1;
	expect(
		verify(hash, signed, key, cms.subarray(signature.body, signature.end)),
	).toBe(false);
	return { cms, content, covers: b + rest === pdf.length };
}

/** Keep a signed copy, with each signature's CMS and the bytes it
 * covers, for checking with other tools (PAPERWREN_SIGN_OUT=dir). */
function emit(name: string, pdf: Uint8Array) {
	const out = process.env.PAPERWREN_SIGN_OUT;
	if (!out) return;
	mkdirSync(out, { recursive: true });
	writeFileSync(join(out, `${name}.pdf`), pdf);
	byteRanges(pdf).forEach(([, a, b, rest], i) => {
		const text = latin1(pdf);
		const padded = Buffer.from(text.slice(a + 1, b - 1), "hex");
		writeFileSync(
			join(out, `${name}-${i + 1}.cms`),
			padded.subarray(0, element(padded, 0).end),
		);
		writeFileSync(
			join(out, `${name}-${i + 1}.ranges`),
			Buffer.concat([pdf.subarray(0, a), pdf.subarray(b, b + rest)]),
		);
	});
}

type Matrix = number[];
const times = (m: Matrix, n: Matrix): Matrix => [
	m[0] * n[0] + m[2] * n[1],
	m[1] * n[0] + m[3] * n[1],
	m[0] * n[2] + m[2] * n[3],
	m[1] * n[2] + m[3] * n[3],
	m[0] * n[4] + m[2] * n[5] + m[4],
	m[1] * n[4] + m[3] * n[5] + m[5],
];

/**
 * Where pdf.js shows the digital signature's picture on page `n`, as
 * fractions of the page as shown (from the top left), and which way the
 * picture's up and right point on the screen.
 */
async function shownSignature(bytes: Uint8Array, n: number) {
	const doc = await pdfjs.getDocument({ data: bytes.slice(), verbosity: 0 })
		.promise;
	const page = await doc.getPage(n);
	const view = page.getViewport({ scale: 1 });
	const ops = await page.getOperatorList({
		annotationMode: pdfjs.AnnotationMode.ENABLE,
	});
	let found: { rect: number[]; total: Matrix } | null = null;
	for (let i = 0; i < ops.fnArray.length; i++) {
		if (ops.fnArray[i] !== pdfjs.OPS.beginAnnotation) continue;
		const end = ops.fnArray.indexOf(pdfjs.OPS.endAnnotation, i);
		if (!ops.fnArray.slice(i, end).includes(pdfjs.OPS.paintImageXObject))
			continue;
		const [, rect, transform, matrix] = ops.argsArray[i] as [
			string,
			number[],
			Matrix,
			Matrix,
		];
		found = {
			rect,
			total: times(view.transform, times(transform, matrix)),
		};
	}
	await doc.destroy();
	if (!found) throw new Error("no signature picture on the page");
	const corners = [
		[found.rect[0], found.rect[1]],
		[found.rect[2], found.rect[3]],
	].map(([x, y]) => view.convertToViewportPoint(x, y));
	const xs = corners.map(([x]) => x / view.width);
	const ys = corners.map(([, y]) => y / view.height);
	const [a, b, c, d] = found.total;
	return {
		box: {
			x: Math.min(...xs),
			y: Math.min(...ys),
			w: Math.abs(xs[1] - xs[0]),
			h: Math.abs(ys[1] - ys[0]),
		},
		// The picture's own up (0, 1) and right (1, 0), on the screen.
		up: [Math.sign(Math.round(c * 100)), Math.sign(Math.round(d * 100))],
		right: [Math.sign(Math.round(a * 100)), Math.sign(Math.round(b * 100))],
	};
}

/** Where the digital signature sits on its page in the editor, as
 * fractions of the page shown. */
async function placedBox(page: Page, pageIndex: number) {
	const sheet = await page
		.getByTestId("fill-page")
		.nth(pageIndex)
		.boundingBox();
	const placed = page.locator('[data-testid="fill-item"][data-kind="digital"]');
	// A mark settles in from a little larger (pw-settle): measure it once
	// it has, not on the way.
	await placed.evaluate((el) =>
		Promise.all(el.getAnimations().map((a) => a.finished)),
	);
	const item = await placed.boundingBox();
	if (!sheet || !item) throw new Error("no placed signature");
	return {
		x: (item.x - sheet.x) / sheet.width,
		y: (item.y - sheet.y) / sheet.height,
		w: item.width / sheet.width,
		h: item.height / sheet.height,
	};
}

function expectSameBox(
	got: { x: number; y: number; w: number; h: number },
	want: { x: number; y: number; w: number; h: number },
) {
	for (const key of ["x", "y", "w", "h"] as const)
		expect(Math.abs(got[key] - want[key])).toBeLessThan(0.02);
}

/** Everything the app keeps in the browser: both storages, and every
 * record of every database (blobs by their size). */
async function kept(page: Page, probes: string[]) {
	return page.evaluate(async (probes) => {
		const out: string[] = [];
		for (const store of [localStorage, sessionStorage])
			for (let i = 0; i < store.length; i++) {
				const key = store.key(i) ?? "";
				out.push(`${key}=${store.getItem(key)}`);
			}
		for (const { name } of await indexedDB.databases()) {
			if (name === undefined) continue;
			out.push(name);
			const db = await new Promise<IDBDatabase>((resolve, reject) => {
				const open = indexedDB.open(name);
				open.onsuccess = () => resolve(open.result);
				open.onerror = () => reject(open.error);
			});
			for (const store of Array.from(db.objectStoreNames)) {
				out.push(store);
				const all = await new Promise<unknown[]>((resolve, reject) => {
					const entries: unknown[] = [];
					const read = db.transaction(store).objectStore(store).openCursor();
					read.onsuccess = () => {
						const cursor = read.result;
						if (!cursor) return resolve(entries);
						entries.push([cursor.key, cursor.value]);
						cursor.continue();
					};
					read.onerror = () => reject(read.error);
				});
				for (const value of all)
					out.push(
						JSON.stringify(value, (_, item) => {
							if (item instanceof File) return `${item.name} blob ${item.size}`;
							if (item instanceof Blob) return `blob ${item.size}`;
							if (item instanceof Map || item instanceof Set) return [...item];
							if (item instanceof ArrayBuffer || ArrayBuffer.isView(item))
								return `blob ${item.byteLength}`;
							return item;
						}),
					);
			}
			db.close();
		}
		if ("caches" in window) {
			for (const name of await caches.keys()) {
				out.push(name);
				const cache = await caches.open(name);
				for (const request of await cache.keys()) out.push(request.url);
				for (const response of await cache.matchAll())
					out.push(`${response.url} blob ${(await response.blob()).size}`);
			}
		}
		// Playwright traces must never capture a dump of these stores.
		return out.some((value) => probes.some((probe) => value.includes(probe)));
	}, probes);
}

test("the storage check detects a blob inside a saved record", async ({
	page,
}) => {
	await boot(page);
	expect(await kept(page, ['"blob 4"', "key-only-probe"])).toBe(false);
	await page.evaluate(async () => {
		await new Promise<void>((resolve, reject) => {
			const db = indexedDB.open("privacy-probe");
			db.onupgradeneeded = () => db.result.createObjectStore("files");
			db.onerror = () => reject(db.error);
			db.onsuccess = () => {
				const tx = db.result.transaction("files", "readwrite");
				tx.objectStore("files").put({ blob: new Blob(["test"]) }, "probe");
				tx.objectStore("files").put(null, "key-only-probe");
				tx.oncomplete = () => {
					db.result.close();
					resolve();
				};
				tx.onabort = () => reject(tx.error);
			};
		});
	});
	expect(await kept(page, ['"blob 4"'])).toBe(true);
	expect(await kept(page, ["key-only-probe"])).toBe(true);
});

/** Choose a digital ID in Fill & sign: a wrong password first, then the
 * right one, and the summary of whose it is. */
async function chooseDigitalId(
	page: Page,
	{
		fixture = "rsa-aes256.p12",
		password = "wren",
		signer = "Test Signer rsa",
	} = {},
) {
	await nextDigitalId(page, fixture);
	await page.getByTestId("fill-tool-digital").click();
	const field = page.getByTestId("digital-id-password");
	await expect(field).toBeVisible();
	await expect(
		page.getByText(`Enter the password for “${fixture}”.`),
	).toBeVisible();
	await field.fill("sparrow");
	await page.getByTestId("digital-id-unlock").click();
	await expect(
		page.getByText("That password didn't work. Try again."),
	).toBeVisible();
	await expect(field).toHaveValue("");
	await field.fill(password);
	await page.getByTestId("digital-id-unlock").click();
	const summary = page.getByTestId("digital-id-summary");
	await expect(summary).toBeVisible();
	await expect(page.getByTestId("digital-id-name")).toHaveText(signer);
	await expect(summary).toContainText("Paperwren Tests");
	await expect(summary).toContainText("signer@example.invalid");
	await expect(page.getByTestId("digital-id-issuer")).toHaveText(
		"Paperwren Test Issuer, Paperwren Tests",
	);
	await expect(page.getByTestId("digital-id-valid")).toContainText("2045");
	await expect(page.getByTestId("digital-id-warning")).toHaveCount(0);
	await expect(summary).toContainText(
		"Whether the signature is trusted is decided by the app that opens the PDF, not by Paperwren.",
	);
	await expect(summary).toContainText("There's no timestamp");
	await expect(page.getByTestId("digital-id-continue")).toHaveText("Continue");
	return summary;
}

async function openForm(page: Page, fixture = "features/form.pdf") {
	await page.setViewportSize({ width: 1280, height: 800 });
	await boot(page, {}, "?desktop");
	await openTool(page, "sign");
	await addFile(page, fixture);
	const editor = page.getByTestId("fill-sign");
	await expect(editor).toBeVisible();
	return editor;
}

/** Open a signed copy in the viewer, as a reader would, and keep a
 * picture of the page for looking at. */
async function viewSigned(
	page: Page,
	bytes: Uint8Array,
	pages: number,
	shot: string,
	pageNo = 1,
) {
	const errors: string[] = [];
	page.on("pageerror", (err) => errors.push(err.message));
	await page.goto("/?desktop");
	await expect(page.getByTestId("home")).toBeVisible();
	await page.evaluate((b64) => {
		const data = Uint8Array.from(atob(b64), (c) => c.charCodeAt(0));
		window.__paperwrenTestFile = new File([data], "signed.pdf");
	}, Buffer.from(bytes).toString("base64"));
	await page.getByTestId("open-file").click();
	await expect(page.getByTestId("pdf-page")).toHaveText(`/ ${pages}`, {
		timeout: 20_000,
	});
	const target = page.locator(`.page[data-page-number="${pageNo}"]`).first();
	await target.scrollIntoViewIfNeeded();
	await expect(target.locator("canvas").first()).toBeVisible({
		timeout: 20_000,
	});
	await expect(target).toHaveAttribute("data-loaded", "true");
	await page.screenshot({ path: test.info().outputPath(`${shot}.png`) });
	expect(errors).toEqual([]);
}

/**
 * A one-page PDF laid out as a linearized ("fast web view") file is: the
 * last startxref names a short first-page section near the start, whose
 * /Prev points forward to the main section at the end.
 */
function linearized(): Uint8Array {
	const bodies = [
		"<< /Type /Catalog /Pages 2 0 R >>",
		"<< /Type /Pages /Count 1 /Kids [3 0 R] >>",
		"<< /Type /Page /Parent 2 0 R /MediaBox [0 0 595 842] /Contents 4 0 R /Resources << /Font << /F1 << /Type /Font /Subtype /Type1 /BaseFont /Helvetica >> >> >> >>",
		"<< /Length 44 >>\nstream\nBT /F1 24 Tf 72 760 Td (Fast web view) Tj ET\nendstream",
	];
	const at = (n: number) => `${String(n).padStart(10, "0")} 00000 n \n`;
	let out = "%PDF-1.4\n";
	const hint = out.length;
	out += "5 0 obj\n<< /Linearized 1 >>\nendobj\n";
	const first = out.length;
	const section = (catalog: number, main: number) =>
		`xref\n1 1\n${at(catalog)}5 1\n${at(hint)}trailer\n<< /Size 6 /Root 1 0 R /Prev ${String(main).padStart(10, "0")} >>\n`;
	out += " ".repeat(section(0, 0).length);
	const offsets = bodies.map((body, i) => {
		const offset = out.length;
		out += `${i + 1} 0 obj\n${body}\nendobj\n`;
		return offset;
	});
	const main = out.length;
	out += `xref\n0 5\n0000000000 65535 f \n${offsets.map(at).join("")}trailer\n<< /Size 6 >>\nstartxref\n${first}\n%%EOF\n`;
	const head = section(offsets[0], main);
	return new Uint8Array(
		Buffer.from(
			out.slice(0, first) + head + out.slice(first + head.length),
			"latin1",
		),
	);
}

test.describe("sign with a digital ID", () => {
	test("the digital ID password disables keyboard learning in both reveal modes", async ({
		page,
	}) => {
		await openForm(page);
		await nextDigitalId(page, "rsa-aes256.p12");
		await page.getByTestId("fill-tool-digital").click();
		const input = page.getByTestId("digital-id-password");
		for (const shown of [false, true]) {
			if (shown) await page.getByTestId("digital-id-password-show").click();
			await expect(input).toHaveAttribute("autocomplete", "off");
			await expect(input).toHaveAttribute("autocorrect", "off");
			await expect(input).toHaveAttribute("autocapitalize", "off");
			await expect(input).toHaveAttribute("spellcheck", "false");
		}
	});
	test("leaving with a digital ID held asks first", async ({ page }) => {
		const editor = await openForm(page);
		await chooseDigitalId(page);
		await page.getByTestId("digital-id-continue").click();
		await sign(page);
		await page.getByTestId("signature-done").click();
		// The ID is held and its mark not placed yet: nothing is on the
		// page, but closing would drop the ID.
		await expect(editor.getByTestId("fill-item")).toHaveCount(0);
		await page.getByTestId("fill-close").click();
		await expect(page.getByTestId("fill-leave")).toBeVisible();
		await page.getByRole("button", { name: "Keep editing" }).click();
		await expect(page.getByTestId("fill-leave")).toHaveCount(0);
		await expect(editor).toBeVisible();
		await page.getByTestId("fill-close").click();
		await page.getByTestId("fill-discard").click();
		await expect(editor).toHaveCount(0);
	});
	test("a prepared digital signature keeps its own box under DocMDP P=2", async ({
		page,
	}) => {
		const editor = await openForm(page, "digital-id/mixed-certified.pdf");
		await chooseDigitalId(page);
		await page.getByTestId("digital-id-continue").click();
		await sign(page);
		await page.getByTestId("signature-done").click();
		await editor.getByTestId("fill-sign-here").click();
		const item = editor.locator(
			'[data-testid="fill-item"][data-kind="digital"]',
		);
		await expect(item).toHaveCount(1);
		await expect(item.getByTestId("fill-item-size")).toHaveCount(0);
		const before = await item.getAttribute("style");
		await item.press("ArrowRight");
		await item.press("+");
		await expect(item).toHaveAttribute("style", before ?? "");
		const saved = await saveCopy(page);
		const doc = await PDFDocument.load(saved.bytes);
		const field = doc.getForm().getSignature("Prepared").acroField;
		expect(field.dict.get(PDFName.of("Rect"))?.toString()).toBe(
			"[ 60 100 260 180 ]",
		);
		expect(field.dict.get(PDFName.of("P"))).toBe(doc.getPage(0).ref);
	});
	test("a digital ID without a MAC warns before signing", async ({ page }) => {
		await openForm(page);
		await nextDigitalId(page, "rsa-nomac.p12");
		await page.getByTestId("fill-tool-digital").click();
		await page.getByTestId("digital-id-password").fill("wren");
		await page.getByTestId("digital-id-unlock").click();
		await expect(page.getByTestId("digital-id-warning")).toHaveText(
			"This file has no integrity check, so it can't be told whether it was changed.",
		);
		await expect(page.getByTestId("digital-id-continue")).toBeEnabled();
	});
	for (const kind of ["unsigned", "signed"]) {
		test(`a shadowed ${kind} PDF is refused before choosing a digital ID`, async ({
			page,
		}) => {
			await openForm(page, `digital-id/shadow-${kind}.pdf`);
			await page.getByTestId("fill-tool-digital").click();
			await expect(page.getByTestId("digital-id-problem-text")).toHaveText(
				"This PDF's structure is damaged or ambiguous, so it can't be signed safely.",
			);
			await expect(page.getByTestId("digital-id-password")).toHaveCount(0);
		});
	}
	test("an invisible signature is added to a copy, and nothing of the ID is kept", async ({
		page,
	}) => {
		const original = readFileSync("fixtures/features/form.pdf");
		const id = readFileSync("fixtures/digital-id/rsa-unicode.p12");
		const editor = await openForm(page);
		await editor.getByLabel("fullname").fill("Ayesha Khan");
		await chooseDigitalId(page, {
			fixture: "rsa-unicode.p12",
			password: "wrénøß",
		});
		await page.getByTestId("digital-id-invisible").click();
		await page.getByTestId("digital-id-continue").click();
		await expect(page.getByTestId("fill-hint")).toHaveText(
			"Your digital signature will be added when you save.",
		);
		await expect(page.getByTestId("fill-save")).toHaveText(
			"Save a signed copy",
		);
		await page.getByTestId("fill-save").click();
		await expect(page.getByTestId("fill-signed-as")).toContainText(
			"Signed as Test Signer rsa. There's no timestamp",
		);
		const download = page.waitForEvent("download");
		await page.getByTestId("fill-save-go").click();
		const file = await download;
		const bytes = new Uint8Array(readFileSync(await file.path()));
		// A new file beside the one opened, never over it.
		expect(file.suggestedFilename()).toBe("form (signed).pdf");
		await expect(page.getByTestId("fill-sign")).toHaveCount(0);
		emit("e2e-invisible-rsa", bytes);
		const text = latin1(bytes);
		expect(text).toMatch(/\/Type\s*\/Sig\b/);
		expect(text).toContain("/SubFilter /ETSI.CAdES.detached");
		expect(text).toMatch(/\/Rect\s*\[\s*0\s+0\s+0\s+0\s*\]/);
		// One signature, over the whole file but its own contents, made by
		// the certificate's key.
		expect(byteRanges(bytes)).toHaveLength(1);
		expect(checkSignature(bytes, 0, "rsa.pem").covers).toBe(true);
		// The form was filled in on the way.
		expect(
			(await PDFDocument.load(bytes))
				.getForm()
				.getTextField("fullname")
				.getText(),
		).toBe("Ayesha Khan");
		expect(readFileSync("fixtures/features/form.pdf").equals(original)).toBe(
			true,
		);

		// Nothing of the ID or its password is kept by the app.
		expect(
			await kept(page, [
				"wrénøß",
				JSON.stringify("wrénøß").slice(1, -1),
				`blob ${id.length}`,
				"rsa-unicode",
			]),
		).toBe(false);

		// And it is let go: signing again asks for an ID from the start.
		await page.getByTestId("tool-go").click();
		await expect(page.getByTestId("fill-tool-digital")).toHaveAttribute(
			"aria-pressed",
			"false",
		);
		await expect(page.getByTestId("fill-save")).toHaveText("Save a copy");
		await nextDigitalId(page, "rsa-aes256.p12");
		await page.getByTestId("fill-tool-digital").click();
		await expect(page.getByTestId("digital-id-password")).toBeVisible();
		await expect(page.getByTestId("digital-id-summary")).toHaveCount(0);
	});

	test("a certified PDF offers invisible signing after refusing a new visible field", async ({
		page,
	}) => {
		const editor = await openForm(page, "digital-id/mixed-certified.pdf");
		await chooseDigitalId(page);
		await page.getByTestId("digital-id-continue").click();
		await sign(page);
		await page.getByTestId("signature-done").click();
		await editor.getByTestId("fill-page").nth(1).scrollIntoViewIfNeeded();
		const target = await editor.getByTestId("fill-page").nth(1).boundingBox();
		if (!target) throw new Error("no page");
		await page.mouse.click(
			target.x + target.width * 0.5,
			target.y + target.height * 0.5,
		);
		await page.getByTestId("fill-save").click();
		await page.getByTestId("fill-save-go").click();
		await expect(page.getByTestId("digital-id-summary")).toBeVisible();
		await expect(
			page.getByText(
				"This certified PDF cannot accept a new visible signature safely. Choose signing without a visible mark, or use an existing signature field.",
			),
		).toBeVisible();
		await page.getByTestId("digital-id-invisible").click();
		await page.getByTestId("digital-id-continue").click();
		const saved = await saveCopy(page);
		const original = readFileSync("fixtures/digital-id/mixed-certified.pdf");
		expect(
			Buffer.from(saved.bytes.subarray(0, original.length)).equals(original),
		).toBe(true);
		expect(byteRanges(saved.bytes)).toHaveLength(2);
	});

	test("a visible signature goes in the form's signature field with its caption", async ({
		page,
	}) => {
		const editor = await openForm(page);
		await chooseDigitalId(page);
		await expect(page.getByTestId("digital-id-visible")).toHaveAttribute(
			"aria-checked",
			"true",
		);
		await page.getByTestId("digital-id-continue").click();
		// No signature kept yet: the pad makes one.
		await expect(page.getByTestId("signature-pad")).toBeVisible();
		await sign(page);
		await page.getByTestId("signature-done").click();
		await expect(page.getByTestId("fill-hint")).toContainText(
			"where the signature goes",
		);
		await editor.getByTestId("fill-sign-here").click();
		const item = editor.locator(
			'[data-testid="fill-item"][data-kind="digital"]',
		);
		await expect(item).toHaveCount(1);
		await expect(item.getByTestId("fill-digital-caption")).toContainText(
			"Digitally signed by Test Signer rsa",
		);
		await expect(editor.getByTestId("fill-sign-here")).toHaveCount(0);
		const placed = await placedBox(page, 0);
		const saved = await saveCopy(page);
		expect(saved.name).toBe("form (signed).pdf");
		emit("e2e-field-rsa", saved.bytes);
		const text = latin1(saved.bytes);
		expect(text).toContain("/SubFilter /ETSI.CAdES.detached");
		expect(byteRanges(saved.bytes)).toHaveLength(1);
		expect(checkSignature(saved.bytes, 0, "rsa.pem").covers).toBe(true);
		const doc = await PDFDocument.load(saved.bytes);
		const field = doc.getForm().getSignature("signature");
		const widget = field.acroField.getWidgets()[0];
		// Signed in the form's own field, where it was.
		const rect = widget.getRectangle();
		expect(Math.abs(rect.x - 160)).toBeLessThan(1);
		expect(Math.abs(rect.y - 520)).toBeLessThan(1);
		expect(Math.abs(rect.width - 300)).toBeLessThan(1);
		expect(Math.abs(rect.height - 50)).toBeLessThan(1);
		expect(field.acroField.dict.toString()).toMatch(/\/V\s+\d+\s+0\s+R/);
		expect(widget.getNormalAppearance()).toBeTruthy();
		// The caption is drawn into the picture: no text of the library's.
		expect(text).not.toMatch(/\/Caption\s+\d/);
		const shown = await shownSignature(saved.bytes, 1);
		expectSameBox(shown.box, placed);
		expect(shown.up).toEqual([0, -1]);
		expect(shown.right).toEqual([1, 0]);
		await viewSigned(page, saved.bytes, 2, "field-rsa");
	});

	test("a visible signature can be placed anywhere, upright on a page turned on its side", async ({
		page,
	}) => {
		const editor = await openForm(page);
		await chooseDigitalId(page, {
			fixture: "p256.p12",
			signer: "Test Signer p256",
		});
		await page.getByTestId("digital-id-continue").click();
		await sign(page);
		await page.getByTestId("signature-done").click();
		// The second page is turned a quarter clockwise.
		await editor.getByTestId("fill-page").nth(1).scrollIntoViewIfNeeded();
		const second = await editor.getByTestId("fill-page").nth(1).boundingBox();
		if (!second) throw new Error("no page");
		await page.mouse.click(
			second.x + second.width * 0.3,
			second.y + second.height * 0.3,
		);
		const item = editor.locator(
			'[data-testid="fill-item"][data-kind="digital"]',
		);
		await expect(item).toHaveCount(1);
		// One at a time: placing again moves it, never adds a second.
		await expect(page.getByTestId("fill-change")).toHaveCount(0);
		const placed = await placedBox(page, 1);
		const saved = await saveCopy(page);
		emit("e2e-rotated-p256", saved.bytes);
		expect(latin1(saved.bytes)).toContain("/SubFilter /ETSI.CAdES.detached");
		expect(byteRanges(saved.bytes)).toHaveLength(1);
		expect(checkSignature(saved.bytes, 0, "p256.pem").covers).toBe(true);
		const doc = await PDFDocument.load(saved.bytes);
		expect(doc.getPage(1).getRotation().angle).toBe(90);
		// Where it was put, reading upright as the page is shown.
		const shown = await shownSignature(saved.bytes, 2);
		expectSameBox(shown.box, placed);
		expect(shown.up).toEqual([0, -1]);
		expect(shown.right).toEqual([1, 0]);
		await viewSigned(page, saved.bytes, 2, "rotated-p256", 2);
	});

	test("an expired certificate is said so, and can sign anyway", async ({
		page,
	}) => {
		const editor = await openForm(page, "sample.pdf");
		await nextDigitalId(page, "expired.p12");
		await page.getByTestId("fill-tool-digital").click();
		await page.getByTestId("digital-id-password").fill("wren");
		await page.getByTestId("digital-id-unlock").click();
		await expect(page.getByTestId("digital-id-warning")).toHaveText(
			/^This certificate expired on .*2021.*\. Readers will show the signature as not valid\.$/,
		);
		await expect(page.getByTestId("digital-id-valid")).toContainText("2020");
		const go = page.getByTestId("digital-id-continue");
		await expect(go).toHaveText("Sign anyway");
		await page.getByTestId("digital-id-invisible").click();
		await go.click();
		await expect(editor.getByTestId("fill-hint")).toHaveText(
			"Your digital signature will be added when you save.",
		);
		const saved = await saveCopy(page);
		expect(saved.name).toBe("sample (signed).pdf");
		expect(byteRanges(saved.bytes)).toHaveLength(1);
		expect(checkSignature(saved.bytes, 0, "expired.pem").covers).toBe(true);
	});

	test("a PDF already signed keeps its bytes and its first signature, and takes the digital signature alone", async ({
		page,
	}) => {
		const original = new Uint8Array(
			readFileSync("fixtures/digital-id/signed-once.pdf"),
		);
		const editor = await openForm(page, "digital-id/signed-once.pdf");
		// A tick put on before the ID is chosen has to go first.
		await editor.getByTestId("fill-tool-check").click();
		const sheet = await editor.getByTestId("fill-page").first().boundingBox();
		if (!sheet) throw new Error("no page");
		await page.mouse.click(
			sheet.x + sheet.width * 0.5,
			sheet.y + sheet.height * 0.5,
		);
		await expect(editor.getByTestId("fill-item")).toHaveCount(1);
		await chooseDigitalId(page);
		await page.getByTestId("digital-id-invisible").click();
		await page.getByTestId("digital-id-continue").click();
		// The other tools wait, and the change already made has to go.
		for (const kind of ["sign", "text", "check"])
			await expect(editor.getByTestId(`fill-tool-${kind}`)).toBeDisabled();
		await expect(page.getByTestId("fill-hint")).toHaveText(
			"Only a digital signature can be appended. Remove your other changes first.",
		);
		await page.getByTestId("fill-save").click();
		await expect(page.getByTestId("fill-save-go")).toBeDisabled();
		await page.keyboard.press("Escape");
		await editor.getByTestId("fill-item").click();
		await editor.getByTestId("fill-item-remove").click();
		await expect(editor.getByTestId("fill-item")).toHaveCount(0);
		await page.getByTestId("fill-save").click();
		await expect(page.getByTestId("fill-save-ask")).toContainText(
			"Your signature will be appended. Earlier signatures may be invalid or untrusted.",
		);
		await expect(page.getByTestId("fill-check-signatures")).toBeVisible();
		const download = page.waitForEvent("download");
		await page.getByTestId("fill-save-go").click();
		const bytes = new Uint8Array(readFileSync(await (await download).path()));
		emit("e2e-twice-rsa", bytes);
		// Every byte of the signed file is kept as it was; the new
		// signature covers it and what was added after.
		expect(
			Buffer.from(bytes.subarray(0, original.length)).equals(
				Buffer.from(original),
			),
		).toBe(true);
		const ranges = byteRanges(bytes);
		expect(ranges).toHaveLength(2);
		expect(ranges[0]).toEqual(byteRanges(original)[0]);
		// Both signatures verify: the first over the file as it was, the
		// second over all of it.
		expect(checkSignature(bytes, 0, "rsa.pem").covers).toBe(false);
		expect(checkSignature(bytes, 1, "rsa.pem").covers).toBe(true);
		expect(latin1(bytes.subarray(original.length))).toContain(
			"/SubFilter /ETSI.CAdES.detached",
		);

		// Signed again from the same opened file: the bytes it holds are
		// still the original's, not the copy just made.
		await page.getByTestId("tool-go").click();
		await chooseDigitalId(page);
		await page.getByTestId("digital-id-invisible").click();
		await page.getByTestId("digital-id-continue").click();
		const again = await saveCopy(page);
		expect(
			Buffer.from(again.bytes.subarray(0, original.length)).equals(
				Buffer.from(original),
			),
		).toBe(true);
		expect(byteRanges(again.bytes)).toHaveLength(2);
		expect(checkSignature(again.bytes, 1, "rsa.pem").covers).toBe(true);
		await viewSigned(page, bytes, 1, "twice-rsa");
	});

	test("a PDF laid out for fast web view is signed, not refused as damaged", async ({
		page,
	}) => {
		await page.setViewportSize({ width: 1280, height: 800 });
		await boot(page, {}, "?desktop");
		await openTool(page, "sign");
		await addFile(page, linearized(), "web.pdf");
		await expect(page.getByTestId("fill-sign")).toBeVisible();
		await chooseDigitalId(page);
		await page.getByTestId("digital-id-invisible").click();
		await page.getByTestId("digital-id-continue").click();
		const saved = await saveCopy(page);
		expect(saved.name).toBe("web (signed).pdf");
		expect(byteRanges(saved.bytes)).toHaveLength(1);
		expect(checkSignature(saved.bytes, 0, "rsa.pem").covers).toBe(true);
	});

	test("a digital ID that can't sign, a locked PDF and a certified one are refused plainly", async ({
		page,
	}) => {
		await openForm(page);
		await nextDigitalId(page, "certs-only.p12");
		await page.getByTestId("fill-tool-digital").click();
		await page.getByTestId("digital-id-password").fill("wren");
		await page.getByTestId("digital-id-unlock").click();
		await expect(page.getByTestId("digital-id-problem-text")).toHaveText(
			"This file has a certificate but no private key, so it can't sign. Export it again with the private key included.",
		);
		await page.getByTestId("digital-id-problem-close").click();
		await expect(page.getByTestId("fill-tool-digital")).toHaveAttribute(
			"aria-pressed",
			"false",
		);
		await page.getByTestId("fill-close").click();

		// Certified by its author with no changes allowed: refused before
		// any digital ID is asked for.
		await page.getByTestId("tools-back").click();
		await page.getByTestId("tool-sign").click();
		await addFile(page, "digital-id/certified-nochanges.pdf");
		await nextDigitalId(page, "rsa-aes256.p12");
		await page.getByTestId("fill-tool-digital").click();
		await expect(page.getByTestId("digital-id-problem-text")).toHaveText(
			"This PDF was certified by its author with no changes allowed, so it can't be signed again.",
		);
		await expect(page.getByTestId("digital-id-password")).toHaveCount(0);
		await page.getByTestId("digital-id-problem-close").click();
		await expect(page.getByTestId("fill-tool-digital")).toHaveAttribute(
			"aria-disabled",
			"true",
		);
		await page.getByTestId("fill-close").click();

		// A locked PDF: the same, from the start.
		await page.getByTestId("tools-back").click();
		await page.evaluate(() => {
			window.__paperwrenTestDigitalId = undefined;
		});
		await page.getByTestId("tool-sign").click();
		await nextPick(page, "viewer-regressions/locked.pdf");
		await page.getByTestId("tool-add").click();
		await page.getByTestId("tool-password").fill("wren");
		await page.getByTestId("tool-unlock").click();
		await expect(page.getByTestId("tool-file")).toHaveCount(1);
		await expect(page.getByTestId("fill-tool-digital")).toHaveAttribute(
			"aria-disabled",
			"true",
		);
		await page.getByTestId("fill-tool-digital").click({ force: true });
		await expect(
			page.getByText(
				"This PDF is locked with a password. Remove the password first (Remove a password), then sign that copy.",
			),
		).toBeVisible();
		await expect(page.getByTestId("digital-id-password")).toHaveCount(0);
	});
});
