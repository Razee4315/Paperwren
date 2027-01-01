import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import {
	HANDED_ON_EXTENSIONS,
	mayHandOn,
	otherKind,
	otherKindOf,
} from "../fileKinds";
import { KEPT_EXTENSIONS, PICKER_EXTENSIONS } from "../formats";

const ascii = (text: string) =>
	Uint8Array.from(text, (c) => c.charCodeAt(0) & 255);

describe("a file Paperwren does not open", () => {
	it("is known by its bytes before its name", () => {
		expect(otherKindOf("film", ascii("\0\0\0\x18ftypmp42"))).toBe("video");
		expect(otherKindOf("talk", ascii("\0\0\0\x18ftypM4A "))).toBe("sound");
		// A program with a harmless name is still a program.
		expect(otherKindOf("invoice.mp4", ascii("MZ\x90\0"))).toBe("program");
		expect(otherKindOf("papers", ascii("\x1f\x8b\x08\0"))).toBe("archive");
		expect(otherKindOf("plan.dwg", ascii("\0\0"))).toBe("drawing");
		expect(otherKindOf("strange.zzz", ascii("\0\x01"))).toBeUndefined();
	});

	it("that is still on its way says so, whatever it will be", () => {
		expect(otherKindOf("film.mp4.crdownload", ascii("\0\0\0\x18ftyp"))).toBe(
			"partial",
		);
	});

	it("is none of the types that are opened", () => {
		for (const ext of PICKER_EXTENSIONS)
			expect(otherKind(`a.${ext}`)).toBeUndefined();
	});

	it("goes to another app, but never a program or what holds one", () => {
		expect(mayHandOn("film.mp4", "video", true)).toBe(true);
		// A computer goes by the name alone, and so must the offer.
		expect(mayHandOn("film", "video", true)).toBe(false);
		expect(mayHandOn("film", "video", false)).toBe(true);
		for (const computer of [true, false]) {
			expect(mayHandOn("setup.exe", "program", computer)).toBe(false);
			expect(mayHandOn("disk.iso", "disk", computer)).toBe(false);
		}
		expect(mayHandOn("strange.zzz", undefined, true)).toBe(false);
	});

	it("is on the same lists as in the desktop's own code", () => {
		const source = readFileSync("src-tauri/src/open.rs", "utf-8");
		const list = (name: string) =>
			[
				...(new RegExp(`${name}: &\\[&str\\] = &\\[([^\\]]*)\\]`)
					.exec(source)?.[1]
					.matchAll(/"([a-z0-9]+)"/g) ?? []),
			].map((m) => m[1]);
		expect(list("HANDED_ON_ONLY").sort()).toEqual(
			[...HANDED_ON_EXTENSIONS].sort(),
		);
		expect(list("NOT_HANDED_OFF").sort()).toEqual([...KEPT_EXTENSIONS].sort());
	});
});
