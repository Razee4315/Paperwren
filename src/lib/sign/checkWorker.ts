/**
 * The signature check, off the main thread: parsing the file's objects
 * and hashing its signed bytes can take long enough on a large PDF to
 * stall the page. One job per worker; the page ends it after the answer.
 */

import { type SignaturesReport, checkSignatures } from "./verify";

export interface CheckRequest {
	buffer: ArrayBuffer;
	password?: string;
}

export type CheckResponse =
	| { ok: true; report: SignaturesReport }
	| { ok: false };

self.onmessage = async (event: MessageEvent<CheckRequest>) => {
	let response: CheckResponse;
	try {
		const report = await checkSignatures(
			new Uint8Array(event.data.buffer),
			event.data.password,
		);
		response = { ok: true, report };
	} catch {
		response = { ok: false };
	}
	self.postMessage(response);
};
