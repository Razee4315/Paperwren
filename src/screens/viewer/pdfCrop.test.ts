import type { PDFDocumentProxy } from "pdfjs-dist";
import { expect, it } from "vitest";
import { cropPages } from "./pdfCrop";

it("cannot reapply an old crop after Undo or a newer choice", async () => {
	// pdf.js exposes the current page box through this getter. The crop
	// code reads it before it has saved the first original box.
	const page = {
		_pageInfo: { view: [0, 0, 100, 200] },
		get view() {
			return this._pageInfo.view;
		},
	};
	class Book {
		async getPage() {
			return page;
		}
	}
	const doc = new Book() as unknown as PDFDocumentProxy;
	const first = await cropPages(doc, { auto: false, all: [0.1, 0, 0.9, 1] });
	await doc.getPage(1);
	expect(page.view).toEqual([10, 0, 90, 200]);
	const pending = doc.getPage(1);
	first.stop();
	await pending;
	expect(page._pageInfo.view).toEqual([0, 0, 100, 200]);

	const next = await cropPages(doc, { auto: false, odd: [0.2, 0, 0.8, 1] });
	const old = await cropPages(
		doc,
		{ auto: false, all: [0.1, 0, 0.9, 1] },
		() => false,
	);
	old.stop();
	first.stop();
	await doc.getPage(1);
	expect(page._pageInfo.view).toEqual([20, 0, 80, 200]);
	next.stop();
	expect(page._pageInfo.view).toEqual([0, 0, 100, 200]);
});
