import path from "node:path";
import { fileURLToPath } from "node:url";
import { defineConfig } from "vitest/config";

const __dirname = path.dirname(fileURLToPath(import.meta.url));

export default defineConfig({
	oxc: { jsx: { runtime: "automatic" } },
	resolve: {
		alias: {
			"@": path.resolve(__dirname, "./src"),
		},
	},
	test: {
		// Only suites that need browser APIs opt in to jsdom.
		environment: "node",
		include: ["src/**/*.test.ts", "src/**/*.test.tsx"],
		globals: true,
	},
});
