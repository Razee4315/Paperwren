import { describe, expect, it } from "vitest";
import {
	type NavState,
	backToCaller,
	canGoBack,
	initialNav,
	navReducer,
} from "../navigation";
import type { OpenRequest } from "../types";

const req: OpenRequest = {
	id: "f1",
	name: "a.pdf",
	nameVerified: true,
	size: 1,
	reopen: { kind: "path", path: "/a.pdf" },
};

describe("navReducer", () => {
	it("keeps two paths distinct even when a legacy id collides", () => {
		const first = navReducer(initialNav, {
			type: "push",
			screen: { kind: "viewer", request: req, key: 1 },
		});
		const second = navReducer(first, {
			type: "push",
			screen: {
				kind: "viewer",
				request: { ...req, reopen: { kind: "path", path: "/b.pdf" } },
				key: 2,
			},
		});
		expect(second.screens).toHaveLength(3);
	});

	it("stacks viewers and pops back to Home", () => {
		let s: NavState = navReducer(initialNav, {
			type: "push",
			screen: { kind: "viewer", request: req, key: 1 },
		});
		s = navReducer(s, {
			type: "push",
			screen: {
				kind: "viewer",
				request: { ...req, id: "f2", reopen: { kind: "path", path: "/b.pdf" } },
				key: 2,
			},
		});
		expect(s.screens).toHaveLength(3);
		s = navReducer(s, { type: "pop" });
		s = navReducer(s, { type: "pop" });
		expect(s).toEqual(initialNav);
		expect(navReducer(s, { type: "pop" })).toBe(s);
	});

	it("never stacks Settings on Settings", () => {
		const once = navReducer(initialNav, {
			type: "push",
			screen: { kind: "settings" },
		});
		expect(
			navReducer(once, { type: "push", screen: { kind: "settings" } }),
		).toBe(once);
	});

	it("opens a screen once when it is tapped twice", () => {
		const viewer = navReducer(initialNav, {
			type: "push",
			screen: { kind: "viewer", request: req, key: 1 },
		});
		expect(
			navReducer(viewer, {
				type: "push",
				screen: { kind: "viewer", request: req, key: 2 },
			}),
		).toBe(viewer);
		const tools = navReducer(initialNav, {
			type: "push",
			screen: { kind: "tools" },
		});
		expect(navReducer(tools, { type: "push", screen: { kind: "tools" } })).toBe(
			tools,
		);
		// A different tool, or the same one with a file, is a new screen.
		expect(
			navReducer(tools, {
				type: "push",
				screen: { kind: "tools", tool: "sign", file: req },
			}).screens,
		).toHaveLength(3);
	});

	it("tracks overlays without duplicates", () => {
		let s = navReducer(initialNav, { type: "overlay-open", id: "sheet" });
		s = navReducer(s, { type: "overlay-open", id: "sheet" });
		expect(s.overlays).toEqual(["sheet"]);
		expect(canGoBack(s)).toBe(true);
		s = navReducer(s, { type: "overlay-close", id: "sheet" });
		expect(canGoBack(s)).toBe(false);
	});

	it("puts one viewer in place of another, and never in place of Home", () => {
		const viewer = (key: number) =>
			({ kind: "viewer", request: req, key }) as const;
		let s: NavState = navReducer(initialNav, {
			type: "push",
			screen: viewer(1),
		});
		s = navReducer(s, { type: "replace", screen: viewer(2) });
		expect(s.screens).toHaveLength(2);
		expect(s.screens[1]).toMatchObject({ key: 2 });
		// Back leaves the viewer: no trail of replaced files behind it.
		s = navReducer(s, { type: "pop" });
		expect(s.screens).toEqual([{ kind: "home" }]);
		// With only Home on the stack, a replace opens on top of it.
		s = navReducer(s, { type: "replace", screen: viewer(3) });
		expect(s.screens.map((screen) => screen.kind)).toEqual(["home", "viewer"]);
	});
});

describe("reset", () => {
	it("shows only the screens given, over Home", () => {
		const viewer = (key: number) => ({
			kind: "viewer" as const,
			key,
			request: {
				id: `f${key}`,
				name: `${key}.pdf`,
				nameVerified: true,
				size: 1,
				reopen: { kind: "browser" as const, key: String(key) },
			},
		});
		let state = navReducer(initialNav, { type: "push", screen: viewer(1) });
		state = navReducer(state, { type: "push", screen: { kind: "settings" } });
		state = navReducer(state, { type: "reset", screens: [viewer(2)] });
		expect(state.screens.map((s) => s.kind)).toEqual(["home", "viewer"]);
		expect((state.screens[1] as { key: number }).key).toBe(2);
		state = navReducer(state, { type: "reset", screens: [] });
		expect(state.screens).toEqual(initialNav.screens);
	});
});

describe("a document another app opened with Paperwren (#83)", () => {
	const viewer = (id: string, key: number) =>
		({ kind: "viewer", request: { ...req, id }, key }) as const;
	it("Back goes back to that app while it is on top with nothing over it", () => {
		const shown: NavState = {
			screens: [{ kind: "home" }, viewer("f1", 1)],
			overlays: [],
		};
		expect(backToCaller(shown, "f1")).toBe(true);
		// Over another document read before: still that app.
		expect(
			backToCaller(
				{
					...shown,
					screens: [{ kind: "home" }, viewer("f0", 0), viewer("f1", 1)],
				},
				"f1",
			),
		).toBe(true);
	});
	it("does not while something is over it, or another screen is on top", () => {
		const base: NavState = {
			screens: [{ kind: "home" }, viewer("f1", 1)],
			overlays: ["sheet"],
		};
		expect(backToCaller(base, "f1")).toBe(false);
		expect(
			backToCaller(
				{ screens: [...base.screens, { kind: "tools" }], overlays: [] },
				"f1",
			),
		).toBe(false);
		expect(backToCaller({ ...base, overlays: [] }, "f2")).toBe(false);
		expect(backToCaller({ ...base, overlays: [] }, null)).toBe(false);
	});
});
