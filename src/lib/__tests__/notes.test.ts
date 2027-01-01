import { beforeEach, describe, expect, it, vi } from "vitest";
import { type DocMarks, allMarks, loadMarkList, saveMarks } from "../docMarks";
import {
	NOTES_KEY,
	type Note,
	NoteConflict,
	type NotesBackup,
	backupDraft,
	backupNotes,
	deleteNote,
	isEmptyNote,
	isNewerBackup,
	loadNote,
	loadNotes,
	matchesNote,
	newNote,
	noteVersion,
	prepareNotesBackup,
	readLongNotes,
	recoverLocks,
	restoreNotes,
	saveNote,
	summarize,
	unreadLongNotes,
	validNote,
} from "../notes";
import { type ExpectedValue, StoreChanged } from "../serializedWriter";
import { registerMarksFlush } from "../storedValue";

const store = new Map<string, unknown>();
const failedReads = new Set<string>();
const failedWrites = new Set<string>();
let afterRead: ((key: string) => void) | undefined;
let beforeWrite: ((key: string) => void) | undefined;

vi.mock("../backend", () => ({
	backend: {
		documentKeys: async (prefix: string) =>
			[...store.keys()]
				.filter((key) => key.startsWith(prefix))
				.map((key) => key.slice(prefix.length))
				.filter((id) =>
					prefix === "note_"
						? /^[a-z0-9]{1,40}$/.test(id)
						: /^[a-f0-9]{32}$/.test(id),
				),
		storeGet: async (key: string) => {
			if (failedReads.delete(key)) throw new Error("read failed");
			const value = structuredClone(store.get(key) ?? null);
			afterRead?.(key);
			return value;
		},
		storeSet: async (key: string, value: unknown, expected?: ExpectedValue) => {
			beforeWrite?.(key);
			if (failedWrites.delete(key)) throw new Error("disk full");
			const current = JSON.stringify(store.get(key) ?? null);
			if (expected && current !== JSON.stringify(expected.value))
				throw new StoreChanged(key);
			if (value === null || value === undefined) store.delete(key);
			else store.set(key, JSON.parse(JSON.stringify(value)));
		},
	},
}));

const written = (text: string, at = 100): Note => ({
	...newNote(at),
	title: "Lecture",
	blocks: [{ kind: "text", id: "b1", text }],
});

const backup = (
	notes: Note[],
	version: number | null = 3,
	marks: DocMarks[] = [],
) => {
	const data = {
		kind: "paperwren-notes",
		version: version ?? undefined,
		notes,
		marks: version === 1 ? undefined : marks,
	};
	return new TextEncoder().encode(JSON.stringify(data)).slice().buffer;
};

const doc: DocMarks = {
	key: "0123456789abcdef0123456789abcdef",
	name: "Lecture.pdf",
	note: "Read this again",
	marks: [],
	updatedAt: 100,
};

beforeEach(() => {
	store.clear();
	failedReads.clear();
	failedWrites.clear();
	afterRead = undefined;
	beforeWrite = undefined;
});

describe("a note", () => {
	it("is empty until something is written or drawn", () => {
		const note = newNote();
		expect(isEmptyNote(note)).toBe(true);
		expect(
			isEmptyNote({
				...note,
				blocks: [
					{
						kind: "sketch",
						id: "s",
						height: 300,
						strokes: [{ points: [[0, 0]], color: "#111111", width: 3 }],
					},
				],
			}),
		).toBe(false);
	});

	it("is found by its title or its words, in any case", () => {
		const summary = summarize(written("Mitochondria are the powerhouse"));
		expect(matchesNote(summary, "POWERHOUSE")).toBe(true);
		expect(matchesNote(summary, "lecture")).toBe(true);
		expect(matchesNote(summary, "ribosome")).toBe(false);
		expect(matchesNote(summary, "  ")).toBe(true);
	});

	it("is found by words past the part the list holds, read once", async () => {
		const long = written(`${"start ".repeat(1000)} the hidden wren`);
		await saveNote(long);
		await saveNote(written("short"));
		const list = await loadNotes();
		const row = list.find((one) => one.id === long.id);
		if (!row) throw new Error("note missing");
		expect(matchesNote(row, "hidden wren")).toBe(false);
		const known = new Map();
		const wanted = unreadLongNotes(list, known);
		expect(wanted.map((one) => one.id)).toEqual([long.id]);
		await readLongNotes(
			wanted,
			(id, note) => known.set(id, note),
			() => true,
		);
		expect(matchesNote(row, "Hidden Wren", known.get(row.id)?.words)).toBe(
			true,
		);
		expect(unreadLongNotes(list, known)).toEqual([]);
		// Changed since: it is read again. Locked: never.
		expect(unreadLongNotes([{ ...row, updatedAt: 999 }], known)).toHaveLength(
			1,
		);
		expect(unreadLongNotes([{ ...row, locked: true }], new Map())).toEqual([]);
	});

	it("refuses an id that could not be a store key", () => {
		expect(validNote({ ...newNote(), id: "../secrets" })).toBeNull();
		expect(validNote(null)).toBeNull();
	});

	it("drops strokes it cannot draw", () => {
		const note = validNote({
			...newNote(),
			blocks: [
				{
					kind: "sketch",
					id: "s",
					height: 300,
					strokes: [
						{ points: [["x", 1]], color: "#000000", width: 2 },
						{ points: [[0, 1]], color: "#000000", width: 2 },
					],
				},
			],
		});
		const block = note?.blocks[0];
		expect(block?.kind === "sketch" && block.strokes).toHaveLength(1);
	});
});

describe("the notes kept", () => {
	it("preserves erasure and rejects the old version", async () => {
		const original = written("erase me");
		await saveNote(original);
		const version = noteVersion(original);
		const blank: Note = {
			...original,
			title: "",
			blocks: [{ kind: "text", id: "b1", text: "" }],
			updatedAt: 200,
		};
		expect(isEmptyNote(blank)).toBe(true);
		await saveNote(blank, undefined, version);
		expect(await loadNotes()).toEqual([summarize(blank)]);
		const reopened = await loadNote(original.id);
		if (!reopened) throw new Error("erased note missing");
		expect(reopened).toEqual(blank);
		expect(noteVersion(reopened)).toEqual(noteVersion(blank));
		expect(noteVersion(reopened)).not.toEqual(version);
		await expect(saveNote(original)).rejects.toBeInstanceOf(NoteConflict);
		expect(await loadNote(original.id)).toEqual(blank);
	});

	it("keeps the newest on top and each note in its own place", async () => {
		const first = written("one");
		const second = written("two");
		await saveNote(first);
		const list = await saveNote(second);
		expect(list.map((n) => n.id)).toEqual([second.id, first.id]);
		expect(await loadNote(first.id)).toEqual(first);
		expect((await saveNote(first)).map((n) => n.id)).toEqual([
			first.id,
			second.id,
		]);
	});

	it("forgets a deleted note", async () => {
		const note = written("gone");
		await saveNote(note);
		expect(await deleteNote(note.id, noteVersion(note))).toEqual([]);
		expect(await loadNote(note.id)).toBeNull();
	});

	it("repairs a blank edit after a crash without journaling every keystroke", async () => {
		const note = written("gone");
		await saveNote(note);
		const markers: string[] = [];
		beforeWrite = (key) => {
			if (key === "notes_edit_v1") markers.push(key);
		};
		note.title = "changed";
		await saveNote(note);
		const previous = await loadNotes();
		note.title = "";
		note.blocks = [{ kind: "text", id: "b1", text: "" }];
		await saveNote(note);
		expect(markers).toHaveLength(1);
		// The process stopped after writing the body, before the row.
		store.set(NOTES_KEY, previous);
		await expect(prepareNotesBackup()).rejects.toThrow();
		await recoverLocks();
		expect(await loadNotes()).toEqual([summarize(note)]);
		expect(store.has("notes_edit_v1")).toBe(false);
		expect(await prepareNotesBackup()).toMatchObject({ notes: 1 });
	});

	it("recovers a deletion only if a removal was requested", async () => {
		const note = written("delete");
		const kept = written("keep");
		await saveNote(note);
		await saveNote(kept);
		let beforeIndex = new Map<string, unknown>();
		beforeWrite = (key) => {
			if (key === NOTES_KEY) beforeIndex = new Map(store);
		};
		await deleteNote(note.id, noteVersion(note));
		beforeWrite = undefined;
		expect(beforeIndex.get("notes_remove_v1")).toEqual([note.id]);
		store.clear();
		for (const [key, value] of beforeIndex) store.set(key, value);
		await expect(prepareNotesBackup()).rejects.toThrow("Incomplete deletion");
		await recoverLocks();
		expect(store.has("notes_remove_v1")).toBe(false);
		expect(await loadNote(note.id)).toBeNull();
		expect(await loadNotes()).toEqual([summarize(kept)]);
		store.delete(`note_${kept.id}`);
		store.set("notes_edit_v1", [kept.id]);
		await expect(recoverLocks()).rejects.toThrow("Missing note");
		expect(await loadNotes()).toEqual([summarize(kept)]);
	});

	it("rolls back a failed deletion including the intent", async () => {
		const note = written("keep");
		await saveNote(note);
		const before = structuredClone(store);
		for (const key of ["notes_remove_v1", `note_${note.id}`, NOTES_KEY]) {
			failedWrites.add(key);
			await expect(deleteNote(note.id, noteVersion(note))).rejects.toThrow();
			expect(store).toEqual(before);
		}
	});

	it("rejects stale saves and deletes with matching times", async () => {
		const note = written("first");
		await saveNote(note);
		const stale = await loadNote(note.id);
		if (!stale) throw new Error("note missing");
		const edited = { ...note, title: "New title" };
		await saveNote(edited, undefined, noteVersion(note));

		stale.title = "Stale edit";
		await expect(saveNote(stale)).rejects.toBeInstanceOf(NoteConflict);
		await expect(backupDraft(stale, noteVersion(stale))).rejects.toBeInstanceOf(
			NoteConflict,
		);
		await expect(
			deleteNote(stale.id, noteVersion(stale)),
		).rejects.toBeInstanceOf(NoteConflict);
		expect(await loadNote(note.id)).toEqual(edited);
		expect(await loadNotes()).toEqual([summarize(edited)]);
		// The editor that saved can continue using its new version.
		edited.title = "Another edit";
		await saveNote(edited);
		expect(await loadNote(note.id)).toEqual(edited);
	});

	it("detects a change between the final read and the write", async () => {
		const note = written("first");
		await saveNote(note);
		const other = { ...note, title: "Saved in another window" };
		beforeWrite = (key) => {
			if (key !== `note_${note.id}`) return;
			beforeWrite = undefined;
			store.set(key, other);
			store.set(NOTES_KEY, [summarize(other)]);
		};
		note.title = "Stale";
		await expect(saveNote(note)).rejects.toBeInstanceOf(NoteConflict);
		expect(await loadNote(note.id)).toEqual(other);
		expect(await loadNotes()).toEqual([summarize(other)]);
	});

	it("distinguishes a damaged list from an empty one and allows retry", async () => {
		store.set(NOTES_KEY, "nonsense");
		await expect(loadNotes()).rejects.toThrow("Unreadable Notes list");
		expect(store.get(NOTES_KEY)).toBe("nonsense");
		store.set(NOTES_KEY, []);
		expect(await loadNotes()).toEqual([]);
	});
});

describe("a copy of an unsaved draft", () => {
	it.each([false, true])(
		"recovers a draft without local writes (existing note: %s)",
		async (existing) => {
			const original = written("last saved");
			if (existing) await saveNote(original);
			await saveMarks(doc);
			const version = noteVersion(original);
			const draft: Note = {
				...original,
				title: "Unsaved title",
				blocks: [
					{ kind: "text", id: "b1", text: "Only in the editor" },
					{
						kind: "sketch",
						id: "s",
						height: 300,
						strokes: [{ points: [[0, 1]], color: "#111111", width: 3 }],
					},
				],
				updatedAt: 200,
			};
			failedWrites.add(`note_${draft.id}`);
			await expect(saveNote(draft, undefined, version)).rejects.toThrow();
			const writes = vi.fn();
			beforeWrite = writes;
			const bytes = await backupDraft(draft, version);
			expect(writes).not.toHaveBeenCalled();
			beforeWrite = undefined;
			const file = JSON.parse(new TextDecoder().decode(bytes));
			expect(file.version).toBe(3);
			expect(file.notes).toHaveLength(1);
			expect(file.marks).toEqual([]);
			const { id } = file.notes[0];
			expect(id).not.toBe(original.id);
			expect(await restoreNotes(bytes.slice().buffer)).toEqual({
				added: 1,
				left: 0,
			});
			expect(await loadNote(id)).toMatchObject({
				title: draft.title,
				blocks: draft.blocks,
			});
			expect(await loadNote(original.id)).toEqual(existing ? original : null);
		},
	);
});

describe("a backup", () => {
	it("restores marks without any notes and counts documents", async () => {
		const annotated: DocMarks = {
			...doc,
			marks: [
				{
					kind: "note",
					id: "a",
					page: 1,
					createdAt: 101,
					x: 0.3,
					y: 0.6,
					text: "See appendix",
				},
				{
					kind: "highlight",
					id: "b",
					page: 2,
					createdAt: 102,
					boxes: [{ x: 0.1, y: 0.2, w: 0.3, h: 0.1 }],
					color: "#ffd93b",
					text: "Conclusion",
				},
			],
			scales: { 1: { perPoint: 2, unit: "mm" } },
		};
		// A delayed edit must land before the backup counts the documents.
		const stop = registerMarksFlush(async () => {
			await saveMarks(annotated);
			return true;
		});
		failedWrites.add(`marks_${annotated.key}`);
		let prepared: NotesBackup;
		try {
			await expect(prepareNotesBackup()).rejects.toThrow();
			prepared = await prepareNotesBackup();
		} finally {
			stop();
		}
		expect(prepared.notes).toBe(0);
		expect(prepared.documents).toBe(1);
		const bytes = prepared.encode();
		const file = JSON.parse(new TextDecoder().decode(bytes));
		expect(file).toMatchObject({ version: 3, notes: [], marks: [annotated] });

		store.clear();
		expect(await restoreNotes(bytes.slice().buffer)).toEqual({
			added: 0,
			left: 0,
			documents: 1,
		});
		expect(await loadNotes()).toEqual([]);
		expect(await loadMarkList()).toMatchObject([{ key: doc.key, count: 2 }]);
		expect(await allMarks()).toMatchObject([annotated]);
	});

	it("refuses to export stale note summaries or marks counts", async () => {
		const note = written("current words");
		const [row] = await saveNote(note);
		for (const stale of [
			{ title: "earlier title" },
			{ text: "earlier words" },
			{ drawn: true },
			{ updatedAt: 99 },
		]) {
			store.set(NOTES_KEY, [{ ...row, ...stale }]);
			await expect(prepareNotesBackup()).rejects.toThrow();
		}
		store.set(NOTES_KEY, [row]);
		await saveMarks(doc);
		const [entry] = await loadMarkList();
		store.set("marks_v1", [{ ...entry, count: 1 }]);
		await expect(prepareNotesBackup()).rejects.toThrow();
		store.set("marks_v1", [entry]);
		expect(await prepareNotesBackup()).toMatchObject({
			notes: 1,
			documents: 1,
		});
	});

	it("rejects a list that changed while reading its records", async () => {
		const first = written("first");
		const list = await saveNote(first);
		await saveMarks(doc);
		const marks = await loadMarkList();
		const second = written("another window", 200);
		afterRead = (key) => {
			if (key !== `note_${first.id}`) return;
			afterRead = undefined;
			store.set(`note_${second.id}`, second);
			store.set(NOTES_KEY, [summarize(second), ...list]);
		};
		await expect(prepareNotesBackup()).rejects.toThrow();

		const other = { ...doc, key: "a".repeat(32), name: "Another.pdf" };
		afterRead = (key) => {
			if (key !== `marks_${doc.key}`) return;
			afterRead = undefined;
			store.set(`marks_${other.key}`, other);
			const row = { ...marks[0], key: other.key, name: other.name };
			store.set("marks_v1", [row, ...marks]);
		};
		await expect(prepareNotesBackup()).rejects.toThrow();
		expect(await prepareNotesBackup()).toMatchObject({
			notes: 2,
			documents: 2,
		});
	});

	it("checks changes beyond the search excerpt during backup", async () => {
		const excerpt = "x".repeat(4000);
		const first = written(`${excerpt} before`);
		const other = { ...written(`${excerpt} after`), id: first.id };
		expect(summarize(first)).toEqual(summarize(other));
		await saveNote(first);
		afterRead = (key) => {
			if (key !== `note_${first.id}`) return;
			afterRead = undefined;
			store.set(key, { ...other, revision: "anotherwindow" });
		};
		await expect(backupNotes()).rejects.toThrow();
		const file = JSON.parse(new TextDecoder().decode(await backupNotes()));
		expect(file.notes).toEqual([other]);
	});

	it("brings every note back", async () => {
		const note = written("kept safe");
		await saveNote(note);
		const bytes = await backupNotes();
		store.clear();
		expect(await restoreNotes(bytes.slice().buffer)).toEqual({
			added: 1,
			left: 0,
		});
		expect(await loadNote(note.id)).toEqual(note);
	});

	it("keeps the copy changed last", async () => {
		const old = written("old", 100);
		await saveNote(old);
		const bytes = await backupNotes();
		const newer = {
			...old,
			blocks: [{ kind: "text" as const, id: "b1", text: "new" }],
			updatedAt: 200,
		};
		await saveNote(newer, undefined, noteVersion(old));
		expect(await restoreNotes(bytes.slice().buffer)).toEqual({
			added: 0,
			left: 0,
		});
		expect(await loadNote(old.id)).toEqual(newer);
	});

	it("restores a version 1 file from before marks were included", async () => {
		const note = written("old backup");
		expect(await restoreNotes(backup([note], 1))).toEqual({
			added: 1,
			left: 0,
		});
		expect(await loadNote(note.id)).toEqual(note);
	});

	it("refuses an unknown or missing backup version", async () => {
		const note = written("from a future release");
		const newer = backup([note], 99);
		expect(await restoreNotes(newer)).toBeNull();
		expect(await restoreNotes(backup([note], null))).toBeNull();
		// Only the first of them is a backup this app is too old for.
		expect(isNewerBackup(newer)).toBe(true);
		expect(isNewerBackup(backup([note], null))).toBe(false);
		expect(isNewerBackup(new TextEncoder().encode("{").buffer)).toBe(false);
		expect(await loadNotes()).toEqual([]);
		expect(await loadNote(note.id)).toBeNull();
	});

	it("carries what others keep in a version older apps refuse", async () => {
		const note = written("with bookmarks");
		await saveNote(note);
		const prepared = await prepareNotesBackup();
		const read = (bytes: Uint8Array) =>
			JSON.parse(new TextDecoder().decode(bytes));
		// Nothing but notes and marks: any Paperwren since 1.12 can read it.
		expect(read(prepared.encode()).version).toBe(3);
		const extras = { bookmarks: [{ id: "a", list: [] }], stamps: [] };
		const bytes = prepared.encode(extras);
		expect(read(bytes)).toMatchObject({ version: 4, ...extras });
		store.clear();
		expect(await restoreNotes(bytes.slice().buffer)).toEqual({
			added: 1,
			left: 0,
			extras,
		});
		expect(await loadNote(note.id)).toEqual(note);
	});

	it("imports only the newest copy of a repeated note", async () => {
		const old = written("first");
		const newest = { ...old, title: "Latest", updatedAt: 300 };
		const middle = { ...old, title: "Middle", updatedAt: 200 };
		expect(await restoreNotes(backup([old, newest, middle]))).toEqual({
			added: 1,
			left: 0,
		});
		expect(await loadNotes()).toEqual([summarize(newest)]);
		expect(await loadNote(old.id)).toEqual(newest);
	});

	it("rejects duplicate block ids before one edit could overwrite two blocks", async () => {
		const note = written("first");
		note.blocks.push({ kind: "text", id: note.blocks[0].id, text: "second" });
		expect(await restoreNotes(backup([note]))).toBeNull();
		expect(store.size).toBe(0);
	});

	it("repairs a stale row even if both edits share the same time", async () => {
		const old = written("first");
		const newest = { ...written("second"), id: old.id };
		await saveNote(newest);
		store.set(NOTES_KEY, [summarize(old)]);
		store.set("notes_restore_v1", [old.id]);
		const file = backup([old]);
		expect(await restoreNotes(file)).toEqual({ added: 0, left: 0 });
		expect(store.has("notes_restore_v1")).toBe(false);
		expect(await loadNotes()).toEqual([summarize(newest)]);
		expect(await loadNote(old.id)).toEqual(newest);
		expect(await prepareNotesBackup()).toMatchObject({ notes: 1 });
		expect(await restoreNotes(file)).toEqual({ added: 0, left: 0 });
	});

	it("rechecks a body before repairing its row during restore", async () => {
		const old = written("first");
		const current = { ...written("second", 150), id: old.id };
		const newest = { ...written("third", 200), id: old.id };
		await saveNote(current);
		store.set(NOTES_KEY, [summarize(old)]);
		afterRead = (key) => {
			if (key !== "marks_v1") return;
			afterRead = undefined;
			store.set(`note_${old.id}`, newest);
		};
		await expect(restoreNotes(backup([old]))).rejects.toThrow();
		expect(await loadNotes()).toEqual([summarize(old)]);
		await restoreNotes(backup([old]));
		expect(await loadNotes()).toEqual([summarize(newest)]);
	});

	it("keeps a newer local body even when its list entry is older", async () => {
		const old = written("local");
		await saveNote(old);
		const here = { ...old, title: "Latest local edit", updatedAt: 300 };
		store.set(`note_${old.id}`, here);
		const incoming = { ...old, title: "Backup", updatedAt: 200 };
		await restoreNotes(backup([incoming]));
		expect(await loadNote(old.id)).toEqual(here);
		expect(await loadNotes()).toEqual([summarize(here)]);
	});

	it("refuses to write over a damaged local list", async () => {
		store.set(NOTES_KEY, "nonsense");
		const note = written("from backup");
		await expect(restoreNotes(backup([note]))).rejects.toThrow();
		expect(store.get(NOTES_KEY)).toBe("nonsense");
		expect(await loadNote(note.id)).toBeNull();
	});

	it("keeps unrelated work untouched when a local body is unreadable", async () => {
		const saved = written("current");
		await saveNote(saved);
		const key = `note_${saved.id}`;
		const file = backup([written("new"), { ...saved, updatedAt: 300 }]);
		for (const broken of [null, { ...saved, blocks: [null] }]) {
			if (broken === null) store.delete(key);
			else store.set(key, broken);
			const before = structuredClone(store);
			await expect(restoreNotes(file)).rejects.toThrow();
			expect(store).toEqual(before);
		}
	});

	it("will not export a backup until interrupted notes are listed", async () => {
		const file = backup([written("first"), written("second", 200)]);
		failedWrites.add(NOTES_KEY);
		await expect(restoreNotes(file)).rejects.toThrow();
		await expect(backupNotes()).rejects.toThrow("Incomplete restore");
		await restoreNotes(file);
		const bytes = await backupNotes();
		expect(JSON.parse(new TextDecoder().decode(bytes)).notes).toHaveLength(2);
	});

	it("discovers a first save interrupted before the list write", async () => {
		const note = written("first draft");
		// Capture exactly what would survive a crash at this boundary.
		const disk = new Map<string, unknown>();
		beforeWrite = (key) => {
			if (key !== NOTES_KEY) return;
			for (const [name, value] of store) disk.set(name, value);
		};
		await saveNote(note);
		beforeWrite = undefined;
		store.clear();
		for (const [key, value] of disk) store.set(key, value);
		expect(store.get("notes_restore_v1")).toEqual([note.id]);
		expect(await loadNotes()).toEqual([]);
		await expect(prepareNotesBackup()).rejects.toThrow();
		await recoverLocks();
		expect(store.has("notes_restore_v1")).toBe(false);
		expect(await loadNotes()).toEqual([summarize(note)]);
		const file = JSON.parse(new TextDecoder().decode(await backupNotes()));
		expect(file.notes).toEqual([note]);
	});

	it("finds an older orphaned note even without a recovery list", async () => {
		const note = written("unlisted draft");
		store.set(`note_${note.id}`, note);
		await expect(prepareNotesBackup()).rejects.toThrow();
		await recoverLocks();
		expect(await loadNotes()).toEqual([summarize(note)]);
		expect(await prepareNotesBackup()).toMatchObject({ notes: 1 });
	});

	it("does not turn a missing Notes list into a marks-only backup", async () => {
		const note = written("visible before backup");
		await saveNote(note);
		await saveMarks(doc);
		const listed = await loadNotes();
		store.delete(NOTES_KEY);
		await expect(prepareNotesBackup(listed)).rejects.toThrow();
		const other = written("unrelated");
		store.set(`note_${other.id}`, other);
		store.set(NOTES_KEY, [summarize(other)]);
		await expect(prepareNotesBackup(listed)).rejects.toThrow();
		store.set(NOTES_KEY, listed);
		store.delete(`note_${other.id}`);
		expect(await prepareNotesBackup(listed)).toMatchObject({
			notes: 1,
			documents: 1,
		});
	});

	it("refuses to export an incomplete backup", async () => {
		const note = written("keep this");
		await saveNote(note);
		await saveMarks(doc);
		const key = `note_${note.id}`;
		for (const failed of [NOTES_KEY, key, "marks_v1", `marks_${doc.key}`]) {
			failedReads.add(failed);
			await expect(backupNotes()).rejects.toThrow();
		}
		const file = JSON.parse(new TextDecoder().decode(await backupNotes()));
		expect(file.notes).toEqual([note]);
		expect(file.marks).toMatchObject([doc]);
		store.delete(key);
		await expect(backupNotes()).rejects.toThrow();
	});

	it("stops before any restore writes if a local read fails", async () => {
		const note = written("local");
		await saveNote(note);
		await saveMarks(doc);
		const newer = { ...note, title: "Incoming", updatedAt: 200 };
		const bytes = backup([written("unrelated", 50), newer], 3, [
			{ ...doc, note: "New reading notes", updatedAt: 200 },
		]);
		const before = structuredClone(store);
		const keys = [NOTES_KEY, `note_${note.id}`, "marks_v1", `marks_${doc.key}`];
		for (const key of keys) {
			failedReads.add(key);
			await expect(restoreNotes(bytes)).rejects.toThrow();
			expect(store).toEqual(before);
		}
		expect(await restoreNotes(bytes)).toEqual({
			added: 2,
			left: 0,
			documents: 1,
		});
	});

	it("can safely retry an interrupted restore of notes and marks", async () => {
		const first = written("first");
		const last = written("last", 200);
		const bytes = backup([first, last], 3, [doc]);
		const keys = [`note_${last.id}`, NOTES_KEY, `marks_${doc.key}`, "marks_v1"];
		for (const failed of keys) {
			store.clear();
			failedWrites.add(failed);
			await expect(restoreNotes(bytes)).rejects.toThrow();
			await restoreNotes(bytes);
			expect(await loadNote(first.id)).toEqual(first);
			expect(await loadNote(last.id)).toEqual(last);
			expect(await loadNotes()).toEqual([summarize(last), summarize(first)]);
			expect(await allMarks()).toMatchObject([doc]);
			expect(await restoreNotes(bytes)).toEqual({ added: 0, left: 0 });
		}
	});

	it("says when a file is not a backup", async () => {
		const not = new TextEncoder().encode('{"kind":"other"}');
		expect(await restoreNotes(not.slice().buffer)).toBeNull();
		const junk = new TextEncoder().encode("not json");
		expect(await restoreNotes(junk.slice().buffer)).toBeNull();
	});
});
