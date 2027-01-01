import { isDesktop } from "@/lib/env";
import { t } from "@/lib/i18n";
import { insetAt } from "@/lib/insets";
import { keys } from "@/lib/keys";
import { comboOf } from "@/lib/shortcuts";
import { hasSideRoom } from "@/lib/sideRoom";
import { usePendingTasks } from "@/lib/taskFeedback";
import { useDelayed } from "@/lib/useDelayed";
import { useExitPresence } from "@/lib/useExitPresence";
import { notifyModalDepth } from "@/state/leave";
import { useBackClose } from "@/state/navigation";
import { Check, X } from "lucide-react";
import {
	type ReactNode,
	isValidElement,
	useCallback,
	useEffect,
	useId,
	useLayoutEffect,
	useRef,
	useState,
	useSyncExternalStore,
} from "react";
import { createPortal } from "react-dom";
import { IconButton } from "./Button";
import { Spinner } from "./Misc";
import s from "./Overlay.module.css";

/** Open sheets and dialogs; the app is inert while there is one. */
let modals = 0;
const layers: Array<{
	depth: { current: number };
	opener: HTMLElement | null;
	panel: HTMLElement | null;
}> = [];
let appInert = false;

/** Told when the first layer opens or the last one closes: the toast
 * moves out of a sheet's way while one is open. */
const modalWatchers = new Set<() => void>();
export function watchModals(on: () => void) {
	modalWatchers.add(on);
	return () => {
		modalWatchers.delete(on);
	};
}
const anyModal = () => modals > 0;
function modalsChanged() {
	for (const on of modalWatchers) on();
}

/** True while a sheet, menu or dialog is open over the app. */
export const modalOpen = () => modals > 0;

/** Who has the keyboard: the app itself while nothing is over it
 * (`depth` 0), else the top dialog or tool (its depth, which
 * useModalFocus hands back). Every key handler asks this one thing, so
 * a key reaches only the layer that is on top. */
export const ownsKeys = (depth = 0) => modals === depth;

/** Where the pointer last went down, and whether that was a right
 * click: on a desktop a menu opens there, not at the foot of the
 * window. */
let pointer: { x: number; y: number; context: boolean } | null = null;
/** The reader's last move was a key, not a pointer. */
let byKeys = false;
if (typeof window !== "undefined") {
	window.addEventListener(
		"pointerdown",
		(e) => {
			byKeys = false;
			pointer = { x: e.clientX, y: e.clientY, context: e.button === 2 };
		},
		true,
	);
	window.addEventListener(
		"keydown",
		() => {
			byKeys = true;
		},
		true,
	);
	window.addEventListener(
		"contextmenu",
		(e) => {
			pointer = { x: e.clientX, y: e.clientY, context: true };
		},
		true,
	);
}

interface Box {
	left: number;
	right: number;
	top: number;
	bottom: number;
}

/** The last menu opened, and what it hangs from. */
let hung: { menu: HTMLElement; from: Box | null } | null = null;

/** What a menu opening now hangs from: the point of a right click,
 * else the button that has just been pressed. */
function anchorBox(): Box | null {
	const point = pointer && {
		left: pointer.x,
		right: pointer.x,
		top: pointer.y,
		bottom: pointer.y,
	};
	if (pointer?.context) return point;
	const opener = document.activeElement;
	// On a tablet a menu that opens another one gives it its place, at the
	// side: hung from the tile tapped, it would lie over the page.
	if (!isDesktop && hung?.menu.contains(opener)) return hung.from;
	if (opener instanceof HTMLElement && opener !== document.body) {
		const r = opener.getBoundingClientRect();
		if (r.width || r.height) return r;
	}
	return point;
}

const EDGE = 8;
const GAP = 6;

/** Place a menu `w` by `h` against its anchor, inside the window. */
export function placeMenu(
	anchor: Box | null,
	w: number,
	h: number,
	vw: number,
	vh: number,
	/** The highest it may start. */
	least = EDGE,
): { left: number; top: number } {
	if (!anchor)
		return { left: (vw - w) / 2, top: Math.max(least, (vh - h) / 3) };
	// Hang towards the middle of the window: a button at the right edge
	// opens its menu leftwards.
	const leftwards = (anchor.left + anchor.right) / 2 > vw / 2;
	let left = leftwards ? anchor.right - w : anchor.left;
	left = Math.max(EDGE, Math.min(left, vw - w - EDGE));
	let top = anchor.bottom + GAP;
	if (top + h > vh - EDGE) top = anchor.top - GAP - h;
	if (top < least) top = Math.max(least, vh - h - EDGE);
	return { left, top };
}

function isVisible(el: HTMLElement): boolean {
	if (el.hidden) return false;
	const style = getComputedStyle(el);
	if (style.display === "none" || style.visibility === "hidden") return false;
	if (el.offsetParent === null && style.position !== "fixed") return false;
	return true;
}

/** Trap Tab inside `root`, close on Escape, restore focus on unmount.
 * A dialog that asks for something (a password, a page number) starts
 * in its field, so typing works at once and a phone shows its keyboard. */
export function useModalFocus(
	root: React.RefObject<HTMLElement | null>,
	onClose: () => void,
): () => boolean {
	const closeRef = useRef(onClose);
	closeRef.current = onClose;
	// This layer's depth while open; -1 (never on top) otherwise.
	const own = useRef(-1);
	useLayoutEffect(() => {
		const opener = document.activeElement as HTMLElement | null;
		const field = root.current?.querySelector<HTMLElement>(
			"input:not([data-no-focus]), textarea:not([data-no-focus])",
		);
		(field ?? root.current)?.focus();
		// Overlays are portalled beside the app, so the app itself can be
		// taken out of reach of Tab and assistive tech while one is open.
		const app = document.getElementById("root");
		const layer = { depth: own, opener, panel: root.current };
		layers.push(layer);
		modals = layers.length;
		notifyModalDepth(modals);
		if (modals === 1) modalsChanged();
		own.current = modals;
		const onKey = (e: KeyboardEvent) => {
			// Only the top dialog handles keys (for example Save over the editor).
			if (!ownsKeys(own.current) || e.defaultPrevented) return;
			// A field recording a new shortcut owns every key, Esc and Tab
			// included (Settings, Keyboard shortcuts).
			if ((e.target as Element | null)?.closest?.("[data-records-keys]"))
				return;
			if (e.key === "Escape") {
				e.stopPropagation();
				e.preventDefault();
				if (e.repeat || e.isComposing) return;
				closeRef.current();
			} else if (e.key === "Tab" && root.current) {
				const modalItems = [
					...root.current.querySelectorAll<HTMLElement>(
						"button:not(:disabled), input:not(:disabled), textarea:not(:disabled), select:not(:disabled), [href], [tabindex]:not([tabindex='-1'])",
					),
				].filter(isVisible);
				const toastAction = document.querySelector<HTMLElement>(
					'[data-testid="toast"] button:not(:disabled)',
				);
				const hasToast = !!toastAction && isVisible(toastAction);
				const items = hasToast ? [...modalItems, toastAction] : modalItems;
				if (!items.length) return;
				const first = items[0];
				const last = items[items.length - 1];
				const at = document.activeElement as HTMLElement | null;
				const idx = at ? items.indexOf(at) : -1;
				if (at === root.current || idx < 0) {
					e.preventDefault();
					(e.shiftKey ? last : first).focus();
				} else if (e.shiftKey && idx === 0) {
					e.preventDefault();
					last.focus();
				} else if (!e.shiftKey && idx === items.length - 1) {
					e.preventDefault();
					first.focus();
				} else if (hasToast && e.shiftKey && at === toastAction) {
					e.preventDefault();
					items[idx - 1].focus();
				} else if (hasToast && !e.shiftKey && idx === items.length - 2) {
					e.preventDefault();
					toastAction.focus();
				}
			}
		};
		window.addEventListener("keydown", onKey, true);
		return () => {
			window.removeEventListener("keydown", onKey, true);
			own.current = -1;
			const at = layers.indexOf(layer);
			if (at < 0) return;
			layers.splice(at, 1);
			const remaining = layers.length;
			modals = remaining;
			// A covered dialog can finish asynchronously. Keep the survivor
			// on top and restore focus past the panel that disappeared.
			for (let i = at; i < remaining; i++) {
				const above = layers[i];
				above.depth.current = i + 1;
				if (layer.panel?.contains(above.opener)) above.opener = layer.opener;
			}
			// Strict Mode remounts a dialog during the same commit. Only a
			// real dismissal should cancel a pending Discard action.
			queueMicrotask(() => notifyModalDepth(modals));
			if (remaining === 0) modalsChanged();
			if (remaining === 0 && appInert) {
				app?.removeAttribute("inert");
				appInert = false;
			}
			if (at !== remaining) return;
			if (layer.opener?.isConnected) {
				layer.opener.focus();
			} else if (remaining > 0) {
				layers[remaining - 1].panel?.focus();
			} else if (remaining === 0) {
				const fallback =
					document.querySelector<HTMLElement>("main, [role='main']") ??
					document.body;
				if (fallback) {
					if (fallback !== document.body && fallback.tabIndex < 0)
						fallback.tabIndex = -1;
					fallback.focus();
				}
			}
		};
	}, [root]);
	// Apply `inert` to `#root` after first paint so toggling it does not
	// force a full-document style recalculation before the overlay paints.
	// Focus and keyboard trapping above are already active synchronously.
	useEffect(() => {
		if (modals > 0 && !appInert) {
			document.getElementById("root")?.setAttribute("inert", "");
			appInert = true;
		}
		return () => {
			if (modals === 0 && appInert) {
				document.getElementById("root")?.removeAttribute("inert");
				appInert = false;
			}
		};
	}, []);
	// Whether this layer has the keyboard now, for its own shortcuts.
	return useCallback(() => ownsKeys(own.current), []);
}

function Backdrop({
	onClose,
	exit = true,
}: { onClose?: () => void; exit?: boolean }) {
	const ref = useRef<HTMLDivElement>(null);
	useExitPresence(ref, undefined, exit);
	return (
		// biome-ignore lint/a11y/useKeyWithClickEvents: Escape and Back provide keyboard dismissal
		<div ref={ref} className={s.scrim} onClick={onClose} aria-hidden="true" />
	);
}

interface PanelProps {
	title: ReactNode;
	onClose: () => void;
	children: ReactNode;
	testId?: string;
}

/** Bottom sheet. Dismiss: scrim tap, Escape, system Back, or a
 * downward drag on the handle area. On a desktop, and on a tablet held
 * sideways, a sheet of actions is a menu beside the button that opened
 * it; `wide` keeps the sheet, for content that needs the room (a grid
 * of pages). */
export function Sheet({
	open,
	title,
	onClose,
	children,
	testId,
	wide = false,
}: PanelProps & { open: boolean; wide?: boolean }) {
	const id = useId();
	const close = useBackClose(`sheet${id}`, open, onClose, true);
	if (!open) return null;
	return createPortal(
		<OpenSheet title={title} onClose={close} testId={testId} wide={wide}>
			{children}
		</OpenSheet>,
		document.body,
	);
}

/** A menu or a sheet, as there is room when it opens. It stays what it
 * is until it closes: a tablet turned meanwhile loses nothing in it. */
function OpenSheet({ wide, ...panel }: PanelProps & { wide: boolean }) {
	const [asMenu] = useState(() => !wide && (isDesktop || hasSideRoom()));
	const Panel = asMenu ? MenuPanel : SheetPanel;
	return <Panel {...panel} />;
}

function SheetPanel({ title, onClose, children, testId }: PanelProps) {
	const ref = useRef<HTMLDivElement>(null);
	const titleId = useId();
	const [drag, setDrag] = useState(0);
	const [dragging, setDragging] = useState(false);
	const start = useRef<{ pointer: number; y: number } | null>(null);
	useModalFocus(ref, onClose);
	// Retained sheet exits exceeded the throttled frame budget.

	// The handle and the title pull the sheet down to close it. Not the
	// buttons beside the title: holding the pointer for the drag would
	// take their click away, and Close would do nothing (#55).
	const onDown = (e: React.PointerEvent) => {
		if ((e.target as Element).closest("button, a, input, select, textarea"))
			return;
		if (start.current || !e.isPrimary || e.button !== 0) return;
		start.current = { pointer: e.pointerId, y: e.clientY };
		setDragging(true);
		(e.currentTarget as HTMLElement).setPointerCapture(e.pointerId);
	};
	const onMove = (e: React.PointerEvent) => {
		if (start.current?.pointer === e.pointerId)
			setDrag(Math.max(0, e.clientY - start.current.y));
	};
	const onUp = (e: React.PointerEvent) => {
		if (start.current?.pointer !== e.pointerId) return;
		const dismiss = e.type === "pointerup" && e.clientY - start.current.y > 90;
		start.current = null;
		setDragging(false);
		setDrag(0);
		if (dismiss) onClose();
	};

	return (
		<>
			<Backdrop onClose={onClose} exit={false} />
			<div
				ref={ref}
				className={s.sheet}
				// biome-ignore lint/a11y/useSemanticElements: custom modal; native <dialog> can't do drag-to-dismiss
				role="dialog"
				aria-modal="true"
				aria-labelledby={titleId}
				tabIndex={-1}
				data-testid={testId}
				style={{
					transform: `translateY(${drag}px)`,
					transition: dragging ? "none" : undefined,
				}}
			>
				<div
					className={s.grip}
					onPointerDown={onDown}
					onPointerMove={onMove}
					onPointerUp={onUp}
					onPointerCancel={onUp}
					onLostPointerCapture={onUp}
				>
					<div className={s.handle} />
					<div className={s.sheetHead}>
						<h2 id={titleId} className={s.sheetTitle} dir="auto">
							{title}
						</h2>
						<IconButton label={t("Close")} onClick={onClose}>
							<X size={20} />
						</IconButton>
					</div>
				</div>
				<div className={s.sheetBody}>{children}</div>
			</div>
		</>
	);
}

/** A menu taller than the window scrolls; its edge fades where more of
 * it is, so a cut-off row reads as one to scroll to. */
function markMore(el: HTMLElement) {
	const more = [
		el.scrollTop > 1 && "above",
		el.scrollTop + el.clientHeight < el.scrollHeight - 1 && "below",
	]
		.filter(Boolean)
		.join(" ");
	if (more) el.dataset.more = more;
	else delete el.dataset.more;
}

/** The form of a sheet of actions on a desktop and a wide tablet: a
 * menu at the pointer, or at the button that was tapped. */
function MenuPanel({ title, onClose, children, testId }: PanelProps) {
	const ref = useRef<HTMLDivElement>(null);
	const body = useRef<HTMLDivElement>(null);
	const titleId = useId();
	// Read before the menu takes the focus from the button it hangs on.
	const [anchor] = useState(anchorBox);

	useLayoutEffect(() => {
		const el = ref.current;
		if (!el) return;
		hung = { menu: el, from: anchor };
		const root = document.documentElement.style;
		const clearSpace = () => {
			root.removeProperty("--menu-left");
			root.removeProperty("--menu-right");
		};
		const place = () => {
			const width = el.offsetWidth;
			const pos = placeMenu(
				anchor,
				width,
				el.offsetHeight,
				window.innerWidth - insetAt("right"),
				window.innerHeight - insetAt("bottom"),
				// Below the window's own buttons, which are over everything, and
				// a tablet's status bar.
				document.querySelector("[data-testid=window-controls]")?.clientHeight ??
					EDGE + insetAt("top"),
			);
			const left = Math.max(pos.left, EDGE + insetAt("left"));
			el.style.left = `${left}px`;
			el.style.top = `${pos.top}px`;
			// A long menu can reach the top of a tablet. Put the message
			// beside it so its action cannot cover a menu item.
			if (!isDesktop && hung?.menu === el) {
				clearSpace();
				const right = window.innerWidth - left - width;
				// A menu can stay open as the window is made narrower.
				// Leave at least a phone's width for the message and its button.
				if (Math.max(left, right) >= 280) {
					const side = left > right ? "--menu-right" : "--menu-left";
					const space = width + Math.min(left, right) + EDGE;
					root.setProperty(side, `${space}px`);
				}
			}
			if (body.current) markMore(body.current);
		};
		place();
		window.addEventListener("resize", place);
		return () => {
			window.removeEventListener("resize", place);
			if (hung?.menu === el) {
				hung = null;
				if (!isDesktop) clearSpace();
			}
		};
	}, [anchor]);

	useModalFocus(ref, onClose);
	useExitPresence(ref);

	/** Up and Down walk the items, as in any menu. */
	const onKey = (e: React.KeyboardEvent) => {
		if (e.key !== "ArrowDown" && e.key !== "ArrowUp") return;
		const items = [
			...(ref.current?.querySelectorAll<HTMLElement>(
				"button:not(:disabled), input",
			) ?? []),
		];
		if (!items.length) return;
		e.preventDefault();
		const from = items.indexOf(document.activeElement as HTMLElement);
		const step = e.key === "ArrowDown" ? 1 : -1;
		const to = from < 0 ? (step > 0 ? 0 : -1) : from + step;
		items[(to + items.length) % items.length].focus();
	};

	return (
		<>
			{/* biome-ignore lint/a11y/useKeyWithClickEvents: pointer shortcut; Escape closes it from the keyboard */}
			<div
				className={s.veil}
				onClick={onClose}
				onContextMenu={(e) => {
					e.preventDefault();
					onClose();
				}}
				aria-hidden="true"
			/>
			<div
				ref={ref}
				className={s.menu}
				// biome-ignore lint/a11y/useSemanticElements: the same items the sheet holds, as a menu
				role="dialog"
				aria-modal="true"
				aria-labelledby={titleId}
				tabIndex={-1}
				data-testid={testId}
				onKeyDown={onKey}
			>
				<h2 id={titleId} className="visually-hidden">
					{title}
				</h2>
				<div
					ref={body}
					className={s.menuBody}
					onScroll={(e) => markMore(e.currentTarget)}
				>
					{children}
				</div>
			</div>
		</>
	);
}

export function SheetItem({
	icon,
	children,
	hint,
	shortcut,
	checked,
	danger,
	onClick,
	disabled,
	testId,
	extra,
}: {
	icon?: ReactNode;
	children: ReactNode;
	hint?: string;
	/** The keys that do the same, shown beside the item on a desktop. */
	shortcut?: string;
	/** A choice that is on (a view mode, a toggle). */
	checked?: boolean;
	danger?: boolean;
	onClick: () => void;
	disabled?: boolean;
	testId?: string;
	/** A small button of its own at the end of the row (Bookmarks: add
	 * one), so two actions that belong together take one row. */
	extra?: ReactNode;
}) {
	if (extra)
		return (
			<div className={s.itemRow}>
				<SheetItem
					icon={icon}
					hint={hint}
					shortcut={shortcut}
					checked={checked}
					danger={danger}
					onClick={onClick}
					disabled={disabled}
					testId={testId}
				>
					{children}
				</SheetItem>
				{extra}
			</div>
		);
	return (
		<button
			type="button"
			className={`${s.item} ${danger ? s.itemDanger : ""} ${checked ? s.itemOn : ""}`}
			onClick={onClick}
			disabled={disabled}
			aria-pressed={checked}
			data-testid={testId}
		>
			{icon}
			<span className={s.itemText}>
				{children}
				{hint && <span className={s.itemHint}>{hint}</span>}
			</span>
			{shortcut && isDesktop && (
				<kbd className={s.itemKeys} dir="ltr">
					{keys(shortcut)}
				</kbd>
			)}
			{/* Which one is chosen, not said by its colour alone. */}
			{checked && <Check size={18} className={s.itemTick} aria-hidden />}
		</button>
	);
}

/** Actions as small tiles, several to a row, so a menu of many stays
 * short: a picture and a word or two each, the longer line kept for the
 * tooltip and screen readers. */
export function SheetTiles({ children }: { children: ReactNode }) {
	const ref = useRef<HTMLDivElement>(null);
	// Rows that come out even: four to a row when there are four, seven or
	// eight, else three. Fewer where a word is too long for its tile
	// ("Переименовать"), as breaking it in two makes it hard to read.
	useLayoutEffect(() => {
		const el = ref.current;
		if (!el) return;
		const fit = () => {
			const n = el.childElementCount;
			const words = [...el.querySelectorAll(`.${s.tileText}`)];
			for (const columns of n === 4
				? [4, 2]
				: n > 6 && n < 9
					? [4, 3, 2]
					: [3, 2]) {
				el.style.gridTemplateColumns = `repeat(${columns}, minmax(0, 1fr))`;
				if (!words.some((word) => word.scrollWidth > word.clientWidth)) break;
			}
		};
		fit();
		window.addEventListener("resize", fit);
		return () => window.removeEventListener("resize", fit);
	});
	return (
		<div ref={ref} className={s.tiles}>
			{children}
		</div>
	);
}

export function SheetTile({
	icon,
	children,
	hint,
	onClick,
	disabled,
	checked,
	testId,
}: {
	icon: ReactNode;
	children: ReactNode;
	/** What it does, or why it can't (shown on hover, read aloud). */
	hint?: string;
	onClick: () => void;
	disabled?: boolean;
	checked?: boolean;
	testId?: string;
}) {
	return (
		<button
			type="button"
			className={`${s.tile} ${checked ? s.itemOn : ""}`}
			onClick={onClick}
			disabled={disabled}
			title={hint}
			aria-pressed={checked}
			data-testid={testId}
		>
			{icon}
			{checked && <Check size={15} className={s.tileCheck} aria-hidden />}
			<span className={s.tileText}>{children}</span>
			{hint && <span className="visually-hidden">{`. ${hint}`}</span>}
		</button>
	);
}

/** What a group of a menu is about. */
export function SheetHeading({ children }: { children: ReactNode }) {
	return <h3 className={s.heading}>{children}</h3>;
}

/** A thin line between the groups of a menu. */
export function SheetDivider() {
	return <hr className={s.divider} />;
}

export function Dialog({
	open,
	title,
	description,
	children,
	actions,
	onClose,
	testId,
	art,
	alert = false,
	fullScreen = false,
	wide = false,
	holds = false,
}: {
	open: boolean;
	title: string;
	/** Short text description referenced by aria-describedby. */
	description?: ReactNode;
	children?: ReactNode;
	actions: ReactNode;
	onClose: () => void;
	testId?: string;
	/** Optional illustration above the title. */
	art?: ReactNode;
	/** An error or a destructive confirmation: announced at once. */
	alert?: boolean;
	/** Fill the available screen, with a flexible body between title and actions. */
	fullScreen?: boolean;
	/** Room for something to make (a signature, a stamp), not a question. */
	wide?: boolean;
	/** Something made in it would be lost: a press beside it leaves it open.
	 * Words typed in it are held without this. */
	holds?: boolean;
}) {
	const id = useId();
	const close = useBackClose(`dialog${id}`, open, onClose, true);
	if (!open) return null;
	return createPortal(
		<DialogPanel
			title={title}
			description={description}
			actions={actions}
			onClose={close}
			testId={testId}
			art={art}
			alert={alert}
			fullScreen={fullScreen}
			holds={holds}
			wide={wide}
		>
			{children}
		</DialogPanel>,
		document.body,
	);
}

function isSimpleDescription(node: ReactNode): boolean {
	if (typeof node === "string" || typeof node === "number") return true;
	return isValidElement(node) && node.type === "p";
}

function DialogPanel({
	title,
	description,
	children,
	actions,
	onClose,
	testId,
	art,
	alert,
	fullScreen,
	wide,
	holds,
}: {
	title: string;
	description?: ReactNode;
	children?: ReactNode;
	actions: ReactNode;
	onClose: () => void;
	testId?: string;
	art?: ReactNode;
	alert: boolean;
	fullScreen: boolean;
	wide: boolean;
	holds: boolean;
}) {
	const ref = useRef<HTMLDivElement>(null);
	const titleId = useId();
	const descriptionId = useId();
	const wrap = useRef<HTMLDivElement>(null);
	useModalFocus(ref, onClose);
	useExitPresence(wrap);
	const describeBody = !description && isSimpleDescription(children);
	const describedBy = description || describeBody ? descriptionId : undefined;
	/** A press beside it puts it away, but never with what was typed in
	 * it: that is how a phone's keyboard is put away, so only that goes. */
	const typed = useRef(false);
	const beside = () => {
		const kept =
			holds ||
			(typed.current &&
				[
					...(ref.current?.querySelectorAll<
						HTMLInputElement | HTMLTextAreaElement
					>(
						"textarea, input:not([type=checkbox], [type=radio], [type=range])",
					) ?? []),
				].some((field) => field.value.trim()));
		if (!kept) return onClose();
		if (ref.current?.contains(document.activeElement)) ref.current.focus();
	};
	return (
		<>
			<Backdrop />
			{/* biome-ignore lint/a11y/useKeyWithClickEvents: pointer shortcut; Escape and Back close it from the keyboard */}
			<div
				ref={wrap}
				className={`${s.dialogWrap} ${fullScreen ? s.fullScreen : ""} ${wide ? s.wide : ""}`}
				onClick={beside}
			>
				{/* biome-ignore lint/a11y/useKeyWithClickEvents: only stops the click reaching the backdrop */}
				<div
					ref={ref}
					className={s.dialog}
					role={alert ? "alertdialog" : "dialog"}
					aria-modal="true"
					aria-labelledby={titleId}
					aria-describedby={describedBy}
					tabIndex={-1}
					onClick={(e) => e.stopPropagation()}
					onInput={() => {
						typed.current = true;
					}}
					data-testid={testId}
				>
					{art && <div className={s.dialogArt}>{art}</div>}
					<h2 id={titleId} className={s.dialogTitle}>
						{title}
					</h2>
					{description && (
						<div id={descriptionId} className={s.dialogBody}>
							{description}
						</div>
					)}
					{children && (
						<div
							id={describeBody ? descriptionId : undefined}
							className={s.dialogBody}
						>
							{children}
						</div>
					)}
					<div className={s.dialogActions}>{actions}</div>
				</div>
			</div>
		</>
	);
}

// ---------- Toasts ----------

interface ToastAction {
	label: string;
	run: () => void;
	/** The message went without its action being taken: what the action
	 * could have brought back may now be let go. Called once, when it
	 * times out or a newer message of the same words takes its place;
	 * never while it is on screen. */
	onExpire?: () => void;
	/** How long it stays, in ms, when it may be missed at first. */
	lasts?: number;
}

interface ToastState {
	message: string;
	action?: ToastAction;
	key: number;
	/** How long it has left on screen, in ms, */
	left: number;
	/** counted from here while its time is running. */
	since?: number;
}

let pushToast: ((t: { message: string; action?: ToastAction }) => void) | null =
	null;

/** Show a short message, optionally with one action (e.g. Undo). */
export function toast(message: string, action?: ToastAction) {
	if (pushToast) pushToast({ message, action });
	// Nowhere to show it: the chance to act has passed at once.
	else action?.onExpire?.();
}

/** Messages with an action waiting to come back, at most. */
const WAITING = 2;
/** A message coming back stays at least this long. */
const BACK_FOR = 2500;
/** And one with an action this long when the reader is at the keyboard:
 * getting to its button takes more than a click. */
const KEYS_FOR = 12_000;

/**
 * The messages at the foot of the screen ("Bookmark added", Undo).
 *
 * Drawn beside the app, not inside it: a dialog makes the app inert, and
 * a message shown while one is open must still be seen, heard and
 * clicked. The live region stays in place and only its words change, so
 * a screen reader announces each message. A message waits while the
 * pointer or the keyboard is on it, so Undo can be reached in time.
 *
 * One message at a time, but one with an action (Undo, Try again) is not
 * lost to the next: it steps aside for it and comes back with the time
 * it had left. Only a newer message of the same words ends it, as a
 * second "Removed from recents" does the first.
 *
 * Ctrl+Z takes the Undo on show, where nothing else has that key.
 */
export function ToastHost() {
	const pending = usePendingTasks();
	const showPending = useDelayed(pending);
	const [current, setCurrent] = useState<ToastState | null>(null);
	const currentRef = useRef(current);
	currentRef.current = current;
	const waiting = useRef<ToastState[]>([]);
	const keys = useRef(0);
	const [held, setHeld] = useState(false);
	const visual = useRef<HTMLDivElement>(null);
	useExitPresence(visual, current?.key);
	// On a phone a sheet fills the foot of the screen, where the message
	// sits: while one is open the message goes to the top instead.
	const over = useSyncExternalStore(watchModals, anyModal);
	const end = useCallback((gone: ToastState, acted: boolean) => {
		if (!acted) gone.action?.onExpire?.();
		const next = waiting.current.shift() ?? null;
		currentRef.current = next;
		setCurrent(next);
	}, []);
	const show = useCallback((t: { message: string; action?: ToastAction }) => {
		const now = currentRef.current;
		if (now?.action) {
			if (now.message === t.message) now.action.onExpire?.();
			else {
				const spent = now.since ? Date.now() - now.since : 0;
				waiting.current.unshift({
					...now,
					since: undefined,
					left: Math.max(now.left - spent, BACK_FOR),
				});
			}
		}
		// A newer message of the same words ends one waiting, too; and no
		// more than a few wait.
		const same = waiting.current.filter((one) => one.message === t.message);
		waiting.current = waiting.current.filter(
			(one) => one.message !== t.message,
		);
		for (const dropped of [...same, ...waiting.current.splice(WAITING)])
			dropped.action?.onExpire?.();
		const next = {
			...t,
			key: ++keys.current,
			left: t.action ? (t.action.lasts ?? 6000) : 3000,
		};
		if (t.action && byKeys) next.left = Math.max(next.left, KEYS_FOR);
		currentRef.current = next;
		setCurrent(next);
	}, []);
	useEffect(() => {
		pushToast = show;
		return () => {
			pushToast = null;
		};
	}, [show]);
	useEffect(() => {
		if (!current || held) return;
		const started = Date.now();
		current.since = started;
		const t = window.setTimeout(() => end(current, false), current.left);
		return () => {
			window.clearTimeout(t);
			// Paused while held: what is left is kept.
			current.since = undefined;
			current.left -= Date.now() - started;
		};
	}, [current, held, end]);
	const act = useCallback(
		(taken: ToastState) => {
			end(taken, true);
			taken.action?.run();
		},
		[end],
	);
	const undo = current?.action?.label === t("Undo") ? current : null;
	useEffect(() => {
		if (!undo) return;
		// At the window, after everything under it has heard the key: a field,
		// a tool and the marks on a page each undo their own.
		const onKey = (e: KeyboardEvent) => {
			if (e.defaultPrevented || e.repeat || !ownsKeys()) return;
			if (comboOf(e) !== "Ctrl+Z") return;
			if (
				(e.target as Element | null)?.closest?.(
					"input, textarea, select, [contenteditable]:not([contenteditable='false'])",
				)
			)
				return;
			e.preventDefault();
			act(undo);
		};
		window.addEventListener("keydown", onKey);
		return () => window.removeEventListener("keydown", onKey);
	}, [undo, act]);
	// A message gone from under the pointer no longer holds the next one.
	useEffect(() => {
		if (!current) setHeld(false);
	}, [current]);
	return createPortal(
		// biome-ignore lint/a11y/useSemanticElements: a live region, not form output
		<div className={s.toastRegion} role="status" aria-live="polite">
			{showPending && (
				<div className={s.pending}>
					<Spinner label={t("Getting ready…")} />
				</div>
			)}
			{current && (
				<div
					ref={visual}
					className={s.toast}
					key={current.key}
					data-over={over ? "" : undefined}
					onPointerEnter={() => setHeld(true)}
					onPointerLeave={() => setHeld(false)}
					onFocus={() => setHeld(true)}
					onBlur={() => setHeld(false)}
					data-testid="toast"
				>
					<span>{current.message}</span>
					{current.action && (
						<button
							type="button"
							className={s.toastAction}
							onClick={() => act(current)}
						>
							{current.action.label}
						</button>
					)}
				</div>
			)}
		</div>,
		document.body,
	);
}
