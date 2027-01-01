import { describe, expect, it } from "vitest";
import { releaseDate } from "../releaseDate";

const changelog = `# What's new

## 1.16.0

- Not out yet.

## 1.15.0
<!-- released: 2026-12-31 -->

- Out.
`;

describe("the day a version came out", () => {
	it("is read from under its own heading", () => {
		expect(releaseDate(changelog, "1.15.0")).toBe("2026-12-31");
		expect(releaseDate(changelog.replace(/\n/g, "\r\n"), "1.15.0")).toBe(
			"2026-12-31",
		);
	});
	it("is never another version's", () => {
		expect(releaseDate(changelog, "1.16.0")).toBe("");
		expect(releaseDate(changelog, "1.15")).toBe("");
		expect(releaseDate("", "1.15.0")).toBe("");
	});
});
