// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

// How the page asks a computer's shell for files, and what it is told.

type Filter = { name: string; extensions: string[] };
type Pick = { multiple: boolean; folder: boolean; filters: Filter[] };
const asked: Pick[] = [];
const answers: Record<string, unknown> = {};
const sent: string[] = [];
vi.mock("@tauri-apps/api/core", () => ({
	invoke: vi.fn(
		async (
			command: string,
			args?: { pick?: Pick },
			options?: { headers: Record<string, string> },
		) => {
			// The backend publishes its open paths on startup, even before
			// the first read. Only a lease can arrive outside the picker.
			if (command === "save_as" && options?.headers["x-lease-only"] === "1")
				return;
			sent.push(command);
			if (args?.pick) asked.push(args.pick);
			const answer = answers[command];
			if (answer instanceof Function) return answer();
			return answer ?? null;
		},
	),
}));
vi.mock("@tauri-apps/api/webviewWindow", () => ({
	getCurrentWebviewWindow: () => ({ listen: async () => () => {} }),
}));

async function desktop(agent?: string) {
	vi.resetModules();
	(window as { __TAURI_INTERNALS__?: unknown }).__TAURI_INTERNALS__ = {};
	if (agent) vi.spyOn(navigator, "userAgent", "get").mockReturnValue(agent);
	return (await import("../backend")).backend;
}

beforeEach(() => {
	asked.length = 0;
	sent.length = 0;
	for (const key of Object.keys(answers)) delete answers[key];
	answers.pick_files = [];
});

afterEach(() => {
	vi.restoreAllMocks();
	Reflect.deleteProperty(window, "__TAURI_INTERNALS__");
});

describe("Open file on a computer", () => {
	it("offers the known types, and every file", async () => {
		const backend = await desktop();
		expect(await backend.pickFile()).toBeNull();
		expect(await backend.pickFiles()).toEqual([]);
		expect(asked.map((pick) => pick.multiple)).toEqual([false, true]);
		for (const { filters } of asked) {
			expect(filters.map((f) => f.name)).toEqual(["Documents", "All files"]);
			expect(filters[0].extensions).toContain("jfif");
			expect(filters[1].extensions).toEqual(["*"]);
		}
	});

	it("gives a Mac no filter, which has no list to choose one from", async () => {
		const backend = await desktop("Mozilla/5.0 (Macintosh; Intel Mac OS X)");
		await backend.pickFile();
		expect(asked[0].filters).toEqual([]);
	});

	it("opens what was picked, where it is", async () => {
		answers.pick_files = ["C:\\Mail\\letter.dat"];
		answers.document_info = { size: 7, modified: null };
		const backend = await desktop();
		expect(await backend.pickFile()).toMatchObject({
			name: "letter.dat",
			size: 7,
			reopen: { kind: "path", path: "C:\\Mail\\letter.dat" },
		});
	});

	it("asks for a folder the same way", async () => {
		answers.pick_files = ["C:\\Docs\\Tax"];
		const backend = await desktop();
		expect(await backend.pickFolder()).toMatchObject({ name: "Tax" });
		expect(asked[0]).toMatchObject({ folder: true, multiple: false });
	});

	it("still asks for a picture where one is wanted", async () => {
		const backend = await desktop();
		await backend.pickFile({ pictures: true });
		expect(asked[0].filters.map((f) => f.name)).toEqual(["Pictures"]);
	});
});

describe("files the system asks the app to open", () => {
	it("says which cannot be opened, and why", async () => {
		answers.launch_files = {
			files: [],
			refused: [
				{ path: "C:\\Mail\\setup.exe", kind: "unsupported" },
				{ path: "E:\\gone.pdf", kind: "not_found" },
			],
		};
		const backend = await desktop();
		const refused = await new Promise((resolve) => {
			backend.onOpenFiles(() => {}, resolve);
		});
		expect(refused).toEqual([
			{ name: "setup.exe", failure: "unsupported" },
			{ name: "gone.pdf", failure: "not_found" },
		]);
	});
});

describe("a folder on a computer", () => {
	const folder = {
		id: "C:\\Docs",
		name: "Docs",
		source: { kind: "path" as const, path: "C:\\Docs" },
	};
	const found = {
		path: "C:\\Docs\\a.pdf",
		name: "a.pdf",
		folder: "",
		size: 1,
		modified: 5,
	};

	it("tells a limit from a folder that could not be read", async () => {
		const backend = await desktop();
		const list = (files: unknown[], partial: boolean, limited: boolean) => {
			answers.list_folder = { files, partial, limited };
			return backend.listFolder(folder);
		};
		expect(await list([found], false, true)).toMatchObject({
			status: "ready",
			limited: true,
		});
		const whole = await list([found], false, false);
		expect(whole.status).toBe("ready");
		expect(whole).not.toHaveProperty("limited");
		const unread = await list([found], true, false);
		expect(unread.status).toBe("partial");
		expect(unread).not.toHaveProperty("limited");
		expect((await list([], false, false)).status).toBe("empty");
		expect((await list([], false, true)).status).toBe("partial");
	});
});

describe("reading a file on a computer", () => {
	it("asks the app's own command and nothing else", async () => {
		// The fs plugin would read any path the page names, and a path can
		// name a server that Windows then signs in to.
		answers.read_document = () => {
			throw { kind: "path", message: "not a path on this computer" };
		};
		const backend = await desktop();
		sent.length = 0;
		await expect(
			backend.read({ kind: "path", path: "\\\\server\\share\\a.pdf" }),
		).rejects.toMatchObject({ failure: "permission" });
		expect(sent).toEqual(["read_document"]);
	});
});
