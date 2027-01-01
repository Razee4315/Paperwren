import { readFileSync } from "node:fs";
import { type Page, expect, test } from "@playwright/test";
import { strToU8, zipSync } from "fflate";
import { CFB } from "xlsx";
import { boot, openBytes } from "./helpers";

// Papers as people are sent them: an email with files, a saved web page, a
// ZIP, an invitation, a document from a Mac. And what is said about a file
// that can't be opened.

const b64 = (data: Uint8Array | string) =>
	Buffer.from(data as string)
		.toString("base64")
		.replace(/.{1,76}/g, "$&\r\n");
const mail = (...lines: string[]) => strToU8(lines.join("\r\n"));
const PDF = readFileSync("fixtures/sample.pdf");
const PICTURE = readFileSync("fixtures/sample.png");
/** An address nothing may be asked of. */
const AWAY = "http://away.test";

/** Every address the page asks for that is not the app's own. */
function watch(page: Page): string[] {
	const asked: string[] = [];
	page.on("request", (request) => {
		if (request.url().startsWith(AWAY)) asked.push(request.url());
	});
	return asked;
}

const STYLED = `<html><head><style>
@import url("${AWAY}/import.css");
@font-face { font-family: x; src: url(${AWAY}/font.woff2) }
.sum { text-align: right } .hidden { display: none } .bar { background: #123; color: #fff }
button, header { display: none !important }
.cover { position: fixed; inset: 0; z-index: 99999; background: red }
</style></head><body background="${AWAY}/back.png">
<p class="hidden">Only in the list of emails</p>
<div class="bar">White words on a dark bar</div>
<h1>Your statement</h1>
<table><tr><td>Total</td><td class="sum">1,234.50</td></tr></table>
<div class="cover" style="background-image: url(${AWAY}/cover.png)">Over everything</div>
<img src="${AWAY}/chair.png" srcset="${AWAY}/chair2.png 2x" alt="A chair">
<img src="cid:logo" alt="Logo">
<script>document.title = "owned"; fetch("${AWAY}/script")</script>
<iframe src="${AWAY}/frame"></iframe><svg><image href="${AWAY}/svg.png"/></svg>
<video src="${AWAY}/film.mp4" poster="${AWAY}/poster.png"></video>
<form action="${AWAY}/post"><input value="secret"><button>Send</button></form>
<p><a href="https://example.com/pay">Pay</a> <a href="#end">To the end</a></p>
<h2 id="end">The end</h2></body></html>`;

const STATEMENT = mail(
	"From: =?utf-8?B?Wm/DqyBLaGFu?= <zoe@example.com>",
	"To: Bob <bob@example.com>",
	"Subject: Your statement for March",
	"Date: Tue, 03 Mar 2026 12:00:00 +0000",
	"MIME-Version: 1.0",
	"Content-Type: multipart/mixed; boundary=m",
	"",
	"--m",
	"Content-Type: multipart/related; boundary=r",
	"",
	"--r",
	"Content-Type: text/html; charset=utf-8",
	"Content-Transfer-Encoding: base64",
	"",
	b64(STYLED),
	"--r",
	"Content-Type: image/png",
	"Content-ID: <logo>",
	"Content-Transfer-Encoding: base64",
	"",
	b64(PICTURE),
	"--r--",
	"--m",
	"Content-Type: application/pdf; name=Lease.pdf",
	"Content-Disposition: attachment; filename=Lease.pdf",
	"Content-Transfer-Encoding: base64",
	"",
	b64(PDF),
	"--m",
	"Content-Type: video/mp4",
	"Content-Disposition: attachment; filename=Hall.mp4",
	"Content-Transfer-Encoding: base64",
	"",
	b64("\0\0\0\x18ftypmp42"),
	"--m--",
	"",
);

test("an email shows who, when and what, and opens its files", async ({
	page,
}) => {
	const asked = watch(page);
	await boot(page);
	await openBytes(page, STATEMENT, "statement.eml");
	const sheet = page.getByTestId("email-scroll");
	await expect(sheet).toContainText("Your statement for March");
	await expect(sheet).toContainText("Zoë Khan");
	await expect(sheet).toContainText("zoe@example.com");
	await expect(page.getByTestId("email-date")).toContainText("2026");
	await expect(sheet).toContainText("1,234.50");
	// The picture that came with it is drawn, the one that did not is said.
	await expect(sheet.locator("img")).toHaveCount(1);
	await expect
		.poll(() =>
			sheet
				.locator("img")
				.evaluate((img: HTMLImageElement) => img.naturalWidth),
		)
		.toBeGreaterThan(0);
	await expect(page.getByTestId("email-note")).toContainText(
		"Some pictures are not shown",
	);

	const files = page.getByTestId("email-attachment");
	await expect(files).toHaveCount(2);
	await files.filter({ hasText: "Lease.pdf" }).click();
	await expect(page.locator(".page canvas").first()).toBeVisible({
		timeout: 20_000,
	});
	await page.getByTestId("viewer-back").click();
	await expect(sheet).toBeVisible();
	await files.filter({ hasText: "Hall.mp4" }).click();
	await expect(page.getByTestId("open-error")).toContainText("This is a video");
	await expect(page.getByTestId("error-save")).toBeVisible();
	await page.getByTestId("error-ok").click();
	await expect(sheet).toBeVisible();
	expect(asked).toEqual([]);
});

test("an Outlook message opens as an email does", async ({ page }) => {
	const cfb = CFB.utils.cfb_new();
	const add = (name: string, data: Uint8Array) =>
		CFB.utils.cfb_add(cfb, name, Buffer.from(data));
	const text = (path: string, id: string, value: string) =>
		add(`${path}__substg1.0_${id}001F`, Buffer.from(value, "utf16le"));
	text("/", "0037", "The lease");
	text("/", "0C1A", "Anna Khan");
	text("/", "5D01", "anna@example.com");
	text("/", "1000", "Please sign it.");
	add("/__properties_version1.0", new Uint8Array(32));
	const file = "/__attach_version1.0_#00000000/";
	text(file, "3707", "Lease.pdf");
	add(`${file}__substg1.0_37010102`, PDF);
	add(`${file}__properties_version1.0`, new Uint8Array(8));
	await boot(page);
	await openBytes(
		page,
		new Uint8Array(CFB.write(cfb, { type: "buffer" }) as Uint8Array),
		"lease.msg",
	);
	const sheet = page.getByTestId("email-scroll");
	await expect(sheet).toContainText("The lease");
	await expect(sheet).toContainText("anna@example.com");
	await expect(sheet).toContainText("Please sign it.");
	await page.getByTestId("email-attachment").click();
	await expect(page.locator(".page canvas").first()).toBeVisible({
		timeout: 20_000,
	});
});

test("a web page is read on a clean sheet, and asks for nothing", async ({
	page,
}) => {
	const asked = watch(page);
	await boot(page);
	await openBytes(page, strToU8(STYLED), "statement.html");
	const sheet = page.getByTestId("page-scroll");
	await expect(sheet).toContainText("Your statement");
	await expect(sheet).not.toContainText("Only in the list of emails");
	// Its style is read, not used: the app's own bar is still there, the
	// cover is a line of text, and white words are dark on white paper.
	await expect(page.getByTestId("viewer-back")).toBeVisible();
	const look = (words: string) =>
		sheet.getByText(words, { exact: true }).evaluate((el) => {
			const style = getComputedStyle(el);
			return [style.position, style.textAlign, style.color];
		});
	expect((await look("Over everything"))[0]).toBe("static");
	expect((await look("1,234.50"))[1]).toBe("right");
	expect((await look("White words on a dark bar"))[2]).not.toBe(
		"rgb(255, 255, 255)",
	);
	await expect(page).not.toHaveTitle("owned");

	await sheet.getByText("To the end").click();
	await expect(sheet.getByText("The end", { exact: true })).toBeInViewport();
	await sheet.getByText("Pay", { exact: true }).click();
	await expect(page.getByTestId("link-address")).toHaveText(
		"https://example.com/pay",
	);
	await page.getByRole("button", { name: "Cancel" }).click();

	await page.getByTestId("page-find").click();
	await page.getByTestId("find-input").fill("1,234");
	await expect(page.getByText("1 of 1").first()).toBeVisible();
	await page.keyboard.press("Escape");

	// Whoever writes pages is one choice from the code, and back.
	await page.getByTestId("file-more").click();
	await page.getByTestId("text-source").click();
	await expect(page.getByTestId("text-scroll")).toContainText("@import");
	await page.getByTestId("file-more").click();
	await page.getByTestId("text-source").click();
	await expect(sheet).toContainText("Your statement");
	expect(asked).toEqual([]);
});

test("a download that is really a sign-in page says so", async ({ page }) => {
	await boot(page);
	const signIn = strToU8(
		"<!DOCTYPE html><html><body><h1>Sign in</h1></body></html>",
	);
	await openBytes(page, signIn, "invoice.pdf");
	await expect(page.getByTestId("page-note")).toHaveText(
		"This is a web page, not a PDF. The download probably needed you to sign in.",
	);
	await expect(page.getByTestId("page-scroll")).toContainText("Sign in");
	await page.getByTestId("viewer-back").click();
	// Many programs make "Word" files this way: nothing is wrong with one.
	await openBytes(page, signIn, "letter.doc");
	await expect(page.getByTestId("page-scroll")).toContainText("Sign in");
	await expect(page.getByTestId("page-note")).toHaveCount(0);
});

test("a ZIP lists its papers, and opens one over it", async ({ page }) => {
	await boot(page);
	await openBytes(
		page,
		zipSync(
			{
				"Lease.pdf": new Uint8Array(PDF),
				"Money/people.csv": new Uint8Array(readFileSync("fixtures/sample.csv")),
				"setup.exe": strToU8("MZ\0\0"),
			},
			// As it is, the PDF's own header is at the front of the ZIP.
			{ level: 0 },
		),
		"papers.zip",
	);
	const files = page.getByTestId("zip-file");
	await expect(files).toHaveCount(3);
	await expect(page.getByTestId("zip-folder")).toHaveText("Money");
	await expect(page.getByTestId("zip-search")).toHaveCount(0);
	await files.filter({ hasText: "people.csv" }).click();
	await expect(page.getByTestId("sheet-grid")).toContainText("Ravi");
	await page.getByTestId("viewer-back").click();
	await files.filter({ hasText: "setup.exe" }).click();
	const error = page.getByTestId("open-error");
	await expect(error).toContainText("Paperwren never runs programs");
	// No way is offered to get it out and run it.
	await expect(error.getByRole("button")).toHaveCount(1);
	await page.getByTestId("error-ok").click();
	await expect(files).toHaveCount(3);
});

test("a long ZIP can be searched", async ({ page }) => {
	await boot(page);
	await openBytes(
		page,
		zipSync(
			Object.fromEntries(
				Array.from({ length: 30 }, (_, i) => [
					`Year ${i % 3}/Letter ${i}.txt`,
					strToU8(`letter ${i}`),
				]),
			),
		),
		"letters.zip",
	);
	await page.getByTestId("zip-search").fill("letter 27");
	await expect(page.getByTestId("zip-file")).toHaveCount(1);
	await page.getByTestId("zip-file").click();
	await expect(page.getByTestId("text-scroll")).toContainText("letter 27");
});

test("an invitation is a card with its time and place", async ({ page }) => {
	await boot(page);
	await openBytes(
		page,
		mail(
			"BEGIN:VCALENDAR",
			"BEGIN:VEVENT",
			"DTSTART;TZID=Asia/Karachi:20260305T140000",
			"DTEND;TZID=Asia/Karachi:20260305T143000",
			"SUMMARY:Check-up",
			"LOCATION:Main Street 12",
			"ORGANIZER;CN=Dr. Khan:mailto:desk@example.com",
			"DESCRIPTION:Bring your card",
			"RRULE:FREQ=WEEKLY",
			"END:VEVENT",
			"END:VCALENDAR",
		),
		"visit.ics",
	);
	const card = page.getByTestId("calendar-event");
	await expect(card).toHaveCount(1);
	for (const words of [
		"Check-up",
		"March 5, 2026",
		"2:00",
		"Asia/Karachi",
		"Main Street 12",
		"Dr. Khan",
		"Bring your card",
		"Repeats",
	])
		await expect(card).toContainText(words);
});

test("a Pages document shows its preview and says what to ask for", async ({
	page,
}) => {
	await boot(page);
	const inside = { "Index/Document.iwa": strToU8("x") };
	await openBytes(
		page,
		zipSync({ ...inside, "preview.jpg": new Uint8Array(PICTURE) }),
		"letter.pages",
	);
	await expect(page.getByTestId("apple-preview")).toBeVisible();
	await expect(page.getByTestId("apple-note")).toContainText("ask for a PDF");
	await page.getByTestId("viewer-back").click();
	// An older one holds all its pages.
	await openBytes(
		page,
		zipSync({ ...inside, "QuickLook/Preview.pdf": new Uint8Array(PDF) }),
		"old.pages",
	);
	await page.getByTestId("apple-pdf").click();
	await expect(page.locator(".page canvas").first()).toBeVisible({
		timeout: 20_000,
	});
});
