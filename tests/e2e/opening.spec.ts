import { expect, test } from "@playwright/test";
import { boot, openFixture } from "./helpers";

/* How long a first document takes from the tap to something to read, on
 * a slow computer (the page six times slower), before the app has had
 * time to fetch any reader ahead. The numbers are printed for
 * PERFORMANCE.md; the limit only catches a reader that stopped coming. */
const KINDS = [
	{ fixture: "sample.pdf", shown: ".pdfViewer canvas" },
	{ fixture: "report.docx", shown: "section.docx" },
	{ fixture: "sample.xlsx", shown: "[data-r][data-c]" },
	{ fixture: "sample.pptx", shown: "[data-testid=slide]" },
	{ fixture: "features/book.epub", shown: "[data-testid=epub-scroll] p" },
];
const RUNS = 5;

for (const { fixture, shown } of KINDS)
	test(`a first ${fixture} opens in good time`, async ({ browser }) => {
		test.setTimeout(180_000);
		const both: Record<string, number[]> = { off: [], on: [] };
		for (let run = 0; run < RUNS * 4; run++) {
			const kind = run % 2 ? "on" : "off";
			const times = both[kind];
			const page = await browser.newPage();
			let cut = 0;
			await page.route(/\/assets\/readers-[^/]*\.js$/, async (route) => {
				const response = await route.fetch();
				const text = await response.text();
				const body = text.replace(
					/[\w$]+\[[\w$]+\]\?\.\(\)\.catch\(\(\)=>\{\}\)/g,
					(m) => {
						cut++;
						return kind === "off" ? "0" : m;
					},
				);
				await route.fulfill({ response, body });
			});
			const cdp = await page.context().newCDPSession(page);
			await boot(page);
			await cdp.send("Emulation.setCPUThrottlingRate", { rate: 6 });
			await page.evaluate((selector) => {
				const box = window as unknown as { opened?: number };
				let from = 0;
				document.addEventListener(
					"click",
					() => {
						from ||= performance.now();
					},
					{ capture: true, once: true },
				);
				const look = () => {
					if (from && document.querySelector(selector))
						box.opened = performance.now() - from;
					else requestAnimationFrame(look);
				};
				requestAnimationFrame(look);
			}, shown);
			await openFixture(page, fixture);
			const opened = await page.waitForFunction(
				() => (window as unknown as { opened?: number }).opened,
				undefined,
				{ timeout: 20_000 },
			);
			times.push(Math.round((await opened.jsonValue()) ?? 0));
			await page.close();
			expect(cut).toBe(2);
		}
		for (const [kind, times] of Object.entries(both)) {
			times.sort((a, b) => a - b);
			console.log(
				`opening ${fixture} early=${kind}: median ${(times[RUNS - 1] + times[RUNS]) / 2} ms at 6x (${times.join(", ")})`,
			);
		}
	});
