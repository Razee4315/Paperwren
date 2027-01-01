import { describe, expect, it } from "vitest";
import { isBackupFile } from "../backupFile";

const file = (text: string) => new TextEncoder().encode(text).buffer;

describe("a backup opened as a document", () => {
	it("is known by how it starts", () => {
		expect(isBackupFile(file('{"kind":"paperwren-notes","version":3'))).toBe(
			true,
		);
		// Laid out again by another app.
		expect(isBackupFile(file('{\n  "kind": "paperwren-notes",\n'))).toBe(true);
	});
	it("is not any other file, or one that only names it", () => {
		expect(isBackupFile(file('{"kind":"other"}'))).toBe(false);
		expect(isBackupFile(file('["paperwren-notes"]'))).toBe(false);
		expect(isBackupFile(file(""))).toBe(false);
	});
});
