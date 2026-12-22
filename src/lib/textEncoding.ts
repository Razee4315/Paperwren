/**
 * Which encoding an older text file is in, when it does not say.
 *
 * A file that is not UTF-8 was read as Windows-1252, which is right for
 * Western Europe and makes nonsense of a Russian, Arabic, Japanese,
 * Chinese or Korean one ("Ïðèâåò"). Each of those leaves clear traces
 * in its bytes. Only a clear trace is followed: anything else is still
 * read as Windows-1252, and the reader can pick an encoding by hand.
 */

/** Enough text to tell by; the rest of the file is not looked at. */
const SAMPLE = 64 * 1024;

/** The letters used most in a language, by the encoding they come in. */
const LETTERS: Array<[encoding: string, most: string]> = [
	["windows-1251", "оеаинтсрвлі"],
	["windows-1256", "اليمونرتبةع"],
	["windows-1253", "αοιετσνηυρς"],
	["windows-1255", "יוהלארתשמב"],
];

/** The letters Turkish has in Windows-1254, in either case (ç ğ ı ö ş ü
 * â î û), and those of them Windows-1252 reads as other ones (ğ ı ş). */
const TURKISH = new Set([
	0xc7, 0xd0, 0xd6, 0xdc, 0xdd, 0xde, 0xe7, 0xf0, 0xf6, 0xfc, 0xfd, 0xfe, 0xe2,
	0xee, 0xfb,
]);
const TURKISH_ONLY = new Set([0xd0, 0xdd, 0xde, 0xf0, 0xfd, 0xfe]);

const share = (text: string, test: RegExp) =>
	text.length ? (text.match(test)?.length ?? 0) / text.length : 0;

/** The sample's characters beyond ASCII, or null if it is not in this
 * encoding. (The sample may end in the middle of a character.) */
function strict(encoding: string, sample: Uint8Array): string | null {
	try {
		return new TextDecoder(encoding, { fatal: true })
			.decode(sample, { stream: true })
			.replace(/\p{ASCII}/gu, "");
	} catch {
		return null;
	}
}

/** UTF-16 without the mark that says so (Notepad's "Unicode", exports of
 * Windows tools): every other byte of Western text is zero. */
export function utf16WithoutMark(
	bytes: Uint8Array,
): "utf-16le" | "utf-16be" | null {
	const units = Math.min(bytes.length, 2048) >> 1;
	if (units < 4) return null;
	let little = 0;
	let big = 0;
	let control = 0;
	for (let i = 0; i < units * 2; i += 2) {
		const [a, b] = [bytes[i], bytes[i + 1]];
		if (b === 0) little++;
		if (a === 0) big++;
		// Small numbers in pairs of bytes are data, not text.
		const low = a === 0 ? b : b === 0 ? a : 32;
		if (low < 9 || (low > 13 && low < 32)) control++;
	}
	if (control / units > 0.02) return null;
	if (little / units > 0.4 && big / units < 0.02) return "utf-16le";
	if (big / units > 0.4 && little / units < 0.02) return "utf-16be";
	return null;
}

/** The encoding of text that is not (all) UTF-8. */
export function guessEncoding(bytes: Uint8Array): string {
	const first = bytes.findIndex((b) => b >= 0x80);
	if (first < 0) return "utf-8";
	const sample = bytes.subarray(first, first + SAMPLE);

	// UTF-8 with a character cut or broken somewhere is still UTF-8.
	const loose = new TextDecoder()
		.decode(sample, { stream: true })
		.replace(/\p{ASCII}/gu, "");
	const broken = loose.split("\uFFFD").length - 1;
	const whole = loose.length - broken;
	if (whole >= 4 && broken * 10 <= whole) return "utf-8";

	// In Western text a letter with an accent stands among plain ones. In
	// other scripts these letters stand together.
	let beyond = 0;
	let letters = 0;
	let together = 0;
	let turkish = 0;
	let turkishOnly = 0;
	for (let i = 0; i < sample.length; i++) {
		if (sample[i] < 0x80) continue;
		beyond++;
		if (sample[i] < 0xc0) continue;
		letters++;
		if (sample[i - 1] >= 0x80 || sample[i + 1] >= 0x80) together++;
		if (TURKISH.has(sample[i])) turkish++;
		if (TURKISH_ONLY.has(sample[i])) turkishOnly++;
	}
	if (letters >= 4 && together / letters > 0.8) {
		let best = "";
		let most = 0.45;
		for (const [encoding, common] of LETTERS) {
			const text = new TextDecoder(encoding).decode(sample).toLowerCase();
			// Out of everything beyond ASCII, not only what came out as a
			// letter: Japanese read as Hebrew has few letters, all common.
			const found =
				(text.match(new RegExp(`[${common}]`, "g"))?.length ?? 0) / beyond;
			if (found > most) [best, most] = [encoding, found];
		}
		if (best) return best;
	}

	for (const encoding of ["shift-jis", "euc-jp"]) {
		const text = strict(encoding, sample);
		if (
			text &&
			text.length >= 2 &&
			share(text, /[\u3040-\u30ff]/g) > 0.15 &&
			// (Half-width kana is what other encodings look like in this one.)
			share(text, /[\uff61-\uff9f]/g) < 0.1
		)
			return encoding;
	}
	const korean = strict("euc-kr", sample);
	if (
		korean &&
		korean.length >= 2 &&
		share(korean, /[\uac00-\ud7a3]/g) > 0.8 &&
		share(korean, /[\u4e00-\u9fff]/g) < 0.05
	)
		return "euc-kr";

	// Chinese: which half of the table the pairs are in, and whether their
	// second bytes are plain characters, as in Big5 a good part is.
	let pairs = 0;
	let gbCommon = 0;
	let bigCommon = 0;
	let lowSecond = 0;
	for (let i = 0; i < sample.length - 1; i++) {
		if (sample[i] < 0x80) continue;
		const [a, b] = [sample[i], sample[++i]];
		// Punctuation has rows of its own in both.
		if (a >= 0xa1 && a <= 0xa3) continue;
		pairs++;
		if (a >= 0xb0 && a <= 0xd7 && b >= 0xa1) gbCommon++;
		if (a >= 0xa4 && a <= 0xc6) bigCommon++;
		if (b < 0x80) lowSecond++;
	}
	if (pairs >= 2) {
		if (
			lowSecond / pairs > 0.15 &&
			bigCommon / pairs > 0.8 &&
			strict("big5", sample) !== null
		)
			return "big5";
		if (gbCommon / pairs > 0.7 && strict("gb18030", sample) !== null)
			return "gb18030";
	}

	if (turkishOnly >= 2 && turkish === letters) return "windows-1254";
	return "windows-1252";
}
