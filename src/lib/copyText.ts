/**
 * A PDF's words as a person types them. Its fonts often join letters
 * ("ﬁ", "ﬃ") or name them by their shape in the word (Arabic), and a
 * broken one leaves null characters: copied so, "finance" is not found
 * again in the text it was pasted into.
 */

/** Joined letters and letter shapes: the characters pdf.js puts right when
 * it copies by itself (`normalizeUnicode`, which would bring the whole
 * engine here), and the letter shapes of Arabic and Urdu that it
 * leaves. Ordinary letters of any script are not among them. */
const JOINED =
	/[\u00a0\u00b5\u037e\u0eb3\u2000-\u200a\u202f\u2126\ufb00-\ufb06\ufb20-\ufb36\ufb38-\ufb3c\ufb3e\ufb40-\ufb41\ufb43-\ufb44\ufb46-\ufbb1\ufbd3-\ufc5d\ufc64-\ufcf1\ufcf5-\ufd3d\ufd88\ufdf4\ufdfa-\ufdfb\ufe71\ufe77\ufe79\ufe7b\ufe7d\ufe80-\ufefc]+/g;

export function plainLetters(text: string): string {
	return text
		.replaceAll("\0", "")
		.replace(JOINED, (letters) => letters.normalize("NFKC"));
}

/** Put a text on the clipboard that is still being made. The clipboard is
 * asked at once, while the press of the key still counts: after a long
 * read the browser refuses it. Settles once the text is there; rejects
 * when it is not. */
export async function copyWhenReady(text: Promise<string>): Promise<void> {
	// A rejection is the caller's to hear, once, from what is returned.
	text.catch(() => {});
	if (typeof ClipboardItem === "function" && navigator.clipboard?.write) {
		try {
			await navigator.clipboard.write([
				new ClipboardItem({
					"text/plain": text.then(
						(words) => new Blob([words], { type: "text/plain" }),
					),
				}),
			]);
			return;
		} catch {
			// An older webview takes only words that are ready.
		}
	}
	await navigator.clipboard.writeText(await text);
}
