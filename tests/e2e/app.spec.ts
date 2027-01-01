import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import { type Page, expect, test } from "@playwright/test";
import { boot, longPdf, openFixture } from "./helpers";

test("empty Home explains what the app opens", async ({ page }) => {
	await boot(page);
	const empty = page.getByTestId("empty-state");
	await expect(empty).toContainText("Open any document");
	await expect(empty).toContainText("PDF, Word, Excel, PowerPoint");
	await expect(empty).toContainText("Your recent files will appear here.");
});

test("a phone with files keeps one row of tools, Notes among them", async ({
	page,
}) => {
	await page.setViewportSize({ width: 360, height: 680 });
	await boot(page);
	const more = ["home-tool-markup", "home-tool-compress", "home-tool-merge"];
	for (const id of more) await expect(page.getByTestId(id)).toBeVisible();
	await openFixture(page, "sample.pdf");
	await page.getByTestId("viewer-back").click();
	await expect(page.getByTestId("recent")).toHaveCount(1);
	for (const id of more) await expect(page.getByTestId(id)).toBeHidden();
	const tops = await Promise.all(
		["home-tool-sign", "home-tool-scan", "home-notes"].map(
			async (id) => (await page.getByTestId(id).boundingBox())?.y,
		),
	);
	expect(new Set(tops).size).toBe(1);
	// A wide window has room for all six.
	await page.setViewportSize({ width: 800, height: 1200 });
	for (const id of more) await expect(page.getByTestId(id)).toBeVisible();
});

test("a phone's Open file covers nothing on Home", async ({ page }) => {
	const covered = () =>
		page.evaluate(() => {
			const fab = document
				.querySelector("[data-testid=open-file]")
				?.getBoundingClientRect();
			if (!fab) return ["no button"];
			return [...document.querySelectorAll("main p, main button")]
				.filter((el) => !el.matches("[data-testid=open-file]"))
				.filter((el) => {
					const r = el.getBoundingClientRect();
					return (
						r.height > 0 &&
						r.bottom > fab.top &&
						r.top < fab.bottom &&
						r.right > fab.left &&
						r.left < fab.right
					);
				})
				.map((el) => el.textContent?.trim());
		});
	for (const size of [
		{ width: 360, height: 640 },
		{ width: 390, height: 844 },
	]) {
		await page.setViewportSize(size);
		await boot(page);
		// Empty, the button sits among the words.
		await expect(page.getByTestId("empty-state")).toBeVisible();
		expect(await covered()).toEqual([]);
	}
	// With files to scroll past, it has a bar of its own under the list.
	await openFixture(page, "sample.pdf");
	await page.getByTestId("viewer-back").click();
	await expect(page.getByTestId("recent").first()).toBeVisible();
	await expect(page.getByTestId("open-file")).toBeInViewport({ ratio: 1 });
	expect(
		await page.evaluate(() => {
			const button = document.querySelector("[data-testid=open-file]");
			const list = document.querySelector("[data-testid=home] main");
			if (!button || !list) return false;
			return (
				!list.contains(button) &&
				list.getBoundingClientRect().bottom <=
					button.getBoundingClientRect().top
			);
		}),
	).toBe(true);
});

test("Home shows the last file at once, on a small phone and on its side", async ({
	page,
}) => {
	await boot(page);
	await openFixture(page, "sample.pdf");
	await page.getByTestId("viewer-back").click();
	for (const size of [
		{ width: 320, height: 640 },
		{ width: 812, height: 375 },
	]) {
		await page.setViewportSize(size);
		// Not 1: the browser rounds the list's clip by part of a pixel.
		await expect(page.getByTestId("recent").first()).toBeInViewport({
			ratio: 0.98,
		});
		await expect(page.getByTestId("home-tool-sign")).toBeInViewport();
	}
});

test("Home finds a tool by the word a person has for it", async ({ page }) => {
	await boot(page);
	await openFixture(page, "sample.pdf");
	await page.getByTestId("viewer-back").click();
	const field = page.getByTestId("home").getByRole("searchbox");
	await field.fill("shrink");
	await expect(page.getByTestId("found-compress")).toBeVisible();
	await field.fill("zzzz");
	await expect(page.getByText("Nothing matches “zzzz”.")).toBeInViewport({
		ratio: 1,
	});
	await field.fill("combine");
	await page.getByTestId("found-merge").click();
	await expect(page.getByTestId("tools").locator("h1")).toHaveText(
		"Merge PDFs",
	);
});

test("Home finds a file by its words, in any order and without accents", async ({
	page,
}) => {
	await boot(page, {
		recents_v2: ["Contract_final_2026.pdf", "Résumé.pdf", "readme.txt"].map(
			(name, i) => ({
				name,
				size: 1,
				reopen: { kind: "browser", key: `k${i}` },
				openedAt: 9 - i,
			}),
		),
	});
	const field = page.getByTestId("search-input");
	const files = page.getByTestId("recent");
	await expect(files).toHaveCount(3);
	await field.fill("2026 contract");
	await expect(files).toHaveCount(1);
	await expect(files).toContainText("Contract_final_2026.pdf");
	await field.fill("resume");
	await expect(files).toHaveCount(1);
	await expect(files).toContainText("Résumé.pdf");
	await field.fill("contract 2025");
	await expect(page.getByTestId("no-match")).toBeVisible();
});

test("recents survive a reload and reopen", async ({ page }) => {
	await boot(page);
	await openFixture(page, "sample.pdf", "2026 tax return.pdf");
	await expect(page.getByTestId("viewer")).toContainText(
		"Paperwren test page 1 of 3",
		{ timeout: 20_000 },
	);
	await page.getByTestId("viewer-back").click();
	await page.reload();
	const row = page.getByTestId("recent").first();
	await expect(row).toContainText("2026 tax return.pdf");
	await row.getByRole("button").first().click();
	await expect(page.getByTestId("viewer")).toContainText(
		"Paperwren test page",
		{ timeout: 20_000 },
	);
});

test("reopening requires history even if the previous preference is on", async ({
	page,
}) => {
	await boot(page, { settings_v2: { keepRecents: false, reopenLast: true } });
	await page.getByTestId("open-settings").click();
	await page.getByTestId("section-reading").click();
	const reopen = page.getByTestId("reopen-last");
	await expect(reopen).toBeDisabled();
	await expect(reopen).toHaveAttribute("aria-checked", "false");
	await expect(reopen).toContainText("Turn on recent files");
});

test("the last document is not reopened once after the page died", async ({
	page,
}) => {
	// The Android shell says, once, that the page died last time.
	await page.addInitScript(() => {
		(
			window as unknown as { __paperwrenAndroidExtras: Record<string, unknown> }
		).__paperwrenAndroidExtras = {
			restartedAfterCrash: () => {
				const crashed = sessionStorage.getItem("crashed") === "1";
				sessionStorage.removeItem("crashed");
				return crashed;
			},
		};
	});
	await boot(page, { settings_v2: { reopenLast: true } });
	await openFixture(page, "sample.pdf");
	await expect(page.getByTestId("viewer")).toContainText(
		"Paperwren test page 1 of 3",
		{ timeout: 20_000 },
	);
	await page.getByTestId("viewer-back").click();
	// An ordinary start reopens it.
	await page.reload();
	await expect(page.getByTestId("viewer")).toBeVisible({ timeout: 20_000 });
	await page.getByTestId("viewer-back").click();
	// After the page died it stays on Home, and says why.
	await page.evaluate(() => sessionStorage.setItem("crashed", "1"));
	await page.reload();
	await expect(page.getByTestId("toast")).toContainText(
		"did not reopen the last document",
	);
	await expect(page.getByTestId("home")).toBeVisible();
	await expect(page.getByTestId("viewer")).toHaveCount(0);
	await expect(page.getByTestId("recent").first()).toContainText("sample.pdf");
	// Only that once.
	await page.reload();
	await expect(page.getByTestId("viewer")).toBeVisible({ timeout: 20_000 });
});

test("a crash is said in one line, with the details behind a button", async ({
	page,
}) => {
	await page.addInitScript(() => {
		const asked: string[] = [];
		const shell = window as unknown as Record<string, unknown>;
		shell.__asked = asked;
		const did = (what: string) => () => asked.push(what) > 0;
		shell.__paperwrenAndroidExtras = {
			crashReport: () => "Paperwren 1.15.0\n\njava.lang.IllegalStateException",
			copyCrashReport: did("copy"),
			shareCrashReport: did("share"),
		};
	});
	const asked = () =>
		page.evaluate(() => (window as unknown as { __asked: string[] }).__asked);
	await boot(page);
	// The shell asks until the page answers true.
	expect(
		await page.evaluate(() => window.__paperwrenNativeError?.("closed")),
	).toBe(true);
	const toast = page.getByTestId("toast");
	await expect(toast).toContainText("Paperwren closed unexpectedly");
	await expect(toast).not.toContainText("IllegalStateException");
	await toast.getByRole("button", { name: "Show details" }).click();
	const details = page.getByTestId("crash-details");
	await expect(details).toContainText("IllegalStateException");
	// Nothing leaves the phone by itself.
	expect(await asked()).toEqual([]);
	await details.getByRole("button", { name: "Copy" }).click();
	await expect(toast).toContainText("Copied");
	await details.getByRole("button", { name: "Share" }).click();
	expect(await asked()).toEqual(["copy", "share"]);
	await details.getByRole("button", { name: "Close" }).click();
	await expect(details).toHaveCount(0);
	await expect(page.getByTestId("home")).toBeVisible();
});

test("a tool puts the app back in the phone's recent apps, reading does not", async ({
	page,
}) => {
	await page.addInitScript(() => {
		const shell = window as unknown as Record<string, unknown>;
		shell.__shown = 0;
		shell.__paperwrenAndroidExtras = {
			showInRecents: () => {
				shell.__shown = (shell.__shown as number) + 1;
			},
		};
	});
	const shown = () =>
		page.evaluate(() => (window as unknown as { __shown: number }).__shown);
	await boot(page);
	await openFixture(page, "sample.pdf");
	await expect(page.getByTestId("viewer")).toContainText(
		"Paperwren test page 1 of 3",
		{ timeout: 20_000 },
	);
	expect(await shown()).toBe(0);
	await page.getByTestId("viewer-back").click();
	await page.getByTestId("home-tool-sign").click();
	await expect.poll(shown).toBe(1);
});

test("search, filter, pin and remove recents", async ({ page }) => {
	await boot(page);
	for (const f of ["sample.pdf", "sample.csv"]) {
		await openFixture(page, f);
		await expect(page.getByTestId("viewer")).toBeVisible({ timeout: 20_000 });
		await page.getByTestId("viewer-back").click();
	}
	await expect(page.getByTestId("recent")).toHaveCount(2);
	await page.getByTestId("filter-sheet").click();
	await expect(page.getByTestId("recent")).toHaveCount(1);
	await page.getByTestId("search-input").fill("sample.pdf");
	await expect(page.getByTestId("no-match")).toBeVisible();
	await page.getByTestId("filter-all").click();
	await expect(page.getByTestId("recent")).toHaveCount(1);
	await page.getByTestId("search-input").fill("");
	await page
		.getByRole("button", { name: "More actions for sample.csv" })
		.click();
	await page.getByTestId("menu-pin").click();
	await expect(page.getByTestId("recent").first()).toContainText("sample.csv");
	await page
		.getByRole("button", { name: "More actions for sample.pdf" })
		.click();
	await page.getByTestId("menu-remove").click();
	await expect(page.getByTestId("recent")).toHaveCount(1);
	await page.getByTestId("search-input").fill("sample.csv");
	await page
		.getByRole("button", { name: "More actions for sample.csv" })
		.click();
	await page.getByTestId("menu-remove").click();
	await expect(page.getByTestId("empty-state")).toBeVisible();
	await expect(page.getByTestId("open-tools")).toBeVisible();
	await page.getByTestId("toast").getByRole("button", { name: "Undo" }).click();
	await expect(page.getByTestId("search-input")).toHaveValue("");
});

test("Home explains disabled history", async ({ page }) => {
	await boot(page, { settings_v2: { keepRecents: false } });
	await expect(page.getByTestId("empty-state")).toContainText(
		"Recent file history is off.",
	);
});

test("PDF paging, zoom and find", async ({ page }) => {
	await boot(page);
	await openFixture(page, "sample.pdf");
	await expect(page.getByTestId("pdf-page")).toHaveText("1 / 3", {
		timeout: 20_000,
	});
	await expect(page.getByTestId("pdf-scale")).toHaveText("Fit width");
	await page.getByTestId("pdf-zoom-in").click();
	await expect(page.getByTestId("pdf-scale")).not.toHaveText("Fit width");
	await page.getByTestId("pdf-find").click();
	await page.getByTestId("find-input").fill("test page");
	await expect(page.getByTestId("find-count")).toHaveText("1 of 3", {
		timeout: 10_000,
	});
	await page.getByTestId("find-next").click();
	await expect(page.getByTestId("find-count")).toHaveText("2 of 3");
	await page.getByTestId("pdf-page").click();
	await page.getByTestId("pdf-jump-input").fill("3");
	await page.getByTestId("pdf-jump-go").click();
	await expect(page.getByTestId("pdf-page")).toHaveText("3 / 3");
});

test("find inside a Word document", async ({ page }) => {
	await boot(page);
	await openFixture(page, "sample.doc");
	await page.getByTestId("reflow-find").click();
	await page.getByTestId("find-input").fill("fox");
	await expect(page.getByTestId("find-count")).toHaveText("1 of 1");
});

test("closing find gives the focus back to the Find button", async ({
	page,
}) => {
	await boot(page);
	for (const [fixture, id] of [
		["sample.pdf", "pdf-find"],
		["sample.docx", "doc-find"],
		["sample.txt", "text-find"],
	]) {
		await openFixture(page, fixture);
		const button = page.getByTestId(id);
		// It shows, disabled, while the document is still being read.
		await expect(button).toBeEnabled({ timeout: 20_000 });
		// Esc closes the bar; the focus is not dropped on the page body.
		await button.focus();
		await page.keyboard.press("Enter");
		await expect(page.getByTestId("find-input")).toBeFocused();
		await page.keyboard.type("the");
		await page.keyboard.press("Escape");
		await expect(page.getByTestId("find-input")).toHaveCount(0);
		await expect(button).toBeFocused();
		// So does the bar's own Close button.
		await button.click();
		await page.getByRole("button", { name: "Close find" }).click();
		await expect(page.getByTestId("find-input")).toHaveCount(0);
		await expect(button).toBeFocused();
		await page.getByTestId("viewer-back").click();
		await expect(page.getByTestId("home")).toBeVisible();
	}
});

for (const language of ["en", "ar"]) {
	test(`Settings shows only the selected section on a phone (${language})`, async ({
		page,
	}) => {
		await page.setViewportSize({ width: 390, height: 844 });
		await boot(page, language === "en" ? {} : { settings_v2: { language } });
		await page.getByTestId("open-settings").click();
		await expect(page.getByTestId("settings")).toBeVisible();
		const settings = page.getByTestId("settings");
		const tabs = settings.getByRole("tab");
		await expect(tabs).toHaveCount(6);
		for (const tab of await tabs.all()) await expect(tab).toBeInViewport();
		await expect(settings.getByTestId("theme-system")).toBeVisible();
		await expect(settings.getByTestId("clear-recents")).toHaveCount(0);
		for (const [id, control] of [
			["about", "whats-new-open"],
			["files", "clear-recents"],
			["appearance", "theme-system"],
		]) {
			const tab = page.getByTestId(`section-${id}`);
			await tab.click();
			await expect(tab).toHaveAttribute("aria-selected", "true");
			await expect(settings.getByRole("tabpanel")).toHaveCount(1);
			await expect(settings.getByTestId(control)).toBeVisible();
		}
		await expect(settings.getByTestId("whats-new-open")).toHaveCount(0);
		await expect(settings.getByTestId("clear-recents")).toHaveCount(0);
	});
}

test("slides show a counter", async ({ page }) => {
	await boot(page);
	await openFixture(page, "sample.pptx");
	await expect(page.getByTestId("slide")).toHaveCount(3, { timeout: 20_000 });
	await expect(page.getByTestId("slide-counter")).toHaveText("1 / 3");
});

test("settings change the theme and system Back closes layers in order", async ({
	page,
}) => {
	await boot(page);
	await page.getByTestId("open-settings").click();
	await page.getByTestId("theme-dark").click();
	await expect(page.locator("html")).toHaveAttribute("data-theme", "dark");
	expect(await page.evaluate(() => window.__paperwrenHandleBack?.())).toBe(
		true,
	);
	await expect(page.getByTestId("settings")).toBeHidden();
	expect(await page.evaluate(() => window.__paperwrenHandleBack?.())).toBe(
		false,
	);
	await page.reload();
	await expect(page.locator("html")).toHaveAttribute("data-theme", "dark");
});

test("Auto, the first theme, is plain white or dark as the device is", async ({
	page,
}) => {
	await page.emulateMedia({ colorScheme: "light" });
	await boot(page);
	const html = page.locator("html");
	await expect(html).toHaveAttribute("data-theme", "plain-light");
	await page.emulateMedia({ colorScheme: "dark" });
	await expect(html).toHaveAttribute("data-theme", "plain-dark");
	// Paper and Ink are still there to pick.
	await page.getByTestId("open-settings").click();
	await expect(page.getByTestId("theme-system")).toHaveAttribute(
		"aria-checked",
		"true",
	);
	await page.getByTestId("theme-light").click();
	await expect(html).toHaveAttribute("data-theme", "light");
});

test("legacy settings from the previous version are migrated", async ({
	page,
}) => {
	await boot(page, {
		settings: { "appearance.theme": "slate", "appearance.pure_black": true },
	});
	await expect(page.locator("html")).toHaveAttribute("data-theme", "dark");
});

test("the Sand theme applies instantly and persists", async ({ page }) => {
	await boot(page);
	await page.getByTestId("open-settings").click();
	await page.getByTestId("theme-sepia").click();
	await expect(page.locator("html")).toHaveAttribute("data-theme", "sepia");
	await expect(page.getByTestId("theme-sepia")).toHaveAttribute(
		"aria-checked",
		"true",
	);
	await page.reload();
	await expect(page.locator("html")).toHaveAttribute("data-theme", "sepia");
});

test("the phone welcome offers the camera", async ({ page }) => {
	await page.goto("/?touch");
	await page.getByTestId("onboarding-next").click();
	await expect(page.getByText(/with your camera/)).toBeVisible();
});

test("first run: a playful welcome that can restyle the app", async ({
	page,
}) => {
	await page.goto("/");
	const welcome = page.getByTestId("onboarding");
	await expect(welcome).toBeVisible();
	// Three slides, and the privacy promise on each of them.
	await expect(welcome.getByRole("tab")).toHaveCount(3);
	for (let i = 0; i < 2; i++) {
		await expect(welcome.getByRole("tab").nth(i)).toHaveAttribute(
			"aria-selected",
			"true",
		);
		await expect(
			welcome.getByText("Works offline. No accounts or ads."),
		).toBeVisible();
		await page.getByTestId("onboarding-next").click();
	}
	await page.getByTestId("theme-sepia").click();
	await expect(page.locator("html")).toHaveAttribute("data-theme", "sepia");
	await page.getByTestId("onboarding-next").click();
	await expect(welcome).toBeHidden({ timeout: 5000 });
	await expect(page.getByTestId("empty-state")).toBeVisible();
	await page.reload();
	await expect(page.getByTestId("home")).toBeVisible();
	await expect(page.getByTestId("onboarding")).toHaveCount(0);
	await expect(page.locator("html")).toHaveAttribute("data-theme", "sepia");
});

test("the welcome ends in a first file, and its words never wait on an animation", async ({
	page,
}) => {
	await page.goto("/?desktop");
	const welcome = page.getByTestId("onboarding");
	await expect(welcome).toBeVisible();
	// Android WebView can hold an animation at its first frame: what is
	// said must be there in that frame too.
	const shown = await page.evaluate(() => {
		for (const one of document.getAnimations()) {
			one.pause();
			one.currentTime = 0;
		}
		const root = document.querySelector("[data-testid=onboarding]");
		return [...(root?.querySelectorAll("*") ?? [])].every(
			(el) => getComputedStyle(el).opacity === "1" || !el.textContent,
		);
	});
	expect(shown).toBe(true);
	// The arrows step through it; Back steps back.
	await page.keyboard.press("ArrowRight");
	await expect(
		welcome.getByText("Scan from pictures.", { exact: false }),
	).toBeVisible();
	await page.keyboard.press("ArrowRight");
	await expect(welcome.getByRole("tab").nth(2)).toHaveAttribute(
		"aria-selected",
		"true",
	);
	// Navigation arms browser Back in an effect after the step has rendered.
	await page.waitForFunction(() => window.history.state?.paperwren);
	await page.goBack();
	await expect(welcome.getByRole("tab").nth(1)).toHaveAttribute(
		"aria-selected",
		"true",
	);
	await page.getByTestId("onboarding-next").click();
	const asked = page.waitForEvent("filechooser");
	await page.getByTestId("onboarding-open").click();
	await asked;
	await expect(welcome).toHaveCount(0);
	await page.reload();
	await expect(page.getByTestId("home")).toBeVisible();
	await expect(welcome).toHaveCount(0);
});

test("the welcome fits small, sideways, tall and wide screens", async ({
	page,
}) => {
	await page.goto("/");
	const welcome = page.getByTestId("onboarding");
	await expect(welcome).toBeVisible();
	const sizes = [
		[320, 480],
		[360, 640],
		[568, 320],
		[740, 360],
		[890, 410],
		[800, 1200],
		[1920, 1080],
	];
	for (let slide = 0; slide < 3; slide++) {
		for (const [width, height] of sizes) {
			await page.setViewportSize({ width, height });
			const next = page.getByTestId("onboarding-next");
			await expect(next).toBeInViewport({ ratio: 1 });
			await expect(
				welcome.getByText("Works offline. No accounts or ads."),
			).toBeInViewport({ ratio: 1 });
			// The step marker: evenly spaced, and in the middle.
			const marks = await welcome
				.getByRole("tab")
				.evaluateAll((all) =>
					all.map((el) => el.getBoundingClientRect().x + el.clientWidth / 2),
				);
			expect(marks[1] - marks[0]).toBeCloseTo(marks[2] - marks[1], 1);
			expect(Math.abs(marks[1] - width / 2)).toBeLessThan(2);
			// The picture and the words do not run into each other.
			const apart = await welcome.evaluate((root) => {
				const title = [...root.querySelectorAll("h1")].find(
					(el) => getComputedStyle(el).visibility === "visible",
				);
				const art =
					root.querySelector("[role=radiogroup]") ??
					root.querySelector("svg[viewBox='0 0 360 300']");
				if (!title || !art) return false;
				const a = art.getBoundingClientRect();
				const b = title.getBoundingClientRect();
				return a.bottom <= b.top + 1 || a.right <= b.left + 1;
			});
			expect(apart, `slide ${slide + 1} at ${width}x${height}`).toBe(true);
		}
		if (slide < 2) await page.getByTestId("onboarding-next").click();
	}
});

test("skip leaves the welcome immediately", async ({ page }) => {
	await page.goto("/");
	await page.getByTestId("onboarding-skip").click();
	await expect(page.getByTestId("onboarding")).toBeHidden({ timeout: 5000 });
});

test("two recent files of one name each say their folder", async ({ page }) => {
	const deck = (id: string, path: string, openedAt: number) => ({
		id,
		name: "Marketing_01.pptx",
		format: "pptx",
		size: 7_500_000,
		reopen: { kind: "path", path },
		openedAt,
		pinned: false,
	});
	await boot(page, {
		recents_v2: [
			deck("a", "/home/me/Desktop/Marketing/Marketing_01.pptx", Date.now()),
			deck("b", "/home/me/Downloads/Marketing_01.pptx", Date.now() - 1000),
			{
				...deck("c", "/home/me/Downloads/Plan.pdf", Date.now() - 2000),
				name: "Plan.pdf",
				format: "pdf",
			},
		],
	});
	const rows = page.getByTestId("recent");
	await expect(rows).toHaveCount(3);
	await expect(rows.nth(0)).toContainText("Marketing ·");
	await expect(rows.nth(1)).toContainText("Downloads ·");
	// A name of its own needs no folder.
	await expect(rows.nth(2)).not.toContainText("Downloads");
});

/** A recent whose file is gone: the not-found dialog must be able to
 * remove it, locate it, or simply close. */
const MISSING = {
	recents_v2: [
		{
			id: "gone",
			name: "Moved report.pdf",
			format: "pdf",
			size: 1234,
			reopen: { kind: "browser", key: "no-such-file" },
			openedAt: Date.now(),
			pinned: false,
		},
	],
};

test("navigating during startup cancels reopening the last file", async ({
	page,
}) => {
	await page.clock.install({ time: new Date("2026-08-12T12:00:00Z") });
	await page.clock.pauseAt(new Date("2026-08-12T12:01:00Z"));
	await boot(page, { ...MISSING, settings_v2: { reopenLast: true } });
	await expect(page.getByTestId("recent")).toHaveCount(1);
	// Dispatch the action without a pointer event. Navigation itself
	// must cancel the launch even when a shortcut initiated it.
	await page.getByTestId("open-settings").dispatchEvent("click");
	await expect(page.getByTestId("settings")).toBeVisible();
	// Return before the startup timer fires. A busy screen alone would
	// prevent opening, even if navigation hadn't cancelled the timer.
	await page.getByTestId("settings-back").dispatchEvent("click");
	await expect(page.getByTestId("home")).toBeVisible();
	await page.clock.fastForward(1000);
	await expect(page.getByTestId("home")).toBeVisible();
	await expect(page.getByTestId("open-error")).toHaveCount(0);
	await expect(page.getByTestId("viewer")).toHaveCount(0);
});

test("a failed history removal keeps the missing file dialog for retry", async ({
	page,
}) => {
	await boot(page, MISSING);
	await page.getByTestId("recent").first().getByRole("button").first().click();
	const dialog = page.getByTestId("open-error");
	await expect(dialog).toContainText("File not found");
	await page.evaluate(() => {
		const save = Storage.prototype.setItem;
		Storage.prototype.setItem = function (key, value) {
			if (key === "paperwren.recents_v2" && value === "[]") {
				Storage.prototype.setItem = save;
				throw new DOMException("Storage full", "QuotaExceededError");
			}
			save.call(this, key, value);
		};
	});
	await dialog.getByRole("button", { name: "Remove" }).click();
	const retry = page.getByTestId("toast").getByRole("button", {
		name: "Try again",
	});
	await expect(retry).toBeVisible();
	await expect(dialog).toBeVisible();
	expect(
		await page.evaluate(() => localStorage.getItem("paperwren.recents_v2")),
	).toContain("Moved report.pdf");
	await retry.click();
	await expect(dialog).toBeHidden();
	await expect(page.getByTestId("empty-state")).toBeVisible();
});

test("a missing recent can be removed from the not-found dialog", async ({
	page,
}) => {
	await boot(page, MISSING);
	await page.getByTestId("recent").first().getByRole("button").first().click();
	const dialog = page.getByTestId("open-error");
	await expect(dialog).toContainText("File not found");
	await dialog.getByRole("button", { name: "Remove" }).click();
	await expect(dialog).toBeHidden();
	await expect(page.getByTestId("viewer")).toHaveCount(0);
	await expect(page.getByTestId("empty-state")).toBeVisible();
});

test("the not-found dialog closes with Escape and system Back", async ({
	page,
}) => {
	await boot(page, MISSING);
	const row = page.getByTestId("recent").first().getByRole("button").first();
	await row.click();
	const dialog = page.getByTestId("open-error");
	await expect(dialog).toBeVisible();
	await page.keyboard.press("Escape");
	await expect(dialog).toBeHidden();
	await expect(page.getByTestId("home")).toBeVisible();

	await row.click();
	await expect(dialog).toBeVisible();
	expect(await page.evaluate(() => window.__paperwrenHandleBack?.())).toBe(
		true,
	);
	await expect(dialog).toBeHidden();
	// The recent stays (marked unavailable) until the user removes it.
	await expect(page.getByTestId("recent")).toHaveCount(1);
});

test("Locate file replaces a missing recent with the chosen file", async ({
	page,
}) => {
	const [missing] = MISSING.recents_v2;
	// What is kept of a file is kept by where it was (lib/recents).
	const { kind, key } = missing.reopen;
	const where = JSON.stringify([kind, key]);
	const id = `r2${createHash("sha256").update(where).digest("hex").slice(0, 40)}`;
	await boot(page, {
		recents_v2: [{ ...missing, pinned: true }],
		bookmarks_v1: {
			[id]: [
				{
					id: "b1",
					label: "The clause",
					at: 1,
					position: {
						kind: "pdf",
						page: 2,
						scale: "auto",
						top: 700,
						left: 0,
						rotation: 0,
					},
				},
			],
		},
	});
	await page.getByTestId("recent").first().getByRole("button").first().click();
	const dialog = page.getByTestId("open-error");
	await expect(dialog).toBeVisible();
	const b64 = readFileSync("fixtures/sample.pdf").toString("base64");
	await page.evaluate((b64) => {
		const bytes = Uint8Array.from(atob(b64), (c) => c.charCodeAt(0));
		window.__paperwrenTestFile = new File([bytes], "Moved report.pdf");
	}, b64);
	await dialog.getByRole("button", { name: "Choose the file again" }).click();
	await expect(dialog).toBeHidden();
	await expect(page.getByTestId("viewer")).toContainText(
		"Paperwren test page",
		{ timeout: 20_000 },
	);
	await page.getByTestId("viewer-back").click();
	await expect(page.getByTestId("recent")).toHaveCount(1);
	await expect(page.getByTestId("recent").first()).not.toContainText(
		"Not found",
	);
	// It is the same entry as before: still pinned, with its bookmark.
	await expect(page.getByRole("img", { name: "Pinned" })).toHaveCount(1);
	const now = await page.evaluate(() => ({
		id: JSON.parse(localStorage.getItem("paperwren.recents_v2") ?? "[]")[0].id,
		bookmarks: JSON.parse(
			localStorage.getItem("paperwren.bookmarks_v1") ?? "{}",
		),
	}));
	expect(now.id).not.toBe(id);
	expect(Object.keys(now.bookmarks)).toEqual([now.id]);
	expect(now.bookmarks[now.id][0].label).toBe("The clause");
});

test("recents sort by name, and a removal can be undone", async ({ page }) => {
	await boot(page);
	for (const f of ["sample.csv", "sample.pdf"]) {
		await openFixture(page, f);
		await expect(page.getByTestId("viewer")).toBeVisible({ timeout: 20_000 });
		await page.getByTestId("viewer-back").click();
	}
	const recents = page.getByTestId("recent");
	await expect(recents.first()).toContainText("sample.pdf");
	await page.getByTestId("sort").click();
	await page.getByTestId("sort-name").click();
	await expect(recents.first()).toContainText("sample.csv");
	await expect(recents.last()).toContainText("sample.pdf");
	// The next start keeps the order.
	await page.reload();
	await expect(recents.first()).toContainText("sample.csv");
	await page.getByTestId("sort").click();
	await expect(page.getByTestId("sort-name")).toHaveAttribute(
		"aria-pressed",
		"true",
	);
	await expect(page.getByTestId("sort-name").locator("svg")).toHaveCount(1);
	await page.keyboard.press("Escape");

	await page
		.getByRole("button", { name: "More actions for sample.pdf" })
		.click();
	await page.getByTestId("menu-remove").click();
	await expect(recents).toHaveCount(1);
	await page.getByRole("button", { name: "Undo" }).click();
	await expect(recents).toHaveCount(2);
});

test("clearing the list keeps pinned files, and Ctrl+Z takes it back", async ({
	page,
}) => {
	await boot(page, {
		recents_v2: ["Kept.pdf", "Other.pdf"].map((name, i) => ({
			name,
			size: 1,
			reopen: { kind: "browser", key: `k${i}` },
			openedAt: 9 - i,
			pinned: i === 0,
		})),
	});
	const listed = () =>
		page.evaluate(() =>
			JSON.parse(localStorage.getItem("paperwren.recents_v2") ?? "[]").map(
				(e: { name: string }) => e.name,
			),
		);
	await page.getByTestId("open-settings").click();
	await page.getByTestId("section-files").click();
	const clear = page.getByTestId("clear-recents");
	await expect(clear).toContainText("Pinned files stay in the list.");
	await expect(page.getByTestId("keep-recents")).toContainText(
		"Turning it off removes pinned files too.",
	);
	await clear.click();
	await expect.poll(listed).toEqual(["Kept.pdf"]);
	await expect(clear).toBeDisabled();
	await page.keyboard.press("Control+z");
	await expect.poll(listed).toEqual(["Kept.pdf", "Other.pdf"]);
	await expect(page.getByTestId("toast")).toHaveCount(0);
});

test("a file's bookmarks are deleted only after a question that counts them", async ({
	page,
}) => {
	const at = (page: number) => ({
		id: `b${page}`,
		label: `Page ${page}`,
		at: page,
		position: { kind: "pdf", page, scale: "auto", top: 0, left: 0 },
	});
	await boot(page, {
		bookmarks_v1: { [`r2${"a".repeat(40)}`]: [at(1), at(2)] },
	});
	const kept = () =>
		page.evaluate(() => localStorage.getItem("paperwren.bookmarks_v1"));
	await page.getByTestId("open-settings").click();
	await page.getByTestId("section-files").click();
	await page.getByTestId("clear-bookmarks").click();
	const question = page.getByTestId("delete-question");
	await expect(question).toContainText("Delete 2 bookmarks?");
	await page.keyboard.press("Escape");
	await expect(question).toHaveCount(0);
	expect(await kept()).toContain("Page 2");
	await page.getByTestId("clear-bookmarks").click();
	await page.getByTestId("delete-confirm").click();
	await expect.poll(kept).toBe("{}");
	await page.keyboard.press("Control+z");
	await expect.poll(kept).toContain("Page 2");
});

test.describe("a file another app opened with Paperwren (#83)", () => {
	/** Android hands over a copy of the file, saying whether that start
	 * began Paperwren ("started") or found it running ("woken"). */
	const enqueue = async (page: Page, name: string, caller: string | null) => {
		const b64 = readFileSync("fixtures/sample.pdf").toString("base64");
		await page.evaluate(
			({ b64, name, caller }) => {
				const path = `/data/files/imports/ab/${name}`;
				const w = window as unknown as {
					__paperwrenTestCopies: Record<string, Blob>;
					__paperwrenOpenFile: (
						path: string,
						name: string,
						size: number,
						caller: string | null,
					) => boolean;
				};
				w.__paperwrenTestCopies ??= {};
				w.__paperwrenTestCopies[path] = new Blob([
					Uint8Array.from(atob(b64), (c) => c.charCodeAt(0)),
				]);
				w.__paperwrenOpenFile(path, name, 100, caller);
			},
			{ b64, name, caller },
		);
	};
	const deliver = async (page: Page, name: string, caller: string | null) => {
		await enqueue(page, name, caller);
		await expect(page.locator(".pdfViewer .page").first()).toBeVisible({
			timeout: 20_000,
		});
	};
	const pressBack = (page: Page) =>
		page.evaluate(() => window.__paperwrenHandleBack?.());
	const left = (page: Page) =>
		page.evaluate(() => (window as unknown as { left?: boolean }).left);

	test.beforeEach(async ({ page }) => {
		await page.addInitScript(() => {
			const w = window as unknown as {
				__paperwrenAndroidExtras: Record<string, unknown>;
				left?: boolean;
			};
			w.__paperwrenAndroidExtras = {
				leaveToCaller: (started: boolean) => {
					w.left = started;
					return true;
				},
			};
		});
	});

	test("Back goes back to that app, ending Paperwren it started", async ({
		page,
	}) => {
		await boot(page);
		await deliver(page, "from-whatsapp.pdf", "started");
		// Something over the document is closed first.
		await page.getByTestId("file-more").click();
		await expect(page.getByTestId("file-menu")).toBeVisible();
		expect(await pressBack(page)).toBe(true);
		await expect(page.getByTestId("file-menu")).toHaveCount(0);
		expect(await left(page)).toBeUndefined();
		// Then Back leaves, to the app that opened it.
		expect(await pressBack(page)).toBe(true);
		await expect.poll(() => left(page)).toBe(true);
	});

	test("Paperwren already running steps aside, and keeps what was open", async ({
		page,
	}) => {
		await boot(page);
		await openFixture(page, "sample.txt");
		await expect(page.getByTestId("viewer")).toContainText("plain text");
		await deliver(page, "from-files.pdf", "woken");
		expect(await pressBack(page)).toBe(true);
		await expect.poll(() => left(page)).toBe(false);
		// Coming back, the document read before is there, as it was.
		await expect(page.locator(".pdfViewer")).toHaveCount(0);
		await expect(page.getByTestId("viewer")).toContainText("plain text");
		// Back from it now is the app's own again: Home.
		expect(await pressBack(page)).toBe(true);
		await expect(page.getByTestId("home")).toBeVisible();
	});

	test("two incoming files wait for a sheet and open in order", async ({
		page,
	}) => {
		await boot(page);
		for (const name of ["sample.csv", "sample.txt"]) {
			await openFixture(page, name);
			await page.getByTestId("viewer-back").click();
		}
		await page.getByTestId("sort").click();
		await expect(page.getByTestId("sort-name")).toBeVisible();
		await enqueue(page, "first.pdf", null);
		await enqueue(page, "second.pdf", null);
		await expect(page.getByTestId("sort-name")).toBeVisible();
		await expect(page.getByTestId("viewer")).toHaveCount(0);
		await page.getByTestId("sort-name").click();
		await expect(page.getByTestId("viewer")).toContainText("second.pdf");
		expect(await pressBack(page)).toBe(true);
		await expect(page.getByTestId("viewer")).toContainText("first.pdf");
		expect(await pressBack(page)).toBe(true);
		await expect(page.getByTestId("home")).toBeVisible();
		expect(await left(page)).toBeUndefined();
	});

	test("the viewer arrow also returns a warm handoff", async ({ page }) => {
		await boot(page);
		await deliver(page, "arrow.pdf", "woken");
		await page.getByTestId("viewer-back").click();
		await expect.poll(() => left(page)).toBe(false);
		await expect(page.getByTestId("home")).toBeVisible();
	});

	test("a file opened inside the app goes back to Home as before", async ({
		page,
	}) => {
		await boot(page);
		await deliver(page, "shared.pdf", null);
		expect(await pressBack(page)).toBe(true);
		await expect(page.getByTestId("home")).toBeVisible();
		expect(await left(page)).toBeUndefined();
	});

	test("Android content:// files open in place without copying or saving ephemeral recents (#103)", async ({
		page,
	}) => {
		await page.addInitScript(() => {
			const w = window as unknown as {
				__importedCalls: number;
				__paperwrenAndroid: Record<string, unknown>;
			};
			w.__importedCalls = 0;
			w.__paperwrenAndroid = {
				displayName: () => "",
				contentSize: () => 0,
				importPicked() {
					w.__importedCalls++;
					return true;
				},
			};
		});
		await boot(page);
		const b64 = readFileSync("fixtures/sample.pdf").toString("base64");
		const deliverUri = async (
			uri: string,
			name: string,
			persisted: boolean,
		) => {
			await page.evaluate(
				({ b64, uri, name, persisted }) => {
					const w = window as unknown as {
						__paperwrenTestCopies: Record<string, Blob>;
						__paperwrenOpenFile: (
							path: string,
							name: string,
							size: number,
							caller: string | null,
							persisted?: boolean,
						) => boolean;
					};
					w.__paperwrenTestCopies ??= {};
					w.__paperwrenTestCopies[uri] = new Blob([
						Uint8Array.from(atob(b64), (c) => c.charCodeAt(0)),
					]);
					w.__paperwrenOpenFile(uri, name, 100, "started", persisted);
				},
				{ b64, uri, name, persisted },
			);
			await expect(page.getByTestId("pdf-page")).toHaveText("1 / 3", {
				timeout: 20_000,
			});
		};

		// Ephemeral grant (persisted = false): opens in place, never calls importPicked, never stored in recents.
		const ephemeralUri = "content://com.whatsapp.provider/media/ephemeral.pdf";
		await deliverUri(ephemeralUri, "ephemeral.pdf", false);
		expect(
			await page.evaluate(
				() =>
					(window as unknown as { __importedCalls: number }).__importedCalls,
			),
		).toBe(0);
		expect(
			JSON.parse(
				(await page.evaluate(() =>
					localStorage.getItem("paperwren.recents_v2"),
				)) ?? "[]",
			),
		).toEqual([]);

		// Deliver a persistable content:// URI with keepRecents on.
		const persistedUri =
			"content://com.android.providers.downloads.documents/document/77";
		await deliverUri(persistedUri, "persisted.pdf", true);
		const stored = JSON.parse(
			(await page.evaluate(() =>
				localStorage.getItem("paperwren.recents_v2"),
			)) ?? "[]",
		);
		expect(stored).toHaveLength(1);
		expect(stored[0].reopen).toEqual({ kind: "uri", uri: persistedUri });

		// When keepRecents is disabled, even persistable content:// files are not added to recents.
		await page.evaluate(() => {
			localStorage.setItem(
				"paperwren.settings_v2",
				JSON.stringify({ keepRecents: false }),
			);
			localStorage.setItem("paperwren.recents_v2", "[]");
		});
		await page.reload();
		await expect(page.getByTestId("home")).toBeVisible();
		const secondUri =
			"content://com.android.providers.downloads.documents/document/88";
		await deliverUri(secondUri, "no-recents.pdf", true);
		expect(
			JSON.parse(
				(await page.evaluate(() =>
					localStorage.getItem("paperwren.recents_v2"),
				)) ?? "[]",
			),
		).toEqual([]);
	});
});

test.describe("where the reader stopped (#139)", () => {
	/** Another app hands over a document; `lasting` when Android lets
	 * Paperwren open it again later. */
	const deliver = (page: Page, uri: string, text: string, lasting: boolean) =>
		page.evaluate(
			({ uri, text, lasting }) => {
				const w = window as unknown as {
					__paperwrenTestCopies: Record<string, Blob>;
					__paperwrenOpenFile: (
						path: string,
						name: string,
						size: number,
						caller: string | null,
						persisted?: boolean,
					) => boolean;
				};
				w.__paperwrenTestCopies ??= {};
				w.__paperwrenTestCopies[uri] = new Blob([text]);
				w.__paperwrenOpenFile(uri, "long.pdf", 100, null, lasting);
			},
			{ uri, text, lasting },
		);
	const on = (page: Page, n: number, of = 40) =>
		expect(page.getByTestId("pdf-page")).toHaveText(`${n} / ${of}`, {
			timeout: 20_000,
		});
	const goTo = (page: Page, n: number) =>
		page.locator(`.pdfViewer .page[data-page-number="${n}"]`).evaluate((el) => {
			// As a reader scrolls: the page's place is held while the bars
			// come in, until a wheel or a finger moves it.
			el.dispatchEvent(new WheelEvent("wheel", { bubbles: true }));
			el.scrollIntoView();
		});
	const leave = async (page: Page) => {
		await page.evaluate(() => window.__paperwrenHandleBack?.());
		await expect(page.locator(".pdfViewer")).toHaveCount(0);
	};
	const kept = (page: Page) =>
		page.evaluate(() => localStorage.getItem("paperwren.places_v1"));

	test("a file another app lent for one visit opens where it was left", async ({
		page,
	}) => {
		await boot(page);
		await deliver(page, "content://chat/1", longPdf(40), false);
		await on(page, 1);
		await goTo(page, 25);
		await on(page, 25);
		await leave(page);
		await expect.poll(() => kept(page)).toContain('"page":25');
		// Which file it was is not said, and it is not listed.
		expect(await kept(page)).not.toMatch(/long|chat|content/);
		await expect(page.getByTestId("recent")).toHaveCount(0);

		// After a restart, and under another address.
		await page.reload();
		await expect(page.getByTestId("home")).toBeVisible();
		await deliver(page, "content://files/2", longPdf(40), false);
		await on(page, 25);
		await leave(page);
		// Another document at the address it had opens at its start.
		await deliver(page, "content://files/2", longPdf(41), false);
		await on(page, 1, 41);
		await leave(page);

		// It goes with the recent files, though none is listed.
		await page.getByTestId("open-settings").click();
		await page.getByTestId("section-files").click();
		await page.getByTestId("clear-recents").click();
		await expect.poll(() => kept(page)).toBe("{}");
	});

	test("a file lent for one visit says so once, and a copy of it is kept", async ({
		page,
	}) => {
		await boot(page);
		// As Android's save screen answers: where the copy went.
		await page.evaluate(() => {
			window.__paperwrenTestSaved = (name) => {
				const copies = window.__paperwrenTestCopies ?? {};
				const uri = `content://docs/document/${encodeURIComponent(name)}`;
				copies[uri] = copies["content://chat/1"];
				return { kind: "uri", uri };
			};
		});
		await deliver(page, "content://chat/1", longPdf(40), false);
		await on(page, 1);
		const note = page.getByTestId("toast");
		await goTo(page, 2);
		await on(page, 2);
		await page.waitForTimeout(1200);
		await expect(note).toHaveCount(0);
		await goTo(page, 9);
		await expect(note).toContainText("Opened once.");
		// It is no dialog: Back still leaves, and Home tells the truth.
		await leave(page);
		await expect(page.getByTestId("empty-recents")).toContainText(
			"open a file only once",
		);
		await expect(note).toHaveCount(0, { timeout: 15_000 });

		// The same file again: not said twice, and kept from its menu.
		await deliver(page, "content://chat/1", longPdf(40), false);
		await on(page, 9);
		await goTo(page, 20);
		await on(page, 20);
		await page.waitForTimeout(1200);
		await expect(page.getByText("Opened once.")).toHaveCount(0);
		await page.getByTestId("file-more").click();
		const saved = page.waitForEvent("download");
		await page.getByTestId("file-keep").click();
		await saved;
		await expect(note).toContainText("Saved as");
		await page.getByTestId("file-more").click();
		await expect(page.getByTestId("file-menu")).toBeVisible();
		await expect(page.getByTestId("file-keep")).toHaveCount(0);
		await page.keyboard.press("Escape");
		// Read on: it is the copy's place that moves.
		await goTo(page, 25);
		await on(page, 25);
		await leave(page);
		const row = page.getByTestId("recent");
		await expect(row).toHaveCount(1);
		await expect(row).toContainText("Page 25");
		await row.getByRole("button").first().click();
		await on(page, 25);
	});

	test("a screen that changes size while a file opens does not lose the place", async ({
		page,
	}) => {
		await boot(page);
		await deliver(page, "content://files/3", longPdf(40), true);
		await on(page, 1);
		await goTo(page, 25);
		await on(page, 25);
		await leave(page);
		await expect
			.poll(() =>
				page.evaluate(() => {
					const [row] = JSON.parse(
						localStorage.getItem("paperwren.recents_v2") ?? "[]",
					);
					return row?.position?.page;
				}),
			)
			.toBe(25);
		const size = page.viewportSize() ?? { width: 412, height: 800 };
		await deliver(page, "content://files/3", longPdf(40), true);
		await page.locator(".pdfViewer").waitFor({ state: "attached" });
		await page.setViewportSize({ ...size, height: size.height - 60 });
		await on(page, 25);
		// The resize settles a moment later: it must not turn back then.
		await page.waitForTimeout(800);
		await on(page, 25);
	});

	test("a file left at once after a scroll opens there", async ({ page }) => {
		await boot(page);
		await deliver(page, "content://files/4", longPdf(40), true);
		await on(page, 1);
		await goTo(page, 25);
		await on(page, 25);
		await leave(page);
		await deliver(page, "content://files/4", longPdf(40), true);
		await on(page, 25);
	});
});
