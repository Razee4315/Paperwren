import { t } from "@/lib/i18n";
import { canUpdate } from "@/lib/updates";
import { Copy } from "lucide-react";
import s from "./Settings.module.css";
import { copy } from "./copy";

const PRIVACY_POLICY = "razee4315.github.io/Paperwren/privacy";

export default function Privacy() {
	return (
		<div className={s.card}>
			<div className={s.prose}>
				<p>
					{window.__paperwrenAndroidExtras?.liveCamera
						? t(
								"Paperwren works offline with no ads, accounts or analytics. It asks for camera access only when you choose to take a photo.",
							)
						: canUpdate
							? t(
									"Paperwren goes online only to check for updates, and only if you allow it. It has no ads, no accounts and no analytics, and it asks for no permissions.",
								)
							: t(
									"Paperwren never connects to the internet. It has no ads, no accounts and no analytics, and it asks for no permissions.",
								)}
				</p>
				<p>
					{t(
						"Your files are read on this device. Clear recent files and PDF marks in Settings. Delete notes in Notes. Back up what you need before uninstalling. On a computer, app data may remain.",
					)}
				</p>
			</div>
			{/* The app opens no web pages: the address is there to copy. */}
			<button
				type="button"
				className={s.action}
				onClick={() => copy(`https://${PRIVACY_POLICY}`, t("Link copied"))}
				data-testid="privacy-policy"
			>
				<span className={s.actionText}>
					{t("Privacy policy")}
					<span className={s.hint} dir="ltr">
						{PRIVACY_POLICY}
					</span>
				</span>
				<Copy size={18} role="img" aria-label={t("Copy link")} />
			</button>
		</div>
	);
}
