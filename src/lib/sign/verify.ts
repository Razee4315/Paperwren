/**
 * The offline check of a PDF's digital signatures (#91). It runs in a
 * worker when the reader asks for it, never on open, and never changes
 * the file.
 *
 * For each signature it answers one question in plain words: are the
 * bytes it signed still the bytes in the file? It checks the byte range
 * against the file itself (signature wrapping and "universal" forgeries
 * use a range that skips or invents bytes), hashes those bytes with
 * WebCrypto, and verifies the CMS signature with the certificate inside
 * it. When more was saved after signing it says what kind of change, from
 * the objects the later revisions replaced. When it cannot tell, it says
 * so: a wrong "not changed" is worse than none.
 *
 * It does not say who the signer is in the world. There is no trust store
 * and no network, so no revocation check: it shows the certificate's
 * names and dates as the file gives them.
 */

import {
	PDFArray,
	PDFContext,
	PDFDict,
	PDFDocument,
	PDFHexString,
	PDFName,
	PDFNumber,
	type PDFObject,
	PDFObjectParser,
	PDFRawStream,
	PDFRef,
	PDFString,
} from "@cantoo/pdf-lib";
import { certificate } from "./certificate";
import { ecdsaRaw } from "./cms";
import {
	buffer,
	type Asn1,
	der,
	equal,
	expectTag,
	objectId,
	octets,
	oid,
	read,
	seq,
	sequence,
} from "./der";
import { cleanName } from "./names";
import { OID } from "./oids";
import { crossReferences } from "./pdfStructure";
import { certificateName } from "./x509";

export type SignatureState = "unchanged" | "changed" | "added" | "unknown";

/** Why a signature could not be checked, or how it changed. */
export type CheckProblem =
	/** No signature data at all: an empty or forged signature. */
	| "empty"
	/** The signed byte range does not match the file around it. */
	| "range"
	/** A signature format this version does not read (`detail` names it). */
	| "format"
	/** An algorithm WebCrypto has no verifier for (`detail` names it). */
	| "algorithm"
	/** The signer's certificate is missing or is not the one signed for. */
	| "certificate"
	/** The signed bytes hash to something else. */
	| "digest"
	/** The hash matches but the signature over it does not verify. */
	| "signature";

/** What a later revision changed, worst first. */
export type AddedKind =
	| "unknown"
	| "other"
	| "annotations"
	| "form"
	| "signature"
	| "metadata";

export interface SignerDetails {
	name: string;
	organisation?: string;
	email?: string;
	issuer: string;
	issuerOrganisation?: string;
	validFrom: Date;
	validUntil: Date;
	selfSigned: boolean;
}

export interface SignatureCheck {
	/** The form field the signature sits in. */
	field: string;
	/** A signature, or a document timestamp (ETSI.RFC3161). */
	kind: "signature" | "timestamp";
	state: SignatureState;
	problem?: CheckProblem;
	/** An algorithm or format name, for "Can't check". */
	detail?: string;
	/** For "added": what the later revisions changed, worst first. Empty
	 * when they were read and changed nothing that is shown. */
	added?: AddedKind[];
	/** A certifying signature: what it allows, and whether later changes
	 * stayed inside that. */
	certified?: { permission: 1 | 2 | 3; kept: boolean };
	signer?: SignerDetails;
	/** The signing time the signer's own software wrote: not proof. */
	claimedTime?: Date;
	/** An RFC 3161 timestamp carried with the signature. `matches` says its
	 * own signature and its hash of this signature check out; the time
	 * authority itself is not checked. */
	timestamp?: { time: Date; authority?: string; matches: boolean };
	/** Whether the signing time falls inside the certificate's dates. */
	timeInValidity?: "inside" | "before" | "after";
	reason?: string;
	location?: string;
	contact?: string;
	/** For example "RSA 2048-bit, SHA-256". */
	algorithm?: string;
	/** The PDF signature format (SubFilter). */
	format?: string;
	/** 1 for the first signed revision. */
	revision: number;
}

export interface SignaturesReport {
	signatures: SignatureCheck[];
	/** The file's structure could not be read at all. */
	damaged?: boolean;
}

type Hash = "SHA-1" | "SHA-256" | "SHA-384" | "SHA-512";

const HASHES: Record<string, Hash> = {
	[OID.sha1]: "SHA-1",
	[OID.sha256]: "SHA-256",
	[OID.sha384]: "SHA-384",
	[OID.sha512]: "SHA-512",
};
const HASH_NAMES: Record<string, string> = {
	"1.2.840.113549.2.5": "MD5",
	"1.2.840.113549.2.2": "MD2",
	"2.16.840.1.101.3.4.2.4": "SHA-224",
	"2.16.840.1.101.3.4.2.8": "SHA3-256",
	"2.16.840.1.101.3.4.2.9": "SHA3-384",
	"2.16.840.1.101.3.4.2.10": "SHA3-512",
	"1.2.643.7.1.1.2.2": "GOST",
	"1.2.156.10197.1.401": "SM3",
};
const RSA_SIGNATURES: Record<string, Hash | null> = {
	[OID.rsa]: null,
	"1.2.840.113549.1.1.5": "SHA-1",
	"1.3.14.3.2.29": "SHA-1",
	"1.2.840.113549.1.1.11": "SHA-256",
	"1.2.840.113549.1.1.12": "SHA-384",
	"1.2.840.113549.1.1.13": "SHA-512",
};
const ECDSA_SIGNATURES: Record<string, Hash | null> = {
	[OID.ec]: null,
	"1.2.840.10045.4.1": "SHA-1",
	[OID.ecdsaSha256]: "SHA-256",
	[OID.ecdsaSha384]: "SHA-384",
	[OID.ecdsaSha512]: "SHA-512",
};
const SIGNATURE_NAMES: Record<string, string> = {
	"1.2.840.113549.1.1.4": "MD5 with RSA",
	"1.2.840.113549.1.1.14": "SHA-224 with RSA",
	"1.2.840.10040.4.3": "DSA",
	"2.16.840.1.101.3.4.3.2": "DSA",
	"1.3.101.112": "Ed25519",
	"1.3.101.113": "Ed448",
	"1.2.840.10045.4.3.1": "ECDSA with SHA-224",
};
const CURVES: Record<string, { name: string; size: number }> = {
	[OID.p256]: { name: "P-256", size: 32 },
	[OID.p384]: { name: "P-384", size: 48 },
	[OID.p521]: { name: "P-521", size: 66 },
};
const PSS = "1.2.840.113549.1.1.10";
const MGF1 = "1.2.840.113549.1.1.8";
const SIGNING_TIME = "1.2.840.113549.1.9.5";
const SIGNING_CERTIFICATE = "1.2.840.113549.1.9.16.2.12";
const TIMESTAMP_TOKEN = "1.2.840.113549.1.9.16.2.14";
const TST_INFO = "1.2.840.113549.1.9.16.1.4";
const SUBJECT_KEY_ID = "2.5.29.14";

/** A reason to stop with "Can't check" (or "Changed", for digest and
 * signature). */
class Stop extends Error {
	constructor(
		readonly problem: CheckProblem,
		readonly detail?: string,
	) {
		super(problem);
	}
}

const digest = async (hash: Hash, bytes: Uint8Array) =>
	new Uint8Array(await crypto.subtle.digest(hash, buffer(bytes)));

const isSpace = (c: number) =>
	c === 0 || c === 9 || c === 10 || c === 12 || c === 13 || c === 32;
const isDelimiter = (c: number) =>
	c === 40 ||
	c === 41 ||
	c === 60 ||
	c === 62 ||
	c === 91 ||
	c === 93 ||
	c === 123 ||
	c === 125 ||
	c === 47 ||
	c === 37;
const isHex = (c: number) =>
	(c >= 48 && c <= 57) || (c >= 65 && c <= 70) || (c >= 97 && c <= 102);

// ---------- the signature dictionary, read from the bytes ----------

interface RawSignature {
	/** Where the /Contents hex string starts and ends (its < and > included). */
	contents: [number, number] | null;
	byteRange: number[] | null;
}

/**
 * Read a signature dictionary straight from the file, at the object that
 * holds the gap of its byte range. The value a parser shows can come from
 * a later copy of the object; these are the bytes that were signed.
 */
function readRawSignature(pdf: Uint8Array, start: number): RawSignature {
	let at = start;
	let steps = 0;
	const skip = () => {
		while (at < pdf.length) {
			if (isSpace(pdf[at])) at++;
			else if (pdf[at] === 37) {
				while (at < pdf.length && pdf[at] !== 10 && pdf[at] !== 13) at++;
			} else break;
		}
	};
	const word = () => {
		const from = at;
		while (at < pdf.length && !isSpace(pdf[at]) && !isDelimiter(pdf[at])) at++;
		if (at === from) throw new Stop("range");
		return new TextDecoder("latin1").decode(pdf.subarray(from, at));
	};
	const value = (depth: number): void => {
		if (++steps > 100_000 || depth > 32) throw new Stop("range");
		skip();
		const c = pdf[at];
		if (c === 60 && pdf[at + 1] === 60) {
			at += 2;
			for (;;) {
				skip();
				if (pdf[at] === 62 && pdf[at + 1] === 62) {
					at += 2;
					return;
				}
				if (pdf[at] !== 47) throw new Stop("range");
				at++;
				word();
				value(depth + 1);
			}
		}
		if (c === 60) {
			at++;
			while (at < pdf.length && pdf[at] !== 62) at++;
			if (at >= pdf.length) throw new Stop("range");
			at++;
			return;
		}
		if (c === 91) {
			at++;
			for (;;) {
				skip();
				if (pdf[at] === 93) {
					at++;
					return;
				}
				if (at >= pdf.length) throw new Stop("range");
				value(depth + 1);
			}
		}
		if (c === 40) {
			let nested = 0;
			for (at++; at < pdf.length; at++) {
				if (pdf[at] === 92) at++;
				else if (pdf[at] === 40) nested++;
				else if (pdf[at] === 41 && nested-- === 0) {
					at++;
					return;
				}
			}
			throw new Stop("range");
		}
		if (c === 47) {
			at++;
			if (at < pdf.length && !isSpace(pdf[at]) && !isDelimiter(pdf[at])) word();
			return;
		}
		const token = word();
		// An indirect reference is three tokens: "12 0 R".
		if (/^\d+$/.test(token)) {
			const back = at;
			skip();
			if (pdf[at] >= 48 && pdf[at] <= 57) {
				const generation = word();
				skip();
				if (
					/^\d+$/.test(generation) &&
					pdf[at] === 82 &&
					(at + 1 >= pdf.length ||
						isSpace(pdf[at + 1]) ||
						isDelimiter(pdf[at + 1]))
				) {
					at++;
					return;
				}
			}
			at = back;
		}
	};

	skip();
	if (pdf[at] !== 60 || pdf[at + 1] !== 60) throw new Stop("range");
	at += 2;
	const found: RawSignature = { contents: null, byteRange: null };
	const seen = new Set<string>();
	for (;;) {
		skip();
		if (pdf[at] === 62 && pdf[at + 1] === 62) break;
		if (pdf[at] !== 47) throw new Stop("range");
		at++;
		const key = word();
		// A repeated key leaves it open which value a reader takes.
		if (seen.has(key)) throw new Stop("range");
		seen.add(key);
		skip();
		const from = at;
		value(1);
		if (key === "Contents") {
			if (pdf[from] !== 60 || pdf[from + 1] === 60) throw new Stop("range");
			found.contents = [from, at];
		} else if (key === "ByteRange") {
			const text = new TextDecoder("latin1").decode(pdf.subarray(from, at));
			const match = text.match(/^\[([\d\s]*)\]$/);
			if (!match) throw new Stop("range");
			found.byteRange = match[1].trim().split(/\s+/).map(Number);
		}
	}
	return found;
}

/** The object whose body holds `offset`: "12 0 obj" before it, with no
 * "endobj" between. */
function objectAround(
	pdf: Uint8Array,
	offset: number,
): { number: number; generation: number; body: number } {
	const from = Math.max(0, offset - 256 * 1024);
	const text = new TextDecoder("latin1").decode(pdf.subarray(from, offset));
	const heads = [
		...text.matchAll(
			/(^|[^\d])(\d+)[\0\t\n\f\r ]+(\d+)[\0\t\n\f\r ]+obj(?![A-Za-z0-9])/g,
		),
	];
	const head = heads[heads.length - 1];
	if (!head || head.index === undefined) throw new Stop("range");
	const end = head.index + head[0].length;
	if (text.slice(end).includes("endobj")) throw new Stop("range");
	return {
		number: Number(head[2]),
		generation: Number(head[3]),
		body: from + end,
	};
}

/** Whether `end` is where a revision of the file ends: just after its
 * "startxref n %%EOF", with at most one end of line. */
function endsRevision(pdf: Uint8Array, end: number): boolean {
	if (end > pdf.length || end < 5) return false;
	const tail = new TextDecoder("latin1").decode(
		pdf.subarray(Math.max(0, end - 64), end),
	);
	return /startxref[\0\t\n\f\r ]+\d+[\0\t\n\f\r ]+%%EOF(\r\n|\r|\n)?$/.test(
		tail,
	);
}

function hexBytes(pdf: Uint8Array, start: number, end: number): Uint8Array {
	const length = end - start;
	if (length % 2) throw new Stop("range");
	const out = new Uint8Array(length / 2);
	for (let i = 0; i < out.length; i++) {
		const hi = pdf[start + i * 2];
		const lo = pdf[start + i * 2 + 1];
		if (!isHex(hi) || !isHex(lo)) throw new Stop("range");
		out[i] = Number.parseInt(String.fromCharCode(hi, lo), 16);
	}
	return out;
}

/** Where a BER element that starts at `at` ends, indefinite lengths too. */
function elementEnd(bytes: Uint8Array, at: number, depth = 0): number {
	if (depth > 32 || at + 2 > bytes.length) throw new Stop("format");
	const tag = bytes[at];
	let length = bytes[at + 1];
	let p = at + 2;
	if ((tag & 31) === 31) throw new Stop("format");
	if (length === 128) {
		if (!(tag & 32)) throw new Stop("format");
		for (;;) {
			if (p + 2 > bytes.length) throw new Stop("format");
			if (bytes[p] === 0 && bytes[p + 1] === 0) return p + 2;
			p = elementEnd(bytes, p, depth + 1);
		}
	}
	if (length > 128) {
		const size = length & 127;
		if (size > 4 || p + size > bytes.length) throw new Stop("format");
		length = 0;
		for (let i = 0; i < size; i++) length = length * 256 + bytes[p++];
	}
	if (p + length > bytes.length) throw new Stop("format");
	return p + length;
}

// ---------- CMS ----------

interface SignedData {
	eContentType: string;
	eContent?: Uint8Array;
	certificates: Uint8Array[];
	sid: Asn1;
	digestAlgorithm: string;
	signedAttrs?: Asn1;
	signatureAlgorithm: Asn1[];
	signature: Uint8Array;
	unsignedAttrs?: Asn1;
}

function signedData(bytes: Uint8Array): SignedData {
	try {
		const content = sequence(read(bytes));
		if (objectId(content[0]) !== OID.signedData) throw new Stop("format");
		const parts = sequence(expectTag(content[1], 160).children[0]);
		let i = 1;
		expectTag(parts[i++], 49);
		const encapsulated = sequence(parts[i++]);
		const eContentType = objectId(encapsulated[0]);
		const eContent = encapsulated[1]
			? octets(expectTag(encapsulated[1], 160).children[0])
			: undefined;
		const certificates: Uint8Array[] = [];
		if (parts[i]?.tag === 160) {
			for (const choice of parts[i].children)
				if (choice.tag === 48) certificates.push(choice.raw);
			i++;
		}
		if (parts[i]?.tag === 161) i++;
		const signers = expectTag(parts[i], 49).children;
		// A PDF signature has exactly one signer (ISO 32000-2, 12.8.3.3.1).
		if (signers.length !== 1) throw new Stop("format", "CMS");
		const info = sequence(signers[0]);
		let j = 1;
		const sid = info[j++];
		const digestAlgorithm = objectId(sequence(info[j++])[0]);
		const signedAttrs = info[j]?.tag === 160 ? info[j++] : undefined;
		const signatureAlgorithm = sequence(info[j++]);
		const signature = octets(info[j++]);
		const unsignedAttrs = info[j]?.tag === 161 ? info[j] : undefined;
		return {
			eContentType,
			eContent,
			certificates,
			sid,
			digestAlgorithm,
			signedAttrs,
			signatureAlgorithm,
			signature,
			unsignedAttrs,
		};
	} catch (err) {
		if (err instanceof Stop) throw err;
		throw new Stop("format", "CMS");
	}
}

function attributes(node: Asn1 | undefined): Map<string, Asn1> {
	const out = new Map<string, Asn1>();
	for (const attribute of node?.children ?? []) {
		const [id, values] = sequence(attribute);
		const key = objectId(id);
		const set = expectTag(values, 49).children;
		// One value, once: CMS signed attributes allow no repeats.
		if (out.has(key) || set.length !== 1) throw new Stop("format", "CMS");
		out.set(key, set[0]);
	}
	return out;
}

function hashOf(id: string): Hash {
	const hash = HASHES[id];
	if (!hash) throw new Stop("algorithm", HASH_NAMES[id] ?? id);
	return hash;
}

function signerCertificate(data: SignedData) {
	for (const raw of data.certificates) {
		let cert: ReturnType<typeof certificate>;
		try {
			cert = certificate(raw);
		} catch {
			continue;
		}
		if (data.sid.tag === 48) {
			const [issuer, serial] = sequence(data.sid);
			if (
				equal(issuer.raw, cert.issuer.raw) &&
				equal(serial.raw, cert.serial.raw)
			)
				return { raw, cert };
		} else if (data.sid.tag === 128) {
			const key = cert.extensions.get(SUBJECT_KEY_ID);
			if (key?.tag === 4 && equal(key.value, data.sid.value))
				return { raw, cert };
		}
	}
	throw new Stop("certificate");
}

function bitLength(bytes: Uint8Array): number {
	let at = 0;
	while (at < bytes.length - 1 && bytes[at] === 0) at++;
	return (bytes.length - at - 1) * 8 + (32 - Math.clz32(bytes[at]));
}

interface Verified {
	ok: boolean;
	label: string;
}

/** Verify `signature` over `data` with the certificate's public key. */
async function verifySignature(
	spkiNode: Asn1,
	algorithm: Asn1[],
	digestHash: Hash,
	signature: Uint8Array,
	data: Uint8Array,
): Promise<Verified> {
	const spki = sequence(spkiNode);
	const keyAlgorithm = sequence(spki[0]);
	const keyType = objectId(keyAlgorithm[0]);
	const id = objectId(algorithm[0]);

	if (id in RSA_SIGNATURES || id === PSS) {
		if (keyType !== OID.rsa && keyType !== PSS)
			throw new Stop("algorithm", SIGNATURE_NAMES[id] ?? id);
		const key = expectTag(spki[1], 3);
		const modulus = expectTag(sequence(read(key.value.subarray(1)))[0], 2);
		const bits = bitLength(modulus.value);
		// WebCrypto reads only the rsaEncryption form of the key.
		const normal = seq(seq(oid(OID.rsa), der(5, new Uint8Array())), key.raw);
		let params: RsaPssParams | Algorithm = { name: "RSASSA-PKCS1-v1_5" };
		let hash: Hash;
		if (id === PSS) {
			const parts = algorithm[1] ? sequence(algorithm[1]) : [];
			const field = (tag: number) =>
				parts.find((part) => part.tag === tag)?.children[0];
			const hashId = field(160);
			hash = hashId ? hashOf(objectId(sequence(hashId)[0])) : "SHA-1";
			const mgf = field(161);
			const mgfParts = mgf ? sequence(mgf) : undefined;
			const mgfHash = mgfParts
				? (() => {
						if (objectId(mgfParts[0]) !== MGF1)
							throw new Stop("algorithm", "RSA-PSS");
						return hashOf(objectId(sequence(mgfParts[1])[0]));
					})()
				: "SHA-1";
			const salt = field(162);
			const trailer = field(163);
			if (mgfHash !== hash || (trailer && trailer.value[0] !== 1))
				throw new Stop("algorithm", "RSA-PSS");
			const saltLength = salt
				? salt.value.reduce((n, byte) => n * 256 + byte, 0)
				: 20;
			params = { name: "RSA-PSS", saltLength } as RsaPssParams;
		} else hash = RSA_SIGNATURES[id] ?? digestHash;
		const name = id === PSS ? "RSA-PSS" : "RSASSA-PKCS1-v1_5";
		let publicKey: CryptoKey;
		try {
			publicKey = await crypto.subtle.importKey(
				"spki",
				buffer(normal),
				{ name, hash },
				false,
				["verify"],
			);
		} catch {
			throw new Stop("algorithm", `RSA ${bits}-bit`);
		}
		const ok = await crypto.subtle.verify(
			params,
			publicKey,
			buffer(signature),
			buffer(data),
		);
		return {
			ok,
			label: `${id === PSS ? "RSA-PSS" : "RSA"} ${bits}-bit, ${hash}`,
		};
	}
	if (id in ECDSA_SIGNATURES) {
		if (keyType !== OID.ec) throw new Stop("algorithm", "ECDSA");
		const curveId = keyAlgorithm[1]?.tag === 6 ? objectId(keyAlgorithm[1]) : "";
		const curve = CURVES[curveId];
		if (!curve) throw new Stop("algorithm", curveId || "ECDSA");
		const hash = ECDSA_SIGNATURES[id] ?? digestHash;
		let publicKey: CryptoKey;
		try {
			publicKey = await crypto.subtle.importKey(
				"spki",
				buffer(spkiNode.raw),
				{ name: "ECDSA", namedCurve: curve.name },
				false,
				["verify"],
			);
		} catch {
			throw new Stop("algorithm", `ECDSA ${curve.name}`);
		}
		let raw: Uint8Array;
		try {
			raw = ecdsaRaw(signature, curve.size);
		} catch {
			return { ok: false, label: `ECDSA ${curve.name}, ${hash}` };
		}
		const ok = await crypto.subtle.verify(
			{ name: "ECDSA", hash },
			publicKey,
			buffer(raw),
			buffer(data),
		);
		return { ok, label: `ECDSA ${curve.name}, ${hash}` };
	}
	throw new Stop("algorithm", SIGNATURE_NAMES[id] ?? id);
}

interface CmsResult {
	ok: boolean;
	/** The message digest in the signed attributes did not match. */
	digestMismatch: boolean;
	label: string;
	cert: ReturnType<typeof certificate>;
	certRaw: Uint8Array;
	signedAttributes: Map<string, Asn1>;
}

/**
 * Check one SignerInfo: its signed attributes name `message`'s digest,
 * and the signature over them verifies with the signer's certificate.
 */
async function verifySignerInfo(
	data: SignedData,
	message: Uint8Array,
): Promise<CmsResult> {
	const hash = hashOf(data.digestAlgorithm);
	const { raw: certRaw, cert } = signerCertificate(data);
	const signedAttributes = attributes(data.signedAttrs);
	let signedBytes = message;
	let digestMismatch = false;
	if (data.signedAttrs) {
		const messageDigest = signedAttributes.get(OID.messageDigest);
		const contentType = signedAttributes.get(OID.contentType);
		if (!messageDigest || !contentType) throw new Stop("format", "CMS");
		if (objectId(contentType) !== data.eContentType)
			throw new Stop("format", "CMS");
		digestMismatch = !equal(
			expectTag(messageDigest, 4).value,
			await digest(hash, message),
		);
		// The signature covers the attributes with their SET tag, in the
		// exact bytes the signer encoded.
		signedBytes = data.signedAttrs.raw.slice();
		signedBytes[0] = 49;
		// The ESS attribute binds the certificate into what was signed. A
		// different certificate with the same key must not pass as the signer.
		const essV2 = signedAttributes.get(OID.signingCertificateV2);
		const essV1 = signedAttributes.get(SIGNING_CERTIFICATE);
		const ess = essV2 ?? essV1;
		if (ess) {
			const first = sequence(sequence(ess)[0])[0];
			const parts = sequence(first);
			let essHash: Hash = essV2 ? "SHA-256" : "SHA-1";
			let at = 0;
			if (essV2 && parts[0]?.tag === 48) {
				essHash = hashOf(objectId(sequence(parts[0])[0]));
				at = 1;
			}
			if (!equal(expectTag(parts[at], 4).value, await digest(essHash, certRaw)))
				throw new Stop("certificate");
		}
	}
	const verified = await verifySignature(
		cert.spki,
		data.signatureAlgorithm,
		hash,
		data.signature,
		signedBytes,
	);
	return {
		ok: verified.ok && !digestMismatch,
		digestMismatch,
		label: verified.label,
		cert,
		certRaw,
		signedAttributes,
	};
}

// ---------- dates and names ----------

function asnTime(node: Asn1 | undefined): Date | undefined {
	if (!node || (node.tag !== 23 && node.tag !== 24)) return undefined;
	const text = new TextDecoder("latin1").decode(node.value);
	const match =
		node.tag === 23
			? text.match(/^(\d{2})(\d{2})(\d{2})(\d{2})(\d{2})(\d{2})?Z$/)
			: text.match(
					/^(\d{4})(\d{2})(\d{2})(\d{2})(\d{2})(\d{2})?(?:[.,](\d+))?Z$/,
				);
	if (!match) return undefined;
	let year = Number(match[1]);
	if (node.tag === 23) year += year < 50 ? 2000 : 1900;
	const ms = match[7] ? Math.round(Number(`0.${match[7]}`) * 1000) : 0;
	const out = new Date(
		Date.UTC(
			year,
			Number(match[2]) - 1,
			Number(match[3]),
			Number(match[4]),
			Number(match[5]),
			Number(match[6] ?? 0),
			ms,
		),
	);
	return Number.isNaN(out.getTime()) ? undefined : out;
}

/** A PDF date ("D:20261114093000+05'30'"), or undefined. */
export function pdfDate(text: string): Date | undefined {
	const match = text.match(
		/^(?:D:)?(\d{4})(\d{2})?(\d{2})?(\d{2})?(\d{2})?(\d{2})?(?:([Zz+-])(\d{2})?'?(\d{2})?'?)?/,
	);
	if (!match) return undefined;
	const n = (i: number, fallback: number) =>
		match[i] === undefined ? fallback : Number(match[i]);
	let time = Date.UTC(n(1, 0), n(2, 1) - 1, n(3, 1), n(4, 0), n(5, 0), n(6, 0));
	if (match[7] === "+" || match[7] === "-") {
		const offset = (n(8, 0) * 60 + n(9, 0)) * 60_000;
		time += match[7] === "+" ? -offset : offset;
	}
	const out = new Date(time);
	return Number.isNaN(out.getTime()) ? undefined : out;
}

function pdfText(object: PDFObject | undefined): string | undefined {
	if (!(object instanceof PDFString) && !(object instanceof PDFHexString))
		return undefined;
	try {
		const text = cleanName(object.decodeText()).trim();
		return text ? text.slice(0, 300) : undefined;
	} catch {
		return undefined;
	}
}

function signerDetails(
	cert: ReturnType<typeof certificate>,
): SignerDetails | undefined {
	try {
		const subject = certificateName(cert.subject);
		const issuer = certificateName(cert.issuer);
		const validFrom = asnTime(cert.validity[0]);
		const validUntil = asnTime(cert.validity[1]);
		if (!validFrom || !validUntil) return undefined;
		return {
			name: subject.commonName ?? subject.organisation ?? subject.email ?? "",
			organisation: subject.organisation,
			email: subject.email,
			issuer: issuer.commonName ?? issuer.organisation ?? "",
			issuerOrganisation: issuer.organisation,
			validFrom,
			validUntil,
			selfSigned: cert.selfSigned,
		};
	} catch {
		return undefined;
	}
}

// ---------- the timestamp carried with a signature ----------

function tstInfo(data: SignedData) {
	if (data.eContentType !== TST_INFO || !data.eContent)
		throw new Stop("format", "RFC 3161");
	const info = sequence(read(data.eContent));
	const imprint = sequence(info[2]);
	const time = asnTime(info[4]);
	if (!time) throw new Stop("format", "RFC 3161");
	return {
		hash: hashOf(objectId(sequence(imprint[0])[0])),
		hashed: expectTag(imprint[1], 4).value,
		time,
	};
}

async function signatureTimestamp(
	token: Asn1,
	signature: Uint8Array,
): Promise<SignatureCheck["timestamp"]> {
	try {
		const data = signedData(token.raw);
		const info = tstInfo(data);
		let matches = equal(info.hashed, await digest(info.hash, signature));
		let authority: string | undefined;
		try {
			const result = await verifySignerInfo(data, data.eContent as Uint8Array);
			matches &&= result.ok;
			const name = certificateName(result.cert.subject);
			authority = name.commonName ?? name.organisation;
		} catch {
			matches = false;
		}
		return { time: info.time, authority, matches };
	} catch {
		return undefined;
	}
}

// ---------- what later revisions changed ----------

type Role =
	| "catalog"
	| "content"
	| "page"
	| "annots"
	| "annotation"
	| "annotation-part"
	| "widget"
	| "widget-part"
	| "acroform"
	| "fields"
	| "field"
	| "signature-field"
	| "signature-dict"
	| "info"
	| "metadata"
	| "dss"
	| "other";

const loadRaw = (bytes: Uint8Array) =>
	PDFDocument.load(bytes, {
		ignoreEncryption: true,
		updateMetadata: false,
		throwOnInvalidObject: false,
		parseSpeed: Number.POSITIVE_INFINITY,
	});

function objectsOf(doc: PDFDocument): Map<number, PDFObject> {
	const out = new Map<number, PDFObject>();
	for (const [ref, object] of doc.context.enumerateIndirectObjects())
		out.set(ref.objectNumber, object);
	return out;
}

const resolve = (doc: PDFDocument, object: PDFObject | undefined) =>
	object instanceof PDFRef ? doc.context.lookup(object) : object;

/** Whether a field or widget is a signature field (FT is inherited). */
function isSignatureField(doc: PDFDocument, dict: PDFDict): boolean {
	let node: PDFDict | undefined = dict;
	for (let i = 0; node && i < 32; i++) {
		const type = node.get(PDFName.of("FT"));
		if (type) return type === PDFName.of("Sig");
		const parent = resolve(doc, node.get(PDFName.of("Parent")));
		node = parent instanceof PDFDict ? parent : undefined;
	}
	return false;
}

function sameObject(a: PDFObject | undefined, b: PDFObject | undefined) {
	if (!a || !b) return a === b;
	if (a instanceof PDFRawStream || b instanceof PDFRawStream)
		return (
			a instanceof PDFRawStream &&
			b instanceof PDFRawStream &&
			a.dict.toString() === b.dict.toString() &&
			equal(a.getContents(), b.getContents())
		);
	return a.toString() === b.toString();
}

/** What each object of a revision is for, by how it is reached. */
function roles(doc: PDFDocument): Map<number, Role> {
	const out = new Map<number, Role>();
	const walk = (object: PDFObject | undefined, role: Role, skip?: string[]) => {
		const pending: PDFObject[] = object ? [object] : [];
		let steps = 0;
		while (pending.length) {
			if (++steps > 2_000_000) throw new Error("too many objects");
			const item = pending.pop() as PDFObject;
			if (item instanceof PDFRef) {
				const was = out.get(item.objectNumber);
				// What the page shows wins over every other use, but a page
				// or the catalog keeps its own role.
				if (
					was &&
					(role !== "content" ||
						was === "content" ||
						was === "page" ||
						was === "catalog")
				)
					continue;
				out.set(item.objectNumber, role);
				const value = doc.context.lookup(item);
				if (value) pending.push(value);
			} else if (item instanceof PDFRawStream) pending.push(item.dict);
			else if (item instanceof PDFDict) {
				const type = item.get(PDFName.of("Type"));
				// Other pages are reached from the page tree, not from here.
				if (
					item !== object &&
					(type === PDFName.of("Page") || type === PDFName.of("Pages"))
				)
					continue;
				for (const [key, value] of item.entries())
					if (!skip?.includes(key.decodeText())) pending.push(value);
			} else if (item instanceof PDFArray) pending.push(...item.asArray());
		}
	};
	const mark = (object: PDFObject | undefined, role: Role) => {
		if (object instanceof PDFRef && !out.has(object.objectNumber))
			out.set(object.objectNumber, role);
	};
	const trailer = doc.context.trailerInfo;
	if (trailer.Root instanceof PDFRef)
		out.set(trailer.Root.objectNumber, "catalog");
	const catalog = doc.catalog;

	// The pages and everything they draw, first.
	const pages: PDFDict[] = [];
	const tree: Array<[PDFObject | undefined, number]> = [
		[catalog.get(PDFName.of("Pages")), 0],
	];
	const seenNodes = new Set<PDFObject>();
	while (tree.length) {
		const [ref, depth] = tree.pop() as [PDFObject | undefined, number];
		if (!ref || seenNodes.has(ref) || depth > 64) continue;
		seenNodes.add(ref);
		const node = resolve(doc, ref);
		if (!(node instanceof PDFDict)) continue;
		if (node.get(PDFName.of("Type")) === PDFName.of("Page")) {
			if (ref instanceof PDFRef) out.set(ref.objectNumber, "page");
			pages.push(node);
			walk(node, "content", ["Annots", "Parent", "B", "Thumb"]);
		} else {
			if (ref instanceof PDFRef) out.set(ref.objectNumber, "content");
			walk(node, "content", ["Kids", "Parent"]);
			const kids = resolve(doc, node.get(PDFName.of("Kids")));
			if (kids instanceof PDFArray)
				for (const kid of kids.asArray()) tree.push([kid, depth + 1]);
		}
	}
	// What sits on the pages: comments, and the widgets of form fields.
	for (const page of pages) {
		const annots = page.get(PDFName.of("Annots"));
		mark(annots, "annots");
		const list = resolve(doc, annots);
		if (!(list instanceof PDFArray)) continue;
		for (const item of list.asArray()) {
			const annotation = resolve(doc, item);
			if (!(annotation instanceof PDFDict)) continue;
			const widget =
				annotation.get(PDFName.of("Subtype")) === PDFName.of("Widget");
			const signature = widget && isSignatureField(doc, annotation);
			mark(
				item,
				signature ? "signature-field" : widget ? "widget" : "annotation",
			);
			for (const [key, value] of annotation.entries()) {
				const name = key.decodeText();
				if (name === "P" || name === "Parent" || name === "V") continue;
				walk(value, widget ? "widget-part" : "annotation-part");
			}
		}
	}
	// The form.
	const acroForm = catalog.get(PDFName.of("AcroForm"));
	mark(acroForm, "acroform");
	const form = resolve(doc, acroForm);
	if (form instanceof PDFDict) {
		const fields = form.get(PDFName.of("Fields"));
		mark(fields, "fields");
		const queue: Array<[PDFObject, number]> = [];
		const list = resolve(doc, fields);
		if (list instanceof PDFArray)
			for (const item of list.asArray()) queue.push([item, 0]);
		while (queue.length) {
			const [item, depth] = queue.pop() as [PDFObject, number];
			const field = resolve(doc, item);
			if (!(field instanceof PDFDict) || depth > 32) continue;
			const signature = isSignatureField(doc, field);
			mark(item, signature ? "signature-field" : "field");
			const value = field.get(PDFName.of("V"));
			if (signature) mark(value, "signature-dict");
			else walk(value, "field");
			const kids = resolve(doc, field.get(PDFName.of("Kids")));
			mark(field.get(PDFName.of("Kids")), "field");
			if (kids instanceof PDFArray)
				for (const kid of kids.asArray()) queue.push([kid, depth + 1]);
		}
		for (const [key, value] of form.entries())
			if (key.decodeText() !== "Fields") walk(value, "field");
	}
	mark(catalog.get(PDFName.of("Metadata")), "metadata");
	walk(catalog.get(PDFName.of("DSS")), "dss");
	mark(trailer.Info, "info");
	// Anything else the catalog or trailer reaches can change what a reader
	// sees or does (layers, actions, names, outlines, encryption).
	for (const [key, value] of catalog.entries())
		if (!["Pages", "AcroForm", "Metadata", "DSS"].includes(key.decodeText()))
			walk(value, "other");
	walk(trailer.Encrypt, "other");
	return out;
}

/** The refs (or values) in an array, as text, for comparing. */
function members(doc: PDFDocument, object: PDFObject | undefined): string[] {
	const list = resolve(doc, object);
	return list instanceof PDFArray
		? list.asArray().map((item) => item.toString())
		: [];
}

/** What adding or removing these annotations is. */
function annotationKinds(
	before: PDFDocument,
	after: PDFDocument,
	was: PDFObject | undefined,
	now: PDFObject | undefined,
	kinds: Set<AddedKind>,
	fieldsOnly = false,
) {
	const old = members(before, was);
	const fresh = members(after, now);
	const kind = (doc: PDFDocument, text: string, added: boolean) => {
		const list = resolve(doc, doc === before ? was : now);
		const item =
			list instanceof PDFArray
				? list.asArray().find((entry) => entry.toString() === text)
				: undefined;
		const dict = resolve(doc, item);
		if (!(dict instanceof PDFDict)) return kinds.add("other");
		const widget =
			fieldsOnly || dict.get(PDFName.of("Subtype")) === PDFName.of("Widget");
		if (widget && isSignatureField(doc, dict))
			return kinds.add(added ? "signature" : "other");
		kinds.add(widget ? "form" : "annotations");
	};
	for (const text of fresh) if (!old.includes(text)) kind(after, text, true);
	for (const text of old) if (!fresh.includes(text)) kind(before, text, false);
}

function dictChanges(
	was: PDFDict,
	now: PDFDict,
): Array<[string, PDFObject | undefined, PDFObject | undefined]> {
	const keys = new Set([
		...was.keys().map((key) => key.decodeText()),
		...now.keys().map((key) => key.decodeText()),
	]);
	const out: Array<[string, PDFObject | undefined, PDFObject | undefined]> = [];
	for (const key of keys) {
		const a = was.get(PDFName.of(key));
		const b = now.get(PDFName.of(key));
		if (a?.toString() !== b?.toString()) out.push([key, a, b]);
	}
	return out;
}

/**
 * What the revisions after byte `end` changed, from the objects their
 * cross-reference sections list. Unknown when the structure is ambiguous:
 * an object the xref does not list, but a parser would read, is how a
 * shadow attack hides a change.
 */
async function laterChanges(
	pdf: Uint8Array,
	end: number,
	after: PDFDocument,
	touched: Map<number, number[]>,
): Promise<AddedKind[]> {
	const later = new Set<number>();
	for (const [offset, objects] of touched)
		if (offset >= end) for (const n of objects) later.add(n);
	const prefix = pdf.subarray(0, end);
	const before = await loadRaw(prefix);
	crossReferences(prefix, before);
	const kinds = new Set<AddedKind>();
	const rootBefore = before.context.trailerInfo.Root;
	const rootAfter = after.context.trailerInfo.Root;
	if (
		!(rootBefore instanceof PDFRef) ||
		!(rootAfter instanceof PDFRef) ||
		rootBefore.objectNumber !== rootAfter.objectNumber ||
		before.context.trailerInfo.Encrypt?.toString() !==
			after.context.trailerInfo.Encrypt?.toString()
	)
		return ["other"];
	const role = roles(before);
	const oldObjects = objectsOf(before);
	const newObjects = objectsOf(after);
	for (const n of later) {
		const was = oldObjects.get(n);
		const now = newObjects.get(n);
		// A new object matters only through an old one that now points to it.
		if (!was || sameObject(was, now)) continue;
		const use = role.get(n);
		if (!use) continue;
		switch (use) {
			case "content":
			case "other":
			case "signature-dict":
				kinds.add("other");
				break;
			case "info":
			case "metadata":
				kinds.add("metadata");
				break;
			case "dss":
				kinds.add("signature");
				break;
			case "annotation":
			case "annotation-part":
				kinds.add("annotations");
				break;
			case "widget":
			case "widget-part":
			case "field":
				kinds.add("form");
				break;
			case "annots":
				annotationKinds(before, after, was, now, kinds);
				break;
			case "fields":
				annotationKinds(before, after, was, now, kinds, true);
				break;
			case "signature-field": {
				// Signing a prepared empty field gives it a value.
				if (
					was instanceof PDFDict &&
					now instanceof PDFDict &&
					!was.get(PDFName.of("V")) &&
					dictChanges(was, now).every(([key]) =>
						["V", "AP", "AS", "F", "MK", "DA"].includes(key),
					)
				)
					kinds.add("signature");
				else kinds.add("other");
				break;
			}
			case "page": {
				if (!(was instanceof PDFDict) || !(now instanceof PDFDict)) {
					kinds.add("other");
					break;
				}
				for (const [key, a, b] of dictChanges(was, now)) {
					if (key === "Annots") annotationKinds(before, after, a, b, kinds);
					else kinds.add("other");
				}
				break;
			}
			case "acroform":
			case "catalog": {
				if (!(was instanceof PDFDict) || !(now instanceof PDFDict)) {
					kinds.add("other");
					break;
				}
				for (const [key, a, b] of dictChanges(was, now)) {
					if (use === "acroform" && key === "Fields")
						annotationKinds(before, after, a, b, kinds, true);
					else if (use === "acroform" && key === "SigFlags")
						kinds.add("signature");
					else if (use === "acroform") kinds.add("form");
					else if (key === "AcroForm") {
						const oldForm = resolve(before, a);
						const newForm = resolve(after, b);
						annotationKinds(
							before,
							after,
							oldForm instanceof PDFDict
								? oldForm.get(PDFName.of("Fields"))
								: undefined,
							newForm instanceof PDFDict
								? newForm.get(PDFName.of("Fields"))
								: undefined,
							kinds,
							true,
						);
						if (!(a instanceof PDFRef && b instanceof PDFRef)) {
							// A form dictionary written into the catalog itself.
							if (
								oldForm instanceof PDFDict &&
								newForm instanceof PDFDict &&
								dictChanges(oldForm, newForm).some(
									([name]) => name !== "Fields" && name !== "SigFlags",
								)
							)
								kinds.add("form");
						}
					} else if (key === "DSS") kinds.add("signature");
					else if (
						key === "Metadata" ||
						key === "Version" ||
						key === "Extensions"
					)
						kinds.add("metadata");
					else kinds.add("other");
				}
				break;
			}
		}
	}
	const order: AddedKind[] = [
		"unknown",
		"other",
		"annotations",
		"form",
		"signature",
		"metadata",
	];
	return order.filter((kind) => kinds.has(kind));
}

// ---------- the check ----------

interface FoundSignature {
	field: string;
	ref: PDFRef | null;
	dict: PDFDict | null;
}

/** Signature fields with a value, from the form's field tree. */
function signatureFields(doc: PDFDocument): FoundSignature[] {
	const form = resolve(doc, doc.catalog.get(PDFName.of("AcroForm")));
	if (!(form instanceof PDFDict)) return [];
	const fields = resolve(doc, form.get(PDFName.of("Fields")));
	if (!(fields instanceof PDFArray)) return [];
	const out: FoundSignature[] = [];
	const seen = new Set<PDFObject>();
	const refs = new Set<number>();
	const queue: Array<[PDFObject, string, boolean, number]> = fields
		.asArray()
		.map((item) => [item, "", false, 0]);
	while (queue.length) {
		const [item, parentName, parentSig, depth] = queue.shift() as [
			PDFObject,
			string,
			boolean,
			number,
		];
		if (seen.has(item) || depth > 32 || seen.size > 100_000) continue;
		seen.add(item);
		const field = resolve(doc, item);
		if (!(field instanceof PDFDict)) continue;
		const partial = pdfText(field.get(PDFName.of("T")));
		const name = partial
			? parentName
				? `${parentName}.${partial}`
				: partial
			: parentName;
		const type = field.get(PDFName.of("FT"));
		const signature = type ? type === PDFName.of("Sig") : parentSig;
		const value = field.get(PDFName.of("V"));
		if (signature && value) {
			if (value instanceof PDFRef) {
				if (!refs.has(value.objectNumber)) {
					refs.add(value.objectNumber);
					const dict = doc.context.lookup(value);
					out.push({
						field: name,
						ref: value,
						dict: dict instanceof PDFDict ? dict : null,
					});
				}
			} else if (value instanceof PDFDict)
				out.push({ field: name, ref: null, dict: value });
		}
		const kids = resolve(doc, field.get(PDFName.of("Kids")));
		if (kids instanceof PDFArray)
			for (const kid of kids.asArray())
				queue.push([kid, name, signature, depth + 1]);
	}
	return out;
}

function certifiedPermission(
	doc: PDFDocument,
	found: FoundSignature,
): 1 | 2 | 3 | undefined {
	const perms = resolve(doc, doc.catalog.get(PDFName.of("Perms")));
	if (!(perms instanceof PDFDict)) return undefined;
	const docMdp = perms.get(PDFName.of("DocMDP"));
	if (
		!docMdp ||
		!(found.ref
			? docMdp instanceof PDFRef &&
				docMdp.objectNumber === found.ref.objectNumber
			: resolve(doc, docMdp) === found.dict)
	)
		return undefined;
	const references = resolve(doc, found.dict?.get(PDFName.of("Reference")));
	if (references instanceof PDFArray)
		for (const item of references.asArray()) {
			const reference = resolve(doc, item);
			if (!(reference instanceof PDFDict)) continue;
			if (reference.get(PDFName.of("TransformMethod")) !== PDFName.of("DocMDP"))
				continue;
			const params = resolve(doc, reference.get(PDFName.of("TransformParams")));
			const p =
				params instanceof PDFDict
					? resolve(doc, params.get(PDFName.of("P")))
					: undefined;
			const value = p instanceof PDFNumber ? p.asNumber() : 2;
			return value === 1 || value === 3 ? value : 2;
		}
	return 2;
}

const ALLOWED: Record<1 | 2 | 3, AddedKind[]> = {
	1: ["metadata"],
	2: ["form", "signature", "metadata"],
	3: ["form", "signature", "annotations", "metadata"],
};

/** Check one signature against the file. `analyse` reads later revisions. */
async function checkOne(
	pdf: Uint8Array,
	found: FoundSignature,
	view: PDFDocument,
	readable: boolean,
	encrypted: boolean,
	analyse: (end: number) => Promise<AddedKind[]>,
): Promise<SignatureCheck & { end: number }> {
	const dict = found.dict;
	const out: SignatureCheck & { end: number } = {
		field: found.field,
		kind: "signature",
		state: "unknown",
		revision: 0,
		end: Number.POSITIVE_INFINITY,
	};
	try {
		if (!dict) throw new Stop("empty");
		const type = dict.get(PDFName.of("Type"));
		const subFilter = dict.get(PDFName.of("SubFilter"));
		const format =
			subFilter instanceof PDFName ? subFilter.decodeText() : undefined;
		out.format = format;
		if (type === PDFName.of("DocTimeStamp") || format === "ETSI.RFC3161")
			out.kind = "timestamp";
		// The byte range: [0, a) and [b, end), with /Contents exactly between.
		const rangeValue = resolve(view, dict.get(PDFName.of("ByteRange")));
		const contentsValue = dict.get(PDFName.of("Contents"));
		// No signature bytes, or no range: a "universal signature forgery"
		// that names a signer and proves nothing.
		const contentsBytes =
			contentsValue instanceof PDFHexString ||
			contentsValue instanceof PDFString
				? contentsValue.asBytes()
				: undefined;
		if (
			!(rangeValue instanceof PDFArray) ||
			!contentsBytes ||
			!contentsBytes.some(Boolean)
		)
			throw new Stop("empty");
		const range = rangeValue.asArray().map((item) => {
			const value = resolve(view, item);
			return value instanceof PDFNumber ? value.asNumber() : Number.NaN;
		});
		if (range.every((n) => n === 0)) throw new Stop("empty");
		if (
			range.length !== 4 ||
			range.some((n) => !Number.isSafeInteger(n) || n < 0)
		)
			throw new Stop("range");
		const [first, a, b, length] = range;
		const end = b + length;
		if (first !== 0 || a < 1 || b <= a + 1 || end > pdf.length)
			throw new Stop("range");
		if (pdf[a] !== 60 || pdf[b - 1] !== 62) throw new Stop("range");
		const head = objectAround(pdf, a);
		if (
			found.ref &&
			(head.number !== found.ref.objectNumber ||
				head.generation !== found.ref.generationNumber)
		)
			throw new Stop("range");
		const raw = readRawSignature(pdf, head.body);
		if (
			!raw.contents ||
			raw.contents[0] !== a ||
			raw.contents[1] !== b ||
			!raw.byteRange ||
			raw.byteRange.length !== 4 ||
			raw.byteRange.some((n, i) => n !== range[i])
		)
			throw new Stop("range");
		if (!endsRevision(pdf, end)) throw new Stop("range");
		// The reason, place and time as signed: from the signed bytes, not
		// from a later copy of the dictionary. An encrypted file's text is
		// read through the password instead (strings there are encrypted).
		let text: PDFDict | undefined;
		if (encrypted) text = readable ? dict : undefined;
		else
			try {
				const parsed = PDFObjectParser.forBytes(
					pdf.subarray(head.body),
					PDFContext.create(),
				).parseObject();
				if (parsed instanceof PDFDict) text = parsed;
			} catch {
				text = undefined;
			}
		if (text) {
			out.reason = pdfText(text.get(PDFName.of("Reason")));
			out.location = pdfText(text.get(PDFName.of("Location")));
			out.contact = pdfText(text.get(PDFName.of("ContactInfo")));
			const m = pdfText(text.get(PDFName.of("M")));
			out.claimedTime = m ? pdfDate(m) : undefined;
		}
		out.end = end;

		const contents = hexBytes(pdf, a + 1, b - 1);
		if (!contents.some(Boolean)) throw new Stop("empty");
		const cmsEnd = elementEnd(contents, 0);
		if (contents.subarray(cmsEnd).some(Boolean))
			throw new Stop("format", "CMS");
		const cms = contents.subarray(0, cmsEnd);

		if (format === "adbe.x509.rsa_sha1") throw new Stop("format", format);
		if (
			format !== "adbe.pkcs7.detached" &&
			format !== "ETSI.CAdES.detached" &&
			format !== "adbe.pkcs7.sha1" &&
			format !== "ETSI.RFC3161"
		)
			throw new Stop("format", format ?? "?");

		const data = signedData(cms);
		const signed = new Uint8Array(a + length);
		signed.set(pdf.subarray(0, a));
		signed.set(pdf.subarray(b, end), a);

		let message: Uint8Array = signed;
		if (format === "adbe.pkcs7.sha1") {
			// The signed content is the SHA-1 hash of the byte range.
			if (data.eContentType !== OID.data || !data.eContent)
				throw new Stop("format", format);
			if (!equal(data.eContent, await digest("SHA-1", signed)))
				throw new Stop("digest");
			message = data.eContent;
			out.algorithm = "SHA-1";
		} else if (out.kind === "timestamp") {
			const info = tstInfo(data);
			if (!equal(info.hashed, await digest(info.hash, signed)))
				throw new Stop("digest");
			message = data.eContent as Uint8Array;
			out.timestamp = { time: info.time, matches: true };
		} else if (data.eContent) throw new Stop("format", "CMS");

		const result = await verifySignerInfo(data, message);
		out.algorithm = result.label;
		out.signer = signerDetails(result.cert);
		if (out.kind === "timestamp" && out.timestamp && out.signer)
			out.timestamp.authority = out.signer.name;
		const claimed = asnTime(result.signedAttributes.get(SIGNING_TIME));
		if (claimed) out.claimedTime = claimed;
		const token = attributes(data.unsignedAttrs).get(TIMESTAMP_TOKEN);
		if (token && out.kind === "signature")
			out.timestamp = await signatureTimestamp(token, data.signature);
		if (result.digestMismatch) throw new Stop("digest");
		if (!result.ok) throw new Stop("signature");

		const time = out.timestamp?.matches ? out.timestamp.time : out.claimedTime;
		if (time && out.signer)
			out.timeInValidity =
				time < out.signer.validFrom
					? "before"
					: time > out.signer.validUntil
						? "after"
						: "inside";

		// Whitespace after the last %%EOF is not a revision.
		let whole = end === pdf.length;
		if (!whole) {
			whole = true;
			for (let i = end; i < pdf.length; i++)
				if (!isSpace(pdf[i])) {
					whole = false;
					break;
				}
		}
		const permission = certifiedPermission(view, found);
		if (whole) {
			out.state = "unchanged";
			if (permission) out.certified = { permission, kept: true };
		} else {
			out.state = "added";
			let added: AddedKind[];
			try {
				added = await analyse(end);
			} catch {
				added = ["unknown"];
			}
			out.added = added;
			if (permission)
				out.certified = {
					permission,
					kept: added.every((kind) => ALLOWED[permission].includes(kind)),
				};
		}
	} catch (err) {
		if (!(err instanceof Stop)) {
			out.state = "unknown";
			out.problem = "format";
		} else if (err.problem === "digest" || err.problem === "signature") {
			out.state = "changed";
			out.problem = err.problem;
		} else {
			out.state = "unknown";
			out.problem = err.problem;
			out.detail = err.detail;
		}
		// Only a signature that was verified may name its signer and times.
		// A changed one keeps them: who signed is still worth knowing.
		if (out.state === "unknown") {
			for (const key of [
				"signer",
				"timestamp",
				"timeInValidity",
				"claimedTime",
				"reason",
				"location",
				"contact",
				"algorithm",
			] as const)
				delete out[key];
		}
	}
	return out;
}

/**
 * Check every signature in `pdf`. `password` opens an encrypted file's
 * text (reason, location); the signatures themselves are never encrypted.
 */
export async function checkSignatures(
	pdf: Uint8Array,
	password?: string,
): Promise<SignaturesReport> {
	let raw: PDFDocument;
	try {
		raw = await loadRaw(pdf);
	} catch {
		return { signatures: [], damaged: true };
	}
	const encrypted = !!raw.context.trailerInfo.Encrypt;
	let view = raw;
	let readable = !encrypted;
	if (encrypted) {
		try {
			view = await PDFDocument.load(pdf, {
				password: password ?? "",
				updateMetadata: false,
				throwOnInvalidObject: false,
				parseSpeed: Number.POSITIVE_INFINITY,
			});
			readable = true;
		} catch {
			view = raw;
		}
	}
	let found: FoundSignature[];
	try {
		found = signatureFields(view);
		if (!found.length && view !== raw) found = signatureFields(raw);
	} catch {
		return { signatures: [], damaged: true };
	}

	// The final revision's structure, read once for every signature that
	// later revisions follow.
	let structure: Promise<{
		doc: PDFDocument;
		touched: Map<number, number[]>;
	}> | null = null;
	const finalStructure = () => {
		structure ??= (async () => {
			const doc = await loadRaw(pdf);
			const touched = new Map<number, number[]>();
			crossReferences(pdf, doc, (offset, objects) => {
				touched.set(offset, [...(touched.get(offset) ?? []), ...objects]);
			});
			return { doc, touched };
		})();
		return structure;
	};
	const analyse = async (end: number) => {
		const { doc, touched } = await finalStructure();
		return laterChanges(pdf, end, doc, touched);
	};

	const checked: Array<SignatureCheck & { end: number }> = [];
	for (const item of found)
		checked.push(await checkOne(pdf, item, view, readable, encrypted, analyse));
	checked.sort((x, y) => x.end - y.end);
	const ends = [...new Set(checked.map((item) => item.end))]
		.filter(Number.isFinite)
		.sort((x, y) => x - y);
	return {
		signatures: checked.map(({ end, ...item }) => ({
			...item,
			revision: Number.isFinite(end) ? ends.indexOf(end) + 1 : 0,
		})),
	};
}
