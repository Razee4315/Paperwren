import { t } from "@/lib/i18n";
import { withFeedback } from "@/lib/taskFeedback";
import { inBackup, leftOut, useBackup } from "@/screens/notes/Backup";
import s from "./Settings.module.css";

/** Back up and Bring back, where someone moving to another device looks
 * for them. The same work as in Notes (notes/Backup.tsx). */
export function BackupCard({
	busy,
	around,
}: {
	busy: boolean;
	/** Bring back inside this: the counts on this page are read again. */
	around: (work: () => Promise<void>) => Promise<void>;
}) {
	const backup = useBackup({ begin: () => () => true, around });
	return (
		<div className={s.card}>
			<button
				type="button"
				className={s.action}
				disabled={busy}
				onClick={() => void withFeedback("notes-backup", backup.backUp)}
				data-testid="settings-backup"
			>
				<span className={s.actionText}>
					{t("Back up")}
					<span className={s.hint}>{inBackup()}</span>
					<span className={s.hint}>{leftOut()}</span>
				</span>
			</button>
			<button
				type="button"
				className={s.action}
				disabled={busy}
				onClick={() => backup.askToBringBack()}
				data-testid="settings-restore"
			>
				<span className={s.actionText}>{t("Bring back from a backup")}</span>
			</button>
			{backup.dialogs}
		</div>
	);
}
