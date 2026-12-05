// @vitest-environment node
/**
 * The offline signature check against signed fixtures and tampered copies
 * of them. `scripts/make-signature-check-fixtures.py` makes the
 * `fixtures/signed/check-*.pdf` files; each verdict here was also checked
 * with pyHanko when they were made.
 */
import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { type SignatureCheck, checkSignatures, pdfDate } from "../sign/verify";

const SIGNED = "fixtures/signed";
const IDS = "fixtures/digital-id";

const file = (path: string) => Uint8Array.from(readFileSync(path));

async function check(path: string, password?: string) {
	const report = await checkSignatures(file(path), password);
	expect(report.damaged).toBeFalsy();
	return report.signatures;
}

async function only(path: string, password?: string): Promise<SignatureCheck> {
	const signatures = await check(path, password);
	expect(signatures).toHaveLength(1);
	return signatures[0];
}

describe("signatures that are whole", () => {
	it("says a signed file is unchanged and names the signer", async () => {
		const sig = await only(`${SIGNED}/signed.pdf`);
		expect(sig.state).toBe("unchanged");
		expect(sig.kind).toBe("signature");
		expect(sig.field).toBe("Signature1");
		expect(sig.signer?.name).toBe("Paperwren Test Signer");
		expect(sig.signer?.selfSigned).toBe(true);
		expect(sig.format).toBe("adbe.pkcs7.detached");
		expect(sig.algorithm).toBe("RSA 2048-bit, SHA-256");
		expect(sig.timeInValidity).toBe("inside");
		expect(sig.claimedTime).toBeInstanceOf(Date);
		expect(sig.problem).toBeUndefined();
		expect(sig.added).toBeUndefined();
	});

	it("checks an encrypted file opened with its password", async () => {
		// Like an e-Aadhaar letter: RSA and SHA-256 in an encrypted file.
		const sig = await only(`${SIGNED}/signed-locked.pdf`, "wren");
		expect(sig.state).toBe("unchanged");
		expect(sig.signer?.name).toBe("Paperwren Test Signer");
	});

	it("checks ECDSA and RSA-PSS signatures", async () => {
		const ecdsa = await only(`${SIGNED}/check-ecdsa.pdf`);
		expect(ecdsa.state).toBe("unchanged");
		expect(ecdsa.algorithm).toBe("ECDSA P-256, SHA-256");
		expect(ecdsa.reason).toBe("Testing the check");
		const pss = await only(`${SIGNED}/check-pss.pdf`);
		expect(pss.state).toBe("unchanged");
		expect(pss.algorithm).toBe("RSA-PSS 2048-bit, SHA-256");
	});

	it("reads a signature's timestamp and its authority", async () => {
		const sig = await only(`${SIGNED}/check-timestamped.pdf`);
		expect(sig.state).toBe("unchanged");
		expect(sig.timestamp?.matches).toBe(true);
		expect(sig.timestamp?.time.toISOString()).toBe("2026-12-01T09:30:00.000Z");
		expect(sig.timestamp?.authority).toContain("Paperwren Test Time Authority");
	});

	it("checks CAdES and linearized signed files", async () => {
		const sig = await only(`${IDS}/linearized-signed.pdf`);
		expect(sig.state).toBe("unchanged");
		expect(sig.format).toBe("ETSI.CAdES.detached");
		expect((await only(`${IDS}/signed-once.pdf`)).state).toBe("unchanged");
	});

	it("says what a certifying signature allows", async () => {
		const none = await only(`${IDS}/certified-nochanges.pdf`);
		expect(none.state).toBe("unchanged");
		expect(none.certified).toEqual({ permission: 1, kept: true });
		const forms = await only(`${IDS}/mixed-certified.pdf`);
		expect(forms.certified).toEqual({ permission: 2, kept: true });
	});
});

describe("signatures with more saved after them", () => {
	it("says what kind of change came after", async () => {
		const annotation = await only(`${SIGNED}/check-annotation.pdf`);
		expect(annotation.state).toBe("added");
		expect(annotation.added).toContain("annotations");
		expect(annotation.added).not.toContain("other");

		const content = await only(`${SIGNED}/check-content.pdf`);
		expect(content.state).toBe("added");
		expect(content.added).toContain("other");

		// An object of the signed revision redefined later.
		const redefined = await only(`${SIGNED}/check-redefined.pdf`);
		expect(redefined.state).toBe("added");
		expect(redefined.added).toContain("other");
	});

	it("checks each of two signatures on its own revision", async () => {
		const [first, second] = await check(`${SIGNED}/check-twice.pdf`);
		expect(first.state).toBe("added");
		expect(first.added).toContain("signature");
		expect(first.added).not.toContain("other");
		expect(second.state).toBe("unchanged");
		expect(second.signer?.name).toBe("Paperwren Second Signer");
		expect(second.revision).toBeGreaterThan(first.revision);
	});

	it("checks a document timestamp as a timestamp", async () => {
		const [signature, stamp] = await check(`${SIGNED}/check-doc-timestamp.pdf`);
		expect(signature.state).toBe("added");
		expect(signature.added).toContain("signature");
		expect(stamp.kind).toBe("timestamp");
		expect(stamp.state).toBe("unchanged");
		expect(stamp.format).toBe("ETSI.RFC3161");
		expect(stamp.timestamp?.time.toISOString()).toBe(
			"2026-12-01T09:30:00.000Z",
		);
	});

	it("can't tell what a shadowed revision changed", async () => {
		const sig = await only(`${IDS}/shadow-signed.pdf`);
		expect(sig.state).toBe("added");
		expect(sig.added).toEqual(["unknown"]);
	});
});

describe("signatures that were tampered with", () => {
	it("says a changed byte in the signed part changed the file", async () => {
		const sig = await only(`${SIGNED}/check-byte.pdf`);
		expect(sig.state).toBe("changed");
		expect(sig.problem).toBe("digest");
	});

	it("says a changed signature value doesn't match", async () => {
		const sig = await only(`${SIGNED}/check-signature.pdf`);
		expect(sig.state).toBe("changed");
		expect(sig.problem).toBe("signature");
	});

	it("won't vouch for a signature whose byte range was moved", async () => {
		const sig = await only(`${SIGNED}/check-wrapped.pdf`);
		expect(sig.state).toBe("unknown");
		expect(sig.problem).toBe("range");
		expect(sig.signer).toBeUndefined();
		expect(sig.algorithm).toBeUndefined();
	});

	it("won't vouch for a signature with no signature data", async () => {
		const signatures = await check(`${SIGNED}/check-empty.pdf`);
		const forged = signatures.find((s) => s.field === "Forged");
		expect(forged?.state).toBe("unknown");
		expect(forged?.problem).toBe("empty");
		expect(forged?.signer).toBeUndefined();
		expect(forged?.claimedTime).toBeUndefined();
		// The real one is still checked, and the forged field counts as
		// something saved after it.
		const real = signatures.find((s) => s.field === "Signature1");
		expect(real?.state).toBe("added");
	});
});

describe("files with no signatures", () => {
	it("finds none in a file with a shadow but no signature", async () => {
		expect(await check(`${IDS}/shadow-unsigned.pdf`)).toEqual([]);
	});

	it("says a file it can't read is damaged", async () => {
		const report = await checkSignatures(new Uint8Array([1, 2, 3, 4]));
		expect(report).toEqual({ signatures: [], damaged: true });
	});
});

describe("pdfDate", () => {
	it("reads a PDF date with its offset", () => {
		expect(pdfDate("D:20261204214823+05'30'")?.toISOString()).toBe(
			"2026-12-04T16:18:23.000Z",
		);
		expect(pdfDate("D:20261204214823Z")?.toISOString()).toBe(
			"2026-12-04T21:48:23.000Z",
		);
	});

	it("rejects text that isn't a date", () => {
		expect(pdfDate("yesterday")).toBeUndefined();
	});
});
