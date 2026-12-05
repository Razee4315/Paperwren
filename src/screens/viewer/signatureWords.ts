/**
 * What the signature check says, in plain words: a state in words (never
 * a bare tick), why, and the facts the file gives. Kept apart from the
 * panel so the words can be tested without it.
 */

import { formatDate, msg, t } from "@/lib/i18n";
import type {
	AddedKind,
	CheckProblem,
	SignatureCheck,
	SignerDetails,
} from "@/lib/sign/check";
import { cleanName } from "@/lib/sign/names";

const HEADINGS: Record<SignatureCheck["state"], string> = {
	unchanged: msg("Not changed since it was signed"),
	changed: msg("Changed after signing"),
	added: msg("Signed, then more was added"),
	unknown: msg("Can't check this signature"),
};

export function stateHeading(check: SignatureCheck): string {
	return t(HEADINGS[check.state]);
}

const PROBLEMS: Record<CheckProblem, string> = {
	empty: msg(
		"This signature has no signature data, so it proves nothing about who signed.",
	),
	range: msg(
		"The part of the file this signature claims to cover doesn't match the file. This can be a sign of tampering.",
	),
	format: msg("It's stored in a way Paperwren can't check."),
	algorithm: msg("It uses a method Paperwren can't check."),
	certificate: msg(
		"The signer's certificate is missing, or isn't the one the signature names.",
	),
	digest: msg(
		"The signed part of the file was changed after signing. What it shows may not be what was signed.",
	),
	signature: msg(
		"The signature doesn't match what it signed. The file or the signature was changed.",
	),
};

const ADDED: Record<AddedKind, string> = {
	signature: msg("Another signature, or data for checking one, was added."),
	form: msg("Form fields were filled in or changed."),
	annotations: msg("Comments or marks were added or changed."),
	metadata: msg("The file's details (such as its dates) were updated."),
	other: msg("Other changes were made that can change what the pages show."),
	unknown: msg("Paperwren can't tell what was changed."),
};

const ALLOWS: Record<1 | 2 | 3, string> = {
	1: msg("The signer certified this document and allowed no changes."),
	2: msg(
		"The signer certified this document and allowed only filling in forms and signing.",
	),
	3: msg(
		"The signer certified this document and allowed filling in forms, signing and comments.",
	),
};

/** Why the state is what it is, a sentence or a few. */
export function stateLines(check: SignatureCheck): string[] {
	const out: string[] = [];
	if (check.state === "unchanged")
		out.push(t("The signed bytes are the bytes in this file."));
	else if (check.state === "added")
		out.push(
			t(
				"The part that was signed is unchanged. After signing, more was saved:",
			),
		);
	else if (check.problem) {
		out.push(t(PROBLEMS[check.problem]));
		if (
			check.detail &&
			(check.problem === "format" || check.problem === "algorithm")
		)
			out.push(t("Not supported: {name}", { name: check.detail }));
	}
	return out;
}

/** What the later revisions changed, for "Signed, then more was added". */
export function addedLines(check: SignatureCheck): string[] {
	if (check.state !== "added") return [];
	if (!check.added?.length)
		return [t("Nothing that changes the document was found.")];
	return check.added.map((kind) => t(ADDED[kind]));
}

/** What a certifying signature allows, and whether later changes kept to it. */
export function certifiedLines(check: SignatureCheck): string[] {
	if (!check.certified) return [];
	const out = [t(ALLOWS[check.certified.permission])];
	if (!check.certified.kept)
		out.push(t("Changes were made that the signer didn't allow."));
	return out;
}

/** A moment, the way the reader writes dates and times. */
export function signatureTime(date: Date): string {
	return formatDate(date, { dateStyle: "medium", timeStyle: "short" });
}

/** A certificate's day. */
export function certificateDay(date: Date): string {
	return formatDate(date, { dateStyle: "medium" });
}

/** Who signed: the name, then the organisation and the email. */
export function signerLines(signer: SignerDetails): string[] {
	return [signer.name, signer.organisation, signer.email]
		.map((line) => (line === undefined ? undefined : cleanName(line)))
		.filter((line): line is string => !!line?.trim())
		.filter((line, i, all) => all.indexOf(line) === i);
}

/** Who issued the certificate, or that its owner made it. */
export function issuerLine(signer: SignerDetails): string {
	if (signer.selfSigned) return t("Made by its owner (self-signed)");
	return [signer.issuer, signer.issuerOrganisation]
		.map((part) => (part === undefined ? undefined : cleanName(part)))
		.filter((part): part is string => !!part?.trim())
		.filter((part, i, all) => all.indexOf(part) === i)
		.join(", ");
}

export function validLine(signer: SignerDetails): string {
	return t("Valid from {from} to {until}", {
		from: certificateDay(signer.validFrom),
		until: certificateDay(signer.validUntil),
	});
}

/** Whether the signing time falls inside the certificate's dates. */
export function validityLine(check: SignatureCheck): string | undefined {
	if (!check.timeInValidity) return undefined;
	return check.timeInValidity === "inside"
		? t("The signing time is inside the certificate's dates.")
		: t("The signing time is outside the certificate's dates.");
}

/** The timestamp a signature carries, said as what it is. */
export function timestampLine(check: SignatureCheck): string | undefined {
	const stamp = check.timestamp;
	if (!stamp || check.kind === "timestamp") return undefined;
	if (!stamp.matches)
		return t("A timestamp is attached, but it doesn't match.");
	return stamp.authority
		? t("{time}, from {authority}", {
				time: signatureTime(stamp.time),
				authority: cleanName(stamp.authority),
			})
		: signatureTime(stamp.time);
}
