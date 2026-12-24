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

// Each password is 310,000 rounds of PBKDF2; a slow runner needs time.
vi.setConfig({ testTimeout: 30_000 });

/** The app's store: kept as JSON, as the real one is. A key in `failing`
 * refuses its next write. */
const store = new Map<string, unknown>();
const failing = new Set<string>();

vi.mock("../backend", () => ({
	backend: {
		storeGet: async (key: string) => store.get(key) ?? null,
		storeSet: async (key: string, value: unknown) => {
			if (failing.delete(key)) throw new Error("disk full");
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
	return { ...notes, ...lock };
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
});

describe("a locked note", () => {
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
		await expect(app.saveNote({ ...note, locked: true })).rejects.toThrow(
			app.LOCKED,
		);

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
		// Opening did not write the words anywhere.
		expect(stored()).not.toContain("Ribosome");
	});

	it("can be made plain again", async () => {
		const app = await start();
		const note = written(app, "Open again");
		await app.setNotesPassword("secret one");
		await app.saveNote({ ...note, locked: true });
		const list = await app.changeNoteLock({ ...note, locked: true }, false);

		expect(list[0]).toMatchObject({ title: "Diary", text: "Open again" });
		expect(list[0].locked).toBeUndefined();
		app.lockNotes();
		expect(await app.loadNote(note.id)).toEqual(note);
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
		await app.saveNote({ ...note, locked: true });
		failing.add(app.NOTES_KEY);
		await expect(app.changeNoteLock(note, false)).rejects.toThrow();

		const again = await start();
		await again.recoverLocks();
		expect((await again.loadNotes())[0]).toMatchObject({
			text: "Coming back",
		});
		expect((await again.loadNotes())[0].locked).toBeUndefined();
	});
});

describe("a backup", () => {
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

	it("keeps locked notes sealed, with the lock they open with", async () => {
		const app = await start();
		const open = written(app, "Plain words", 100);
		const shut = { ...written(app, "Sealed words", 200), locked: true };
		await app.saveNote(open);
		await app.setNotesPassword("secret one");
		await app.saveNote(shut);
		app.lockNotes();

		// No password is needed to make it.
		const bytes = await app.backupNotes();
		const text = new TextDecoder().decode(bytes);
		const data = JSON.parse(text);
		expect(data.version).toBe(3);
		expect(data.lock).toMatchObject({ iterations: expect.any(Number) });
		expect(text).toContain("Plain words");
		expect(text).not.toContain("Sealed words");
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
