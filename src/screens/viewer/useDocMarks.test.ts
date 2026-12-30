// @vitest-environment jsdom
import {
	type DocMark,
	type DocMarks,
	MarksCleared,
	loadMarks,
	readMarksGeneration,
	saveMarks,
	watchMarks,
} from "@/lib/docMarks";
import { StoreChanged } from "@/lib/serializedWriter";
import { storeChanged } from "@/lib/storeSync";
import {
	flushAllStores,
	flushMarksForBackup,
	onStoreFailed,
} from "@/lib/storedValue";
import { askLeave, holdsWork, setDefaultAsk } from "@/state/leave";
import { StrictMode, act, createElement } from "react";
import { type Root, createRoot } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { MarksPanel } from "./MarksPanel";
import { type MarkStore, useDocMarks, withMarkBack } from "./useDocMarks";

vi.mock("@/lib/backend", () => ({
	backend: {
		storeGet: async () => null,
		storeSet: async () => {},
	},
}));

vi.mock("@/lib/docMarks", async (original) => ({
	...(await original<typeof import("@/lib/docMarks")>()),
	loadMarks: vi.fn(),
	readMarksGeneration: vi.fn(),
	saveMarks: vi.fn(),
	watchMarks: vi.fn(),
}));

vi.mock("@/lib/i18n", () => ({ t: (key: string) => key, tn: vi.fn() }));
vi.mock("@/lib/notes", () => ({
	blockId: vi.fn(),
	newNote: vi.fn(),
	saveNote: vi.fn(),
}));
vi.mock("@/ui", () => ({
	Button: () => null,
	IconButton: () => null,
	toast: vi.fn(),
}));

const highlight = (id: string): DocMark => ({
	id,
	createdAt: 1,
	kind: "highlight",
	page: 0,
	boxes: [{ x: 0.1, y: 0.1, w: 0.5, h: 0.02 }],
	color: "#ffd93b",
	text: `words ${id}`,
});

const ids = (list: DocMark[] | null) => list?.map((mark) => mark.id) ?? null;

describe("putting a removed mark back", () => {
	it("brings back that mark and keeps one made since", () => {
		// A and B made, B removed, C made: Undo on B's message.
		const now = [highlight("a"), highlight("c")];
		expect(ids(withMarkBack(now, highlight("b"), 1))).toEqual(["a", "b", "c"]);
	});

	it("goes at the end when the list is shorter now", () => {
		expect(ids(withMarkBack([highlight("a")], highlight("b"), 5))).toEqual([
			"a",
			"b",
		]);
		expect(ids(withMarkBack([], highlight("b"), 3))).toEqual(["b"]);
	});

	it("does nothing when the mark is there already", () => {
		const now = [highlight("a"), highlight("b")];
		expect(withMarkBack(now, highlight("b"), 1)).toBeNull();
	});

	it("leaves the list it was given alone", () => {
		const now = [highlight("a")];
		withMarkBack(now, highlight("b"), 0);
		expect(ids(now)).toEqual(["a"]);
	});
});

const key = "a".repeat(32);
const other = "b".repeat(32);
const scale = { perPoint: 2, unit: "cm" };
const saved: DocMarks = {
	key,
	name: "plan.pdf",
	marks: [highlight("kept")],
	note: "Stored",
	scales: { 0: scale },
	updatedAt: 1,
};

function deferred<T>() {
	let resolve!: (value: T) => void;
	let reject!: (reason: Error) => void;
	const promise = new Promise<T>((yes, no) => {
		resolve = yes;
		reject = no;
	});
	return { promise, resolve, reject };
}

function typeText(field: HTMLTextAreaElement, text: string) {
	// Use the browser setter so React sees a user edit on the input event.
	const descriptor = Object.getOwnPropertyDescriptor(
		HTMLTextAreaElement.prototype,
		"value",
	);
	descriptor?.set?.call(field, text);
	field.dispatchEvent(new Event("input", { bubbles: true }));
}

describe("document marks while storage is unavailable", () => {
	const load = vi.mocked(loadMarks);
	const save = vi.mocked(saveMarks);
	const watch = vi.mocked(watchMarks);
	const retries: Array<() => void> = [];
	let host: HTMLDivElement;
	let root: Root;
	let store: MarkStore;
	let stop: () => void;

	function Reader(props: {
		docKey: string | null;
		persist: boolean;
		panel: boolean;
	}) {
		store = useDocMarks(props.docKey, saved.name, props.persist);
		if (!props.panel) return null;
		return createElement(MarksPanel, {
			store,
			name: saved.name,
			label: () => "1",
			onShow: () => {},
			onSaveCopy: () => {},
		});
	}

	async function open(docKey: string | null, persist = true, panel = false) {
		await act(async () => {
			const reader = createElement(Reader, { docKey, persist, panel });
			root.render(panel ? createElement(StrictMode, null, reader) : reader);
		});
	}

	beforeEach(() => {
		vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
		vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"] });
		load.mockReset().mockResolvedValue(null);
		vi.mocked(readMarksGeneration).mockReset().mockResolvedValue(0);
		save.mockReset().mockResolvedValue(undefined);
		watch.mockReset().mockReturnValue(() => {});
		retries.length = 0;
		stop = onStoreFailed((retry) => retries.push(retry));
		host = document.body.appendChild(document.createElement("div"));
		root = createRoot(host);
	});

	afterEach(async () => {
		await act(async () => root.unmount());
		host.remove();
		stop();
		vi.useRealTimers();
		vi.unstubAllGlobals();
	});

	it("keeps early edits through a failed first read and merges undo on retry", async () => {
		load.mockRejectedValueOnce(new Error("read")).mockResolvedValueOnce(saved);
		await open(null, false);
		act(() => store.add([highlight("early")]));
		expect(await flushAllStores()).toBe(false);
		expect(await flushMarksForBackup()).toBe(false);
		await open(key);
		expect(store.ready).toBe(false);
		expect(store.readFailed).toBe(true);
		expect(retries).toHaveLength(1);
		act(() => {
			store.setNote("Local");
			store.setScales({ 1: scale });
			window.dispatchEvent(new Event("pagehide"));
			vi.advanceTimersByTime(500);
		});
		expect(holdsWork()).toBe(true);
		expect(await flushAllStores()).toBe(false);
		expect(await flushMarksForBackup()).toBe(false);
		expect(save).not.toHaveBeenCalled();

		await act(async () => {
			retries[0]();
			retries[0]();
		});
		expect(load).toHaveBeenCalledTimes(2);
		expect(save).toHaveBeenCalledTimes(1);
		expect(save.mock.calls[0][2]).toEqual(saved);
		expect(save.mock.calls[0][0]).toMatchObject({
			key,
			marks: [...saved.marks, highlight("early")],
			note: "Stored\n\nLocal",
			scales: { 0: scale, 1: scale },
		});
		expect(store.ready).toBe(true);
		expect(store.readFailed).toBe(false);
		expect(holdsWork()).toBe(false);
		expect(await flushAllStores()).toBe(true);
		expect(await flushMarksForBackup()).toBe(true);
		act(() => store.undo());
		expect(ids(store.list)).toEqual(["kept"]);
		act(() => store.redo());
		expect(ids(store.list)).toEqual(["kept", "early"]);
	});

	it("waits for a pending refresh and keeps edits when the refresh fails", async () => {
		const read = deferred<DocMarks | null>();
		load
			.mockResolvedValueOnce(saved)
			.mockReturnValueOnce(read.promise)
			.mockResolvedValueOnce({
				...saved,
				marks: [...saved.marks, highlight("remote")],
				scales: { 0: scale, 2: scale },
			});
		await open(key);
		await act(async () => watch.mock.calls[0][1](undefined));
		act(() => {
			store.add([highlight("new")]);
			store.setNote("");
			store.setScales({});
		});
		const flushed = flushAllStores();
		await act(async () => {
			read.reject(new Error("refresh"));
			expect(await flushed).toBe(false);
		});
		expect(store.ready).toBe(true);
		expect(ids(store.list)).toEqual(["kept", "new"]);
		expect(store.readFailed).toBe(true);
		expect(retries).toHaveLength(1);
		expect(holdsWork()).toBe(true);
		act(() => store.remove("kept"));
		expect(await flushAllStores()).toBe(false);
		expect(save).not.toHaveBeenCalled();

		await act(async () => {
			window.dispatchEvent(new Event("focus"));
		});
		expect(save).toHaveBeenCalledTimes(1);
		expect(save.mock.calls[0][0]).toMatchObject({
			marks: [highlight("remote"), highlight("new")],
			note: "",
			scales: { 2: scale },
		});
		expect(holdsWork()).toBe(false);
		act(() => store.undo());
		expect(ids(store.list)).toEqual(["kept", "remote", "new"]);
	});

	it("does not apply late results or retries to the next document", async () => {
		const read = deferred<DocMarks | null>();
		load
			.mockRejectedValueOnce(new Error("read"))
			.mockReturnValueOnce(read.promise);
		await open(key);
		expect(await flushAllStores()).toBe(false);
		await act(async () => retries[0]());
		await open(other);
		await act(async () => {
			read.resolve(saved);
			retries[0]();
		});
		expect(load).toHaveBeenCalledTimes(3);
		expect(store.ready).toBe(true);
		expect(store.list).toEqual([]);
		expect(store.note).toBe("");
		expect(save).not.toHaveBeenCalled();
	});

	it("reads a change announced during loading before writing early ink", async () => {
		const stale = deferred<DocMarks | null>();
		load.mockReturnValueOnce(stale.promise).mockResolvedValueOnce(saved);
		await open(key);
		act(() => {
			store.add([highlight("early")]);
			watch.mock.calls[0][1](undefined);
		});
		await act(async () => stale.resolve(null));
		expect(save).toHaveBeenCalledTimes(1);
		expect(save.mock.calls[0][2]).toEqual(saved);
		expect(ids(save.mock.calls[0][0].marks)).toEqual(["kept", "early"]);
	});

	it("flushes deferred highlight typing under the closing document's key", async () => {
		load.mockResolvedValueOnce(saved);
		await open(key);
		act(() => store.typeMarkNote("kept", "Last edit"));
		await open(other);
		expect(save).toHaveBeenCalledTimes(1);
		expect(save.mock.calls[0][0]).toMatchObject({
			key,
			marks: [{ id: "kept", note: "Last edit" }],
		});
		expect(store.list).toEqual([]);
	});

	it("includes a focused highlight note in a backup before the timer fires", async () => {
		load.mockResolvedValueOnce(saved);
		await open(key);
		act(() => store.typeMarkNote("kept", "Still typing"));
		expect(save).not.toHaveBeenCalled();
		await act(async () => {
			expect(await flushMarksForBackup()).toBe(true);
			vi.advanceTimersByTime(500);
		});
		expect(save).toHaveBeenCalledTimes(1);
		expect(save.mock.calls[0][0].marks[0]).toMatchObject({
			note: "Still typing",
		});
	});

	it("includes a later edit made while backup waits on a save", async () => {
		const started = deferred<void>();
		const write = deferred<void>();
		save.mockImplementationOnce(() => {
			started.resolve();
			return write.promise;
		});
		await open(key);
		act(() => store.setNote("First"));
		const backup = flushMarksForBackup();
		await act(async () => {
			await started.promise;
			expect(save).toHaveBeenCalledTimes(1);
			store.setNote("Later");
			write.resolve();
			expect(await backup).toBe(true);
		});
		expect(save).toHaveBeenCalledTimes(2);
		expect(save.mock.calls[1][0].note).toBe("Later");
		expect(save.mock.calls[1][2]).toEqual(save.mock.calls[0][0]);
	});

	it("refuses backup when a refresh queued during a save fails", async () => {
		const started = deferred<void>();
		const write = deferred<void>();
		save.mockImplementationOnce(() => {
			started.resolve();
			return write.promise;
		});
		load.mockResolvedValueOnce(saved).mockRejectedValueOnce(new Error("read"));
		await open(key);
		act(() => store.setNote("Local"));
		const backup = flushMarksForBackup();
		await act(async () => {
			await started.promise;
			watch.mock.calls[0][1](undefined);
			write.resolve();
			expect(await backup).toBe(false);
		});
		expect(store.readFailed).toBe(true);
		expect(store.note).toBe("Local");
		expect(save).toHaveBeenCalledTimes(1);
	});

	it("waits for the final write and retries it only on explicit request", async () => {
		const write = deferred<void>();
		load.mockResolvedValueOnce(saved);
		save.mockReturnValueOnce(write.promise);
		await open(key);
		act(() => store.setNote("Closing"));
		await open(other);
		const backup = flushMarksForBackup();
		await act(async () => {
			write.reject(new Error("write failed"));
			expect(await backup).toBe(false);
		});
		expect(retries).toHaveLength(1);
		expect(await flushAllStores()).toBe(false);
		expect(save).toHaveBeenCalledTimes(1);
		expect(await flushMarksForBackup()).toBe(true);
		expect(save).toHaveBeenCalledTimes(2);
		expect(save.mock.calls[1][0]).toMatchObject({ key, note: "Closing" });
		expect(save.mock.calls[1][2]).toEqual(saved);
		expect(await flushAllStores()).toBe(true);
		expect(store.note).toBe("");
	});

	it("retires a failed final write when the record has since changed", async () => {
		load.mockResolvedValueOnce(saved);
		save
			.mockRejectedValueOnce(new Error("write failed"))
			.mockRejectedValueOnce(new StoreChanged(key));
		await open(key);
		act(() => store.add([highlight("closing")]));
		await open(other);
		expect(await flushMarksForBackup()).toBe(false);
		expect(save.mock.calls[1][2]).toEqual(saved);
		expect(await flushMarksForBackup()).toBe(true);
		await act(async () => retries[0]());
		expect(save).toHaveBeenCalledTimes(2);
		expect(load).toHaveBeenCalledTimes(2);
	});

	it("does not retry a discarded draft on the next backup", async () => {
		load.mockRejectedValueOnce(new Error("read failed"));
		await open(key);
		act(() => store.setNote("Discarded"));
		expect(holdsWork()).toBe(true);
		expect(await flushMarksForBackup()).toBe(false);
		// Unmount after the user has answered the leave question.
		await open(other);
		expect(holdsWork()).toBe(false);
		expect(await flushMarksForBackup()).toBe(true);
		expect(save).not.toHaveBeenCalled();
	});

	it("does not retain a discarded recovery if its pending write fails", async () => {
		const write = deferred<void>();
		load.mockRejectedValueOnce(new Error("read failed"));
		save.mockReturnValueOnce(write.promise);
		await open(key);
		act(() => store.setNote("Discarded"));
		await act(async () => retries[0]());
		expect(holdsWork()).toBe(true);
		await open(other);
		await act(async () => write.reject(new Error("write failed")));
		expect(await flushMarksForBackup()).toBe(true);
		expect(retries).toHaveLength(1);
		expect(save).toHaveBeenCalledTimes(1);
	});

	it("serializes edits made during a write and waits for the last one", async () => {
		const write = deferred<void>();
		save.mockReturnValueOnce(write.promise);
		await open(key);
		await act(async () => {
			store.add([highlight("first")]);
			vi.advanceTimersByTime(250);
		});
		expect(save).toHaveBeenCalledTimes(1);
		act(() => store.add([highlight("second")]));
		const flushed = flushAllStores();
		await act(async () => {
			write.resolve();
			expect(await flushed).toBe(true);
		});
		expect(save).toHaveBeenCalledTimes(2);
		expect(ids(save.mock.calls[1][0].marks)).toEqual(["first", "second"]);
		expect(save.mock.calls[0][2]).toBeNull();
		expect(save.mock.calls[1][2]).toEqual(save.mock.calls[0][0]);
		act(() => store.set([]));
		expect(await flushAllStores()).toBe(true);
		act(() => store.add([highlight("new")]));
		expect(await flushAllStores()).toBe(true);
		expect(save.mock.calls[3][2]).toBeNull();
	});

	it("offers another read before writing a failed save over newer data", async () => {
		const retryWrite = deferred<void>();
		load.mockResolvedValueOnce(null).mockResolvedValueOnce(saved);
		save
			.mockRejectedValueOnce(new Error("write"))
			.mockReturnValueOnce(retryWrite.promise);
		await open(key);
		await act(async () => {
			store.add([highlight("local")]);
			expect(await flushAllStores()).toBe(false);
		});
		expect(holdsWork()).toBe(true);
		await act(async () => store.retry?.());
		expect(save).toHaveBeenCalledTimes(2);
		expect(ids(save.mock.calls[1][0].marks)).toEqual(["kept", "local"]);
		expect(save.mock.calls[1][2]).toEqual(saved);
		expect(holdsWork()).toBe(true);
		await act(async () => retryWrite.resolve());
		expect(holdsWork()).toBe(false);
		expect(store.retry).toBeNull();
	});

	it("merges a focused document note before the first read returns", async () => {
		const read = deferred<DocMarks | null>();
		load.mockReturnValueOnce(read.promise);
		await open(key, true, true);
		const field = host.querySelectorAll("textarea")[0];
		act(() => {
			field.focus();
			typeText(field, "Early");
		});
		expect(holdsWork()).toBe(true);
		await act(async () => read.resolve(saved));
		expect(field.value).toBe("Stored\n\nEarly");
		act(() => field.blur());
		expect(await flushAllStores()).toBe(true);
		expect(save).toHaveBeenCalledTimes(1);
		expect(save.mock.calls[0][0].note).toBe(field.value);
	});

	it("includes active highlight typing in a refresh and one undo step", async () => {
		load.mockResolvedValueOnce(saved).mockResolvedValueOnce({
			...saved,
			marks: [{ ...highlight("kept"), note: "Remote" } as DocMark],
		});
		await open(key, true, true);
		const field = host.querySelectorAll("textarea")[1];
		act(() => {
			field.focus();
			typeText(field, "L");
			typeText(field, "Local");
		});
		expect(store.list).toBe(saved.marks);
		await act(async () => {
			window.dispatchEvent(new Event("focus"));
		});
		expect(field.value).toBe("Remote\n\nLocal");
		act(() => field.blur());
		expect(await flushAllStores()).toBe(true);
		expect(save.mock.calls[0][0].marks[0]).toMatchObject({ note: field.value });
		act(() => store.undo());
		expect(field.value).toBe("Remote");
	});

	it("releases only the discarded draft until the attempted exit settles", async () => {
		load.mockRejectedValue(new Error("read"));
		await open(key);
		act(() => store.add([highlight("unsaved")]));
		expect(await flushAllStores()).toBe(false);
		const exit = deferred<void>();
		try {
			setDefaultAsk((_go, cancel) => cancel?.());
			const cancelled = vi.fn();
			askLeave(null, cancelled);
			expect(cancelled).not.toHaveBeenCalled();
			expect(await flushAllStores()).toBe(false);

			setDefaultAsk((discard) => discard());
			askLeave(null, () => exit.promise);
			await vi.advanceTimersByTimeAsync(10);
			expect(await flushAllStores()).toBe(true);
			expect(await flushMarksForBackup()).toBe(false);
			exit.resolve(undefined);
			await exit.promise;
			expect(ids(store.list)).toEqual(["unsaved"]);
			expect(await flushAllStores()).toBe(false);

			// An update may check a second time after downloading.
			const update = deferred<void>();
			askLeave(null, () => update.promise);
			await vi.advanceTimersByTimeAsync(10);
			expect(await flushAllStores()).toBe(true);
			act(() => store.setNote("New edit"));
			expect(await flushAllStores()).toBe(false);
			update.resolve(undefined);
			expect(save).not.toHaveBeenCalled();
		} finally {
			setDefaultAsk(null);
			exit.resolve(undefined);
		}
	});

	it("respects a clear while the file key is still being computed", async () => {
		await open(null, false);
		act(() => store.add([highlight("early")]));
		vi.mocked(readMarksGeneration).mockResolvedValue(1);
		await open(key);
		expect(store.list).toEqual([]);
		expect(await flushMarksForBackup()).toBe(true);
		expect(save).not.toHaveBeenCalled();
	});

	it("respects a clear even when the first generation read failed", async () => {
		vi.mocked(readMarksGeneration).mockRejectedValueOnce(new Error("read"));
		await open(key);
		act(() => store.add([highlight("early")]));
		expect(store.readFailed).toBe(true);
		vi.mocked(readMarksGeneration).mockResolvedValue(1);
		await act(async () => {
			storeChanged("marks_clear_v1");
			watch.mock.calls[0][1](undefined);
		});
		expect(await flushMarksForBackup()).toBe(true);
		expect(store.list).toEqual([]);
		expect(store.canUndo).toBe(false);
		expect(save).not.toHaveBeenCalled();
	});

	it("drops local edits and undo history across a clear before debounce", async () => {
		load.mockResolvedValueOnce(saved);
		await open(key);
		let undoRemoval: (() => void) | null = null;
		act(() => {
			undoRemoval = store.takeOut("kept");
			store.setNote("Pending");
			store.add([highlight("early")]);
		});
		vi.mocked(readMarksGeneration).mockResolvedValue(1);
		await act(async () => watch.mock.calls[0][1](undefined));
		act(() => undoRemoval?.());
		expect(store.list).toEqual([]);
		expect(store.note).toBe("");
		expect(store.scales).toEqual({});
		expect(store.canUndo).toBe(false);
		expect(await flushAllStores()).toBe(true);
		expect(save).not.toHaveBeenCalled();
	});

	it("reloads after a clear beats a save of a previously missing record", async () => {
		await open(key);
		save.mockImplementationOnce(async () => {
			vi.mocked(readMarksGeneration).mockResolvedValue(1);
			throw new MarksCleared();
		});
		await act(async () => {
			store.add([highlight("stale")]);
			expect(await flushAllStores()).toBe(true);
		});
		expect(store.list).toEqual([]);
		expect(retries).toHaveLength(0);
		act(() => store.add([highlight("new")]));
		expect(await flushAllStores()).toBe(true);
		expect(save.mock.calls[0][3]).toBe(0);
		expect(save.mock.calls[1][3]).toBe(1);
		expect(ids(save.mock.calls[1][0].marks)).toEqual(["new"]);
	});

	it("lets clear retire a failed final save even if no body existed", async () => {
		save
			.mockRejectedValueOnce(new Error("write failed"))
			.mockRejectedValueOnce(new MarksCleared());
		await open(key);
		act(() => store.add([highlight("closing")]));
		await open(other);
		vi.mocked(readMarksGeneration).mockResolvedValue(1);
		expect(await flushMarksForBackup()).toBe(false);
		expect(save.mock.calls[1][3]).toBe(0);
		expect(await flushMarksForBackup()).toBe(true);
		expect(save).toHaveBeenCalledTimes(2);
	});

	it("never reads or saves marks for an identified protected document", async () => {
		await open(key, false);
		act(() => store.add([highlight("private")]));
		expect(store.ready).toBe(true);
		expect(holdsWork()).toBe(false);
		expect(await flushAllStores()).toBe(true);
		expect(await flushMarksForBackup()).toBe(true);
		expect(load).not.toHaveBeenCalled();
		expect(readMarksGeneration).not.toHaveBeenCalled();
		expect(watch).not.toHaveBeenCalled();
		expect(save).not.toHaveBeenCalled();
	});
});
