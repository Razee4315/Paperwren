import modelUrl from "scanic-ml/dist/doccornernet_lean.ort?url";
import ortMjs from "scanic-ml/dist/ort-wasm-simd-threaded.mjs?url";
import ortWasm from "scanic-ml/dist/ort-wasm-simd-threaded.wasm?url";
import { type Quad, orderCorners } from "./geometry";
import { type Found, choosePage } from "./pageEdges";
import { refinePage } from "./refinePage";

type Scanic = typeof import("scanic");
type Corners = NonNullable<
	Awaited<ReturnType<Scanic["scanDocument"]>>["corners"]
>;

export const load = () => import("scanic");

const asQuad = (c: Corners | null | undefined): Quad | null =>
	c ? orderCorners([c.topLeft, c.topRight, c.bottomRight, c.bottomLeft]) : null;

/** Use the same two proposals and pixel measurements on a worker
 * and on older WebViews that need a DOM canvas. */
export async function detectPage(
	image: HTMLCanvasElement | ImageBitmap,
): Promise<Found> {
	const { width, height } = image;
	const lib = await load();
	const [model, edges] = await Promise.all([
		lib
			.scanDocument(image, {
				mode: "detect",
				detector: "ml",
				ml: {
					modelUrl,
					// The runtime's loader and its wasm, as the app serves them.
					wasmPaths: { mjs: ortMjs, wasm: ortWasm } as unknown as string,
					numThreads: 1,
					modelFetchTimeoutMs: 8000,
					minScore: 0.5,
				},
			})
			.catch(() => null),
		lib
			.scanDocument(image, { mode: "detect", maxProcessingDimension: 1024 })
			.catch(() => null),
	]);
	const byModel = model?.success ? asQuad(model.corners) : null;
	const byEdges = edges?.success ? asQuad(edges.corners) : null;
	let pixels: ImageData;
	if ("getContext" in image) {
		const ctx = image.getContext("2d");
		if (!ctx) throw new Error("no canvas");
		pixels = ctx.getImageData(0, 0, width, height);
	} else {
		const canvas = new OffscreenCanvas(width, height);
		const ctx = canvas.getContext("2d");
		if (!ctx) throw new Error("no canvas");
		ctx.drawImage(image, 0, 0);
		pixels = ctx.getImageData(0, 0, width, height);
		canvas.width = canvas.height = 0;
	}
	const found = choosePage(pixels, byModel, byEdges);
	// Permit a retry on a DOM canvas if neither detector could run here.
	if (!found.found && !model && !edges)
		throw new Error("page detectors unavailable");
	return refinePage(pixels, found);
}
