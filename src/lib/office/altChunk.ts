/**
 * A page put into a Word file whole (w:altChunk). Word turns it into the
 * document's own text when it opens the file; many websites and programs
 * make files that hold nothing else, and those opened empty.
 *
 * Only its words are taken: paragraphs, headings, lists, tables, bold and
 * italic, made into the nodes docx-preview draws. The page's own markup
 * never reaches the screen, its styles and scripts are not read, and
 * nothing it names is fetched (a document made by DOMParser does none of
 * that).
 */
import { t } from "@/lib/i18n";
import { extractRtf } from "./rtf";

/** As docx-preview writes them. */
export interface ChunkNode {
	type: string;
	className?: string;
	cssStyle?: Record<string, string>;
	children?: ChunkNode[];
	text?: string;
	break?: string;
	span?: number;
	columns?: unknown[];
}

interface Look {
	bold?: boolean;
	italic?: boolean;
	underline?: boolean;
	strike?: boolean;
}

const SKIP =
	/^(script|style|head|title|template|noscript|iframe|object|embed|svg|canvas|audio|video|select|textarea|input|button|link|meta|base)$/;
const BLOCK =
	/^(address|article|aside|blockquote|body|center|dd|details|div|dl|dt|fieldset|figcaption|figure|footer|form|h[1-6]|header|hr|html|legend|li|main|nav|ol|p|pre|section|summary|table|ul)$/;
const LOOKS: Record<string, keyof Look> = {
	b: "bold",
	strong: "bold",
	th: "bold",
	i: "italic",
	em: "italic",
	u: "underline",
	ins: "underline",
	s: "strike",
	strike: "strike",
	del: "strike",
};
/** Heading sizes, in points: what Word gives h1 to h6. */
const SIZES = [24, 18, 13.5, 12, 10, 8];
const MAX_DEPTH = 200;

const latin1 = (bytes: Uint8Array) => {
	const parts: string[] = [];
	for (let i = 0; i < bytes.length; i += 0x8000)
		parts.push(String.fromCharCode(...bytes.subarray(i, i + 0x8000)));
	return parts.join("");
};

/** The words of a page, by the alphabet it names, or else UTF-8 where it
 * is that, or else Western. */
function wordsOf(bytes: Uint8Array, named?: string): string {
	if (bytes[0] === 0xff && bytes[1] === 0xfe)
		return new TextDecoder("utf-16le").decode(bytes);
	if (bytes[0] === 0xfe && bytes[1] === 0xff)
		return new TextDecoder("utf-16be").decode(bytes);
	const label =
		named ||
		/<(?:meta|\?xml)\b[^>]*?(?:charset|encoding)\s*=\s*["']?([\w-]+)/i.exec(
			latin1(bytes.subarray(0, 2048)),
		)?.[1];
	try {
		// (A page that says UTF-16 in letters a byte long is not in it.)
		if (label && !/^utf-?16/i.test(label))
			return new TextDecoder(label).decode(bytes);
		return new TextDecoder("utf-8", { fatal: true }).decode(bytes);
	} catch {
		return new TextDecoder("windows-1252").decode(bytes);
	}
}

/** The page inside a web archive (.mht), which is written as a mail is. */
function archived(
	source: string,
	depth = 0,
): { bytes: Uint8Array; charset?: string } | null {
	const gap = /\r?\n\r?\n/.exec(source);
	if (!gap || depth > 8) return null;
	const heads = source.slice(0, gap.index).replace(/\r?\n[ \t]+/g, " ");
	const body = source.slice(gap.index + gap[0].length);
	const head = (name: string) =>
		new RegExp(`^${name}:\\s*(.*)$`, "im").exec(heads)?.[1].trim() ?? "";
	const type = head("Content-Type");
	const named = (name: string) =>
		new RegExp(`${name}\\s*=\\s*(?:"([^"]*)"|([^\\s;]+))`, "i")
			.exec(type)
			?.slice(1)
			.find(Boolean);
	if (/^multipart\//i.test(type)) {
		const boundary = named("boundary");
		if (!boundary) return null;
		for (const part of `\n${body}`.split(`\n--${boundary}`).slice(1)) {
			if (part.startsWith("--")) break;
			const found = archived(part.replace(/^[ \t]*\r?\n/, ""), depth + 1);
			if (found) return found;
		}
		return null;
	}
	if (!/^text\/html/i.test(type)) return null;
	let text = body;
	const coding = head("Content-Transfer-Encoding").toLowerCase();
	if (coding === "quoted-printable")
		text = body
			.replace(/=[ \t]*\r?\n/g, "")
			.replace(/=([0-9a-f]{2})/gi, (_, hex: string) =>
				String.fromCharCode(Number.parseInt(hex, 16)),
			);
	else if (coding === "base64")
		try {
			text = atob(body.replace(/[^\w+/=]/g, ""));
		} catch {
			return null;
		}
	return {
		bytes: Uint8Array.from(text, (c) => c.charCodeAt(0)),
		charset: named("charset"),
	};
}

/** A page's words, as paragraphs and tables. */
function pageNodes(html: string): ChunkNode[] {
	const page = new DOMParser().parseFromString(html, "text/html");
	const counts = new Map<Element, number>();

	const blocksIn = (root: Element, outer: Look, outerDepth: number) => {
		const out: ChunkNode[] = [];
		let line: ChunkNode[] = [];
		let css: Record<string, string> = {};
		let className: string | undefined;
		let marker = "";
		/** Ends the paragraph being read. */
		const end = () => {
			while (line[line.length - 1]?.children?.[0]?.text === " ") line.pop();
			if (line.length)
				out.push({
					type: "paragraph",
					className,
					cssStyle: { "margin-bottom": "8pt", ...css },
					children: line,
				});
			line = [];
		};
		const say = (text: string, look: Look, name?: string) => {
			if (marker) {
				const lead = marker;
				marker = "";
				say(lead, {});
			}
			line.push({
				type: "run",
				className: name,
				cssStyle: {
					...(look.bold ? { "font-weight": "bold" } : {}),
					...(look.italic ? { "font-style": "italic" } : {}),
					...(look.underline || look.strike
						? {
								"text-decoration": [
									look.underline && "underline",
									look.strike && "line-through",
								]
									.filter(Boolean)
									.join(" "),
							}
						: {}),
				},
				children: [{ type: "text", text }],
			});
		};
		const walk = (node: Node, look: Look, depth: number, kept: boolean) => {
			if (node.nodeType === Node.TEXT_NODE) {
				const raw = node.nodeValue ?? "";
				if (kept) {
					raw.split(/\r?\n/).forEach((text, i) => {
						if (i) line.push({ type: "break", break: "textWrapping" });
						if (text) say(text, look);
					});
					return;
				}
				let text = raw.replace(/[ \t\r\n\f]+/g, " ");
				const before = line[line.length - 1];
				if (
					!before ||
					before.type === "break" ||
					before.children?.[0]?.text?.endsWith(" ")
				)
					text = text.replace(/^ /, "");
				if (text) say(text, look);
				return;
			}
			if (!(node instanceof Element) && node.nodeType !== Node.ELEMENT_NODE)
				return;
			const el = node as HTMLElement;
			const name = el.localName;
			if (
				depth > MAX_DEPTH ||
				SKIP.test(name) ||
				el.hasAttribute("hidden") ||
				/display\s*:\s*none|visibility\s*:\s*hidden/i.test(
					el.getAttribute("style") ?? "",
				)
			)
				return;
			if (name === "br") {
				if (line.length) line.push({ type: "break", break: "textWrapping" });
				return;
			}
			if (name === "img") {
				// (One or two pixels across is there to count readers.)
				if (Number(el.getAttribute("width") ?? 9) > 2)
					say(
						el.getAttribute("alt")?.trim() || t("Image"),
						{},
						"pw-unavailable",
					);
				return;
			}
			const own = LOOKS[name] ? { ...look, [LOOKS[name]]: true } : look;
			if (!BLOCK.test(name)) {
				for (const c of Array.from(el.childNodes))
					walk(c, own, depth + 1, kept);
				return;
			}
			end();
			if (name === "table") {
				const table = tableOf(el, look, depth);
				if (table) out.push(table);
				return;
			}
			const before = { css, className };
			const align = (
				/text-align\s*:\s*(left|right|center|justify)/i.exec(
					el.getAttribute("style") ?? "",
				)?.[1] ??
				el.getAttribute("align") ??
				(name === "center" ? "center" : "")
			).toLowerCase();
			const dir = el.getAttribute("dir")?.toLowerCase();
			const level = /^h([1-6])$/.exec(name)?.[1];
			css = {
				...css,
				...(/^(left|right|center|justify)$/.test(align)
					? { "text-align": align }
					: {}),
				...(dir === "rtl" || dir === "ltr" ? { direction: dir } : {}),
			};
			if (level) {
				css["font-size"] = `${SIZES[Number(level) - 1]}pt`;
				// The list of contents knows a heading by this name.
				className = `docx_heading${level}`;
			}
			if (/^(ul|ol|blockquote|dd)$/.test(name))
				css["margin-inline-start"] =
					`${(Number.parseFloat(css["margin-inline-start"] ?? "0") || 0) + 18}pt`;
			if (name === "li") {
				const list = el.parentElement;
				if (list?.localName === "ol") {
					const n =
						Number.parseInt(el.getAttribute("value") ?? "", 10) ||
						(counts.get(list) ??
							(Number.parseInt(list.getAttribute("start") ?? "", 10) || 1) -
								1) + 1;
					counts.set(list, n);
					marker = `${n}. `;
				} else marker = "• ";
			}
			for (const c of Array.from(el.childNodes))
				walk(
					c,
					level ? { ...own, bold: true } : own,
					depth + 1,
					kept || name === "pre",
				);
			end();
			marker = "";
			({ css, className } = before);
		};
		for (const c of Array.from(root.childNodes))
			walk(c, outer, outerDepth, false);
		end();
		return out;
	};

	const tableOf = (
		table: Element,
		look: Look,
		depth: number,
	): ChunkNode | null => {
		const rows = Array.from((table as HTMLTableElement).rows ?? [])
			.map((row) => ({
				type: "row",
				children: Array.from(row.cells).map((cell) => {
					const inside = blocksIn(
						cell,
						cell.localName === "th" ? { ...look, bold: true } : look,
						depth + 2,
					);
					return {
						type: "cell",
						span: cell.colSpan > 1 ? Math.min(cell.colSpan, 100) : undefined,
						cssStyle: {
							border: "0.5pt solid #b5b5b5",
							padding: "2pt 5pt",
							"vertical-align": "top",
						},
						children: inside.length
							? inside
							: [{ type: "paragraph", children: [] }],
					};
				}),
			}))
			.filter((row) => row.children.length);
		return rows.length
			? {
					type: "table",
					cssStyle: { "border-collapse": "collapse", "margin-bottom": "8pt" },
					children: rows,
				}
			: null;
	};

	return blocksIn(page.body, {}, 0);
}

const plain = (lines: string[]): ChunkNode[] =>
	lines.map((text) => ({
		type: "paragraph",
		children: text ? [{ type: "run", children: [{ type: "text", text }] }] : [],
	}));

/** What to draw in the place of an inserted page, from its bytes; null
 * for a kind that is not read here (a Word file inside the Word file). */
export function chunkNodes(bytes: Uint8Array): ChunkNode[] | null {
	const head = latin1(bytes.subarray(0, 1024)).trimStart();
	if (head.startsWith("{\\rtf")) {
		const text = extractRtf(bytes);
		return text.kind === "document"
			? plain(text.blocks.map((b) => b.text))
			: null;
	}
	if (head.startsWith("PK") || head.startsWith("\xd0\xcf\x11\xe0")) return null;
	if (
		/^[\w-]+:[^\n]*\n/.test(head) &&
		/^(mime-version|content-type):/im.test(head)
	) {
		const page = archived(latin1(bytes).trimStart());
		return page ? pageNodes(wordsOf(page.bytes, page.charset)) : null;
	}
	const text = wordsOf(bytes);
	return /<(!doctype|html|body|div|p|span|table|h[1-6]|ul|ol|br|b|i)\b/i.test(
		text.slice(0, 4096),
	)
		? pageNodes(text)
		: plain(text.split(/\r?\n/));
}
