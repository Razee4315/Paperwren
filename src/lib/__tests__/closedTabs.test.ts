import { describe, expect, it } from "vitest";
import { type ClosedTab, takeClosed, withClosed } from "../closedTabs";
import type { Reopen } from "../types";

const tab = (name: string, at = 0, reopen?: Reopen): ClosedTab => ({
	request: {
		id: name,
		name,
		nameVerified: true,
		size: 1,
		reopen: reopen ?? { kind: "path", path: `C:\\${name}` },
	},
	at,
	seen: true,
});
const names = (list: ClosedTab[]) => list.map((one) => one.request.name);
const all = () => true;

describe("tabs closed in this window", () => {
	it("come back last closed first, each at its place", () => {
		let list: ClosedTab[] = [];
		list = withClosed(list, tab("a.pdf", 2));
		list = withClosed(list, tab("b.pdf", 0));
		const first = takeClosed(list, all);
		expect(first?.tab).toMatchObject({ at: 0, request: { name: "b.pdf" } });
		const second = takeClosed(first?.rest ?? [], all);
		expect(second?.tab).toMatchObject({ at: 2, request: { name: "a.pdf" } });
		expect(takeClosed(second?.rest ?? [], all)).toBeNull();
	});

	it("are each remembered once, and not without end", () => {
		let list = [tab("a.pdf", 0), tab("b.pdf", 1)];
		list = withClosed(list, tab("a.pdf", 5));
		expect(names(list)).toEqual(["b.pdf", "a.pdf"]);
		for (let i = 0; i < 50; i++) list = withClosed(list, tab(`${i}.pdf`));
		expect(list).toHaveLength(20);
		expect(names(list).at(-1)).toBe("49.pdf");
	});

	it("are not, for a file held only in memory", () => {
		const inside = tab("inside.pdf", 0, { kind: "memory", key: "m1" });
		expect(withClosed([tab("a.pdf")], inside)).toEqual([tab("a.pdf")]);
	});

	it("that cannot be opened do not stand before one that can", () => {
		const list = [tab("a.pdf"), tab("gone.pdf"), tab("broken.pdf")];
		const last = takeClosed(list, ({ request }) => request.name === "a.pdf");
		expect(last?.tab.request.name).toBe("a.pdf");
		expect(last?.rest).toEqual([]);
	});
});
