/**
 * The pages of a PDF that are pictures of pages. They have no words for
 * Find or Read aloud, so those say so; once Read text has read them, its
 * words are searched and read instead.
 */

import { isDesktop } from "@/lib/env";
import { type FindOptions, matchesIn } from "@/lib/find";
import { type ReadLine, hasOwnText, textOfLines } from "@/lib/ocr";
import { loadRead } from "@/lib/ocrStore";
import { loadEngine } from "@/lib/pdfEngine";
import type { TextBox } from "@/lib/pdfMarkup";
import type { PDFDocumentProxy } from "pdfjs-dist";
import type { PDFFindController } from "pdfjs-dist/web/pdf_viewer.mjs";
import { useEffect, useState } from "react";
import { type PageMap, toDrawn } from "./pdfMarks";
import { looksScanned } from "./pdfPictures";

/** Asking whether a page is a scan reads all its drawing steps, which is
 * costly on a phone: no more than this many are asked about at a time. */
const ASK_PAGES = 3;
const scannedDocs = new WeakSet<PDFDocumentProxy>();

/** Whether any of these pages (from 1, with no words of their own) is a
 * scan. Once one page was, the others without words are taken for the
 * same. */
export async function anyScanned(
	doc: PDFDocumentProxy,
	pages: number[],
): Promise<boolean> {
	if (scannedDocs.has(doc)) return pages.length > 0;
	const { pdfjs } = await loadEngine();
	for (const n of pages.slice(0, ASK_PAGES)) {
		const page = await doc.getPage(n);
		try {
			if (await looksScanned(page, pdfjs.OPS)) {
				scannedDocs.add(doc);
				return true;
			}
		} finally {
			// Release the extra OPLIST decode on phones right away (#106).
			if (!isDesktop) page.cleanup();
		}
	}
	return false;
}

/** What Read text has kept of this document: each page's lines, by its
 * number from 1. Nothing for a file with a password. */
async function keptPages(key: string | null): Promise<Map<number, ReadLine[]>> {
	const read = key ? await loadRead(key).catch(() => null) : null;
	return new Map(
		Object.entries(read?.pages ?? {})
			.filter(([, lines]) => lines.length)
			.map(([page, lines]) => [Number(page) + 1, lines]),
	);
}

/** The text Read text has kept of one page, or "". */
export async function keptText(key: string | null, page: number) {
	return textOfLines((await keptPages(key)).get(page) ?? []);
}

/** A match in the words read from a scan. */
export interface ScanHit {
	/** From 1. */
	page: number;
	box: TextBox;
}

/** The box round the words of a line that `[at, at + length)` touches. */
function boxOf(line: ReadLine, at: number, length: number): TextBox {
	let from = 0;
	const hit = line.words.filter((word) => {
		const start = line.text.indexOf(word.text, from);
		if (start < 0) return false;
		from = start + word.text.length;
		return start < at + length && from > at;
	});
	const words = hit.length ? hit : [line];
	const x = Math.min(...words.map((w) => w.x));
	const y = Math.min(...words.map((w) => w.y));
	return {
		x,
		y,
		w: Math.max(...words.map((w) => w.x + w.w)) - x,
		h: Math.max(...words.map((w) => w.y + w.h)) - y,
	};
}

export function scanHits(
	lines: ReadLine[],
	page: number,
	query: string,
	options: FindOptions,
): ScanHit[] {
	return lines.flatMap((line) =>
		matchesIn(line.text, query, options).map((at) => ({
			page,
			box: boxOf(line, at, query.length),
		})),
	);
}

/** What a search that found nothing did not look at. */
export interface ScanFind {
	/** Pages that are scans, and not read yet: all of the document, or some
	 * of it. */
	unread: "all" | "some" | null;
	/** Matches in what Read text has read. */
	hits: ScanHit[];
}

const NONE: ScanFind = { unread: null, hits: [] };

/** When Find has gone through a document and found nothing (`on`), the
 * scans in it: what was read from them is searched, and the rest named.
 * `again` changes once more may have been read. */
export function useScanFind({
	doc,
	finder,
	on,
	query,
	options,
	docKey,
	page,
	again,
}: {
	doc: PDFDocumentProxy | null;
	finder: PDFFindController | null;
	on: boolean;
	query: string;
	options: FindOptions;
	docKey: string | null;
	/** The page on show, asked about first. */
	page: () => number;
	again: unknown;
}): ScanFind {
	const [found, setFound] = useState(NONE);
	// biome-ignore lint/correctness/useExhaustiveDependencies: `page` only orders the pages, and `again` asks anew
	useEffect(() => {
		setFound(NONE);
		if (!on || !doc || !finder) return;
		let live = true;
		(async () => {
			// pdf.js has just read the words of every page to search them.
			const texts = (finder as unknown as { _pageContents?: string[] })
				._pageContents;
			if (!texts || texts.length < doc.numPages) return;
			const here = page();
			const wordless = Array.from({ length: doc.numPages }, (_, i) => i + 1)
				.filter((n) => !hasOwnText([{ str: texts[n - 1] ?? "" }]))
				.sort((a, b) => Math.abs(a - here) - Math.abs(b - here));
			if (!wordless.length) return;
			const kept = await keptPages(docKey);
			const left = wordless.filter((n) => !kept.has(n));
			const scanned = left.length > 0 && (await anyScanned(doc, left));
			if (!live) return;
			setFound({
				unread: !scanned ? null : left.length === doc.numPages ? "all" : "some",
				hits: [...wordless]
					.sort((a, b) => a - b)
					.flatMap((n) => scanHits(kept.get(n) ?? [], n, query, options)),
			});
		})().catch(() => {});
		return () => {
			live = false;
		};
	}, [doc, finder, on, query, options, docKey, again]);
	return found;
}

const LAYER = "pw-scan-hits";

/** Mark the matches on a drawn page, in place of those it had. */
export function paintScanHits(
	pageDiv: HTMLElement,
	page: number,
	hits: ScanHit[],
	current: number,
	map: PageMap,
) {
	pageDiv.querySelector(`:scope > .${LAYER}`)?.remove();
	if (!hits.some((hit) => hit.page === page)) return;
	const layer = document.createElement("div");
	layer.className = LAYER;
	layer.setAttribute("aria-hidden", "true");
	hits.forEach((hit, i) => {
		if (hit.page !== page) return;
		const { x, y, w, h } = hit.box;
		const [ax, ay] = toDrawn(map, x, y);
		const [bx, by] = toDrawn(map, x + w, y + h);
		const box = document.createElement("div");
		if (i === current) box.dataset.current = "";
		const share = (at: number, whole: number) => `${(at / whole) * 100}%`;
		box.style.left = share(Math.min(ax, bx), map.width);
		box.style.top = share(Math.min(ay, by), map.height);
		box.style.width = share(Math.abs(bx - ax), map.width);
		box.style.height = share(Math.abs(by - ay), map.height);
		layer.append(box);
	});
	pageDiv.append(layer);
}
