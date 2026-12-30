export const REPO = "Razee4315/Paperwren";
export const PAGE = `https://github.com/${REPO}/releases/latest`;
const FILES = {
	android: /-android\.apk$/,
	androidArm: /-android-arm64\.apk$/,
	windows: /_x64-setup\.exe$/,
	mac: /_universal\.dmg$/,
	linux: /_amd64\.AppImage$/,
	deb: /_amd64\.deb$/,
	rpm: /\.x86_64\.rpm$/,
};
export type Platform = keyof typeof FILES;
export type Download = { url: string; size: string };
type Asset = { name: string; size: number; browser_download_url: string; state: string };
export type Release = {
	tag_name: string;
	published_at: string;
	assets: Asset[];
	draft: boolean;
	prerelease: boolean;
};
const platforms = Object.keys(FILES) as Platform[];

/** Avoid showing notes for unreleased work when the published tag is
 * missing from this checkout's changelog. */
export function changelogEntries(markdown: string, version: string, count: number) {
	const parts = markdown.split(/^## /m).slice(1);
	const first = parts.findIndex((part) => part.split("\n")[0]?.trim() === version);
	return first < 0 ? [] : parts.slice(first, first + count);
}

/** Offline previews know the source version but no release date or sizes. */
export function offlineRelease(version: string) {
	const downloads = Object.fromEntries(
		platforms.map((k) => [k, { url: PAGE, size: "" }]),
	) as Record<Platform, Download>;
	return { version, date: undefined, downloads };
}

export function publishedRelease(release: Release, expected?: string) {
	if (
		release.draft !== false ||
		release.prerelease !== false ||
		typeof release.tag_name !== "string" ||
		!/^v\d+\.\d+\.\d+$/.test(release.tag_name) ||
		typeof release.published_at !== "string" ||
		!/^\d{4}-\d{2}-\d{2}T/.test(release.published_at) ||
		!Number.isFinite(Date.parse(release.published_at))
	) {
		throw new Error("Invalid release metadata");
	}
	const version = release.tag_name.slice(1);
	if (expected && version !== expected) {
		throw new Error(`Expected release ${expected}, got ${version}`);
	}
	const base = `https://github.com/${REPO}/releases/download/${release.tag_name}/`;
	// Match scripts/release.py's inventory check. An older binary can
	// have the correct suffix and a URL under the current release tag.
	const filenameVersion = new RegExp(`[-_]v?${version.replaceAll(".", "\\.")}[-_]`);
	const downloads = {} as Record<Platform, Download>;
	for (const platform of platforms) {
		const matches = release.assets.filter((a) => FILES[platform].test(a.name));
		const file = matches[0];
		if (
			!file ||
			matches.length !== 1 ||
			file.state !== "uploaded" ||
			!/^paperwren[0-9a-z._-]+$/i.test(file.name) ||
			!filenameVersion.test(file.name) ||
			!Number.isSafeInteger(file.size) ||
			file.size <= 0 ||
			file.browser_download_url !== base + encodeURIComponent(file.name)
		) {
			throw new Error(`Missing or invalid ${platform} download`);
		}
		downloads[platform] = {
			url: file.browser_download_url,
			size: `${(file.size / 1048576).toFixed(1)} MB`,
		};
	}
	return { version, date: release.published_at.slice(0, 10), downloads };
}
