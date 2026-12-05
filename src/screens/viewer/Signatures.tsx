/**
 * The Signatures panel of a PDF: each digital signature checked on this
 * device when the reader asks, and said in words. It loads, with the
 * checker's worker, only when opened.
 */

import { t, tn } from "@/lib/i18n";
import {
	CHECK_LIMIT,
	type SignatureCheck,
	type SignaturesReport,
	checkInWorker,
} from "@/lib/sign/check";
import { useDelayed } from "@/lib/useDelayed";
import { Button, Spinner } from "@/ui";
import {
	FileCheck2,
	FilePlus2,
	FileQuestion,
	FileX2,
	type LucideIcon,
} from "lucide-react";
import { useEffect, useId, useRef, useState } from "react";
import s from "./Signatures.module.css";
import {
	addedLines,
	certifiedLines,
	issuerLine,
	signatureTime,
	signerLines,
	stateHeading,
	stateLines,
	timestampLine,
	validLine,
	validityLine,
} from "./signatureWords";

type Step =
	| { at: "checking" }
	| { at: "done"; report: SignaturesReport }
	| { at: "large" }
	| { at: "failed" };

const ICONS: Record<SignatureCheck["state"], LucideIcon> = {
	unchanged: FileCheck2,
	changed: FileX2,
	added: FilePlus2,
	unknown: FileQuestion,
};

export default function Signatures({
	read,
	size,
	password,
}: {
	/** The file's bytes, as it is on disk (read only when checking). */
	read: () => Promise<Uint8Array>;
	size: number;
	/** The password it was opened with: an encrypted file's reason and
	 * place are read with it. */
	password?: string;
}) {
	const [step, setStep] = useState<Step>({ at: "checking" });
	const [attempt, setAttempt] = useState(0);
	const readRef = useRef(read);
	readRef.current = read;
	const passwordRef = useRef(password);
	passwordRef.current = password;
	// biome-ignore lint/correctness/useExhaustiveDependencies: a new attempt checks again
	useEffect(() => {
		const control = new AbortController();
		setStep({ at: "checking" });
		if (size > CHECK_LIMIT) {
			setStep({ at: "large" });
			return;
		}
		(async () => {
			const bytes = await readRef.current();
			if (control.signal.aborted) return;
			const report = await checkInWorker(
				bytes,
				passwordRef.current,
				control.signal,
			);
			if (!control.signal.aborted) setStep({ at: "done", report });
		})().catch(() => {
			if (!control.signal.aborted) setStep({ at: "failed" });
		});
		return () => control.abort();
	}, [attempt, size]);
	const slow = useDelayed(step.at === "checking");

	if (step.at === "checking")
		return (
			<div
				className={s.waiting}
				aria-busy="true"
				data-testid="signatures-checking"
			>
				{slow && <Spinner label={t("Checking signatures")} />}
			</div>
		);
	if (step.at === "large" || step.at === "failed")
		return (
			<div className={s.panel}>
				<p className={s.message} role="alert" data-testid="signatures-failed">
					{step.at === "large"
						? t("This file is too large to check on this device.")
						: t("Couldn't check the signatures.")}
				</p>
				{step.at === "failed" && (
					<Button
						variant="ghost"
						onClick={() => setAttempt((n) => n + 1)}
						data-testid="signatures-retry"
					>
						{t("Try again")}
					</Button>
				)}
			</div>
		);
	const { report } = step;
	return (
		<div className={s.panel} data-testid="signatures">
			{report.damaged ? (
				<p className={s.message} data-testid="signatures-none">
					{t(
						"This file's structure can't be read, so its signatures can't be checked.",
					)}
				</p>
			) : !report.signatures.length ? (
				<p className={s.message} data-testid="signatures-none">
					{t("No digital signatures were found in this PDF.")}
				</p>
			) : (
				<>
					<p className={s.count}>
						{tn(
							report.signatures.length,
							"{n} signature, checked on this device",
							"{n} signatures, checked on this device",
						)}
					</p>
					{report.signatures.map((check, i) => (
						<SignatureCard key={i} check={check} />
					))}
				</>
			)}
			<p className={s.note}>
				{t(
					"Paperwren checks whether a signed file was changed. It can't confirm who the signer is: it has no list of trusted certificate authorities, and it can't check whether a certificate was revoked, as it doesn't go online.",
				)}
			</p>
		</div>
	);
}

function SignatureCard({ check }: { check: SignatureCheck }) {
	const headingId = useId();
	const Icon = ICONS[check.state];
	const facts: Array<[string, string | string[], string?]> = [];
	if (check.signer) {
		facts.push([
			check.kind === "timestamp" ? t("Time stamped by") : t("Signed by"),
			signerLines(check.signer),
			"signature-signer",
		]);
		facts.push([t("Issued by"), issuerLine(check.signer), "signature-issuer"]);
		facts.push([t("Certificate"), validLine(check.signer)]);
	}
	if (check.kind === "timestamp" && check.timestamp)
		facts.push([t("Time"), signatureTime(check.timestamp.time)]);
	else if (check.claimedTime)
		facts.push([
			t("Signing time"),
			[
				signatureTime(check.claimedTime),
				t("As claimed by the signer's software"),
			],
		]);
	const stamp = timestampLine(check);
	if (stamp)
		facts.push([
			t("Timestamp"),
			check.timestamp?.matches
				? [stamp, t("The time authority itself isn't confirmed on this device")]
				: stamp,
		]);
	const validity = validityLine(check);
	if (check.reason) facts.push([t("Reason"), check.reason]);
	if (check.location) facts.push([t("Place"), check.location]);
	if (check.contact) facts.push([t("Contact details"), check.contact]);
	if (check.algorithm) facts.push([t("Method"), check.algorithm]);
	if (check.field) facts.push([t("Field"), check.field]);
	const added = addedLines(check);
	const certified = certifiedLines(check);

	return (
		<section
			className={s.card}
			data-state={check.state}
			aria-labelledby={headingId}
			data-testid="signature-check"
		>
			<h3 className={s.state} id={headingId}>
				<Icon size={20} aria-hidden="true" />
				<span data-testid="signature-state">
					{check.kind === "timestamp"
						? `${t("Document timestamp")}: ${stateHeading(check)}`
						: stateHeading(check)}
				</span>
			</h3>
			{stateLines(check).map((line) => (
				<p key={line} className={s.why}>
					{line}
				</p>
			))}
			{added.length > 0 && (
				<ul className={s.added} data-testid="signature-added">
					{added.map((line) => (
						<li key={line}>{line}</li>
					))}
				</ul>
			)}
			{certified.map((line) => (
				<p key={line} className={s.why}>
					{line}
				</p>
			))}
			{facts.length > 0 && (
				<dl className={s.facts}>
					{facts.map(([label, value, testId]) => (
						<div key={label}>
							<dt>{label}</dt>
							<dd data-testid={testId}>
								{(Array.isArray(value) ? value : [value]).map((line, i) =>
									i === 0 ? (
										<span key={line} dir="auto" className={s.first}>
											{line}
										</span>
									) : (
										<span key={line} dir="auto" className={s.more}>
											{line}
										</span>
									),
								)}
							</dd>
						</div>
					))}
				</dl>
			)}
			{validity && <p className={s.why}>{validity}</p>}
		</section>
	);
}
