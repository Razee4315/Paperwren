// Uses the installed Store package from the inside, for smoke-test.ps1.
//   node drive.mjs use|again <folder for pictures> <file to save> <opened files...>
// Needs playwright-core in the folder named by PLAYWRIGHT_FROM.
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { existsSync, readFileSync, statSync } from "node:fs";
import { createRequire } from "node:module";
import path from "node:path";

const { chromium } = createRequire(
	path.join(process.env.PLAYWRIGHT_FROM, "package.json"),
)("playwright-core");
const [mode, shots, saved, ...names] = process.argv.slice(2);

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

/** Names the file in the Windows save window and saves. Through UI
 * Automation: it reaches the window whatever else has the focus. */
function acceptSaveWindow(file) {
	const script = `
		Add-Type -AssemblyName UIAutomationClient, UIAutomationTypes
		$A = [System.Windows.Automation.AutomationElement]; $T = [System.Windows.Automation.TreeScope]
		function By($property, $value) { New-Object System.Windows.Automation.PropertyCondition $property, $value }
		$owner = (Get-Process paperwren | Where-Object MainWindowHandle -ne 0 | Select-Object -First 1)
		foreach ($i in 1..60) {
			$app = $A::FromHandle($owner.MainWindowHandle)
			$dialog = $app.FindFirst($T::Children, (By $A::ClassNameProperty '#32770'))
			if (-not $dialog) { $dialog = $A::RootElement.FindFirst($T::Children, (By $A::ClassNameProperty '#32770')) }
			if ($dialog) { $name = $dialog.FindFirst($T::Descendants, (By $A::AutomationIdProperty '1001')) }
			if ($name) { break }
			Start-Sleep -Milliseconds 500
		}
		if (-not $name) { Write-Host 'no save window'; exit 1 }
		$name.GetCurrentPattern([System.Windows.Automation.ValuePattern]::Pattern).SetValue('${file}')
		Start-Sleep -Milliseconds 300
		$save = $dialog.FindFirst($T::Children, (By $A::AutomationIdProperty '1'))
		$save.GetCurrentPattern([System.Windows.Automation.InvokePattern]::Pattern).Invoke()`;
	const run = spawnSync(
		"powershell",
		["-NoProfile", "-STA", "-Command", script],
		{
			stdio: "inherit",
		},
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
	acceptSaveWindow(saved);
	await until(
		"the saved copy",
		() => existsSync(saved) && statSync(saved).size > 1000,
	);
	assert.equal(readFileSync(saved).subarray(0, 4).toString("latin1"), "%PDF");
	await page.waitForTimeout(1500);
	await shot("form-saved");
}

if (mode === "again") {
	// Recent files were kept in the package's own storage.
	await until("Home", () => page.getByTestId("home").isVisible());
	await until("recent files", () => page.getByTestId("recent").count());
	const home = await page.getByTestId("home").innerText();
	assert.ok(home.includes("form.pdf") || home.includes("form"), home);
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
