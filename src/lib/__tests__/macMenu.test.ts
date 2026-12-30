// @vitest-environment jsdom
import { expect, it, vi } from "vitest";
import { installMenu, setMenuEditing, setMenuViewing } from "../macMenu";
import { matches, setCustomShortcuts } from "../shortcuts";

type Command = {
	action: () => void;
	accelerator?: string;
	enabled: boolean;
};

const native = vi.hoisted(() => ({
	commands: new Map<string, Command>(),
	close: vi.fn(),
	put: vi.fn(),
	top: true,
}));

vi.mock("../env", () => ({ isMac: true, isDesktop: true }));
vi.mock("../fullscreen", () => ({ toggleFullscreen: vi.fn() }));
vi.mock("@/ui/Overlay", () => ({ ownsKeys: () => native.top }));
vi.mock("@tauri-apps/api/window", () => ({
	getCurrentWindow: () => ({ onFocusChanged: vi.fn(), close: native.close }),
}));
vi.mock("@tauri-apps/api/menu", () => ({
	Menu: {
		new: async () => ({ setAsAppMenu: native.put, close: vi.fn() }),
	},
	Submenu: {
		new: async () => ({ setAsWindowsMenuForNSApp: vi.fn() }),
	},
	PredefinedMenuItem: { new: async () => ({}) },
	MenuItem: {
		new: async (options: Command & { text: string }) => {
			const item = {
				...options,
				enabled: true,
				setEnabled: async (enabled: boolean) => {
					item.enabled = enabled;
				},
			};
			native.commands.set(options.text, item);
			return item;
		},
	},
}));

it("lets the editor receive moved Mac accelerators and restores the right menu state", async () => {
	const heard: string[] = [];
	const listen = (event: KeyboardEvent) => {
		for (const id of ["open", "close"] as const) {
			if (!matches(event, id)) continue;
			event.preventDefault();
			heard.push(id);
		}
	};
	document.addEventListener("keydown", listen);
	try {
		setCustomShortcuts({ open: [], close: ["Ctrl+O"] });
		setMenuEditing(true);
		installMenu({ settings: vi.fn(), newWindow: vi.fn() });
		await vi.waitFor(() => expect(native.put).toHaveBeenCalled());
		const open = native.commands.get("Open File…");
		const close = native.commands.get("Close");
		const print = native.commands.get("Print…");
		if (!open || !close || !print) throw new Error("Incomplete File menu");
		expect(open.accelerator).toBeUndefined();
		expect(close.accelerator).toBe("Cmd+O");
		expect(close.enabled).toBe(false);
		setMenuViewing(true);
		expect(print.enabled).toBe(false);
		close.action();
		expect(heard).toEqual([]);
		setMenuEditing(false);
		expect(close.enabled).toBe(true);
		expect(print.enabled).toBe(true);
		setMenuViewing(false);
		expect(print.enabled).toBe(false);
		expect(open.enabled).toBe(true);
		open.action();
		close.action();
		native.top = false;
		close.action();
		expect(heard).toEqual(["open", "close"]);
		expect(native.close).not.toHaveBeenCalled();
	} finally {
		document.removeEventListener("keydown", listen);
		setCustomShortcuts({});
		setMenuEditing(false);
		native.top = true;
	}
});
