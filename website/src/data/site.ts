import manifest from "../../../package.json";
import { PAGE, REPO, type Release, offlineRelease, publishedRelease } from "./release";
export type { Download, Platform } from "./release";

/** The newest release, read when the site is built, so the version, the
 * sizes and the download links are never out of date. Without an answer
 * the buttons lead to the release page and no size is claimed. */
async function newest() {
	const expected = process.env.PAPERWREN_EXPECTED_VERSION;
	try {
		const token = process.env.GITHUB_TOKEN;
		const answer = await fetch(`https://api.github.com/repos/${REPO}/releases/latest`, {
			headers: { Accept: "application/vnd.github+json", ...(token ? { Authorization: `Bearer ${token}` } : {}) },
			signal: AbortSignal.timeout(15000),
		});
		if (!answer.ok) throw new Error(String(answer.status));
		return publishedRelease((await answer.json()) as Release, expected);
	} catch (error) {
		// A release-triggered deployment must never publish stale links.
		if (expected) throw error;
		console.warn(`The latest release could not be read (${error}): links go to the release page.`);
		return offlineRelease(manifest.version);
	}
}
const latest = await newest();

export const SITE = {
	name: "Paperwren",
	tagline: "Open anything. Instantly.",
	/** What a search result shows: what it is, for whom, and why. */
	title: "Paperwren: free offline PDF and Office viewer",
	description:
		"Open PDF, Word, Excel and PowerPoint files, and sign, fill in, scan or merge PDFs, on Android, Windows, Mac and Linux. Free, offline, no account, no ads.",
	repo: `https://github.com/${REPO}`,
	releases: PAGE,
	issues: `https://github.com/${REPO}/issues`,
	email: "saqlainrazee@gmail.com",
	security: `https://github.com/${REPO}/security/advisories/new`,
	...latest,
};

/** Internal link that respects the deploy base path. */
export function url(path: string): string {
	const base = import.meta.env.BASE_URL.replace(/\/$/, "");
	return `${base}${path}`;
}
