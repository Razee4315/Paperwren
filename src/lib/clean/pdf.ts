/**
 * A PDF without what it says about its maker: its information list, its
 * XMP records (the document's and any page's or picture's own), what the
 * app that made it kept for itself, and the details inside its photos.
 * The pages are drawn from the same instructions as before.
 */
import type {
	PDFDict as Dict,
	PDFObject,
	PDFRawStream as RawStream,
} from "@cantoo/pdf-lib";
import { unzlibSync } from "fflate";
import { dropUnreachable } from "../pdfKeep";
import { ToolError, digitallySigned, isProtected, open } from "../pdfTools";
import { cleanPicture, pictureKind } from "./pictures";
import { CleanError, type Cleaned, Findings, LABEL, STAYS } from "./types";

const INFO: Record<string, string> = {
	Title: LABEL.title,
	Author: LABEL.author,
	Subject: LABEL.subject,
	Creator: LABEL.software,
	Producer: LABEL.software,
	CreationDate: LABEL.created,
	ModDate: LABEL.changed,
};

export async function cleanPdf(source: Uint8Array): Promise<Cleaned> {
	if (digitallySigned(source)) throw new CleanError("signed");
	const L = await import("@cantoo/pdf-lib");
	const doc = await open(source).catch((err) => {
		throw new CleanError(
			err instanceof ToolError && err.reason === "password"
				? "locked"
				: "unreadable",
		);
	});
	const { context } = doc;
	const limits = isProtected(source);
	// A damaged file can read one way here and another where it is opened:
	// the copy could then say something else than the page did.
	const { canSign } = await import("../sign/pades");
	if ((await canSign(source)).blocker === "damaged")
		throw new CleanError("unreadable");
	const key = (name: string) => L.PDFName.of(name);
	const found = new Findings();
	const inPictures = new Findings();
	const stays = new Set<string>();

	const info = context.lookup(context.trailerInfo.Info);
	if (info instanceof L.PDFDict)
		for (const [name, raw] of info.entries()) {
			const value = context.lookup(raw);
			const label = INFO[name.decodeText()];
			if (!(value instanceof L.PDFString || value instanceof L.PDFHexString)) {
				if (name.decodeText() !== "Trapped") found.add(LABEL.other);
				continue;
			}
			if (!label) {
				found.add(LABEL.other);
				continue;
			}
			if (label === LABEL.created || label === LABEL.changed) {
				try {
					found.add(label, value.decodeDate());
				} catch {
					found.add(LABEL.other);
				}
			} else found.add(label, value.decodeText());
		}
	context.trailerInfo.Info = undefined;
	context.trailerInfo.ID = undefined;

	const strip = (dict: Dict) => {
		for (const name of ["Metadata", "PieceInfo", "LastModified", "CreatorInfo"])
			if (dict.has(key(name))) {
				dict.delete(key(name));
				found.add(LABEL.other);
			}
		if (dict.has(key("EmbeddedFiles")) || dict.has(key("EF")))
			stays.add(STAYS.attached);
		const kind = dict.get(key("Subtype"));
		if (kind === key("FileAttachment")) stays.add(STAYS.attached);
		// A mark or a comment, with the name of who made it.
		if (dict.has(key("T")) && dict.has(key("Rect")) && kind !== key("Widget"))
			stays.add(STAYS.comments);
	};
	const walk = (value: PDFObject | undefined) => {
		if (value instanceof L.PDFDict) {
			strip(value);
			for (const [, inner] of value.entries()) walk(inner);
		} else if (value instanceof L.PDFArray)
			for (const inner of value.asArray()) walk(inner);
	};
	/** The photo a stream holds, "unread" when it is packed in a way that
	 * can't be opened here, or null when it holds none. */
	const photoIn = (stream: RawStream): Uint8Array | "unread" | null => {
		const filter = stream.dict.lookup(key("Filter"));
		const steps =
			filter instanceof L.PDFArray
				? filter.asArray().map((f) => String(context.lookup(f)))
				: [String(filter)];
		const last = steps.pop();
		if (last === "/JPXDecode") {
			const text = new TextDecoder("latin1").decode(stream.contents);
			return /<x:xmpmeta|Exif\0/.test(text) ? "unread" : null;
		}
		if (last !== "/DCTDecode" && last !== "/DCT") return null;
		if (!steps.length) return stream.contents;
		if (steps.some((s) => s !== "/FlateDecode" && s !== "/Fl")) return "unread";
		try {
			return steps.reduce((data) => unzlibSync(data), stream.contents);
		} catch {
			return "unread";
		}
	};
	for (const [ref, object] of context.enumerateIndirectObjects()) {
		if (!(object instanceof L.PDFStream)) {
			walk(object);
			continue;
		}
		walk(object.dict);
		if (!(object instanceof L.PDFRawStream)) continue;
		const photo = photoIn(object);
		if (photo === "unread") stays.add(STAYS.pictures);
		if (!photo || photo === "unread" || !pictureKind(photo)) continue;
		const inside = new Findings();
		try {
			const cleaned = cleanPicture(photo, inside);
			if (!inside.list.length) continue;
			for (const f of inside.list) inPictures.add(f.label, f.value);
			const dict = object.dict.clone(context);
			dict.set(key("Length"), L.PDFNumber.of(cleaned.length));
			// Only the photo's own packing is left, and what it needs to know.
			dict.set(key("Filter"), key("DCTDecode"));
			const how = object.dict.lookup(key("DecodeParms"));
			if (how instanceof L.PDFArray) {
				const last = how.lookup(how.size() - 1);
				if (last instanceof L.PDFDict) dict.set(key("DecodeParms"), last);
				else dict.delete(key("DecodeParms"));
			}
			context.assign(ref, L.PDFRawStream.of(dict, cleaned));
		} catch {
			stays.add(STAYS.pictures);
		}
	}
	if (inPictures.list.length) found.add(LABEL.pictures);
	// What was let go of (and anything an earlier save left behind) is not
	// written.
	dropUnreachable(L, doc);
	return {
		bytes: await doc.save({
			useObjectStreams: true,
			updateFieldAppearances: false,
		}),
		found: found.list,
		stays: [...stays],
		limits,
	};
}
