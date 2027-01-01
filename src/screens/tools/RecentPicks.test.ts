// @vitest-environment jsdom
import type { RecentEntry } from "@/lib/types";
import { expect, it } from "vitest";
import { recentsFor } from "./RecentPicks";

const entry = (
	name: string,
	format: RecentEntry["format"],
	openedAt: number,
	over: Partial<RecentEntry> = {},
): RecentEntry => ({
	id: name,
	name,
	format,
	size: 1,
	reopen: { kind: "path", path: `/home/${name}` },
	openedAt,
	pinned: false,
	...over,
});

it("offers the latest files a tool can take, and none known to be gone", () => {
	const list = [
		entry("old.pdf", "pdf", 1, { pinned: true }),
		entry("letter.docx", "docx", 9),
		entry("photo.jpg", "image", 7),
		entry("lease.pdf", "pdf", 5),
		entry("gone.pdf", "pdf", 8, { unavailable: true }),
		entry("form.pdf", "pdf", 6),
		entry("bill.pdf", "pdf", 4),
		entry("book.pdf", "pdf", 3),
	];
	const names = (takes: Parameters<typeof recentsFor>[1]) =>
		recentsFor(list, takes).map((e) => e.name);
	expect(names("pdf")).toEqual([
		"form.pdf",
		"lease.pdf",
		"bill.pdf",
		"book.pdf",
	]);
	expect(names("image")).toEqual(["photo.jpg"]);
	for (const takes of ["pages", "any"] as const)
		expect(names(takes)).toEqual([
			"photo.jpg",
			"form.pdf",
			"lease.pdf",
			"bill.pdf",
		]);
});
