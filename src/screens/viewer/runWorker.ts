import type { WorkerRequest } from "@/lib/parseWorker";

const DEFAULT_TIMEOUT_MS = 30_000;

const makeWorker = () =>
	new Worker(new URL("../../lib/parseWorker.ts", import.meta.url), {
		type: "module",
	});

/** A worker started with the file still being read: its script and
 * SheetJS (half a megabyte) load meanwhile. The next parse takes it. */
let ready: Worker | null = null;
let readyTimer = 0;
/** One nothing came for (a password, a file that is something else). */
const READY_FOR_MS = 15_000;

function takeReady(): Worker | null {
	clearTimeout(readyTimer);
	const worker = ready;
	ready = null;
	return worker;
}

export function readyWorker() {
	if (ready || typeof Worker === "undefined") return;
	const worker = makeWorker();
	// It could not start: the parse makes its own, and says why.
	worker.onerror = () => {
		worker.terminate();
		if (ready === worker) takeReady();
	};
	worker.postMessage({ type: "ready" } satisfies WorkerRequest);
	ready = worker;
	readyTimer = window.setTimeout(() => takeReady()?.terminate(), READY_FOR_MS);
}

/** Run one parse in a worker of its own; aborting or timing out terminates it. */
export function runWorker<T>(
	request: Exclude<WorkerRequest, { type: "ready" }>,
	signal: AbortSignal,
	timeoutMs = DEFAULT_TIMEOUT_MS,
): Promise<T> {
	if (signal.aborted) {
		return Promise.reject(new DOMException("aborted", "AbortError"));
	}
	return new Promise((resolve, reject) => {
		const worker = takeReady() ?? makeWorker();
		let settled = false;
		const onAbort = () => {
			if (settled) return;
			settled = true;
			done();
			reject(new DOMException("aborted", "AbortError"));
		};
		const timer =
			timeoutMs > 0
				? setTimeout(() => {
						if (settled) return;
						settled = true;
						done();
						reject(new Error("worker timed out"));
					}, timeoutMs)
				: undefined;
		const done = () => {
			if (timer !== undefined) clearTimeout(timer);
			signal.removeEventListener("abort", onAbort);
			worker.terminate();
		};
		signal.addEventListener("abort", onAbort, { once: true });
		worker.onmessage = (e) => {
			if (settled) return;
			settled = true;
			done();
			resolve(e.data as T);
		};
		worker.onerror = (e) => {
			if (settled) return;
			settled = true;
			done();
			reject(new Error(e.message || "worker failed"));
		};
		try {
			const { buffer } = request;
			if (buffer instanceof ArrayBuffer) {
				const copy = buffer.slice(0);
				worker.postMessage({ ...request, buffer: copy }, [copy]);
			} else {
				worker.postMessage(request);
			}
		} catch (err) {
			if (!settled) {
				settled = true;
				done();
				reject(err);
			}
		}
	});
}
