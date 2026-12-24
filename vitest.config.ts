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
		// DOM tests opt in with // @vitest-environment jsdom.
		environment: "node",
		include: ["src/**/*.test.ts", "src/**/*.test.tsx"],
		globals: true,
	},
});
