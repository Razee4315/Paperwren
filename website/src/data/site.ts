/** One file people can install, straight from the latest release. */
export interface Download {
	url: string;
	/** "23.2 MB", or empty when it is not known. */
	size: string;
}
export type Platform = "android" | "androidArm" | "windows" | "mac" | "linux" | "deb" | "rpm";

const REPO = "Razee4315/Paperwren";
const PAGE = `https://github.com/${REPO}/releases/latest`;
const FILES: Record<Platform, RegExp> = {
	android: /-android\.apk$/,
	androidArm: /-android-arm64\.apk$/,
	windows: /_x64-setup\.exe$/,
	mac: /_universal\.dmg$/,
	linux: /_amd64\.AppImage$/,
	deb: /_amd64\.deb$/,
	rpm: /\.x86_64\.rpm$/,
};

/** The newest release, read when the site is built, so the version, the
 * sizes and the download links are never out of date. Without an answer
 * the buttons lead to the release page and no size is claimed. */
async function newest() {
	const downloads = Object.fromEntries(
		Object.keys(FILES).map((k) => [k, { url: PAGE, size: "" }]),
	) as Record<Platform, Download>;
	const found = { version: "1.13.0", date: "2026-12-22", downloads };
	try {
		const token = process.env.GITHUB_TOKEN;
		const answer = await fetch(`https://api.github.com/repos/${REPO}/releases/latest`, {
			headers: { Accept: "application/vnd.github+json", ...(token ? { Authorization: `Bearer ${token}` } : {}) },
			signal: AbortSignal.timeout(15000),
		});
		if (!answer.ok) throw new Error(String(answer.status));
		const release = (await answer.json()) as {
			tag_name: string;
			published_at: string;
			assets: Array<{ name: string; size: number; browser_download_url: string }>;
		};
		found.version = release.tag_name.replace(/^v/, "");
		found.date = release.published_at.slice(0, 10);
		for (const [k, name] of Object.entries(FILES)) {
			const file = release.assets.find((a) => name.test(a.name));
			if (file)
				downloads[k as Platform] = {
					url: file.browser_download_url,
					size: `${(file.size / 1048576).toFixed(1)} MB`,
				};
		}
	} catch (error) {
		console.warn(`The latest release could not be read (${error}): links go to the release page.`);
	}
	return found;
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
