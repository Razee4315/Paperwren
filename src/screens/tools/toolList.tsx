import { msg, t } from "@/lib/i18n";
import { wordsOf } from "@/lib/nameSearch";
import {
	Combine,
	Droplet,
	EyeOff,
	FileDown,
	FileImage,
	Hash,
	Highlighter,
	Images,
	LayoutGrid,
	LockKeyhole,
	LockKeyholeOpen,
	NotebookPen,
	Printer,
	RectangleHorizontal,
	ScanLine,
	Scissors,
	Signature,
	TextSearch,
} from "lucide-react";
import type { ReactNode } from "react";

export type ToolId =
	| "sign"
	| "scan"
	| "markup"
	| "blackout"
	| "compress"
	| "ocr"
	| "merge"
	| "organize"
	| "extract"
	| "images"
	| "pictures"
	| "numbers"
	| "watermark"
	| "protect"
	| "unlock";

/** Something a person can look for by the word they have for it. */
export interface Findable<Id extends string = string> {
	id: Id;
	icon: ReactNode;
	title: string;
	hint: string;
	/** What people also call it. Looked in, never shown. */
	words: string;
	actions?: string[];
}

/** The tools, as the list shows them. */
export const TOOLS: Findable<ToolId>[] = [
	{
		id: "sign",
		icon: <Signature size={22} />,
		title: msg("Fill & sign"),
		hint: msg("Fill in a form and sign it"),
		words: msg("sign signature signing fill form initials date stamp"),
		actions: [msg("Signature"), msg("Initials"), msg("Stamp"), msg("Date")],
	},
	{
		id: "scan",
		icon: <ScanLine size={22} />,
		title: msg("Scan a document"),
		hint: msg("Photos of paper as a clean, straight PDF"),
		words: msg("scan scanner camera photo paper receipt"),
	},
	{
		id: "markup",
		icon: <Highlighter size={22} />,
		title: msg("Mark up"),
		hint: msg("Write on a PDF, highlight words, add notes"),
		words: msg("highlight draw write annotate comment underline marker"),
	},
	{
		// Found by looking for it. In the list it is part of Mark up, which
		// it opens with this tool in hand.
		id: "blackout",
		icon: <RectangleHorizontal size={22} fill="currentColor" />,
		title: msg("Black out"),
		hint: msg("Hide something for good in a copy"),
		words: msg("hide redact black out cover censor number private"),
	},
	{
		id: "compress",
		icon: <FileDown size={22} />,
		title: msg("Compress PDF"),
		hint: msg("A smaller copy, easier to send"),
		words: msg("shrink smaller reduce compress size email"),
	},
	{
		id: "ocr",
		icon: <TextSearch size={22} />,
		title: msg("Read text"),
		hint: msg("Get the words from a PDF, a scan or a photo"),
		words: msg("copy text extract words recognize handwriting ocr"),
	},
	{
		id: "merge",
		icon: <Combine size={22} />,
		title: msg("Merge PDFs"),
		hint: msg("Put several PDFs together, in the order you choose"),
		words: msg("join combine merge put together one file add"),
	},
	{
		id: "organize",
		icon: <LayoutGrid size={22} />,
		title: msg("Organize pages"),
		hint: msg("Turn, move or take out pages"),
		words: msg("rotate turn reorder move delete remove pages"),
	},
	{
		id: "extract",
		icon: <Scissors size={22} />,
		title: msg("Split or extract pages"),
		hint: msg("Some pages as a new PDF, or every page as its own"),
		words: msg("split separate cut divide extract save pages"),
	},
	{
		id: "images",
		icon: <Images size={22} />,
		title: msg("Pictures to PDF"),
		hint: msg("Photos or scans as the pages of one PDF"),
		words: msg("photo picture image jpg jpeg png convert"),
	},
	{
		id: "pictures",
		icon: <FileImage size={22} />,
		title: msg("PDF to pictures"),
		hint: msg("Each page as a JPEG or PNG picture"),
		words: msg("photo picture image jpg jpeg png convert"),
	},
	{
		id: "numbers",
		icon: <Hash size={22} />,
		title: msg("Page numbers"),
		hint: msg("Number every page"),
		words: msg("number numbering count pages"),
	},
	{
		id: "watermark",
		icon: <Droplet size={22} />,
		title: msg("Watermark"),
		hint: msg("A word such as DRAFT across every page"),
		words: msg("stamp draft confidential logo"),
	},
	{
		id: "protect",
		icon: <LockKeyhole size={22} />,
		title: msg("Add a password"),
		hint: msg("A copy that asks for a password to open"),
		words: msg("lock protect encrypt secure password"),
	},
	{
		id: "unlock",
		icon: <LockKeyholeOpen size={22} />,
		title: msg("Remove a password"),
		hint: msg("A copy that opens without one, if you know it"),
		words: msg("unlock decrypt password"),
	},
];

/** Three things that are not tools of their own, found from the same
 * field: people look for them there. */
export const ALSO: Findable<"print" | "notes" | "hidden">[] = [
	{
		id: "hidden",
		icon: <EyeOff size={22} />,
		title: msg("Remove hidden details"),
		hint: msg("Save a copy without names, places and dates"),
		words: msg("author name hidden details metadata location private"),
	},
	{
		id: "print",
		icon: <Printer size={22} />,
		title: msg("Print a file"),
		hint: msg("Open the file, then choose Print in its menu"),
		words: msg("print printer printing"),
	},
	{
		id: "notes",
		icon: <NotebookPen size={22} />,
		title: msg("Notes"),
		hint: msg(
			"Type or write by hand. Notes stay on this device and save themselves.",
		),
		words: msg("note write memo list"),
	},
];

/** Said of every file here, so they find no tool on their own. */
const EVERYWHERE = new Set(["pdf", "pdfs", "file", "files"]);

/** Whether `typed` is the start of `word`, or `word` with an ending
 * ("signing"). Arabic joins its articles to a word, and Chinese has no
 * gaps between words: there it may be anywhere in it. */
const hits = (typed: string, word: string) =>
	word.startsWith(typed) ||
	(word.length > 3 &&
		typed.length - word.length <= 3 &&
		typed.startsWith(word)) ||
	(typed >= "\u0590" && word.includes(typed));

/**
 * The tools a search is for, the best first: a word of the name, then a
 * word people use for it, then, when `hints` are looked in, a word of
 * what it does. Every word typed has to be found. English is looked in
 * as well as the reader's language.
 */
export function findTools<T extends Findable>(
	tools: T[],
	query: string,
	hints = true,
): T[] {
	const typed = wordsOf(query).filter((word) => !EVERYWHERE.has(word));
	if (
		!typed.length ||
		(typed.length === 1 && typed[0] < "\u0590" && typed[0].length < 2)
	)
		return [];
	const ranked: Array<[number, T]> = [];
	for (const tool of tools) {
		const places = [tool.title, tool.words, ...(hints ? [tool.hint] : [])].map(
			(text) => [...wordsOf(t(text)), ...wordsOf(text)],
		);
		for (const label of tool.actions ?? [])
			places[1].push(...wordsOf(t(label)), ...wordsOf(label));
		const ranks = typed.map((one) =>
			places.findIndex((words) => words.some((word) => hits(one, word))),
		);
		if (!ranks.includes(-1)) ranked.push([Math.max(...ranks), tool]);
	}
	return ranked.sort((a, b) => a[0] - b[0]).map(([, tool]) => tool);
}
