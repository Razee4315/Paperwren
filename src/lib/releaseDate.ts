/**
 * The day a version came out, for Settings, About: the line
 * `<!-- released: 2026-12-31 -->` under its heading in CHANGELOG.md. From
 * a file in the repository and never the clock of the build, so that the
 * same source always builds the same app. Empty where the line is missing.
 */
export function releaseDate(changelog: string, version: string): string {
	const part = changelog
		.split(/^## /m)
		.find((one) => one.split("\n")[0].trim() === version);
	return /<!-- released: (\d{4}-\d{2}-\d{2}) -->/.exec(part ?? "")?.[1] ?? "";
}
