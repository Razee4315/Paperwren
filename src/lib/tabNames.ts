import type { OpenRequest } from "./types";

/** Where a tab's document is on this computer, or null (a copy the app
 * holds, a file from inside another one). */
export const tabPath = (request: Pick<OpenRequest, "reopen">) =>
	request.reopen.kind === "path" ? request.reopen.path : null;

/**
 * The folder of each document whose name another one has too, as little
 * of it as tells them apart: "2025" and "2026" for
 * `C:\Taxes\2025\form.pdf` and `C:\Taxes\2026\form.pdf`. Undefined where
 * the name is enough, or no folder is known.
 */
export function foldersOf(
	requests: ReadonlyArray<Pick<OpenRequest, "name" | "reopen">>,
): Array<string | undefined> {
	const named = new Map<string, number[]>();
	requests.forEach(({ name }, i) => {
		const key = name.toLowerCase();
		named.set(key, [...(named.get(key) ?? []), i]);
	});
	const out: Array<string | undefined> = requests.map(() => undefined);
	for (const same of named.values()) {
		if (same.length < 2) continue;
		const parts = same.map((i) => {
			const path = tabPath(requests[i]);
			if (!path) return null;
			const slash = path.includes("\\") ? "\\" : "/";
			return { slash, folders: path.split(slash).slice(0, -1) };
		});
		same.forEach((i, at) => {
			const own = parts[at];
			if (!own) return;
			const tail = (from: typeof own, depth: number) =>
				from.folders.slice(-depth).join(from.slash);
			let depth = 1;
			while (
				depth < own.folders.length &&
				parts.some(
					(other, j) =>
						j !== at && other && tail(other, depth) === tail(own, depth),
				)
			)
				depth++;
			out[i] = tail(own, depth) || own.slash;
		});
	}
	return out;
}

const plain = (text: string) =>
	text.normalize("NFD").replace(/\p{M}/gu, "").toLowerCase();

/** Whether every word asked for is somewhere in `text`, whatever its
 * accents and in any order. */
export function hasWords(text: string, query: string): boolean {
	const at = plain(text);
	return plain(query)
		.split(/\s+/)
		.every((word) => at.includes(word));
}
