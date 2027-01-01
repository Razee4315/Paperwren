import { describe, expect, it } from "vitest";
import {
	decodePage,
	decodeWords,
	parseMail,
	parsePeople,
	parseSavedPage,
	parseValue,
	unflow,
} from "../mail";

const bytes = (text: string) => new TextEncoder().encode(text);
const b64 = (data: string | Uint8Array) =>
	Buffer.from(data as string).toString("base64");
const lines = (...all: string[]) => bytes(all.join("\r\n"));

describe("the headers of an email", () => {
	it("puts encoded words together, even when one is cut in two", () => {
		expect(decodeWords("=?utf-8?B?SW52b2ljZQ==?=")).toBe("Invoice");
		// The four bytes of one picture letter stand in two words.
		expect(
			decodeWords("=?UTF-8?B?aWNodCDw?= =?UTF-8?B?n5iA?= plain tail"),
		).toBe("icht 😀 plain tail");
		expect(decodeWords("=?iso-8859-1?Q?J=FCrgen_Gro=DF?= <x>")).toBe(
			"Jürgen Groß <x>",
		);
	});

	it("reads names and addresses, with commas and groups", () => {
		expect(
			parsePeople('"Khan, Anna (Acme)" <anna@example.com>, bob@example.com'),
		).toEqual([
			{ name: "Khan, Anna (Acme)", address: "anna@example.com" },
			{ name: "", address: "bob@example.com" },
		]);
		expect(parsePeople("undisclosed-recipients:;")).toEqual([]);
		expect(parsePeople("joe@example.org (Joe)")).toEqual([
			{ name: "Joe", address: "joe@example.org" },
		]);
	});

	it("puts a file's name together from its pieces", () => {
		expect(
			parseValue(
				"attachment; filename*0*=utf-8''Vertrag%20%C3%BCber%20; filename*1*=die%20Wohnung.pdf",
			),
		).toEqual({
			main: "attachment",
			params: { filename: "Vertrag über die Wohnung.pdf" },
		});
		expect(
			parseValue('application/pdf; name="=?utf-8?B?csOpc3Vtw6kucGRm?="').params
				.name,
		).toBe("résumé.pdf");
	});
});

describe("an email", () => {
	const PICTURE = Uint8Array.from([0x89, 0x50, 0x4e, 0x47, 1, 2, 3]);
	const mail = parseMail(
		lines(
			"From: Anna <anna@example.com>",
			"To: bob@example.com",
			"Subject: Rent",
			"Date: Tue, 03 Mar 2026 14:05:00 +0500",
			"MIME-Version: 1.0",
			'Content-Type: multipart/mixed; boundary="m"',
			"",
			"--m",
			"Content-Type: multipart/alternative; boundary=a",
			"",
			"--a",
			"Content-Type: text/plain; charset=utf-8",
			"",
			"plain words",
			"--a",
			"Content-Type: multipart/related; boundary=r",
			"",
			"--r",
			"Content-Type: text/html; charset=utf-8",
			"Content-Transfer-Encoding: quoted-printable",
			"",
			"<p>Zo=C3=AB, pay =",
			'now</p><img src=3D"cid:logo">',
			"--r",
			"Content-Type: image/png",
			"Content-ID: <logo>",
			"Content-Transfer-Encoding: base64",
			"",
			b64(PICTURE),
			"--r--",
			"--a--",
			"--m",
			"Content-Type: application/pdf; name=Lease.pdf",
			"Content-Disposition: attachment; filename=Lease.pdf",
			"Content-Transfer-Encoding: base64",
			"",
			b64("a lease"),
			"--m",
			"Content-Type: message/rfc822",
			"",
			"From: joe@example.com",
			"Subject: The boiler: done",
			"",
			"fixed",
			"--m--",
			"",
		),
	);

	it("takes the page over the plain words, and keeps both", () => {
		expect(mail.html).toBe('<p>Zoë, pay now</p><img src="cid:logo">');
		expect(mail.text).toBe("plain words");
		expect(mail.date?.toISOString()).toBe("2026-03-03T09:05:00.000Z");
		expect(mail.locked).toBe(false);
	});

	it("lists the files, but not a picture that is in the message", () => {
		expect(
			mail.files.map(({ name, type, size }) => [name, type, size]),
		).toEqual([
			["Lease.pdf", "application/pdf", 7],
			["The boiler done.eml", "message/rfc822", mail.files[1].size],
		]);
		expect(new TextDecoder().decode(mail.files[0].read())).toBe("a lease");
		expect(mail.picture("cid:logo")).toEqual({
			type: "image/png",
			bytes: PICTURE,
		});
		const inner = parseMail(mail.files[1].read());
		expect([inner.subject, inner.text]).toEqual(["The boiler: done", "fixed"]);
	});

	it("reads other alphabets by the encoding they name", () => {
		const head = (charset: string) =>
			`From: a@example.com\r\nContent-Type: text/plain; charset=${charset}\r\n\r\n`;
		const koi = Uint8Array.from([0xf0, 0xd2, 0xc9, 0xd7, 0xc5, 0xd4]);
		expect(
			parseMail(Uint8Array.from([...bytes(head("koi8-r")), ...koi])).text,
		).toBe("Привет");
		const arabic = Uint8Array.from([0xe3, 0xd1, 0xcd, 0xc8, 0xc7]);
		expect(
			parseMail(Uint8Array.from([...bytes(head("windows-1256")), ...arabic]))
				.text,
		).toBe("مرحبا");
	});

	it("shows what there is of one that was cut short", () => {
		const cut = parseMail(
			lines(
				"From: a@example.com",
				"Content-Type: multipart/mixed; boundary=b",
				"",
				"--b",
				"",
				"Hello",
				"--b10 is not a border",
				"--b",
				"Content-Type: application/pdf; name=a.pdf",
				"Content-Transfer-Encoding: base64",
				"",
				"aGVsbG8gd29y",
			),
		);
		expect(cut.text).toBe("Hello\n--b10 is not a border");
		expect(new TextDecoder().decode(cut.files[0].read())).toBe("hello wor");
	});

	it("says when one is encrypted", () => {
		expect(
			parseMail(
				lines(
					"From: a@example.com",
					"Content-Type: application/pkcs7-mime; smime-type=enveloped-data",
					"",
					"MIIB",
				),
			).locked,
		).toBe(true);
	});

	it("is not slow with headers made to be", () => {
		const start = performance.now();
		parseMail(
			lines(
				`From: ${"a@".repeat(100_000)}`,
				`To: ${"<".repeat(100_000)}`,
				`Subject: ${"=?q?q?".repeat(30_000)}`,
				"",
				"x",
			),
		);
		expect(performance.now() - start).toBeLessThan(10_000);
	});
});

it("joins lines a program broke, as deeply quoted as each other", () => {
	expect(unflow("one \ntwo\n> three \n> four\n>> five\n-- \nAnna")).toBe(
		"one two\n> three four\n>> five\n-- \nAnna",
	);
});

describe("a page saved in one file", () => {
	it("holds its pictures by their address", () => {
		const page = parseSavedPage(
			lines(
				"From: <Saved by Blink>",
				"MIME-Version: 1.0",
				"Content-Type: multipart/related; boundary=x",
				"",
				"--x",
				"Content-Type: text/html",
				"",
				"<p>Receipt</p>",
				"--x",
				"Content-Type: image/png",
				"Content-Location: https://example.com/a.png",
				"Content-Transfer-Encoding: base64",
				"",
				"iVBO",
				"--x--",
			),
		);
		expect(page?.html).toBe("<p>Receipt</p>");
		expect(page?.picture("https://example.com/a.png")?.bytes).toHaveLength(3);
		expect(page?.picture("https://example.com/b.png")).toBeUndefined();
	});

	it("goes by the encoding a page says it is in", () => {
		const page = Uint8Array.from([
			...bytes('<html><meta charset="windows-1251"><p>'),
			0xd7,
			0xe5,
			0xea,
		]);
		expect(decodePage(page)).toContain("Чек");
		expect(decodePage(bytes("<p>Zoë"))).toBe("<p>Zoë");
	});
});
