import { fileURLToPath } from "node:url";
import { defineConfig } from "@playwright/test";
import browser from "../../playwright.config";

const server = browser.webServer;
if (!server || Array.isArray(server)) {
	throw new Error("Signing coverage requires the app preview server.");
}

// Keep the coverage instrumentation and screenshots out of timed shards.
export default defineConfig({
	...browser,
	webServer: {
		...server,
		cwd: fileURLToPath(new URL("../../", import.meta.url)),
	},
	testDir: ".",
	testMatch: "**/signing.pw.ts",
	outputDir: "../../signing-coverage",
	workers: 2,
	fullyParallel: true,
	retries: 0,
});
