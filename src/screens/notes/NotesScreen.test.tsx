// @vitest-environment jsdom
import { webcrypto } from "node:crypto";
import { backend } from "@/lib/backend";
import { lockNotes, setNotesPassword } from "@/lib/noteLock";
import {
	NOTES_KEY,
	type Note,
	changeNoteLock,
	newNote,
	recoverLocks,
	saveNote,
	summarize,
} from "@/lib/notes";
import {
	type ExpectedValue,
	StoreChanged,
	sameStoredValue,
} from "@/lib/serializedWriter";
import { storeChanged } from "@/lib/storeSync";
import { askLeave, holdsWork } from "@/state/leave";
import { NavigationProvider, useNavActions } from "@/state/navigation";
import { StrictMode, act, useEffect } from "react";
import { type Root, createRoot } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { NotesScreen } from "./NotesScreen";

vi.mock("@/lib/backend", () => ({
	backend: {
		documentKeys: vi.fn(),
		storeGet: vi.fn(),
		storeSet: vi.fn(),
		saveBackup: vi.fn(),
	},
}));
vi.mock("@/screens/tools/saved", () => ({ announceSaved: vi.fn() }));
// Use the real dialog so mounting and dismissing it notify the leave guard.
vi.mock("@/ui", async () => ({
	...(await import("@/ui/Button")),
	...(await import("@/ui/Overlay")),
	Wren: () => null,
}));

function OpenNotes() {
	const { push } = useNavActions();
	useEffect(() => push({ kind: "notes" }), [push]);
	return <NotesScreen />;
}

function find<T extends HTMLElement = HTMLElement>(id: string): T {
	const element = document.querySelector<T>(`[data-testid="${id}"]`);
	if (!element) throw new Error(`Missing ${id}`);
	return element;
}

function edit(text: string) {
	const field = find<HTMLTextAreaElement>("note-text");
	// Use the browser setter so React sees the input as an edit.
	const descriptor = Object.getOwnPropertyDescriptor(
		HTMLTextAreaElement.prototype,
		"value",
	);
	act(() => {
		descriptor?.set?.call(field, text);
		field.dispatchEvent(new Event("input", { bubbles: true }));
	});
	expect(holdsWork()).toBe(true);
}

async function click(id: string) {
	await act(async () => find(id).click());
}

// The window continuation runs on the next turn. Also pass the editor's
// debounce so a late save from an abandoned draft would be observed.
async function settle() {
	await act(async () => {
		await vi.advanceTimersByTimeAsync(1000);
	});
}

async function requestClose(close: () => void) {
	await act(async () => askLeave(null, close));
	await settle();
	expect(close).not.toHaveBeenCalled();
	expect(holdsWork()).toBe(true);
	expect(find("note-draft").getAttribute("role")).toBe("alertdialog");
}

describe("Notes backup and window close", () => {
	const records = new Map<string, unknown>();
	const read = vi.mocked(backend.storeGet);
	const write = vi.mocked(backend.storeSet);
	const picker = vi.mocked(backend.saveBackup);
	let host: HTMLDivElement;
	let root: Root;
	let original: Note;

	// Mirror the store's JSON snapshots and conditional writes. Otherwise a
	// stale editor can pass this test by mutating a previously read record.
	async function persist(
		key: string,
		value: unknown,
		expected?: ExpectedValue,
	) {
		if (expected && !sameStoredValue(records.get(key) ?? null, expected.value))
			throw new StoreChanged(key);
		if (value === null || value === undefined) records.delete(key);
		else records.set(key, JSON.parse(JSON.stringify(value)));
	}

	beforeEach(async () => {
		vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
		vi.useFakeTimers({ toFake: ["Date", "setTimeout", "clearTimeout"] });
		records.clear();
		vi.mocked(backend.documentKeys).mockImplementation(async (prefix) =>
			[...records.keys()]
				.filter((key) => key.startsWith(prefix))
				.map((key) => key.slice(prefix.length))
				.filter((id) =>
					prefix === "note_"
						? /^[a-z0-9]{1,40}$/.test(id)
						: /^[a-f0-9]{32}$/.test(id),
				),
		);
		read.mockReset();
		read.mockImplementation(async (key) =>
			JSON.parse(JSON.stringify(records.get(key) ?? null)),
		);
		write.mockReset().mockImplementation(persist);
		picker.mockReset();
		original = { ...newNote(), title: "Stored" };
		await saveNote(original);
		write.mockClear();
		host = document.body.appendChild(document.createElement("div"));
		host.id = "root";
		root = createRoot(host);
		await act(async () => {
			root.render(
				<StrictMode>
					<NavigationProvider>
						<OpenNotes />
					</NavigationProvider>
				</StrictMode>,
			);
		});
		await click("note-row");
	});

	afterEach(async () => {
		await act(async () => root.unmount());
		await settle();
		host.remove();
		vi.restoreAllMocks();
		vi.useRealTimers();
		vi.unstubAllGlobals();
	});

	it("keeps the reviewed backup on a name collision or cancel", async () => {
		await click("note-back");
		await click("notes-more");
		await click("notes-backup");
		expect(find("backup-notes-count").textContent).toBe("1");
		expect(picker).not.toHaveBeenCalled();
		picker
			.mockRejectedValueOnce({ kind: "exists" })
			.mockResolvedValueOnce(null);
		await click("notes-backup-save");
		const review = find("notes-backup-review");
		expect(review.querySelector('[role="alert"]')?.textContent).toContain(
			"already has this name",
		);
		expect(find("notes-backup-save").textContent).toBe("Try again");
		await settle();
		await click("notes-backup-save");
		expect(picker).toHaveBeenCalledTimes(2);
		const [first, second] = picker.mock.calls;
		expect(second[0]).not.toBe(first[0]);
		expect(second[1]).toBe(first[1]);
		expect(find("notes-backup-review")).toBe(review);
		expect(review.querySelector('[role="alert"]')).toBeNull();
	});

	it("dismisses a stale backup review when another window updates the list", async () => {
		await click("note-back");
		await click("notes-more");
		await click("notes-backup");
		expect(find("backup-notes-count").textContent).toBe("1");
		await act(async () => storeChanged(NOTES_KEY));
		expect(
			document.querySelector('[data-testid="notes-backup-review"]'),
		).toBeNull();
		expect(picker).not.toHaveBeenCalled();
	});

	it("keeps later edits until the user explicitly discards them", async () => {
		const bodyKey = `note_${original.id}`;
		const attempts = () => write.mock.calls.filter(([key]) => key === bodyKey);
		write.mockImplementation(async (key, value, expected) => {
			if (key === bodyKey) throw new Error("full");
			await persist(key, value, expected);
		});
		const first = vi.fn();
		const second = vi.fn();
		edit("First edit");
		await requestClose(first);
		await click("note-draft-keep");
		edit("Latest edit");
		await requestClose(second);
		await click("note-draft-retry");
		await settle();
		expect(attempts()).toHaveLength(3);
		expect(attempts()[2][1]).toMatchObject({
			blocks: [{ text: "Latest edit" }],
		});
		expect(second).not.toHaveBeenCalled();
		expect(holdsWork()).toBe(true);
		expect(find<HTMLTextAreaElement>("note-text").value).toBe("Latest edit");

		// A working disk must not make unmount save the discarded draft.
		write.mockImplementation(persist);
		await click("note-draft-discard");
		await settle();
		expect(first).not.toHaveBeenCalled();
		expect(second).toHaveBeenCalledTimes(1);
		expect(holdsWork()).toBe(false);
		expect(attempts()).toHaveLength(3);
		expect(records.get(`note_${original.id}`)).toMatchObject({
			blocks: [{ text: "" }],
		});
	});

	it("waits for a successful retry and closes once", async () => {
		write.mockRejectedValueOnce(new Error("full"));
		const close = vi.fn();
		edit("Keep this");
		await requestClose(close);
		let complete!: () => void;
		const pending = new Promise<void>((resolve) => {
			complete = resolve;
		});
		write.mockImplementationOnce(async (key, value, expected) => {
			await pending;
			await persist(key, value, expected);
		});
		await click("note-draft-retry");
		await settle();
		expect(close).not.toHaveBeenCalled();
		expect(holdsWork()).toBe(true);
		await act(async () => complete());
		await settle();
		expect(close).toHaveBeenCalledTimes(1);
		expect(holdsWork()).toBe(false);
		expect(records.get(`note_${original.id}`)).toMatchObject({
			blocks: [{ text: "Keep this" }],
		});
	});

	it("holds the window open when a competing edit lands during the last write", async () => {
		const bodyKey = `note_${original.id}`;
		const incoming = { ...original, title: "Other window", revision: "other" };
		let changed = false;
		write.mockImplementation(async (key, value, expected) => {
			if (key === bodyKey && !changed) {
				changed = true;
				records.set(bodyKey, incoming);
				records.set(NOTES_KEY, [summarize(incoming)]);
			}
			await persist(key, value, expected);
		});
		const close = vi.fn();
		edit("Not saved yet");
		await requestClose(close);
		expect(find("note-draft").textContent).toContain("changed elsewhere");
		expect(find<HTMLTextAreaElement>("note-text").value).toBe("Not saved yet");
		await click("note-draft-discard");
		await settle();
		expect(close).toHaveBeenCalledOnce();
		expect(records.get(bodyKey)).toEqual(incoming);
		expect(find("note-row").textContent).toContain("Other window");
	});

	it("never retries a stale edit from cleanup after Discard", async () => {
		original.title = "Other window";
		await saveNote(original);
		await recoverLocks();
		write.mockClear();
		const close = vi.fn();
		edit("Outdated");
		await requestClose(close);
		expect(find("note-draft").textContent).toContain("changed elsewhere");
		read.mockClear();
		await click("note-draft-discard");
		await settle();
		expect(close).toHaveBeenCalledTimes(1);
		expect(read).not.toHaveBeenCalledWith(`note_${original.id}`);
		expect(write).not.toHaveBeenCalled();
		expect(find("note-row").textContent).toContain("Other window");
	});

	it("hides an already open plain draft as soon as another window locks it", async () => {
		if (!globalThis.crypto?.subtle) vi.stubGlobal("crypto", webcrypto);
		edit("Private edit");
		await act(async () => {
			await setNotesPassword("secret one");
			await changeNoteLock(original, true);
			lockNotes();
			write.mockClear();
			storeChanged(NOTES_KEY);
		});
		await settle();
		expect(find("note-paused")).toBeTruthy();
		expect(document.querySelector('[data-testid="note-editor"]')).toBeNull();
		expect(holdsWork()).toBe(true);
		expect(write).not.toHaveBeenCalled();
		expect(records.get(`note_${original.id}`)).toMatchObject({ locked: true });
		expect(JSON.stringify([...records.values()])).not.toContain("Private edit");
	});

	it("keeps the decision open if storage recovers while hidden", async () => {
		write.mockRejectedValueOnce(new Error("full"));
		const close = vi.fn();
		edit("Do not save this after Discard");
		await requestClose(close);
		const hidden = vi.spyOn(document, "hidden", "get");
		await act(async () => {
			hidden.mockReturnValue(true);
			document.dispatchEvent(new Event("visibilitychange"));
			hidden.mockReturnValue(false);
			document.dispatchEvent(new Event("visibilitychange"));
		});
		await settle();
		expect(close).not.toHaveBeenCalled();
		expect(holdsWork()).toBe(true);
		await click("note-draft-discard");
		await settle();
		expect(close).toHaveBeenCalledTimes(1);
		expect(write).toHaveBeenCalledTimes(1);
		expect(records.get(`note_${original.id}`)).toMatchObject({
			blocks: [{ text: "" }],
		});
	});

	it("preserves the draft when the file picker is cancelled", async () => {
		write.mockRejectedValue(new Error("full"));
		const close = vi.fn();
		edit("Unsent");
		await requestClose(close);
		picker.mockImplementationOnce(async () => {
			// Opening the system picker can hide the Android WebView.
			const hidden = vi.spyOn(document, "hidden", "get");
			hidden.mockReturnValue(true);
			document.dispatchEvent(new Event("visibilitychange"));
			hidden.mockReturnValue(false);
			document.dispatchEvent(new Event("visibilitychange"));
			return null;
		});
		await click("note-draft-export");
		await settle();
		expect(picker).toHaveBeenCalledTimes(1);
		expect(picker.mock.calls[0][1].byteLength).toBeGreaterThan(0);
		expect(write).toHaveBeenCalledTimes(1);
		expect(
			find("note-draft").querySelector('output, [role="status"]'),
		).toBeNull();
		expect(find("note-draft").querySelector('[role="alert"]')).toBeNull();
		expect(close).not.toHaveBeenCalled();
		expect(holdsWork()).toBe(true);
		await click("note-draft-keep");
		expect(find<HTMLTextAreaElement>("note-text").value).toBe("Unsent");
		// Keep editing cancels the original request, even without more input.
		const later = vi.fn();
		write.mockImplementation(persist);
		await act(async () => askLeave(null, later));
		await settle();
		expect(close).not.toHaveBeenCalled();
		expect(later).toHaveBeenCalledTimes(1);
	});
});
