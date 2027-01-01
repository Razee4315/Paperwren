import { expect, it } from "vitest";
import { copyFailure } from "../copyFailure";
import { ToolError } from "../pdfTools";

const FOLDER = "Couldn't save a copy. Try another folder, or free some space.";

it("gives folder advice only when writing the file failed", () => {
	expect(copyFailure(new Error("os error 112"), true)).toBe(FOLDER);
	expect(copyFailure("os error 5", true)).toBe(FOLDER);
	for (const err of [
		new Error("anything"),
		new ToolError("corrupt"),
		new ToolError("flatten"),
		new ToolError("password"),
		"text",
		null,
	])
		expect(copyFailure(err)).not.toBe(FOLDER);
});

it("says what went wrong when that is known, and no more when it is not", () => {
	expect(copyFailure(new ToolError("corrupt"))).toBe(
		"This PDF is damaged, so it can't be copied as it is.",
	);
	expect(copyFailure(new ToolError("password"))).toMatch(/password is needed/);
	expect(copyFailure(new ToolError("flatten"))).toMatch(/flatten the form/);
	const unread = Object.assign(new Error(), { reason: "unread" });
	expect(copyFailure(Object.assign(unread, { file: "hat.heic" }))).toBe(
		"hat.heic couldn't be read",
	);
	expect(copyFailure(new TypeError("x is undefined"))).toBe(
		"Couldn't make the copy",
	);
	expect(copyFailure({ reason: "corrupt" })).toBe("Couldn't make the copy");
});
