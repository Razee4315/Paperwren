// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { backend } from "../backend";
import {
	changeHistory,
	disposeHistory,
	stageHistoryDisposal,
} from "../historyRemoval";
import { holdSources } from "../openFiles";
import { idForReopen } from "../recents";
import { withDocumentWrites } from "../storedValue";
import { type RecentEntry, STORAGE_KEYS } from "../types";

const reopen = { kind: "uri", uri: "content://papers/previous" } as const;
const previous: RecentEntry = {
	id: idForReopen(reopen),
	name: "Previous.pdf",
	format: "pdf",
	reopen,
	size: 42,
	openedAt: 9,
	pinned: false,
};

beforeEach(async () => {
	localStorage.clear();
	await backend.storeSet(STORAGE_KEYS.recents, [previous]);
});
afterEach(() => {
	vi.restoreAllMocks();
	localStorage.clear();
});

describe("removing recent files", () => {
	const copy = {
		kind: "managed",
		path: "/app/imports/session/previous.pdf",
		origin: reopen.uri,
	} as const;
	const managed = { ...previous, reopen: copy, id: idForReopen(copy) };

	it("evicts a grant without deleting the copy or an open original", async () => {
		const remove = vi.spyOn(backend, "importsRemove");
		const release = vi.spyOn(backend, "releaseDocument").mockReturnValue(true);
		const next: RecentEntry[] = [
			{ ...managed, reopen: { kind: copy.kind, path: copy.path } },
		];
		await backend.storeSet(STORAGE_KEYS.recents, [managed]);
		await withDocumentWrites(() => stageHistoryDisposal([managed], next));
		await backend.storeSet(STORAGE_KEYS.recents, next);
		const close = holdSources([copy]);
		try {
			await disposeHistory(() => next);
			expect(release).not.toHaveBeenCalled();
		} finally {
			close();
		}
		await disposeHistory(() => next);
		expect(release).toHaveBeenCalledWith(reopen.uri);
		expect(remove).not.toHaveBeenCalled();
		expect(await backend.storeGet("recent_cleanup_v1")).toEqual([]);
	});

	it("retries copy deletion and keeps a grant shared with the saved list", async () => {
		const remove = vi
			.spyOn(backend, "importsRemove")
			.mockRejectedValueOnce(new Error("busy"))
			.mockResolvedValue(undefined);
		const release = vi.spyOn(backend, "releaseDocument");
		await withDocumentWrites(() =>
			stageHistoryDisposal([previous, managed], [previous]),
		);
		await expect(disposeHistory(() => [])).rejects.toThrow("busy");
		expect(await backend.storeGet("recent_cleanup_v1")).toHaveLength(1);
		await disposeHistory(() => []);
		expect(remove).toHaveBeenLastCalledWith(["session/previous.pdf"]);
		expect(release).not.toHaveBeenCalled();
		expect(await backend.storeGet("recent_cleanup_v1")).toEqual([]);
	});

	it("does not stage cleanup for a position or pin change", async () => {
		const result = await withDocumentWrites(() =>
			stageHistoryDisposal([previous], [{ ...previous, pinned: true }]),
		);
		expect(result).toBe(false);
		expect(await backend.storeGet("recent_cleanup_v1")).toBeNull();
	});

	it("retains permission if the index fails after staging cleanup", async () => {
		const release = vi.spyOn(backend, "releaseDocument");
		const write = backend.storeSet;
		vi.spyOn(backend, "storeSet").mockImplementation((key, value, expected) => {
			if (key === STORAGE_KEYS.recents)
				return Promise.reject(new Error("full"));
			return write(key, value, expected);
		});
		await expect(changeHistory(null)).rejects.toThrow();
		await disposeHistory(() => []);
		expect(await backend.storeGet(STORAGE_KEYS.recents)).toEqual([previous]);
		expect(release).not.toHaveBeenCalled();
	});

	it("keeps pinned files when the list is cleared, unless all must go", async () => {
		const file = { kind: "path", path: "/pinned.pdf" } as const;
		const pinned = {
			...previous,
			reopen: file,
			id: idForReopen(file),
			pinned: true,
		};
		await backend.storeSet(STORAGE_KEYS.recents, [pinned, previous]);
		const cleared = await changeHistory(null, true);
		expect(cleared.removed).toEqual([previous]);
		expect(await backend.storeGet(STORAGE_KEYS.recents)).toEqual([pinned]);
		// With nothing but pinned files left there is nothing to clear.
		expect((await changeHistory(null, true)).removed).toEqual([]);
		await changeHistory(cleared.removed);
		expect((await changeHistory(null)).next).toEqual([]);
	});

	it("holds grants for Undo and respects a restored row on restart", async () => {
		const release = vi.spyOn(backend, "releaseDocument");
		const { removed } = await changeHistory(previous.id);
		await disposeHistory(() => removed);
		expect(release).not.toHaveBeenCalled();
		await changeHistory(removed);
		await disposeHistory(() => []);
		expect(release).not.toHaveBeenCalled();
		expect(await backend.storeGet("recent_cleanup_v1")).toEqual([]);
	});

	it("retries failed grant cleanup without removing another history row", async () => {
		const release = vi
			.spyOn(backend, "releaseDocument")
			.mockReturnValueOnce(false)
			.mockReturnValue(true);
		await changeHistory(null);
		await expect(disposeHistory(() => [])).rejects.toThrow();
		expect(await backend.storeGet("recent_cleanup_v1")).toHaveLength(1);
		const file = { kind: "path", path: "/another.pdf" } as const;
		const later = { ...previous, reopen: file, id: idForReopen(file) };
		await backend.storeSet(STORAGE_KEYS.recents, [later]);
		await disposeHistory(() => []);
		expect(release).toHaveBeenCalledTimes(2);
		expect(await backend.storeGet("recent_cleanup_v1")).toEqual([]);
		expect(await backend.storeGet(STORAGE_KEYS.recents)).toEqual([later]);
	});
});
