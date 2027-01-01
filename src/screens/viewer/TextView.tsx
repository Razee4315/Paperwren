import { isDesktop } from "@/lib/env";
import { extensionOf } from "@/lib/formats";
import {
	highlight,
	highlightBlocks,
	languageOf,
	splitLines,
} from "@/lib/highlight";
import { t } from "@/lib/i18n";
import { jsonTree } from "@/lib/jsonTree";
import { drawMaths, markdownFor } from "@/lib/markdownMath";
import { PrintCancelled } from "@/lib/print";
import { hintFor } from "@/lib/shortcuts";
import { askingReader } from "@/lib/taskFeedback";
import { ENCODINGS, decodeText } from "@/lib/text";
import { textBlocks } from "@/lib/textBlocks";
import { prettyXml } from "@/lib/xml";
import { useSetting, useUpdateSetting } from "@/state/settings";
import { Button, Dialog, IconButton, Sheet, SheetItem } from "@/ui";
import DOMPurify from "dompurify";
import {
	ChevronsDownUp,
	ChevronsUpDown,
	Code,
	Languages,
	ListOrdered,
	ListTree,
	Network,
	Search,
	WrapText,
} from "lucide-react";
import { useEffect, useMemo, useRef, useState } from "react";
import { JsonTree, foldAll } from "./JsonTree";
import {
	FindBar,
	Shell,
	type SideTab,
	ZoomControl,
	percentPresets,
	shellStyles,
	usePageColor,
} from "./Shell";
import s from "./Text.module.css";
import { type Heading, HeadingList, readHeadings } from "./headings";
import {
	useScrollBookmarks,
	useScrollMemory,
	useTapToTurn,
	useZoom,
	useZoomLevel,
} from "./hooks";
import {
	PageCount,
	SidewaysItem,
	jumpTo,
	usePaged,
	useSideways,
} from "./paged";
import { printableText } from "./printContent";
import { domSpeech } from "./speechSources";
import type { ViewerProps } from "./types";
import { useDomFind } from "./useDomFind";

/** First chunk shown for very large text files; the rest on demand. */
const CHUNK = 1_000_000;
/** JSON and XML up to this many characters are laid out for reading. */
const PRETTY_MAX = 2_000_000;
/** Line numbers are drawn a line at a time; past this many lines the
 * page would be too heavy to scroll. */
const NUMBERED_MAX = 20_000;
const TEXT_SIZES = [80, 100, 125, 150, 200];
/** Plain text longer than this is drawn in blocks of lines (lib/
 * textBlocks.ts), and the browser lays out only the blocks near the
 * screen: a long log opens at once instead of after all of it has
 * been measured. */
const BLOCKED_MIN = 150_000;
/** Its line height, as Text.module.css sets it. */
const LINE_PX = 14 * 1.6;

/** Only classes produced by marked/markdownMath are kept on Markdown HTML. */
const SAFE_MD_CLASS = /^(?:pw-math|language-[\w+-]+)$/;
/** Tags forbidden in Markdown HTML; KaTeX runs after sanitization in
 * drawMaths(), so untrusted <svg> and <math> from Markdown are dropped. */
const FORBID_MD_TAGS = [
	"style",
	"script",
	"iframe",
	"form",
	"object",
	"embed",
	"map",
	"area",
	"input",
	"button",
	"select",
	"textarea",
	"link",
	"meta",
	"base",
	"audio",
	"video",
	"source",
	"canvas",
	"svg",
	"math",
];

function sanitizeMarkdownHtml(raw: string): string {
	DOMPurify.addHook("uponSanitizeAttribute", (_node, data) => {
		if (data.attrName !== "class") return;
		const kept = data.attrValue
			.split(/\s+/)
			.filter((name) => SAFE_MD_CLASS.test(name))
			.join(" ");
		if (kept) data.attrValue = kept;
		else data.keepAttr = false;
	});
	try {
		return DOMPurify.sanitize(raw, {
			FORBID_TAGS: FORBID_MD_TAGS,
			FORBID_ATTR: ["style", "id", "name"],
		});
	} finally {
		DOMPurify.removeHook("uponSanitizeAttribute");
	}
}

/** Format already-validated JSON text without calling JSON.parse() a second time. */
function formatValidJson(source: string): string {
	const tokens =
		source.match(/"(?:\\[\s\S]|[^"\\])*"|[^\s{}\[\],:]+|[{}\[\],:]/g) ?? [];
	const out: string[] = [];
	let depth = 0;
	const newline = () => out.push(`\n${"  ".repeat(Math.min(depth, 40))}`);
	for (let i = 0; i < tokens.length; i++) {
		const token = tokens[i];
		if (token === "{" || token === "[") {
			out.push(token);
			if (tokens[i + 1] === (token === "{" ? "}" : "]")) out.push(tokens[++i]);
			else {
				depth++;
				newline();
			}
		} else if (token === "}" || token === "]") {
			depth--;
			newline();
			out.push(token);
		} else if (token === ",") {
			out.push(token);
			newline();
		} else if (token === ":") out.push(": ");
		else out.push(token);
	}
	return out.join("");
}

export default function TextView({
	data,
	name,
	format,
	position,
	onPosition,
	onClose,
	active,
	passwordProtected,
	onPage,
}: ViewerProps & {
	/** This is the source of a web page: back to the page itself
	 * (HtmlView.tsx). */
	onPage?: () => void;
}) {
	const wrap = useSetting("wrapText");
	const update = useUpdateSetting();
	const scroller = useRef<HTMLDivElement>(null);
	const stage = useRef<HTMLDivElement>(null);
	const hud = useRef<HTMLDivElement>(null);
	const content = useRef<HTMLDivElement>(null);
	const [chromeHidden, setChromeHidden] = useState(false);
	const [encoding, setEncoding] = useState("auto");
	const [encodingOpen, setEncodingOpen] = useState(false);
	const raw = useMemo(() => decodeText(data, encoding), [data, encoding]);
	const kind = extensionOf(name);
	// JSON reads as a tree to fold, as browsers show it; or as text.
	const [asTree, setAsTree] = useState(true);
	// Parse JSON once directly from `raw`, then only pretty-print if shown as text.
	const tree = useMemo(
		() => (kind === "json" && raw.length <= PRETTY_MAX ? jsonTree(raw) : null),
		[kind, raw],
	);
	const treeShown = asTree && tree !== null && tree !== "big" ? tree : null;
	const text = useMemo(() => {
		// JSON and XML usually arrive on one line, written for machines:
		// lay them out for reading. Anything that does not parse is shown
		// as it is.
		if (raw.length > PRETTY_MAX) return raw;
		if (kind === "xml") return prettyXml(raw);
		if (kind !== "json") return raw;
		if (tree === null || treeShown !== null) return raw;
		return formatValidJson(raw);
	}, [raw, kind, tree, treeShown]);
	const [all, setAll] = useState(text.length <= CHUNK);
	const [askingPrint, setAskingPrint] = useState(false);
	const answerPrint = useRef<((yes: boolean) => void) | null>(null);
	// biome-ignore lint/correctness/useExhaustiveDependencies: cancel when the preview changes or closes.
	useEffect(() => () => answerPrint.current?.(false), [active, text]);
	const [zoom, commit] = useZoomLevel(position);
	// Markdown can be read as it was written, too.
	const [source, setSource] = useState(false);
	const [numbered, setNumbered] = useState(false);
	const [outlineOpen, setOutlineOpen] = useState(false);
	const [headings, setHeadings] = useState<Heading[]>([]);
	const find = useDomFind(content, scroller);
	// Find looks through what is on the page: put all of it there first.
	const startFind = (query?: string) => {
		setAll(true);
		foldAll(content.current, true);
		find.start(query);
	};

	// Apply the 1M-char preview slice BEFORE Markdown parsing and sanitization.
	const shown = all ? text : text.slice(0, CHUNK);
	const html = useMemo(() => {
		if (format !== "md" || source) return null;
		// File content is untrusted: sanitize before it reaches the DOM.
		return sanitizeMarkdownHtml(
			// Markdown as GitHub reads it, with maths in TeX.
			markdownFor(shown).parse(shown, { async: false }) as string,
		);
	}, [format, shown, source]);
	// Source code, with its syntax coloured.
	const language = useMemo(
		() =>
			format === "md" || treeShown
				? null
				: (languageOf(name) ?? (onPage ? "xml" : null)),
		[format, name, treeShown, onPage],
	);
	const [code, setCode] = useState<string | null>(null);
	useEffect(() => {
		let alive = true;
		setCode(null);
		if (language && html === null)
			highlight(shown, language)
				.then((coloured) => alive && setCode(coloured))
				.catch(() => {});
		return () => {
			alive = false;
		};
	}, [language, html, shown]);
	const lines = useMemo(
		() =>
			numbered && html === null && !treeShown
				? code !== null
					? splitLines(code)
					: shown.split(/\r?\n/)
				: null,
		[numbered, html, shown, code, treeShown],
	);
	// A Markdown file's code blocks, coloured once they are on the page.
	const article = useRef<HTMLElement>(null);
	// Its headings, to jump to, and its maths, drawn once KaTeX is in.
	useEffect(() => {
		const root = article.current;
		setHeadings(html !== null && root ? readHeadings(root) : []);
		if (html === null || !root) return;
		highlightBlocks(root);
		drawMaths(root).catch(() => {});
	}, [html]);
	// Pages turned sideways: text that flows, all of it on the page (a
	// tree folds and unfolds, and scrolls down).
	const [sideways] = useSideways();
	const canTurn = !treeShown && all;
	const paged = usePaged({
		scroller,
		paper: () => content.current?.firstElementChild as HTMLElement | null,
		on: sideways && canTurn,
		zoom,
		relayout: `${html?.length}|${code?.length}|${lines?.length}|${shown.length}|${wrap}|${source}`,
	});
	const turnPage = paged.pages ? paged.turn : undefined;
	// Plain text that is long, in blocks the browser may skip while they
	// are off screen. Not while pages are turned sideways: those are
	// columns of the whole text.
	const blocks = useMemo(
		() =>
			html === null &&
			!treeShown &&
			!lines &&
			code === null &&
			!sideways &&
			shown.length > BLOCKED_MIN
				? textBlocks(shown, wrap)
				: null,
		[html, treeShown, lines, code, sideways, shown, wrap],
	);
	const tapTurn = useTapToTurn(scroller, turnPage);
	const canNumber = useMemo(() => {
		let count = 1;
		for (let i = text.indexOf("\n"); i !== -1; i = text.indexOf("\n", i + 1))
			if (++count > NUMBERED_MAX) return false;
		return true;
	}, [text]);

	const { zoomBy, zoomTo } = useZoom({
		scroller,
		content,
		stage,
		zoom,
		commit,
		hud,
		min: 0.6,
		max: 3,
		active,
		onTap: (_target, x) => tapTurn(x) || setChromeHidden((h) => !h),
	});
	useScrollMemory(scroller, true, position, onPosition, zoom);
	const marks = useScrollBookmarks(scroller, content);
	const speech = useMemo(() => domSpeech(scroller, content), []);

	const goToHeading = (heading: Heading) => {
		const el = scroller.current;
		if (!el || !heading.el.isConnected) return;
		jumpTo(el, heading.el);
	};
	const pick = useRef(goToHeading);
	pick.current = goToHeading;
	const side = useMemo<SideTab[]>(
		() =>
			html !== null
				? [
						{
							id: "contents",
							label: t("Contents"),
							icon: <ListTree size={16} />,
							content: (
								<HeadingList
									headings={headings}
									onPick={(h) => pick.current(h)}
									compact
								/>
							),
						},
					]
				: [],
		[html, headings],
	);

	// Text is drawn in the app's own colours; a page colour of its own
	// lends it those of the theme that has it.
	const paper = usePageColor();
	return (
		<Shell
			name={name}
			format={format}
			onClose={onClose}
			active={active}
			hud={hud}
			progressOf={scroller}
			paper
			side={side}
			bookmarks={passwordProtected ? undefined : marks}
			speech={speech}
			chromeHidden={chromeHidden && !find.open}
			onFind={startFind}
			onStep={turnPage}
			turnPages={!!turnPage}
			menu={(close, showSide) => (
				<>
					<SidewaysItem
						close={close}
						disabled={!canTurn}
						hint={
							treeShown
								? t("A tree scrolls down")
								: !all
									? t("Show the whole file first")
									: undefined
						}
					/>
					{html !== null && !isDesktop && headings.length > 0 && (
						<SheetItem
							icon={<ListTree size={20} />}
							onClick={() => {
								close();
								if (showSide) showSide("contents");
								else setOutlineOpen(true);
							}}
							testId="doc-contents"
						>
							{t("Contents")}
						</SheetItem>
					)}
					{tree !== null && (
						<SheetItem
							icon={<Network size={20} />}
							checked={treeShown !== null}
							disabled={tree === "big"}
							hint={
								tree === "big"
									? t("This file is too big to show as a tree")
									: undefined
							}
							onClick={() => {
								close();
								setAsTree((v) => !v);
							}}
							testId="text-tree"
						>
							{t("Show as a tree")}
						</SheetItem>
					)}
					{treeShown && (
						<>
							<SheetItem
								icon={<ChevronsDownUp size={20} />}
								onClick={() => {
									close();
									foldAll(content.current, false);
								}}
								testId="tree-fold"
							>
								{t("Fold everything")}
							</SheetItem>
							<SheetItem
								icon={<ChevronsUpDown size={20} />}
								onClick={() => {
									close();
									foldAll(content.current, true);
								}}
								testId="tree-unfold"
							>
								{t("Unfold everything")}
							</SheetItem>
						</>
					)}
					<SheetItem
						icon={<Languages size={20} />}
						onClick={() => {
							close();
							setEncodingOpen(true);
						}}
						testId="text-encoding"
					>
						{t("Text encoding")}
					</SheetItem>
					{(format === "md" || onPage) && (
						<SheetItem
							icon={<Code size={20} />}
							checked={source || !!onPage}
							onClick={() => {
								close();
								if (onPage) onPage();
								else setSource((v) => !v);
							}}
							testId="text-source"
						>
							{t("Show source")}
						</SheetItem>
					)}
					{html === null && !treeShown && (
						<>
							<SheetItem
								icon={<WrapText size={20} />}
								checked={wrap}
								onClick={() => {
									close();
									update("wrapText", !wrap);
								}}
								testId="text-wrap"
							>
								{t("Wrap lines")}
							</SheetItem>
							<SheetItem
								icon={<ListOrdered size={20} />}
								checked={numbered}
								disabled={!canNumber}
								hint={
									canNumber
										? undefined
										: t("This file has too many lines to number")
								}
								onClick={() => {
									close();
									setNumbered((v) => !v);
								}}
								testId="text-lines"
							>
								{t("Line numbers")}
							</SheetItem>
						</>
					)}
				</>
			)}
			onPrint={async (root) => {
				if (!active || answerPrint.current) throw new PrintCancelled();
				const partial = !treeShown && shown.length < text.length;
				if (partial) {
					const yes = await askingReader(
						() =>
							new Promise<boolean>((resolve) => {
								answerPrint.current = resolve;
								setAskingPrint(true);
							}),
					);
					answerPrint.current = null;
					setAskingPrint(false);
					if (!yes) throw new PrintCancelled();
				}
				if (!content.current) throw new PrintCancelled();
				root.appendChild(
					printableText(content.current, partial ? text : undefined),
				);
			}}
			pager={
				<>
					{/* The bar of a desktop has no room to spare for a label. */}
					{paged.pages ? (
						<PageCount paged={paged} />
					) : (
						!isDesktop && (
							<span className={shellStyles.meta}>{t("Text size")}</span>
						)
					)}
					<ZoomControl
						label={`${Math.round(zoom * 100)}%`}
						onOut={() => zoomBy(1 / 1.15)}
						onIn={() => zoomBy(1.15)}
						onReset={() => zoomTo(1)}
						resetLabel={t("Reset text size")}
						presets={percentPresets(TEXT_SIZES, zoom, zoomTo)}
						testId="text"
					/>
				</>
			}
			actions={
				<IconButton
					label={t("Find")}
					shortcut={hintFor("find")}
					onClick={() => startFind()}
					active={find.open}
					data-testid="text-find"
				>
					<Search size={20} />
				</IconButton>
			}
			find={
				find.open ? (
					<FindBar
						state={find.state}
						onQuery={find.setQuery}
						onStep={find.step}
						onClose={find.close}
						options={find.options}
						onOptions={find.setOptions}
					/>
				) : undefined
			}
		>
			<div
				ref={scroller}
				className={s.wrap}
				data-theme={paper === "original" ? undefined : paper}
				data-testid="text-scroll"
			>
				<div ref={stage} className={`${s.stage} ${wrap ? "" : s.wide}`}>
					<div ref={content} style={{ zoom }}>
						{html !== null ? (
							<article
								ref={article}
								className={`${s.md} pw-reading`}
								// biome-ignore lint/security/noDangerouslySetInnerHtml: sanitized with DOMPurify above
								dangerouslySetInnerHTML={{ __html: html }}
							/>
						) : treeShown ? (
							<JsonTree root={treeShown} />
						) : lines ? (
							<pre
								className={`${s.plain} ${s.numbered} ${wrap ? "" : s.nowrap}`}
								data-testid="text-numbered"
							>
								{code !== null
									? lines.map((line, i) => (
											<div
												key={i}
												// biome-ignore lint/security/noDangerouslySetInnerHtml: highlight.js escapes the text it colours
												dangerouslySetInnerHTML={{ __html: line || "​" }}
											/>
										))
									: lines.map((line, i) => <div key={i}>{line || "​"}</div>)}
							</pre>
						) : code !== null ? (
							<pre
								className={`${s.plain} ${s.code} ${wrap ? "" : s.nowrap}`}
								data-testid="text-code"
							>
								<code
									className="hljs"
									// biome-ignore lint/security/noDangerouslySetInnerHtml: highlight.js escapes the text it colours
									dangerouslySetInnerHTML={{ __html: code }}
								/>
							</pre>
						) : blocks ? (
							<pre className={`${s.plain} ${wrap ? "" : s.nowrap}`}>
								{blocks.map((block, i) => (
									<div
										// The blocks only change all together, with the text.
										key={i}
										className={s.block}
										style={{
											containIntrinsicSize: `auto ${Math.round(block.rows * LINE_PX)}px`,
										}}
									>
										{block.text}
									</div>
								))}
							</pre>
						) : (
							<pre className={`${s.plain} ${wrap ? "" : s.nowrap}`}>
								{shown}
							</pre>
						)}
					</div>
				</div>
				{!all && !treeShown && (
					<div className={s.more}>
						<Button variant="secondary" onClick={() => setAll(true)}>
							{t("Show the rest ({n}k more characters)", {
								n: Math.round((text.length - CHUNK) / 1000),
							})}
						</Button>
					</div>
				)}
			</div>
			<Dialog
				open={askingPrint}
				title={t("Print the full text?")}
				onClose={() => answerPrint.current?.(false)}
				actions={
					<>
						<Button
							variant="ghost"
							onClick={() => answerPrint.current?.(false)}
						>
							{t("Cancel")}
						</Button>
						<Button onClick={() => answerPrint.current?.(true)}>
							{t("Print")}
						</Button>
					</>
				}
			>
				{t(
					"Only part of this file is visible. Printing will include the full file as plain text, including any Markdown.",
				)}
			</Dialog>
			<Sheet
				open={outlineOpen}
				title={t("Contents")}
				onClose={() => setOutlineOpen(false)}
				wide
			>
				{outlineOpen && (
					<HeadingList
						headings={headings}
						onPick={(h) => {
							setOutlineOpen(false);
							goToHeading(h);
						}}
					/>
				)}
			</Sheet>
			<Sheet
				open={encodingOpen}
				title={t("Text encoding")}
				onClose={() => setEncodingOpen(false)}
			>
				{encodingOpen &&
					ENCODINGS.map((value) => (
						<SheetItem
							key={value}
							checked={encoding === value}
							onClick={() => {
								setEncoding(value);
								setEncodingOpen(false);
							}}
						>
							{value === "auto" ? t("Automatic") : value.toUpperCase()}
						</SheetItem>
					))}
			</Sheet>
		</Shell>
	);
}
