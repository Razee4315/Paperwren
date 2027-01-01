import { t } from "./i18n";

/**
 * Why there is no copy, in words that are true. Another folder, or more
 * space, helps only when the copy was made and could not be written
 * (`writing`): said about anything else, it sends people looking for a
 * fault their device does not have.
 */
export function copyFailure(err: unknown, writing = false): string {
	if (writing)
		return t("Couldn't save a copy. Try another folder, or free some space.");
	const said = err as { reason?: unknown; file?: unknown } | null;
	switch (err instanceof Error && said?.reason) {
		case "password":
			return t("This PDF's password is needed to save a copy");
		case "unread":
			if (typeof said?.file === "string")
				return t("{name} couldn't be read", { name: said.file });
			break;
		case "corrupt":
			return t("This PDF is damaged, so it can't be copied as it is.");
		case "flatten":
			return t(
				"Couldn’t flatten the form. Try again or keep the fields editable.",
			);
	}
	return t("Couldn't make the copy");
}
