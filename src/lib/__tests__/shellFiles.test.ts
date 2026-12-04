import { describe, expect, it, vi } from "vitest";
import { classifyError } from "../errors";
import { asBytes, refusedByShell, shellFirst } from "../shellFiles";

/** An error as the app's commands send it (src-tauri/src/error.rs). */
const shellError = (kind: string, message: string) => ({ kind, message });

describe("shellFirst (#107)", () => {
	it("takes the app's answer and never asks the fs plugin", async () => {
		const plugin = vi.fn(async () => "plugin");
		await expect(shellFirst(async () => "shell", plugin)).resolves.toBe(
			"shell",
		);
		expect(plugin).not.toHaveBeenCalled();
	});

	it("asks the fs plugin where the app refuses the path by its rules", async () => {
		// A type the app does not open, or on Windows a network share.
		const plugin = vi.fn(async () => "plugin");
		await expect(
			shellFirst(async () => {
				throw shellError("path", "not a path on this computer");
			}, plugin),
		).resolves.toBe("plugin");
		expect(plugin).toHaveBeenCalledOnce();
	});

	it("reports the plugin's failure when it refuses too", async () => {
		await expect(
			shellFirst(
				async () => {
					throw shellError("path", "not a document type");
				},
				async () => {
					throw "forbidden path: /home/me/.cache/x.bin";
				},
			),
		).rejects.toBe("forbidden path: /home/me/.cache/x.bin");
	});

	it.each([
		[shellError("not_found", "no such file"), "not_found"],
		[shellError("io", "Permission denied (os error 13)"), "permission"],
		[shellError("io", "file too large"), "unreadable"],
		[
			shellError(
				"io",
				"The process cannot access the file because it is being used by another process. (os error 32)",
			),
			"busy",
		],
	])("keeps a real failure as the answer: %o", async (err, failure) => {
		const plugin = vi.fn(async () => "plugin");
		const caught = await shellFirst(async () => {
			throw err;
		}, plugin).catch((e: unknown) => e);
		expect(caught).toBe(err);
		expect(plugin).not.toHaveBeenCalled();
		// What the reader is then told (errors.ts).
		expect(classifyError(caught)).toBe(failure);
	});
});

describe("refusedByShell", () => {
	it("is true only for the app's own path refusal", () => {
		expect(refusedByShell(shellError("path", "x"))).toBe(true);
		expect(refusedByShell(shellError("not_found", "x"))).toBe(false);
		expect(refusedByShell("path")).toBe(false);
		expect(refusedByShell(new Error("path"))).toBe(false);
		expect(refusedByShell(null)).toBe(false);
		expect(refusedByShell(undefined)).toBe(false);
	});
});

describe("asBytes", () => {
	it("keeps raw bytes without a copy and turns a JSON list into bytes", () => {
		const buffer = new Uint8Array([1, 2, 3]).buffer;
		const view = asBytes(buffer);
		expect(view.buffer).toBe(buffer);
		expect(Array.from(view)).toEqual([1, 2, 3]);
		const bytes = new Uint8Array([4, 5]);
		expect(asBytes(bytes)).toBe(bytes);
		expect(Array.from(asBytes([6, 7, 255]))).toEqual([6, 7, 255]);
	});
});
