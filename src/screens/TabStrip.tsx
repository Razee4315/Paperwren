import { backend } from "@/lib/backend";
import { splitName } from "@/lib/fileName";
import { formatFromName } from "@/lib/formats";
import { t, uiDir } from "@/lib/i18n";
import { afterQuiet } from "@/lib/settle";
import {
	OPEN_TABS_KEYS,
	REOPEN_TAB_KEYS,
	comboOf,
	shortcutLabel,
	whoHas,
} from "@/lib/shortcuts";
import { tabPath } from "@/lib/tabNames";
import { tabStep } from "@/lib/tabOrder";
import type { OpenRequest } from "@/lib/types";
import { windowFileOf } from "@/lib/windows";
import {
	Sheet,
	SheetDivider,
	SheetItem,
	formatColor,
	ownsKeys,
	toast,
} from "@/ui";
import {
	ArrowLeft,
	ArrowRight,
	ChevronDown,
	Columns2,
	ExternalLink,
	FolderOpen,
	ListRestart,
	Plus,
	X,
} from "lucide-react";
import {
	type PointerEvent,
	useEffect,
	useLayoutEffect,
	useRef,
	useState,
} from "react";
import { TabList } from "./TabList";
import s from "./TabStrip.module.css";
import { docPanelId, docTabId } from "./viewer/pane";

export interface Tab {
	key: number;
	request: OpenRequest;
}

/**
 * Where a dragged tab would land: the index it takes among the others
 * once the pointer is at `x`. `mids` are the middles of every tab as
 * they stand, in order, the dragged one (at `from`) included. Right to
 * left, the row runs the other way.
 */
export function dropIndex(
	mids: number[],
	from: number,
	x: number,
	rtl: boolean,
): number {
	let passed = 0;
	mids.forEach((mid, i) => {
		// A drag clamped to either end of the strip can land exactly
		// on the last neighbour's middle. Count the tie toward it.
		if (i === from) return;
		if (mid === x ? i > from : rtl ? mid > x : mid < x) passed++;
	});
	return passed;
}

/** A press on a tab that may become a drag. */
interface Press {
	key: number;
	owner: HTMLDivElement;
	from: number;
	pointer: number;
	x: number;
	/** How far the row was scrolled then; it scrolls on under a drag. */
	scroll: number;
	mids: number[];
	/** How far its neighbours step aside: its width and the gap. */
	step: number;
	/** How far it may go either way, staying in the row. */
	least: number;
	most: number;
	dragging: boolean;
}

/** Pixels the pointer moves before a press becomes a drag. */
const DRAG_AFTER = 5;
/** A tab dragged this near an end of the row scrolls it, */
const EDGE = 40;
/** by at most this many pixels a frame, right at the end. */
const FASTEST = 14;

/** How far a drag at `x` scrolls a row from `left` to `right`, a frame:
 * faster the nearer the end, nothing in between. */
export function edgeScroll(x: number, left: number, right: number): number {
	const near = Math.min(EDGE, (right - left) / 4);
	const past = (by: number) =>
		Math.ceil((Math.min(near, Math.max(0, by)) / near) * FASTEST);
	return past(x - (right - near)) - past(left + near - x);
}

/**
 * The documents open in a desktop window, one tab each: the window's
 * top row, which also moves it and holds its own buttons. A click
 * shows a document, the cross (or the middle button) closes it, and
 * the plus goes back to Home to open another. A tab drags to another
 * place in the row, and a right click offers to close the others, to
 * show it side by side, to move it to a window of its own, or to show
 * it in its folder. The count beside them lists them all by name.
 */
export function TabStrip({
	tabs,
	current,
	beside = null,
	onShow,
	onClose,
	onHome,
	onMove,
	onCloseOthers,
	onCloseAfter,
	onBeside,
	onNewWindow,
	lastClosed,
	onReopen,
}: {
	tabs: Tab[];
	current: number | null;
	/** The tab shown beside the current one, side by side. */
	beside?: number | null;
	onShow: (tab: Tab) => void;
	onClose: (tab: Tab) => void;
	onHome: () => void;
	/** Put the tab at index `to`. */
	onMove: (tab: Tab, to: number) => void;
	onCloseOthers: (tab: Tab) => void;
	onCloseAfter: (tab: Tab) => void;
	/** Show the tab beside the one on show, where the window has room. */
	onBeside?: (tab: Tab) => void;
	/** Move the tab to a window of its own (a computer; a document opened
	 * from where it is, which the new window can open again). */
	onNewWindow?: (tab: Tab) => void;
	/** The name of the tab `onReopen` brings back, or null. */
	lastClosed: () => string | null;
	onReopen: () => void;
}) {
	const rtl = uiDir() === "rtl";
	const row = useRef<HTMLDivElement>(null);
	const press = useRef<Press | null>(null);
	const focused = useRef<number | null>(null);

	// biome-ignore lint/correctness/useExhaustiveDependencies: reveal after selection, order, or direction changes
	useLayoutEffect(() => {
		const active = row.current?.querySelector<HTMLElement>(
			'[aria-selected="true"]',
		);
		active?.parentElement?.scrollIntoView({
			block: "nearest",
			inline: "nearest",
		});
		if (
			focused.current !== null &&
			!tabs.some((tab) => tab.key === focused.current)
		) {
			(
				active ?? row.current?.querySelector<HTMLElement>('[role="tab"]')
			)?.focus();
		}
	}, [current, tabs, rtl]);

	useEffect(() => {
		const el = row.current;
		if (!el) return;
		// A mouse wheel follows reading order; trackpad horizontal motion stays native.
		const wheel = (event: WheelEvent) => {
			if (
				event.ctrlKey ||
				Math.abs(event.deltaX) >= Math.abs(event.deltaY) ||
				el.scrollWidth <= el.clientWidth
			)
				return;
			event.preventDefault();
			const unit =
				event.deltaMode === 1 ? 16 : event.deltaMode === 2 ? el.clientWidth : 1;
			el.scrollLeft += event.deltaY * unit * (rtl ? -1 : 1);
		};
		el.addEventListener("wheel", wheel, { passive: false });
		const revealActive = afterQuiet(() => {
			el.querySelector<HTMLElement>(
				'[aria-selected="true"]',
			)?.parentElement?.scrollIntoView({
				block: "nearest",
				inline: "nearest",
			});
		}, 150);
		const resize = new ResizeObserver(revealActive);
		resize.observe(el);
		return () => {
			el.removeEventListener("wheel", wheel);
			resize.disconnect();
			revealActive.cancel();
		};
	}, [rtl]);
	const [drag, setDrag] = useState<{
		key: number;
		from: number;
		to: number;
		dx: number;
		step: number;
	} | null>(null);
	const [menuFor, setMenuFor] = useState<Tab | null>(null);
	const [listing, setListing] = useState(false);
	const counter = useRef<HTMLButtonElement>(null);
	const many = tabs.length > 1;
	useEffect(() => {
		if (!many) return;
		const onKey = (e: globalThis.KeyboardEvent) => {
			if (e.defaultPrevented || !ownsKeys()) return;
			if (comboOf(e) !== OPEN_TABS_KEYS || whoHas(OPEN_TABS_KEYS)) return;
			if ((e.target as Element | null)?.closest?.("[data-records-keys]"))
				return;
			e.preventDefault();
			// The list hangs from it, as it does for a click.
			counter.current?.focus();
			setListing(true);
		};
		document.addEventListener("keydown", onKey);
		return () => document.removeEventListener("keydown", onKey);
	}, [many]);
	const moved = useRef<{ key: number; to: number } | null>(null);
	useLayoutEffect(() => {
		const next = moved.current;
		if (!next) return;
		moved.current = null;
		if (tabs[next.to]?.key === next.key)
			toast(t("Tab {n} of {total}", { n: next.to + 1, total: tabs.length }));
	}, [tabs]);

	const down = (e: PointerEvent<HTMLDivElement>, tab: Tab, from: number) => {
		if (
			e.button !== 0 ||
			!e.isPrimary ||
			press.current?.dragging ||
			(e.target as Element).closest(`.${s.close}`)
		)
			return;
		const boxes = [
			...(row.current?.querySelectorAll<HTMLElement>(`.${s.tab}`) ?? []),
		].map((el) => el.getBoundingClientRect());
		const box = boxes[from];
		if (!box) return;
		const gap = boxes[1]
			? Math.abs(boxes[1].left - boxes[0].left) - boxes[0].width
			: 0;
		press.current = {
			key: tab.key,
			owner: e.currentTarget,
			from,
			pointer: e.pointerId,
			x: e.clientX,
			scroll: row.current?.scrollLeft ?? 0,
			mids: boxes.map((b) => (b.left + b.right) / 2),
			step: box.width + gap,
			least: Math.min(...boxes.map((b) => b.left)) - box.left,
			most: Math.max(...boxes.map((b) => b.right)) - box.right,
			dragging: false,
		};
	};
	/** Where the pointer is, and the frame that scrolls the row for it. */
	const pointerX = useRef(0);
	const frame = useRef(0);
	/** How far the tab has come in the row: with the pointer, and with the
	 * row scrolling under it. */
	const travelled = (p: Press) =>
		pointerX.current - p.x + (row.current?.scrollLeft ?? 0) - p.scroll;
	const place = () => {
		const p = press.current;
		if (!p?.dragging) return;
		const dx = travelled(p);
		setDrag({
			key: p.key,
			from: p.from,
			// Clamp the visual offset only. A wide tab must still be able to
			// cross the middle of a narrower one at either end.
			to: dropIndex(p.mids, p.from, p.mids[p.from] + dx, rtl),
			dx: Math.max(p.least, Math.min(p.most, dx)),
			step: p.step,
		});
	};
	/** At an end of the row, scroll towards what is out of sight, frame by
	 * frame for as long as the pointer stays there. */
	const scrollOn = () => {
		window.cancelAnimationFrame(frame.current);
		const el = row.current;
		if (!el || !press.current?.dragging) return;
		const box = el.getBoundingClientRect();
		const by = edgeScroll(pointerX.current, box.left, box.right);
		const before = el.scrollLeft;
		if (by) el.scrollLeft += by;
		if (el.scrollLeft !== before)
			frame.current = window.requestAnimationFrame(scrollOn);
	};
	useEffect(() => () => window.cancelAnimationFrame(frame.current), []);
	const move = (e: PointerEvent<HTMLDivElement>) => {
		const p = press.current;
		if (!p || e.pointerId !== p.pointer) return;
		const dx = e.clientX - p.x;
		if (!p.dragging) {
			if (Math.abs(dx) < DRAG_AFTER || tabs.length < 2) return;
			if (!p.owner.isConnected || !e.buttons) {
				press.current = null;
				return;
			}
			// A fast move can first land over the next tab.
			p.owner.setPointerCapture(p.pointer);
			p.dragging = true;
		}
		pointerX.current = e.clientX;
		place();
		scrollOn();
	};
	const up = (e: PointerEvent<HTMLDivElement>) => {
		const p = press.current;
		if (!p || e.pointerId !== p.pointer) return;
		press.current = null;
		if (!p.dragging) return;
		window.cancelAnimationFrame(frame.current);
		pointerX.current = e.clientX;
		const tab = tabs[p.from];
		const to = dropIndex(p.mids, p.from, p.mids[p.from] + travelled(p), rtl);
		setDrag(null);
		if (tab?.key !== p.key) return;
		if (to !== p.from) onMove(tab, to);
		// The tab taken up is the one looked at, as in a browser.
		if (tab.key !== current) onShow(tab);
	};
	const cancel = (e: PointerEvent<HTMLDivElement>) => {
		if (press.current?.pointer !== e.pointerId) return;
		window.cancelAnimationFrame(frame.current);
		press.current = null;
		setDrag(null);
	};

	/** How far a tab stands aside while another is dragged past it. */
	const shift = (i: number, key: number) => {
		if (!drag) return 0;
		if (key === drag.key) return drag.dx;
		const way = rtl ? -1 : 1;
		if (drag.from < drag.to && i > drag.from && i <= drag.to)
			return -drag.step * way;
		if (drag.to < drag.from && i >= drag.to && i < drag.from)
			return drag.step * way;
		return 0;
	};

	const menuIndex = menuFor
		? tabs.findIndex((tab) => tab.key === menuFor.key)
		: -1;
	const currentTab = tabs.find((tab) => tab.key === current);
	const movable = !!onNewWindow && !!menuFor && !!windowFileOf(menuFor.request);
	const reveal =
		menuFor &&
		backend.abilities({
			name: menuFor.request.name,
			format: formatFromName(menuFor.request.name),
			reopen: menuFor.request.reopen,
		}).reveal;

	return (
		<nav
			className={s.strip}
			dir={uiDir()}
			aria-label={t("Open documents")}
			data-tauri-drag-region="deep"
			data-dragging={drag ? "" : undefined}
			data-testid="tab-strip"
		>
			<div
				ref={row}
				className={s.tabs}
				role="tablist"
				aria-label={t("Open documents")}
				data-roving-tabs
				data-tauri-drag-region="deep"
				// The wheel scrolls it under a tab held still, too.
				onScroll={place}
			>
				{tabs.map((tab, i) => {
					const on = tab.key === current;
					const by = shift(i, tab.key);
					return (
						<div
							key={tab.key}
							className={`${s.tab} ${on ? s.on : ""}`}
							data-beside={tab.key === beside || undefined}
							data-lifted={drag?.key === tab.key || undefined}
							// A press here drags the tab, not the window.
							data-tauri-drag-region="false"
							role="presentation"
							style={by ? { transform: `translateX(${by}px)` } : undefined}
							onPointerDown={(e) => down(e, tab, i)}
							// Else the middle button starts scrolling a full row, and
							// the tab is not closed.
							onMouseDown={(e) => {
								if (e.button === 1) e.preventDefault();
							}}
							onPointerMove={move}
							onPointerUp={up}
							onPointerCancel={cancel}
							onLostPointerCapture={(e) => {
								if (e.target === e.currentTarget && press.current?.dragging)
									cancel(e);
							}}
							onAuxClick={(e) => {
								if (e.button === 1) {
									e.preventDefault();
									onClose(tab);
								}
							}}
							onContextMenu={(e) => {
								e.preventDefault();
								setMenuFor(tab);
							}}
							data-testid="tab"
						>
							<button
								type="button"
								role="tab"
								id={docTabId(tab.key)}
								// Its two parts would be read as "report .pdf".
								aria-label={tab.request.name}
								aria-selected={on}
								// Only the documents on show have a panel in the page.
								aria-controls={
									on || tab.key === beside ? docPanelId(tab.key) : undefined
								}
								aria-keyshortcuts="Delete"
								tabIndex={on || (current === null && i === 0) ? 0 : -1}
								onFocus={() => {
									focused.current = tab.key;
								}}
								onBlur={() => {
									focused.current = null;
								}}
								onKeyDown={(e) => {
									if (
										e.key === "ContextMenu" ||
										(e.shiftKey && e.key === "F10")
									) {
										e.preventDefault();
										setMenuFor(tab);
										return;
									}
									if (
										e.key === "Delete" &&
										!e.altKey &&
										!e.ctrlKey &&
										!e.metaKey
									) {
										e.preventDefault();
										onClose(tab);
									}
								}}
								className={s.main}
								title={tabPath(tab.request) ?? tab.request.name}
								onClick={() => onShow(tab)}
							>
								<span
									className={s.dot}
									style={{
										background: formatColor(formatFromName(tab.request.name)),
									}}
									aria-hidden="true"
								/>
								<span className={s.name} dir="auto">
									<span className={s.stem}>
										{splitName(tab.request.name)[0]}
									</span>
									<span className={s.ext}>
										{splitName(tab.request.name)[1]}
									</span>
								</span>
							</button>
							<button
								type="button"
								className={s.close}
								tabIndex={-1}
								aria-hidden="true"
								data-tauri-drag-region="false"
								title={t("Close {name}", { name: tab.request.name })}
								onClick={() => onClose(tab)}
								data-testid="tab-close"
							>
								<X size={14} />
							</button>
						</div>
					);
				})}
			</div>
			{many && (
				<button
					ref={counter}
					type="button"
					className={`${s.home} ${s.count}`}
					data-tauri-drag-region="false"
					title={
						whoHas(OPEN_TABS_KEYS)
							? t("Open tabs")
							: `${t("Open tabs")} (${shortcutLabel(OPEN_TABS_KEYS)})`
					}
					aria-haspopup="dialog"
					onClick={() => setListing(true)}
					data-testid="tab-actions"
				>
					<span className="visually-hidden">{t("Open tabs")}</span>
					{tabs.length}
					<ChevronDown size={14} aria-hidden="true" />
				</button>
			)}
			<button
				type="button"
				className={s.home}
				data-tauri-drag-region="false"
				aria-label={t("Open another file")}
				title={t("Open another file")}
				onClick={onHome}
				data-testid="tab-home"
			>
				<Plus size={18} />
			</button>
			<Sheet
				open={listing && many}
				title={t("Open tabs")}
				onClose={() => setListing(false)}
				testId="tab-list"
			>
				{listing && (
					<TabList
						tabs={tabs}
						current={current}
						closed={lastClosed()}
						onShow={(tab) => {
							setListing(false);
							onShow(tab);
						}}
						onClose={onClose}
						onReopen={() => {
							setListing(false);
							onReopen();
						}}
						onMenu={
							currentTab &&
							(() => {
								setListing(false);
								setMenuFor(currentTab);
							})
						}
					/>
				)}
			</Sheet>
			<Sheet
				open={menuFor !== null}
				title={menuFor?.request.name ?? ""}
				onClose={() => setMenuFor(null)}
				testId="tab-menu"
			>
				{menuFor && (
					<>
						<SheetItem
							icon={<X size={20} />}
							onClick={() => {
								setMenuFor(null);
								onClose(menuFor);
							}}
							testId="tab-menu-close"
						>
							{t("Close")}
						</SheetItem>
						{tabs.length > 1 &&
							menuIndex >= 0 &&
							(["left", "right"] as const).map((side) => {
								const to = tabStep(menuIndex, side, rtl);
								return (
									<SheetItem
										key={side}
										icon={
											side === "left" ? (
												<ArrowLeft size={20} />
											) : (
												<ArrowRight size={20} />
											)
										}
										disabled={to < 0 || to >= tabs.length}
										onClick={() => {
											setMenuFor(null);
											moved.current = { key: menuFor.key, to };
											onMove(menuFor, to);
										}}
										testId={
											side === "left" ? "tab-move-left" : "tab-move-right"
										}
									>
										{side === "left" ? t("Move tab left") : t("Move tab right")}
									</SheetItem>
								);
							})}
						{tabs.length > 1 && (
							<SheetItem
								icon={<X size={20} />}
								onClick={() => {
									setMenuFor(null);
									onCloseOthers(menuFor);
								}}
								testId="tab-menu-close-others"
							>
								{t("Close other tabs")}
							</SheetItem>
						)}
						{menuIndex >= 0 && menuIndex < tabs.length - 1 && (
							<SheetItem
								icon={<X size={20} />}
								onClick={() => {
									setMenuFor(null);
									onCloseAfter(menuFor);
								}}
								testId="tab-menu-close-after"
							>
								{t("Close tabs after this one")}
							</SheetItem>
						)}
						{lastClosed() && (
							<SheetItem
								icon={<ListRestart size={20} />}
								shortcut={REOPEN_TAB_KEYS}
								onClick={() => {
									setMenuFor(null);
									onReopen();
								}}
								testId="tab-menu-reopen"
							>
								{t("Reopen closed tab")}
							</SheetItem>
						)}
						{((onBeside && menuFor.key !== current) || movable || reveal) && (
							<SheetDivider />
						)}
						{onBeside && menuFor.key !== current && (
							<SheetItem
								icon={<Columns2 size={20} />}
								onClick={() => {
									setMenuFor(null);
									onBeside(menuFor);
								}}
								testId="tab-menu-beside"
							>
								{t("Show side by side")}
							</SheetItem>
						)}
						{movable && onNewWindow && (
							<SheetItem
								icon={<ExternalLink size={20} />}
								onClick={() => {
									const tab = menuFor;
									setMenuFor(null);
									onNewWindow(tab);
								}}
								testId="tab-menu-new-window"
							>
								{t("Open in new window")}
							</SheetItem>
						)}
						{reveal && (
							<SheetItem
								icon={<FolderOpen size={20} />}
								onClick={() => {
									const tab = menuFor;
									setMenuFor(null);
									backend
										.reveal({
											name: tab.request.name,
											format: formatFromName(tab.request.name),
											reopen: tab.request.reopen,
										})
										.catch(() => toast(t("Couldn't show the folder")));
								}}
								testId="tab-menu-reveal"
							>
								{t("Show in folder")}
							</SheetItem>
						)}
					</>
				)}
			</Sheet>
		</nav>
	);
}
