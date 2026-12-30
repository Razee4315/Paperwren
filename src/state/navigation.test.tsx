// @vitest-environment jsdom
import type { NavState, Screen } from "@/lib/navigation";
import { Dialog, Sheet, ownsKeys } from "@/ui/Overlay";
import { type ReactNode, act, useState } from "react";
import { type Root, createRoot } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { LeaveScope, screenScope, useLeaveGuard } from "./leave";
import { NavigationProvider, useBackClose, useNav } from "./navigation";

let host: HTMLDivElement;
let root: Root;
let nav: ReturnType<typeof useNav>;

function Watch() {
	nav = useNav();
	return null;
}

function render(children: ReactNode) {
	act(() => {
		root.render(
			<NavigationProvider>
				<Watch />
				{children}
			</NavigationProvider>,
		);
	});
}

function back() {
	act(() => {
		expect(window.__paperwrenHandleBack?.()).toBe(true);
	});
}

function pressEscape(repeat = false) {
	act(() => {
		const event = new KeyboardEvent("keydown", {
			key: "Escape",
			bubbles: true,
			cancelable: true,
			repeat,
		});
		document.activeElement?.dispatchEvent(event);
		expect(event.defaultPrevented).toBe(true);
	});
}

beforeEach(() => {
	vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
	vi.stubGlobal("matchMedia", () => ({ matches: true }));
	host = document.body.appendChild(document.createElement("div"));
	host.id = "root";
	root = createRoot(host);
});

afterEach(async () => {
	await act(async () => root.unmount());
	host.remove();
	vi.unstubAllGlobals();
});

describe("Back and keyboard ownership", () => {
	it("keeps keyboard focus when a covered dialog finishes first", () => {
		const dismiss = vi.fn();
		function Panels({ lower, upper }: { lower: boolean; upper: boolean }) {
			return (
				<>
					<button type="button">Open</button>
					<Dialog open={lower} title="First" actions={null} onClose={vi.fn()}>
						<input aria-label="First field" />
					</Dialog>
					<Dialog open={upper} title="Last" actions={null} onClose={dismiss}>
						<input aria-label="Last field" />
					</Dialog>
				</>
			);
		}
		render(<Panels lower={false} upper={false} />);
		const opener = host.querySelector("button");
		opener?.focus();
		render(<Panels lower upper={false} />);
		render(<Panels lower upper />);
		render(<Panels lower={false} upper />);
		expect(document.activeElement?.getAttribute("aria-label")).toBe(
			"Last field",
		);
		pressEscape();
		expect(dismiss).toHaveBeenCalledOnce();
		render(<Panels lower={false} upper={false} />);
		expect(document.activeElement).toBe(opener);
	});

	it("keeps the refusing dialog active until the close is accepted", () => {
		let busy = true;
		const requested = vi.fn();
		function Busy() {
			const [open, setOpen] = useState(false);
			return (
				<>
					<button type="button" onClick={() => setOpen(true)}>
						Open
					</button>
					<Dialog
						title="Busy"
						open={open}
						actions={null}
						onClose={() => {
							requested();
							if (!busy) setOpen(false);
						}}
					>
						<input aria-label="Password" />
					</Dialog>
				</>
			);
		}
		render(<Busy />);
		act(() => nav.push({ kind: "settings" }));
		const button = host.querySelector("button");
		if (!button) throw new Error("Missing opener");
		button.focus();
		// The dialog restores focus during layout cleanup, while React
		// pauses synthetic events. Count native focus changes on the opener.
		const restored = vi.fn();
		button.addEventListener("focus", restored);
		act(() => button.click());
		const field = document.querySelector("input");
		expect(field).toBeInstanceOf(HTMLInputElement);
		pressEscape();
		pressEscape(true);
		expect(requested).toHaveBeenCalledTimes(1);
		back();
		back();
		expect(nav.state.screens.at(-1)?.kind).toBe("settings");
		expect(nav.state.overlays).toHaveLength(1);
		expect(document.activeElement).toBe(field);
		expect(ownsKeys()).toBe(false);
		expect(ownsKeys(1)).toBe(true);
		expect(host.hasAttribute("inert")).toBe(true);
		expect(restored).not.toHaveBeenCalled();

		busy = false;
		pressEscape();
		expect(nav.state.overlays).toHaveLength(0);
		expect(document.activeElement).toBe(button);
		expect(restored).toHaveBeenCalledTimes(1);
		expect(ownsKeys()).toBe(true);
		expect(host.hasAttribute("inert")).toBe(false);
		back();
		expect(nav.state.screens).toHaveLength(1);
	});

	it("a pending inner dialog cannot release its parent to repeated Back", () => {
		const outer = vi.fn();
		const inner = vi.fn();
		function Panels({ waiting }: { waiting: boolean }) {
			return (
				<Dialog open title="Parent" actions={null} onClose={outer}>
					<Dialog
						open={waiting}
						title="Saving"
						actions={null}
						onClose={inner}
					/>
				</Dialog>
			);
		}
		render(<Panels waiting={false} />);
		render(<Panels waiting />);
		pressEscape();
		back();
		back();
		expect(inner).toHaveBeenCalled();
		expect(outer).not.toHaveBeenCalled();
		expect(ownsKeys(2)).toBe(true);
		render(<Panels waiting={false} />);
		expect(ownsKeys(1)).toBe(true);
		back();
		expect(outer).toHaveBeenCalledTimes(1);
	});
});

function viewer(key: number): Screen {
	const id = String(key);
	return {
		kind: "viewer",
		key,
		request: {
			id,
			size: 10,
			name: `${id}.pdf`,
			nameVerified: true,
			reopen: { kind: "uri", uri: `content://provider/${id}` },
		},
	};
}

describe("covered editors", () => {
	it("gives Back to a visible dialog owned by a covered editor", () => {
		const close = vi.fn();
		const screen = { kind: "notes" } as const;
		render(null);
		act(() => {
			nav.push(screen);
			nav.push(viewer(2));
		});
		render(
			<LeaveScope.Provider value={screenScope(screen, 1)}>
				<Dialog open title="Save copy" onClose={close} actions={null}>
					<p>Unsaved note</p>
				</Dialog>
			</LeaveScope.Provider>,
		);
		back();
		expect(close).toHaveBeenCalledOnce();
		expect(nav.state.screens.at(-1)).toEqual(viewer(2));
	});

	it("cannot pop a new viewer when an older close resolves late", async () => {
		render(null);
		const first = viewer(1);
		act(() => nav.push(first));
		let approve!: () => void;
		const done = new Promise<void>((resolve) => {
			approve = resolve;
		});
		const send = vi.fn(async (_state: NavState, pop: () => void) => {
			await done;
			pop();
		});
		const stop = nav.onLeave(send);
		act(() => nav.closeViewer(1));
		back();
		expect(send).toHaveBeenCalledOnce();
		act(() => nav.push(viewer(2)));
		await act(async () => {
			approve();
			await done;
		});
		expect(nav.state.screens.at(-1)).toEqual(viewer(2));
		stop();
		act(() => nav.closeViewer(1));
		expect(nav.state.screens.at(-1)).toEqual(viewer(2));
		act(() => {
			nav.closeViewer(2);
			nav.closeViewer(2);
		});
		expect(nav.state.screens.at(-1)).toBe(first);
	});

	for (const screen of [
		{ kind: "notes" },
		{ kind: "tools" },
		{ kind: "tools", tool: "compress" },
	] as const) {
		const direct = "tool" in screen;
		it(`returns to ${direct ? "a direct tool" : screen.kind} after both viewers`, () => {
			const leave = vi.fn();
			const close = vi.fn();
			function Editor() {
				useBackClose("editor", !direct, close);
				useLeaveGuard(true, leave);
				return null;
			}
			render(
				<LeaveScope.Provider value={screenScope(screen, 1)}>
					<Editor />
				</LeaveScope.Provider>,
			);
			act(() => nav.push(screen));
			expect(nav.state.overlays).toEqual(direct ? [] : ["editor"]);
			act(() => {
				nav.push(viewer(1));
				nav.push(viewer(2));
			});
			expect(nav.state.overlays).toEqual([]);
			back();
			expect(nav.state.screens.at(-1)).toEqual(viewer(1));
			back();
			expect(nav.state.screens.at(-1)).toBe(screen);
			expect(close).not.toHaveBeenCalled();
			expect(leave).not.toHaveBeenCalled();
			back();
			expect(direct ? leave : close).toHaveBeenCalledTimes(1);
		});
	}
});

function pointer(target: Element, type: string, y: number, id = 1) {
	const event = new MouseEvent(type, { bubbles: true, clientY: y });
	Object.assign(event, { pointerId: id, isPrimary: true });
	act(() => {
		target.dispatchEvent(event);
	});
}

it("resets interrupted sheet drags and dismisses only on the active release", () => {
	const close = vi.fn();
	render(
		<Sheet open wide title="Pages" onClose={close}>
			<p>Scrollable content</p>
		</Sheet>,
	);
	const sheet = document.querySelector<HTMLElement>('[role="dialog"]');
	const grip = sheet?.firstElementChild;
	const body = sheet?.lastElementChild;
	if (!sheet || !grip || !body) throw new Error("Missing sheet");
	Object.assign(grip, { setPointerCapture: vi.fn() });
	for (const cancel of ["pointercancel", "lostpointercapture"]) {
		pointer(grip, "pointerdown", 100);
		pointer(grip, "pointermove", 240);
		expect(sheet.style.transform).toBe("translateY(140px)");
		pointer(grip, cancel, 240);
		pointer(grip, "pointerup", 240);
		expect(sheet.style.transform).toBe("translateY(0px)");
	}
	pointer(body, "pointerdown", 10);
	pointer(body, "pointermove", 240);
	pointer(body, "pointerup", 240);
	pointer(grip, "pointerdown", 100);
	pointer(grip, "pointerup", 240, 2);
	expect(close).not.toHaveBeenCalled();
	pointer(grip, "pointerup", 240);
	pointer(grip, "lostpointercapture", 240);
	expect(close).toHaveBeenCalledTimes(1);
	expect(ownsKeys(1)).toBe(true);
});
