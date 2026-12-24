/**
 * Runs the scan page-corner detectors (ONNX DocCornerNet + scanic edge
 * tracer) off the main thread so the UI stays responsive and the ONNX
 * WASM heap is reclaimed immediately when the worker is terminated.
 */
import { detectPage, load } from "./detectPage";
import type { Found } from "./pageEdges";

export type DetectRequest =
	| { id: number; kind: "warm" }
	| { id: number; kind: "find"; bitmap: ImageBitmap };

export type DetectAnswer =
	| { id: number; ok: true; result?: Found }
	| { id: number; ok: false; error: string };

self.onmessage = async (event: MessageEvent<DetectRequest>) => {
	const req = event.data;
	try {
		if (req.kind === "warm") {
			await load();
			const reply: DetectAnswer = { id: req.id, ok: true };
			self.postMessage(reply);
			return;
		}
		try {
			const result = await detectPage(req.bitmap);
			const reply: DetectAnswer = { id: req.id, ok: true, result };
			self.postMessage(reply);
		} finally {
			req.bitmap.close();
		}
	} catch (err) {
		const reply: DetectAnswer = {
			id: req.id,
			ok: false,
			error: String((err as Error)?.message ?? err),
		};
		self.postMessage(reply);
	}
};
