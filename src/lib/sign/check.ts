/**
 * Run the signature check in its own worker, once, when the reader asks.
 * The file's bytes move to the worker rather than being copied, and the
 * worker ends with its answer, a timeout or the reader closing the panel.
 */

import { isDesktop } from "../env";
import type { CheckRequest, CheckResponse } from "./checkWorker";
import type { FormFacts } from "./formFacts";
import type { SignaturesReport } from "./verify";

export type {
	AddedKind,
	CheckProblem,
	SignatureCheck,
	SignatureState,
	SignaturesReport,
	SignerDetails,
} from "./verify";

/** The largest file checked here. The worker holds the file, a copy of
 * its signed bytes and two parsed revisions at once. */
export const CHECK_LIMIT = (isDesktop ? 512 : 128) * 1024 * 1024;

const TIMEOUT_MS = 120_000;

export const checkInWorker = (
	bytes: Uint8Array,
	password: string | undefined,
	signal: AbortSignal,
) => inWorker<SignaturesReport>({ password }, bytes, signal);

/** What the form's boxes hold (formFacts.ts). */
export const formInWorker = (
	bytes: Uint8Array,
	password: string | undefined,
	signal: AbortSignal,
) => inWorker<FormFacts>({ password, form: true }, bytes, signal);

function inWorker<T extends SignaturesReport | FormFacts>(
	job: Omit<CheckRequest, "buffer">,
	bytes: Uint8Array,
	signal: AbortSignal,
): Promise<T> {
	if (signal.aborted)
		return Promise.reject(new DOMException("aborted", "AbortError"));
	return new Promise((resolve, reject) => {
		const worker = new Worker(new URL("./checkWorker.ts", import.meta.url), {
			type: "module",
		});
		let settled = false;
		const finish = (fn: () => void) => {
			if (settled) return;
			settled = true;
			clearTimeout(timer);
			signal.removeEventListener("abort", onAbort);
			worker.terminate();
			fn();
		};
		const onAbort = () =>
			finish(() => reject(new DOMException("aborted", "AbortError")));
		const timer = setTimeout(
			() => finish(() => reject(new Error("timed out"))),
			TIMEOUT_MS,
		);
		signal.addEventListener("abort", onAbort, { once: true });
		worker.onmessage = (event: MessageEvent<CheckResponse>) =>
			finish(() =>
				event.data.ok
					? resolve(event.data.report as T)
					: reject(new Error("check failed")),
			);
		worker.onerror = (event) =>
			finish(() => reject(new Error(event.message || "worker failed")));
		// An owned buffer moves to the worker; a view of a larger one is
		// copied first, so the caller's other bytes stay put.
		const own =
			bytes.byteOffset === 0 && bytes.byteLength === bytes.buffer.byteLength
				? (bytes.buffer as ArrayBuffer)
				: (bytes.slice().buffer as ArrayBuffer);
		const request: CheckRequest = { ...job, buffer: own };
		try {
			worker.postMessage(request, [own]);
		} catch (err) {
			finish(() => reject(err));
		}
	});
}
