// @vitest-environment jsdom
import { act } from "react";
import { createRoot } from "react-dom/client";
import { expect, it, vi } from "vitest";
import { type ToolFile, useSignedNames } from "./kit";

const { scan } = vi.hoisted(() => ({ scan: vi.fn() }));
vi.mock("@/lib/pdfTools", () => ({ digitallySignedSliced: scan }));

it("keeps Save waiting for the correct input's signature warning", async () => {
	vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
	const host = document.createElement("div");
	const root = createRoot(host);
	const file = (key: number): ToolFile => ({
		key,
		name: "form.pdf",
		bytes: new Uint8Array([key]),
	});
	const first = file(1);
	const replacement = file(2);
	let finishFirst!: (signed: boolean) => void;
	let finishNext!: (signed: boolean) => void;
	scan
		.mockReturnValueOnce(
			new Promise<boolean>((resolve) => {
				finishFirst = resolve;
			}),
		)
		.mockReturnValueOnce(
			new Promise<boolean>((resolve) => {
				finishNext = resolve;
			}),
		);
	function Panel({ files }: { files: ToolFile[] }) {
		const { checkingSignatures, signedNames } = useSignedNames(files, true);
		return (
			<button type="button" disabled={checkingSignatures}>
				{signedNames.join(",")}
			</button>
		);
	}
	const show = async (files: ToolFile[]) => {
		await act(async () => root.render(<Panel files={files} />));
	};
	try {
		await show([first]);
		await vi.waitFor(() => expect(scan).toHaveBeenCalledTimes(1));
		await show([replacement]);
		await vi.waitFor(() => expect(scan).toHaveBeenCalledTimes(2));
		await act(async () => finishFirst(false));
		expect(host.querySelector("button")?.disabled).toBe(true);
		await act(async () => finishNext(true));
		expect(host.querySelector("button")?.disabled).toBe(false);
		expect(host.textContent).toBe("form.pdf");
		await show([]);
		expect(host.textContent).toBe("");
	} finally {
		act(() => root.unmount());
		vi.unstubAllGlobals();
	}
});
