import type { WorkerRequest } from "@/lib/parseWorker";

const DEFAULT_TIMEOUT_MS = 30_000;

/** Run one parse in a fresh worker; aborting or timing out terminates it. */
export function runWorker<T>(
	request: WorkerRequest,
	signal: AbortSignal,
	timeoutMs = DEFAULT_TIMEOUT_MS,
): Promise<T> {
	if (signal.aborted) {
		return Promise.reject(new DOMException("aborted", "AbortError"));
	}
	return new Promise((resolve, reject) => {
		const worker = new Worker(
			new URL("../../lib/parseWorker.ts", import.meta.url),
			{ type: "module" },
		);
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
