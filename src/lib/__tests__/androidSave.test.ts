// @vitest-environment jsdom
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { backend } from "../backend";
import {
	INCOMPLETE_COPY_NOTE,
	holdOpen,
	onSaveRefused,
	openDocuments,
} from "../openFiles";

vi.mock("../env", async (original) => ({
	...(await original<typeof import("../env")>()),
	isTauri: true,
	isDesktop: false,
}));

const copy = {
	kind: "managed",
	path: "/imports/a/page.pdf",
	origin: "content://docs/document/a%0Ab",
} as const;
const source = {
	kind: "uri",
	uri: "content://docs/tree/root/document/page",
} as const;

beforeEach(() => {
	window.__paperwrenAndroid = {
		displayName: () => "page.pdf",
		contentSize: () => 0,
		importPicked: () => false,
	};
});

afterEach(() => {
	holdOpen("android-save", []);
	onSaveRefused(() => {});
	window.__paperwrenAndroid = undefined;
	window.__paperwrenAndroidExtras = undefined;
	window.__paperwrenSaved = undefined;
});

it("protects closed sources and documents opened during Android staging", async () => {
	const finish = vi.fn(
		(token: string, _name: string, _mime: string, open: string) => {
			expect(JSON.parse(open)).toEqual([source.uri, copy.origin]);
			window.__paperwrenSaved?.(token, "cancel");
			return true;
		},
	);
	window.__paperwrenAndroidExtras = {
		saveBegin: () => true,
		saveChunk: () => {
			holdOpen("android-save", [copy]);
			return true;
		},
		saveFinish: finish,
	} as unknown as Window["__paperwrenAndroidExtras"];
	const result = await backend.saveFile(
		"copy.pdf",
		new Uint8Array([1]),
		"application/pdf",
		[source],
	);
	expect(result).toBeNull();
	expect(finish).toHaveBeenCalledOnce();
	expect(openDocuments()).toEqual([copy.origin]);
});

it("never retries without the protection list when the Android bridge fails", async () => {
	const abort = vi.fn();
	const finish = vi.fn(() => {
		throw new Error("bridge interrupted");
	});
	window.__paperwrenAndroidExtras = {
		saveBegin: () => true,
		saveChunk: () => true,
		saveAbort: abort,
		saveFinish: finish,
	} as unknown as Window["__paperwrenAndroidExtras"];
	await expect(
		backend.saveFile("copy.pdf", new Uint8Array([1]), "application/pdf", [
			source,
		]),
	).rejects.toThrow();
	expect(finish).toHaveBeenCalledOnce();
	expect(abort).toHaveBeenCalledOnce();
	expect(openDocuments()).toEqual([]);
});

it("says a file was left incomplete, and never that a copy was saved", async () => {
	const said: string[] = [];
	onSaveRefused((note) => said.push(note));
	const answers = ["incomplete", null];
	const abort = vi.fn();
	window.__paperwrenAndroidExtras = {
		saveBegin: () => true,
		saveChunk: () => true,
		saveAbort: abort,
		saveFinish: (token: string) => {
			window.__paperwrenSaved?.(token, answers.shift());
			return true;
		},
	} as unknown as Window["__paperwrenAndroidExtras"];
	const save = () =>
		backend.saveFile("copy.pdf", new Uint8Array([1]), "application/pdf");
	// As after a cancel: the work stays open, with the note over it.
	await expect(save()).resolves.toBeNull();
	expect(said).toEqual([INCOMPLETE_COPY_NOTE]);
	// Nothing was left behind: each tool gives its own advice.
	await expect(save()).rejects.toThrow();
	expect(said).toHaveLength(1);
});
