import { type Page, expect, test } from "@playwright/test";
import { strToU8, zipSync } from "fflate";
import { boot } from "./helpers";

const W = "http://schemas.openxmlformats.org/wordprocessingml/2006/main";
const R = "http://schemas.openxmlformats.org/officeDocument/2006/relationships";
const PACK = "http://schemas.openxmlformats.org/package/2006";

const words = (text: string) =>
	text
		.split("\t")
		.map((t) => `<w:t xml:space="preserve">${t}</w:t>`)
		.join("<w:tab/>");
const para = (text: string, look = "") =>
	`<w:p><w:pPr>${look}</w:pPr><w:r>${words(text)}</w:r></w:p>`;
const TABS =
	'<w:tabs><w:tab w:val="center" w:pos="4513"/><w:tab w:val="right" w:leader="dot" w:pos="9026"/></w:tabs>';
/** A4 with 72.35 pt margins either side: 451.3 pt of text. */
const paper = (more = "", wide = false) =>
	`<w:sectPr>${more}<w:pgSz ${wide ? 'w:w="16838" w:h="11906" w:orient="landscape"' : 'w:w="11906" w:h="16838"'}/><w:pgMar w:top="1440" w:right="1440" w:bottom="1440" w:left="1440" w:header="720" w:footer="720" w:gutter="0"/></w:sectPr>`;

/** One paragraph for each way of lining words up, then a page turned on
 * its side that names no header or footer of its own. */
function letter() {
	const body = [
		para("START\tMIDDLE\tEND", TABS),
		para("Term\tHANGING words", '<w:ind w:left="2160" w:hanging="2160"/>'),
		para("a\t\tDEFAULT"),
		para("RTLSTART", '<w:bidi/><w:jc w:val="left"/>'),
		`<w:p><w:pPr>${paper('<w:headerReference w:type="default" r:id="rId8"/><w:footerReference w:type="default" r:id="rId9"/>')}</w:pPr></w:p>`,
		para("TURNED"),
		paper("", true),
	].join("");
	const names = `xmlns:w="${W}" xmlns:r="${R}"`;
	const types =
		"application/vnd.openxmlformats-officedocument.wordprocessingml.";
	return zipSync({
		"[Content_Types].xml": strToU8(
			`<Types xmlns="${PACK}/content-types"><Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/><Default Extension="xml" ContentType="application/xml"/><Override PartName="/word/document.xml" ContentType="${types}document.main+xml"/><Override PartName="/word/header1.xml" ContentType="${types}header+xml"/><Override PartName="/word/footer1.xml" ContentType="${types}footer+xml"/></Types>`,
		),
		"_rels/.rels": strToU8(
			`<Relationships xmlns="${PACK}/relationships"><Relationship Id="rId1" Type="${R}/officeDocument" Target="word/document.xml"/></Relationships>`,
		),
		"word/_rels/document.xml.rels": strToU8(
			`<Relationships xmlns="${PACK}/relationships"><Relationship Id="rId8" Type="${R}/header" Target="header1.xml"/><Relationship Id="rId9" Type="${R}/footer" Target="footer1.xml"/></Relationships>`,
		),
		"word/document.xml": strToU8(
			`<w:document ${names}><w:body>${body}</w:body></w:document>`,
		),
		"word/header1.xml": strToU8(
			`<w:hdr ${names}>${para("Company\tStaff handbook\tHEADEND", TABS)}</w:hdr>`,
		),
		"word/footer1.xml": strToU8(
			`<w:ftr ${names}>${para("FOOTER\t\tLASTLY", TABS)}</w:ftr>`,
		),
	});
}

async function openLetter(page: Page) {
	await page.evaluate((b64) => {
		const bytes = Uint8Array.from(atob(b64), (c) => c.charCodeAt(0));
		window.__paperwrenTestFile = new File([bytes], "letter.docx");
	}, Buffer.from(letter()).toString("base64"));
	await page.getByTestId("open-file").click();
	await expect(page.locator("section.docx").first()).toBeVisible({
		timeout: 20_000,
	});
}

/** Where a word starts, is centred and ends, in points across its page
 * at full size, and which page that is. */
const place = (page: Page, word: string) =>
	page.evaluate((word) => {
		const sheets = [...document.querySelectorAll("section.docx")];
		for (const [n, sheet] of sheets.entries()) {
			const walker = document.createTreeWalker(sheet, NodeFilter.SHOW_TEXT);
			for (let at = walker.nextNode(); at; at = walker.nextNode()) {
				const i = at.nodeValue?.indexOf(word) ?? -1;
				if (i < 0) continue;
				const range = document.createRange();
				range.setStart(at, i);
				range.setEnd(at, i + word.length);
				const box = range.getBoundingClientRect();
				const whole = sheet.getBoundingClientRect();
				const width = Number.parseFloat((sheet as HTMLElement).style.width);
				const pt = width / whole.width;
				const start = (box.left - whole.left) * pt;
				const end = (box.right - whole.left) * pt;
				return { page: n + 1, start, mid: (start + end) / 2, end };
			}
		}
		throw new Error(`${word} is not on the page`);
	}, word);

for (const [name, size, search] of [
	["a phone, where the page is drawn small", { width: 360, height: 780 }, ""],
	["a computer", { width: 1280, height: 800 }, "?desktop&frame"],
] as const)
	test(`Word files line up as Word has them, on ${name}`, async ({ page }) => {
		await page.setViewportSize(size);
		await boot(page, {}, search);
		await openLetter(page);

		await expect
			.poll(async () => Math.abs((await place(page, "END")).end - 523.3))
			.toBeLessThan(3);
		expect(Math.abs((await place(page, "MIDDLE")).mid - 297.6)).toBeLessThan(3);
		expect(Math.abs((await place(page, "HEADEND")).end - 523.3)).toBeLessThan(
			3,
		);
		// A hanging indent is a stop, and so is every half inch.
		expect(Math.abs((await place(page, "HANGING")).start - 180)).toBeLessThan(
			3,
		);
		expect(Math.abs((await place(page, "DEFAULT")).start - 144)).toBeLessThan(
			3,
		);
		// The start of a line that runs right to left is on the right.
		expect(Math.abs((await place(page, "RTLSTART")).end - 523.3)).toBeLessThan(
			3,
		);
	});

test("a line filled by tabs stays one line at every zoom", async ({ page }) => {
	await page.setViewportSize({ width: 360, height: 780 });
	await boot(page);
	await openLetter(page);
	const drop = () =>
		page.evaluate(() => {
			const spot = (word: string) => {
				const walker = document.createTreeWalker(
					document.querySelector("section.docx") as Node,
					NodeFilter.SHOW_TEXT,
				);
				for (let at = walker.nextNode(); at; at = walker.nextNode())
					if (at.nodeValue === word) {
						const range = document.createRange();
						range.selectNodeContents(at);
						return range.getBoundingClientRect().top;
					}
				return Number.NaN;
			};
			return Math.max(
				Math.abs(spot("START") - spot("END")),
				Math.abs(spot("Company") - spot("HEADEND")),
			);
		});
	for (const zoom of ["in", "in", "in", "out", "out", "out", "out"]) {
		await page.getByTestId(`doc-zoom-${zoom}`).click();
		await expect.poll(drop).toBeLessThan(2);
		// Two tabs in a row still go to two stops.
		await expect
			.poll(async () => Math.abs((await place(page, "LASTLY")).end - 523.3))
			.toBeLessThan(4);
	}
});

test("one page on its side does not make the others small on a phone", async ({
	page,
}) => {
	await page.setViewportSize({ width: 360, height: 780 });
	await boot(page);
	await openLetter(page);
	const width = (n: number) =>
		page
			.locator("section.docx")
			.nth(n)
			.evaluate((el) => el.getBoundingClientRect().width);
	await expect.poll(() => width(0)).toBeGreaterThan(330);
	expect(await width(1)).toBeGreaterThan(330);
	expect(await width(1)).toBeLessThanOrEqual(360);
});

test("a Word section has its own paper, under the header it carries on", async ({
	page,
}) => {
	await boot(page);
	await openLetter(page);
	const sheets = page.locator("section.docx");
	await expect(sheets).toHaveCount(2);
	await expect(sheets.nth(1)).toContainText("TURNED");
	await expect(sheets.nth(1)).toHaveAttribute("style", /width:\s*841\.9/);
	for (const n of [0, 1]) {
		await expect(sheets.nth(n)).toContainText("HEADEND");
		await expect(sheets.nth(n)).toContainText("FOOTER");
	}
});

test("Word tabs line up in Reading view and in print", async ({ page }) => {
	await page.setViewportSize({ width: 360, height: 780 });
	await boot(page, { settings_v2: { readingView: true } });
	await openLetter(page);
	const gap = () =>
		page.evaluate(() => {
			const p = [...document.querySelectorAll("section.docx p")].find((el) =>
				el.textContent?.startsWith("START"),
			) as HTMLElement;
			const range = document.createRange();
			range.selectNodeContents(p);
			const words = range.getBoundingClientRect();
			const line = p.getBoundingClientRect();
			return {
				over: words.right - line.right,
				tall: words.height / line.height,
			};
		});
	await expect.poll(async () => Math.abs((await gap()).over)).toBeLessThan(3);

	// The header sits in a margin that Reading view does not have.
	const cut = await page
		.locator("section.docx > header")
		.first()
		.evaluate((el) => {
			const sheet = el.closest("section") as HTMLElement;
			return sheet.getBoundingClientRect().top - el.getBoundingClientRect().top;
		});
	expect(cut).toBeLessThanOrEqual(0);
	// The last section names no footer, and has the one before it.
	await expect(page.locator("section.docx").first()).toContainText("FOOTER");

	await page.evaluate(() => {
		window.print = () => {};
	});
	await page.getByTestId("file-more").click();
	await page.getByTestId("file-print").click();
	await expect(page.locator("#pw-print section.docx")).toHaveCount(2);
	const spacing = await page
		.locator("#pw-print .pw-tab")
		.evaluateAll((tabs) =>
			tabs.map((tab) =>
				Number.parseFloat((tab as HTMLElement).style.wordSpacing),
			),
		);
	expect(Math.max(...spacing)).toBeGreaterThan(200);
	await page.evaluate(() => window.dispatchEvent(new Event("afterprint")));
});

test("zoomed in on a computer, a page starts at the window's left edge", async ({
	page,
}) => {
	await page.setViewportSize({ width: 1000, height: 780 });
	await boot(page, {}, "?desktop&frame");
	await openLetter(page);
	const sheets = page.locator("section.docx");
	const left = (n: number) =>
		sheets.nth(n).evaluate((el) => el.getBoundingClientRect().left);
	for (let i = 0; i < 5; i++) await page.getByTestId("doc-zoom-in").click();
	// The second page is on its side, and wider.
	await expect
		.poll(async () => Math.abs((await left(0)) - (await left(1))))
		.toBeLessThan(1);
	for (let i = 0; i < 9; i++) await page.getByTestId("doc-zoom-out").click();
	// Zoomed out, each is in the middle.
	const middle = (n: number) =>
		sheets.nth(n).evaluate((el) => {
			const box = el.getBoundingClientRect();
			return box.left + box.width / 2;
		});
	await expect
		.poll(async () => Math.abs((await middle(0)) - (await middle(1))))
		.toBeLessThan(1);
});

test("a header stays one line in Reading view", async ({ page }) => {
	await page.setViewportSize({ width: 412, height: 800 });
	await boot(page, { settings_v2: { readingView: true } });
	await openLetter(page);
	const heights = () =>
		page
			.locator("section.docx > header p")
			.first()
			.evaluate((p) => {
				const line = Number.parseFloat(getComputedStyle(p).lineHeight) || 20;
				return p.getBoundingClientRect().height / line;
			});
	await expect.poll(heights).toBeLessThan(1.9);
});
