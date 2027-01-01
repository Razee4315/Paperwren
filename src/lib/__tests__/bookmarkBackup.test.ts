import { describe, expect, it } from "vitest";
import {
	bringBookmarks,
	carryBookmarks,
	claimBookmarks,
	waitingKey,
} from "../bookmarkBackup";
import type { Bookmark } from "../bookmarks";

const mark = (id: string, page: number, label = id): Bookmark => ({
	id,
	label,
	position: {
		kind: "pdf",
		page,
		top: 700,
		left: 0,
		scale: "page-width",
		rotation: 0,
	},
	at: 1,
});

describe("bookmarks in a backup", () => {
	const book = { id: "r2old", name: "Book.pdf", size: 1234 };
	const list = [mark("a", 3), mark("b", 9)];

	it("wait on another device for the file of the same name and size", () => {
		const carried = carryBookmarks({ r2old: list, r2gone: list }, [book]);
		expect(carried).toEqual([
			{ id: "r2old", name: "Book.pdf", size: 1234, list },
			{ id: "r2gone", list },
		]);
		const waiting = waitingKey("Book.pdf", 1234);
		const there = bringBookmarks({}, carried, []);
		expect(there).toEqual({ [waiting]: list, r2gone: list });
		// Backed up again before the file was opened, they keep its name.
		expect(carryBookmarks(there, [])[0]).toMatchObject({
			name: "Book.pdf",
			size: 1234,
		});
		const claimed = claimBookmarks(there, "r2new", waiting);
		expect(claimed).toEqual({ r2new: list, r2gone: list });
		expect(claimBookmarks(claimed, "r2new", waiting)).toBe(claimed);
	});

	it("join the ones here, each place once, and replace none", () => {
		const carried = carryBookmarks({ r2old: list }, [book]);
		const mine = mark("mine", 3, "My own name for it");
		const here = bringBookmarks({ r2old: [mine] }, carried, [book]);
		expect(here).toEqual({ r2old: [mine, list[1]] });
		// Brought back twice, or to a file known here by another address.
		expect(bringBookmarks(here, carried, [book])).toEqual(here);
		expect(
			bringBookmarks({ r2here: list }, carried, [{ ...book, id: "r2here" }]),
		).toEqual({ r2here: list });
	});

	it("leave out what is not a bookmark", () => {
		expect(bringBookmarks({}, "nothing", [])).toEqual({});
		expect(
			bringBookmarks({}, [null, { id: 4, list }, { id: "x", list: [1] }], []),
		).toEqual({});
	});
});
