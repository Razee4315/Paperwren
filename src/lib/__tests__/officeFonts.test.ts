import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";

const css = readFileSync("src/styles/office-fonts.css", "utf8");
const faces = [...css.matchAll(/@font-face\s*{([^}]*)}/g)].map(([, body]) => ({
	family: /font-family:\s*"([^"]+)"/.exec(body)?.[1] ?? "",
	bold: /font-weight:\s*700/.test(body),
	italic: /font-style:\s*italic/.test(body),
	local: [...body.matchAll(/local\("([^"]+)"\)/g)].map((m) => m[1]),
}));

describe("fonts Office documents name", () => {
	it("asks for the installed face of the same weight and slant", () => {
		expect(faces.length).toBeGreaterThan(20);
		for (const { family, bold, italic, local } of faces) {
			expect(local.length, family).toBeGreaterThan(0);
			for (const name of local) {
				// local("Arial") in the bold rule drew all bold text plain.
				expect(/bold/i.test(name), `${name} in ${family}`).toBe(bold);
				expect(/italic|oblique/i.test(name), `${name} in ${family}`).toBe(
					italic,
				);
			}
		}
	});
});
