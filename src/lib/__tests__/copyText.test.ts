import { afterEach, describe, expect, it, vi } from "vitest";
import { copyWhenReady, plainLetters } from "../copyText";

describe("words copied from a PDF", () => {
	it("splits joined letters", () => {
		expect(plainLetters("ﬁnance o\ufb03ce \ufb02at \ufb00 \ufb04")).toBe(
			"finance office flat ff ffl",
		);
	});

	it("drops null characters and keeps line breaks", () => {
		expect(plainLetters("one\0 two\nthree\0")).toBe("one two\nthree");
	});

	it("leaves ordinary Arabic, Urdu and accented letters as they are", () => {
		const plain = "یہ معاہدہ ہے۔ العقد é ü ñ ß 中文 हिन्दी";
		expect(plainLetters(plain)).toBe(plain);
	});

	it("turns Arabic letter shapes into the letters themselves", () => {
		// Lam-alef, and two shapes of peh, as a font names them.
		expect(plainLetters("\ufefb")).toBe("\u0644\u0627");
		expect(plainLetters("\ufb56\ufb58")).toBe("\u067e\u067e");
		// Urdu's yeh, and its two forms of heh.
		expect(plainLetters("\ufbfe\ufba7\ufbaa")).toBe("\u06cc\u06c1\u06be");
	});
});

describe("a copy still being made", () => {
	afterEach(() => vi.unstubAllGlobals());

	it("asks the clipboard at once, and waits for the words", async () => {
		const write = vi.fn(async (items: Array<{ data: Promise<Blob> }>) => {
			await items[0].data;
		});
		vi.stubGlobal(
			"ClipboardItem",
			class {
				data: Promise<Blob>;
				constructor(items: Record<string, Promise<Blob>>) {
					this.data = items["text/plain"];
				}
			},
		);
		vi.stubGlobal("navigator", { clipboard: { write, writeText: vi.fn() } });
		let give: (text: string) => void = () => {};
		const done = copyWhenReady(
			new Promise<string>((resolve) => {
				give = resolve;
			}),
		);
		expect(write).toHaveBeenCalledTimes(1);
		give("all of it");
		await done;
		expect(navigator.clipboard.writeText).not.toHaveBeenCalled();
	});

	it("falls back to plain words, and fails when those fail", async () => {
		const writeText = vi.fn(async () => {});
		vi.stubGlobal("ClipboardItem", undefined);
		vi.stubGlobal("navigator", { clipboard: { writeText } });
		await copyWhenReady(Promise.resolve("words"));
		expect(writeText).toHaveBeenCalledWith("words");
		await expect(
			copyWhenReady(Promise.reject(new Error("stopped"))),
		).rejects.toThrow("stopped");
	});
});
