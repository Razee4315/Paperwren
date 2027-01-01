import { describe, expect, it } from "vitest";
import { callable, writable } from "../reach";

describe("a number to call", () => {
	it("is its digits, however they are written", () => {
		for (const [written, number] of [
			["+92 300 1234567", "+923001234567"],
			["(020) 7946-0000", "02079460000"],
			["+44 (0)20 7946 0000", "+442079460000"],
			["030/123.45", "03012345"],
			["\u202a+49 30 12345\u202c", "+493012345"],
			["\u06f0\u06f3\u06f0\u06f0 \u0661\u0662\u0663", "0300123"],
		])
			expect(callable(written), written).toBe(number);
	});

	it("is never a code a dialler acts on, nor words", () => {
		for (const written of [
			"*#06#",
			"*2767*3855#",
			"+1 201 555 0123;ext=5",
			"0300 123 4567,,1#",
			"0800 FLOWERS",
			"12",
			"1".repeat(21),
			"300+12345",
			"",
		])
			expect(callable(written), written).toBeNull();
	});

	it("is not a fax", () => {
		expect(callable("0300 1234567", ["work", "fax"])).toBeNull();
		expect(callable("0300 1234567", ["fax", "voice"])).toBe("03001234567");
	});
});

describe("an address to write to", () => {
	it("is one plain address", () => {
		expect(writable(" aisha.khan+work@mail.example.com ")).toBe(
			"aisha.khan+work@mail.example.com",
		);
		expect(writable("mailto:a@example.com")).toBe("a@example.com");
	});

	it("carries no subject, copy or second address", () => {
		for (const written of [
			"a@example.com?bcc=b@example.com",
			"a@example.com,b@example.com",
			"a@example.com\nb@example.com",
			'"a b"@example.com',
			"a@example",
			"a@exa&mple.com",
		])
			expect(writable(written), written).toBeNull();
	});
});
