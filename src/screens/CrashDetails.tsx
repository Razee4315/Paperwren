import { t } from "@/lib/i18n";
import { Button, Dialog, toast } from "@/ui";
import s from "./CrashDetails.module.css";

/** What the Android shell knows about how the last run ended, shown when
 * the reader asks. The report is the shell's, in English and already
 * stripped (MainActivity.crashContext): this is all of it, as it would
 * be shared. */
export default function CrashDetails({
	report,
	onClose,
}: { report: string; onClose: () => void }) {
	const extras = window.__paperwrenAndroidExtras;
	return (
		<Dialog
			open
			title={t("Paperwren closed unexpectedly")}
			description={t(
				"No file names and no words from your documents are in here. Nothing is sent unless you share it.",
			)}
			onClose={onClose}
			testId="crash-details"
			actions={
				<>
					<Button
						variant="ghost"
						onClick={() =>
							toast(
								extras?.copyCrashReport?.()
									? t("Copied")
									: t("Couldn't copy. Please try again."),
							)
						}
						data-testid="crash-copy"
					>
						{t("Copy")}
					</Button>
					<Button
						variant="ghost"
						onClick={() => extras?.shareCrashReport?.()}
						data-testid="crash-share"
					>
						{t("Share")}
					</Button>
					<Button onClick={onClose} data-testid="crash-close">
						{t("Close")}
					</Button>
				</>
			}
		>
			<pre className={s.report} dir="ltr">
				{report}
			</pre>
		</Dialog>
	);
}
