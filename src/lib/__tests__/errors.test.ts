import { describe, expect, it } from "vitest";
import {
	OpenError,
	chromeMajor,
	classifyError,
	engineFault,
	explainFailure,
	failureCopy,
	refusedNote,
} from "../errors";
import { ZipTooLarge } from "../safeZip";

describe("classifyError", () => {
	it.each([
		["Permission Denial: reading com.android.providers", "permission"],
		["java.lang.SecurityException: no grant", "permission"],
		["No such file or directory (os error 2)", "not_found"],
		["FileNotFoundException: /imports/x.pdf", "not_found"],
		["InvalidPDFException: Invalid PDF structure", "corrupt"],
		["something odd", "unreadable"],
	])("%s -> %s", (message, expected) => {
		expect(classifyError(new Error(message))).toBe(expected);
		expect(classifyError(message)).toBe(expected);
	});

	// The words each system uses, as the file system plugin passes them on.
	it.each([
		[
			"failed to open file at path: C:\\Users\\me\\Downloads\\notes.md with error: The system cannot find the file specified. (os error 2)",
			"not_found",
		],
		[
			"failed to open file at path: D:\\gone\\a.pdf with error: The system cannot find the path specified. (os error 3)",
			"not_found",
		],
		[
			"failed to open file at path: C:\\x.pdf with error: The process cannot access the file because it is being used by another process. (os error 32)",
			"busy",
		],
		[
			"failed to open file at path: C:\\x.pdf with error: The process cannot access the file because another process has locked a portion of the file. (os error 33)",
			"busy",
		],
		[
			"failed to open file at path: C:\\Windows\\x.pdf with error: Access is denied. (os error 5)",
			"permission",
		],
		[
			"failed to open file at path: /home/u/a.pdf with error: No such file or directory (os error 2)",
			"not_found",
		],
		[
			"failed to open file at path: /Users/u/a.pdf with error: Operation not permitted (os error 1)",
			"permission",
		],
		["java.io.FileNotFoundException: open failed: ENOENT", "not_found"],
		// A server, share or drive that does not answer: the file has not
		// been moved or deleted, whatever Windows' words say.
		[
			"failed to open file at path: \\\\nas\\a.pdf with error: The network path was not found. (os error 53)",
			"unreadable",
		],
		["The network name cannot be found. (os error 67)", "unreadable"],
		["The semaphore timeout period has expired. (os error 121)", "unreadable"],
		// A different error that merely starts with the same digit.
		["failed to read: (os error 23)", "unreadable"],
	])("%s -> %s", (message, expected) => {
		expect(classifyError(message)).toBe(expected);
	});

	it("goes by the kind the app's own commands send first", () => {
		expect(classifyError({ kind: "not_found", message: "gone" })).toBe(
			"not_found",
		);
		expect(classifyError({ kind: "corrupt", message: "x" })).toBe("corrupt");
		expect(classifyError({ kind: "io", message: "denied" })).toBe("permission");
		// A program, and a path nobody chose: choosing it again helps with
		// the second only.
		expect(classifyError({ kind: "unsupported", message: "x" })).toBe(
			"unsupported",
		);
		expect(
			classifyError({ kind: "path", message: "not a path on this computer" }),
		).toBe("permission");
	});

	it("keeps an explicit OpenError", () => {
		expect(classifyError(new OpenError("empty"))).toBe("empty");
	});

	it("tolerates non-errors", () => {
		expect(classifyError(undefined)).toBe("unreadable");
		expect(classifyError({ message: "enoent" })).toBe("not_found");
	});
});

describe("refusedNote", () => {
	const gone = (name: string) => ({ name, failure: "not_found" as const });
	const program = { name: "setup.exe", failure: "unsupported" as const };

	it("blames the drive only for a file that could not be read", () => {
		expect(refusedNote([gone("a.pdf")])).toContain("“a.pdf”");
		expect(refusedNote([gone("a.pdf")])).toContain("USB drive");
		expect(refusedNote([program])).toBe(
			"Paperwren can't open this kind of file",
		);
	});

	it("says both in one message, naming a few", () => {
		const note = refusedNote([...["a", "b", "c", "d"].map(gone), program]);
		expect(note).toContain("“a, b, c, …”");
		expect(note).not.toContain("setup.exe");
		expect(note).toMatch(/Paperwren can't open this kind of file$/);
	});
});

describe("failureCopy", () => {
	it("offers locate only where picking again can help", () => {
		expect(failureCopy("not_found", "a.pdf").action).toBe("locate");
		expect(failureCopy("permission", "a.pdf").action).toBe("locate");
		expect(failureCopy("corrupt", "a.pdf").action).toBeNull();
		expect(failureCopy("unsupported", "a.pdf").action).toBeNull();
	});
	it("asks to close a file another app holds, with nothing to locate", () => {
		const copy = failureCopy("busy", "a.pdf");
		expect(copy.title).toBe("File in use");
		expect(copy.action).toBeNull();
	});
	it("names the file", () => {
		expect(failureCopy("not_found", "Report.pdf").message).toContain(
			"Report.pdf",
		);
	});
	it("uses natural phrasing without a file name", () => {
		expect(failureCopy("permission", "").message).toBe(
			"Paperwren no longer has access to this file. Choose it again to restore access.",
		);
		expect(failureCopy("not_found", "").message).toBe(
			"This file has been moved, renamed or deleted. If you know where it is now, choose it there.",
		);
		expect(failureCopy("empty", "").message).toBe(
			"This file has nothing in it. Download it again, or ask whoever sent it to send it again.",
		);
	});
});

describe("an out-of-date WebView", () => {
	it("reads the Chromium version from the user agent", () => {
		expect(
			chromeMajor(
				"Mozilla/5.0 (Linux; Android 10; CDY-TN00; HMSCore 6.11) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/99.0.4844.88 HuaweiBrowser/14.0 Mobile Safari/537.36",
			),
		).toBe(99);
		expect(
			chromeMajor(
				"Mozilla/5.0 (Macintosh; Intel Mac OS X 14_0) AppleWebKit/605.1.15 (KHTML, like Gecko)",
			),
		).toBeNull();
	});

	it("blames the phone only when its engine is old", () => {
		const missing = new TypeError("Promise.withResolvers is not a function");
		expect(engineFault(missing, 99)).toBe(true);
		expect(engineFault(missing, 130)).toBe(false);
		expect(engineFault(missing, null)).toBe(false);
		expect(engineFault(new Error("Invalid PDF structure"), 99)).toBe(false);
		expect(engineFault({ message: "Uncaught SyntaxError: x" }, 99)).toBe(true);
	});

	it("keeps the file's own message on an up-to-date engine", () => {
		expect(explainFailure(new Error("bad xref"), "damaged")).toBe("damaged");
	});

	it("does not call a good file that is only too large damaged", () => {
		const large = new ZipTooLarge("unpacks to too much");
		expect(explainFailure(large, "damaged")).toContain("too large");
	});
});
