// @vitest-environment jsdom
import { type ReactNode, act } from "react";
import { createRoot } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { ExportSummary, pageOrder } from "./ExportSummary";

it("shows order and repetitions without implying a continuous range", () => {
	expect(pageOrder([2, 0, 1])).toBe("3, 1–2");
	expect(pageOrder([1, 1, 1])).toBe("2, 2, 2");
	expect(pageOrder([5, 4, 3, 2, 1, 0])).toBe("6, 5, 4, 3, …");
	expect(pageOrder([999, 1000, 1001])).toBe("1000–1002");
});

describe("reviewing PDF copies", () => {
	let host: HTMLDivElement;
	let root: ReturnType<typeof createRoot>;
	const show = (ui: ReactNode) => act(() => root.render(ui));
	const line = () => host.querySelector('[aria-live="polite"]');

	beforeEach(() => {
		vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
		host = document.createElement("div");
		root = createRoot(host);
	});
	afterEach(() => {
		act(() => root.unmount());
		vi.unstubAllGlobals();
	});

	it("adds no disclosure for ordinary pages and keeps warnings when a range becomes invalid", () => {
		show(<ExportSummary total={3} order={[2, 0, 1]} />);
		expect(line()?.textContent).toBe("3 pages · 3, 1–2");
		expect(line()?.getAttribute("aria-atomic")).toBe("true");
		expect(host.querySelector("bdi")?.dir).toBe("ltr");
		expect(host.querySelector("details")).toBeNull();
		show(<ExportSummary total={0}>Signature warning</ExportSummary>);
		expect(line()).toBeNull();
		expect(host.textContent).toBe("Signature warning");
	});

	it("counts attachments per file for a ZIP and updates the visible choice when collapsed", () => {
		show(
			<ExportSummary id="review" total={2} order={[1, 1]} attachments={0} />,
		);
		const disclosure = host.querySelector("details");
		expect(disclosure?.open).toBe(false);
		const summary = host.querySelector("#review summary[tabindex='0']");
		expect(summary?.textContent).toContain("Attachments 0");
		show(
			<ExportSummary total={2} order={[1, 1]} split attachments={3}>
				<p>Signature warning</p>
			</ExportSummary>,
		);
		expect(line()?.textContent).toBe(
			"2 pages · 2, 2 · ZIP · One PDF per page · Attachments per PDF 3",
		);
		expect(host.querySelector("details p")?.textContent).toContain(
			"title and author",
		);
		expect(host.querySelector("details")?.textContent).not.toContain(
			"Signature warning",
		);
		expect(host.textContent).toContain("Signature warning");
	});

	it("does not promise a particular form field from a catalog entry", () => {
		show(<ExportSummary total={4} merge fields="possible" attachments={1} />);
		expect(line()?.textContent).toBe("4 pages in all · Attachments 1");
		expect(host.textContent).toContain(
			"Form answers on the included pages can stay",
		);
		expect(host.textContent).not.toContain("Form fields kept");
	});

	it("distinguishes form choices, local marks and PDF annotations", () => {
		show(<ExportSummary total={1} fields="kept" localMarksExcluded />);
		expect(line()?.textContent).toBe("1 page · Form fields kept");
		expect(host.textContent).toContain(
			"Your local highlights and notes won’t be added",
		);
		show(<ExportSummary total={1} fields="flattened" marks={2} />);
		expect(line()?.textContent).toBe("1 page · Form flattened · Page marks 2");
		expect(host.textContent).not.toContain("edit these marks");
		show(<ExportSummary total={2} annotations marks={3} />);
		expect(line()?.textContent).toBe("2 pages · Page marks 3");
		expect(host.textContent).toContain("edit these marks");
		expect(host.textContent).not.toContain("Form flattened");
	});

	it("says what a black box takes out of a copy, and when it is left out of one", () => {
		show(<ExportSummary total={2} annotations marks={1} blackedOut />);
		expect(host.textContent).toContain(
			"Pages with a black box become pictures.",
		);
		// Neither is true of a copy with a black box.
		expect(host.textContent).not.toContain("Attachments can stay");
		expect(host.textContent).not.toContain("title and author can stay");
		show(<ExportSummary total={2} fields="kept" localMarksExcluded="boxes" />);
		expect(host.textContent).toContain("what is under them can be read");
		show(<ExportSummary total={2} fields="kept" localMarksExcluded />);
		expect(host.textContent).not.toContain("black boxes");
	});
});
