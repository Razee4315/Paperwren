import { backend } from "@/lib/backend";
import { isLinux, ownsFrame, sharesFrame } from "@/lib/env";
import { t } from "@/lib/i18n";
import { toast } from "@/ui";
import { ExternalLink } from "lucide-react";
import s from "./Settings.module.css";

/** Making Paperwren the app a double-click opens, on a computer: the
 * system decides that, so this leads to where it is asked. */
export function DefaultApp() {
	if (ownsFrame)
		return (
			<div className={s.card}>
				<button
					type="button"
					className={s.action}
					onClick={() =>
						void backend
							.openDefaultApps()
							.catch(() =>
								toast(
									t(
										"Couldn't open it. In Windows Settings, choose Apps, then Default apps.",
									),
								),
							)
					}
					data-testid="default-app"
				>
					<span className={s.actionText}>
						{t("Open PDFs with Paperwren")}
						<span className={s.hint}>
							{t(
								"Shows the Windows page where you choose the app that opens your files.",
							)}
						</span>
					</span>
					<ExternalLink size={18} className="pw-flip" aria-hidden="true" />
				</button>
			</div>
		);
	if (!sharesFrame && !isLinux) return null;
	return (
		<div className={s.card}>
			<div className={s.identity} data-testid="default-app">
				<span className={s.actionText}>
					{t("Open PDFs with Paperwren")}
					<span className={s.hint}>
						{sharesFrame
							? t(
									"To open documents with Paperwren by a double-click, select one in Finder, choose File, then Get Info, and pick Paperwren under Open with.",
								)
							: t(
									"To open documents with Paperwren by a double-click, right-click one in your file manager, choose Open with, and make Paperwren the default.",
								)}
					</span>
				</span>
			</div>
		</div>
	);
}
