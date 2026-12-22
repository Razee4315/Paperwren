import { describe, expect, it } from "vitest";
import { sniffFormat } from "../sniff";
import { decodeText } from "../text";
import { guessEncoding } from "../textEncoding";

const bytes = (hex: string) =>
	new Uint8Array(hex.match(/../g)?.map((b) => Number.parseInt(b, 16)) ?? []);

/** [encoding, what it says, its bytes in that encoding]. */
const FILES: Array<[string, string, string]> = [
	[
		"windows-1251",
		"Привет, как дела? Это обычный текстовый файл.",
		"cff0e8e2e5f22c20eae0ea20e4e5ebe03f20ddf2ee20eee1fbf7edfbe920f2e5eaf1f2eee2fbe920f4e0e9eb2e",
	],
	[
		"windows-1251",
		"ОТЧЕТ ЗА МАРТ 2026: всего 12 позиций",
		"ced2d7c5d220c7c020ccc0d0d220323032363a20e2f1e5e3ee20313220efeee7e8f6e8e9",
	],
	[
		"windows-1251",
		"Привіт, це звичайний файл",
		"cff0e8e2b3f22c20f6e520e7e2e8f7e0e9ede8e920f4e0e9eb",
	],
	[
		"windows-1256",
		"مرحبا بالعالم، هذا ملف نصي عادي من البرنامج",
		"e3d1cdc8c720c8c7e1dac7e1e3a120e5d0c720e3e1dd20e4d5ed20dac7cfed20e3e420c7e1c8d1e4c7e3cc",
	],
	[
		"windows-1253",
		"Καλημέρα κόσμε, αυτό είναι ένα απλό αρχείο",
		"cae1ebe7ecddf1e120eafcf3ece52c20e1f5f4fc20e5dfede1e920ddede120e1f0ebfc20e1f1f7e5dfef",
	],
	[
		"windows-1255",
		"שלום עולם, זה קובץ טקסט רגיל",
		"f9ece5ed20f2e5eced2c20e6e420f7e5e1f520e8f7f1e820f8e2e9ec",
	],
	[
		"windows-1254",
		"Şu dosya Türkçe yazılmıştır, ağaç ve ışık",
		"de7520646f7379612054fc726be7652079617afd6c6dfdfe74fd722c2061f061e720766520fdfefd6b",
	],
	[
		"shift-jis",
		"これは普通のテキストファイルです。日本語",
		"82b182ea82cd958192ca82cc8365834c83588367837483408343838b82c582b7814293fa967b8cea",
	],
	[
		"shift-jis",
		"東京都の一覧,カタカナ",
		"938c8b9e937382cc88ea97972c834a835e834a8369",
	],
	[
		"euc-jp",
		"これは普通のテキストファイルです。日本語",
		"a4b3a4eca4cfc9e1c4cca4cea5c6a5ada5b9a5c8a5d5a5a1a5a4a5eba4c7a4b9a1a3c6fccbdcb8ec",
	],
	[
		"gb18030",
		"你好，这是一个普通的文本文件。",
		"c4e3bac3a3acd5e2cac7d2bbb8f6c6d5cda8b5c4cec4b1becec4bcfea1a3",
	],
	[
		"gb18030",
		"姓名,地址,电话\n张伟,北京,123",
		"d0d5c3fb2cb5d8d6b72cb5e7bbb00ad5c5ceb02cb1b1bea92c313233",
	],
	[
		"big5",
		"這是一個普通的文字檔案，請打開看看。",
		"b36fac4fa440add3b4b6b371aabaa4e5a672c0c9aed7a141bdd0a5b4b67dacddacdda143",
	],
	[
		"euc-kr",
		"안녕하세요, 이것은 일반 텍스트 파일입니다.",
		"bec8b3e7c7cfbcbcbfe42c20c0ccb0cdc0ba20c0cfb9dd20c5d8bdbac6ae20c6c4c0cfc0d4b4cfb4d92e",
	],
	[
		"windows-1252",
		"café crème, naïve été à Noël",
		"636166e9206372e86d652c206e61ef766520e974e920e0204e6feb6c",
	],
	[
		"windows-1252",
		"Größe über Straße, schön",
		"4772f6df6520fc6265722053747261df652c20736368f66e",
	],
	[
		"windows-1252",
		"señor niño ¿qué? año",
		"7365f16f72206e69f16f20bf7175e93f2061f16f",
	],
	[
		"windows-1252",
		"Þetta er íslenskur texti, það er gott",
		"de6574746120657220ed736c656e736b75722074657874692c20fe61f020657220676f7474",
	],
	[
		"windows-1252",
		"£5 – “quoted” … €3",
		"a3352096209371756f746564942085208033",
	],
	["windows-1252", "blåbær på øya", "626ce562e6722070e520f87961"],
];

describe("text in an older encoding", () => {
	it.each(FILES)("reads %s: %s", (encoding, text, hex) => {
		expect(guessEncoding(bytes(hex))).toBe(encoding);
		expect(decodeText(bytes(hex).buffer)).toBe(text);
	});

	it("keeps UTF-8 with one broken character", () => {
		const text = new TextEncoder().encode("Привет, мир, как дела");
		const cut = text.slice(0, -1);
		expect(decodeText(cut.buffer).startsWith("Привет, мир")).toBe(true);
	});

	it("reads UTF-16 without its mark, and opens it as text", () => {
		const le = new Uint8Array(
			[..."Name;Café\r\n"].flatMap((c) => [c.charCodeAt(0), 0]),
		);
		const be = new Uint8Array(
			[..."Name;Café\r\n"].flatMap((c) => [0, c.charCodeAt(0)]),
		);
		expect(decodeText(le.buffer)).toBe("Name;Café\r\n");
		expect(decodeText(be.buffer)).toBe("Name;Café\r\n");
		expect(sniffFormat(le.buffer, "a.txt")).toBe("txt");
		expect(sniffFormat(be.buffer, "a.csv")).toBe("csv");
	});

	it("still refuses data that only has zeros in it", () => {
		const numbers = new Uint8Array(200).map((_, i) => (i % 2 ? 0 : i % 9));
		expect(sniffFormat(numbers.buffer, "a.bin")).toBe("unknown");
		expect(sniffFormat(new Uint8Array(200).buffer, "a.bin")).toBe("unknown");
	});
});
