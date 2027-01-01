import { isDesktop } from "@/lib/env";
import { t, uiDir } from "@/lib/i18n";
import { sheet } from "@/lib/print";
import { hintFor } from "@/lib/shortcuts";
import type { WebPage } from "@/lib/webPage";
import { IconButton, Sheet, SheetItem, Spinner, StateView } from "@/ui";
import { ListTree, Search } from "lucide-react";
import {
	type ReactNode,
	useEffect,
	useLayoutEffect,
	useMemo,
	useRef,
	useState,
} from "react";
import d from "./Doc.module.css";
import p from "./Page.module.css";
import {
	FindBar,
	Shell,
	type SideTab,
	ZoomControl,
	percentPresets,
	shellStyles,
} from "./Shell";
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
import { domSpeech } from "./speechSources";
import type { ViewerProps } from "./types";
import { useDomFind } from "./useDomFind";

const TEXT_SIZES = [80, 100, 125, 150, 200];

/** A cleaned page's words and pictures (lib/webPage.ts). The pictures are
 * let go when it closes. */
export function PageBody({ page }: { page: WebPage }) {
	const root = useRef<HTMLDivElement>(null);
	useLayoutEffect(() => {
		const urls = page.pictures.map((picture) =>
			URL.createObjectURL(
				new Blob([picture.bytes as BlobPart], { type: picture.type }),
			),
		);
		for (const img of root.current?.querySelectorAll<HTMLImageElement>(
			"img[data-pw-src]",
		) ?? []) {
			img.decoding = "async";
			img.src = urls[Number(img.dataset.pwSrc)] ?? "";
		}
		return () => {
			for (const url of urls) URL.revokeObjectURL(url);
		};
	}, [page]);
	return (
		<div
			ref={root}
			className={p.body}
			lang={page.lang}
			dir={page.dir ?? "auto"}
			// biome-ignore lint/security/noDangerouslySetInnerHtml: made anew and sanitized in lib/webPage.ts
			dangerouslySetInnerHTML={{ __html: page.html }}
		/>
	);
}

/** Said over a page whose pictures did not come with it. */
export const missingPictures = () =>
	t(
		"Some pictures are not shown: they are not in this file, and Paperwren does not go online.",
	);

/**
 * A text on one sheet of paper that flows to the width of the screen: a
 * web page, an email. Find, text size, print, read aloud, bookmarks and
 * pages turned sideways, as in every document that flows.
 */
export function FlowView({
	children,
	relayout,
	notes = [],
	menu,
	details,
	testId,
	name,
	format,
	position,
	onPosition,
	onClose,
	active,
	passwordProtected,
}: Omit<ViewerProps, "data"> & {
	/** What is on the paper; null until it has been read. */
	children: ReactNode;
	/** Changes when what is on the paper does. */
	relayout: unknown;
	/** Lines over the paper, about the file. Not printed. */
	notes?: string[];
	/** The viewer's own items in the menu. */
	menu?: (close: () => void) => ReactNode;
	details?: Array<[string, string]>;
	testId: string;
}) {
	const scroller = useRef<HTMLDivElement>(null);
	const stage = useRef<HTMLDivElement>(null);
	const hud = useRef<HTMLDivElement>(null);
	const pages = useRef<HTMLDivElement>(null);
	const content = useRef<HTMLDivElement>(null);
	const [zoom, commit] = useZoomLevel(position);
	const [chromeHidden, setChromeHidden] = useState(false);
	const [headings, setHeadings] = useState<Heading[]>([]);
	const [outlineOpen, setOutlineOpen] = useState(false);
	const find = useDomFind(content, scroller);
	const ready = !!children;

	const [sideways] = useSideways();
	const paged = usePaged({
		scroller,
		paper: () => content.current?.firstElementChild as HTMLElement | null,
		on: sideways && ready,
		zoom,
		relayout,
	});
	const turnPage = paged.pages ? paged.turn : undefined;
	const tapTurn = useTapToTurn(scroller, turnPage);
	// biome-ignore lint/correctness/useExhaustiveDependencies: read again when what is on the paper changes
	useEffect(() => {
		const found = ready && content.current ? readHeadings(content.current) : [];
		// One is its title: there is nowhere to go.
		setHeadings(found.length > 1 ? found : []);
	}, [ready, relayout]);

	const { zoomBy, zoomTo } = useZoom({
		scroller,
		content: pages,
		stage,
		zoom,
		commit,
		hud,
		min: 0.6,
		max: 3,
		enabled: ready,
		active,
		onTap: (_target, x) => tapTurn(x) || setChromeHidden((h) => !h),
	});
	useScrollMemory(scroller, ready, position, onPosition, zoom);
	const marks = useScrollBookmarks(scroller, content);
	const speech = useMemo(() => domSpeech(scroller, content), []);

	const goTo = (el: Element | null | undefined) => {
		if (scroller.current && el?.isConnected) jumpTo(scroller.current, el);
	};
	const go = useRef(goTo);
	go.current = goTo;
	// Links within the page (LinkGuard leaves them to the paper they are on):
	// only to a place on this paper, never in the app or another document.
	useEffect(() => {
		const root = content.current;
		if (!root || !ready) return;
		const follow = (event: MouseEvent) => {
			const href = (event.target as Element | null)
				?.closest?.("a[href]")
				?.getAttribute("href");
			if (!href?.startsWith("#") || href.length < 2) return;
			event.preventDefault();
			go.current(root.querySelector(`#${CSS.escape(href.slice(1))}`));
		};
		root.addEventListener("click", follow);
		root.addEventListener("auxclick", follow);
		return () => {
			root.removeEventListener("click", follow);
			root.removeEventListener("auxclick", follow);
		};
	}, [ready]);

	const side = useMemo<SideTab[]>(
		() =>
			headings.length
				? [
						{
							id: "contents",
							label: t("Contents"),
							icon: <ListTree size={16} />,
							content: (
								<HeadingList
									headings={headings}
									onPick={(h) => go.current(h.el)}
									compact
								/>
							),
						},
					]
				: [],
		[headings],
	);

	return (
		<Shell
			name={name}
			format={format}
			onClose={onClose}
			active={active}
			hud={hud}
			progressOf={scroller}
			side={side}
			paper
			bookmarks={ready && !passwordProtected ? marks : undefined}
			details={details}
			speech={ready ? speech : undefined}
			chromeHidden={chromeHidden && !find.open}
			onFind={ready ? find.start : undefined}
			onStep={turnPage}
			turnPages={!!turnPage}
			menu={(close, showSide) => (
				<>
					{!isDesktop && headings.length > 0 && (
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
					{menu?.(close)}
					{ready && <SidewaysItem close={close} />}
				</>
			)}
			onPrint={
				ready
					? (root) => {
							const clone = content.current?.cloneNode(true);
							if (clone) root.appendChild(sheet(clone));
						}
					: undefined
			}
			pager={
				ready ? (
					<>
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
							testId={testId}
						/>
					</>
				) : undefined
			}
			actions={
				<IconButton
					label={t("Find")}
					shortcut={hintFor("find")}
					onClick={() => find.start()}
					active={find.open}
					disabled={!ready}
					data-testid={`${testId}-find`}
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
				className={d.scroller}
				data-testid={`${testId}-scroll`}
			>
				{ready && (
					<div ref={stage} className={`${d.stage} ${d.reflow}`}>
						<div ref={pages} className={d.pages} style={{ zoom }}>
							{notes.map((note) => (
								<p
									key={note}
									className={d.banner}
									dir={uiDir()}
									data-testid={`${testId}-note`}
								>
									{note}
								</p>
							))}
							<div ref={content}>
								{/* (Named as a book is, for LinkGuard.) */}
								<article
									data-pw-epub=""
									className={`${d.paper} ${p.page} pw-paper pw-reading`}
								>
									{children}
								</article>
							</div>
						</div>
					</div>
				)}
			</div>
			{!ready && (
				<StateView>
					<Spinner label={t("Opening document")} />
				</StateView>
			)}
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
							goTo(h.el);
						}}
					/>
				)}
			</Sheet>
		</Shell>
	);
}
