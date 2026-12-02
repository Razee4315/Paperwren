import { webcrypto } from "node:crypto";
import { readFileSync } from "node:fs";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import * as XLSX from "xlsx";
import { isEncryptedPackage, sniffFormat } from "../sniff";
import { decryptPackage } from "./crypto";

const read = (name: string) => new Uint8Array(readFileSync(`fixtures/${name}`));
const buffer = (b: Uint8Array) =>
	b.buffer.slice(b.byteOffset, b.byteOffset + b.byteLength) as ArrayBuffer;

function lookup(bytes: Uint8Array) {
	const cfb = XLSX.CFB.read(bytes, { type: "array" });
	return (name: string): Uint8Array | null => {
		const entry = XLSX.CFB.find(cfb, name);
		return entry?.content ? Uint8Array.from(entry.content as number[]) : null;
	};
}

describe("password-protected Office files", () => {
	const originalCrypto = Object.getOwnPropertyDescriptor(globalThis, "crypto");
	beforeAll(() => {
		// jsdom has no WebCrypto of its own; browsers and workers do.
		if (!globalThis.crypto?.subtle) {
			Object.defineProperty(globalThis, "crypto", {
				value: webcrypto,
				configurable: true,
			});
		}
	});
	afterAll(() => {
		if (originalCrypto) {
			Object.defineProperty(globalThis, "crypto", originalCrypto);
		}
	});

	const cases: Array<[string, string, string]> = [
		["agile (Office 2010+)", "locked-agile.xlsx", "sample.xlsx"],
		["standard (Office 2007)", "locked-standard.docx", "sample.docx"],
	];

	it.each(cases)("%s: is recognised as protected", (_, locked, plain) => {
		const bytes = read(`viewer-regressions/${locked}`);
		expect(isEncryptedPackage(buffer(bytes))).toBe(true);
		// Until it is unlocked, nothing says what it is.
		expect(sniffFormat(buffer(bytes))).toBe("unknown");
		expect(isEncryptedPackage(buffer(read(plain)))).toBe(false);
	});

	it.each(cases)(
		"%s: the right password gives back the original file, byte for byte",
		async (_, locked, plain) => {
			const out = await decryptPackage(
				lookup(read(`viewer-regressions/${locked}`)),
				"wren",
			);
			const original = read(plain);
			expect(out.length).toBe(original.length);
			expect(Buffer.from(out).equals(Buffer.from(original))).toBe(true);
			expect(sniffFormat(buffer(Uint8Array.from(out)))).toBe(
				plain.endsWith("xlsx") ? "xlsx" : "docx",
			);
		},
		60_000,
	);

	// Each try derives a key from the password (100 000 rounds of
	// SHA-512): run one wrong password per test with generous timeout so
	// parallel CI runs do not flake.
	it.each(cases)(
		"%s: a wrong password is refused",
		async (_, locked) => {
			const streams = lookup(read(`viewer-regressions/${locked}`));
			await expect(decryptPackage(streams, "Wren")).rejects.toThrow("password");
		},
		60_000,
	);

	it.each(cases)(
		"%s: an empty password is refused",
		async (_, locked) => {
			const streams = lookup(read(`viewer-regressions/${locked}`));
			await expect(decryptPackage(streams, "")).rejects.toThrow("password");
		},
		60_000,
	);

	it("rejects out-of-range agile parameters and truncated standard headers", async () => {
		const agileInfo = (attrs: string) => {
			const xml = new TextEncoder().encode(
				`<encryption><keyData saltValue="AAAAAAAAAAAAAAAAAAAAAA==" cipherAlgorithm="AES" cipherChaining="ChainingModeCBC" hashAlgorithm="SHA512" blockSize="16" keyBits="256" hashSize="64"/><keyEncryptors><keyEncryptor><encryptedKey saltValue="AAAAAAAAAAAAAAAAAAAAAA==" cipherAlgorithm="AES" cipherChaining="ChainingModeCBC" hashAlgorithm="SHA512" ${attrs}/></keyEncryptor></keyEncryptors></encryption>`,
			);
			const info = new Uint8Array(8 + xml.length);
			info.set([4, 0, 4, 0, 0, 0, 0, 0]);
			info.set(xml, 8);
			return (name: string) =>
				name === "EncryptionInfo" ? info : new Uint8Array(32);
		};
		await expect(
			decryptPackage(
				agileInfo('blockSize="32" keyBits="256" hashSize="64" spinCount="100"'),
				"x",
			),
		).rejects.toThrow("corrupt: block size");
		await expect(
			decryptPackage(
				agileInfo('blockSize="16" keyBits="512" hashSize="64" spinCount="100"'),
				"x",
			),
		).rejects.toThrow("corrupt: key bits");
		await expect(
			decryptPackage(
				agileInfo('blockSize="16" keyBits="256" hashSize="12" spinCount="100"'),
				"x",
			),
		).rejects.toThrow("corrupt: hash size");
		await expect(
			decryptPackage(
				agileInfo(
					'blockSize="16" keyBits="256" hashSize="64" spinCount="1000001"',
				),
				"x",
			),
		).rejects.toThrow("corrupt: spin count");

		// Truncated standard header (version 3.2, claims headerSize 1000).
		const stdInfo = new Uint8Array(16);
		const view = new DataView(stdInfo.buffer);
		view.setUint16(0, 3, true);
		view.setUint16(2, 2, true);
		view.setUint32(8, 1000, true);
		await expect(
			decryptPackage(
				(name) => (name === "EncryptionInfo" ? stdInfo : new Uint8Array(32)),
				"x",
			),
		).rejects.toThrow("corrupt: header size");
	});

	it("says so when the scheme is one it does not read", async () => {
		// Extensible encryption: version 4.3.
		const info = Uint8Array.of(4, 0, 3, 0, 0, 0, 0, 0, 0, 0);
		const streams = (name: string) =>
			name === "EncryptionInfo" ? info : new Uint8Array(32);
		await expect(decryptPackage(streams, "wren")).rejects.toThrow(
			"unsupported encryption",
		);
	});

	it("ordinary OLE files are not mistaken for protected ones", () => {
		for (const name of ["sample.doc", "sample.xls", "sample.ppt"])
			expect(isEncryptedPackage(buffer(read(name)))).toBe(false);
	});
});
