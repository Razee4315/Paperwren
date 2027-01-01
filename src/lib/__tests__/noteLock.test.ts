// @vitest-environment jsdom
import { webcrypto } from "node:crypto";
import {
	afterAll,
	beforeAll,
	beforeEach,
	describe,
	expect,
	it,
	vi,
} from "vitest";
import type { Note } from "../notes";
import type { ExpectedValue } from "../serializedWriter";

// Each password is 310,000 rounds of PBKDF2; a slow runner needs time.
vi.setConfig({ testTimeout: 30_000 });

/** The app's store: kept as JSON, as the real one is. A key in `failing`
 * refuses its next write. */
const store = new Map<string, unknown>();
const failing = new Set<string>();
const failedReads = new Set<string>();
let afterRead: ((key: string) => void) | undefined;

vi.mock("../backend", () => ({
	backend: {
		documentKeys: async (prefix: string) =>
			[...store.keys()]
				.filter((name) => name.startsWith(prefix))
				.map((name) => name.slice(prefix.length))
				.filter((id) =>
					prefix === "note_"
						? /^[a-z0-9]{1,40}$/.test(id)
						: /^[a-f0-9]{32}$/.test(id),
				),
		storeGet: async (key: string) => {
			if (failedReads.delete(key)) throw new Error("read failed");
			const value = JSON.parse(JSON.stringify(store.get(key) ?? null));
			afterRead?.(key);
			return value;
		},
		storeSet: async (key: string, value: unknown, expected?: ExpectedValue) => {
			if (failing.delete(key)) throw new Error("disk full");
			const current = JSON.stringify(store.get(key) ?? null);
			if (expected && current !== JSON.stringify(expected.value)) {
				const { StoreChanged } = await import("../serializedWriter");
				throw new StoreChanged(key);
			}
			if (value === null || value === undefined) store.delete(key);
			else store.set(key, JSON.parse(JSON.stringify(value)));
		},
	},
}));

/** The modules as a newly started app has them: no key, nothing read. */
async function start() {
	vi.resetModules();
	const notes = await import("../notes");
	const lock = await import("../noteLock");
	const marks = await import("../docMarks");
	return { ...notes, ...lock, marks };
}

type App = Awaited<ReturnType<typeof start>>;

const written = (app: App, text: string, at = 100): Note => ({
	...app.newNote(at),
	title: "Diary",
	blocks: [{ kind: "text", id: "b1", text }],
});

/** Everything the store holds for notes, as text. */
const stored = () =>
	JSON.stringify(
		[...store.entries()].filter(([key]) => key.startsWith("note")),
	);

const bytesOf = (data: Uint8Array) => data.slice().buffer;

const originalCrypto = Object.getOwnPropertyDescriptor(globalThis, "crypto");
beforeAll(() => {
	// jsdom has no WebCrypto of its own; browsers and the app's WebViews do.
	if (!globalThis.crypto?.subtle)
		Object.defineProperty(globalThis, "crypto", {
			value: webcrypto,
			configurable: true,
		});
});
afterAll(() => {
	if (originalCrypto)
		Object.defineProperty(globalThis, "crypto", originalCrypto);
});

beforeEach(() => {
	store.clear();
	failing.clear();
	failedReads.clear();
	afterRead = undefined;
});

describe("a locked note", () => {
	it("allows just one first credential across simultaneous windows", async () => {
		const one = await start();
		const two = await start();
		const results = await Promise.allSettled([
			one.setNotesPassword("first password"),
			two.setNotesPassword("second password"),
		]);
		expect(results.filter((r) => r.status === "fulfilled")).toHaveLength(1);
		const first = results[0].status === "fulfilled";
		const winner = first ? one : two;
		const other = first ? two : one;
		expect(other.sessionKey()).toBeNull();
		const note = { ...written(winner, "winner"), locked: true };
		await winner.saveNote(note);
		const password = first ? "first password" : "second password";
		expect(await other.unlockNotes(password)).toBe(true);
		expect(await other.loadNote(note.id)).toEqual(note);
	});

	it("invalidates pending password attempts even without a key", async () => {
		const app = await start();
		const creating = app.setNotesPassword("secret one");
		app.lockNotes();
		await expect(creating).rejects.toThrow();
		expect(app.sessionKey()).toBeNull();
		await app.setNotesPassword("secret one");
		app.lockNotes();
		const opening = app.unlockNotes("secret one");
		app.lockNotes();
		expect(await opening).toBe(false);
		expect(app.sessionKey()).toBeNull();
	});

	it("cancels a first password when hidden during the final profile read", async () => {
		const app = await start();
		afterRead = (key) => {
			if (key === app.NOTES_KEY) app.lockNotes();
		};
		await expect(app.setNotesPassword("secret one")).rejects.toThrow();
		expect(app.sessionKey()).toBeNull();
		expect(store.has(app.LOCK_KEY)).toBe(false);
	});

	it("revokes a damaged credential and does not replace a missing one", async () => {
		const app = await start();
		await app.setNotesPassword("secret one");
		const note = { ...written(app, "locked"), locked: true };
		await app.saveNote(note);
		const body = store.get(`note_${note.id}`);
		const lock = store.get(app.LOCK_KEY);
		store.set(app.LOCK_KEY, {});
		await expect(app.notesLock()).rejects.toThrow();
		expect(app.sessionKey()).toBeNull();
		store.delete(app.LOCK_KEY);
		await expect(app.setNotesPassword("secret two")).rejects.toThrow();
		expect(store.has(app.LOCK_KEY)).toBe(false);
		expect(store.get(`note_${note.id}`)).toEqual(body);
		store.delete(app.NOTES_KEY);
		await expect(app.setNotesPassword("secret two")).rejects.toThrow();
		expect(store.has(app.LOCK_KEY)).toBe(false);
		store.set(app.LOCK_KEY, lock);
		await app.recoverLocks();
		expect(await app.unlockNotes("secret one")).toBe(true);
		expect(await app.loadNote(note.id)).toEqual(note);
	});

	it("revokes a replaced lock and refuses a retained writer", async () => {
		const app = await start();
		await app.setNotesPassword("secret one");
		const key = app.sessionKey();
		const draft = { ...written(app, "keep"), locked: true };
		store.delete(app.LOCK_KEY);
		const other = await start();
		await other.setNotesPassword("secret two");
		await expect(app.saveNote(draft, key)).rejects.toThrow(app.LOCKED);
		expect(app.sessionKey()).toBeNull();
		expect(store.has(`note_${draft.id}`)).toBe(false);
	});

	it("is kept sealed, and opens again with the password", async () => {
		const app = await start();
		const note = written(app, "Mitochondria");
		await app.saveNote(note);
		await app.setNotesPassword("secret one");
		const list = await app.changeNoteLock(note, true);

		expect(list).toEqual([
			{
				id: note.id,
				title: "",
				text: "",
				drawn: false,
				updatedAt: note.updatedAt,
				locked: true,
			},
		]);
		// Neither its file nor the list keeps a word of it.
		expect(stored()).not.toContain("Mitochondria");
		expect(stored()).not.toContain("Diary");
		expect(store.get(`note_${note.id}`)).toMatchObject({
			id: note.id,
			locked: true,
		});
		expect(await app.changingNotes()).toEqual([]);

		app.lockNotes();
		expect(app.sessionKey()).toBeNull();
		await expect(app.loadNote(note.id)).rejects.toThrow(app.LOCKED);
		await expect(
			app.saveNote({ ...note, locked: true }, undefined, app.noteVersion(note)),
		).rejects.toThrow(app.LOCKED);

		expect(await app.unlockNotes("secret one")).toBe(true);
		expect(await app.loadNote(note.id)).toEqual({ ...note, locked: true });
	});

	it("opens in a newly started app with the same password", async () => {
		const first = await start();
		const note = written(first, "Kept apart");
		await first.setNotesPassword("secret one");
		await first.saveNote({ ...note, locked: true });

		const again = await start();
		await expect(again.loadNote(note.id)).rejects.toThrow(again.LOCKED);
		expect(await again.unlockNotes("secret one")).toBe(true);
		expect(await again.loadNote(note.id)).toEqual({ ...note, locked: true });
	});

	it("stays shut to a wrong password", async () => {
		const app = await start();
		const note = written(app, "Private");
		await app.setNotesPassword("secret one");
		await app.saveNote({ ...note, locked: true });
		app.lockNotes();

		expect(await app.unlockNotes("secret two")).toBe(false);
		expect(app.sessionKey()).toBeNull();
		await expect(app.loadNote(note.id)).rejects.toThrow(app.LOCKED);
	});

	it("is found by search only while Notes is unlocked, in memory", async () => {
		const app = await start();
		const note = written(app, "Ribosome");
		await app.setNotesPassword("secret one");
		const [row] = await app.saveNote({ ...note, locked: true });
		expect(app.matchesNote(row, "ribosome")).toBe(false);

		const key = app.sessionKey();
		if (!key) throw new Error("not unlocked");
		const opened = await app.openSummaries([row], key);
		expect(app.matchesNote(opened.get(note.id) ?? row, "ribosome")).toBe(true);
		// If the session ends while a row is read, neither decrypt it nor
		// ask for the remaining bodies.
		afterRead = (name) => {
			if (name === `note_${note.id}`) app.lockNotes();
		};
		const stopped = await app.openSummaries(
			[row, row],
			key,
			() => app.sessionKey() === key,
		);
		expect(stopped.size).toBe(0);
		// Opening did not write the words anywhere.
		expect(stored()).not.toContain("Ribosome");
	});

	it("can be made plain again", async () => {
		const app = await start();
		const note = written(app, "Open again");
		await app.setNotesPassword("secret one");
		const shut = { ...note, locked: true };
		await app.saveNote(shut);
		const list = await app.changeNoteLock(shut, false);

		expect(list[0]).toMatchObject({ title: "Diary", text: "Open again" });
		expect(list[0].locked).toBeUndefined();
		app.lockNotes();
		expect(await app.loadNote(note.id)).toEqual(note);
	});

	it("blocks saves and deletes from a window open before a lock", async () => {
		const first = await start();
		const stale = written(first, "Private words");
		await first.saveNote(stale);
		const other = await start();
		const current = await other.loadNote(stale.id);
		if (!current) throw new Error("note missing");
		await other.setNotesPassword("secret one");
		const list = await other.changeNoteLock(current, true);
		const body = store.get(`note_${stale.id}`);

		stale.title = "Edited in the first window";
		await expect(first.saveNote(stale)).rejects.toBeInstanceOf(
			first.NoteConflict,
		);
		await expect(
			first.backupDraft(stale, first.noteVersion(stale)),
		).rejects.toBeInstanceOf(first.NoteConflict);
		await expect(
			first.deleteNote(stale.id, first.noteVersion(stale)),
		).rejects.toBeInstanceOf(first.NoteConflict);
		expect(store.get(`note_${stale.id}`)).toEqual(body);
		expect(await first.loadNotes()).toEqual(list);
		expect(stored()).not.toContain("Private words");
		expect(stored()).not.toContain(stale.title);
		await expect(first.loadNote(stale.id)).rejects.toThrow(first.LOCKED);
		expect(await other.loadNote(stale.id)).toEqual({
			...current,
			locked: true,
		});
		// The lock might have been added after the copy dialog opened.
		await expect(
			first.saveConflictCopy(stale, false, null),
		).rejects.toBeInstanceOf(first.NoteConflict);
		expect(await first.loadNotes()).toEqual(list);
		expect(await first.unlockNotes("secret one")).toBe(true);
		const copies = await first.saveConflictCopy(
			stale,
			true,
			first.sessionKey(),
		);
		expect(copies).toHaveLength(2);
		expect(copies[0].locked).toBe(true);
		expect(copies[0].id).not.toBe(stale.id);
		expect((await first.loadNote(copies[0].id))?.title).toBe(stale.title);
		expect(stored()).not.toContain(stale.title);
	});

	it("keeps an erased note sealed and advances its version", async () => {
		const app = await start();
		await app.setNotesPassword("secret one");
		const original = { ...written(app, "Erase me"), locked: true };
		await app.saveNote(original);
		const version = app.noteVersion(original);
		const blank: Note = {
			...original,
			title: "",
			blocks: [{ kind: "text", id: "b1", text: "" }],
			updatedAt: 200,
		};
		expect(app.isEmptyNote(blank)).toBe(true);
		await app.saveNote(blank, undefined, version);
		expect(app.noteVersion(blank)).not.toEqual(version);
		await expect(app.saveNote(original)).rejects.toBeInstanceOf(
			app.NoteConflict,
		);
		const again = await start();
		expect(await again.loadNotes()).toMatchObject([
			{ id: original.id, locked: true, text: "", title: "", updatedAt: 200 },
		]);
		await expect(again.loadNote(original.id)).rejects.toThrow(again.LOCKED);
		expect(await again.unlockNotes("secret one")).toBe(true);
		const reopened = await again.loadNote(original.id);
		if (!reopened) throw new Error("erased note missing");
		expect(reopened).toEqual(blank);
		expect(again.noteVersion(reopened)).toEqual(app.noteVersion(blank));
	});

	it("refuses to remove a lock using an older sealed note", async () => {
		const app = await start();
		await app.setNotesPassword("secret one");
		const note = written(app, "Private");
		await app.saveNote(note);
		await app.changeNoteLock(note, true);
		const stale = await app.loadNote(note.id);
		if (!stale) throw new Error("note missing");
		const latest = { ...note, title: "New title", locked: true };
		await app.saveNote(latest, undefined, app.noteVersion(note));
		await expect(app.changeNoteLock(stale, false)).rejects.toBeInstanceOf(
			app.NoteConflict,
		);
		expect(stored()).not.toContain("Private");
		expect(stored()).not.toContain("New title");
		expect(await app.loadNote(note.id)).toEqual(latest);
		expect((await app.loadNotes())[0]).toMatchObject({
			locked: true,
			text: "",
		});
	});

	it("needs a password of six characters or more, set once", async () => {
		const app = await start();
		await expect(app.setNotesPassword("short")).rejects.toThrow();
		await app.setNotesPassword("secret one");
		await expect(app.setNotesPassword("secret two")).rejects.toThrow();
		app.lockNotes();
		expect(await app.unlockNotes("secret one")).toBe(true);
	});
});

describe("a lock cut short", () => {
	it("leaves no words in the list once Notes is opened again", async () => {
		const app = await start();
		const note = written(app, "Half done");
		await app.saveNote(note);
		await app.setNotesPassword("secret one");
		// The sealed body is written; the list line is not.
		failing.add(app.NOTES_KEY);
		await expect(app.changeNoteLock(note, true)).rejects.toThrow();
		expect(JSON.stringify(store.get(app.NOTES_KEY))).toContain("Half done");
		expect(JSON.stringify(store.get(`note_${note.id}`))).not.toContain(
			"Half done",
		);

		const again = await start();
		expect(await again.changingNotes()).toEqual([note.id]);
		await again.recoverLocks();
		expect(stored()).not.toContain("Half done");
		expect((await again.loadNotes())[0]).toMatchObject({
			id: note.id,
			locked: true,
			text: "",
		});
		expect(await again.changingNotes()).toEqual([]);
		expect(await again.unlockNotes("secret one")).toBe(true);
		expect((await again.loadNote(note.id))?.blocks).toEqual(note.blocks);
	});

	it("gives a plain note its words back when the lock was coming off", async () => {
		const app = await start();
		const note = written(app, "Coming back");
		await app.setNotesPassword("secret one");
		const shut = { ...note, locked: true };
		await app.saveNote(shut);
		failing.add(app.NOTES_KEY);
		await expect(app.changeNoteLock(shut, false)).rejects.toThrow();

		const again = await start();
		await again.recoverLocks();
		expect((await again.loadNotes())[0]).toMatchObject({
			text: "Coming back",
		});
		expect((await again.loadNotes())[0].locked).toBeUndefined();
	});
});

describe("a backup", () => {
	it("seals a failed edit on relock without losing the original version", async () => {
		const app = await start();
		await app.setNotesPassword("secret one");
		const first = { ...written(app, "Previous words"), locked: true };
		await app.saveNote(first);
		const version = app.noteVersion(first);
		const draft = { ...first, title: "Only in memory" };
		const key = app.sessionKey();
		if (!key) throw new Error("No session");
		app.lockNotes();
		const paused = await app.pauseDraft(draft, version, false, key);
		expect(JSON.stringify(paused)).not.toContain(draft.title);
		expect(stored()).not.toContain(draft.title);
		expect(app.sessionKey()).toBeNull();
		expect(await app.unlockNotes("secret one")).toBe(true);
		const reopened = app.sessionKey();
		if (!reopened) throw new Error("No session");
		const resumed = await app.resumeDraft(paused, reopened);
		expect(resumed).toEqual(draft);
		expect(app.noteVersion(resumed)).toEqual(version);
		await app.saveNote({ ...first, title: "Newer" }, reopened, version);
		await expect(app.saveNote(resumed)).rejects.toBeInstanceOf(
			app.NoteConflict,
		);
		expect((await app.loadNote(first.id))?.title).toBe("Newer");
	});

	it("stops stale reads and both sorts of copy when the note locks mid-read", async () => {
		const app = await start();
		await app.setNotesPassword("secret one");
		const original = written(app, "Private words");
		const plainList = await app.saveNote(original);
		const version = app.noteVersion(original);
		const bodyKey = `note_${original.id}`;
		const plain = store.get(bodyKey);
		const sealedList = await app.changeNoteLock(original, true);
		const sealed = store.get(bodyKey);

		// Replay the other window's lock just after this editor's first read.
		const race = () => {
			store.set(bodyKey, plain);
			store.set(app.NOTES_KEY, plainList);
			afterRead = (key) => {
				if (key !== bodyKey) return;
				afterRead = undefined;
				store.set(key, sealed);
				store.set(app.NOTES_KEY, sealedList);
			};
		};
		const draft = { ...original, title: "Private edit" };
		race();
		await expect(app.loadNote(draft.id, null)).rejects.toThrow();
		race();
		await expect(app.checkPlainExport(draft.id)).rejects.toMatchObject({
			locked: true,
		});
		race();
		await expect(
			app.saveConflictCopy(draft, false, null),
		).rejects.toMatchObject({ locked: true });
		expect(store.has("notes_restore_v1")).toBe(false);
		race();
		await expect(app.backupDraft(draft, version)).rejects.toBeInstanceOf(
			app.NoteConflict,
		);
		expect(store.get(bodyKey)).toEqual(sealed);
		expect(stored()).not.toContain("Private");
	});

	it("recovers a failed edit as a separate locked note", async () => {
		const app = await start();
		await app.setNotesPassword("secret one");
		const original = { ...written(app, "Previous text"), locked: true };
		await app.saveNote(original);
		const version = app.noteVersion(original);
		const draft: Note = {
			...original,
			title: "Private draft",
			blocks: [{ kind: "text", id: "b1", text: "Unsaved words" }],
			updatedAt: 200,
		};
		failing.add(`note_${original.id}`);
		await expect(app.saveNote(draft, undefined, version)).rejects.toThrow();
		const before = stored();
		await expect(app.backupDraft(draft, version, null)).rejects.toThrow();
		const bytes = await app.backupDraft(draft, version, app.sessionKey());
		expect(stored()).toBe(before);
		const text = new TextDecoder().decode(bytes);
		expect(text).not.toContain(draft.title);
		expect(text).not.toContain("Unsaved words");
		const file = JSON.parse(text);
		expect(file).toMatchObject({
			version: 3,
			notes: [{ locked: true }],
			marks: [],
		});
		const { id } = file.notes[0];
		expect(id).not.toBe(original.id);
		store.clear();
		const fresh = await start();
		expect(await fresh.restoreNotes(bytesOf(bytes))).toEqual({
			added: 1,
			left: 0,
		});
		await expect(fresh.loadNote(id)).rejects.toThrow(fresh.LOCKED);
		expect(await fresh.unlockNotes("secret one")).toBe(true);
		expect(await fresh.loadNote(id)).toMatchObject({
			title: draft.title,
			blocks: draft.blocks,
			locked: true,
		});
	});

	it("rejects a missing or damaged lock during backup", async () => {
		const app = await start();
		await app.setNotesPassword("secret one");
		const shut = { ...written(app, "Sealed words"), locked: true };
		await app.saveNote(shut);
		const valid = store.get(app.LOCK_KEY);
		store.delete(app.LOCK_KEY);
		await expect(app.prepareNotesBackup()).rejects.toThrow();
		store.set(app.LOCK_KEY, { changing: [], lock: { salt: "broken" } });
		await expect(app.prepareNotesBackup()).rejects.toThrow();
		store.set(app.LOCK_KEY, valid);
		expect((await app.prepareNotesBackup()).notes).toBe(1);
	});

	it("refuses damaged sealed records before adopting a password", async () => {
		const source = await start();
		await source.setNotesPassword("secret one");
		await source.saveNote({ ...written(source, "Private"), locked: true });
		const file = JSON.parse(
			new TextDecoder().decode(await source.backupNotes()),
		);
		store.clear();
		const target = await start();
		for (const damage of [{ iv: "invalid" }, { data: "truncated" }]) {
			const note = { ...file.notes[0], ...damage };
			const bytes = new TextEncoder().encode(
				JSON.stringify({ ...file, notes: [note] }),
			);
			expect(await target.restoreNotes(bytesOf(bytes))).toBeNull();
			expect(store.size).toBe(0);
		}
	});

	it("allows retry after a failed lock read during backup", async () => {
		const app = await start();
		await app.setNotesPassword("secret one");
		const shut = { ...written(app, "Private words"), locked: true };
		await app.saveNote(shut);
		// Read the lock from storage, without an unlocked session in memory.
		const again = await start();
		failedReads.add(again.LOCK_KEY);
		await expect(again.backupNotes()).rejects.toThrow();
		const text = new TextDecoder().decode(await again.backupNotes());
		expect(text).not.toContain("Private words");
		const data = JSON.parse(text);
		expect(data.lock).toMatchObject({ iterations: expect.any(Number) });
		expect(data.notes).toMatchObject([
			{ id: shut.id, locked: true, data: expect.any(String) },
		]);
	});

	it("keeps a sealed note despite a newer plain backup", async () => {
		const app = await start();
		const note = written(app, "Private words");
		const incoming = { ...note, title: "Plain copy", updatedAt: 200 };
		const file = new TextEncoder().encode(
			JSON.stringify({
				kind: "paperwren-notes",
				version: 3,
				notes: [incoming],
				marks: [],
			}),
		);
		await app.setNotesPassword("secret one");
		const list = await app.saveNote({ ...note, locked: true });
		app.lockNotes();
		const body = store.get(`note_${note.id}`);
		expect(await app.restoreNotes(bytesOf(file))).toMatchObject({ added: 0 });
		expect(store.get(`note_${note.id}`)).toEqual(body);
		expect(await app.loadNotes()).toEqual(list);
		expect(stored()).not.toContain("Private words");
		expect(stored()).not.toContain("Plain copy");
		await expect(app.loadNote(note.id)).rejects.toThrow(app.LOCKED);
		expect(await app.unlockNotes("secret one")).toBe(true);
		expect(await app.loadNote(note.id)).toEqual({ ...note, locked: true });
	});

	it("repairs a restored lock after an interrupted index write", async () => {
		const source = await start();
		await source.setNotesPassword("secret one");
		const shut = { ...written(source, "Sealed words", 200), locked: true };
		await source.saveNote(shut);
		const bytes = bytesOf(await source.backupNotes());

		store.clear();
		const target = await start();
		const old = { ...written(target, "Old words"), id: shut.id };
		await target.saveNote(old);
		// A failed preflight cannot leave a password on this device.
		failedReads.add("marks_v1");
		await expect(target.restoreNotes(bytes)).rejects.toThrow();
		expect(store.has(target.LOCK_KEY)).toBe(false);
		expect(await target.loadNote(old.id)).toEqual(old);

		failing.add(target.NOTES_KEY);
		await expect(target.restoreNotes(bytes)).rejects.toThrow();
		const again = await start();
		await again.recoverLocks();
		expect(stored()).not.toContain("Old words");
		expect(stored()).not.toContain("Sealed words");
		expect(await again.loadNotes()).toMatchObject([
			{ id: shut.id, locked: true, title: "", text: "", updatedAt: 200 },
		]);
		expect(await again.unlockNotes("secret one")).toBe(true);
		expect(await again.loadNote(shut.id)).toEqual(shut);
	});

	it("of version 2 still comes back", async () => {
		const app = await start();
		const note = written(app, "From an older app");
		const file = new TextEncoder().encode(
			JSON.stringify({
				kind: "paperwren-notes",
				version: 2,
				notes: [note],
				marks: [],
			}),
		);
		expect(await app.restoreNotes(bytesOf(file))).toEqual({
			added: 1,
			left: 0,
		});
		expect(await app.loadNote(note.id)).toEqual(note);
	});

	it("restores plain notes, locked notes and marks together", async () => {
		const app = await start();
		const open = written(app, "Plain words", 100);
		const shut = { ...written(app, "Sealed words", 200), locked: true };
		const doc = {
			key: "0123456789abcdef0123456789abcdef",
			name: "Lecture.pdf",
			note: "Review tomorrow",
			marks: [],
			updatedAt: 300,
		};
		await app.saveNote(open);
		await app.setNotesPassword("secret one");
		await app.saveNote(shut);
		await app.marks.saveMarks(doc);
		app.lockNotes();

		// No password is needed to make it.
		const { encode, notes, documents } = await app.prepareNotesBackup();
		const bytes = encode();
		expect(notes).toBe(2);
		expect(documents).toBe(1);
		const text = new TextDecoder().decode(bytes);
		const data = JSON.parse(text);
		expect(data.version).toBe(3);
		expect(data.notes).toHaveLength(notes);
		expect(data.marks).toHaveLength(documents);
		expect(data.lock).toMatchObject({ iterations: expect.any(Number) });
		expect(text).toContain("Plain words");
		expect(text).not.toContain("Sealed words");

		store.clear();
		const fresh = await start();
		expect(await fresh.restoreNotes(bytesOf(bytes))).toEqual({
			added: 2,
			left: 0,
			documents: 1,
		});
		expect(await fresh.loadNotes()).toHaveLength(2);
		expect(await fresh.loadNote(open.id)).toEqual(open);
		expect(await fresh.marks.allMarks()).toMatchObject([doc]);
		await expect(fresh.loadNote(shut.id)).rejects.toThrow(fresh.LOCKED);
		expect(await fresh.unlockNotes("secret one")).toBe(true);
		expect(await fresh.loadNote(shut.id)).toEqual(shut);
	});

	it("of version 3 comes back to a new device, with its password", async () => {
		const first = await start();
		const shut = { ...written(first, "Sealed words"), locked: true };
		await first.setNotesPassword("secret one");
		await first.saveNote(shut);
		const bytes = await first.backupNotes();

		store.clear();
		const fresh = await start();
		const ask = vi.fn(async () => null);
		expect(await fresh.restoreNotes(bytesOf(bytes), ask)).toEqual({
			added: 1,
			left: 0,
		});
		// The device had no password: it takes the backup's, asking nothing.
		expect(ask).not.toHaveBeenCalled();
		expect(stored()).not.toContain("Sealed words");
		expect(await fresh.unlockNotes("secret one")).toBe(true);
		expect(await fresh.loadNote(shut.id)).toEqual(shut);
	});

	it("of version 3 asks for its password where another one is set", async () => {
		const first = await start();
		const shut = { ...written(first, "Sealed words"), locked: true };
		await first.setNotesPassword("secret one");
		await first.saveNote(shut);
		const bytes = await first.backupNotes();

		store.clear();
		const other = await start();
		await other.setNotesPassword("another one");
		const asked: Array<[string, boolean]> = [];
		const answers = ["not it", "secret one"];
		const result = await other.restoreNotes(
			bytesOf(bytes),
			async (which, wrong) => {
				asked.push([which, wrong]);
				return answers.shift() ?? null;
			},
		);
		expect(result).toEqual({ added: 1, left: 0 });
		expect(asked).toEqual([
			["backup", false],
			["backup", true],
		]);
		expect(stored()).not.toContain("Sealed words");
		// Sealed again with this device's password.
		other.lockNotes();
		expect(await other.unlockNotes("another one")).toBe(true);
		expect(await other.loadNote(shut.id)).toEqual(shut);
	});

	it("of version 3 leaves locked notes out when no password is given", async () => {
		const first = await start();
		const open = written(first, "Plain words", 100);
		const shut = { ...written(first, "Sealed words", 200), locked: true };
		await first.saveNote(open);
		await first.setNotesPassword("secret one");
		await first.saveNote(shut);
		const bytes = await first.backupNotes();

		store.clear();
		const other = await start();
		await other.setNotesPassword("another one");
		expect(await other.restoreNotes(bytesOf(bytes), async () => null)).toEqual({
			added: 1,
			left: 1,
		});
		expect((await other.loadNotes()).map((n) => n.id)).toEqual([open.id]);
	});
});

describe("a new or a forgotten Notes password", () => {
	/** Two locked notes and a plain one, under "secret one". */
	async function kept() {
		const app = await start();
		const plain = written(app, "Plain", 50);
		const first = written(app, "First", 100);
		const second = written(app, "Second", 200);
		for (const note of [plain, first, second]) await app.saveNote(note);
		await app.setNotesPassword("secret one");
		await app.changeNoteLock(first, true);
		await app.changeNoteLock(second, true);
		return { app, plain, first, second };
	}
	const copies = () =>
		[...store.keys()].filter((key) => key.startsWith("relock_"));

	it("seals every locked note again and keeps the rest as it is", async () => {
		const { app, plain, first, second } = await kept();
		expect(await app.changeNotesPassword("not it", "secret two")).toBe(false);
		expect(await app.changeNotesPassword("secret one", "secret two")).toBe(
			true,
		);
		expect(copies()).toEqual([]);
		expect(stored()).not.toContain("First");

		const again = await start();
		expect(await again.unlockNotes("secret one")).toBe(false);
		expect(await again.unlockNotes("secret two")).toBe(true);
		expect(await again.loadNote(first.id)).toEqual({ ...first, locked: true });
		expect(await again.loadNote(second.id)).toEqual({
			...second,
			locked: true,
		});
		expect(await again.loadNote(plain.id)).toEqual(plain);
	});

	it("leaves the old password in force when a copy cannot be written", async () => {
		const { app, first, second } = await kept();
		failing.add(`relock_${first.id}`);
		await expect(
			app.changeNotesPassword("secret one", "secret two"),
		).rejects.toThrow();
		expect(copies()).toEqual([]);
		const again = await start();
		await again.recoverLocks();
		expect(await again.unlockNotes("secret two")).toBe(false);
		expect(await again.unlockNotes("secret one")).toBe(true);
		for (const note of [first, second])
			expect(await again.loadNote(note.id)).toEqual({ ...note, locked: true });
	});

	it("finishes with the new password what was cut short after it", async () => {
		const { app, first, second } = await kept();
		// The new password counts already; one note is still in the old seal.
		failing.add(`note_${second.id}`);
		expect(await app.changeNotesPassword("secret one", "secret two")).toBe(
			true,
		);
		expect(copies()).not.toEqual([]);
		// Another window, or the next start: no list is read first.
		const again = await start();
		expect(await again.unlockNotes("secret two")).toBe(true);
		expect(copies()).toEqual([]);
		for (const note of [first, second])
			expect(await again.loadNote(note.id)).toEqual({ ...note, locked: true });
	});

	it("closes a window that has the notes open with the old one", async () => {
		const { app, first } = await kept();
		const other = await start();
		expect(await other.unlockNotes("secret one")).toBe(true);
		const open = await other.loadNote(first.id);
		if (!open) throw new Error("note missing");
		const key = other.sessionKey();
		await app.changeNotesPassword("secret one", "secret two");
		await expect(
			other.saveNote({ ...open, title: "Stale" }, key, other.noteVersion(open)),
		).rejects.toThrow(other.LOCKED);
		expect(other.sessionKey()).toBeNull();
		expect(await other.unlockNotes("secret two")).toBe(true);
		expect((await other.loadNote(first.id))?.title).toBe("Diary");
	});

	it("deletes one locked note without the password", async () => {
		const { app, plain, first, second } = await kept();
		app.lockNotes();
		const list = await app.loadNotes();
		const row = list.find((one) => one.id === first.id);
		const open = list.find((one) => one.id === plain.id);
		if (!row || !open) throw new Error("note missing");
		// Not one that changed since the reader was asked, nor a plain one.
		await expect(
			app.deleteLockedNote({ ...row, updatedAt: 1 }),
		).rejects.toBeInstanceOf(app.NoteConflict);
		await expect(app.deleteLockedNote(open)).rejects.toBeInstanceOf(
			app.NoteConflict,
		);
		const left = await app.deleteLockedNote(row);
		expect(left.map((one) => one.id).sort()).toEqual(
			[plain.id, second.id].sort(),
		);
		expect(store.has(`note_${first.id}`)).toBe(false);
	});

	it("forgets the password with the locked notes, and nothing else", async () => {
		const { app, plain, second } = await kept();
		const locked = (await app.loadNotes()).filter((row) => row.locked);
		// More are locked than the reader was told: nothing goes.
		await expect(
			app.forgetNotesPassword(locked.slice(1)),
		).rejects.toBeInstanceOf(app.NoteConflict);
		expect(await app.loadNotes()).toHaveLength(3);

		// Cut short, the rest stays and it can be asked for again.
		failing.add(`note_${second.id}`);
		await expect(app.forgetNotesPassword(locked)).rejects.toThrow();
		const again = await start();
		await again.recoverLocks();
		const left = (await again.loadNotes()).filter((row) => row.locked);
		await again.forgetNotesPassword(left);
		expect(await again.loadNotes()).toMatchObject([{ id: plain.id }]);
		expect(await again.loadNote(plain.id)).toEqual(plain);
		expect(await again.notesLock()).toBeNull();
		await again.setNotesPassword("secret two");
		expect(await again.unlockNotes("secret two")).toBe(true);
	});

	it("still takes a backup made under the old one", async () => {
		const { app, first } = await kept();
		const bytes = bytesOf(await app.backupNotes());
		await app.changeNotesPassword("secret one", "secret two");
		const row = (await app.loadNotes()).find((one) => one.id === first.id);
		if (!row) throw new Error("note missing");
		await app.deleteLockedNote(row);
		const ask = vi.fn(async () => "secret one");
		expect(await app.restoreNotes(bytes, ask)).toEqual({ added: 1, left: 0 });
		expect(ask).toHaveBeenCalledWith("backup", false);
		app.lockNotes();
		expect(await app.unlockNotes("secret two")).toBe(true);
		expect(await app.loadNote(first.id)).toEqual({ ...first, locked: true });
	});
});
