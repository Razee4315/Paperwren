// @vitest-environment jsdom
import type { Note } from "@/lib/notes";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { noteToPdf, wrapText } from "./notePdf";

const pdf = vi.hoisted(() => ({
	create: vi.fn(),
	embed: vi.fn(),
	save: vi.fn(),
	addPage: vi.fn(),
	drawImage: vi.fn(),
}));
vi.mock("@cantoo/pdf-lib", () => ({ PDFDocument: { create: pdf.create } }));
vi.mock("@/lib/notes", () => ({ SKETCH_WIDTH: 1000 }));

function note(text = ""): Note {
	return {
		id: "n",
		createdAt: 1,
		updatedAt: 1,
		title: "",
		blocks: [{ id: "t", kind: "text", text }],
	};
}

describe("notes PDF pages", () => {
	const sheets: HTMLCanvasElement[] = [];
	const words: string[] = [];
	const stroke = vi.fn();
	beforeEach(() => {
		vi.clearAllMocks();
		sheets.length = words.length = 0;
		pdf.create.mockResolvedValue({
			addPage: pdf.addPage.mockReturnValue({ drawImage: pdf.drawImage }),
			embedPng: async () => ({ embed: pdf.embed }),
			save: pdf.save.mockResolvedValue(new Uint8Array([1])),
		});
		vi.stubGlobal("Path2D", class {});
		vi.spyOn(HTMLCanvasElement.prototype, "getContext").mockImplementation(
			function (this: HTMLCanvasElement) {
				expect(sheets.every((s) => !s.width && !s.height)).toBe(true);
				expect(pdf.embed).toHaveBeenCalledTimes(sheets.length);
				sheets.push(this);
				return {
					fillRect() {},
					fillText(text: string) {
						words.push(text);
					},
					measureText: (text: string) => ({ width: text.length * 15 }),
					save() {},
					beginPath() {},
					rect() {},
					clip() {},
					translate() {},
					scale() {},
					stroke,
					restore() {},
				} as unknown as CanvasRenderingContext2D;
			},
		);
		vi.spyOn(HTMLCanvasElement.prototype, "toBlob").mockImplementation(
			function (this: HTMLCanvasElement, done, type) {
				expect(type).toBe("image/png");
				expect([this.width, this.height]).toEqual([1240, 1754]);
				done({ arrayBuffer: async () => new ArrayBuffer(1) } as Blob);
			},
		);
	});
	afterEach(() => {
		vi.restoreAllMocks();
		vi.unstubAllGlobals();
	});

	it("embeds and releases each of fifty pages before the next canvas", async () => {
		const lines = Array.from({ length: 34 * 50 }, (_, i) => String(i));
		const pages: number[] = [];
		await noteToPdf(note(lines.join("\n")), { progress: (n) => pages.push(n) });
		expect(words).toEqual(lines);
		expect(pages).toEqual(Array.from({ length: 50 }, (_, i) => i + 1));
		expect(pdf.addPage).toHaveBeenCalledWith([595.28, 841.89]);
		expect(pdf.drawImage).toHaveBeenCalledTimes(50);
		expect(sheets.every((s) => !s.width && !s.height)).toBe(true);
		expect(pdf.save).toHaveBeenCalledTimes(1);
	});

	it("does not spread a dense stroke into a function call", async () => {
		const sketch = note();
		sketch.blocks = [
			{
				kind: "sketch",
				id: "s",
				height: 2000,
				strokes: [
					{
						points: Array<[number, number]>(180_000).fill([0.5, 1.7]),
						width: 5,
						color: "#123",
					},
				],
			},
		];
		await noteToPdf(sketch);
		expect(stroke).toHaveBeenCalledTimes(2);
		expect(pdf.embed).toHaveBeenCalledTimes(2);
	});

	it("cancels between pages without saving a partial copy", async () => {
		const controller = new AbortController();
		await expect(
			noteToPdf(note("line\n".repeat(100)), {
				signal: controller.signal,
				progress: () => controller.abort(),
			}),
		).rejects.toMatchObject({ name: "AbortError" });
		expect(sheets).toHaveLength(1);
		expect(sheets[0].width).toBe(0);
		expect(pdf.save).not.toHaveBeenCalled();
	});

	it("releases the canvas if encoding fails", async () => {
		vi.mocked(HTMLCanvasElement.prototype.toBlob).mockImplementationOnce(
			(done) => done(null),
		);
		await expect(noteToPdf(note("line"))).rejects.toThrow();
		expect(sheets[0].height).toBe(0);
		expect(pdf.save).not.toHaveBeenCalled();
	});

	it("releases a page whose context could not be initialized", async () => {
		vi.mocked(HTMLCanvasElement.prototype.getContext).mockImplementationOnce(
			function (this: HTMLCanvasElement) {
				sheets.push(this);
				throw new Error("out of memory");
			},
		);
		await expect(noteToPdf(note("line"))).rejects.toThrow("out of memory");
		expect(sheets[0].height).toBe(0);
		expect(sheets[0].width).toBe(0);
		expect(pdf.save).not.toHaveBeenCalled();
	});

	it("keeps spaces, paragraph breaks and unbroken text wrapping", () => {
		const measure = (s: string) => s.length;
		expect(wrapText("a b c", 4, measure)).toEqual(["a b", "c"]);
		expect(wrapText("", 4, measure)).toEqual([""]);
		expect(wrapText("你好世界", 2, measure)).toEqual(["你好", "世界"]);
	});
});
