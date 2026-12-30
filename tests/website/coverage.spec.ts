import { type Page, expect, test } from "@playwright/test";
import { readdirSync } from "node:fs";
import { relative, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { competitors } from "../../website/src/data/competitors";
import { guides } from "../../website/src/data/guides";

const dist = fileURLToPath(new URL("../../website/dist/", import.meta.url));

function builtPages() {
	return readdirSync(dist, { recursive: true, withFileTypes: true })
		.filter((entry) => entry.isFile() && entry.name.endsWith(".html"))
		.map((entry) =>
			relative(dist, resolve(entry.parentPath, entry.name))
				.replaceAll("\\", "/")
				.replace(/index\.html$/, ""),
		)
		.sort();
}

// The verification response is shipped in public/ verbatim. It has no
// layout, scripts or application fonts, and must not turn into a 404 page.
const verification = /^google[0-9a-f]+\.html$/i;
test("the public file serves its verification token", async ({ request }) => {
	const tokens = builtPages().filter((path) => verification.test(path));
	expect(tokens.length).toBeGreaterThan(0);
	for (const token of tokens) {
		const response = await request.get(`./${token}`);
		expect(response.ok()).toBe(true);
		expect((await response.text()).trim()).toBe(
			`google-site-verification: ${token}`,
		);
	}
});

const retired = [
	".essentials",
	"[data-strike]",
	"[data-speed]",
	"[data-parallax-root]",
	"[data-hero-exit]",
	".odo-strip",
	".btn.ghost",
	".btn small",
];

async function previewScale(page: Page) {
	return page.locator("[data-scale]").evaluate((element) => {
		const transform = getComputedStyle(element).transform;
		return transform === "none" ? 1 : new DOMMatrixReadOnly(transform).a;
	});
}

async function scrollPage(page: Page) {
	return page.evaluate(async (selectors) => {
		const seen = new Set<string>();
		const sample = () => {
			for (const selector of selectors) {
				if (document.querySelector(selector)) seen.add(selector);
			}
		};
		await document.fonts.ready;
		sample();
		// Sample during scrolling too. A lazy component might unmount
		// again before the last screen.
		const step = Math.max(1, Math.floor(innerHeight / 2));
		const end = document.documentElement.scrollHeight;
		for (let y = 0; y <= end + step; y += step) {
			window.scrollTo(0, y);
			await new Promise(requestAnimationFrame);
			sample();
		}
		await document.fonts.ready;
		// A delayed picture or font may have changed the last scroll position.
		window.scrollTo(0, document.documentElement.scrollHeight);
		await new Promise(requestAnimationFrame);
		sample();
		return {
			retired: [...seen],
			faces: Array.from(document.fonts, (face) => ({
				family: face.family,
				status: face.status,
			})),
			body: getComputedStyle(document.body).fontFamily,
			scale: document.querySelectorAll("[data-scale]").length,
		};
	}, retired);
}

const routes = builtPages().filter((path) => !verification.test(path));

test("every static and generated route is included", () => {
	expect(routes).toEqual(
		expect.arrayContaining([
			"",
			"404.html",
			"privacy/",
			"security/",
			"whats-new/",
			"guides/",
			"compare/",
			...guides.map((g) => `guides/${g.slug}/`),
			...competitors.map((c) => `compare/${c.slug}/`),
		]),
	);
});

for (const profile of [
	{
		name: "desktop",
		viewport: { width: 1366, height: 860 },
		reducedMotion: "no-preference",
	},
	{
		name: "phone",
		viewport: { width: 390, height: 844 },
		reducedMotion: "reduce",
	},
] as const) {
	const { name, viewport, reducedMotion } = profile;
	test.describe(`${name} with motion set to ${reducedMotion}`, () => {
		test.use({ viewport, reducedMotion, hasTouch: name === "phone" });
		for (const route of routes) {
			const label = route.replaceAll("/", "-").replace(/-$/, "") || "home";
			test(`render ${label}`, async ({ page }, info) => {
				const requests = new Set<string>();
				page.on("request", (request) => {
					if (request.resourceType() === "font") requests.add(request.url());
				});
				await page.coverage.startCSSCoverage();
				await page.coverage.startJSCoverage();
				const response = await page.goto(`./${route}`);
				if (route !== "404.html") {
					expect(response?.ok(), `Load ${route}`).toBe(true);
					await expect(page).not.toHaveTitle(/Page not found/i);
				} else await expect(page).toHaveTitle(/Page not found/i);
				await expect(page.locator("main")).toBeVisible();
				const home = !route;
				if (home) {
					await expect(page.locator("[data-scale]")).toHaveCount(1);
					await expect
						.poll(() => previewScale(page))
						.toBeCloseTo(reducedMotion === "reduce" ? 1 : 0.88, 2);
				}
				const before = home ? await previewScale(page) : null;
				const usage = await scrollPage(page);
				if (home) {
					await expect.poll(() => previewScale(page)).toBeCloseTo(1, 2);
					await expect(page.locator("[data-signing]")).toHaveCount(1);
				}
				const after = home ? await previewScale(page) : null;
				// Wait for the scroll reveals before capturing the entire page.
				await expect
					.poll(() =>
						page.locator("[data-reveal]").evaluateAll((elements) =>
							elements.every((el) => {
								if (!el.getClientRects().length) return true;
								const { visibility, opacity } = getComputedStyle(el);
								return visibility !== "hidden" && Number(opacity) > 0.95;
							}),
						),
					)
					.toBe(true);
				const capture = async (media: string) =>
					info.attach(`${name}-${label}-${media}`, {
						contentType: "image/jpeg",
						body: await page.screenshot({
							type: "jpeg",
							quality: 75,
							fullPage: true,
							animations: "disabled",
						}),
					});
				await capture("screen");
				await page.emulateMedia({ media: "print", reducedMotion });
				await expect(page.locator("main")).toBeVisible();
				if (home) await capture("print");
				const css = await page.coverage.stopCSSCoverage();
				const scripts = await page.coverage.stopJSCoverage();

				// Keep the selector text and ranges to inspect CSS use. V8's
				// nested function ranges overlap, so don't sum them as bytes.
				const js = scripts
					.filter((file) => file.url.startsWith("http"))
					.map(({ url, functions }) => ({
						url,
						functions: functions.length,
						called: functions.filter((fn) =>
							fn.ranges.some((range) => range.count > 0),
						).length,
					}));
				const fonts = [...requests];
				const report = { route, profile, usage, fonts, before, after, css, js };
				await info.attach(`${name}-${label}-coverage`, {
					contentType: "application/json",
					body: JSON.stringify(report, null, 2),
				});
				expect(usage.retired).toEqual([]);
				expect(usage.scale).toBe(home ? 1 : 0);
				const loaded = usage.faces
					.filter((face) => face.status === "loaded")
					.map((face) => face.family)
					.join(" ");
				expect(usage.body).toMatch(/Manrope/i);
				expect(loaded).toMatch(/Manrope/i);
				expect(JSON.stringify([fonts, usage.faces])).not.toMatch(
					/instrument[ -]serif/i,
				);
				if (home) {
					expect(loaded).toMatch(/JetBrains Mono/i);
					expect(fonts.length).toBeGreaterThan(0);
					expect(css.some((file) => file.ranges.length > 0)).toBe(true);
					expect(js.some((file) => file.called > 0)).toBe(true);
				}
			});
		}
	});
}
