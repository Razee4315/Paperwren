// @vitest-environment node
import { readFileSync } from "node:fs";
import {
	PDFDict,
	PDFDocument,
	PDFName,
	PDFNumber,
	PDFRawStream,
	PDFString,
	PDFTextField,
	StandardFonts,
	degrees,
} from "@cantoo/pdf-lib";
import * as pdfjs from "pdfjs-dist/legacy/build/pdf.mjs";
import { describe, expect, it, vi } from "vitest";
import {
	addPageNumbers,
	addTextLayer,
	addWatermark,
	buildPdf,
	compressPdf,
	digitallySignedSliced,
	fillAndSign,
	imagesToPdf,
	organizePdf,
	pageCount,
	pagePoint,
	parsePages,
	pdfInfo,
	protect,
	splitPdf,
	standardText,
	unlock,
} from "../pdfTools";

pdfjs.GlobalWorkerOptions.workerSrc = new URL(
	"../../../node_modules/pdfjs-dist/legacy/build/pdf.worker.mjs",
	import.meta.url,
).toString();

/** A PDF of `n` pages, each saying its number; `turns` turns some. */
async function pages(n: number, turns: Record<number, number> = {}) {
	const doc = await PDFDocument.create();
	const font = await doc.embedFont(StandardFonts.Helvetica);
	for (let i = 0; i < n; i++) {
		const page = doc.addPage([600, 800]);
		page.drawText(`Page ${i + 1}`, { x: 50, y: 700, size: 24, font });
		if (turns[i]) page.setRotation(degrees(turns[i]));
	}
	return doc.save();
}

/** Each page's words and where they sit on it as shown (fractions from
 * the top left), as pdf.js, the app's own reader, lays them out. */
async function read(bytes: Uint8Array, password?: string) {
	const doc = await pdfjs.getDocument({
		data: bytes.slice(),
		password,
		isEvalSupported: false,
		verbosity: 0,
	}).promise;
	const out: Array<{
		rotate: number;
		words: Array<{ text: string; u: number; v: number }>;
	}> = [];
	for (let n = 1; n <= doc.numPages; n++) {
		const page = await doc.getPage(n);
		const view = page.getViewport({ scale: 1 });
		const text = await page.getTextContent();
		out.push({
			rotate: page.rotate,
			words: text.items
				.filter(
					(
						i,
					): i is (typeof text.items)[number] & {
						str: string;
						transform: number[];
					} => "str" in i && !!i.str.trim(),
				)
				.map((i) => {
					const [x, y] = view.convertToViewportPoint(
						i.transform[4],
						i.transform[5],
					);
					return { text: i.str, u: x / view.width, v: y / view.height };
				}),
		});
	}
	await doc.destroy();
	return out;
}

describe("where a mark lands", () => {
	const box = { x: 10, y: 20, width: 600, height: 800 };
	it("follows the page's own turn", () => {
		expect(pagePoint({ ...box, turn: 0 }, 0, 0)).toEqual([10, 820]);
		expect(pagePoint({ ...box, turn: 0 }, 1, 1)).toEqual([610, 20]);
		// Turned a quarter clockwise: the bottom left shows at the top left.
		expect(pagePoint({ ...box, turn: 90 }, 0, 0)).toEqual([10, 20]);
		expect(pagePoint({ ...box, turn: 90 }, 1, 0)).toEqual([10, 820]);
		expect(pagePoint({ ...box, turn: 180 }, 0, 0)).toEqual([610, 20]);
		expect(pagePoint({ ...box, turn: 270 }, 0, 0)).toEqual([610, 820]);
	});

	it("puts text where it was placed on every turn of the page", async () => {
		const source = await pages(4, { 1: 90, 2: 180, 3: 270 });
		const marks = [0, 1, 2, 3].map((page) => ({
			page,
			kind: "text" as const,
			text: `Signed ${page}`,
			color: "#1a3c8c",
			x: 0.2,
			y: 0.7,
			w: 0.3,
			h: 0.04,
		}));
		const out = await read(await fillAndSign(source, { marks }));
		for (const [i, page] of out.entries()) {
			const word = page.words.find((w) => w.text === `Signed ${i}`);
			expect(word, `page ${i + 1}`).toBeTruthy();
			// The baseline sits near the foot of the box, at its left.
			expect(word?.u).toBeCloseTo(0.2, 1);
			expect(word?.v).toBeGreaterThan(0.7);
			expect(word?.v).toBeLessThan(0.745);
		}
	});

	it("puts a picture that is on every page into the file once", async () => {
		const png = new Uint8Array(readFileSync("fixtures/sample.png"));
		const spot = { kind: "image" as const, x: 0.7, y: 0.9, w: 0.2, h: 0.05 };
		const images = async (
			marks: Parameters<typeof fillAndSign>[1]["marks"],
		) => {
			const bytes = await fillAndSign(await pages(4), { marks });
			const doc = await PDFDocument.load(bytes);
			return doc.context
				.enumerateIndirectObjects()
				.filter(
					([, object]) =>
						object instanceof PDFRawStream &&
						object.dict.get(PDFName.of("Subtype")) === PDFName.of("Image") &&
						!object.dict.has(PDFName.of("Matte")),
				).length;
		};
		const one = await images([{ ...spot, page: 0, png }]);
		expect(one).toBeGreaterThan(0);
		expect(
			await images([0, 1, 2, 3].map((page) => ({ ...spot, page, png }))),
		).toBe(one);
	});

	it("writes text in a handwriting face as real text, on the same line", async () => {
		const bytes = new Uint8Array(
			readFileSync(
				"node_modules/@fontsource/patrick-hand/files/patrick-hand-latin-400-normal.woff",
			),
		);
		const font = { name: "neat", bytes, ascent: 0.926, descent: 0.27 };
		const at = { page: 0, x: 0.2, y: 0.7, w: 0.3, h: 0.04 };
		const out = await fillAndSign(await pages(1), {
			marks: [
				{ ...at, kind: "text", text: "Ayesha Khan", color: "#1a3c8c", font },
				{
					...at,
					y: 0.5,
					kind: "text",
					text: "Approved",
					color: "#1a3c8c",
					font,
				},
			],
		});
		const [page] = await read(out);
		const word = page.words.find((w) => w.text === "Ayesha Khan");
		expect(word).toBeTruthy();
		expect(word?.u).toBeCloseTo(0.2, 1);
		expect(word?.v).toBeGreaterThan(0.7);
		expect(word?.v).toBeLessThan(0.745);
		expect(page.words.some((w) => w.text === "Approved")).toBe(true);
		// One subset of the face, named for it, embedded once.
		const doc = await PDFDocument.load(out);
		const names = doc.context
			.enumerateIndirectObjects()
			.map(([, o]) =>
				o instanceof PDFDict ? String(o.get(PDFName.of("BaseFont")) ?? "") : "",
			)
			.filter((n) => n.includes("PatrickHand"));
		expect(new Set(names).size).toBe(1);
		// Only the letters used: far smaller than the 17 KB file.
		expect(out.byteLength - (await pages(1)).byteLength).toBeLessThan(12_000);
	});
});

describe("filling a form", () => {
	async function form() {
		const doc = await PDFDocument.create();
		const page = doc.addPage([600, 800]);
		const f = doc.getForm();
		f.createTextField("name").addToPage(page, {
			x: 50,
			y: 700,
			width: 300,
			height: 24,
		});
		f.createCheckBox("agree").addToPage(page, {
			x: 50,
			y: 650,
			width: 16,
			height: 16,
		});
		const pick = f.createDropdown("colour");
		pick.addOptions(["Red", "Green"]);
		pick.addToPage(page, { x: 50, y: 600, width: 120, height: 24 });
		const radio = f.createRadioGroup("size");
		radio.addOptionToPage("S", page, { x: 50, y: 550, width: 16, height: 16 });
		radio.addOptionToPage("L", page, { x: 80, y: 550, width: 16, height: 16 });
		return doc.save();
	}

	it("only reports actual form entries when reviewing a page export", async () => {
		const blank = await PDFDocument.create();
		blank.addPage();
		blank.getForm();
		const empty = await pdfInfo(await blank.save(), undefined, true);
		expect(empty.hasForm).toBeUndefined();
		const filled = await form();
		expect((await pdfInfo(filled, undefined, true)).hasForm).toBe(true);
		expect((await pdfInfo(filled)).hasForm).toBeUndefined();
	});

	it("writes each kind of field", async () => {
		const out = await fillAndSign(await form(), {
			fields: [
				{ name: "name", value: "Ayesha Khan" },
				{ name: "agree", value: true },
				{ name: "colour", value: "Green" },
				{ name: "size", value: "L" },
			],
		});
		const f = (await PDFDocument.load(out)).getForm();
		expect(f.getTextField("name").getText()).toBe("Ayesha Khan");
		expect(f.getCheckBox("agree").isChecked()).toBe(true);
		expect(f.getDropdown("colour").getSelected()).toEqual(["Green"]);
		expect(f.getRadioGroup("size").getSelected()).toBe("L");
		// pdf.js reads the values back too.
		const doc = await pdfjs.getDocument({ data: out.slice(), verbosity: 0 })
			.promise;
		const values = (await doc.getFieldObjects()) as Record<
			string,
			Array<{ value?: unknown }>
		> | null;
		expect(values?.name?.find((o) => o.value)?.value).toBe("Ayesha Khan");
		await doc.destroy();
	});

	it("saves nothing, and says so, when a value cannot be written", async () => {
		const source = await form();
		for (const fields of [
			[{ name: "missing", value: "x" }],
			[{ name: "colour", value: "Purple" }],
			[{ name: "size", value: "M" }],
		])
			await expect(fillAndSign(source, { fields })).rejects.toMatchObject({
				reason: "fields",
				message: fields[0].name,
			});
	});

	it("distinguishes clearing optional choices from an unknown answer", async () => {
		const doc = await PDFDocument.load(await form());
		const fields = doc.getForm();
		fields.getDropdown("colour").select("Green");
		fields
			.getDropdown("colour")
			.acroField.dict.set(PDFName.of("I"), doc.context.obj([1]));
		const radio = fields.getRadioGroup("size");
		radio.enableOffToggling();
		radio.select("S");
		const clear = [
			{ name: "colour", value: null },
			{ name: "size", value: null },
		];
		const out = await fillAndSign(await doc.save(), { fields: clear });
		const saved = (await PDFDocument.load(out)).getForm();
		expect(saved.getDropdown("colour").getSelected()).toEqual([]);
		expect(
			saved.getDropdown("colour").acroField.dict.has(PDFName.of("I")),
		).toBe(false);
		expect(saved.getRadioGroup("size").getSelected()).toBeUndefined();
		radio.disableOffToggling();
		fields.getDropdown("colour").enableRequired();
		const locked = await doc.save();
		for (const field of clear)
			await expect(
				fillAndSign(locked, { fields: [field] }),
			).rejects.toMatchObject({
				reason: "fields",
				message: field.name,
			});
	});

	/** A check box as it was saved: its value, and the state of each box. */
	async function boxes(bytes: Uint8Array, name: string) {
		const { acroField } = (await PDFDocument.load(bytes))
			.getForm()
			.getCheckBox(name);
		return [
			acroField.getValue(),
			...acroField.getWidgets().map((w) => w.getAppearanceState()),
		].map((state) => state?.decodeText());
	}
	const questions = () =>
		new Uint8Array(readFileSync("fixtures/features/questions.pdf"));
	/** A name's bytes, as pdf.js hands a check box's on-state over. */
	const raw = (text: string) =>
		String.fromCharCode(...new TextEncoder().encode(text));

	it("ticks the box that was picked where Yes and No share a name", async () => {
		const save = async (name: string, value: string | null) =>
			boxes(
				await fillAndSign(questions(), { fields: [{ name, value }] }),
				name,
			);
		expect(await save("Allergies", "No")).toEqual(["No", "Off", "No"]);
		expect(await save("Allergies", "Yes")).toEqual(["Yes", "Yes", "Off"]);
		expect(await save("Smoker", "Yes")).toEqual(["Yes", "Yes", "Off"]);
		expect(await save("Smoker", null)).toEqual(["Off", "Off", "Off"]);
		// One question drawn twice is ticked in both places.
		expect(await save("Copy", "On")).toEqual(["On", "On", "On"]);
		expect(await save("Licence", raw("Да"))).toEqual([
			raw("Да"),
			raw("Да"),
			"Off",
		]);
		await expect(save("Allergies", "Maybe")).rejects.toMatchObject({
			reason: "fields",
			message: "Allergies",
		});
	});

	it("answers two fields of one name as the one question they are", async () => {
		const doc = await PDFDocument.load(await form());
		const fields = doc.getForm();
		fields.createCheckBox("no").addToPage(doc.getPage(0), { x: 90, y: 650 });
		const { dict } = fields.getCheckBox("no").acroField;
		dict.set(PDFName.of("T"), PDFString.of("agree"));
		const [widget] = fields.getCheckBox("agree").acroField.getWidgets();
		const drawn = widget.dict.lookup(PDFName.of("AP"), PDFDict);
		const normal = drawn.lookup(PDFName.of("N"), PDFDict);
		const on = normal.get(PDFName.of("Yes"));
		if (!on) throw new Error("No drawing of the tick");
		normal.delete(PDFName.of("Yes"));
		normal.set(PDFName.of("1"), on);
		const out = await fillAndSign(await doc.save(), {
			fields: [{ name: "agree", value: "Yes" }],
		});
		const saved = (await PDFDocument.load(out))
			.getForm()
			.getFields()
			.filter((field) => field.getName() === "agree")
			.map((field) => [
				field.acroField.dict.get(PDFName.of("V"))?.toString(),
				field.acroField.getWidgets()[0].getAppearanceState()?.toString(),
			]);
		expect(saved).toEqual([
			["/Yes", "/Off"],
			["/Yes", "/Yes"],
		]);
	});

	it("leaves a formatted box nobody touched as it is, and types plain text into one", async () => {
		const entry = async (bytes: Uint8Array) => {
			const field = (await PDFDocument.load(bytes))
				.getForm()
				.getTextField("Comments");
			return [field.isRichFormatted(), field.acroField.dict.toString()];
		};
		const before = await entry(questions());
		const fields = [{ name: "Price", value: "12" }];
		const copy = await fillAndSign(questions(), { fields });
		expect(await entry(copy)).toEqual(before);
		expect(
			(await PDFDocument.load(copy)).getForm().getTextField("Price").getText(),
		).toBe("12");
		const typed = await fillAndSign(questions(), {
			fields: [{ name: "Comments", value: "Ring twice" }],
		});
		const comments = (await PDFDocument.load(typed))
			.getForm()
			.getTextField("Comments");
		expect(comments.getText()).toBe("Ring twice");
		expect(comments.isRichFormatted()).toBe(false);
		// Empty, it is no reason not to flatten the rest either.
		const flat = await fillAndSign(questions(), { fields, flatten: true });
		expect((await PDFDocument.load(flat)).getForm().getFields()).toHaveLength(
			0,
		);
		expect((await read(flat))[0].words.map((w) => w.text)).toContain("12");
	});

	it("never drops formatted words it can't read from a flat copy", async () => {
		const doc = await PDFDocument.load(questions());
		const { dict } = doc.getForm().getTextField("Comments").acroField;
		dict.set(PDFName.of("RV"), PDFString.of("<body><p>Ring twice</p></body>"));
		const source = await doc.save({ updateFieldAppearances: false });
		const fields = [{ name: "Price", value: "12" }];
		await expect(
			fillAndSign(source, { fields, flatten: true }),
		).rejects.toMatchObject({ reason: "flatten" });
		const copy = await fillAndSign(source, { fields });
		expect(
			(await PDFDocument.load(copy))
				.getForm()
				.getTextField("Comments")
				.acroField.dict.has(PDFName.of("RV")),
		).toBe(true);
	});

	it("says a file whose page list is broken is damaged", async () => {
		const text = Buffer.from(questions()).toString("latin1");
		const broken = Uint8Array.from(
			Buffer.from(
				text.replace("/Type/Pages/Kids", "/Typ/Pages/Kids"),
				"latin1",
			),
		);
		await expect(
			fillAndSign(broken, { fields: [{ name: "Price", value: "12" }] }),
		).rejects.toMatchObject({ reason: "corrupt" });
	});

	it("selects the exact radio widget when two options have the same label", async () => {
		const doc = await PDFDocument.load(await form());
		const radio = doc.getForm().getRadioGroup("size").acroField;
		const second = radio.getOnValues()[1];
		radio.dict.set(
			PDFName.of("Opt"),
			doc.context.obj([PDFString.of("Same"), PDFString.of("Same")]),
		);
		const bytes = await fillAndSign(await doc.save(), {
			fields: [{ name: "size", value: second.decodeText() }],
		});
		const saved = (await PDFDocument.load(bytes))
			.getForm()
			.getRadioGroup("size");
		expect(saved.acroField.dict.get(PDFName.of("V"))?.toString()).toBe(
			second.toString(),
		);
	});

	it("writes the export value even when another option uses it as a display label", async () => {
		const doc = await PDFDocument.load(await form());
		doc
			.getForm()
			.getDropdown("colour")
			.acroField.dict.set(
				PDFName.of("Opt"),
				doc.context.obj([
					[PDFString.of("one"), PDFString.of("two")],
					[PDFString.of("two"), PDFString.of("Green")],
				]),
			);
		const bytes = await fillAndSign(await doc.save(), {
			fields: [{ name: "colour", value: "two" }],
		});
		const saved = (await PDFDocument.load(bytes)).getForm();
		expect(saved.getDropdown("colour").getSelected()).toEqual(["two"]);
	});

	it("refuses to flatten a blank option label as its export value", async () => {
		const doc = await PDFDocument.load(await form());
		doc
			.getForm()
			.getDropdown("colour")
			.acroField.dict.set(
				PDFName.of("Opt"),
				doc.context.obj([[PDFString.of("internal"), PDFString.of("")]]),
			);
		await expect(
			fillAndSign(await doc.save(), {
				fields: [{ name: "colour", value: "internal" }],
				flatten: true,
			}),
		).rejects.toMatchObject({ reason: "flatten" });
	});

	it("never falls back to editable fields when flattening was requested", async () => {
		const bytes = await form();
		const fields = [{ name: "name", value: "Ayesha" }];
		const fail = vi.spyOn(PDFTextField.prototype, "defaultUpdateAppearances");
		try {
			fail.mockImplementationOnce(() => {
				throw new Error("appearance failure");
			});
			await expect(
				fillAndSign(bytes, { fields, flatten: true }),
			).rejects.toMatchObject({
				reason: "flatten",
			});
			const retry = await fillAndSign(bytes, { fields, flatten: true });
			expect(
				(await PDFDocument.load(retry)).getForm().getFields(),
			).toHaveLength(0);
		} finally {
			fail.mockRestore();
		}
	});

	it("flattens on request, and keeps a script Helvetica lacks", async () => {
		const flat = await fillAndSign(await form(), {
			fields: [{ name: "name", value: "Ayesha" }],
			flatten: true,
		});
		expect((await PDFDocument.load(flat)).getForm().getFields()).toHaveLength(
			0,
		);
		expect((await read(flat))[0].words.map((w) => w.text)).toContain("Ayesha");

		const urdu = await fillAndSign(await form(), {
			fields: [{ name: "name", value: "عائشہ خان" }],
		});
		const f = (await PDFDocument.load(urdu)).getForm();
		expect(f.getTextField("name").getText()).toBe("عائشہ خان");
		expect(standardText("عائشہ")).toBe(false);
		// Made part of the page it is drawn, or not saved: never "????".
		await expect(
			fillAndSign(await form(), {
				fields: [{ name: "name", value: "عائشہ خان" }],
				flatten: true,
			}),
		).rejects.toMatchObject({ reason: "flatten" });
		const asked: string[] = [];
		const paint = async (text: string) => {
			asked.push(text);
			return new Uint8Array(readFileSync("fixtures/sample.png"));
		};
		const drawn = await fillAndSign(await form(), {
			fields: [{ name: "name", value: "عائشہ خان" }],
			paint,
		});
		const g = (await PDFDocument.load(drawn)).getForm();
		expect(g.getTextField("name").getText()).toBe("عائشہ خان");
		expect(
			g.getTextField("name").acroField.getWidgets()[0].getAppearances()?.normal,
		).toBeTruthy();
		const page = await fillAndSign(await form(), {
			fields: [{ name: "name", value: "عائشہ خان" }],
			flatten: true,
			paint,
		});
		expect((await PDFDocument.load(page)).getForm().getFields()).toHaveLength(
			0,
		);
		expect(asked).toEqual(["عائشہ خان", "عائشہ خان"]);
		expect(
			(await read(page))[0].words.map((w) => w.text).join(""),
		).not.toContain("?");
		expect(standardText("Zoë – café")).toBe(true);
	});
});

describe("pages", () => {
	it("merges, picks, reorders and turns", async () => {
		const a = await pages(3);
		const b = await pages(2);
		const merged = await buildPdf(
			[{ bytes: a }, { bytes: b }],
			[
				{ file: 0, page: 0 },
				{ file: 0, page: 1 },
				{ file: 0, page: 2 },
				{ file: 1, page: 0 },
				{ file: 1, page: 1 },
			],
		);
		expect(await pageCount(merged)).toBe(5);

		const picked = await buildPdf(
			[{ bytes: a }],
			[
				{ file: 0, page: 2, turn: 90 },
				{ file: 0, page: 0 },
				{ file: 0, page: 0 },
			],
		);
		const out = await read(picked);
		expect(out.map((p) => p.words[0]?.text)).toEqual([
			"Page 3",
			"Page 1",
			"Page 1",
		]);
		expect(out.map((p) => p.rotate)).toEqual([90, 0, 0]);
		await expect(buildPdf([{ bytes: a }], [])).rejects.toThrow();
	});

	it("reads page lists as people type them", () => {
		expect(parsePages("1-3, 5", 9)).toEqual([0, 1, 2, 4]);
		expect(parsePages("8-", 9)).toEqual([7, 8]);
		expect(parsePages("3-1", 9)).toEqual([2, 1, 0]);
		expect(parsePages("2 4", 9)).toEqual([1, 3]);
		expect(parsePages("2 - 3", 5)).toEqual([1, 2]);
		expect(parsePages("1\t  –\n 2\u00a0 , \t4", 5)).toEqual([0, 1, 3]);
		expect(parsePages("1-", Number.MAX_SAFE_INTEGER)).toBeNull();
		expect(parsePages("۳ – ٢، ٢ ؛ ۵", 5)).toEqual([2, 1, 1, 4]);
		expect(parsePages("- 2, 4 -", 5)).toEqual([0, 1, 3, 4]);
		for (const invalid of ["-", "–", "1,-,3", "2 -- 3", "3,", "1,,2"])
			expect(parsePages(invalid, 5)).toBeNull();
		expect(parsePages("0", 9)).toBeNull();
		expect(parsePages("10", 9)).toBeNull();
		expect(parsePages("a", 9)).toBeNull();
		expect(parsePages("", 9)).toBeNull();
		// Arabic-Indic and Persian digits, and the Arabic comma.
		expect(parsePages("٢-٣", 9)).toEqual([1, 2]);
		expect(parsePages("۲-۳", 9)).toEqual([1, 2]);
		expect(parsePages("١، ٣", 9)).toEqual([0, 2]);
		expect(parsePages("٩", 9)).toEqual([8]);
		expect(parsePages("١٠", 9)).toBeNull();
	});

	it("numbers pages, upright on a turned one, and marks them", async () => {
		const numbered = await read(
			await addPageNumbers(await pages(2, { 1: 90 }), {
				pattern: "Page {n} of {total}",
			}),
		);
		for (const [i, page] of numbered.entries()) {
			const label = page.words.find((w) => w.text === `Page ${i + 1} of 2`);
			expect(label, `page ${i + 1}`).toBeTruthy();
			expect(label?.v).toBeGreaterThan(0.9);
			expect(label?.u).toBeGreaterThan(0.35);
			expect(label?.u).toBeLessThan(0.55);
		}
		const marked = await read(
			await addWatermark(await pages(1), { text: "DRAFT" }),
		);
		expect(marked[0].words.map((w) => w.text)).toContain("DRAFT");
		await expect(
			addWatermark(await pages(1), { text: "مسودہ" }),
		).rejects.toThrow();
	});

	it("starts numbers where asked, skips a cover, and goes in any corner", async () => {
		const out = await read(
			await addPageNumbers(await pages(3, { 2: 90 }), {
				first: 5,
				skipFirst: true,
				spot: "top-left",
				size: 14,
				pattern: "{n} of {total}",
			}),
		);
		// The cover keeps no number, and the count goes on from it.
		expect(out[0].words.some((w) => w.text.includes(" of "))).toBe(false);
		for (const [i, page] of out.slice(1).entries()) {
			const label = page.words.find((w) => w.text === `${6 + i} of 7`);
			expect(label, `page ${i + 2}`).toBeTruthy();
			expect(label?.u).toBeLessThan(0.15);
			expect(label?.v).toBeLessThan(0.1);
		}
	});

	it("repeats a watermark over a turned page with an offset box", async () => {
		const doc = await PDFDocument.create();
		for (let i = 0; i < 2; i++) {
			const page = doc.addPage([600, 800]);
			page.setCropBox(50, 60, 500, 700);
			page.setRotation(degrees(90));
		}
		const out = await read(
			await addWatermark(await doc.save(), {
				text: "COPY",
				tiled: true,
				size: "small",
				slant: false,
				color: "#5f6368",
				pages: [0],
			}),
		);
		const shown = out[0].words.filter(
			(w) =>
				w.text.includes("COPY") && w.u >= 0 && w.u <= 1 && w.v >= 0 && w.v <= 1,
		);
		expect(shown.length).toBeGreaterThan(6);
		// Some in every quarter of the page as shown.
		for (const [left, top] of [
			[true, true],
			[false, true],
			[true, false],
			[false, false],
		])
			expect(shown.some((w) => w.u < 0.5 === left && w.v < 0.5 === top)).toBe(
				true,
			);
		// Only the pages named.
		expect(out[1].words.some((w) => w.text.includes("COPY"))).toBe(false);
	});

	it("removes camera details and places all eight JPEG orientations", async () => {
		const original = fixture("photo.jpg");
		const rotations = Array.from({ length: 8 }, (_, index) => {
			const tag = Buffer.alloc(36);
			tag.set([0xff, 0xe1, 0, 34]);
			tag.write("Exif\0\0MM\0*", 4, "latin1");
			tag.writeUInt32BE(8, 14);
			tag.writeUInt16BE(1, 18);
			tag.writeUInt16BE(0x0112, 20);
			tag.writeUInt16BE(3, 22);
			tag.writeUInt32BE(1, 24);
			tag.writeUInt16BE(index + 1, 28);
			const bytes = new Uint8Array(
				Buffer.concat([
					original.subarray(0, 2),
					// Fill bytes before APP1 may not hide the orientation.
					Buffer.from(index === 5 ? [0xff] : []),
					tag,
					original.subarray(2),
				]),
			);
			return { type: "jpg" as const, bytes };
		});
		const pdf = await imagesToPdf(rotations);
		const contents = Buffer.from(pdf).toString("latin1");
		expect(contents).not.toMatch(/Canon|Exif|2024:05/);
		const reader = await pdfjs.getDocument({ data: pdf.slice(), verbosity: 0 })
			.promise;
		try {
			const first = (await reader.getPage(1)).getViewport({ scale: 1 });
			for (let i = 0; i < 8; i++) {
				const page = await reader.getPage(i + 1);
				const shown = page.getViewport({ scale: 1 });
				expect(shown.width).toBe(i < 4 ? first.width : first.height);
				expect(shown.height).toBe(i < 4 ? first.height : first.width);
				const ops = await page.getOperatorList();
				const matrix = ops.argsArray[
					ops.fnArray.indexOf(pdfjs.OPS.transform)
				] as number[];
				const [a, b, c, d] = matrix;
				expect(a * d - b * c < 0).toBe([2, 4, 5, 7].includes(i + 1));
			}
		} finally {
			await reader.destroy();
		}
	});

	it("places PNG pixels upright without retaining their EXIF data", async () => {
		const { crc32 } = await import("../clean/pictures");
		const original = readFileSync("fixtures/sample.png");
		const chunk = Buffer.alloc(12 + 26 + 10);
		chunk.writeUInt32BE(chunk.length - 12, 0);
		chunk.write("eXIfMM\0*", 4, "latin1");
		chunk.writeUInt32BE(8, 12);
		chunk.writeUInt16BE(1, 16);
		chunk.writeUInt16BE(0x0112, 18);
		chunk.writeUInt16BE(3, 20);
		chunk.writeUInt32BE(1, 22);
		chunk.writeUInt16BE(6, 26);
		chunk.write("GPSprivate", 34);
		chunk.writeUInt32BE(crc32(chunk.subarray(4, -4)), chunk.length - 4);
		const bytes = new Uint8Array(
			Buffer.concat([original.subarray(0, 33), chunk, original.subarray(33)]),
		);
		const out = await imagesToPdf([{ bytes, type: "png" }]);
		const page = (await PDFDocument.load(out)).getPage(0);
		expect(page.getWidth()).toBe(original.readUInt32BE(20) * 0.75);
		expect(page.getHeight()).toBe(original.readUInt32BE(16) * 0.75);
		expect(Buffer.from(out).toString("latin1")).not.toContain("GPSprivate");
	});

	it("preserves JPEG calibration and compressed pixels without the camera tags", async () => {
		const original = fixture("photo.jpg");
		const profile = Buffer.from("ICC_PROFILE\0\x01\x01profile!", "latin1");
		const tagged = new Uint8Array(
			Buffer.concat([
				original.subarray(0, 2),
				Buffer.from([0xff, 0xe2, 0, profile.length + 2]),
				profile,
				original.subarray(2),
			]),
		);
		const copy = await imagesToPdf([{ type: "jpg", bytes: tagged }]);
		const doc = await PDFDocument.load(copy);
		const images = doc
			.getPage(0)
			.node.Resources()
			?.lookup(PDFName.of("XObject"), PDFDict);
		const object = images?.entries()[0][1];
		if (!object) throw new Error("missing image");
		const image = doc.context.lookup(object) as PDFRawStream;
		const extracted = Buffer.from(image.getContents());
		expect(extracted.includes(profile)).toBe(true);
		expect(extracted.toString("latin1")).not.toMatch(/Exif|Canon|2024:05/);
		const entropy = (b: Buffer) =>
			b.subarray(b.indexOf(Buffer.from([0xff, 0xda])));
		expect(entropy(extracted)).toEqual(entropy(Buffer.from(original)));
	});

	it("turns pictures into pages", async () => {
		const png = new Uint8Array(readFileSync("fixtures/sample.png"));
		const fit = await PDFDocument.load(
			await imagesToPdf([{ bytes: png, type: "png" }]),
		);
		expect(fit.getPageCount()).toBe(1);
		const a4 = await PDFDocument.load(
			await imagesToPdf(
				[
					{ bytes: png, type: "png" },
					{ bytes: png, type: "png" },
				],
				"a4",
			),
		);
		expect(a4.getPageCount()).toBe(2);
		const { width, height } = a4.getPage(0).getSize();
		expect(Math.round(Math.min(width, height))).toBe(595);
		const lying = await PDFDocument.load(
			await imagesToPdf([{ bytes: png, type: "png" }], "a5", {
				turn: "landscape",
				margin: 0,
			}),
		);
		const size = lying.getPage(0).getSize();
		expect(Math.round(size.width)).toBe(595);
		expect(Math.round(size.height)).toBe(420);
	});
});

/** What pdf.js, the app's own reader, finds in a PDF besides its
 * pages: the form's fields, the bookmarks (with the 0-based page each
 * goes to), the attached files and the page labels. */
async function extras(bytes: Uint8Array) {
	const doc = await pdfjs.getDocument({ data: bytes.slice(), verbosity: 0 })
		.promise;
	const pageOf = async (dest: unknown): Promise<number | null> => {
		const explicit =
			typeof dest === "string" ? await doc.getDestination(dest) : dest;
		if (!Array.isArray(explicit) || !explicit[0]) return null;
		return doc.getPageIndex(explicit[0]);
	};
	const outline: Array<[string, number | null]> = [];
	for (const item of (await doc.getOutline()) ?? [])
		outline.push([item.title, await pageOf(item.dest)]);
	const fields = Object.keys(
		((await doc.getFieldObjects()) as Record<string, unknown> | null) ?? {},
	).sort();
	const attachments = Object.values(
		((await doc.getAttachments()) as Record<
			string,
			{ filename: string }
		> | null) ?? {},
	).map((a) => a.filename);
	const labels = await doc.getPageLabels();
	const pages = doc.numPages;
	await doc.destroy();
	return { pages, fields, outline, attachments, labels };
}

const fixture = (name: string) =>
	new Uint8Array(readFileSync(`fixtures/features/${name}`));

const FORM_FIELDS = ["agree", "fullname", "plan", "signature", "size"];

describe("what a copy keeps", () => {
	it("organizing keeps the form, the bookmarks and attached files", async () => {
		// form.pdf: the fields are on page 1; page 2 is on its side.
		const form = await organizePdf({ bytes: fixture("form.pdf") }, [
			{ page: 1 },
			{ page: 0, turn: 90 },
		]);
		expect((await extras(form)).fields).toEqual(FORM_FIELDS);
		expect((await read(form)).map((p) => p.rotate)).toEqual([90, 90]);
		// And they can be filled in on the copy.
		const filled = await fillAndSign(form, {
			fields: [
				{ name: "fullname", value: "Ayesha Khan" },
				{ name: "plan", value: "Yearly" },
			],
		});
		const f = (await PDFDocument.load(filled)).getForm();
		expect(f.getTextField("fullname").getText()).toBe("Ayesha Khan");
		expect(f.getDropdown("plan").getSelected()).toEqual(["Yearly"]);

		// pictures.pdf: three chapters, a bookmark each. The first page
		// goes, and so does its bookmark.
		const pictures = await organizePdf({ bytes: fixture("pictures.pdf") }, [
			{ page: 2 },
			{ page: 1 },
		]);
		expect((await extras(pictures)).outline).toEqual([
			["Chapter two", 1],
			["Chapter three", 0],
		]);

		// extras.pdf carries a file.
		const attached = await organizePdf({ bytes: fixture("extras.pdf") }, [
			{ page: 1 },
		]);
		expect((await extras(attached)).attachments).toEqual(["notes.txt"]);
	});

	it("merging keeps each file's fields apart, its bookmarks and its files", async () => {
		const sources = ["form.pdf", "form.pdf", "pictures.pdf", "extras.pdf"].map(
			(name) => ({ bytes: fixture(name) }),
		);
		const picks = [2, 2, 3, 2].flatMap((n, file) =>
			Array.from({ length: n }, (_, page) => ({ file, page })),
		);
		const merged = await buildPdf(sources, picks);
		const seen = await extras(merged);
		expect(seen.pages).toBe(9);
		// The second form's fields are renamed, so they fill in apart.
		expect(seen.fields).toEqual(
			[...FORM_FIELDS, ...FORM_FIELDS.map((n) => `${n}_2`)].sort(),
		);
		expect(seen.outline).toEqual([
			["Chapter one", 4],
			["Chapter two", 5],
			["Chapter three", 6],
		]);
		expect(seen.attachments).toEqual(["notes.txt"]);
		const filled = await fillAndSign(merged, {
			fields: [{ name: "fullname_2", value: "Second" }],
		});
		const f = (await PDFDocument.load(filled)).getForm();
		expect(f.getTextField("fullname").getText() ?? "").toBe("");
		expect(f.getTextField("fullname_2").getText()).toBe("Second");
	});

	it("respects the attachment choice in every member and preserves labels", async () => {
		const doc = await PDFDocument.load(fixture("extras.pdf"));
		doc.catalog.set(
			PDFName.of("PageLabels"),
			doc.context.obj({ Nums: [0, { S: "r" }] }),
		);
		const source = { bytes: await doc.save() };
		expect((await pdfInfo(source.bytes, undefined, true)).attachments).toBe(1);
		for (const includeAttachments of [false, true]) {
			const options = { includeAttachments };
			const selected = await buildPdf(
				[source],
				[{ file: 0, page: 1 }],
				options,
			);
			const parts = await splitPdf(source, [1, 0, 1], options);
			for (const bytes of [selected, ...parts.map((part) => part.bytes)]) {
				const data = await extras(bytes);
				expect(data.attachments).toEqual(
					includeAttachments ? ["notes.txt"] : [],
				);
				expect(data.labels).toHaveLength(1);
				if (!includeAttachments)
					expect(Buffer.from(bytes).toString("latin1")).not.toContain(
						"/EmbeddedFile",
					);
			}
		}
	});

	it("also omits associated files and page attachments outside the name tree", async () => {
		const doc = await PDFDocument.create();
		const page = doc.addPage();
		const ctx = doc.context;
		const stream = ctx.register(
			ctx.stream("private", { Type: "EmbeddedFile" }),
		);
		const spec = ctx.register(
			ctx.obj({
				Type: "Filespec",
				F: PDFString.of("detail.txt"),
				EF: { F: stream },
			}),
		);
		doc.catalog.set(PDFName.of("AF"), ctx.obj([spec]));
		page.node.addAnnot(
			ctx.register(
				ctx.obj({
					Type: "Annot",
					Subtype: "FileAttachment",
					Rect: [0, 0, 20, 20],
					FS: spec,
				}),
			),
		);
		const source = { bytes: await doc.save() };
		expect((await pdfInfo(source.bytes, undefined, true)).attachments).toBe(1);
		for (const includeAttachments of [false, true]) {
			const [part] = await splitPdf(source, [0], { includeAttachments });
			const result = await pdfInfo(part.bytes, undefined, true);
			expect(result.attachments).toBe(includeAttachments ? 1 : 0);
			const saved = await PDFDocument.load(part.bytes);
			expect(saved.catalog.has(PDFName.of("AF"))).toBe(includeAttachments);
			const embedded = saved.context
				.enumerateIndirectObjects()
				.some(
					([, value]) =>
						value instanceof PDFRawStream &&
						value.dict.get(PDFName.of("Type")) === PDFName.of("EmbeddedFile"),
				);
			expect(embedded).toBe(includeAttachments);
		}
	});

	it("honours the attachment choice for links to pins on omitted pages", async () => {
		const doc = await PDFDocument.create();
		const first = doc.addPage();
		const other = doc.addPage();
		const ctx = doc.context;
		const payload = ctx.register(ctx.stream("extra", { Type: "EmbeddedFile" }));
		const spec = ctx.register(
			ctx.obj({
				Type: "Filespec",
				F: PDFString.of("pin.txt"),
				EF: { F: payload },
			}),
		);
		other.node.addAnnot(
			ctx.register(
				ctx.obj({
					Type: "Annot",
					Subtype: "FileAttachment",
					Rect: [0, 0, 20, 20],
					FS: spec,
				}),
			),
		);
		first.node.addAnnot(
			ctx.register(
				ctx.obj({
					Type: "Annot",
					Subtype: "Link",
					Rect: [20, 20, 60, 60],
					A: {
						S: "GoToE",
						T: { R: "C", N: PDFString.of("pin.txt") },
						D: [0, "Fit"],
					},
				}),
			),
		);
		const source = { bytes: await doc.save() };
		const pick = [{ file: 0, page: 0 }];
		const omitted = await PDFDocument.load(await buildPdf([source], pick));
		expect(omitted.getPage(0).node.Annots()?.size() ?? 0).toBe(0);
		const include = { includeAttachments: true };
		const selected = await buildPdf([source], pick, include);
		const parts = await splitPdf(source, [0, 1], include);
		for (const bytes of [selected, ...parts.map((p) => p.bytes)])
			expect((await extras(bytes)).attachments).toEqual(["pin.txt"]);
		await expect(splitPdf(source, [0, 2])).rejects.toThrow();
		await expect(
			buildPdf([source], [...pick, { file: 0, page: 2 }]),
		).rejects.toThrow();
	});

	it("extracting and splitting keep what belongs to the pages taken", async () => {
		const picked = await buildPdf(
			[{ bytes: fixture("pictures.pdf") }],
			[
				{ file: 0, page: 2 },
				{ file: 0, page: 0 },
			],
		);
		expect((await extras(picked)).outline).toEqual([
			["Chapter one", 1],
			["Chapter three", 0],
		]);
		const parts = await splitPdf({ bytes: fixture("form.pdf") }, [0, 1]);
		expect(parts.map((p) => p.page)).toEqual([0, 1]);
		expect((await extras(parts[0].bytes)).fields).toEqual(FORM_FIELDS);
		expect((await extras(parts[1].bytes)).fields).toEqual([]);
		// The same page twice: two sets of fields, filled in apart.
		const twice = await buildPdf(
			[{ bytes: fixture("form.pdf") }],
			[
				{ file: 0, page: 0 },
				{ file: 0, page: 0 },
			],
		);
		expect((await extras(twice)).fields).toContain("fullname_2");
	});

	it("page labels and named destinations follow their pages", async () => {
		const doc = await PDFDocument.load(await pages(4));
		const refs = doc.getPages().map((p) => p.ref);
		const ctx = doc.context;
		doc.catalog.set(
			PDFName.of("PageLabels"),
			ctx.obj({ Nums: [0, { S: "r" }, 2, { S: "D", St: 5 }] }),
		);
		doc.catalog.set(
			PDFName.of("Names"),
			ctx.obj({
				Dests: {
					Names: [
						PDFString.of("first"),
						[refs[0], "Fit"],
						PDFString.of("last"),
						[refs[3], "Fit"],
					],
				},
			}),
		);
		const source = await doc.save();
		const organized = await organizePdf({ bytes: source }, [
			{ page: 3 },
			{ page: 1 },
			{ page: 2 },
		]);
		expect((await extras(organized)).labels).toEqual(["6", "ii", "5"]);
		const check = await pdfjs.getDocument({
			data: organized.slice(),
			verbosity: 0,
		}).promise;
		const dests = await check.getDestinations();
		expect(Object.keys(dests)).toEqual(["last"]);
		expect(await check.getPageIndex(dests.last[0])).toBe(0);
		await check.destroy();
		const extracted = await buildPdf(
			[{ bytes: source }],
			[
				{ file: 0, page: 2 },
				{ file: 0, page: 0 },
			],
		);
		expect((await extras(extracted)).labels).toEqual(["5", "i"]);
	});

	it("fills in a copy whose fields an older version left out of the form", async () => {
		const src = await PDFDocument.load(fixture("form.pdf"));
		const old = await PDFDocument.create();
		for (const page of await old.copyPages(src, [1, 0])) old.addPage(page);
		const bare = await old.save();
		expect(old.getForm().getFields()).toHaveLength(0);
		const filled = await fillAndSign(bare, {
			fields: [
				{ name: "fullname", value: "Typed after organizing" },
				{ name: "size", value: "L" },
			],
		});
		const f = (await PDFDocument.load(filled)).getForm();
		expect(f.getTextField("fullname").getText()).toBe("Typed after organizing");
		expect(f.getRadioGroup("size").getSelected()).toBe("L");
	});

	it("leaves out what only the pages taken out used", async () => {
		const many = await pages(30);
		const one = await organizePdf({ bytes: many }, [{ page: 4 }]);
		expect(await pageCount(one)).toBe(1);
		expect(one.length).toBeLessThan(many.length / 4);
		expect((await read(one))[0].words[0]?.text).toBe("Page 5");
	});
});

describe("passwords", () => {
	it("locks a copy, and opens it again with the password", async () => {
		const locked = await protect(await pages(2), "wren-42");
		await expect(read(locked)).rejects.toThrow();
		expect((await read(locked, "wren-42")).length).toBe(2);
		const open = await unlock(locked, "wren-42");
		expect((await read(open)).map((p) => p.words[0]?.text)).toEqual([
			"Page 1",
			"Page 2",
		]);
		await expect(unlock(locked, "nope")).rejects.toThrow();
	});

	it("asks readers not to print, and still opens with the password", async () => {
		const locked = await protect(await pages(1), "wren-42", {
			allow: { printing: false },
		});
		const doc = await pdfjs.getDocument({
			data: locked.slice(),
			password: "wren-42",
			verbosity: 0,
		}).promise;
		const allowed = (await doc.getPermissions()) ?? [];
		expect(allowed).not.toContain(pdfjs.PermissionFlag.PRINT);
		expect(allowed).toContain(pdfjs.PermissionFlag.COPY);
		expect(allowed).toContain(pdfjs.PermissionFlag.COPY_FOR_ACCESSIBILITY);
		await doc.destroy();
	});
});

describe("compressPdf", () => {
	/** A PDF holding one picture, stored the way `store` says. */
	async function withPicture(
		size: number,
		dict: Record<string, unknown>,
		bytes: Uint8Array,
	) {
		const doc = await PDFDocument.create();
		doc.addPage([100, 100]);
		const ref = doc.context.register(
			doc.context.stream(bytes, {
				Type: "XObject",
				Subtype: "Image",
				Width: size,
				Height: size,
				BitsPerComponent: 8,
				ColorSpace: "DeviceRGB",
				...dict,
			} as never),
		);
		return { bytes: await doc.save(), ref };
	}

	const shrink = async () => ({
		bytes: new Uint8Array(50).fill(7),
		width: 10,
		height: 10,
	});

	it("stores a JPEG again when that saves something", async () => {
		const jpeg = new Uint8Array(5000).fill(1);
		const { bytes, ref } = await withPicture(
			100,
			{ Filter: "DCTDecode" },
			jpeg,
		);
		const seen: boolean[] = [];
		const out = await compressPdf(bytes, async (picture) => {
			seen.push(picture.raw);
			expect(picture.bytes).toEqual(jpeg);
			return shrink();
		});
		expect(seen).toEqual([false]);
		expect(out.length).toBeLessThan(bytes.length);
		const doc = await PDFDocument.load(out);
		const image = doc.context.lookup(ref) as PDFRawStream;
		expect(image.dict.lookup(PDFName.of("Width"))).toEqual(PDFNumber.of(10));
		expect(image.dict.get(PDFName.of("Filter"))).toBe(PDFName.of("DCTDecode"));
	});

	it("reads a JPEG wrapped in another filter", async () => {
		// "Hell" in ASCII85: what reaches the recoder is what it wrapped.
		const wrapped = new TextEncoder().encode("87cUR~>");
		const { bytes } = await withPicture(
			100,
			{ Filter: ["ASCII85Decode", "DCTDecode"] },
			wrapped,
		);
		const seen: string[] = [];
		await compressPdf(bytes, async (picture) => {
			seen.push(new TextDecoder().decode(picture.bytes));
			return null;
		});
		expect(seen).toEqual(["Hell"]);
	});

	it("keeps a picture when the new one is hardly smaller", async () => {
		const jpeg = new Uint8Array(100).fill(1);
		const { bytes, ref } = await withPicture(
			100,
			{ Filter: "DCTDecode" },
			jpeg,
		);
		const out = await compressPdf(bytes, async () => ({
			bytes: new Uint8Array(95),
			width: 10,
			height: 10,
		}));
		const doc = await PDFDocument.load(out);
		const image = doc.context.lookup(ref) as PDFRawStream;
		expect(image.dict.lookup(PDFName.of("Width"))).toEqual(PDFNumber.of(100));
	});

	it("leaves alone what a JPEG would change", async () => {
		const jpeg = new Uint8Array(5000).fill(1);
		const cases: Array<Record<string, unknown>> = [
			{ Filter: "DCTDecode", ColorSpace: "DeviceCMYK" },
			{ Filter: "DCTDecode", ImageMask: true },
			{ Filter: "DCTDecode", Decode: [1, 0, 1, 0, 1, 0] },
			{ Filter: "DCTDecode", Mask: [0, 0, 0, 0, 0, 0] },
			{ Filter: "JBIG2Decode" },
		];
		for (const dict of cases) {
			const { bytes } = await withPicture(100, dict, jpeg);
			const seen: unknown[] = [];
			await compressPdf(bytes, async (picture) => {
				seen.push(picture);
				return null;
			});
			expect(seen).toEqual([]);
		}
	});
});

describe("addTextLayer", () => {
	const word = (text: string, x: number, y: number, rtl = false) => ({
		text,
		x,
		y,
		w: 0.2,
		h: 0.02,
		rtl,
	});
	const blank = async (turn = 0) => {
		const doc = await PDFDocument.create();
		const page = doc.addPage([600, 800]);
		if (turn) page.setRotation(degrees(turn));
		return doc.save();
	};

	it("lays words where they were read, for pdf.js to find", async () => {
		const out = await addTextLayer(await blank(), [
			{ page: 0, words: [word("Hello", 0.1, 0.2), word("world", 0.35, 0.2)] },
		]);
		const [{ words }] = await read(out);
		expect(words.map((w) => w.text.trim())).toEqual(["Hello", "world"]);
		expect(words[0].u).toBeCloseTo(0.1, 2);
		expect(words[0].v).toBeCloseTo(0.22, 1);
	});

	it("reads right-to-left words back in their own order", async () => {
		const text = "کتاب";
		const out = await addTextLayer(await blank(), [
			{ page: 0, words: [word(text, 0.5, 0.2, true)] },
		]);
		const [{ words }] = await read(out);
		expect(words[0].text.trim()).toBe(text);
	});

	it("reads Chinese and Hindi back", async () => {
		const out = await addTextLayer(await blank(), [
			{ page: 0, words: [word("委员会", 0.1, 0.2), word("परिषद", 0.4, 0.2)] },
		]);
		const [{ words }] = await read(out);
		expect(words.map((w) => w.text.trim())).toEqual(["委员会", "परिषद"]);
	});

	it("keeps a real space between words", async () => {
		const out = await addTextLayer(await blank(), [
			{ page: 0, words: [word("परिषद", 0.1, 0.2), word("की", 0.31, 0.2)] },
		]);
		const [{ words }] = await read(out);
		expect(words.map((w) => w.text).join("")).toBe("परिषद की");
	});

	it("puts no space inside a Chinese word", async () => {
		const out = await addTextLayer(await blank(), [
			{ page: 0, words: [word("图", 0.1, 0.2), word("书馆", 0.12, 0.2)] },
		]);
		const [{ words }] = await read(out);
		expect(words.map((w) => w.text).join("")).toBe("图书馆");
	});

	it("follows a page the file turns", async () => {
		const out = await addTextLayer(await blank(90), [
			{ page: 0, words: [word("Turned", 0.1, 0.2)] },
		]);
		const [{ rotate, words }] = await read(out);
		expect(rotate).toBe(90);
		expect(words[0].u).toBeCloseTo(0.1, 1);
		expect(words[0].v).toBeCloseTo(0.2, 1);
	});

	it("lays a leaning word along its own line", async () => {
		const out = await addTextLayer(await blank(), [
			{
				page: 0,
				words: [{ ...word("Leaning", 0.4, 0.49), angle: 10 }],
			},
		]);
		const doc = await pdfjs.getDocument({ data: out.slice(), verbosity: 0 })
			.promise;
		const { items } = await (await doc.getPage(1)).getTextContent();
		const [item] = items as Array<{ transform: number[] }>;
		const [a, b, , , x, y] = item.transform;
		// Clockwise on the screen is the other way round in a PDF.
		expect((Math.atan2(b, a) * 180) / Math.PI).toBeCloseTo(-10, 1);
		// Its box is 120 by 16 about the middle of the page (300, 400).
		expect(x).toBeCloseTo(239.5, 0);
		expect(y).toBeCloseTo(402.5, 0);
	});

	it("draws nothing that can be seen, and leaves other pages alone", async () => {
		const out = await addTextLayer(await pages(2), [
			{ page: 1, words: [word("Hidden", 0.1, 0.2)] },
		]);
		const doc = await pdfjs.getDocument({ data: out.slice(), verbosity: 0 })
			.promise;
		const list = await (await doc.getPage(2)).getOperatorList();
		expect(list.fnArray).toContain(pdfjs.OPS.setTextRenderingMode);
		expect(
			list.argsArray[list.fnArray.indexOf(pdfjs.OPS.setTextRenderingMode)],
		).toEqual([3]);
		const [first, second] = await read(out);
		expect(first.words.map((w) => w.text)).toEqual(["Page 1"]);
		expect(second.words.map((w) => w.text.trim())).toEqual([
			"Page 2",
			"Hidden",
		]);
	});

	it("refuses to make a copy with nothing to add", async () => {
		await expect(
			addTextLayer(await blank(), [{ page: 0, words: [] }]),
		).rejects.toThrow();
	});
});

describe("digitallySignedSliced", () => {
	const marker = new TextEncoder().encode("/ByteRange");

	it("detects a signature marker crossing the 64 KiB chunk boundary", async () => {
		const buf = new Uint8Array(130 * 1024);
		// Place "/ByteRange" starting 4 bytes before the 64 KiB boundary.
		buf.set(marker, 64 * 1024 - 4);
		expect(await digitallySignedSliced(buf)).toBe(true);
	});

	it("returns false when no signature marker is present", async () => {
		const buf = new Uint8Array(130 * 1024);
		expect(await digitallySignedSliced(buf)).toBe(false);
	});

	it("stops early and returns false when cancelled mid-scan", async () => {
		const buf = new Uint8Array(192 * 1024);
		buf.set(marker, 150 * 1024);
		let checks = 0;
		const found = await digitallySignedSliced(buf, () => {
			checks++;
			return checks >= 2;
		});
		expect(found).toBe(false);
		expect(checks).toBe(2);
	});
});
