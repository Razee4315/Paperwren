import { isDesktop, isTauri } from "./env";
import type { OpenRequest } from "./types";

/**
 * More than one window, on a computer (#109): "New window" (Home's bar,
 * the Mac's File menu, Ctrl+Shift+N) and "Open in new window" on a
 * tab. The shell makes the window (src-tauri/src/windows.rs); the
 * windows share one store, and hear each other's writes (storeSync).
 *
 * In the dev server a browser tab stands in for a window: the tabs
 * share localStorage as the app's windows share their store. A test
 * hook (`__paperwrenTestWindows`) stands in for the shell.
 */

declare global {
	interface Window {
		/** Test hook: each window asked for, by the documents it was
		 * handed (paths; in the browser, the stored file's key). */
		__paperwrenTestWindows?: string[][];
	}
}

/** The label of the window the app opens with (windows.rs, MAIN). */
const FIRST = "main";

/** Where more than one window can be opened: a computer. */
export const canOpenWindows = isDesktop;

/** What a new window is handed to open a document again: its path. In
 * the browser, with the test hook, the stored file's key. Null when a
 * document cannot move: a copy the app holds, or one only this window
 * can read. */
export function windowFileOf(request: Pick<OpenRequest, "reopen">) {
	if (!isDesktop) return null;
	const { reopen } = request;
	if (isTauri) return reopen.kind === "path" ? reopen.path : null;
	if (typeof window === "undefined" || !window.__paperwrenTestWindows)
		return null;
	return reopen.kind === "browser" ? reopen.key : null;
}

let opening = false;

/** Open another window, with `files` (windowFileOf) as its first tabs.
 * Rejects when it could not be opened. A second ask while one is being
 * opened can ignore a repeated shortcut. A tab move needs a real
 * destination before the caller may close its source. */
export async function newWindow(files: string[] = []): Promise<void> {
	if (!isDesktop || opening) {
		if (files.length) throw new Error("No destination window");
		return;
	}
	opening = true;
	try {
		const asked = window.__paperwrenTestWindows;
		if (asked) {
			asked.push(files);
			return;
		}
		if (isTauri) {
			const { invoke } = await import("@tauri-apps/api/core");
			await invoke("new_window", { files });
			return;
		}
		// The dev server: another tab of the app, on the same layout.
		if (!window.open(window.location.pathname + window.location.search))
			throw new Error("blocked");
	} finally {
		opening = false;
	}
}

/** How many of the app's windows are open; one where only one can be. */
export async function windowCount(reserve?: boolean): Promise<number> {
	if (!isTauri || !isDesktop) return 1;
	try {
		const { invoke } = await import("@tauri-apps/api/core");
		return await invoke<number>("window_count", { reserve });
	} catch {
		return 0;
	}
}

/** Whether this is the window the app opened with. The check for
 * updates at start runs there only, not once more in every window. */
export async function isFirstWindow(): Promise<boolean> {
	if (!isTauri || !isDesktop) return true;
	try {
		const { getCurrentWebviewWindow } = await import(
			"@tauri-apps/api/webviewWindow"
		);
		return getCurrentWebviewWindow().label === FIRST;
	} catch {
		return false;
	}
}
