/**
 * Text that is a web page or an email, told from how it begins. Kept
 * small: every file that is text passes through here (sniff.ts).
 */

const SPACE = /\s/;

function skipSpace(text: string, start: number): number {
	let i = start;
	while (i < text.length && SPACE.test(text[i])) i++;
	return i;
}

/** Past the byte order mark, an XML declaration and any comments (a
 * browser writes the page's address in one). Goes forward only, so
 * nothing in a file can make it slow. */
function firstTag(text: string): number {
	let i = skipSpace(text, text.startsWith("\uFEFF") ? 1 : 0);
	if (text.slice(i, i + 5).toLowerCase() === "<?xml") {
		const end = text.indexOf("?>", i);
		if (end < 0) return text.length;
		i = skipSpace(text, end + 2);
	}
	while (text.startsWith("<!--", i)) {
		const end = text.indexOf("-->", i + 4);
		if (end < 0) return text.length;
		i = skipSpace(text, end + 3);
	}
	return i;
}

const PAGE = /^<(?:!doctype\s+html|html)[\s>]/i;
/** How a part of a page begins, when a program left out the rest. */
const PIECE =
	/^<(?:head|title|meta|style|body|table|div|p|h[1-6]|center|font|span)[\s>]/i;

/** The text is a web page. `loose` takes a piece of one too: for a file
 * whose name says it is a document, where code is never what was meant. */
export function looksLikePage(text: string, loose = false): boolean {
	const at = firstTag(text);
	const start = text.slice(at, at + 40);
	return PAGE.test(start) || (loose && PIECE.test(start));
}

/** The lines before the first empty one, when they are an email's. */
function headers(text: string): string | null {
	const from = skipSpace(text, text.startsWith("\uFEFF") ? 1 : 0);
	const end = /\r?\n\r?\n/.exec(text.slice(from));
	const block = text
		.slice(from, end ? from + end.index : undefined)
		// A mailbox's own line over each email: "From anna@example.com Thu...".
		.replace(/^>?From [^\r\n]*\r?\n/, "");
	return /^[\w-]+:/.test(block) ? block : null;
}

const has = (block: string, name: string) =>
	new RegExp(`^${name}:`, "im").test(block);

/** The text is an email as it was sent. `named`: its name says so, and it
 * only has to begin like one. */
export function looksLikeMail(text: string, named: boolean): boolean {
	const block = headers(text);
	if (!block) return false;
	if (named)
		return ["From", "To", "Subject", "Date", "Received", "MIME-Version"].some(
			(name) => has(block, name),
		);
	return (
		has(block, "From") &&
		["Received", "Message-ID", "MIME-Version"].some((name) => has(block, name))
	);
}

/** A web page saved with its pictures in one file (.mht), which is built
 * like an email. Some programs export "Word" files this way. */
export function looksLikeSavedPage(text: string): boolean {
	const block = headers(text);
	return (
		!!block &&
		/^Content-Type:\s*multipart\/related/im.test(block) &&
		!["To", "Received", "Message-ID"].some((name) => has(block, name))
	);
}
