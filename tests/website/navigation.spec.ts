import { expect, test } from "@playwright/test";

for (const reducedMotion of ["no-preference", "reduce"] as const) {
	test(`skip and mobile navigation with motion set to ${reducedMotion}`, async ({
		page,
	}) => {
		await page.emulateMedia({ reducedMotion });
		await page.setViewportSize({ width: 667, height: 375 });
		await page.goto("./");
		await page.keyboard.press("Tab");
		await expect(page.locator(".skip")).toBeFocused();
		await page.keyboard.press("Enter");
		await expect(page.locator("main")).toBeFocused();
		await page.keyboard.press("Tab");
		await expect(page.locator("main :focus")).toHaveCount(1);

		await page.evaluate(() => {
			document.documentElement.style.fontSize = "200%";
			window.scrollTo(0, 700);
		});
		await page.keyboard.press("Shift+Tab");
		const summary = page.locator("[data-nav] summary");
		await expect(summary).toBeFocused();
		await expect(summary).toBeInViewport();
		await page.keyboard.press("Enter");
		const links = page.locator("[data-nav] details a");
		await expect(links).toHaveCount(7);
		for (const link of await links.all()) {
			await page.keyboard.press("Tab");
			await expect(link).toBeFocused();
			await expect(link).toBeInViewport();
		}
		await page.keyboard.press("Escape");
		await expect(summary).toBeFocused();
		await expect(links.first()).toBeHidden();
		await page.setViewportSize({ width: 320, height: 375 });
		await expect(summary).toBeInViewport({ ratio: 1 });
		await expect(page.locator("[data-nav] .get")).toBeInViewport({ ratio: 1 });
	});
}

test("a slow preview cannot hide the latest selection", async ({ page }) => {
	await page.emulateMedia({ reducedMotion: "no-preference" });
	await page.goto("./");
	await page.evaluate(() => {
		const image = document.querySelector<HTMLImageElement>(
			'[data-preview="pptx"] img',
		);
		if (!image) throw new Error("Missing preview");
		image.decode = () =>
			new Promise<void>((resolve) => {
				document.addEventListener("finish-decode", () => resolve(), {
					once: true,
				});
			});
	});
	const slides = page.locator('[data-file="pptx"]');
	const active = page.locator("[data-preview]:not([hidden])");
	await slides.dispatchEvent("click");
	await expect(slides).toHaveAttribute("aria-pressed", "true");
	await expect(active).toHaveCount(1);
	await page.emulateMedia({ reducedMotion: "reduce" });
	await expect(active).toHaveAttribute("data-preview", "pptx");
	await page.evaluate(() => document.dispatchEvent(new Event("finish-decode")));
	await expect(active).toHaveAttribute("data-preview", "pptx");
	await expect(active).toBeVisible();
	await expect(page.locator(".flying-page")).toHaveCount(0);
});

test("selected previews remain identifiable in forced colors", async ({ page }) => {
	await page.emulateMedia({ forcedColors: "active", reducedMotion: "reduce" });
	await page.goto("./");
	await page.locator('[data-file="pptx"]').click();
	await expect(page.locator('[data-file="pptx"] .file-art')).toHaveCSS(
		"outline-style",
		"solid",
	);
	await page.locator('[data-pick="dark"]').click();
	await expect(page.locator('[data-pick="dark"] .swatch')).toHaveCSS(
		"outline-style",
		"solid",
	);
	await expect(page.locator('[data-set][aria-hidden="false"]')).toHaveAttribute(
		"data-set",
		"dark",
	);
});

test.describe("hanging examples", () => {
	test.use({ hasTouch: true });
	for (const width of [320, 375, 599, 600]) {
		test(`tap, cancelled drag, pull and page scroll at ${width}px`, async ({
			page,
			context,
		}) => {
			await page.setViewportSize({ width, height: 720 });
			await page.goto("./");
			const pdf = page.locator('[data-file="pdf"]');
			const slides = page.locator('[data-file="pptx"]');
			const session = await context.newCDPSession(page);
			const touch = async (
				type: "touchStart" | "touchMove" | "touchEnd" | "touchCancel",
				x = 0,
				y = 0,
			) => {
				const down = type === "touchStart" || type === "touchMove";
				await session.send("Input.dispatchTouchEvent", {
					type,
					touchPoints: down ? [{ x, y }] : [],
				});
			};
			const pull = async (target: typeof pdf, cancel = false) => {
				const box = await target.boundingBox();
				if (!box) throw new Error("Missing example");
				const x = box.x + box.width / 2;
				const y = box.y + box.height / 2;
				await touch("touchStart", x, y);
				await touch("touchMove", x, y + (cancel ? 8 : 72));
				await touch(cancel ? "touchCancel" : "touchEnd");
			};
			// Wait for both cords to catch after the introductory drop.
			await expect
				.poll(() =>
					page.locator('[data-file="pdf"], [data-file="pptx"]').evaluateAll(
						(cards) =>
							cards.length === 2 &&
							cards.every((card) => {
								const transform = getComputedStyle(card).transform;
								return (
									transform !== "none" &&
									Math.abs(new DOMMatrixReadOnly(transform).m42) < 10
								);
							}),
					),
				)
				.toBe(true);
			await slides.tap({ force: true });
			await expect(slides).toHaveAttribute("aria-pressed", "true");
			await pull(pdf, true);
			await expect(slides).toHaveAttribute("aria-pressed", "true");
			await pull(pdf);
			await expect(pdf).toHaveAttribute("aria-pressed", "true");
			await pull(slides);
			await expect(slides).toHaveAttribute("aria-pressed", "true");
			await expect(page.locator('[data-preview="pptx"]')).toBeVisible();
			await expect(page.locator("[data-preview]:not([hidden])")).toHaveCount(1);

			await touch("touchStart", width / 2, 380);
			await touch("touchMove", width / 2, 240);
			await touch("touchEnd");
			await expect
				.poll(() => page.evaluate(() => window.scrollY))
				.toBeGreaterThan(0);
		});
	}
});
