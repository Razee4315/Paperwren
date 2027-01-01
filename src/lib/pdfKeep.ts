/**
 * What a new copy of a PDF keeps besides its pages. pdf-lib's
 * copyPages moves pages only: the form's field list, the bookmarks,
 * attached files, page labels, layers, language and title all stay in
 * the old file's catalog, and a copy made that way loses them. The
 * reader then sees fields they cannot fill and a document without its
 * contents list.
 *
 * Two ways in: `reorderInPlace` changes one file's own page list and
 * keeps the rest of it (Organize), and `assemble` builds a new file from
 * pages of one or more and carries the catalog's parts across (Merge,
 * Extract, Split). Both drop what points at a page that is gone, and
 * leave out objects nothing reaches any more, so a copy with fewer pages
 * is smaller too.
 *
 * pdf-lib is passed in, as the module the caller loaded when it ran.
 */

import type {
	PDFArray,
	PDFContext,
	PDFDict,
	PDFDocument,
	PDFObject,
	PDFPageLeaf,
	PDFRef,
} from "@cantoo/pdf-lib";
import { dropTags } from "./pdfTags";

type Lib = typeof import("@cantoo/pdf-lib");

/** One page of the result: which file and page, and how far to turn it
 * (degrees clockwise, on top of its own turn). */
export interface Pick {
	file: number;
	page: number;
	turn?: number;
}

// ---------- reading objects ----------

export function deref(L: Lib, ctx: PDFContext, o: PDFObject | undefined) {
	return o instanceof L.PDFRef ? ctx.lookup(o) : o;
}

export function dictOf(
	L: Lib,
	ctx: PDFContext,
	o: PDFObject | undefined,
): PDFDict | undefined {
	const v = deref(L, ctx, o);
	return v instanceof L.PDFDict ? v : undefined;
}

export function arrayOf(
	L: Lib,
	ctx: PDFContext,
	o: PDFObject | undefined,
): PDFArray | undefined {
	const v = deref(L, ctx, o);
	return v instanceof L.PDFArray ? v : undefined;
}

export function textOf(L: Lib, o: PDFObject | undefined): string | undefined {
	if (o instanceof L.PDFString || o instanceof L.PDFHexString)
		return o.decodeText();
	if (o instanceof L.PDFName) return o.decodeText();
	return undefined;
}

function numberOf(L: Lib, ctx: PDFContext, o: PDFObject | undefined) {
	const v = deref(L, ctx, o);
	return v instanceof L.PDFNumber ? v.asNumber() : undefined;
}

/** A name or number tree's leaves, in order: [key, value, the key as
 * the file writes it]. Keys are text for a name tree and numbers for a
 * number tree. A reader looks a name up by its bytes, so a tree written
 * again keeps each key as it was. */
function treeLeaves<K>(
	L: Lib,
	ctx: PDFContext,
	node: PDFObject | undefined,
	leaves: "Names" | "Nums",
	key: (o: PDFObject) => K | undefined,
	out: Array<[K, PDFObject, PDFObject]> = [],
	seen = new Set<PDFDict>(),
): Array<[K, PDFObject, PDFObject]> {
	const d = dictOf(L, ctx, node);
	if (!d || seen.has(d) || seen.size > 4096) return out;
	seen.add(d);
	const pairs = arrayOf(L, ctx, d.get(L.PDFName.of(leaves)));
	if (pairs)
		for (let i = 0; i + 1 < pairs.size(); i += 2) {
			const raw = deref(L, ctx, pairs.get(i)) as PDFObject;
			const k = key(raw);
			if (k !== undefined) out.push([k, pairs.get(i + 1), raw]);
		}
	const kids = arrayOf(L, ctx, d.get(L.PDFName.of("Kids")));
	if (kids)
		for (let i = 0; i < kids.size(); i++)
			treeLeaves(L, ctx, kids.get(i), leaves, key, out, seen);
	return out;
}

export function nameTree(L: Lib, ctx: PDFContext, node: PDFObject | undefined) {
	return treeLeaves(L, ctx, node, "Names", (o) => textOf(L, o));
}

/** A doc's named destinations, both the name tree and the old /Dests
 * dictionary, by name. */
export function destNames(L: Lib, doc: PDFDocument): Map<string, PDFObject> {
	const ctx = doc.context;
	const map = new Map<string, PDFObject>();
	const names = dictOf(L, ctx, doc.catalog.get(L.PDFName.of("Names")));
	if (names)
		for (const [k, v] of nameTree(L, ctx, names.get(L.PDFName.of("Dests"))))
			map.set(k, v);
	const old = dictOf(L, ctx, doc.catalog.get(L.PDFName.of("Dests")));
	if (old)
		for (const [k, v] of old.entries())
			if (!map.has(k.decodeText())) map.set(k.decodeText(), v);
	return map;
}

/** Where a destination goes, as an explicit [page, view...] array: a
 * name is looked up, and a dictionary gives its /D. */
export function explicitDest(
	L: Lib,
	ctx: PDFContext,
	names: Map<string, PDFObject>,
	dest: PDFObject | undefined,
): PDFArray | undefined {
	let v = deref(L, ctx, dest);
	const name = textOf(L, v);
	if (name !== undefined) v = deref(L, ctx, names.get(name));
	if (v instanceof L.PDFDict) v = deref(L, ctx, v.get(L.PDFName.of("D")));
	return v instanceof L.PDFArray ? v : undefined;
}

/** The destination of a link or bookmark: its /Dest, or the /D of a
 * GoTo action. `action` is that action's dictionary, when it is one. */
export function destOf(
	L: Lib,
	ctx: PDFContext,
	d: PDFDict,
): { dest?: PDFObject; action?: PDFDict } {
	const dest = d.get(L.PDFName.of("Dest"));
	if (dest) return { dest };
	const a = dictOf(L, ctx, d.get(L.PDFName.of("A")));
	if (a && a.get(L.PDFName.of("S")) === L.PDFName.of("GoTo"))
		return { dest: a.get(L.PDFName.of("D")), action: a };
	return {};
}

// ---------- copying between files ----------

/**
 * Copies objects from one file into another, as pdf-lib's copier does,
 * but with references it is told in advance: each page of the source
 * goes to its page in the result, or to null when the result leaves it
 * out. A link or a field that points at a page left out then points at
 * nothing, instead of pulling a copy of that page (and, through its
 * parent, the whole source) into the result.
 */
class Copier {
	private seen = new Map<PDFObject, PDFObject>();
	constructor(
		private L: Lib,
		readonly src: PDFContext,
		private dest: PDFContext,
		readonly refs: Map<PDFRef, PDFObject>,
	) {}

	copy = (o: PDFObject): PDFObject => {
		const { L } = this;
		if (o instanceof L.PDFRef) {
			const known = this.refs.get(o);
			if (known) return known;
			const ref = this.dest.nextRef();
			this.refs.set(o, ref);
			const value = this.src.lookup(o);
			this.dest.assign(ref, value ? this.copy(value) : L.PDFNull);
			return ref;
		}
		const done = this.seen.get(o);
		if (done) return done;
		if (o instanceof L.PDFDict) {
			const d = o.clone(this.dest);
			this.seen.set(o, d);
			for (const [k, v] of o.entries()) d.set(k, this.copy(v));
			return d;
		}
		if (o instanceof L.PDFArray) {
			const a = o.clone(this.dest);
			this.seen.set(o, a);
			for (let i = 0; i < o.size(); i++) a.set(i, this.copy(o.get(i)));
			return a;
		}
		if (o instanceof L.PDFStream) {
			const s = o.clone(this.dest);
			this.seen.set(o, s);
			for (const [k, v] of o.dict.entries()) s.dict.set(k, this.copy(v));
			return s;
		}
		return o.clone();
	};

	/** A page, with what it inherits from its parents written on it, and
	 * without the parent itself. */
	copyPage(leaf: PDFPageLeaf): PDFDict {
		const { L } = this;
		const own = leaf.clone();
		for (const key of L.PDFPageLeaf.InheritableEntries) {
			const name = L.PDFName.of(key);
			const value = own.getInheritableAttribute(name);
			if (!own.get(name) && value) own.set(name, value);
		}
		own.delete(L.PDFName.of("Parent"));
		return this.copy(own) as PDFDict;
	}
}

// ---------- fields ----------

/** The field a widget belongs to, at the top of its /Parent chain. */
function topField(L: Lib, ctx: PDFContext, ref: PDFRef): PDFRef {
	let at = ref;
	const seen = new Set<PDFRef>([ref]);
	for (;;) {
		const parent = dictOf(L, ctx, at)?.get(L.PDFName.of("Parent"));
		if (!(parent instanceof L.PDFRef) || seen.has(parent)) return at;
		seen.add(parent);
		at = parent;
	}
}

/** The widgets on a page, by reference. */
export function widgetsOn(L: Lib, ctx: PDFContext, page: PDFDict): PDFRef[] {
	const annots = arrayOf(L, ctx, page.get(L.PDFName.of("Annots")));
	const out: PDFRef[] = [];
	if (!annots) return out;
	for (let i = 0; i < annots.size(); i++) {
		const ref = annots.get(i);
		if (!(ref instanceof L.PDFRef)) continue;
		const d = dictOf(L, ctx, ref);
		if (d?.get(L.PDFName.of("Subtype")) === L.PDFName.of("Widget"))
			out.push(ref);
	}
	return out;
}

/** True for a field the form can name: it, or a parent, has a name or
 * a type. A widget alone has neither. */
function isField(L: Lib, ctx: PDFContext, ref: PDFRef): boolean {
	const d = dictOf(L, ctx, ref);
	return !!d && (d.has(L.PDFName.of("T")) || d.has(L.PDFName.of("FT")));
}

/** AcroForm can be empty even when a damaged page still has a widget
 * annotation. Check direct dictionaries as well as references. */
export function hasWidgets(L: Lib, doc: PDFDocument): boolean {
	const key = L.PDFName.of;
	return doc.getPages().some((page) => {
		const annots = arrayOf(L, doc.context, page.node.get(key("Annots")));
		return !!annots
			?.asArray()
			.some(
				(item) =>
					dictOf(L, doc.context, item)?.get(key("Subtype")) === key("Widget"),
			);
	});
}

/**
 * Trim a field's tree to the widgets `keep` accepts. False when nothing
 * of the field is left. A field that never had a widget is kept.
 */
function pruneField(
	L: Lib,
	ctx: PDFContext,
	ref: PDFObject,
	keep: (widget: PDFRef) => boolean,
	alive: Set<PDFRef>,
	depth = 0,
): boolean {
	const d = dictOf(L, ctx, ref);
	if (!d || depth > 32) return false;
	const kids = arrayOf(L, ctx, d.get(L.PDFName.of("Kids")));
	if (!kids || !kids.size()) {
		const widget = d.get(L.PDFName.of("Subtype")) === L.PDFName.of("Widget");
		const kept = !widget || !(ref instanceof L.PDFRef) || keep(ref);
		if (kept && ref instanceof L.PDFRef) alive.add(ref);
		return kept;
	}
	const left: PDFObject[] = [];
	for (let i = 0; i < kids.size(); i++) {
		const kid = kids.get(i);
		if (pruneField(L, ctx, kid, keep, alive, depth + 1)) left.push(kid);
	}
	if (!left.length) return false;
	if (left.length !== kids.size()) d.set(L.PDFName.of("Kids"), ctx.obj(left));
	if (ref instanceof L.PDFRef) alive.add(ref);
	return true;
}

/**
 * Put in the form's field list the fields of widgets on the doc's pages
 * that the list leaves out: pdf-lib (and so filling in) finds a field
 * only through the list, while pdf.js shows every widget. A copy made
 * by an older Paperwren has its widgets and no list at all. Returns how
 * many fields were added.
 */
export function adoptStrayFields(L: Lib, doc: PDFDocument): number {
	const ctx = doc.context;
	const tops: PDFRef[] = [];
	for (const page of doc.getPages())
		for (const w of widgetsOn(L, ctx, page.node)) {
			const top = topField(L, ctx, w);
			if (isField(L, ctx, top)) tops.push(top);
		}
	if (!tops.length) return 0;
	const form = doc.catalog.getOrCreateAcroForm();
	let fields = arrayOf(L, ctx, form.dict.get(L.PDFName.of("Fields")));
	if (!fields) {
		fields = ctx.obj([]);
		form.dict.set(L.PDFName.of("Fields"), fields);
	}
	const listed = new Set<PDFObject>(fields.asArray());
	let added = 0;
	for (const top of tops) {
		if (listed.has(top)) continue;
		listed.add(top);
		fields.push(top);
		added++;
	}
	return added;
}

// ---------- links ----------

/**
 * Take off a page's links that go to a page no longer there. `judge`
 * says, for a link's destination, to keep it, drop it, or point it at a
 * new explicit destination instead.
 */
function fixLinks(
	L: Lib,
	ctx: PDFContext,
	page: PDFDict,
	judge: (dest: PDFObject) => "keep" | "drop" | PDFArray,
) {
	const key = L.PDFName.of("Annots");
	const annots = arrayOf(L, ctx, page.get(key));
	if (!annots) return;
	const left: PDFObject[] = [];
	for (let i = 0; i < annots.size(); i++) {
		const a = annots.get(i);
		const d = dictOf(L, ctx, a);
		if (d?.get(L.PDFName.of("Subtype")) === L.PDFName.of("Link")) {
			const { dest, action } = destOf(L, ctx, d);
			if (dest) {
				const said = judge(dest);
				if (said === "drop") continue;
				if (said !== "keep") {
					if (action) action.set(L.PDFName.of("D"), said);
					else d.set(L.PDFName.of("Dest"), said);
				}
			}
		}
		left.push(a);
	}
	if (left.length !== annots.size()) page.set(key, ctx.obj(left));
}

// ---------- bookmarks ----------

interface Bookmark {
	title: PDFObject;
	/** An explicit destination in the result: [page, view...]. */
	target?: PDFObject[];
	action?: PDFObject;
	color?: PDFObject;
	flags?: PDFObject;
	open: boolean;
	kids: Bookmark[];
}

/**
 * A file's bookmarks, as they read in the result. A bookmark to a page
 * left out goes, and its own bookmarks move up into its place. `page`
 * says where a source page went (or undefined for gone); `copy` brings
 * an object across.
 */
function readBookmarks(
	L: Lib,
	doc: PDFDocument,
	first: PDFObject | undefined,
	page: (ref: PDFRef) => PDFRef | undefined,
	copy: (o: PDFObject) => PDFObject,
	names: Map<string, PDFObject>,
	seen: Set<PDFDict>,
	depth = 0,
): Bookmark[] {
	const ctx = doc.context;
	const out: Bookmark[] = [];
	if (depth > 64) return out;
	let at = dictOf(L, ctx, first);
	while (at && !seen.has(at) && seen.size < 100_000) {
		seen.add(at);
		const item = at;
		at = dictOf(L, ctx, item.get(L.PDFName.of("Next")));
		const hadKids = !!item.get(L.PDFName.of("First"));
		const kids = readBookmarks(
			L,
			doc,
			item.get(L.PDFName.of("First")),
			page,
			copy,
			names,
			seen,
			depth + 1,
		);
		const title = deref(L, ctx, item.get(L.PDFName.of("Title")));
		const mark: Bookmark = {
			title: title ? copy(title) : L.PDFString.of(""),
			color: item.get(L.PDFName.of("C")),
			flags: item.get(L.PDFName.of("F")),
			open: (numberOf(L, ctx, item.get(L.PDFName.of("Count"))) ?? 0) > 0,
			kids,
		};
		if (mark.color) mark.color = copy(mark.color);
		if (mark.flags) mark.flags = copy(mark.flags);
		const { dest } = destOf(L, ctx, item);
		const otherAction = item.get(L.PDFName.of("A"));
		if (dest !== undefined) {
			const target = explicitDest(L, ctx, names, dest);
			const first = target?.get(0);
			const to = first instanceof L.PDFRef ? page(first) : undefined;
			if (!target || !to) {
				// Gone with its page: its own bookmarks take its place.
				out.push(...kids);
				continue;
			}
			mark.target = [to, ...target.asArray().slice(1).map(copy)];
		} else if (otherAction) {
			// A web link or another kind of action: no page to lose.
			mark.action = copy(otherAction);
		} else if (hadKids && !kids.length) {
			// A heading whose bookmarks all went.
			continue;
		}
		out.push(mark);
	}
	return out;
}

/** Write bookmarks as the result's outline, in place of any it had. */
function writeBookmarks(L: Lib, doc: PDFDocument, marks: Bookmark[]) {
	const ctx = doc.context;
	const key = L.PDFName.of("Outlines");
	if (!marks.length) {
		doc.catalog.delete(key);
		return;
	}
	const write = (
		items: Bookmark[],
		parent: PDFRef,
	): { first: PDFRef; last: PDFRef; shown: number } => {
		const refs = items.map(() => ctx.nextRef());
		let shown = 0;
		items.forEach((m, i) => {
			const d = ctx.obj({}) as PDFDict;
			d.set(L.PDFName.of("Title"), m.title);
			d.set(L.PDFName.of("Parent"), parent);
			if (i > 0) d.set(L.PDFName.of("Prev"), refs[i - 1]);
			if (i < refs.length - 1) d.set(L.PDFName.of("Next"), refs[i + 1]);
			if (m.target) d.set(L.PDFName.of("Dest"), ctx.obj(m.target));
			else if (m.action) d.set(L.PDFName.of("A"), m.action);
			if (m.color) d.set(L.PDFName.of("C"), m.color);
			if (m.flags) d.set(L.PDFName.of("F"), m.flags);
			shown++;
			if (m.kids.length) {
				const sub = write(m.kids, refs[i]);
				d.set(L.PDFName.of("First"), sub.first);
				d.set(L.PDFName.of("Last"), sub.last);
				d.set(
					L.PDFName.of("Count"),
					L.PDFNumber.of(m.open ? sub.shown : -sub.shown),
				);
				if (m.open) shown += sub.shown;
			}
			ctx.assign(refs[i], d);
		});
		return { first: refs[0], last: refs[refs.length - 1], shown };
	};
	const root = ctx.nextRef();
	const top = write(marks, root);
	ctx.assign(
		root,
		ctx.obj({
			Type: "Outlines",
			First: top.first,
			Last: top.last,
			Count: top.shown,
		}),
	);
	doc.catalog.set(key, root);
}

// ---------- page labels ----------

interface Label {
	style?: PDFObject;
	prefix?: PDFObject;
	n: number;
}

/** Each page's label in a file with page labels ("iv", "A-3"); null
 * for a file without. */
function labelsOf(L: Lib, doc: PDFDocument, count: number): Label[] | null {
	const ctx = doc.context;
	const tree = doc.catalog.get(L.PDFName.of("PageLabels"));
	if (!tree) return null;
	const ranges = treeLeaves(L, ctx, tree, "Nums", (o) =>
		o instanceof L.PDFNumber ? o.asNumber() : undefined,
	).sort((a, b) => a[0] - b[0]);
	if (!ranges.length) return null;
	const out: Label[] = [];
	let r = -1;
	for (let i = 0; i < count; i++) {
		while (r + 1 < ranges.length && ranges[r + 1][0] <= i) r++;
		const d = r < 0 ? undefined : dictOf(L, ctx, ranges[r][1]);
		if (!d) {
			out.push({ style: L.PDFName.of("D"), n: i + 1 });
			continue;
		}
		const start = numberOf(L, ctx, d.get(L.PDFName.of("St"))) ?? 1;
		out.push({
			style: d.get(L.PDFName.of("S")),
			prefix: deref(L, ctx, d.get(L.PDFName.of("P"))),
			n: start + (i - ranges[r][0]),
		});
	}
	return out;
}

/** Write each page's label, a range for each run that counts on. */
function writeLabels(L: Lib, doc: PDFDocument, labels: Label[]) {
	const ctx = doc.context;
	const nums: PDFObject[] = [];
	let last: Label | undefined;
	labels.forEach((label, i) => {
		const same =
			last &&
			last.style === label.style &&
			textOf(L, last.prefix) === textOf(L, label.prefix) &&
			label.n === last.n + 1;
		last = label;
		if (same) return;
		const d = ctx.obj({}) as PDFDict;
		if (label.style) d.set(L.PDFName.of("S"), label.style);
		if (label.prefix) d.set(L.PDFName.of("P"), label.prefix);
		if (label.n !== 1) d.set(L.PDFName.of("St"), L.PDFNumber.of(label.n));
		nums.push(L.PDFNumber.of(i), d);
	});
	doc.catalog.set(L.PDFName.of("PageLabels"), ctx.obj({ Nums: nums }));
}

// ---------- unreachable objects ----------

/**
 * Forget every object the file no longer reaches from its catalog or
 * its information. pdf-lib writes all it holds, so the pages taken out
 * of a copy, and whatever only they used, would still be written.
 */
export function dropUnreachable(L: Lib, doc: PDFDocument) {
	const ctx = doc.context;
	const reached = new Set<PDFRef>();
	const t = ctx.trailerInfo;
	const stack: PDFObject[] = [t.Root, t.Info, t.Encrypt].filter(
		(o): o is PDFObject => !!o,
	);
	const looked = new Set<PDFObject>();
	while (stack.length) {
		const o = stack.pop() as PDFObject;
		if (o instanceof L.PDFRef) {
			if (reached.has(o)) continue;
			reached.add(o);
			const v = ctx.lookup(o);
			if (v) stack.push(v);
			continue;
		}
		if (looked.has(o)) continue;
		looked.add(o);
		if (o instanceof L.PDFDict) for (const [, v] of o.entries()) stack.push(v);
		else if (o instanceof L.PDFArray)
			for (let i = 0; i < o.size(); i++) stack.push(o.get(i));
		else if (o instanceof L.PDFStream) stack.push(o.dict);
	}
	for (const [ref] of ctx.enumerateIndirectObjects())
		if (!reached.has(ref)) ctx.delete(ref);
}

/** Count reachable file specifications once, including page annotations and
 * associated files outside the name tree. On a new page-only copy detach
 * the same references before dropUnreachable discards the payloads. Never
 * read or decompress the attached files. */
export function embeddedFiles(
	L: Lib,
	doc: PDFDocument,
	omit = false,
	files = new Map<PDFObject, PDFObject>(),
): number {
	const key = L.PDFName.of;
	const ctx = doc.context;
	const embeddedAction = (value: PDFObject | undefined) => {
		const action = dictOf(L, ctx, value);
		if (!action || action.get(key("S")) !== key("GoToE")) return false;
		// A target inside this PDF goes away with the attachments.
		// A reference into a separate, external PDF still works.
		const target = action.get(key("F"));
		const file = dictOf(L, ctx, target);
		// A shared file spec may already have been stripped on another path.
		return !target || !!(file && (file.has(key("EF")) || files.has(file)));
	};
	const seen = new Set<PDFObject>();
	const stack: PDFObject[] = [doc.catalog];
	while (stack.length) {
		const raw = stack.pop();
		const item = deref(L, ctx, raw);
		if (!raw || !item || seen.has(item)) continue;
		seen.add(item);
		if (item instanceof L.PDFArray) {
			for (let i = item.size() - 1; i >= 0; i--) {
				const child = item.get(i);
				if (omit) {
					const annotation = dictOf(L, ctx, child);
					const type = annotation?.get(key("Subtype"));
					if (
						type === key("FileAttachment") ||
						(type === key("Link") &&
							embeddedAction(annotation?.get(key("A")))) ||
						embeddedAction(child)
					) {
						item.remove(i);
						continue;
					}
				}
				stack.push(child);
			}
			continue;
		}
		const dict = item instanceof L.PDFStream ? item.dict : item;
		if (!(dict instanceof L.PDFDict)) continue;
		// Resource dictionaries can use names like /EF for arbitrary
		// resources. Only treat a file specification as an attachment.
		const ef = dictOf(L, ctx, dict.get(key("EF")));
		const isFile =
			ef &&
			(dict.get(key("Type")) === key("Filespec") ||
				["F", "UF", "DOS", "Unix", "Mac"].some((name) => ef.has(key(name))));
		if (isFile) files.set(dict, raw);
		const tree = dictOf(L, ctx, dict.get(key("EmbeddedFiles")));
		if (tree && !omit) {
			for (const [, spec] of nameTree(L, ctx, dict.get(key("EmbeddedFiles")))) {
				const file = deref(L, ctx, spec);
				if (file) files.set(file, spec);
			}
		}
		if (omit) {
			for (const action of ["A", "Next"])
				if (embeddedAction(dict.get(key(action)))) dict.delete(key(action));
			if (isFile) {
				dict.delete(key("EF"));
				dict.delete(key("RF"));
			}
			if (tree && (tree.has(key("Names")) || tree.has(key("Kids"))))
				dict.delete(key("EmbeddedFiles"));
			if (arrayOf(L, ctx, dict.get(key("AF")))) dict.delete(key("AF"));
			if (dict.get(key("Subtype")) === key("FileAttachment"))
				dict.delete(key("FS"));
		}
		for (const [, child] of dict.entries()) stack.push(child);
	}
	if (omit && doc.catalog.get(key("PageMode")) === key("UseAttachments"))
		doc.catalog.delete(key("PageMode"));
	return files.size;
}

/** Include also applies to files whose only reference was a pin on an
 * omitted page. Keep the original spec and streams and give those files
 * a name in the copy. Compute this once for a whole ZIP. */
export function extraAttachments(L: Lib, doc: PDFDocument) {
	const files = new Map<PDFObject, PDFObject>();
	embeddedFiles(L, doc, false, files);
	const key = L.PDFName.of;
	const ctx = doc.context;
	const names = dictOf(L, ctx, doc.catalog.get(key("Names")));
	for (const [, spec] of nameTree(L, ctx, names?.get(key("EmbeddedFiles")))) {
		const file = deref(L, ctx, spec);
		if (file) files.delete(file);
	}
	const extra: Array<[string, PDFObject]> = [];
	for (const [file, spec] of files) {
		if (!(file instanceof L.PDFDict)) continue;
		const name =
			textOf(L, deref(L, ctx, file.get(key("UF")))) ||
			textOf(L, deref(L, ctx, file.get(key("F"))));
		extra.push([name || `file-${extra.length + 1}`, spec]);
	}
	return extra;
}

// ---------- one file, changed in place ----------

/**
 * Put a file's pages in a new order, turned, leaving out those not
 * picked, and keep the rest of the file: its form, bookmarks, attached
 * files, labels, layers, language and tags. What points at a page left
 * out goes with it. Each page may be picked once.
 */
export function reorderInPlace(
	L: Lib,
	doc: PDFDocument,
	picks: Array<{ page: number; turn?: number }>,
) {
	const ctx = doc.context;
	const pages = doc.getPages();
	const names = destNames(L, doc);
	const labels = labelsOf(L, doc, pages.length);
	const Parent = L.PDFName.of("Parent");
	const Rotate = L.PDFName.of("Rotate");

	const keptRefs = new Set<PDFRef>();
	const order: PDFRef[] = [];
	for (const pick of picks) {
		const page = pages[pick.page];
		if (!page || keptRefs.has(page.ref)) continue;
		keptRefs.add(page.ref);
		order.push(page.ref);
		// What the page inherits is written on it: its parents go.
		const leaf = page.node;
		for (const key of L.PDFPageLeaf.InheritableEntries) {
			const name = L.PDFName.of(key);
			const value = leaf.getInheritableAttribute(name);
			if (!leaf.get(name) && value) leaf.set(name, value);
		}
		const was = numberOf(L, ctx, leaf.get(Rotate)) ?? 0;
		const turn = ((((was + (pick.turn ?? 0)) % 360) + 360) % 360) | 0;
		if (turn) leaf.set(Rotate, L.PDFNumber.of(turn));
		else leaf.delete(Rotate);
	}
	const removed = new Set<PDFRef>(
		pages.map((p) => p.ref).filter((r) => !keptRefs.has(r)),
	);
	const changedOrder =
		removed.size > 0 || order.some((ref, i) => pages[i]?.ref !== ref);

	// One flat page list, in the new order.
	const root = doc.catalog.Pages();
	const rootRef = doc.catalog.get(L.PDFName.of("Pages")) as PDFRef;
	root.set(L.PDFName.of("Kids"), ctx.obj(order));
	root.set(L.PDFName.of("Count"), L.PDFNumber.of(order.length));
	for (const ref of order) dictOf(L, ctx, ref)?.set(Parent, rootRef);

	if (removed.size) {
		const gone = (first: PDFObject | undefined) =>
			first instanceof L.PDFRef && removed.has(first);
		// Fields: widgets on pages taken out go, and fields left empty.
		const onRemoved = new Set<PDFRef>();
		const onKept = new Set<PDFRef>();
		for (const p of pages)
			for (const w of widgetsOn(L, ctx, p.node))
				(removed.has(p.ref) ? onRemoved : onKept).add(w);
		const form = dictOf(L, ctx, doc.catalog.get(L.PDFName.of("AcroForm")));
		const fields = form && arrayOf(L, ctx, form.get(L.PDFName.of("Fields")));
		if (form && fields) {
			const keep = (w: PDFRef) =>
				onKept.has(w) ||
				(!onRemoved.has(w) && !gone(dictOf(L, ctx, w)?.get(L.PDFName.of("P"))));
			const alive = new Set<PDFRef>();
			const left = fields
				.asArray()
				.filter((f) => pruneField(L, ctx, f, keep, alive));
			form.set(L.PDFName.of("Fields"), ctx.obj(left));
			const order = arrayOf(L, ctx, form.get(L.PDFName.of("CO")));
			if (order)
				form.set(
					L.PDFName.of("CO"),
					ctx.obj(
						order
							.asArray()
							.filter((f) => !(f instanceof L.PDFRef) || alive.has(f)),
					),
				);
		}
		// Links to pages taken out.
		const judge = (dest: PDFObject) =>
			gone(explicitDest(L, ctx, names, dest)?.get(0)) ? "drop" : "keep";
		for (const ref of order) {
			const page = dictOf(L, ctx, ref);
			if (page) fixLinks(L, ctx, page, judge);
		}
		// Named destinations to pages taken out.
		const nameDict = dictOf(L, ctx, doc.catalog.get(L.PDFName.of("Names")));
		const destTree = nameDict?.get(L.PDFName.of("Dests"));
		if (nameDict && destTree) {
			const flat: PDFObject[] = [];
			for (const [, v, raw] of nameTree(L, ctx, destTree))
				if (!gone(explicitDest(L, ctx, names, v)?.get(0))) flat.push(raw, v);
			nameDict.set(L.PDFName.of("Dests"), ctx.obj({ Names: flat }));
		}
		const oldDests = dictOf(L, ctx, doc.catalog.get(L.PDFName.of("Dests")));
		if (oldDests)
			for (const [k, v] of oldDests.entries())
				if (gone(explicitDest(L, ctx, names, v)?.get(0))) oldDests.delete(k);
		// Tags of pages taken out: they name their page, and would keep all
		// of it in the file.
		dropTags(L, doc, removed);
		// An opening view on a page taken out.
		const opening = doc.catalog.get(L.PDFName.of("OpenAction"));
		if (opening) {
			const d = dictOf(L, ctx, opening);
			const dest = d ? destOf(L, ctx, d).dest : opening;
			if (dest && gone(explicitDest(L, ctx, names, dest)?.get(0)))
				doc.catalog.delete(L.PDFName.of("OpenAction"));
		}
	}

	if (changedOrder) {
		// Bookmarks, rebuilt without those to pages taken out.
		const outlines = dictOf(L, ctx, doc.catalog.get(L.PDFName.of("Outlines")));
		if (outlines && removed.size)
			writeBookmarks(
				L,
				doc,
				readBookmarks(
					L,
					doc,
					outlines.get(L.PDFName.of("First")),
					(ref) => (removed.has(ref) ? undefined : ref),
					(o) => o,
					names,
					new Set(),
				),
			);
		// Labels follow their pages.
		if (labels) {
			const at = new Map(pages.map((p, i) => [p.ref, i]));
			writeLabels(
				L,
				doc,
				order.map((ref) => labels[at.get(ref) ?? 0]),
			);
		}
		// An XFA form describes the old page order; the plain form stays.
		const form = dictOf(L, ctx, doc.catalog.get(L.PDFName.of("AcroForm")));
		form?.delete(L.PDFName.of("XFA"));
		doc.catalog.delete(L.PDFName.of("NeedsRendering"));
	}
	for (const ref of removed) ctx.delete(ref);
	dropUnreachable(L, doc);
}

// ---------- a new file from pages of several ----------

const KEEP_INFO = ["Title", "Author", "Subject", "Keywords"];
const KEEP_CATALOG = ["Lang", "PageMode", "PageLayout", "ViewerPreferences"];

/**
 * A new file from pages of one or more, in the picked order, turned,
 * with what of each file still applies: the fields of the pages taken
 * (a name another file already uses gets a number after it, so the two
 * are not filled in together), bookmarks to the pages taken, attached
 * files, page labels and layers. The first file gives the title,
 * author and language. Tags for assistive technology, document-level
 * scripts and the opening view are not carried across.
 */
export function assemble(
	L: Lib,
	docs: PDFDocument[],
	picks: Pick[],
	out: PDFDocument,
	includeAttachments = true,
	extra: Array<[string, PDFObject]> = [],
) {
	const ctx = out.context;
	const sources = docs.map((doc) => ({
		doc,
		pages: doc.getPages(),
		names: destNames(L, doc),
	}));
	// Where each source page lands first, decided before anything is
	// copied, so links between pages taken are kept.
	const first = sources.map(() => new Map<PDFRef, PDFRef>());
	const placed: Array<{ ref: PDFRef; pick: Pick; group: number }> = [];
	const taken = new Set<PDFRef>();
	interface Group {
		file: number;
		copier: Copier;
		pages: PDFRef[];
	}
	const groups: Group[] = [];
	const seed = (file: number, own?: [PDFRef, PDFRef]) => {
		const refs = new Map<PDFRef, PDFObject>();
		for (const p of sources[file].pages)
			refs.set(p.ref, first[file].get(p.ref) ?? L.PDFNull);
		if (own) refs.set(own[0], own[1]);
		return refs;
	};
	for (const pick of picks) {
		const src = sources[pick.file]?.pages[pick.page];
		if (!src) continue;
		if (!first[pick.file].has(src.ref)) {
			first[pick.file].set(src.ref, ctx.nextRef());
		}
	}
	const mainGroup = new Map<number, number>();
	for (const pick of picks) {
		const source = sources[pick.file];
		const src = source?.pages[pick.page];
		if (!src) continue;
		const firstRef = first[pick.file].get(src.ref) as PDFRef;
		const already = taken.has(firstRef);
		let group: number;
		let ref: PDFRef;
		if (!already) {
			ref = firstRef;
			let g = mainGroup.get(pick.file);
			if (g === undefined) {
				g = groups.length;
				mainGroup.set(pick.file, g);
				groups.push({
					file: pick.file,
					copier: new Copier(L, source.doc.context, ctx, seed(pick.file)),
					pages: [],
				});
			}
			group = g;
		} else {
			// The same page again: a copy of its own, fields and all.
			ref = ctx.nextRef();
			group = groups.length;
			groups.push({
				file: pick.file,
				copier: new Copier(
					L,
					source.doc.context,
					ctx,
					seed(pick.file, [src.ref, ref]),
				),
				pages: [],
			});
		}
		const node = groups[group].copier.copyPage(src.node);
		const was = numberOf(L, ctx, node.get(L.PDFName.of("Rotate"))) ?? 0;
		const turn = ((((was + (pick.turn ?? 0)) % 360) + 360) % 360) | 0;
		if (turn) node.set(L.PDFName.of("Rotate"), L.PDFNumber.of(turn));
		else node.delete(L.PDFName.of("Rotate"));
		ctx.assign(ref, node);
		groups[group].pages.push(ref);
		placed.push({ ref, pick, group });
		taken.add(ref);
	}
	if (!placed.length) return;

	// The page list.
	const root = out.catalog.Pages();
	const rootRef = out.catalog.get(L.PDFName.of("Pages")) as PDFRef;
	root.set(L.PDFName.of("Kids"), ctx.obj(placed.map((p) => p.ref)));
	root.set(L.PDFName.of("Count"), L.PDFNumber.of(placed.length));
	for (const { ref } of placed)
		dictOf(L, ctx, ref)?.set(L.PDFName.of("Parent"), rootRef);

	// Links: to a page left out, gone; by name, made explicit.
	for (const g of groups) {
		const { doc, names } = sources[g.file];
		const judge = (dest: PDFObject): "keep" | "drop" | PDFArray => {
			const v = deref(L, ctx, dest);
			if (textOf(L, v) !== undefined) {
				const target = explicitDest(L, doc.context, names, v);
				if (!target) return "drop";
				const moved = g.copier.copy(target) as PDFArray;
				return moved.get(0) === L.PDFNull ? "drop" : moved;
			}
			const target = explicitDest(L, ctx, new Map(), v);
			return target?.get(0) === L.PDFNull ? "drop" : "keep";
		};
		for (const ref of g.pages) {
			const page = dictOf(L, ctx, ref);
			if (page) fixLinks(L, ctx, page, judge);
		}
	}

	// The form: the fields of the widgets on the pages taken.
	const onPages = new Set<PDFRef>();
	for (const { ref } of placed) {
		const page = dictOf(L, ctx, ref);
		if (page) for (const w of widgetsOn(L, ctx, page)) onPages.add(w);
	}
	const fields: PDFRef[] = [];
	const used = new Set<string>();
	const T = L.PDFName.of("T");
	for (const g of groups) {
		const tops: PDFRef[] = [];
		for (const ref of g.pages) {
			const page = dictOf(L, ctx, ref);
			if (!page) continue;
			for (const w of widgetsOn(L, ctx, page)) {
				const top = topField(L, ctx, w);
				if (isField(L, ctx, top) && !tops.includes(top)) tops.push(top);
			}
		}
		const mine = new Set<string>();
		for (const top of tops) {
			if (!pruneField(L, ctx, top, (w) => onPages.has(w), new Set())) continue;
			const d = dictOf(L, ctx, top);
			const name = textOf(L, d?.get(T));
			if (d && name !== undefined) {
				let unique = name;
				for (let n = 2; used.has(unique); n++) unique = `${name}_${n}`;
				if (unique !== name) d.set(T, L.PDFHexString.fromText(unique));
				mine.add(unique);
			}
			fields.push(top);
		}
		for (const name of mine) used.add(name);
	}
	if (fields.length) {
		const form = ctx.obj({ Fields: fields }) as PDFDict;
		let resources: PDFDict | undefined;
		for (const g of groups) {
			const from = dictOf(
				L,
				g.copier.src,
				sources[g.file].doc.catalog.get(L.PDFName.of("AcroForm")),
			);
			if (!from) continue;
			const da = from.get(L.PDFName.of("DA"));
			if (da && !form.has(L.PDFName.of("DA")))
				form.set(L.PDFName.of("DA"), g.copier.copy(da));
			if (
				deref(L, g.copier.src, from.get(L.PDFName.of("NeedAppearances"))) ===
				L.PDFBool.True
			)
				form.set(L.PDFName.of("NeedAppearances"), L.PDFBool.True);
			const dr = dictOf(L, g.copier.src, from.get(L.PDFName.of("DR")));
			if (!dr) continue;
			const copied = dictOf(L, ctx, g.copier.copy(dr));
			if (!copied) continue;
			if (!resources) {
				resources = copied;
				continue;
			}
			// Fonts the later files' fields name, added to the first's.
			for (const [kind, value] of copied.entries()) {
				const add = dictOf(L, ctx, value);
				const into = dictOf(L, ctx, resources.get(kind));
				if (!into) {
					resources.set(kind, value);
					continue;
				}
				if (add)
					for (const [k, v] of add.entries()) if (!into.has(k)) into.set(k, v);
			}
		}
		if (resources) form.set(L.PDFName.of("DR"), resources);
		out.catalog.set(L.PDFName.of("AcroForm"), ctx.register(form));
	}

	// Bookmarks to the pages taken, each file's after the one before.
	const marks: Bookmark[] = [];
	for (const [file, g] of mainGroup) {
		const { doc, names } = sources[file];
		const outlines = dictOf(
			L,
			doc.context,
			doc.catalog.get(L.PDFName.of("Outlines")),
		);
		if (!outlines) continue;
		const copier = groups[g].copier;
		marks.push(
			...readBookmarks(
				L,
				doc,
				outlines.get(L.PDFName.of("First")),
				(ref) => first[file].get(ref),
				copier.copy,
				names,
				new Set(),
			),
		);
	}
	writeBookmarks(L, out, marks);

	// Attached files, from every file, each name once.
	const files: Array<[string, PDFObject, PDFObject]> = [];
	const fileNames = new Set<string>();
	const associated: PDFObject[] = [];
	for (const [file, g] of mainGroup) {
		if (!includeAttachments) break;
		const { doc } = sources[file];
		const copy = groups[g].copier.copy;
		// A PDF/A invoice may only have an associated file in the catalog.
		const af = arrayOf(L, doc.context, doc.catalog.get(L.PDFName.of("AF")));
		if (af) for (const spec of af.asArray()) associated.push(copy(spec));
		const names = dictOf(
			L,
			doc.context,
			doc.catalog.get(L.PDFName.of("Names")),
		);
		if (!names) continue;
		for (const [name, spec, raw] of nameTree(
			L,
			doc.context,
			names.get(L.PDFName.of("EmbeddedFiles")),
		)) {
			let unique = name;
			for (let n = 2; fileNames.has(unique); n++) unique = `${name} (${n})`;
			fileNames.add(unique);
			const key = unique === name ? copy(raw) : L.PDFHexString.fromText(unique);
			files.push([unique, copy(spec), key]);
		}
	}
	// Only a single-source extraction can request additional file specs.
	if (includeAttachments && sources.length === 1 && extra.length) {
		const copy = groups[0].copier.copy;
		for (const [name, spec] of extra) {
			let unique = name;
			for (let n = 2; fileNames.has(unique); n++) unique = `${name} (${n})`;
			fileNames.add(unique);
			files.push([unique, copy(spec), L.PDFHexString.fromText(unique)]);
		}
	}
	if (associated.length)
		out.catalog.set(L.PDFName.of("AF"), ctx.obj(associated));
	if (files.length) {
		files.sort((a, b) => (a[0] < b[0] ? -1 : a[0] > b[0] ? 1 : 0));
		out.catalog.set(
			L.PDFName.of("Names"),
			ctx.obj({
				EmbeddedFiles: {
					Names: files.flatMap(([, v, key]) => [key, v]),
				},
			}),
		);
	}

	// Page labels, when any file has them; a page of a file without
	// them is numbered as it was there.
	const labelled = sources.map((s) => labelsOf(L, s.doc, s.pages.length));
	if (labelled.some(Boolean)) {
		writeLabels(
			L,
			out,
			placed.map(({ pick, group }) => {
				const label = labelled[pick.file]?.[pick.page] ?? {
					style: L.PDFName.of("D"),
					n: pick.page + 1,
				};
				const copy = groups[group].copier.copy;
				return {
					n: label.n,
					style: label.style && copy(label.style),
					prefix: label.prefix && copy(label.prefix),
				};
			}),
		);
	}

	// Layers: each file's, so content marked with one keeps its switch.
	let layers: PDFDict | undefined;
	for (const [file, g] of mainGroup) {
		const { doc } = sources[file];
		const oc = dictOf(
			L,
			doc.context,
			doc.catalog.get(L.PDFName.of("OCProperties")),
		);
		if (!oc) continue;
		const copied = dictOf(L, ctx, groups[g].copier.copy(oc));
		if (!copied) continue;
		if (!layers) {
			layers = copied;
			continue;
		}
		const join = (into: PDFDict, from: PDFDict, key: string) => {
			const add = arrayOf(L, ctx, from.get(L.PDFName.of(key)));
			if (!add) return;
			const was = arrayOf(L, ctx, into.get(L.PDFName.of(key)));
			if (was) for (const o of add.asArray()) was.push(o);
			else into.set(L.PDFName.of(key), add);
		};
		join(layers, copied, "OCGs");
		const into = dictOf(L, ctx, layers.get(L.PDFName.of("D")));
		const from = dictOf(L, ctx, copied.get(L.PDFName.of("D")));
		if (into && from)
			for (const key of ["Order", "ON", "OFF"]) join(into, from, key);
	}
	if (layers) out.catalog.set(L.PDFName.of("OCProperties"), layers);

	// The first file's title, author and language.
	const lead = groups[0];
	const leadDoc = sources[lead.file].doc;
	const info = dictOf(L, leadDoc.context, leadDoc.context.trailerInfo.Info);
	const outInfo = dictOf(L, ctx, ctx.trailerInfo.Info);
	if (info && outInfo)
		for (const key of KEEP_INFO) {
			const v = info.get(L.PDFName.of(key));
			if (v) outInfo.set(L.PDFName.of(key), lead.copier.copy(v));
		}
	for (const key of KEEP_CATALOG) {
		const v = leadDoc.catalog.get(L.PDFName.of(key));
		if (v) out.catalog.set(L.PDFName.of(key), lead.copier.copy(v));
	}
	if (!includeAttachments) embeddedFiles(L, out, true);
	dropUnreachable(L, out);
	if (!includeAttachments) {
		// An unconventional reference still reaches a file payload. Stop
		// instead of labelling the copy attachment-free.
		for (const [, o] of ctx.enumerateIndirectObjects())
			if (
				o instanceof L.PDFStream &&
				o.dict.get(L.PDFName.of("Type")) === L.PDFName.of("EmbeddedFile")
			)
				throw new Error("Embedded file still referenced");
	}
}
