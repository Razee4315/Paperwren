/**
 * The PDF tools: filling in and signing a form, and putting pages
 * together, apart and in order. Each one reads the bytes of one or more
 * PDFs and returns the bytes of a new one; nothing is changed in place,
 * and the reader saves the result as a copy. Built on pdf-lib, loaded
 * only when a tool runs.
 */

import type {
	PDFDocument as Doc,
	PDFCheckBox,
	PDFDict,
	PDFField,
	PDFFont,
	PDFImage,
	PDFName,
	PDFObject,
	PDFOperator,
	PDFPage,
	PDFRef,
	PDFTextField,
	PDFRawStream as RawStream,
	SecurityOptions,
} from "@cantoo/pdf-lib";

import type { AnswerBox } from "./fieldPicture";
import {
	adoptStrayFields,
	assemble,
	embeddedFiles,
	extraAttachments,
	hasWidgets,
	reorderInPlace,
} from "./pdfKeep";

const lib = () => import("@cantoo/pdf-lib");

/** A place on a page as it is shown, upright: fractions of the shown
 * width and height, from the top left. A page the file turns on its
 * side is shown turned, and so are these. */
export interface Placement {
	/** 0-based. */
	page: number;
	x: number;
	y: number;
	w: number;
	h: number;
}

/** A font file to write a line of text in, instead of Helvetica: only
 * the letters used are embedded. Its ascent and descent are fractions
 * of the size, to sit the letters on the line as the screen does. */
export interface MarkFont {
	name: string;
	bytes: Uint8Array;
	ascent: number;
	descent: number;
	/** The face's other file (Cyrillic), for the letters this one lacks. */
	more?: MarkFont;
	/** Whether this file has every letter of `text`; needed with `more`. */
	writes?(text: string): boolean;
}

/** A line cut where its letters change file: each piece whole in one of
 * them. A letter both have stays in the first file. */
export function fontRuns(
	text: string,
	font?: MarkFont,
): Array<[string, MarkFont | undefined]> {
	const more = font?.more;
	if (!font?.writes || !more) return [[text, font]];
	const runs: Array<[string, MarkFont | undefined]> = [];
	for (const ch of text) {
		const file = font.writes(ch) ? font : more;
		const last = runs[runs.length - 1];
		if (last && last[1] === file) last[0] += ch;
		else runs.push([ch, file]);
	}
	return runs;
}

/** What the reader put on a page: a picture (a signature, a tick; marks
 * that share its bytes share it in the file too) or a line of text. Text in a script the standard PDF fonts lack is
 * handed over as a picture of it. */
export type Mark = Placement &
	(
		| { kind: "image"; png: Uint8Array }
		| {
				kind: "text";
				text: string;
				/** "#rrggbb". */
				color: string;
				/** A handwriting face; Helvetica without one. */
				font?: MarkFont;
		  }
	);

/** A form field's new value, by its full name: text, the option chosen in
 * a list, or the on-state of the box ticked in a check box or a group of
 * radio buttons (`true`: a check box's own, where it has just one). */
export interface FieldValue {
	name: string;
	/** null clears a choice and unticks a box. An empty string can itself be
	 * an export value. */
	value: string | boolean | null;
}

/** What could not be done, for the reader. */
export class ToolError extends Error {
	constructor(
		readonly reason:
			| "password"
			| "corrupt"
			| "locked"
			| "empty"
			| "fields"
			| "flatten",
		detail?: string,
	) {
		super(detail ?? reason);
	}
}

export async function open(bytes: Uint8Array, password?: string): Promise<Doc> {
	const { PDFDocument } = await lib();
	try {
		const doc = await PDFDocument.load(bytes, {
			// A file whose author only limits what a reader may do opens with
			// the empty password; pdf-lib tries none unless it is given.
			password: password ?? "",
			updateMetadata: false,
		});
		// Every tool needs the pages. A file whose page list is broken still
		// loads: it is said to be damaged here, not as some other failure.
		if (!doc.getPageCount()) throw new Error("no pages");
		return doc;
	} catch (err) {
		const text = String((err as Error)?.message ?? err).toLowerCase();
		if (/password|encrypt/.test(text)) throw new ToolError("password", text);
		throw new ToolError("corrupt", text);
	}
}

const BYTE_RANGE = new TextEncoder().encode("/ByteRange");
const ENCRYPT_MARK = new TextEncoder().encode("/Encrypt");

/** True when the bytes hold `wanted` somewhere. */
function holds(bytes: Uint8Array, wanted: Uint8Array): boolean {
	let at = bytes.indexOf(wanted[0]);
	while (at >= 0) {
		let i = 1;
		while (i < wanted.length && bytes[at + i] === wanted[i]) i++;
		if (i === wanted.length) return true;
		at = bytes.indexOf(wanted[0], at + 1);
	}
	return false;
}

/** True for a PDF with a digital signature: the mark every signature
 * dictionary carries. A copy rewrites the file, which breaks it. */
export function digitallySigned(bytes: Uint8Array): boolean {
	return holds(bytes, BYTE_RANGE);
}

/** Same marker search, yielding between bounded chunks for the reader. */
export async function digitallySignedSliced(
	bytes: Uint8Array,
	cancelled: () => boolean = () => false,
): Promise<boolean> {
	const chunk = 64 * 1024;
	for (let start = 0; start < bytes.length; start += chunk) {
		// Yield before the first slice too, so the rendered page can paint.
		await new Promise<void>((resolve) => setTimeout(resolve, 0));
		if (cancelled()) return false;
		// Overlap catches a marker crossing a chunk boundary.
		if (
			holds(
				bytes.subarray(start, start + chunk + BYTE_RANGE.length - 1),
				BYTE_RANGE,
			)
		)
			return true;
	}
	return false;
}

/** The page's box as shown (pdf.js shows the crop box), and the turn
 * the file gives it, in degrees clockwise. */
export function shownBox(page: PDFPage) {
	const box = page.getCropBox();
	const turn = (((page.getRotation().angle % 360) + 360) % 360) as
		| 0
		| 90
		| 180
		| 270;
	return { ...box, turn };
}

/**
 * Where a point of the page as shown (u across, v down, as fractions)
 * lies in the page's own coordinates (points, from the bottom left of
 * the unturned page). A page turned clockwise by 90° shows its bottom
 * left corner at the top left, and so on round.
 */
export function pagePoint(
	box: { x: number; y: number; width: number; height: number; turn: number },
	u: number,
	v: number,
): [number, number] {
	const { x, y, width: w, height: h } = box;
	switch (box.turn) {
		case 90:
			return [x + v * w, y + u * h];
		case 180:
			return [x + (1 - u) * w, y + v * h];
		case 270:
			return [x + (1 - v) * w, y + (1 - u) * h];
		default:
			return [x + u * w, y + (1 - v) * h];
	}
}

/** The size of the page as shown, in points. */
export function shownSize(box: ReturnType<typeof shownBox>): [number, number] {
	return box.turn % 180 ? [box.height, box.width] : [box.width, box.height];
}

const rgbOf = async (hex: string) => {
	const { rgb } = await lib();
	const n = Number.parseInt(hex.replace("#", ""), 16) || 0;
	return rgb(((n >> 16) & 255) / 255, ((n >> 8) & 255) / 255, (n & 255) / 255);
};

/** True when the standard Helvetica can write the text (Latin-1 and
 * the few extra marks of WinAnsi). */
export function standardText(text: string): boolean {
	return /^[ -~ -ÿ–—‘’“”•…€]*$/.test(text);
}

async function drawMark(
	doc: Doc,
	mark: Mark,
	fontOf: (font?: MarkFont) => Promise<PDFFont>,
	imageOf: (png: Uint8Array) => Promise<PDFImage>,
) {
	const { degrees } = await lib();
	const page = doc.getPage(mark.page);
	const box = shownBox(page);
	const [shownW, shownH] = shownSize(box);
	// Drawn from the mark's bottom left corner as shown, turned with the
	// page so it reads upright.
	const [x, y] = pagePoint(box, mark.x, mark.y + mark.h);
	const width = mark.w * shownW;
	const height = mark.h * shownH;
	const rotate = degrees(box.turn);
	if (mark.kind === "image") {
		const image = await imageOf(mark.png);
		page.drawImage(image, { x, y, width, height, rotate });
		return;
	}
	// The box is the line's height: the size that fills it, nudged so the
	// letters sit on its baseline rather than at its foot. On screen the
	// line is 1.2 of the size with the letters centred by their ascent
	// and descent, which puts the baseline this far up (0.25 for
	// Helvetica's 0.905 and 0.212).
	const size = Math.max(4, height / 1.2);
	const lift = mark.font
		? size * (0.6 + (mark.font.descent - mark.font.ascent) / 2)
		: size * 0.25;
	const turn = (box.turn * Math.PI) / 180;
	const color = await rgbOf(mark.color);
	let along = 0;
	for (const [text, file] of fontRuns(mark.text, mark.font)) {
		const f = await fontOf(file);
		const wide = f.widthOfTextAtSize(text, size);
		page.drawText(text, {
			x: x - Math.sin(turn) * lift + Math.cos(turn) * along,
			y: y + Math.cos(turn) * lift + Math.sin(turn) * along,
			size,
			font: f,
			color,
			rotate,
			maxWidth: Math.max(width, wide),
		});
		along += wide;
	}
}

/** Text the standard Helvetica can write over several lines. */
const plainAnswer = (text: string) =>
	standardText(text.replace(/[\r\n\t]/g, " "));

/** Whether a box's on-state is the one asked for. pdf.js hands over a check
 * box's as its bytes, but a radio button's read as text: outside Latin
 * letters the two differ. */
function isState(
	L: Awaited<ReturnType<typeof lib>>,
	state: PDFName,
	wanted: string,
): boolean {
	if (state.decodeText() === wanted) return true;
	const read = Array.from(state.asBytes(), (byte) => {
		const letter = L.pdfDocEncodingDecode(Uint8Array.of(byte));
		return letter === "\ufffd" ? String.fromCharCode(byte) : letter;
	}).join("");
	return read === wanted;
}

/**
 * Tick the boxes of a check box whose on-state is the one asked for, and no
 * others. Boxes that share a name and an on-state are ticked together; with
 * an on-state each (Yes and No) they are a choice between them. pdf-lib's
 * own `check()` knows only the first box's. `states`: those of every field
 * of this name. False when no box has the one asked for.
 */
function tick(
	L: Awaited<ReturnType<typeof lib>>,
	field: PDFCheckBox,
	value: string | true | null,
	states: PDFName[],
): boolean {
	const off = L.PDFName.of("Off");
	// A box the file never drew has no name for its on-state: "Yes", as
	// pdf-lib draws it.
	const unnamed = L.PDFName.of("Yes");
	const only = new Set(states).size < 2 ? (states[0] ?? unnamed) : undefined;
	const on =
		value === null
			? off
			: value === true
				? (states[0] ?? unnamed)
				: (states.find((state) => isState(L, state, value)) ?? only);
	if (!on) return false;
	field.acroField.dict.set(L.PDFName.of("V"), on);
	for (const widget of field.acroField.getWidgets())
		widget.setAppearanceState(
			(widget.getOnValue() ?? unnamed) === on ? on : off,
		);
	return true;
}

/** An empty box for formatted text, which pdf-lib refuses to read. */
function isBlank(
	L: Awaited<ReturnType<typeof lib>>,
	field: PDFTextField,
): boolean {
	const { dict } = field.acroField;
	return (
		field.isRichFormatted() &&
		!dict.lookup(L.PDFName.of("V")) &&
		!dict.lookup(L.PDFName.of("RV"))
	);
}

/** What a field's drawing says: its text, or the option chosen. Throws for
 * one pdf-lib can't read (formatted text with no plain copy of it). */
function answerOf(
	L: Awaited<ReturnType<typeof lib>>,
	field: PDFField,
): string | null {
	if (field instanceof L.PDFTextField) return field.getText() ?? "";
	if (field instanceof L.PDFDropdown || field instanceof L.PDFOptionList) {
		// Kept as the export value: what is shown is its other name.
		const options = field.acroField.getOptions();
		return field
			.getSelected()
			.map((value) => {
				const option = options.find((o) => o.value.decodeText() === value);
				return (option?.display ?? option?.value)?.decodeText() ?? value;
			})
			.join("\n");
	}
	return null;
}

/** Draw an answer Helvetica has no letters for as a picture in each of
 * its field's boxes. The field itself keeps its text. */
async function drawAnswer(
	L: Awaited<ReturnType<typeof lib>>,
	doc: Doc,
	field: PDFField,
	text: string,
	font: PDFFont,
	paint: (text: string, box: AnswerBox) => Promise<Uint8Array>,
) {
	const { PDFName, PDFStream } = L;
	const dict = field.acroField.dict;
	const widgets = field.acroField.getWidgets();
	const asked = (widget: (typeof widgets)[number]) =>
		widget.getDefaultAppearance() ?? field.acroField.getDefaultAppearance();
	const pictures = new Map<PDFDict, { name: string; w: number; h: number }>();
	const images = new Map<string, PDFImage>();
	for (const [i, widget] of widgets.entries()) {
		const { width, height } = widget.getRectangle();
		const turn = widget.getAppearanceCharacteristics()?.getRotation() ?? 0;
		const [w, h] = turn % 180 === 0 ? [width, height] : [height, width];
		if (w <= 0 || h <= 0) continue;
		const how = asked(widget) ?? "";
		const size = Number(/([\d.]+)\s+Tf/.exec(how)?.[1] ?? 0);
		const rgb = /([\d.]+)\s+([\d.]+)\s+([\d.]+)\s+rg\b/.exec(how);
		const grey = /([\d.]+)\s+g\b/.exec(how);
		const parts = rgb ? rgb.slice(1, 4) : Array(3).fill(grey?.[1] ?? "0");
		const png = await paint(text, {
			w,
			h,
			size: size > 0 ? size : undefined,
			multiline:
				field instanceof L.PDFOptionList ||
				(field instanceof L.PDFTextField && field.isMultiline()),
			align:
				field instanceof L.PDFTextField
					? ((["left", "center", "right"] as const)[field.getAlignment()] ??
						"left")
					: "left",
			color: `rgb(${parts.map((p) => Math.round(Number(p) * 255)).join(",")})`,
		});
		const name = `Answer${i}`;
		images.set(name, await doc.embedPng(png));
		pictures.set(widget.dict, { name, w, h });
	}
	// The library draws the box and its border, for a field with nothing
	// in it: what it changes on the way is put back.
	const kept = [dict, ...widgets.map((widget) => widget.dict)].map(
		(d) =>
			[d, d.get(PDFName.of("V")), d.get(PDFName.of("DA"))] as [
				PDFDict,
				PDFObject | undefined,
				PDFObject | undefined,
			],
	);
	for (const [d] of kept) d.delete(PDFName.of("V"));
	const over = (ops: PDFOperator[], widget: { dict: PDFDict }) => {
		const picture = pictures.get(widget.dict);
		if (!picture) return ops;
		return [
			...ops,
			L.pushGraphicsState(),
			L.concatTransformationMatrix(picture.w, 0, 0, picture.h, 0, 0),
			L.drawObject(picture.name),
			L.popGraphicsState(),
		];
	};
	try {
		if (field instanceof L.PDFTextField)
			field.updateAppearances(font, (f, widget, face) =>
				over(
					L.defaultTextFieldAppearanceProvider(
						f,
						widget,
						face,
					) as PDFOperator[],
					widget,
				),
			);
		else if (field instanceof L.PDFDropdown)
			field.updateAppearances(font, (f, widget, face) =>
				over(
					L.defaultDropdownAppearanceProvider(f, widget, face) as PDFOperator[],
					widget,
				),
			);
		else if (field instanceof L.PDFOptionList)
			field.updateAppearances(font, (_, widget) => over([], widget));
	} finally {
		for (const [d, value, how] of kept) {
			if (value) d.set(PDFName.of("V"), value);
			if (how) d.set(PDFName.of("DA"), how);
			else d.delete(PDFName.of("DA"));
		}
	}
	for (const widget of widgets) {
		const picture = pictures.get(widget.dict);
		const image = picture && images.get(picture.name);
		const drawn = widget.getAppearances()?.normal;
		if (!image || !(drawn instanceof PDFStream)) continue;
		const has = drawn.dict.lookupMaybe(PDFName.of("Resources"), L.PDFDict);
		const resources = has ?? doc.context.obj({});
		resources.set(
			PDFName.of("XObject"),
			doc.context.obj({ [picture.name]: image.ref }),
		);
		drawn.dict.set(PDFName.of("Resources"), resources);
	}
	doc.getForm().markFieldAsClean(field.ref);
}

/**
 * Fill in a form's fields and put the marks on its pages. `flatten`
 * makes the fields part of the page, so the copy reads the same
 * everywhere and cannot be changed by mistake.
 */
export async function fillAndSign(
	bytes: Uint8Array,
	{
		password,
		fields = [],
		marks = [],
		flatten = false,
		paint,
	}: {
		password?: string;
		fields?: FieldValue[];
		marks?: Mark[];
		flatten?: boolean;
		/** Draws an answer in a script the PDF's own font lacks. Without
		 * it such an answer is left to the reader's app to draw, and
		 * cannot be made part of the page. */
		paint?: (text: string, box: AnswerBox) => Promise<Uint8Array>;
	},
): Promise<Uint8Array> {
	const L = await lib();
	const {
		PDFCheckBox,
		PDFDropdown,
		PDFOptionList,
		PDFRadioGroup,
		PDFTextField,
		PDFName,
		PDFBool,
		PDFHexString,
		StandardFonts,
	} = L;
	const doc = await open(bytes, password);
	let helvetica: PDFFont | null = null;
	const font = async () => {
		helvetica ??= await doc.embedFont(StandardFonts.Helvetica);
		return helvetica;
	};
	// Handwriting faces, each embedded once, subset to the letters used.
	// fontkit is loaded only when one is.
	const faces = new Map<string, Promise<PDFFont>>();
	let kit: Promise<void> | null = null;
	const markFont = (face?: MarkFont): Promise<PDFFont> => {
		if (!face) return font();
		const { name, bytes } = face;
		let embedded = faces.get(name);
		if (!embedded) {
			embedded = (async () => {
				kit ??= import("@cantoo/fontkit").then(({ default: fontkit }) =>
					doc.registerFontkit(fontkit),
				);
				await kit;
				return doc.embedFont(bytes, { subset: true });
			})();
			faces.set(name, embedded);
		}
		return embedded;
	};

	let needsReader = false;
	if (fields.length || flatten) {
		const form = doc.getForm();
		// Values that could not be written: the copy is not saved
		// without them, rather than saying "Saved" over an empty field.
		let adopted = flatten;
		if (flatten) adoptStrayFields(L, doc);
		// Two fields of one name are one field to whoever fills them in: the
		// answer goes into both.
		const listed = () => {
			const map = new Map<string, PDFField[]>();
			for (const field of form.getFields()) {
				const name = field.getName();
				const same = map.get(name);
				if (same) same.push(field);
				else map.set(name, [field]);
			}
			return map;
		};
		let named = listed();
		const answers: Array<[PDFField, FieldValue]> = [];
		for (const answer of fields) {
			if (!named.has(answer.name) && !adopted) {
				// A widget the page shows whose field the form does not
				// list (a copy made by an older Paperwren): list it.
				adopted = true;
				if (adoptStrayFields(L, doc)) named = listed();
			}
			const same = named.get(answer.name) ?? [];
			const main = same.find((field) => !field.isReadOnly());
			if (!main) throw new ToolError("fields", answer.name);
			for (const field of same)
				if (field.constructor === main.constructor)
					answers.push([field, answer]);
		}
		for (const [field, { name, value }] of answers) {
			try {
				if (field instanceof PDFTextField && typeof value === "string") {
					field.setText(value || undefined);
					// Plain text now: the formatted copy of the old words goes.
					field.acroField.dict.delete(PDFName.of("RV"));
				} else if (field instanceof PDFCheckBox) {
					const states = (named.get(name) ?? []).flatMap((same) =>
						same.acroField
							.getWidgets()
							.flatMap((widget) => widget.getOnValue() ?? []),
					);
					if (!tick(L, field, value === false ? null : value, states))
						throw new ToolError("fields", name);
					form.markFieldAsDirty(field.ref);
				} else if (field instanceof PDFRadioGroup) {
					if (value === null) {
						// ISO 32000, button field flags bit 15 (NoToggleToOff).
						if (field.isRequired() || field.acroField.getFlags() & (1 << 14))
							throw new ToolError("fields", name);
						field.clear();
					} else {
						// pdf.js supplies the on-state. It can differ from /Opt.
						const on = field.acroField
							.getOnValues()
							.find(
								(state) =>
									typeof value === "string" && isState(L, state, value),
							);
						if (on) {
							// /Opt labels need not be unique. Selecting by label
							// can activate a different widget with the same label.
							field.acroField.setValue(on);
							form.markFieldAsDirty(field.ref);
						} else {
							if (
								typeof value !== "string" ||
								!field.getOptions().includes(value)
							)
								throw new ToolError("fields", name);
							field.select(value);
						}
					}
				} else if (
					field instanceof PDFDropdown ||
					field instanceof PDFOptionList
				) {
					if (value === null) {
						if (field.isRequired()) throw new ToolError("fields", name);
						field.clear();
						field.acroField.dict.delete(PDFName.of("I"));
					} else {
						// A display label can itself be another option's export value.
						const index = field.acroField
							.getOptions()
							.findIndex((o) => o.value.decodeText() === value);
						if (typeof value !== "string" || index < 0)
							throw new ToolError("fields", name);
						const dict = field.acroField.dict;
						dict.set(PDFName.of("V"), PDFHexString.fromText(value));
						if (dict.has(PDFName.of("I")))
							dict.set(PDFName.of("I"), doc.context.obj([index]));
						form.markFieldAsDirty(field.ref);
					}
				} else throw new ToolError("fields", name);
			} catch {
				throw new ToolError("fields", name);
			}
		}
		// Fields pdf-lib can't read. Nobody changed them (an answer given here
		// can be read), so they stay as they are and never block a copy.
		const unread = new Set<PDFRef>();
		for (const field of form.getFields()) {
			let text: string | null;
			let mapped: boolean;
			try {
				// An empty box for formatted text is an empty box: flattened, it
				// is drawn as one.
				if (flatten && field instanceof PDFTextField && isBlank(L, field))
					field.disableRichFormatting();
				text = answerOf(L, field);
				mapped =
					(field instanceof PDFDropdown || field instanceof PDFOptionList) &&
					field.getSelected().join("\n") !== text;
			} catch {
				unread.add(field.ref);
				// Made part of the page, it is what its drawing shows. Without
				// one its words would be gone.
				if (
					flatten &&
					!field.acroField
						.getWidgets()
						.every((widget) => widget.getAppearances()?.normal)
				)
					throw new ToolError("flatten");
				continue;
			}
			// A deliberately blank label must not show its internal value.
			if (text === null || (!mapped && (!text || plainAnswer(text)))) continue;
			const drawn = field.acroField
				.getWidgets()
				.every((widget) => widget.getAppearances()?.normal);
			// An answer that was there before, and drawn, stays as it is.
			if (drawn && !form.fieldIsDirty(field.ref)) continue;
			if (!paint) needsReader = true;
			else {
				try {
					await drawAnswer(L, doc, field, text, await font(), paint);
				} catch {
					if (flatten) throw new ToolError("flatten");
					throw new ToolError("fields", field.getName());
				}
			}
		}
		// Never a page with question marks where the answers were.
		if (needsReader && flatten) throw new ToolError("flatten");
		if (needsReader) {
			// Text in a script Helvetica lacks: the reader's app draws the
			// fields from their values instead of a drawn appearance.
			form.acroForm.dict.set(PDFName.of("NeedAppearances"), PDFBool.True);
		} else {
			try {
				const face = await font();
				for (const field of form.getFields()) {
					if (unread.has(field.ref)) continue;
					try {
						if (field.needsAppearancesUpdate())
							field.defaultUpdateAppearances(face);
					} catch (err) {
						// One nobody changed stays as the file has it.
						if (flatten || form.fieldIsDirty(field.ref)) throw err;
					}
				}
				if (flatten) {
					form.flatten({ updateFieldAppearances: false });
					if (form.getFields().length || hasWidgets(L, doc))
						throw new ToolError("flatten");
				}
			} catch {
				if (flatten) throw new ToolError("flatten");
				form.acroForm.dict.set(PDFName.of("NeedAppearances"), PDFBool.True);
			}
		}
	}
	// A picture put on many pages is in the file once.
	const pictures = new Map<Uint8Array, Promise<PDFImage>>();
	const picture = (png: Uint8Array) => {
		const known = pictures.get(png) ?? doc.embedPng(png);
		pictures.set(png, known);
		return known;
	};
	for (const mark of marks) await drawMark(doc, mark, markFont, picture);
	return doc.save({ updateFieldAppearances: false });
}

/** One page of a new document: which file and page it comes from, and
 * how far to turn it (degrees clockwise, on top of its own turn). */
export interface PagePick {
	file: number;
	page: number;
	turn?: number;
}

/**
 * A new document from pages of one or more: merge (every page of each,
 * in turn), extract (some pages, in any order, a page more than once).
 * Form fields, bookmarks and page labels follow their pages. Whole-file
 * merges keep attachments. A subset must explicitly opt in.
 */
export async function buildPdf(
	sources: Array<{ bytes: Uint8Array; password?: string }>,
	picks: PagePick[],
	{ includeAttachments }: { includeAttachments?: boolean } = {},
): Promise<Uint8Array> {
	if (!picks.length) throw new ToolError("empty");
	const L = await lib();
	const docs = await Promise.all(sources.map((s) => open(s.bytes, s.password)));
	const selected = docs.map(() => new Set<number>());
	for (const { file, page } of picks) {
		if (
			!docs[file] ||
			!Number.isInteger(page) ||
			page < 0 ||
			page >= docs[file].getPageCount()
		)
			throw new ToolError("corrupt");
		selected[file].add(page);
	}
	const include =
		includeAttachments ??
		docs.every((doc, i) => selected[i].size === doc.getPageCount());
	const out = await L.PDFDocument.create();
	const extra =
		includeAttachments && docs.length === 1 ? extraAttachments(L, docs[0]) : [];
	assemble(L, docs, picks, out, include, extra);
	return out.save({ updateFieldAppearances: false });
}

/**
 * One file's pages in a new order, turned, some taken out: the file
 * itself is changed and saved as a copy, so everything else it holds
 * stays (lib/pdfKeep). Each page is picked at most once.
 */
export async function organizePdf(
	source: { bytes: Uint8Array; password?: string },
	picks: Array<{ page: number; turn?: number }>,
): Promise<Uint8Array> {
	if (!picks.length) throw new ToolError("empty");
	const L = await lib();
	const doc = await open(source.bytes, source.password);
	reorderInPlace(L, doc, picks);
	return doc.save({ updateFieldAppearances: false });
}

/** Each named page as a PDF of its own, the file read once. */
export async function splitPdf(
	source: { bytes: Uint8Array; password?: string },
	pages: number[],
	{ includeAttachments = false } = {},
): Promise<Array<{ page: number; bytes: Uint8Array }>> {
	if (!pages.length) throw new ToolError("empty");
	const L = await lib();
	const doc = await open(source.bytes, source.password);
	const parts: Array<{ page: number; bytes: Uint8Array }> = [];
	const extra = includeAttachments ? extraAttachments(L, doc) : [];
	for (const page of pages) {
		if (!Number.isInteger(page) || page < 0 || page >= doc.getPageCount())
			throw new ToolError("corrupt");
		const out = await L.PDFDocument.create();
		assemble(L, [doc], [{ file: 0, page }], out, includeAttachments, extra);
		parts.push({
			page,
			bytes: await out.save({ updateFieldAppearances: false }),
		});
	}
	return parts;
}

/** A crop in PDF user coordinates, before rotation or UserUnit scaling.
 * pdf.js converts the editor's displayed rectangle back to this space. */
export type CropBox = [number, number, number, number];

/** A new copy with the same content, hidden outside the supplied boxes.
 * Null entries leave pages alone. */
export async function cropCopy(
	bytes: Uint8Array,
	boxes: ReadonlyArray<CropBox | null>,
	{ password }: { password?: string } = {},
): Promise<Uint8Array> {
	const doc = await open(bytes, password);
	const { PDFName, PDFArray } = await lib();
	for (const [i, page] of doc.getPages().entries()) {
		const box = boxes[i];
		if (!box || !box.every(Number.isFinite)) continue;
		const media = page.getMediaBox();
		const l = Math.max(box[0], media.x);
		const b = Math.max(box[1], media.y);
		const r = Math.min(box[2], media.x + media.width);
		const t = Math.min(box[3], media.y + media.height);
		if (r <= l || t <= b) continue;
		page.setCropBox(l, b, r - l, t - b);
		// Absent boxes default to the crop. Keep explicit boxes inside it.
		for (const name of ["BleedBox", "TrimBox", "ArtBox"]) {
			const key = PDFName.of(name);
			const old = page.node.lookupMaybe(key, PDFArray);
			if (!old || old.size() !== 4) continue;
			const v = old.asRectangle();
			const x = Math.max(l, v.x);
			const y = Math.max(b, v.y);
			const right = Math.min(r, v.x + v.width);
			const top = Math.min(t, v.y + v.height);
			if (
				x === v.x &&
				y === v.y &&
				right === v.x + v.width &&
				top === v.y + v.height
			)
				continue;
			page.node.set(
				key,
				doc.context.obj(
					right > x && top > y ? [x, y, right, top] : [l, b, r, t],
				),
			);
		}
	}
	return doc.save({ updateFieldAppearances: false });
}

/** Whether the bytes are of a PDF that is locked, or limited. */
export const isProtected = (bytes: Uint8Array) => holds(bytes, ENCRYPT_MARK);

/** How many pages a PDF has, and whether the file is protected: it
 * asks for a password to open, or opens freely but limits what a reader
 * may do (copying, say). */
export async function pdfInfo(
	bytes: Uint8Array,
	password?: string,
	countAttachments = false,
): Promise<{
	pages: number;
	protected: boolean;
	attachments?: number;
	hasForm?: boolean;
	hasXfa?: boolean;
}> {
	const doc = await open(bytes, password);
	const extras: { attachments?: number; hasForm?: boolean; hasXfa?: boolean } =
		{};
	const L = await lib();
	if (countAttachments) extras.attachments = embeddedFiles(L, doc);
	const form = doc.catalog.lookup(L.PDFName.of("AcroForm"));
	if (form instanceof L.PDFDict) {
		// Only these files need a second look at the first page. A hybrid
		// form can have XFA and still have ordinary, usable fields.
		if (form.has(L.PDFName.of("XFA"))) extras.hasXfa = true;
		if (countAttachments) {
			const fields = form.lookup(L.PDFName.of("Fields"));
			if (fields instanceof L.PDFArray && fields.size()) extras.hasForm = true;
		}
	}
	// pdf-lib forgets the encryption once it has read the file, so this is
	// read from the bytes: the dictionary every protected file carries.
	return {
		pages: doc.getPageCount(),
		protected: isProtected(bytes),
		...extras,
	};
}

/** How many pages a PDF has. */
export async function pageCount(
	bytes: Uint8Array,
	password?: string,
): Promise<number> {
	return (await pdfInfo(bytes, password)).pages;
}

/** What a copy of a PDF leaves behind: "password" for one that needed a
 * password to open, "limits" for one that opens freely but restricts
 * what a reader may do. Every tool saves a copy with neither. */
export type Protection = "password" | "limits";

/** The protection of a file `pdfInfo` described, opened with `password`
 * if it needed one. */
export function pdfProtection(file: {
	password?: string;
	protected: boolean;
}): Protection | null {
	if (!file.protected) return null;
	return file.password ? "password" : "limits";
}

export { parsePages } from "./pageRange";

/** Paper sizes for pictures turned into pages, in points. */
export const PAPER = {
	a4: [595.28, 841.89],
	a5: [419.53, 595.28],
	letter: [612, 792],
	legal: [612, 1008],
} as const;

/** Which way a sheet of paper stands: turned to suit each picture, or
 * the same way for all. */
export type PaperTurn = "auto" | "portrait" | "landscape";

/**
 * Pictures as pages: each on a page of its own, either the size of the
 * picture or fitted (with a margin, in points) to a sheet of paper,
 * turned to suit unless `turn` says which way. The pictures arrive as
 * JPEG or PNG; anything else is drawn into one of those first, where
 * there is a canvas.
 */
export async function imagesToPdf(
	images: Array<{ bytes: Uint8Array; type: "jpg" | "png" }>,
	paper: "fit" | keyof typeof PAPER = "fit",
	{ turn = "auto", margin = 24 }: { turn?: PaperTurn; margin?: number } = {},
): Promise<Uint8Array> {
	if (!images.length) throw new ToolError("empty");
	const {
		PDFDocument,
		pushGraphicsState,
		concatTransformationMatrix,
		popGraphicsState,
	} = await lib();
	const { jpegForPdf, pngTurnForPdf } = await import("./clean/pictures");
	const doc = await PDFDocument.create();
	for (const picture of images) {
		const jpg = picture.type === "jpg" ? jpegForPdf(picture.bytes) : null;
		const image = jpg
			? await doc.embedJpg(jpg.bytes)
			: await doc.embedPng(picture.bytes);
		const orientation = jpg?.turn ?? pngTurnForPdf(picture.bytes);
		const sw = orientation >= 5 ? image.height : image.width;
		const sh = orientation >= 5 ? image.width : image.height;
		// 96 pixels to the inch, bounded by the standard 200-inch page.
		// Keep even an oversized picture at its full resolution.
		let scale = Math.min(72 / 96, 14_400 / Math.max(sw, sh));
		let pw = sw * scale;
		let ph = sh * scale;
		if (paper !== "fit") {
			const [a, b] = PAPER[paper];
			const wide = turn === "auto" ? sw > sh : turn === "landscape";
			[pw, ph] = wide ? [b, a] : [a, b];
			scale = Math.min((pw - margin * 2) / sw, (ph - margin * 2) / sh);
		}
		const page = doc.addPage([pw, ph]);
		const w = sw * scale;
		const h = sh * scale;
		// EXIF uses a top-left origin, the PDF uses bottom-left. Each
		// transform places the JPEG's unit square in the upright w × h box.
		const matrices = [
			[w, 0, 0, h, 0, 0],
			[-w, 0, 0, h, w, 0],
			[-w, 0, 0, -h, w, h],
			[w, 0, 0, -h, 0, h],
			[0, -h, -w, 0, w, h],
			[0, -h, w, 0, 0, h],
			[0, h, w, 0, 0, 0],
			[0, h, -w, 0, w, 0],
		];
		const [a, b, c, d, x, y] = matrices[orientation - 1];
		page.pushOperators(
			pushGraphicsState(),
			concatTransformationMatrix(
				a,
				b,
				c,
				d,
				x + (pw - w) / 2,
				y + (ph - h) / 2,
			),
		);
		page.drawImage(image, { x: 0, y: 0, width: 1, height: 1 });
		page.pushOperators(popGraphicsState());
	}
	return doc.save();
}

/** The words a scan carries at its foot, unless the reader takes them off. */
export const SCAN_MARK = "Scanned with Paperwren";

/**
 * Scanned pages as a PDF: each page filled by its picture. "fit" gives
 * a page the picture's own shape, as wide as A4 (or as tall, lying
 * down); A4 and Letter fit the picture inside the sheet, turned to suit.
 * `mark` adds a small line of grey words at the foot of each page.
 */
export async function scansToPdf(
	pages: Array<{ bytes: Uint8Array; width: number; height: number }>,
	{
		paper = "fit",
		mark,
	}: { paper?: "fit" | "card" | keyof typeof PAPER; mark?: string } = {},
): Promise<Uint8Array> {
	if (!pages.length) throw new ToolError("empty");
	const { PDFDocument, StandardFonts } = await lib();
	const doc = await PDFDocument.create();
	doc.setCreator("Paperwren");
	doc.setProducer("Paperwren");
	const font = mark ? await doc.embedFont(StandardFonts.Helvetica) : null;
	const grey = await rgbOf("#6f6c66");
	const footer = (page: ReturnType<typeof doc.addPage>, pw: number) => {
		if (!font || !mark) return;
		const size = 7;
		const text = font.widthOfTextAtSize(mark, size);
		page.drawText(mark, {
			x: pw - 10 - text,
			y: 8,
			size,
			font,
			color: grey,
			opacity: 0.85,
		});
	};
	if (paper === "card") {
		if (pages.length !== 2) throw new RangeError("A card needs two sides");
		const [w, h] = PAPER.a4;
		const sheet = doc.addPage([w, h]);
		const mm = 72 / 25.4;
		// Fit each side into a standard card, leaving a 12 mm cutting gap.
		// A loose crop must never stretch a face or cut off a number.
		for (const [i, scan] of pages.entries()) {
			const wide = scan.width >= scan.height;
			const scale =
				mm *
				Math.min(
					(wide ? 85.6 : 54) / scan.width,
					(wide ? 54 : 85.6) / scan.height,
				);
			const width = scan.width * scale;
			const height = scan.height * scale;
			sheet.drawImage(await doc.embedJpg(scan.bytes), {
				x: (w - width) / 2,
				y: h / 2 + (i ? -6 * mm - height : 6 * mm),
				width,
				height,
			});
		}
		footer(sheet, w);
		return doc.save();
	}
	for (const scan of pages) {
		const image = await doc.embedJpg(scan.bytes);
		const wide = scan.width > scan.height;
		const short = PAPER.a4[0];
		let pw: number;
		let ph: number;
		if (paper === "fit") {
			const ratio =
				Math.max(scan.width, scan.height) / Math.min(scan.width, scan.height);
			[pw, ph] = wide ? [short * ratio, short] : [short, short * ratio];
		} else {
			const [a, b] = PAPER[paper];
			[pw, ph] = wide ? [b, a] : [a, b];
		}
		const scale = Math.min(pw / scan.width, ph / scan.height);
		const w = scan.width * scale;
		const h = scan.height * scale;
		const page = doc.addPage([pw, ph]);
		page.drawImage(image, {
			x: (pw - w) / 2,
			y: (ph - h) / 2,
			width: w,
			height: h,
		});
		footer(page, pw);
	}
	return doc.save();
}

/** Where page numbers go. */
export type NumberSpot =
	| "bottom-center"
	| "bottom-right"
	| "top-right"
	| "bottom-left"
	| "top-left"
	| "top-center";

/**
 * Page numbers on every page: "1", or "Page 1 of 9" in the words the
 * caller gives ({n} and {total}), `size` points tall. Page by page they
 * count up from `first`; {total} is the last page's number. `skipFirst`
 * leaves a cover without one, and the count still goes on from it, so
 * the second page shows `first` + 1 and every number stays true to its
 * page.
 */
export async function addPageNumbers(
	bytes: Uint8Array,
	{
		password,
		spot = "bottom-center",
		pattern = "{n}",
		first = 1,
		size = 10,
		skipFirst = false,
	}: {
		password?: string;
		spot?: NumberSpot;
		pattern?: string;
		first?: number;
		size?: number;
		skipFirst?: boolean;
	} = {},
): Promise<Uint8Array> {
	const { StandardFonts, degrees } = await lib();
	const doc = await open(bytes, password);
	const font = await doc.embedFont(StandardFonts.Helvetica);
	const total = doc.getPageCount();
	const grey = await rgbOf("#444444");
	// Further in for larger numbers: 28 points for the usual 10.
	const margin = size * 2.8;
	const [side, end] = spot.split("-");
	doc.getPages().forEach((page, i) => {
		if (skipFirst && i === 0) return;
		const raw = pattern
			.replace("{n}", String(first + i))
			.replace("{total}", String(first + total - 1));
		const text = standardText(raw) ? raw : String(first + i);
		const box = shownBox(page);
		const [w, h] = shownSize(box);
		const textW = font.widthOfTextAtSize(text, size);
		const u =
			end === "center"
				? (w - textW) / 2 / w
				: end === "left"
					? margin / w
					: (w - margin - textW) / w;
		const v = side === "top" ? (margin + size) / h : (h - margin) / h;
		const [x, y] = pagePoint(box, u, v);
		page.drawText(text, {
			x,
			y,
			size,
			font,
			color: grey,
			rotate: degrees(box.turn),
		});
	});
	return doc.save();
}

/** Watermark colours, as "#rrggbb". */
export const MARK_COLORS = {
	grey: "#5f6368",
	red: "#c0392b",
	blue: "#2a5aa8",
} as const;

/** How large a watermark is. */
export type MarkSize = "small" | "medium" | "large";

/** One mark across the middle: the share of the page's diagonal it
 * spans, and its largest size in points. */
const ONE_MARK: Record<MarkSize, [number, number]> = {
	small: [0.28, 70],
	medium: [0.45, 110],
	large: [0.7, 160],
};

/** Repeated marks: their size as a share of the page's diagonal. */
const TILE_MARK: Record<MarkSize, number> = {
	small: 0.022,
	medium: 0.032,
	large: 0.045,
};

/**
 * A word or two across every page, faint: "DRAFT", "COPY",
 * "CONFIDENTIAL". One mark across the middle, or `tiled` in staggered
 * rows over the whole page; on the page's diagonal, or level when
 * `slant` is false. `pages` (0-based) marks only those. Text Helvetica
 * cannot write is refused.
 */
export async function addWatermark(
	bytes: Uint8Array,
	{
		text,
		password,
		opacity = 0.18,
		color = MARK_COLORS.red,
		size: scale = "large",
		tiled = false,
		slant = true,
		pages,
	}: {
		text: string;
		password?: string;
		opacity?: number;
		/** "#rrggbb". */
		color?: string;
		size?: MarkSize;
		tiled?: boolean;
		slant?: boolean;
		pages?: number[];
	},
): Promise<Uint8Array> {
	if (!text.trim() || !standardText(text)) throw new ToolError("empty");
	const { StandardFonts, degrees } = await lib();
	const doc = await open(bytes, password);
	const font = await doc.embedFont(StandardFonts.HelveticaBold);
	const ink = await rgbOf(color);
	const only = pages ? new Set(pages) : null;
	const unit = Math.max(1, font.widthOfTextAtSize(text, 1));
	for (const [index, page] of doc.getPages().entries()) {
		if (only && !only.has(index)) continue;
		const box = shownBox(page);
		const [w, h] = shownSize(box);
		const diagonal = Math.hypot(w, h);
		const angle = slant ? Math.atan2(h, w) : 0;
		const cos = Math.cos(angle);
		const sin = Math.sin(angle);
		const [share, most] = ONE_MARK[scale];
		// One mark spans its share of the diagonal; a repeated one is sized
		// by the page, and a long word kept to two fifths of the diagonal.
		const size = tiled
			? Math.min(diagonal * TILE_MARK[scale], (diagonal * 0.4) / unit)
			: Math.min(most, (diagonal * share) / unit);
		const textW = font.widthOfTextAtSize(text, size);
		const rotate = degrees(box.turn + (angle * 180) / Math.PI);
		// A mark centred on a point of the page as shown (points from the
		// top left): it starts half the text back along the slant, and half
		// its height down across it.
		const mark = (cx: number, cy: number) => {
			const [x, y] = pagePoint(
				box,
				(cx - (cos * textW) / 2 + sin * size * 0.35) / w,
				(cy + (sin * textW) / 2 + cos * size * 0.35) / h,
			);
			page.drawText(text, { x, y, size, font, color: ink, opacity, rotate });
		};
		if (!tiled) {
			mark(w / 2, h / 2);
			continue;
		}
		// Rows along the slant from the middle out, every other one moved
		// half a step along, reaching past every corner; the page cuts off
		// what overhangs it.
		const along = textW + Math.max(size * 2, textW * 0.6);
		const across = size * 3.5;
		const reach = diagonal / 2;
		const rows = Math.ceil(reach / across) + 1;
		const cols = Math.ceil(reach / along) + 1;
		const out = textW / 2 + size;
		for (let row = -rows; row <= rows; row++)
			for (let col = -cols; col <= cols; col++) {
				const a = (col + (row % 2 ? 0.5 : 0)) * along;
				const b = row * across;
				// Along the slant is up and to the right; across it, down.
				const cx = w / 2 + a * cos + b * sin;
				const cy = h / 2 - a * sin + b * cos;
				if (cx < -out || cx > w + out || cy < -out || cy > h + out) continue;
				mark(cx, cy);
			}
	}
	return doc.save();
}

/** A picture inside a PDF, for making smaller: JPEG as it is stored, or
 * raw 8-bit samples. */
export interface StoredPicture {
	bytes: Uint8Array;
	raw: boolean;
	width: number;
	height: number;
	/** Grey or colour. */
	channels: 1 | 3;
}

/** A picture stored again as a colour JPEG, or null to keep it. */
export type Recode = (
	picture: StoredPicture,
) => Promise<{ bytes: Uint8Array; width: number; height: number } | null>;

/** How many colour channels a picture's colour space has: 1 or 3, or
 * null for what a canvas would get wrong (CMYK, palettes, patterns). */
function channelsOf(doc: Doc, space: unknown, names: Names): 1 | 3 | null {
	const { PDFArray, PDFDict, PDFName, PDFNumber, PDFRawStream } = names;
	const value = doc.context.lookup(space as never);
	if (value instanceof PDFName) {
		if (value === PDFName.of("DeviceRGB")) return 3;
		if (value === PDFName.of("DeviceGray")) return 1;
		return null;
	}
	if (!(value instanceof PDFArray) || value.size() < 2) return null;
	if (value.get(0) !== PDFName.of("ICCBased")) return null;
	const profile = doc.context.lookup(value.get(1));
	const dict =
		profile instanceof PDFRawStream
			? profile.dict
			: profile instanceof PDFDict
				? profile
				: null;
	const count = dict?.get(PDFName.of("N"));
	if (!(count instanceof PDFNumber)) return null;
	const n = count.asNumber();
	return n === 1 || n === 3 ? n : null;
}

type Names = Awaited<ReturnType<typeof lib>>;

/** The stream filters pdf-lib can undo for a picture. */
const UNPACKED = [
	"/FlateDecode",
	"/LZWDecode",
	"/ASCII85Decode",
	"/ASCIIHexDecode",
	"/RunLengthDecode",
];

/** A picture that could be stored again: where it is, the stream it
 * was, and what it holds. */
interface FoundPicture {
	ref: PDFRef;
	image: RawStream;
	picture: Omit<StoredPicture, "bytes">;
	/** Its samples (or JPEG), kept while they are not too many. */
	kept: Uint8Array | null;
	unpack: () => Uint8Array;
}

/** A PDF opened once, with the pictures that could be stored again
 * found and unpacked: written at one setting, or at several in turn. */
export interface PictureSet {
	doc: Doc;
	found: FoundPicture[];
}

/** How much unpacked picture is kept between writes; past it, a picture
 * is unpacked again for each one. */
const KEEP_UNPACKED = 64 * 1024 * 1024;

/** The pictures of an open PDF that a JPEG would not change: masks,
 * CMYK and palette pictures, and the like, are left out. */
export async function picturesOf(doc: Doc): Promise<PictureSet> {
	const names = await lib();
	const { PDFArray, PDFName, PDFNumber, PDFRawStream, decodePDFRawStream } =
		names;
	const { context } = doc;
	const key = (name: string) => PDFName.of(name);
	const images = context
		.enumerateIndirectObjects()
		.filter(
			(entry): entry is [PDFRef, RawStream] =>
				entry[1] instanceof PDFRawStream &&
				entry[1].dict.get(key("Subtype")) === key("Image"),
		);
	// A soft mask is a picture too, and must keep every grey it has.
	const masks = new Set(
		images
			.map(([, image]) => image.dict.get(key("SMask")))
			.filter((mask) => mask !== undefined),
	);
	const found: FoundPicture[] = [];
	let kept = 0;
	for (const [ref, image] of images) {
		const { dict } = image;
		if (
			masks.has(ref) ||
			dict.has(key("ImageMask")) ||
			dict.has(key("Decode")) ||
			dict.has(key("DecodeParms")) ||
			dict.lookup(key("Mask")) instanceof PDFArray
		)
			continue;
		const filter = dict.lookup(key("Filter"));
		const filters =
			filter instanceof PDFArray
				? filter.asArray()
				: filter instanceof PDFName
					? [filter]
					: [];
		const jpeg = filters[filters.length - 1] === key("DCTDecode");
		// What wraps a JPEG, or holds a raw picture: both unpacked below.
		const wraps = jpeg ? filters.slice(0, -1) : filters;
		if (
			(!jpeg && !filters.length) ||
			wraps.some((name) => !UNPACKED.includes(String(name)))
		)
			continue;
		const channels = channelsOf(doc, dict.get(key("ColorSpace")), names);
		const width = dict.lookup(key("Width"));
		const height = dict.lookup(key("Height"));
		const bits = dict.lookup(key("BitsPerComponent"));
		if (
			!channels ||
			!(width instanceof PDFNumber) ||
			!(height instanceof PDFNumber) ||
			(bits instanceof PDFNumber && bits.asNumber() !== 8)
		)
			continue;
		const unpack = () => {
			const unwrapped = dict.clone(context);
			unwrapped.delete(key("Filter"));
			if (wraps.length)
				unwrapped.set(key("Filter"), context.obj(wraps as never));
			// Through the stream's own decryption, for a locked file.
			return decodePDFRawStream(
				PDFRawStream.of(unwrapped, image.contents, image.transform),
			).decode();
		};
		let samples: Uint8Array;
		try {
			samples = unpack();
		} catch {
			continue;
		}
		if (
			!jpeg &&
			samples.length < width.asNumber() * height.asNumber() * channels
		)
			continue;
		const keep = kept + samples.length <= KEEP_UNPACKED;
		if (keep) kept += samples.length;
		found.push({
			ref,
			image,
			picture: {
				raw: !jpeg,
				width: width.asNumber(),
				height: height.asNumber(),
				channels,
			},
			kept: keep ? samples : null,
			unpack,
		});
	}
	return { doc, found };
}

/**
 * The PDF with its pictures stored again as `recode` makes them, each
 * only if that saves something, and the file's structure packed. The
 * set is left as it was, ready for another setting.
 */
export async function writePictures(
	{ doc, found }: PictureSet,
	recode: Recode,
): Promise<Uint8Array> {
	const { PDFName, PDFNumber, PDFRawStream } = await lib();
	const { context } = doc;
	const key = (name: string) => PDFName.of(name);
	const changed: FoundPicture[] = [];
	try {
		for (const one of found) {
			const { ref, image } = one;
			const made = await recode({
				...one.picture,
				bytes: one.kept ?? one.unpack(),
			}).catch(() => null);
			// Not worth a generation of JPEG loss for less than a tenth.
			if (!made || made.bytes.length > image.contents.length * 0.9) continue;
			const next = image.dict.clone(context);
			next.set(key("Filter"), key("DCTDecode"));
			next.set(key("ColorSpace"), key("DeviceRGB"));
			next.set(key("BitsPerComponent"), PDFNumber.of(8));
			next.set(key("Width"), PDFNumber.of(made.width));
			next.set(key("Height"), PDFNumber.of(made.height));
			context.assign(ref, PDFRawStream.of(next, made.bytes));
			changed.push(one);
		}
		return await doc.save({
			useObjectStreams: true,
			updateFieldAppearances: false,
		});
	} finally {
		// The pictures as they were, for the next setting.
		for (const { ref, image } of changed) context.assign(ref, image);
	}
}

/**
 * A smaller copy: its pictures stored again, each only if that saves
 * something, and the file's structure packed. Masks, CMYK and palette
 * pictures, and anything else a JPEG would change, stay as they are.
 */
export async function compressPdf(
	bytes: Uint8Array,
	recode: Recode,
	{ password }: { password?: string } = {},
): Promise<Uint8Array> {
	return writePictures(await picturesOf(await open(bytes, password)), recode);
}

/** What a locked copy lets its reader do; each is allowed unless set
 * false. */
export interface Allowed {
	printing?: boolean;
	copying?: boolean;
	/** Changing pages, notes, form answers and the order of pages. */
	changes?: boolean;
}

/** A long random password nobody is told. */
function unknownPassword(): string {
	const bytes = crypto.getRandomValues(new Uint8Array(24));
	return Array.from(bytes, (b) => b.toString(16).padStart(2, "0")).join("");
}

/**
 * A copy that asks for a password to open. What `allow` takes away is
 * asked of the PDF reader: the reader's password still opens the copy,
 * and the full rights go with a second password nobody is told. Most
 * readers keep to the limits, but nothing in the file can make them.
 */
export async function protect(
	bytes: Uint8Array,
	userPassword: string,
	{ password, allow = {} }: { password?: string; allow?: Allowed } = {},
): Promise<Uint8Array> {
	if (!userPassword) throw new ToolError("empty");
	const { printing = true, copying = true, changes = true } = allow;
	const doc = await open(bytes, password);
	const options: SecurityOptions = {
		userPassword,
		// With nothing taken away the same password opens it with every
		// right: it is the reader's.
		ownerPassword:
			printing && copying && changes ? userPassword : unknownPassword(),
		permissions: {
			printing: printing ? "highResolution" : false,
			modifying: changes,
			copying,
			annotating: changes,
			fillingForms: changes,
			// Screen readers may always read it.
			contentAccessibility: true,
			documentAssembly: changes,
		},
	};
	doc.encrypt(options);
	return doc.save();
}

/** A copy without the password, for a file the reader can open. */
export async function unlock(
	bytes: Uint8Array,
	password: string,
): Promise<Uint8Array> {
	const doc = await open(bytes, password);
	return doc.save();
}

/** A word read from a page, placed as fractions of the page as shown. */
export interface ReadWord {
	text: string;
	x: number;
	y: number;
	w: number;
	h: number;
	rtl: boolean;
	/** How sure the reader was, out of 100, for words it read itself. */
	sure?: number;
	/** How far the word leans on the page, in degrees clockwise: its box is
	 * turned this much about its own middle. None for a level word. */
	angle?: number;
}

/** Tesseract's own font for a text layer (Apache-2.0): every character
 * is the one blank glyph, half an em wide. */
const BLANK_FONT =
	"AAEAAAAKAIAAAwAgT1MvMlbeyJQAAAEoAAAAYGNtYXAACgA0AAABkAAAAB5nbHlmFSJBJAAAAbgAAAAYaGVhZAt48WUAAACsAAAANmhoZWEMAgQCAAAA5AAAACRobXR4BAAAAAAAAYgAAAAIbG9jYQAMAAAAAAGwAAAABm1heHAABAAFAAABCAAAACBuYW1l8usW2gAAAdAAAABLcG9zdAABAAEAAAIcAAAAIAABAAAAAQAAsJRxEF8PPPUEBwgAAAAAAM+a/G4AAAAA1MOn8gAAAAAEAAgAAAAAEAACAAAAAAAAAAEAAAgA//8AAAQAAAAAAAQAAAEAAAAAAAAAAAAAAAAAAAACAAEAAAACAAQAAQAAAAAAAQAAAAAAAAAAAAAAAAAAAAAAAwAAAZAABQAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAUAAQABAAAAAAAAAAAAAAAAAAAAAAAAAAAAR09PRwBAAAAAAAAB//8AAAABAAGAAAAAAAAAAAAAAAAAAAABAAAAAAAABAAAAAAAAAIAAQAAAAAAFAADAAAAAAAUAAYACgAAAAAAAAAAAAAAAAAMAAAAAQAAAAAEAAgAAAMAADEhESEEAPwACAAAAAADACoAAAADAAAABQAWAAAAAQAAAAAABQALABYAAwABBAkABQAWAAAAVgBlAHIAcwBpAG8AbgAgADEALgAwVmVyc2lvbiAxLjAAAAEAAAAAAAAAAAAAAAAAAQAAAAAAAAAAAAAAAAAAAAA=";

/** Each character code stands for itself. */
const SAME_CODES = `/CIDInit /ProcSet findresource begin
12 dict begin
begincmap
/CIDSystemInfo << /Registry (Adobe) /Ordering (UCS) /Supplement 0 >> def
/CMapName /Adobe-Identity-UCS def
/CMapType 2 def
1 begincodespacerange
<0000> <FFFF>
endcodespacerange
1 beginbfrange
<0000> <FFFF> <0000>
endbfrange
endcmap
CMapName currentdict /CMap defineresource pop
end
end
`;

/** The blank font as a PDF object: any character in UTF-16, drawn with
 * the blank glyph, and read back as itself by search and copy. */
async function embedBlankFont(doc: Doc): Promise<PDFRef> {
	const { PDFString } = await lib();
	const { context } = doc;
	const font = Uint8Array.from(atob(BLANK_FONT), (c) => c.charCodeAt(0));
	// Every one of the 65,536 codes points at glyph 1.
	const glyphs = new Uint8Array(2 << 16);
	for (let i = 1; i < glyphs.length; i += 2) glyphs[i] = 1;
	const face = context.obj({
		Type: "Font",
		Subtype: "CIDFontType2",
		BaseFont: "GlyphLessFont",
		CIDSystemInfo: {
			Registry: PDFString.of("Adobe"),
			Ordering: PDFString.of("Identity"),
			Supplement: 0,
		},
		CIDToGIDMap: context.register(context.flateStream(glyphs)),
		DW: 500,
		FontDescriptor: context.register(
			context.obj({
				Type: "FontDescriptor",
				FontName: "GlyphLessFont",
				Flags: 5,
				FontBBox: [0, 0, 500, 1000],
				ItalicAngle: 0,
				Ascent: 1000,
				Descent: 0,
				CapHeight: 1000,
				StemV: 80,
				FontFile2: context.register(
					context.flateStream(font, { Length1: font.length }),
				),
			}),
		),
	});
	return context.register(
		context.obj({
			Type: "Font",
			Subtype: "Type0",
			BaseFont: "GlyphLessFont",
			Encoding: "Identity-H",
			DescendantFonts: [context.register(face)],
			ToUnicode: context.register(context.flateStream(SAME_CODES)),
		}),
	);
}

/** Ends in a character of a script written without spaces. */
const NO_SPACES = /[　-ヿ㐀-鿿豈-﫿＀-￯]$/;

/** The drawing commands for one word, unseen (text mode 3). */
function wordCommands(
	word: ReadWord,
	box: ReturnType<typeof shownBox>,
	shownW: number,
	shownH: number,
): string {
	const size = word.h * shownH;
	const width = word.w * shownW;
	if (size <= 0 || width <= 0) return "";
	// A file's right-to-left text runs in the order it is drawn, so
	// readers put it back the other way.
	const text = word.rtl ? [...word.text].reverse().join("") : word.text;
	// A real space after it: a reader guessing words from the gaps runs
	// the words of some scripts together. Chinese has none to put back,
	// and one would split a word that search is looking for.
	const spaced = NO_SPACES.test(word.text) ? text : `${text} `;
	let hex = "";
	for (const unit of spaced.split(""))
		hex += unit.charCodeAt(0).toString(16).padStart(4, "0");
	// Stretched so the word covers what it says on the page.
	const stretch = (width / (text.length * size * 0.5)) * 100;
	// A word that leans starts where the corner of its leaning box is.
	const lean = ((word.angle ?? 0) * Math.PI) / 180;
	const [x, y] = pagePoint(
		box,
		word.x +
			word.w / 2 -
			(width * Math.cos(lean) + size * Math.sin(lean)) / 2 / shownW,
		word.y +
			word.h / 2 -
			(width * Math.sin(lean) - size * Math.cos(lean)) / 2 / shownH,
	);
	// The page's own space turns the other way from the screen.
	const turn = (box.turn * Math.PI) / 180 - lean;
	const n = (value: number) => Number(value.toFixed(3));
	const fine = (value: number) => Number(value.toFixed(5));
	const place = [
		fine(Math.cos(turn)),
		fine(Math.sin(turn)),
		fine(-Math.sin(turn)),
		fine(Math.cos(turn)),
		n(x),
		n(y),
	].join(" ");
	return `BT 3 Tr /PwOcr ${n(size)} Tf ${n(stretch)} Tz ${place} Tm <${hex}> Tj ET\n`;
}

/**
 * The same pages with the words read from them laid over each one,
 * unseen, so a scan can be searched, selected and read aloud. What the
 * pages show, and every picture on them, stays as it is.
 */
export async function addTextLayer(
	bytes: Uint8Array,
	pages: Array<{ page: number; words: ReadWord[] }>,
	{ password }: { password?: string } = {},
): Promise<Uint8Array> {
	if (!pages.some((p) => p.words.length)) throw new ToolError("empty");
	const { PDFName } = await lib();
	const doc = await open(bytes, password);
	const { context } = doc;
	const font = await embedBlankFont(doc);
	const name = PDFName.of("PwOcr");
	// Whatever a page leaves set stays inside these, away from the words.
	const opening = context.register(context.flateStream("q\n"));
	const closing = context.register(context.flateStream("Q\n"));
	for (const { page: index, words } of pages) {
		if (!words.length) continue;
		const page = doc.getPage(index);
		const box = shownBox(page);
		const [w, h] = shownSize(box);
		page.node.normalize();
		page.node.setFontDictionary(name, font);
		page.node.wrapContentStreams(opening, closing);
		page.node.addContentStream(
			context.register(
				context.flateStream(
					words.map((word) => wordCommands(word, box, w, h)).join(""),
				),
			),
		);
	}
	return doc.save({ updateFieldAppearances: false });
}
