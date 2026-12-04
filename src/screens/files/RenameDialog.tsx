import { type FileRef, backend } from "@/lib/backend";
import { joinName, nameProblem, splitName } from "@/lib/fileName";
import { t } from "@/lib/i18n";
import { renameRefusal } from "@/lib/rename";
import type { Reopen } from "@/lib/types";
import { useRecentsActions } from "@/state/recents";
import { Button, Dialog, toast } from "@/ui";
import { useEffect, useRef, useState } from "react";
import s from "./FileActions.module.css";

/**
 * Give a file a new name. The extension stays as it is, so a file
 * keeps opening as what it is. On a desktop the file itself is renamed
 * in its folder (never over another file); on a phone a document the
 * app may rename is renamed where it is. A copy the app holds can only
 * take a new name in the app, and the dialog says so before and after:
 * the original keeps its own. A refused rename changes nothing.
 */
export function RenameDialog({
	file,
	id,
	onClose,
	onRenamed,
}: {
	file: FileRef;
	/** Its id in recents. */
	id: string;
	onClose: () => void;
	/** The file now has `name`, at `reopen`, known in recents as `id`. */
	onRenamed?: (name: string, reopen: Reopen, id: string) => void;
}) {
	const recents = useRecentsActions();
	const [stem0, ext] = splitName(file.name);
	const [stem, setStem] = useState(stem0);
	const [busy, setBusy] = useState(false);
	const busyRef = useRef(false);
	const alive = useRef(true);
	const [error, setError] = useState<string | null>(null);
	const problem = nameProblem(stem, ext);
	const inAppOnly = !backend.abilities(file).renameOriginal;

	useEffect(() => {
		alive.current = true;
		return () => {
			alive.current = false;
		};
	}, []);

	const handleClose = () => {
		if (busyRef.current) return;
		onClose();
	};

	const submit = async () => {
		if (busyRef.current) return;
		if (problem) {
			setError(t(problem));
			return;
		}
		const name = joinName(stem, ext);
		if (name === file.name) {
			onClose();
			return;
		}
		busyRef.current = true;
		setBusy(true);
		let done: Awaited<ReturnType<typeof backend.rename>>;
		try {
			done = await backend.rename(file, name);
		} catch (err) {
			// Nothing was renamed: the old name stays everywhere.
			busyRef.current = false;
			if (alive.current) {
				setError(t(renameRefusal(err)));
				setBusy(false);
			}
			return;
		}
		busyRef.current = false;
		const now = recents.rename(id, done.name, done.reopen);
		onRenamed?.(done.name, done.reopen, now);
		toast(
			done.original
				? t("Renamed to {name}", { name: done.name })
				: t(
						"Renamed to {name} in Paperwren. The original file keeps its name.",
						{
							name: done.name,
						},
					),
		);
		if (alive.current) onClose();
	};

	return (
		<Dialog
			open
			title={t("Rename")}
			onClose={handleClose}
			testId="rename"
			actions={
				<>
					<Button variant="ghost" onClick={handleClose} disabled={busy}>
						{t("Cancel")}
					</Button>
					<Button
						onClick={submit}
						disabled={busy || !!problem}
						aria-busy={busy || undefined}
						data-testid="rename-go"
					>
						{busy ? t("Loading") : t("Rename")}
					</Button>
				</>
			}
		>
			<form
				className={s.renameForm}
				onSubmit={(e) => {
					e.preventDefault();
					submit();
				}}
			>
				<div className={s.renameField}>
					<input
						className={s.input}
						dir="auto"
						autoComplete="off"
						spellCheck={false}
						// biome-ignore lint/a11y/noAutofocus: the dialog exists to type a name
						autoFocus
						onFocus={(e) => e.currentTarget.select()}
						aria-describedby="rename-status"
						value={stem}
						onChange={(e) => {
							setStem(e.target.value);
							setError(null);
						}}
						aria-label={t("New name")}
						aria-invalid={!!(error || problem) || undefined}
						data-testid="rename-input"
					/>
					{ext && (
						<span className={s.renameExt} dir="ltr">
							{ext}
						</span>
					)}
				</div>
				{inAppOnly && (
					<p className={s.renameNote} data-testid="rename-in-app">
						{t(
							"This changes the name in Paperwren only. The original file keeps its name.",
						)}
					</p>
				)}
				<p
					id="rename-status"
					className={s.renameError}
					aria-live="polite"
					data-testid="rename-error"
				>
					{error ?? (problem ? t(problem) : "")}
				</p>
			</form>
		</Dialog>
	);
}
