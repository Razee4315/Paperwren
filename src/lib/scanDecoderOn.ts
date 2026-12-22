/** A module of its own: imports run in order, and this must run before
 * pdf.js looks for the browser's decoder. */
import { installScanDecoder } from "./scanDecoder";

installScanDecoder();
