import { type FileRef, backend } from "@/lib/backend";
import { cleanFile } from "@/lib/clean";
import { CleanError, type Cleaned, type Finding } from "@/lib/clean/types";
import { copyName } from "@/lib/fileName";
import { mimeOf } from "@/lib/formats";
import { locale, msg, t } from "@/lib/i18n";
import { holdSources } from "@/lib/openFiles";
import { copyNote } from "@/lib/protection";
import { withFeedback } from "@/lib/taskFeedback";
import { Button, Dialog, toast } from "@/ui";
import { useEffect, useRef, useState } from "react";
import s from "./FileActions.module.css";

const REFUSED = {
	signed: msg(
		"This file has a digital signature, and any change would break it. So no copy was made.",
	),
	locked: msg(
		"This file is locked with a password. Save a copy without the password first, then try again with that copy.",
	),
	unreadable: msg(
		"Paperwren can't read the hidden details of this file, so no copy was made.",
	),
} as const;
const STILL = {
	file: msg("Still in it: {list}"),
	copy: msg("Still in the copy: {list}"),
} as const;

type State =
	| { step: "looking" }
	| { step: "refused"; why: keyof typeof REFUSED }
	| { step: "found"; made: Cleaned }
	| { step: "saved"; made: Cleaned; name: string; file: FileRef | null };

/** One row for each label, whatever it was said to be. */
function rowsOf(found: Finding[]): Array<[string, string]> {
	const rows = new Map<string, string[]>();
	for (const { label, value } of found) {
		const said = rows.get(label) ?? [];
		rows.set(label, said);
		const text =
			value instanceof Date
				? value.toLocaleString(locale(), {
						dateStyle: "medium",
						timeStyle: "short",
					})
				: value;
		if (text && !said.includes(text)) said.push(text);
	}
	return (
		[...rows]
			.map(([label, said]): [string, string] => [t(label), said.join(" · ")])
			// What has nothing to show comes last.
			.sort((a, b) => Number(!a[1]) - Number(!b[1]))
	);
}

/**
 * What a file says about its maker besides what it shows (who, where,
 * when, with what), and a copy without it. The copy is made first, so
 * the list is what was really taken out; the file itself is not touched.
 */
export function HiddenDetails({
	file,
	onClose,
}: {
	file: FileRef;
	onClose: () => void;
}) {
	const [state, setState] = useState<State>({ step: "looking" });
	const [busy, setBusy] = useState(false);
	const busyRef = useRef(false);
	const fileRef = useRef(file);

	useEffect(() => {
		let gone = false;
		const release = holdSources([fileRef.current.reopen]);
		const controller = new AbortController();
		// After the dialog is drawn: a long file takes a moment.
		const wait = setTimeout(async () => {
			const { reopen, format } = fileRef.current;
			let next: State;
			try {
				const bytes = new Uint8Array(
					await backend.read(reopen, controller.signal),
				);
				if (gone) return;
				next = { step: "found", made: await cleanFile(bytes, format) };
			} catch (err) {
				next = {
					step: "refused",
					why: err instanceof CleanError ? err.reason : "unreadable",
				};
			}
			if (!gone) setState(next);
		}, 50);
		return () => {
			gone = true;
			clearTimeout(wait);
			controller.abort();
			release();
		};
	}, []);

	const once = async (action: () => Promise<void>, failure: string) => {
		if (busyRef.current) return;
		busyRef.current = true;
		setBusy(true);
		try {
			await withFeedback("hidden-details", action);
		} catch {
			toast(failure);
		} finally {
			busyRef.current = false;
			setBusy(false);
		}
	};
	const save = (made: Cleaned) =>
		once(async () => {
			const { name, format } = fileRef.current;
			const saved = await backend.saveFile(
				copyName(name, t("no details")),
				made.bytes,
				mimeOf(format, name),
				[fileRef.current.reopen],
			);
			if (!saved) return;
			setState({
				step: "saved",
				made,
				name: saved.name,
				file: saved.reopen
					? { name: saved.name, format, reopen: saved.reopen }
					: null,
			});
		}, t("Couldn't save a copy. Try another folder, or free some space."));

	const nothing = state.step === "found" && !state.made.found.length;
	const can =
		state.step === "saved" && state.file ? backend.abilities(state.file) : null;
	const note =
		state.step === "found" && state.made.limits ? copyNote("limits") : null;
	const done = (
		<Button onClick={onClose} data-testid="hidden-done">
			{t("Done")}
		</Button>
	);
	return (
		<Dialog
			open
			title={t("Remove hidden details")}
			onClose={() => !busyRef.current && onClose()}
			testId="hidden-details"
			actions={
				state.step === "saved" ? (
					<>
						{can?.share && !can.shareIsDownload && (
							<Button
								variant="ghost"
								disabled={busy}
								onClick={() =>
									once(
										() => backend.share(state.file as FileRef),
										t(
											"Couldn't share this file. Save a copy and send that instead.",
										),
									)
								}
								data-testid="hidden-share"
							>
								{t("Share")}
							</Button>
						)}
						{done}
					</>
				) : state.step === "refused" || nothing ? (
					done
				) : (
					<>
						<Button variant="ghost" onClick={onClose} disabled={busy}>
							{t("Cancel")}
						</Button>
						<Button
							disabled={busy || state.step !== "found"}
							aria-busy={busy || undefined}
							onClick={() => state.step === "found" && save(state.made)}
							data-testid="hidden-save"
						>
							{t("Save a copy")}
						</Button>
					</>
				)
			}
		>
			<div className={s.hidden}>
				<p aria-live="polite" data-testid="hidden-status">
					{state.step === "looking"
						? t("Working…")
						: state.step === "refused"
							? t(REFUSED[state.why])
							: state.step === "saved"
								? t("Saved as {name}", { name: state.name })
								: nothing
									? t("No hidden details were found in this file.")
									: t("Whoever gets this file can also read this in it:")}
				</p>
				{state.step === "found" && !nothing && (
					<dl className={s.details}>
						{rowsOf(state.made.found).map(([label, value]) => (
							<div key={label}>
								<dt>{label}</dt>
								<dd>
									<bdi>{value || t("Found")}</bdi>
								</dd>
							</div>
						))}
					</dl>
				)}
				{state.step === "found" && !nothing && (
					<p>
						{t("The copy won't have any of it. Your own file stays as it is.")}
					</p>
				)}
				{state.step === "saved" && (
					<p data-testid="hidden-removed">
						{t("Not in the copy: {list}", {
							list: rowsOf(state.made.found)
								.map(([label]) => label)
								.join(" · "),
						})}
					</p>
				)}
				{(state.step === "found" || state.step === "saved") &&
					state.made.stays.length > 0 && (
						<p data-testid="hidden-stays">
							{t(nothing ? STILL.file : STILL.copy, {
								list: state.made.stays.map((x) => t(x)).join(" · "),
							})}
						</p>
					)}
				{note && !nothing && <p>{note}</p>}
			</div>
		</Dialog>
	);
}
