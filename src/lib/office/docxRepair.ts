/**
 * What docx-preview's reader passes over without a word, said again in
 * the words it knows, on the document's own XML before it is read.
 *
 * It reads a run, a link, a field and a content control where it expects
 * them and drops them anywhere else: a caption's number ("Figure 1", a
 * w:fldSimple), a table row or cell inside a content control (most
 * résumé and form templates), moved text, the hyphen in a phone number
 * that must not break, the ticks of an older form. The text was gone and
 * nothing said so. Each is a plain rewrite, so the drawing stays the
 * library's own.
 */

export const W = "http://schemas.openxmlformats.org/wordprocessingml/2006/main";
export const M = "http://schemas.openxmlformats.org/officeDocument/2006/math";

/** Stand in the text where a page's number, or how many there are, goes
 * once the pages exist (docxRender.ts). From the private use area, and
 * doubled, so no text carries them by itself. */
export const PAGE_TOKEN = "\uE7F0\uE7F1";
export const PAGES_TOKEN = "\uE7F0\uE7F2";

const all = (root: Element, ns: string, name: string) =>
	Array.from(root.getElementsByTagNameNS(ns, name));
const kid = (el: Element | null | undefined, name: string) =>
	Array.from(el?.children ?? []).find((c) => c.localName === name);
export const wAttr = (el: Element | null | undefined, name: string) =>
	el?.getAttributeNS(W, name) || el?.getAttribute(`w:${name}`) || null;
/** A Word switch: on when there, unless it says otherwise. */
const isOn = (el: Element | undefined) =>
	!!el && !/^(0|false|off)$/.test(wAttr(el, "val") ?? "");

/** An element's place taken by what it holds (or what `from` holds). */
function unwrap(el: Element, from: Element | undefined = el) {
	el.replaceWith(
		...Array.from(from?.children ?? []).filter(
			(c) => !/^(customXmlPr|dirPr|bdoPr)$/.test(c.localName),
		),
	);
}

/** The same element under another name. */
function rename(el: Element, ns: string, name: string): Element {
	const out = el.ownerDocument.createElementNS(ns, name);
	for (const a of Array.from(el.attributes))
		out.setAttributeNS(a.namespaceURI, a.name, a.value);
	out.append(...Array.from(el.childNodes));
	el.replaceWith(out);
	return out;
}

/** A run of text, dressed as `like` is. */
function textRun(like: Element, text: string): Element {
	const doc = like.ownerDocument;
	const run = doc.createElementNS(W, "w:r");
	const look = kid(like, "rPr");
	if (look) run.append(look.cloneNode(true));
	const t = doc.createElementNS(W, "w:t");
	t.textContent = text;
	run.append(t);
	return run;
}

/** Keep Word's cached SECTIONPAGES value. Only NUMPAGES counts the
 * whole document, and pagination here does not preserve all sections. */
const pageToken = (instruction: string) =>
	/^\s*PAGE\b/i.test(instruction)
		? PAGE_TOKEN
		: /^\s*NUMPAGES\b/i.test(instruction)
			? PAGES_TOKEN
			: null;

/** Older form fields that keep their answer beside the text: a tick box
 * and a list. (What was typed in a text field is ordinary text.) */
function formAnswer(begin: Element): string | null {
	const data = kid(begin, "ffData");
	const box = kid(data, "checkBox");
	if (box) return isOn(kid(box, "checked") ?? kid(box, "default")) ? "☒" : "☐";
	const list = kid(data, "ddList");
	if (!list) return null;
	const at = Number(
		wAttr(kid(list, "result") ?? kid(list, "default"), "val") ?? 0,
	);
	const entries = Array.from(list.children).filter(
		(c) => c.localName === "listEntry",
	);
	return wAttr(entries[at], "val");
}

/** The paragraph a run is in. */
function paragraphOf(el: Element): Element | null {
	let at = el.parentElement;
	while (at && at.localName !== "p") at = at.parentElement;
	return at;
}

const FIELD_PART = /^(fldChar|instrText|delInstrText)$/;
/** A run that holds a field's marks is left out whole, with any words
 * beside them ("Page " and the number in one run, as some writers put
 * it): each part gets a run of its own. */
function splitFieldRuns(root: Element) {
	for (const run of all(root, W, "r")) {
		const parts = Array.from(run.children).filter((c) => c.localName !== "rPr");
		const marks = parts.filter((c) => FIELD_PART.test(c.localName)).length;
		if (!marks || parts.length === 1) continue;
		const look = kid(run, "rPr");
		run.replaceWith(
			...parts.map((part) => {
				const own = run.ownerDocument.createElementNS(W, "w:r");
				if (look) own.append(look.cloneNode(true));
				own.append(part);
				return own;
			}),
		);
	}
}

/** Fields written as a run of marks: begin, instruction, separate, the
 * result last shown, end. A page number's result is replaced by its
 * token; an older form's answer is written out. */
function repairFields(root: Element) {
	splitFieldRuns(root);
	const open: Array<{
		code: string;
		result: boolean;
		said: boolean;
		home: Element | null;
	}> = [];
	for (const run of all(root, W, "r")) {
		const field = open[open.length - 1];
		// (Its own paragraph only: a field that is never closed must not
		// swallow the rest of the document.)
		const token =
			field?.result && field.home === paragraphOf(run)
				? pageToken(field.code)
				: null;
		if (token && kid(run, "t")) {
			if (!field.said) run.before(textRun(run, token));
			field.said = true;
			run.remove();
			continue;
		}
		for (const part of Array.from(run.children)) {
			const now = open[open.length - 1];
			if (part.localName === "instrText" && now && !now.result)
				now.code += part.textContent ?? "";
			if (part.localName !== "fldChar") continue;
			const kind = wAttr(part, "fldCharType");
			if (kind === "begin") {
				open.push({
					code: "",
					result: false,
					said: false,
					home: paragraphOf(run),
				});
				const answer = formAnswer(part);
				if (answer) run.before(textRun(run, answer));
			} else if (kind === "separate" && now) now.result = true;
			else if (kind === "end") {
				const done = open.pop();
				// Never worked out by the app that wrote it: no result to replace.
				const missing = done && !done.said ? pageToken(done.code) : null;
				if (missing) run.before(textRun(run, missing));
			}
		}
	}
}

/** Maths the reader has no word for, in ones it has: what stands under
 * and over at once, a hat or an arrow over a letter, a box. Left alone,
 * the symbols inside were lost and the formula read as another one. */
function repairMath(root: Element) {
	const doc = root.ownerDocument;
	const make = (name: string, ...inside: Array<Element | undefined>) => {
		const el = doc.createElementNS(M, `m:${name}`);
		el.append(...inside.filter((c): c is Element => !!c));
		return el;
	};
	for (const el of all(root, M, "sSubSup"))
		el.replaceWith(
			make(
				"sSup",
				make("e", make("sSub", kid(el, "e"), kid(el, "sub"))),
				kid(el, "sup"),
			),
		);
	for (const el of all(root, M, "limUpp")) {
		const over = kid(el, "lim");
		el.replaceWith(
			make("sSup", kid(el, "e"), over && make("sup", ...over.children)),
		);
	}
	for (const el of all(root, M, "acc")) {
		const mark = kid(kid(el, "accPr"), "chr");
		const props = make("groupChrPr", make("chr"), make("vertJc"));
		props.children[0].setAttributeNS(
			M,
			"m:val",
			mark?.getAttributeNS(M, "val") || "\u0302",
		);
		props.children[1].setAttributeNS(M, "m:val", "bot");
		el.replaceWith(make("groupChr", props, kid(el, "e")));
	}
	for (const name of ["borderBox", "phant"])
		for (const el of all(root, M, name)) rename(el, M, "m:box");
	// The drawing asks these for their settings without looking whether
	// there are any: a formula with none stopped the whole document.
	for (const name of ["d", "groupChr", "bar"])
		for (const el of all(root, M, name))
			if (!kid(el, `${name}Pr`)) el.prepend(make(`${name}Pr`));
}

/** Words or rows put in, taken out or moved while changes were tracked.
 * (A change of looks alone is not one of them: there is nothing to show.) */
export const isTracked = (root: Element) =>
	["ins", "del", "moveFrom", "moveTo"].some(
		(name) => root.getElementsByTagNameNS(W, name).length > 0,
	);

const CHANGE = /^(ins|del)$/;
/** What may stand in a paragraph as its content. */
const CONTENT =
	/^(r|hyperlink|smartTag|sdt|ins|del|oMath|oMathPara|customXml)$/;

/** Changes the reader has no place for, put where it has one: inside a
 * link, and the end of a paragraph itself (two joined, one split). */
function placeChanges(root: Element) {
	for (const link of [
		...all(root, W, "hyperlink"),
		...all(root, W, "smartTag"),
	]) {
		const kids = Array.from(link.children);
		if (!kids.some((c) => CHANGE.test(c.localName))) continue;
		// One link for each stretch, inside its change.
		const around = (inside: Element[]) => {
			const own = link.cloneNode(false) as Element;
			own.append(...inside);
			return own;
		};
		const out: Element[] = [];
		let same: Element[] = [];
		for (const kid of kids) {
			if (!CHANGE.test(kid.localName)) {
				same.push(kid);
				continue;
			}
			if (same.length) out.push(around(same));
			same = [];
			const change = kid.cloneNode(false) as Element;
			change.append(around(Array.from(kid.children)));
			out.push(change);
		}
		if (same.length) out.push(around(same));
		link.replaceWith(...out);
	}
	for (const look of all(root, W, "rPr")) {
		const props = look.parentElement;
		if (props?.localName !== "pPr") continue;
		const mark = Array.from(look.children).find((c) =>
			CHANGE.test(c.localName),
		);
		const paragraph = props.parentElement;
		if (!mark || paragraph?.localName !== "p") continue;
		const content = Array.from(paragraph.children).filter((c) =>
			CONTENT.test(c.localName),
		);
		// A paragraph put in or taken out whole says so by its words.
		if (content.length && content.every((c) => c.localName === mark.localName))
			continue;
		const change = mark.cloneNode(false) as Element;
		change.append(textRun(look, "\u00b6"));
		paragraph.append(change);
	}
}

/** Rewrites one part of a document (its body, a header, its notes) in
 * place, as it reads once every tracked change is accepted; or with the
 * `changes` left in, to be drawn. Returns whether there was anything to
 * rewrite. */
export function repairXml(root: Element, changes = false): boolean {
	const doc = root.ownerDocument;
	let changed = false;
	const each = (name: string, act: (el: Element) => void) => {
		for (const el of all(root, W, name)) {
			act(el);
			changed = true;
		}
	};
	const replaceWithText = (name: string, text: string) =>
		each(name, (el) => {
			const t = doc.createElementNS(W, "w:t");
			t.textContent = text;
			el.replaceWith(t);
		});

	// Wrappers that say something about their content and are not read.
	for (const name of ["customXml", "dir", "bdo"])
		each(name, (el) => unwrap(el));
	each("fldSimple", (el) => {
		const token = pageToken(wAttr(el, "instr") ?? "");
		const first = kid(el, "r");
		if (token) el.replaceWith(textRun(first ?? el, token));
		else unwrap(el);
	});
	// Text moved to here is in the document, like text inserted here.
	each("moveTo", (el) => rename(el, W, "w:ins"));
	if (changes) {
		each("moveFrom", (el) => rename(el, W, "w:del"));
		placeChanges(root);
	}
	for (const el of all(root, W, "sdt"))
		if (
			/^(tbl|tr|hyperlink|smartTag)$/.test(el.parentElement?.localName ?? "")
		) {
			unwrap(el, kid(el, "sdtContent") ?? doc.createElementNS(W, "w:none"));
			changed = true;
		}
	for (const el of all(root, W, "ins"))
		if (/^(hyperlink|smartTag)$/.test(el.parentElement?.localName ?? "")) {
			unwrap(el);
			changed = true;
		}
	// A row deleted while changes were tracked is shown as Word shows the
	// finished text: not at all.
	for (const el of changes ? [] : all(root, W, "trPr"))
		if (kid(el, "del")) {
			el.parentElement?.remove();
			changed = true;
		}

	replaceWithText("noBreakHyphen", "\u2011");
	each("ptab", (el) => {
		// (A tab in a list of tab stops has no such name.)
		el.replaceWith(doc.createElementNS(W, "w:tab"));
	});
	each("cr", (el) => {
		el.replaceWith(doc.createElementNS(W, "w:br"));
	});
	each("dstrike", (el) => rename(el, W, "w:strike"));
	if (all(root, W, "fldChar").length) {
		repairFields(root);
		changed = true;
	}
	if (root.getElementsByTagNameNS(M, "*").length) {
		repairMath(root);
		changed = true;
	}
	return changed;
}
