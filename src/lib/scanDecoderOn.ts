/** A module of its own: imports run in order, and this must run before
 * pdf.js looks for the browser's decoder. */
import {
	DESKTOP_AT_ONCE,
	DESKTOP_MAX_PIXELS,
	installScanDecoder,
} from "./scanDecoder";
import { inDesktopWorker, keepPicturesInMemory } from "./workerPlace";

// pdf.js is told the browser has a decoder and asks it what it reads. One
// without (Linux, older phones) says nothing, and pdf.js reads them itself.
const scope = globalThis as { ImageDecoder?: unknown };
scope.ImageDecoder ??= { isTypeSupported: () => Promise.resolve(false) };

if (inDesktopWorker()) {
	keepPicturesInMemory();
	installScanDecoder(globalThis, DESKTOP_MAX_PIXELS, DESKTOP_AT_ONCE);
} else installScanDecoder();
