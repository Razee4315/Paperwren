import { describe, expect, it } from "vitest";
import { CFB } from "xlsx";
import { readCfb } from "../cfb";
import { parseMail } from "../mail";
import { parseOutlook } from "../outlook";
import { rtfToHtml, unpackRtf } from "../outlookRtf";
import { sniffFormat } from "../sniff";

const wide = (text: string) => Buffer.from(text, "utf16le");
const hex = (n: number) => n.toString(16).toUpperCase().padStart(4, "0");
const SENT = new Date("2026-03-03T09:05:00Z");

type Fixed = [id: number, type: number, value: number | Date];

/** One folder of a message, as Outlook lays it out ([MS-OXMSG]). */
function write(
	cfb: unknown,
	path: string,
	head: number,
	text: Record<number, string>,
	fixed: Fixed[] = [],
	binary: Record<number, Uint8Array> = {},
) {
	const add = (name: string, data: Uint8Array) =>
		CFB.utils.cfb_add(cfb as never, `${path}__${name}`, Buffer.from(data));
	for (const [id, value] of Object.entries(text))
		add(`substg1.0_${hex(Number(id))}001F`, wide(value));
	for (const [id, value] of Object.entries(binary))
		add(`substg1.0_${hex(Number(id))}0102`, value);
	const props = Buffer.alloc(head + fixed.length * 16);
	fixed.forEach(([id, type, value], i) => {
		const at = head + i * 16;
		props.writeUInt16LE(type, at);
		props.writeUInt16LE(id, at + 2);
		if (value instanceof Date)
			props.writeBigUInt64LE(
				BigInt(value.getTime() + 11_644_473_600_000) * 10_000n,
				at + 8,
			);
		else props.writeUInt32LE(value, at + 8);
	});
	add("properties_version1.0", props);
}

function message(): Uint8Array {
	const cfb = CFB.utils.cfb_new();
	write(
		cfb,
		"/",
		32,
		{
			55: "Lease for Zoë",
			3098: "Anna Khan",
			3103: "/O=ACME/CN=ANNA",
			23809: "anna@example.com",
			4096: "Plain words\r\n",
		},
		[
			[0x0039, 0x40, SENT],
			[0x3fde, 3, 65001],
		],
		{ 4115: Buffer.from('<p>Dear Zoë</p><img src="cid:logo">') },
	);
	write(
		cfb,
		"/__recip_version1.0_#00000000/",
		8,
		{ 12289: "Zoë", 14846: "zoe@example.com" },
		[[0x0c15, 3, 1]],
	);
	write(
		cfb,
		"/__recip_version1.0_#00000001/",
		8,
		{ 12289: "Bob", 12291: "bob@example.com" },
		[[0x0c15, 3, 2]],
	);
	write(
		cfb,
		"/__attach_version1.0_#00000000/",
		8,
		{ 14087: "Lease.pdf", 14094: "application/pdf" },
		[],
		// Longer than the smallest sectors hold.
		{ 14081: new Uint8Array(6000).fill(7) },
	);
	write(
		cfb,
		"/__attach_version1.0_#00000001/",
		8,
		{ 14087: "image001.png", 14098: "logo", 14094: "image/png" },
		[],
		{ 14081: Uint8Array.from([1, 2, 3]) },
	);
	const inner = "/__attach_version1.0_#00000002/";
	write(cfb, inner, 8, { 12289: "Boiler" });
	write(cfb, `${inner}__substg1.0_3701000D/`, 24, {
		55: "Re: the boiler — répair",
		3098: "Joe",
		3103: "joe@example.com",
		4096: "Fixed.",
	});
	return new Uint8Array(CFB.write(cfb, { type: "buffer" }) as Uint8Array);
}

describe("an Outlook message", () => {
	const bytes = message();
	const mail = parseOutlook(bytes);

	it("is known by what lies at its top", () => {
		expect(sniffFormat(bytes.slice().buffer, "")).toBe("msg");
		// A letter that only has a message placed in it is still a letter.
		const cfb = CFB.utils.cfb_new();
		CFB.utils.cfb_add(cfb, "/WordDocument", Buffer.alloc(100));
		write(cfb, "/ObjectPool/_1/", 32, { 55: "x" });
		const letter = new Uint8Array(
			CFB.write(cfb, { type: "buffer" }) as Uint8Array,
		);
		expect(sniffFormat(letter.slice().buffer, "")).toBe("doc");
	});

	it("says who, when and what", () => {
		expect(mail).toMatchObject({
			subject: "Lease for Zoë",
			from: [{ name: "Anna Khan", address: "anna@example.com" }],
			to: [{ name: "Zoë", address: "zoe@example.com" }],
			cc: [{ name: "Bob", address: "bob@example.com" }],
			date: SENT,
			html: '<p>Dear Zoë</p><img src="cid:logo">',
			text: "Plain words",
		});
	});

	it("lists its files, and gives a message inside as an email", () => {
		expect(mail?.files.map((f) => f.name)).toEqual([
			"Lease.pdf",
			"Re the boiler — répair.eml",
		]);
		expect(mail?.files[0].read()).toEqual(new Uint8Array(6000).fill(7));
		expect(mail?.picture("cid:logo")?.bytes).toEqual(
			Uint8Array.from([1, 2, 3]),
		);
		const inner = parseMail(mail?.files[1].read() as Uint8Array);
		expect(inner.subject).toBe("Re: the boiler — répair");
		expect(inner.from).toEqual([{ name: "Joe", address: "joe@example.com" }]);
		expect(inner.text).toBe("Fixed.");
	});

	it("is refused when it is cut short, not shown as nothing", () => {
		expect(readCfb(bytes.slice(0, 1000))).toBeNull();
		expect(parseOutlook(new Uint8Array(4096))).toBeNull();
	});
});

describe("a message kept as RTF", () => {
	it("is unpacked, with the places it points back to", () => {
		// The example of [MS-OXRTFCP] 3.1.
		const packed = Uint8Array.from(
			"2d0000002b0000004c5a4675f1c5c7a703000a007263706731323542320af32068656c090020627705b06c647d0a800fa0"
				.replace(/\s/g, "")
				.match(/../g) ?? [],
			(h) => Number.parseInt(h, 16),
		);
		expect(unpackRtf(packed)).toBe(
			"{\\rtf1\\ansi\\ansicpg1252\\pard hello world}\r\n",
		);
	});

	it("gives back the page that is inside it", () => {
		expect(
			rtfToHtml(
				"{\\rtf1\\ansi\\ansicpg1252\\fromhtml1 {\\fonttbl{\\f0 Arial;}{\\f4\\fcharset204 Arial;}}\\uc1 {\\*\\htmltag19 <html>}{\\*\\htmltag64 <p>}\\htmlrtf {\\htmlrtf0 Ol\\'e1 Jo\\u227?o\\htmlrtf\\par}\\htmlrtf0{\\*\\htmltag72 </p>}{\\f4 \\'cf\\'f0}{\\*\\mhtmltag84 <img>}{\\*\\htmltag27 </html>}}",
			),
		).toBe("<html><p>Olá João</p>Пр</html>");
		expect(rtfToHtml("{\\rtf1\\ansi plain}")).toBeNull();
	});
});
