// @vitest-environment jsdom
import { describe, expect, it } from "vitest";
import { backend, treeListing } from "../backend";
import {
	forgetPictures,
	pictureAlias,
	picturesAround,
	rememberPictures,
	watchPictures,
} from "../siblings";

const file = (name: string, folder = "day") => ({
	name,
	folder,
	size: 24,
	modified: 0,
	uri: `content://example/${folder}/${name}`,
});

describe("provider folder scans", () => {
	it("keeps different browser picks with identical metadata separate", async () => {
		const a = new File(["a"], "page.jpg", { lastModified: 5 });
		const b = new File(["b"], "page.jpg", { lastModified: 5 });
		window.__paperwrenTestFiles = [a, b, a];
		const picked = await backend.pickFiles();
		const [first, other, again] = await Promise.all(
			picked.map((open) => open()),
		);
		expect(first.id).not.toBe(other.id);
		expect(first.reopen).not.toEqual(other.reopen);
		expect(again.id).toBe(first.id);
	});

	it("distinguishes empty, failed, revoked and incomplete scans", () => {
		const files = [file("page.pdf")];
		expect(treeListing([])).toEqual({ status: "empty", files: [] });
		expect(treeListing(null)).toEqual({ status: "unavailable", files: [] });
		for (const status of ["revoked", "unavailable"] as const) {
			expect(treeListing({ status, files })).toEqual({ status, files: [] });
		}
		expect(treeListing({ status: "partial", files })).toMatchObject({
			status: "partial",
			files: [{ name: "page.pdf", folder: "day" }],
		});
		expect(treeListing({ status: "ready", files: [] }).status).toBe("partial");
		const malformed = { ...files[0], uri: "" };
		expect(treeListing([...files, ...files, malformed])).toMatchObject({
			status: "partial",
			files: [{ name: "page.pdf" }],
		});
	});

	it("says a large folder was cut short, which is no failure", () => {
		const files = [file("page.pdf")];
		expect(
			treeListing({ status: "ready", files, limited: true }),
		).toMatchObject({ status: "ready", limited: true });
		// Both can be true of one folder.
		expect(
			treeListing({ status: "partial", files, limited: true }),
		).toMatchObject({ status: "partial", limited: true });
		// Nothing found before the limit: the rest may hold documents.
		for (const status of ["ready", "empty"] as const)
			expect(treeListing({ status, files: [], limited: true })).toEqual({
				status: "partial",
				files: [],
				limited: true,
			});
		expect(treeListing({ status: "ready", files })).not.toHaveProperty(
			"limited",
		);
	});

	it("steps through the visible pictures in order and drops stale grants", () => {
		const [b, other, a, hidden, picked] = treeListing([
			file("b.jpg"),
			file("notes.pdf"),
			file("a.jpg"),
			file("hidden.jpg", "night"),
			file("b.jpg", "picked"),
		]).files.map(({ request }) => request);
		rememberPictures([b, other, a], "photos");
		expect(picturesAround(a.id)).toEqual([b, a]);
		expect(picturesAround(other.id)).toEqual([]);
		expect(picturesAround(hidden.id)).toEqual([]);
		const prior = picturesAround(a.id);
		pictureAlias(b.id, picked);
		expect(prior).toEqual([b, a]);
		expect(picturesAround(a.id)).not.toBe(prior);
		expect(picturesAround(b.id)).toEqual([]);
		expect(picturesAround(picked.id)).toEqual([picked, a]);
		let current = picturesAround(a.id);
		const stop = watchPictures(() => {
			current = picturesAround(a.id);
		});
		forgetPictures("photos");
		stop();
		expect(current).toEqual([]);
		expect(picturesAround(a.id)).toEqual([]);
		expect(picturesAround(picked.id)).toEqual([]);
	});
});
