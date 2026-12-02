/**
 * Runs the scan page-corner detectors (ONNX DocCornerNet + scanic edge
 * tracer) off the main thread so the UI stays responsive and the ONNX
 * WASM heap is reclaimed immediately when the worker is terminated.
 */
import modelUrl from "scanic-ml/dist/doccornernet_lean.ort?url";
import ortMjs from "scanic-ml/dist/ort-wasm-simd-threaded.mjs?url";
import ortWasm from "scanic-ml/dist/ort-wasm-simd-threaded.wasm?url";
import type { Found } from "./detect";
import {
	type Quad,
	area,
	fullQuad,
	isConvex,
	orderCorners,
	quadGap,
} from "./geometry";

type Scanic = typeof import("scanic");
type Corners = NonNullable<
	Awaited<ReturnType<Scanic["scanDocument"]>>["corners"]
>;

export type DetectRequest =
	| { id: number; kind: "warm" }
	| { id: number; kind: "find"; bitmap: ImageBitmap };

export type DetectAnswer =
	| { id: number; ok: true; result?: Found }
	| { id: number; ok: false; error: string };

let scanic: Promise<Scanic> | null = null;
const load = () => {
	scanic ??= import("scanic").catch((err) => {
		scanic = null;
		throw err;
	});
	return scanic;
};

const asQuad = (c: Corners | null | undefined): Quad | null =>
	c ? orderCorners([c.topLeft, c.topRight, c.bottomRight, c.bottomLeft]) : null;

function plausible(q: Quad | null, width: number, height: number): q is Quad {
	if (!q || !isConvex(q)) return false;
	return area(q) >= width * height * 0.06;
}

async function detectBitmap(image: ImageBitmap): Promise<Found> {
	const { width, height } = image;
	const none: Found = {
		quad: fullQuad(width, height, 0.04),
		found: false,
		by: "none",
	};
	const lib = await load();
	const [model, edges] = await Promise.all([
		lib
			.scanDocument(image, {
				detector: "ml",
				ml: {
					modelUrl,
					wasmPaths: { mjs: ortMjs, wasm: ortWasm } as unknown as string,
					numThreads: 1,
					modelFetchTimeoutMs: 0,
					minScore: 0.5,
				},
			})
			.catch(() => null),
		lib
			.scanDocument(image, { mode: "detect", maxProcessingDimension: 800 })
			.catch(() => null),
	]);
	const byModel = model?.success ? asQuad(model.corners) : null;
	const byEdges = edges?.success ? asQuad(edges.corners) : null;
	const okModel = plausible(byModel, width, height);
	const okEdges = plausible(byEdges, width, height);
	const diagonal = Math.hypot(width, height);
	if (okModel && okEdges && quadGap(byModel, byEdges) < diagonal * 0.035)
		return { quad: byEdges, found: true, by: "edges" };
	if (okModel) return { quad: byModel, found: true, by: "model" };
	if (okEdges && area(byEdges) >= width * height * 0.2)
		return { quad: byEdges, found: true, by: "edges" };
	return none;
}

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
			const result = await detectBitmap(req.bitmap);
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
