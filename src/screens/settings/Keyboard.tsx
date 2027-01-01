import { t } from "@/lib/i18n";
import { Sheet } from "@/ui";
import { ChevronRight } from "lucide-react";
import { Suspense, lazy, useState } from "react";
import s from "./Settings.module.css";

const ShortcutList = lazy(() =>
	import("./ShortcutList").then((m) => ({ default: m.ShortcutList })),
);

export default function Keyboard() {
	const [keysOpen, setKeysOpen] = useState(false);
	return (
		<>
			<div className={s.card}>
				<button
					type="button"
					className={s.action}
					onClick={() => setKeysOpen(true)}
					data-testid="shortcuts-open"
				>
					<span className={s.actionText}>
						{t("Keyboard shortcuts")}
						<span className={s.hint}>
							{t("Change any of them, or press ? while reading to see them")}
						</span>
					</span>
					<ChevronRight size={18} className="pw-flip" />
				</button>
			</div>
			<Sheet
				open={keysOpen}
				title={t("Keyboard shortcuts")}
				onClose={() => setKeysOpen(false)}
				wide
				testId="shortcuts-sheet"
			>
				{keysOpen && (
					<Suspense fallback={null}>
						<ShortcutList editable />
					</Suspense>
				)}
			</Sheet>
		</>
	);
}
