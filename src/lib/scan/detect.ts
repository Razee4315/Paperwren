/** Offload page detection and release the model when the scanner closes. */
import { detectPage, load } from "./detectPage";
import type { DetectAnswer, DetectRequest } from "./detectWorker";
import { type Found, wholePhoto } from "./pageEdges";

let detectorWorker: Worker | null = null;
let workerFailed = false;
let nextId = 0;
const pending = new Map<number, (answer: DetectAnswer) => void>();

function ensureWorker(): Worker | null {
	if (
		workerFailed ||
		typeof Worker === "undefined" ||
		typeof OffscreenCanvas === "undefined" ||
		typeof createImageBitmap === "undefined"
	)
		return null;
	if (detectorWorker) return detectorWorker;
	try {
		const w = new Worker(new URL("./detectWorker.ts", import.meta.url), {
			type: "module",
		});
		w.onmessage = (event: MessageEvent<DetectAnswer>) => {
			const answer = event.data;
			const resolve = pending.get(answer.id);
			if (!resolve) return;
			pending.delete(answer.id);
			resolve(answer);
		};
		w.onerror = () => {
			workerFailed = true;
			dropWorker();
		};
		detectorWorker = w;
		return w;
	} catch {
		workerFailed = true;
		return null;
	}
}

function dropWorker(): void {
	const w = detectorWorker;
	detectorWorker = null;
	if (w) {
		w.onmessage = null;
		w.onerror = null;
		w.terminate();
	}
	for (const [id, resolve] of pending) {
		resolve({ id, ok: false, error: "terminated" });
	}
	pending.clear();
}

/** Terminate the detector worker so its ONNX WASM heap is reclaimed when
 * leaving the scan tool. */
export function releaseDetector(): void {
	dropWorker();
	workerFailed = false;
}

/** The finders are loaded ahead of need (while a photo decodes). */
export function warmUp(): void {
	const w = ensureWorker();
	if (w) {
		const id = ++nextId;
		const req: DetectRequest = { id, kind: "warm" };
		w.postMessage(req);
		return;
	}
	load().catch(() => {});
}

/** Where the page is in `image` (pixels of `image`). Never throws: a
 * failure offers the whole photo. */
export async function findPage(
	image: HTMLCanvasElement | ImageBitmap,
): Promise<Found> {
	const { width, height } = image;
	const none = wholePhoto(width, height);
	const w = ensureWorker();
	if (w) {
		try {
			const bitmap = await createImageBitmap(image);
			if (w !== detectorWorker) {
				bitmap.close();
				return none;
			}
			const id = ++nextId;
			const answer = await new Promise<DetectAnswer>((resolve) => {
				pending.set(id, resolve);
				const req: DetectRequest = { id, kind: "find", bitmap };
				try {
					w.postMessage(req, [bitmap]);
				} catch (err) {
					bitmap.close();
					pending.delete(id);
					resolve({ id, ok: false, error: String(err) });
				}
			});
			if (answer.ok && answer.result) return answer.result;
			if (!answer.ok && answer.error === "terminated" && !workerFailed)
				return none;
			// Fall back to direct detection if the worker could not run scanic.
			workerFailed = true;
			dropWorker();
		} catch {
			// Fall through to direct detection.
		}
	}
	return detectPage(image).catch(() => none);
}
