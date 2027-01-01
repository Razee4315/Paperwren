// Uses the installed Store package from the inside, for smoke-test.ps1.
//   node drive.mjs use|again <folder for pictures> <opened files...>
// Needs playwright-core in the folder named by PLAYWRIGHT_FROM.
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { existsSync, readFileSync, statSync } from "node:fs";
import { createRequire } from "node:module";
import { homedir } from "node:os";
import path from "node:path";

const { chromium } = createRequire(
	path.join(process.env.PLAYWRIGHT_FROM, "package.json"),
)("playwright-core");
const [mode, shots, ...names] = process.argv.slice(2);
const copy = "form (filled in).pdf";

const connect = async () => {
	for (let attempt = 0; ; attempt++) {
		try {
			return await chromium.connectOverCDP("http://127.0.0.1:9222");
		} catch (error) {
			if (attempt === 30) throw error;
			await new Promise((done) => setTimeout(done, 500));
		}
	}
};
const browser = await connect();
const page = browser.contexts()[0].pages()[0];
page.setDefaultTimeout(30_000);
const shot = (name) =>
	page.screenshot({ path: path.join(shots, `${name}.png`) });
const until = async (what, check) => {
	for (let i = 0; i < 100; i++) {
		if (await check()) return;
		await page.waitForTimeout(200);
	}
	throw new Error(`waited too long: ${what}`);
};

/** Saves in the Windows save window, under the name the app offers. */
function acceptSaveWindow() {
	const run = spawnSync(
		"pwsh",
		[
			"-NoProfile",
			"-Command",
			`& '${path.join(import.meta.dirname, "answer-save.ps1")}' -ProcessId (Get-Process paperwren | Select-Object -First 1).Id; exit $LASTEXITCODE`,
		],
		{ stdio: "inherit" },
	);
	assert.equal(run.status, 0, "the save window was not answered");
}

if (mode === "use") {
	// Each file opened from outside is a tab, and shows its content.
	assert.equal(await page.getByTestId("tab").count(), names.length);
	for (const [i, name] of names.entries()) {
		await page.getByTestId("tab").nth(i).click();
		await page.waitForTimeout(2500);
		await shot(`opened-${name}`);
		const failed = await page.getByTestId("error-ok").count();
		assert.equal(failed, 0, `${name} did not open`);
	}

	// The form is the last tab: fill it in and save a copy.
	await page.getByTestId("pdf-sign").click();
	const editor = page.getByTestId("fill-sign");
	await editor.getByLabel("fullname").fill("Ayesha Khan");
	await editor.getByLabel("fullname").blur();
	await shot("form-filled");
	await page.getByTestId("fill-save").click();
	const ask = page.getByTestId("fill-save-go");
	await page.waitForTimeout(1500);
	if (await ask.isVisible()) await ask.click();
	acceptSaveWindow();
	// The folder is the one Windows offers: a real one, not the package's own.
	const folders = [
		"Documents/paperwren-test",
		"Documents",
		"Desktop",
		"Downloads",
	];
	const find = () =>
		folders
			.map((folder) => path.join(homedir(), folder, copy))
			.find((file) => existsSync(file) && statSync(file).size > 1000);
	await until("the saved copy", find);
	console.log(`Saved: ${find()}`);
	assert.equal(readFileSync(find()).subarray(0, 4).toString("latin1"), "%PDF");
	// The copy opens in a tab of its own.
	await until(
		"the copy's tab",
		async () => (await page.getByTestId("tab").count()) === names.length + 1,
	);
	await page.waitForTimeout(1500);
	await shot("form-saved");
}

if (mode === "again") {
	// Recent files were kept in the package's own storage.
	await until("Home", () => page.getByTestId("home").isVisible());
	await until("recent files", () => page.getByTestId("recent").count());
	const home = await page.getByTestId("home").innerText();
	assert.ok(home.includes("form (filled in)"), home);
	await shot("home-again");

	// The Store updates this edition: nothing in it asks GitHub.
	await page.getByTestId("open-settings").click();
	await page.getByTestId("section-privacy").click();
	await page.getByText("Paperwren never connects to the internet.").waitFor();
	assert.equal(await page.getByTestId("section-updates").count(), 0);
	await shot("settings-privacy");
}
await browser.close();
console.log(`${mode}: fine`);
