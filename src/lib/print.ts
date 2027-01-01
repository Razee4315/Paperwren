/**
 * Printing. The screen layout is built for scrolling (virtualised
 * pages, a windowed grid, zoomed stages), none of which prints. So a
 * print job renders the document a second time into a plain container
 * that only exists on paper: `#pw-print`. The print stylesheet (in
 * global.css) hides the whole app and shows only that container.
 */

import { toast } from "@/ui";
import { type FileRef, backend } from "./backend";
import { t } from "./i18n";
import { askingReader } from "./taskFeedback";

const ROOT_ID = "pw-print";

/** A4 is 794 CSS px wide and Letter 816; content scaled to this fits
 * both with a whisker of margin. */
export const PRINT_WIDTH = 780;
/** And as tall as this it fits both upright: Letter is 1056 px tall, A4
 * 1123. */
const PRINT_HEIGHT = 1040;
/** A page a little taller than it says (its text came out longer here
 * than where it was written) is still one page on paper; one much taller
 * is several with no breaks in it, and runs over as many sheets. */
const ONE_PAGE = 1.15;

function printRoot(): HTMLElement {
	let root = document.getElementById(ROOT_ID);
	if (!root) {
		root = document.createElement("div");
		root.id = ROOT_ID;
		document.body.appendChild(root);
	}
	root.replaceChildren();
	return root;
}

/** Wrap `node` so it prints `width` px wide content at paper width. */
export function fitted(
	node: Node,
	width: number,
	className = "",
	/** Never enlarge beyond this (narrow content stays its own size). */
	limit = 1.5,
): HTMLElement {
	const wrap = document.createElement("div");
	wrap.className = className;
	wrap.style.zoom = String(Math.min(limit, PRINT_WIDTH / Math.max(1, width)));
	wrap.appendChild(node);
	return wrap;
}

/** How much a page `width` by `height` px is scaled to go on one sheet,
 * as a CSS number.
 *
 * Which paper it is, and which way round, is only known once the reader
 * has chosen it in the print dialog, so the stylesheet works it out:
 * there `100vw` and `100vh` are the sheet in Chromium (Windows,
 * Android), and the angle of one length over another turns the two into
 * a plain number. Elsewhere those units are still the window's, so the
 * page is made to fit A4 and Letter alike, upright. */
export function sheetScale(
	width: number,
	height: number,
	knowsSheet: boolean,
	limit = 1.5,
): string {
	// A pixel over, so rounding never makes the page the taller of the two.
	const w = Math.max(1, Math.ceil(width) + 1);
	const h = Math.max(1, Math.ceil(height) + 1);
	return knowsSheet
		? `min(${limit}, tan(atan2(100vw, ${w}px)), tan(atan2(100vh, ${h}px)))`
		: String(Math.min(limit, PRINT_WIDTH / w, PRINT_HEIGHT / h));
}

/** Whether the stylesheet can know the paper chosen in the dialog. */
export const knowsSheet = () =>
	/Chrome\//.test(navigator.userAgent) &&
	CSS.supports("transform", "scale(min(1, tan(atan2(100vh, 1px))))");

/** Put each of `pages`, already in `root`, on one sheet of paper. Page
 * for page, not at one scale for all: a page taller than the sheet put
 * its last lines, the footer, on a sheet of their own, and a document
 * came out twice as long (#136).
 *
 * Each goes in a box the size it is on the sheet, which never breaks,
 * and is drawn smaller in it. `zoom` would lay its text out again, with
 * lines of rounded heights, a little taller than was worked out.
 *
 * `settle` runs once the pages can be measured, before they are. */
export async function fitPages(
	root: HTMLElement,
	pages: HTMLElement[],
	settle?: () => void,
) {
	// The container is only laid out on paper: laid out here, unseen, for
	// as long as it takes to measure.
	root.style.cssText =
		"display: block; position: absolute; left: -99999px; top: 0; visibility: hidden";
	try {
		for (const page of pages) page.style.contentVisibility = "visible";
		await imagesReady(root);
		settle?.();
		const sizes = pages.map((page) => ({
			width: page.offsetWidth,
			height: page.offsetHeight,
			says: Number.parseFloat(getComputedStyle(page).minHeight) || 0,
		}));
		const exact = knowsSheet();
		pages.forEach((page, i) => {
			const { width, height, says } = sizes[i];
			if (says > 0 && height > says * ONE_PAGE) {
				page.style.zoom = String(
					Math.min(1.5, PRINT_WIDTH / Math.max(1, width)),
				);
				return;
			}
			const scale = sheetScale(width, height, exact);
			const box = document.createElement("div");
			box.className = "pw-page pw-fit";
			box.style.width = `calc(${width}px * ${scale})`;
			box.style.height = `calc(${height}px * ${scale})`;
			page.replaceWith(box);
			box.appendChild(page);
			page.style.transform = `scale(${scale})`;
		});
	} finally {
		root.style.cssText = "";
	}
}

/** Give a copy of what is on screen ids of its own. What it was copied
 * from comes first in the page and is not drawn on paper, and a gradient,
 * a picture fill, an arrowhead or a clip taken from there paints nothing:
 * the boxes printed empty. */
export function ownIds(copy: Element) {
	const own = "print-";
	for (const el of copy.querySelectorAll("[id]")) el.id = own + el.id;
	for (const el of copy.querySelectorAll("svg, svg *"))
		for (const { name, value } of Array.from(el.attributes))
			if (value.includes("url("))
				el.setAttribute(
					name,
					value.replace(/url\((["']?)#/g, (start) => start + own),
				);
}

/** A sheet of flowing content with normal paper margins. */
export function sheet(node: Node, className = ""): HTMLElement {
	const wrap = document.createElement("div");
	wrap.className = `pw-sheet ${className}`.trim();
	wrap.appendChild(node);
	return wrap;
}

/** Wait until every picture has loaded (or failed), within reason. */
async function imagesReady(root: HTMLElement) {
	const images = Array.from(root.querySelectorAll("img")).filter(
		(img) => !img.complete,
	);
	if (!images.length) return;
	await new Promise<void>((resolve) => {
		let remaining = images.length;
		const done = () => {
			window.clearTimeout(limit);
			for (const img of images) {
				img.removeEventListener("load", loaded);
				img.removeEventListener("error", loaded);
			}
			resolve();
		};
		const loaded = () => {
			if (--remaining === 0) done();
		};
		const limit = window.setTimeout(done, 15_000);
		for (const img of images) {
			img.addEventListener("load", loaded, { once: true });
			img.addEventListener("error", loaded, { once: true });
		}
	});
}

let printing = false;

/** Thrown by a `fill` when the reader backed out of printing (closed
 * the "which pages" question): the job ends quietly. */
export class PrintCancelled extends Error {}

/** A PDF can use the original only after the reader chooses its entire
 * unmodified contents. Other formats just fill the printable container. */
export type PrintJob = (
	root: HTMLElement,
	printOriginal: () => Promise<boolean>,
) => void | Promise<void> | Promise<AbortSignal | undefined>;

/**
 * Print a document: the original file when the host can (exact), else
 * the page `fill` lays out for paper.
 */
export async function printDocument(
	file: FileRef,
	fill: PrintJob,
): Promise<void> {
	if (printing) {
		toast(t("A print job is already in progress"));
		return;
	}
	printing = true;
	try {
		const root = printRoot();
		let signal: AbortSignal | undefined;
		try {
			let original = false;
			const prepared = await fill(root, async () => {
				original = await backend.printOriginal(file);
				return original;
			});
			if (original) return;
			if (prepared) signal = prepared;
		} catch (err) {
			root.replaceChildren();
			if (err instanceof PrintCancelled) return;
			throw err;
		}
		await imagesReady(root);
		// Let layout settle before the host snapshots the page.
		await new Promise((resolve) => {
			requestAnimationFrame(() => resolve(null));
			// A backgrounded window gets no frames; do not wait on one.
			window.setTimeout(() => resolve(null), 120);
		});

		// The system's print screen is the reader's to answer: no "Loading"
		// while it is up.
		if (signal && (signal.aborted || document.hidden)) return;
		if (await backend.printPage(file.name)) {
			// The host's print screen reads the page while it is open and
			// covers the app; tidy up once the app is back in front.
			await askingReader(
				() =>
					new Promise<void>((resolve) => {
						let left = false;
						const done = () => {
							document.removeEventListener("visibilitychange", check);
							window.removeEventListener("afterprint", done);
							window.clearTimeout(limit);
							resolve();
						};
						const check = () => {
							if (document.visibilityState === "hidden") left = true;
							else if (left) done();
						};
						const limit = window.setTimeout(done, 60_000);
						document.addEventListener("visibilitychange", check);
						window.addEventListener("afterprint", done);
					}),
			);
		} else {
			await askingReader(
				() =>
					new Promise<void>((resolve) => {
						const done = () => {
							window.removeEventListener("afterprint", done);
							window.clearTimeout(limit);
							resolve();
						};
						window.addEventListener("afterprint", done);
						const limit = window.setTimeout(done, 60_000);
						window.print();
					}),
			);
		}
		root.replaceChildren();
	} finally {
		document.getElementById(ROOT_ID)?.replaceChildren();
		printing = false;
	}
}
