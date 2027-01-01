// @vitest-environment jsdom
import { describe, expect, it } from "vitest";
import { type Attachment, allFiles, attachmentOf } from "./pdfNotes";

const file = (name: string, size: number, page?: number): Attachment => ({
	name,
	bytes: new Uint8Array(size),
	...(page ? { page } : {}),
});

describe("files in a PDF", () => {
	it("are named without the folder they came from", () => {
		const content = new Uint8Array(3);
		expect(
			attachmentOf({ filename: "C:\\work\\plan.pdf", content }, "k", 4),
		).toMatchObject({ name: "plan.pdf", page: 4 });
		expect(attachmentOf({ content }, "notes.txt")?.name).toBe("notes.txt");
	});

	it("are left out when the PDF names one it does not hold", () => {
		expect(attachmentOf(undefined)).toBeNull();
		expect(attachmentOf({ filename: "gone.txt" })).toBeNull();
		expect(
			attachmentOf({ filename: "empty.txt", content: new Uint8Array(0) }),
		).toBeNull();
	});

	it("are listed once, those of the whole document first", () => {
		const whole = [file("a.txt", 5)];
		const pinned = [file("a.txt", 5, 2), file("a.txt", 9, 3), file("b", 1, 1)];
		expect(
			allFiles(whole, pinned).map(({ name, page }) => [name, page]),
		).toEqual([
			["a.txt", undefined],
			["a.txt", 3],
			["b", 1],
		]);
	});
});
