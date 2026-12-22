import type { FileFormat } from "../formats";
import { cleanPicture, pictureKind } from "./pictures";
import { CleanError, type Cleaned, Findings } from "./types";

/** A copy of the file without its hidden details, and what they were. */
export async function cleanFile(
	bytes: Uint8Array,
	format: FileFormat,
): Promise<Cleaned> {
	if (format === "pdf") return (await import("./pdf")).cleanPdf(bytes);
	if (format === "image") {
		if (!pictureKind(bytes)) throw new CleanError("unreadable");
		const found = new Findings();
		return { bytes: cleanPicture(bytes, found), found: found.list, stays: [] };
	}
	return (await import("./office")).cleanOffice(bytes);
}
