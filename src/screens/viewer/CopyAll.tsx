import { copyWhenReady, plainLetters } from "@/lib/copyText";
import { t } from "@/lib/i18n";
import { COPY_EVENT } from "@/lib/signals";
import { useDelayed } from "@/lib/useDelayed";
import { Button, Dialog, toast } from "@/ui";
import type { PDFDocumentProxy } from "pdfjs-dist";
import { useEffect, useRef, useState } from "react";

/** How often the page being read is said. */
const SAY_EVERY = 150;

class Nothing extends Error {}

const unlessStopped = (signal: AbortSignal) => {
	if (signal.aborted) throw new Error("stopped");
};

/** The words of the whole document, in page order, as pdf.js gives them
 * on one page: a line to each line, with joined letters split. */
async function allWords(
	doc: PDFDocumentProxy,
	signal: AbortSignal,
	read: (page: number) => Promise<string>,
	onPage: (page: number) => void,
): Promise<{ text: string; wordless: number[] }> {
	const pages: string[] = [];
	const wordless: number[] = [];
	for (let n = 1; n <= doc.numPages; n++) {
		unlessStopped(signal);
		onPage(n);
		const { items } = await (await doc.getPage(n)).getTextContent();
		let text = "";
		for (const item of items)
			if ("str" in item) text += item.hasEOL ? `${item.str}\n` : item.str;
		if (!text.trim()) text = await read(n);
		if (text.trim()) pages.push(plainLetters(text));
		else wordless.push(n);
	}
	unlessStopped(signal);
	return { text: pages.join("\n"), wordless };
}

/**
 * Copying from a PDF. Only the pages near the one on show are drawn, and
 * only they hold words to select, so with the whole document selected
 * (Ctrl+A, or Select all in the menu) the text is read from the file,
 * page by page. Its letters come as a person types them either way.
 */
export function CopyAll({
	doc,
	viewer,
	active,
	allowed,
	read,
	onWordless,
}: {
	doc: PDFDocumentProxy;
	/** The pages: selected from before the first to after the last of them,
	 * the whole document is. */
	viewer: HTMLElement | null;
	active: boolean;
	/** The file's author allows its text to be copied. */
	allowed: boolean;
	/** What Read text has read of a page with no words of its own, or "". */
	read: (page: number) => Promise<string>;
	/** Pages that had no words to copy. `nothing`: nor had the others, and
	 * the clipboard is as it was. */
	onWordless: (pages: number[], nothing: boolean) => void;
}) {
	const [reading, setReading] = useState<number | null>(null);
	const shown = useDelayed(reading !== null, 400);
	const job = useRef<AbortController | null>(null);
	useEffect(() => () => job.current?.abort(), []);

	const copyAll = () => {
		if (job.current) return;
		if (!allowed) {
			toast(t("This PDF restricts copying"));
			return;
		}
		const controller = new AbortController();
		job.current = controller;
		setReading(1);
		let said = performance.now();
		const all = allWords(doc, controller.signal, read, (page) => {
			const now = performance.now();
			if (now - said < SAY_EVERY) return;
			said = now;
			setReading(page);
		});
		const words = all.then(({ text }) => {
			if (!text) throw new Nothing();
			return text;
		});
		copyWhenReady(words)
			.then(async () => {
				const { wordless } = await all;
				if (wordless.length) onWordless(wordless, false);
				else toast(t("Copied"));
			})
			.catch(async (error) => {
				if (controller.signal.aborted) return;
				if (error instanceof Nothing)
					return onWordless((await all).wordless, true);
				// The words are there: pressing again copies them at once.
				const ready = await words.catch(() => null);
				toast(t("Couldn't copy. Please try again."), {
					label: t("Try again"),
					run: () =>
						ready === null ? latest.current.copyAll() : copyWords(ready),
				});
			})
			.finally(() => {
				job.current = null;
				setReading(null);
			});
	};
	const copyWords = (text: string) => {
		navigator.clipboard
			.writeText(text)
			.then(() => toast(t("Copied")))
			.catch(() => toast(t("Couldn't copy. Please try again.")));
	};
	const latest = useRef({ copyAll, copyWords });
	latest.current = { copyAll, copyWords };

	useEffect(() => {
		if (!active || !viewer) return;
		// (Chromium's `containsNode` counts only what it drew as selected.)
		const whole = () => {
			const selection = window.getSelection();
			if (!selection?.rangeCount) return false;
			const range = selection.getRangeAt(0);
			return [0, viewer.childNodes.length].every(
				(at) => range.comparePoint(viewer, at) === 0,
			);
		};
		// Before pdf.js hears of it: each page's own listener copies the
		// pages that are drawn, and stops there.
		const onCopy = (e: ClipboardEvent) => {
			const at = document.activeElement;
			if (at instanceof HTMLElement && at.matches("input, textarea")) return;
			if (whole()) latest.current.copyAll();
			else {
				const selection = window.getSelection();
				const from = selection?.anchorNode;
				if (!selection?.toString() || !from || !viewer.contains(from)) return;
				e.clipboardData?.setData(
					"text/plain",
					plainLetters(selection.toString()),
				);
			}
			e.preventDefault();
			e.stopImmediatePropagation();
		};
		// The right-click menu opens on a selection and copies it later.
		let wholeInMenu = false;
		const onMenu = () => {
			wholeInMenu = whole();
		};
		const onAsked = (e: Event) => {
			e.preventDefault();
			const { copyAll, copyWords } = latest.current;
			if (wholeInMenu) copyAll();
			else copyWords(plainLetters((e as CustomEvent<string>).detail));
		};
		window.addEventListener("copy", onCopy, true);
		window.addEventListener("contextmenu", onMenu, true);
		window.addEventListener(COPY_EVENT, onAsked);
		return () => {
			window.removeEventListener("copy", onCopy, true);
			window.removeEventListener("contextmenu", onMenu, true);
			window.removeEventListener(COPY_EVENT, onAsked);
		};
	}, [active, viewer]);

	const stop = () => job.current?.abort();
	return (
		<Dialog
			open={shown}
			title={t("Copy")}
			onClose={stop}
			testId="copy-all"
			actions={
				<Button variant="ghost" onClick={stop}>
					{t("Cancel")}
				</Button>
			}
		>
			{t("Reading page {n} of {total}", {
				n: reading ?? doc.numPages,
				total: doc.numPages,
			})}
		</Dialog>
	);
}
