import { defineConfig } from "@playwright/test";
import { fileURLToPath } from "node:url";

// Run separately against the static Astro build. The app has its own suite.
const base = (process.env.BASE_PATH || "/Paperwren").replace(/\/$/, "");
const baseURL = `http://127.0.0.1:4321${base}/`;
export default defineConfig({
	testDir: ".",
	use: { baseURL, browserName: "chromium" },
	webServer: {
		command: "npm run preview -- --host 127.0.0.1 --port 4321",
		cwd: fileURLToPath(new URL("../../website/", import.meta.url)),
		url: baseURL,
	},
});
