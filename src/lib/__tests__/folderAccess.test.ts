// @vitest-environment jsdom
import {
	addFolder,
	normalizeFolders,
	regrantFolder,
	removeFolder,
} from "@/state/folders";
import { afterEach, expect, it, vi } from "vitest";
import { type Folder, backend } from "../backend";

afterEach(() => {
	vi.restoreAllMocks();
});

it("records a tree before keeping access, then waits for release before forgetting", async () => {
	const id = "content://example/tree/reports";
	const folder: Folder = {
		id,
		name: "Reports",
		source: { kind: "tree", uri: id },
	};
	let stored: unknown = [];
	vi.spyOn(backend, "storeGet").mockImplementation(async () => stored);
	const write = vi
		.spyOn(backend, "storeSet")
		.mockImplementation(async (_, next) => {
			stored = next;
		});
	const pick = vi.spyOn(backend, "pickFolder").mockResolvedValue(folder);
	const keep = vi
		.spyOn(backend, "keepDocument")
		.mockImplementation(async () => {
			expect(stored).toEqual([folder]);
			return true;
		});
	const release = vi.spyOn(backend, "forgetFolder").mockReturnValue(false);
	write.mockRejectedValueOnce(new Error("full"));
	await expect(addFolder()).rejects.toThrow();
	expect(keep).not.toHaveBeenCalled();
	expect(await addFolder()).toEqual(folder);
	expect(keep).toHaveBeenCalledWith(id);

	write.mockRejectedValueOnce(new Error("full"));
	await expect(removeFolder(id)).rejects.toThrow();
	expect(release).not.toHaveBeenCalled();
	expect(stored).toEqual([folder]);
	await expect(removeFolder(id)).rejects.toThrow();
	expect(normalizeFolders(stored)).toEqual([{ ...folder, releasing: true }]);
	expect(await regrantFolder(id)).toBe(false);
	expect(keep).toHaveBeenCalledOnce();
	release.mockReturnValue(true);
	write.mockRejectedValueOnce(new Error("full"));
	await expect(removeFolder(id)).rejects.toThrow();
	expect(normalizeFolders(stored)).toEqual([{ ...folder, releasing: true }]);
	await removeFolder(id);
	expect(stored).toEqual([]);
	await addFolder();
	let finish!: (result: Folder) => void;
	pick.mockImplementationOnce(
		() =>
			new Promise<Folder>((resolve) => {
				finish = resolve;
			}),
	);
	const grant = regrantFolder(id);
	await removeFolder(id);
	finish(folder);
	expect(await grant).toBe(false);
	expect(keep).toHaveBeenCalledTimes(2);
});
