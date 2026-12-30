/**
 * The Mac's menu bar.
 *
 * Built from the web layer (the menu commands are in the core set the
 * desktop capability carries), so it reads in the app's language and
 * the Rust shell needs nothing for it.
 *
 * A click invokes the action, independently of the keys assigned to it.
 * Only supported command combinations become native accelerators. Plain
 * keys stay in the webview, so they can still type into a field.
 */

import { ownsKeys } from "@/ui/Overlay";
import { toggleFullscreen } from "./fullscreen";
import { language, t } from "./i18n";
import {
	NEW_WINDOW_KEYS,
	type ShortcutId,
	hintFor,
	invokeShortcut,
	primaryKey,
	whoHas,
} from "./shortcuts";

type MenuApi = typeof import("@tauri-apps/api/menu");
type Item = Awaited<ReturnType<MenuApi["MenuItem"]["new"]>>;
type Menu = Awaited<ReturnType<MenuApi["Menu"]["new"]>>;

export interface MenuActions {
	settings(): void;
	/** Another window (lib/windows). */
	newWindow(): void;
}

/** Menus are in title case in English; other languages have no such
 * habit. */
const title = (text: string) =>
	language() === "en"
		? text.replace(/(^|\s)([a-z])/g, (_, gap, c) => gap + c.toUpperCase())
		: text;

/** Press ⌘ with a key, as the keyboard would. True when something in
 * the app took it. */
function press(key: string): boolean {
	const target = document.activeElement ?? document.body;
	return !target.dispatchEvent(
		new KeyboardEvent("keydown", {
			key,
			metaKey: true,
			bubbles: true,
			cancelable: true,
		}),
	);
}

function closeWindow() {
	import("@tauri-apps/api/window")
		.then(({ getCurrentWindow }) => getCurrentWindow().close())
		.catch(() => {});
}

async function build(actions: MenuActions) {
	const { Menu, MenuItem, PredefinedMenuItem, Submenu } = await import(
		"@tauri-apps/api/menu"
	);
	type Native = Parameters<MenuApi["PredefinedMenuItem"]["new"]>[0];
	const native = (item: NonNullable<Native>["item"], text?: string) =>
		PredefinedMenuItem.new({ item, text: text && title(text) });
	const line = () => native("Separator");
	const item = (
		text: string,
		accelerator: string | undefined,
		action: () => void,
	) => MenuItem.new({ text: title(text), accelerator, action });
	const command = (id: ShortcutId, text: string) => {
		const key = primaryKey(id);
		const accelerator =
			key && /^Ctrl\+(?:Alt\+)?(?:Shift\+)?[A-Z0-9=-]$/.test(key)
				? key.replace("Ctrl+", "Cmd+")
				: undefined;
		const hint = !accelerator && hintFor(id);
		return MenuItem.new({
			text: hint ? `${title(text)} (${hint})` : title(text),
			accelerator,
			action: () => {
				if (editingKeys || !ownsKeys()) return;
				if (!invokeShortcut(id) && id === "close") closeWindow();
			},
		});
	};
	const all = <T>(items: Array<Promise<T>>) => Promise.all(items);

	// What only a document can answer: off while none is open.
	const print = await command("print", `${t("Print")}…`);
	const zoomIn = await command("zoomIn", t("Zoom in"));
	const zoomOut = await command("zoomOut", t("Zoom out"));
	const fit = await command("zoomReset", t("Fit"));
	const open = await command("open", `${t("Open file")}…`);
	const close = await command("close", t("Close"));
	const find = await command("find", `${t("Find")}…`);

	const app = await Submenu.new({
		text: "Paperwren",
		items: await all([
			native({ About: null }, t("About Paperwren")),
			line(),
			item(`${t("Settings")}…`, "Cmd+,", actions.settings),
			line(),
			native("Services", t("Services")),
			line(),
			native("Hide", t("Hide Paperwren")),
			native("HideOthers", t("Hide others")),
			native("ShowAll", t("Show all")),
			line(),
			native("Quit", t("Quit Paperwren")),
		]),
	});
	const file = await Submenu.new({
		text: title(t("File")),
		items: [
			await item(
				t("New window"),
				whoHas(NEW_WINDOW_KEYS) ? undefined : "Cmd+Shift+N",
				actions.newWindow,
			),
			open,
			await line(),
			// An open document closes; with none, the window does.
			close,
			print,
		],
	});
	const edit = await Submenu.new({
		text: title(t("Edit")),
		items: await all([
			native("Undo", t("Undo")),
			native("Redo", t("Redo")),
			line(),
			native("Cut", t("Cut")),
			native("Copy", t("Copy")),
			native("Paste", t("Paste")),
			// The document, not the app around it; a field selects its own.
			item(t("Select all"), "Cmd+A", () => {
				if (!press("a")) document.execCommand("selectAll");
			}),
			line(),
			Promise.resolve(find),
		]),
	});
	const view = await Submenu.new({
		text: title(t("View")),
		items: [
			zoomIn,
			zoomOut,
			fit,
			await line(),
			await item(t("Full screen"), "Ctrl+Cmd+F", () => {
				if (ownsKeys()) toggleFullscreen();
			}),
		],
	});
	const windows = await Submenu.new({
		text: title(t("Window")),
		items: await all([
			native("Minimize", t("Minimize")),
			native("Maximize", t("Zoom")),
		]),
	});

	const menu = await Menu.new({ items: [app, file, edit, view, windows] });
	return {
		menu,
		windows,
		global: [open, close, find],
		forDocument: [print, zoomIn, zoomOut, fit],
	};
}

let current: {
	menu: Menu;
	windows: Awaited<ReturnType<MenuApi["Submenu"]["new"]>>;
	global: Item[];
	forDocument: Item[];
} | null = null;
let viewing = false;
let editingKeys = false;
let latest = 0;

/** The menu bar is the app's, and each window builds its own, whose
 * items act in that window: the one in front puts its own up. */
async function putUp(menu: NonNullable<typeof current>) {
	await menu.menu.setAsAppMenu();
	await menu.windows.setAsWindowsMenuForNSApp();
}

let following = false;
/** Put this window's menu up whenever it comes to the front. */
function followFocus() {
	if (following) return;
	following = true;
	import("@tauri-apps/api/window")
		.then(({ getCurrentWindow }) =>
			getCurrentWindow().onFocusChanged(({ payload: focused }) => {
				if (focused && current) void putUp(current).catch(() => {});
			}),
		)
		.catch(() => {
			following = false;
		});
}

function apply(documentOnly = false) {
	if (!documentOnly)
		for (const item of current?.global ?? [])
			item.setEnabled(!editingKeys).catch(() => {});
	for (const item of current?.forDocument ?? [])
		item.setEnabled(viewing && !editingKeys).catch(() => {});
}

/** Put the menu bar up, in the language now in use. Call again when the
 * language changes. */
export function installMenu(actions: MenuActions) {
	const mine = ++latest;
	followFocus();
	build(actions)
		.then(async (next) => {
			// A newer one is on its way: this one is never shown.
			if (mine !== latest) return next.menu.close();
			// Built again in a window behind (its language changed from
			// another): it goes up when that window comes to the front.
			if (mine === 1 || document.hasFocus()) await putUp(next);
			const old = current;
			current = next;
			apply();
			await old?.menu.close();
		})
		.catch(() => {});
}

/** Whether a document is open, for the items only one can answer. */
export function setMenuViewing(on: boolean) {
	viewing = on;
	apply(true);
}

/** Leave reassignable keys to the editor, including combinations that
 * would normally be handled by the native menu before the webview. */
export function setMenuEditing(on: boolean) {
	editingKeys = on;
	apply();
}
