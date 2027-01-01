import { describe, expect, it } from "vitest";
import {
	type Bookmark,
	addBookmark,
	bookmarkChange,
	joinBookmarks,
	migrateBookmarkKeys,
	normalizeBookmarks,
	recoverBookmarks,
	removeBookmark,
	samePlace,
} from "../bookmarks";
import { idForReopen, legacyIdForReopen } from "../recents";
import type { Position } from "../types";

const pdf = (page: number, top = 700): Position => ({
	kind: "pdf",
	page,
	top,
	left: 0,
	scale: "page-width",
	rotation: 0,
});
const mark = (id: string, position: Position, label = id): Bookmark => ({
	id,
	label,
	position,
	at: 1,
});

describe("bookmarks", () => {
	it("declines overflow at either end and restores a replaced entry at capacity", () => {
		const full = Array.from({ length: 500 }, (_, i) =>
			mark(String(i), pdf(i + 2)),
		);
		expect(bookmarkChange(full, mark("early", pdf(1)))).toBeNull();
		expect(bookmarkChange(full, mark("late", pdf(502)))).toBeNull();
		const change = bookmarkChange(full, mark("replacement", pdf(9)));
		if (!change) throw new Error("Should replace at capacity");
		expect(change.undo(change.next)).toEqual(full);
	});

	it("restores every nearby place without overwriting a newer bookmark", () => {
		const before = [mark("a", pdf(2, 550)), mark("b", pdf(2, 500))];
		const change = bookmarkChange(before, mark("new", pdf(2, 525)));
		if (!change) throw new Error("Should replace both places");
		expect(change.undo(change.next)).toEqual(before);
		const later = addBookmark(change.next, mark("other", pdf(2, 526)));
		expect(change.undo(later)).toBeNull();
		const unrelated = mark("other", pdf(5));
		expect(change.undo([...change.next, unrelated])).toEqual([
			...before,
			unrelated,
		]);
	});
	it("moves only unambiguous earlier records, leaving collisions unassigned", () => {
		const a = { kind: "path", path: "/Ab.pdf" } as const;
		const b = { kind: "path", path: "/BA.pdf" } as const;
		const list = [mark("a", pdf(2))];
		const old = { [legacyIdForReopen(a)]: list };
		expect(migrateBookmarkKeys(old, [a, b])).toEqual(old);
		expect(migrateBookmarkKeys(old, [a])).toEqual({ [idForReopen(a)]: list });
	});
	it("keeps current places and leaves unassigned overflow available", () => {
		const current = Array.from({ length: 499 }, (_, i) =>
			mark(String(i), pdf(i + 1)),
		);
		const older = [
			mark("same", pdf(2)),
			mark("fits", pdf(500)),
			mark("more", pdf(501)),
		];
		const next = recoverBookmarks({ current, older }, "current", "older");
		expect(next.current).toEqual([...current, older[1]]);
		expect(next.older).toEqual([older[0], older[2]]);
		expect(recoverBookmarks(next, "current", "older")).toBe(next);
	});
	it("joins the bookmarks of one file under its new address, each place once", () => {
		const other = [mark("x", pdf(1))];
		const all = {
			old: [mark("a", pdf(2)), mark("b", pdf(9))],
			now: [mark("c", pdf(5)), mark("d", pdf(9), "Mine")],
			other,
		};
		const joined = joinBookmarks(all, "old", "now");
		expect(joined).not.toHaveProperty("old");
		expect(joined.now.map((b) => b.id)).toEqual(["a", "c", "d"]);
		expect(joined.other).toBe(other);
		expect(joinBookmarks({ old: other }, "old", "now")).toEqual({
			now: other,
		});
		// Nothing to move, and run again on what it gave: the same.
		expect(joinBookmarks(joined, "old", "now")).toBe(joined);
	});
	it("keeps them in reading order", () => {
		let list: Bookmark[] = [];
		list = addBookmark(list, mark("c", pdf(9)));
		list = addBookmark(list, mark("a", pdf(2, 100)));
		list = addBookmark(list, mark("b", pdf(2, 600)));
		// Higher on page 2 (a larger top) comes first.
		expect(list.map((b) => b.id)).toEqual(["b", "a", "c"]);
	});

	it("a second bookmark at the same place replaces the first", () => {
		let list = addBookmark([], mark("a", pdf(3, 500), "Old"));
		list = addBookmark(list, mark("b", pdf(3, 490), "New"));
		expect(list).toHaveLength(1);
		expect(list[0].label).toBe("New");
		expect(
			samePlace(
				{ kind: "scroll", ratio: 0.5 },
				{ kind: "scroll", ratio: 0.503 },
			),
		).toBe(true);
		expect(
			samePlace({ kind: "slides", slide: 1 }, { kind: "slides", slide: 2 }),
		).toBe(false);
	});

	it("tidies labels and removes by id", () => {
		const long = `  ${"word ".repeat(60)}`;
		const list = addBookmark([], mark("a", pdf(1), long));
		expect(list[0].label.length).toBeLessThanOrEqual(120);
		expect(list[0].label.startsWith("word word")).toBe(true);
		expect(removeBookmark(list, "a")).toEqual([]);
	});

	it("drops what storage cannot use", () => {
		expect(normalizeBookmarks(null)).toEqual({});
		expect(normalizeBookmarks([1, 2])).toEqual({});
		const read = normalizeBookmarks({
			f1: [
				mark("ok", pdf(4)),
				{ id: "no-position", label: "x" },
				{ id: 7, position: pdf(1) },
			],
			f2: "not a list",
			f3: [],
		});
		expect(Object.keys(read)).toEqual(["f1"]);
		expect(read.f1.map((b) => b.id)).toEqual(["ok"]);
	});
});
