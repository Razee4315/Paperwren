/**
 * Bullet characters are often given in a symbol font (Wingdings,
 * Symbol): the character code only means something in that font,
 * which no phone has. This maps the common ones to real Unicode
 * shapes so a tick stays a tick instead of becoming "ü".
 */

const WINGDINGS: Record<string, string> = {
	l: "●",
	n: "■",
	o: "□",
	p: "□",
	q: "❑",
	r: "❒",
	s: "⬧",
	t: "⧫",
	u: "◆",
	v: "❖",
	w: "⬥",
	x: "⌧",
	"¨": "◻",
	à: "➔",
	è: "➔",
	ð: "⇨",
	Ø: "➢",
	Ù: "➢",
	ü: "✓",
	û: "✗",
	þ: "☑",
	ý: "☒",
	J: "☺",
	"¤": "◉",
	"¡": "○",
	"·": "•",
	"§": "▪",
	"\u009f": "•",
};
/** The ticks and boxes forms are made with. */
const WINGDINGS_2: Record<string, string> = {
	O: "✗",
	P: "✓",
	Q: "☒",
	R: "☑",
	S: "☒",
	T: "☒",
	"£": "☐",
};

const SYMBOL: Record<string, string> = {
	"·": "•",
	"¨": "♦",
	"®": "→",
	Þ: "⇒",
	"-": "−",
	"£": "≤",
	"¥": "∞",
	"¬": "←",
	"°": "°",
	"±": "±",
	"³": "≥",
	"´": "×",
	"¸": "÷",
	"¹": "≠",
	"»": "≈",
	Ö: "√",
	å: "∑",
};
const LATIN = "ABCDEFGHIKLMNOPQRSTUWXYZabcdefghiklmnopqrstuwxyz";
const GREEK = "ΑΒΧΔΕΦΓΗΙΚΛΜΝΟΠΘΡΣΤΥΩΞΨΖαβχδεφγηικλμνοπθρστυωξψζ";
[...LATIN].forEach((letter, i) => {
	SYMBOL[letter] = GREEK[i];
});

/** The character `char` stands for in a symbol font, where it is one of
 * those known here. */
export function symbolGlyph(
	char: string,
	font?: string | null,
): string | undefined {
	const name = (font ?? "").toLowerCase();
	const code = char.charCodeAt(0);
	// Symbol fonts are addressed through the private-use block F0xx.
	const plain =
		(code & 0xff00) === 0xf000 ? String.fromCharCode(code & 0xff) : char;
	if (name === "wingdings 2") return WINGDINGS_2[plain];
	if (name === "wingdings") return WINGDINGS[plain];
	if (name === "symbol") return SYMBOL[plain];
	return undefined;
}

/** The bullet to draw for `char` set in `font`. */
export function bulletGlyph(char: string, font?: string | null): string {
	const known = symbolGlyph(char, font);
	if (known) return known;
	// A symbol not known here, or a private-use character without a font,
	// cannot be shown.
	return /^(wingdings|webdings|symbol$)/i.test(font ?? "") ||
		(char.charCodeAt(0) & 0xff00) === 0xf000
		? "•"
		: char;
}
