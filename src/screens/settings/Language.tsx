import { LANGUAGES, type LanguageSetting, t } from "@/lib/i18n";
import { useSetting, useUpdateSetting } from "@/state/settings";
import s from "./Settings.module.css";

// By their own names, as readers look for them: the Latin alphabet
// first, then each other script. The order stays put when one is chosen.
const byName = new Intl.Collator("en").compare;
const SORTED = [...LANGUAGES].sort(([, a], [, b]) => byName(a, b));

export default function Language() {
	const language = useSetting("language");
	const update = useUpdateSetting();
	const languages: Array<[LanguageSetting, string]> = [
		["system", t("Same as the device")],
		...SORTED,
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
							onClick={() => update("language", value)}
							data-testid={`language-${value}`}
						>
							<i className={s.radio} />
							{/* Each language is written in its own script and direction. */}
							<span lang={value === "system" ? undefined : value} dir="auto">
								{name}
							</span>
						</button>
					))}
				</div>
			</div>
		</div>
	);
}
