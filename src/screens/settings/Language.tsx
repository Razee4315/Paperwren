import { LANGUAGES, type LanguageSetting, t } from "@/lib/i18n";
import { useSetting, useUpdateSetting } from "@/state/settings";
import { Check } from "lucide-react";
import s from "./Settings.module.css";

export default function Language() {
	const language = useSetting("language");
	const update = useUpdateSetting();
	const languages: Array<[LanguageSetting, string]> = [
		["system", t("Same as the device")],
		...LANGUAGES,
	];
	return (
		<div className={s.card}>
			<div className={s.field}>
				<span className={s.label} id="language-label">
					{t("Language")}
				</span>
				<span className={s.fieldHint}>
					{t(
						"The language of Paperwren's own buttons and messages. Your documents are shown as they are.",
					)}
				</span>
				<div
					className={s.choices}
					role="radiogroup"
					aria-labelledby="language-label"
				>
					{languages.map(([value, name]) => (
						<button
							type="button"
							key={value}
							// biome-ignore lint/a11y/useSemanticElements: a list of choices styled as rows, ARIA radio semantics
							role="radio"
							aria-checked={language === value}
							className={s.choice}
							// Each language is written in its own script and direction.
							lang={value === "system" ? undefined : value}
							dir="auto"
							onClick={() => update("language", value)}
							data-testid={`language-${value}`}
						>
							{name}
							{language === value && <Check size={18} />}
						</button>
					))}
				</div>
			</div>
		</div>
	);
}
