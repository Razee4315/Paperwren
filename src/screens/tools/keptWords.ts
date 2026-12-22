import { t } from "@/lib/i18n";
import { type KeptEntry, type KeptKind, MAX_KEPT } from "@/lib/signatures";

/** What is said when a kind is full, and how to make room. */
export function fullWords(kind: KeptKind): string {
	return kind === "stamp"
		? t(
				"{n} stamps are saved, the most there can be. Delete one in the list to save another.",
				{ n: MAX_KEPT },
			)
		: kind === "initials"
			? t(
					"{n} initials are saved, the most there can be. Delete one in the list to save another.",
					{ n: MAX_KEPT },
				)
			: t(
					"{n} signatures are saved, the most there can be. Delete one in the list to save another.",
					{ n: MAX_KEPT },
				);
}

/** A kept one's label and alt text: its name, or its kind and place in
 * the list (from 1, newest first). */
export function keptLabel(kind: KeptKind, entry: KeptEntry, n: number) {
	if (entry.name) return entry.name;
	return kind === "stamp"
		? t("Stamp {n}", { n })
		: kind === "initials"
			? t("Initials {n}", { n })
			: t("Signature {n}", { n });
}
