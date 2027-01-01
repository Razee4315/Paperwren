// @vitest-environment jsdom
import { NavigationProvider } from "@/state/navigation";
import { act, useState } from "react";
import { type Root, createRoot } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { askLeave, useLeaveGuard } from "../state/leave";
import { LeaveHost } from "./LeaveHost";

let host: HTMLDivElement;
let root: Root;

/** A tool with work in it; saving it clears the work, as tools do. */
function Tool({ save }: { save?: () => Promise<boolean> }) {
	const [dirty, setDirty] = useState(true);
	useLeaveGuard(
		dirty,
		undefined,
		undefined,
		save &&
			(async () => {
				const ok = await save();
				if (ok) setDirty(false);
				return ok;
			}),
	);
	return null;
}
const show = (save?: () => Promise<boolean>) =>
	act(() =>
		root.render(
			<NavigationProvider>
				<LeaveHost />
				<Tool save={save} />
			</NavigationProvider>,
		),
	);
const button = (id: string) =>
	document.querySelector<HTMLButtonElement>(`[data-testid="${id}"]`);
const press = (id: string) =>
	act(async () => {
		button(id)?.click();
		await vi.advanceTimersByTimeAsync(20);
	});

beforeEach(() => {
	vi.useFakeTimers();
	vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
	vi.stubGlobal("matchMedia", () => ({ matches: true }));
	host = document.body.appendChild(document.createElement("div"));
	host.id = "root";
	root = createRoot(host);
});
afterEach(async () => {
	await act(async () => root.unmount());
	host.remove();
	vi.useRealTimers();
	vi.unstubAllGlobals();
});

describe("leaving work that is not saved", () => {
	it("offers to save first, then goes where the reader was going", async () => {
		show(async () => true);
		const go = vi.fn();
		act(() => askLeave(null, go));
		expect(button("leave-save")?.textContent).toBe("Save a copy");
		await press("leave-save");
		expect(go).toHaveBeenCalledTimes(1);
		expect(button("leave-save")).toBeNull();
	});

	it("stays when nothing was saved, and can be asked again", async () => {
		show(async () => false);
		const go = vi.fn();
		act(() => askLeave(null, go));
		await press("leave-save");
		expect(go).not.toHaveBeenCalled();
		expect(button("leave-save")).toBeNull();
		act(() => askLeave(null, go));
		expect(button("leave-save")).not.toBeNull();
		await press("leave-discard");
		expect(go).toHaveBeenCalledTimes(1);
	});

	it("offers no saving where there is none", async () => {
		show();
		const go = vi.fn();
		act(() => askLeave(null, go));
		expect(button("leave-save")).toBeNull();
		await press("leave-discard");
		expect(go).toHaveBeenCalledTimes(1);
	});
});
