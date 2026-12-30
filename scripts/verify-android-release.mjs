/**
 * Check every release package's native code here. The manifest and
 * signature checks also require the SDK, JDK and pinned bundletool.
 */
import { execFileSync } from "node:child_process";
import { readFileSync } from "node:fs";
import { unzipSync } from "fflate";

const paths = process.argv.slice(2);
if (paths.length !== 3) {
	throw new Error("Expected the bundle, universal APK and arm64 APK");
}

// ELF e_machine distinguishes arm64 from x86_64 even if a file was copied
// to the wrong ABI directory. Both use the same ELF class.
const machines = { "arm64-v8a": 183, "armeabi-v7a": 40, x86_64: 62 };

/** Check each load segment before trusting this library's ABI. */
function checkElf(buf) {
	const view = new DataView(buf.buffer, buf.byteOffset, buf.byteLength);
	if (view.getUint32(0) !== 0x7f454c46) throw new Error("not an ELF file");
	const is64 = buf[4] === 2;
	const le = buf[5] === 1;
	if (!le || (!is64 && buf[4] !== 1) || view.getUint16(16, le) !== 3)
		throw new Error("Expected an Android ELF shared object");
	const phoff = is64
		? Number(view.getBigUint64(0x20, le))
		: view.getUint32(0x1c, le);
	const phentsize = view.getUint16(is64 ? 0x36 : 0x2a, le);
	const phnum = view.getUint16(is64 ? 0x38 : 0x2c, le);
	if (
		phentsize !== (is64 ? 56 : 32) ||
		!Number.isSafeInteger(phoff) ||
		phoff + phnum * phentsize > buf.byteLength
	)
		throw new Error("Invalid ELF program header table");
	let hasLoad = false;
	for (let i = 0; i < phnum; i++) {
		const at = phoff + i * phentsize;
		if (view.getUint32(at, le) !== 1) continue; // PT_LOAD
		hasLoad = true;
		// A large value alone is insufficient. Every 64-bit load segment
		// needs a power-of-two alignment and matching page offsets.
		if (is64) {
			const align = view.getBigUint64(at + 0x30, le);
			const offset = view.getBigUint64(at + 8, le);
			const address = view.getBigUint64(at + 16, le);
			if (
				align < 16384n ||
				(align & (align - 1n)) !== 0n ||
				offset % align !== address % align
			)
				throw new Error("Invalid PT_LOAD alignment");
		}
	}
	if (!hasLoad) throw new Error("Missing ELF load segment");
	return { machine: view.getUint16(18, le), is64 };
}

for (const [index, path] of paths.entries()) {
	const expected = index === 2 ? ["arm64-v8a"] : Object.keys(machines);
	const found = new Set();
	const libraries = unzipSync(readFileSync(path), {
		filter: (f) => f.name.endsWith(".so"),
	});
	for (const [name, bytes] of Object.entries(libraries)) {
		const parts = name.split("/");
		const abi = parts.at(-2);
		const file = parts.at(-1);
		const root = index === 0 ? "base/lib" : "lib";
		const { is64, machine } = checkElf(bytes);
		if (
			name !== `${root}/${abi}/${file}` ||
			!expected.includes(abi) ||
			is64 !== abi.includes("64") ||
			machine !== machines[abi]
		) {
			throw new Error(`Unexpected ABI in ${path}: ${name}`);
		}
		if (file === "libpaperwren_lib.so") found.add(abi);
	}
	for (const abi of expected) {
		if (!found.has(abi))
			throw new Error(`${path} has no Paperwren library for ${abi}`);
	}
}

execFileSync("python3", ["scripts/verify_android.py", ...paths], {
	stdio: "inherit",
});
