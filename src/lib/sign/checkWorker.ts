/**
 * The signature check, off the main thread: parsing the file's objects
 * and hashing its signed bytes can take long enough on a large PDF to
 * stall the page. One job per worker; the page ends it after the answer.
 * What a form's boxes hold is read here too: it needs the same parser.
 */

import { type FormFacts, formFacts } from "./formFacts";
import { type SignaturesReport, checkSignatures } from "./verify";

export interface CheckRequest {
	buffer: ArrayBuffer;
	password?: string;
	/** The form's boxes instead of the signatures. */
	form?: boolean;
}

export type CheckResponse =
	| { ok: true; report: SignaturesReport | FormFacts }
	| { ok: false };

self.onmessage = async (event: MessageEvent<CheckRequest>) => {
	let response: CheckResponse;
	try {
		const { buffer, password, form } = event.data;
		const report = await (form ? formFacts : checkSignatures)(
			new Uint8Array(buffer),
			password,
		);
		response = { ok: true, report };
	} catch {
		response = { ok: false };
	}
	self.postMessage(response);
};
