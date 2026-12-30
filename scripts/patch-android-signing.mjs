/**
 * Patches the generated Android build.gradle.kts with a release
 * signing config (the Tauri template ships none, so release APKs
 * would be unsigned and uninstallable).
 *
 * Test builds explicitly opt into the debug key. The public release
 * build must provide keystore.properties or Gradle stops.
 *
 * Rules followed from hard-won experience:
 * - anchor-patch in place, never rewrite the generated file;
 * - verify structure (markers, brace balance) before writing;
 * - fail loudly with the file content so CI shows the template.
 *
 * Usage: node scripts/patch-android-signing.mjs [path-to-build.gradle.kts]
 */
import { readFileSync, writeFileSync } from "node:fs";

const path = process.argv[2] ?? "src-tauri/gen/android/app/build.gradle.kts";
const original = readFileSync(path, "utf8");
let src = original;

const braces = (s) => {
	let n = 0;
	for (const ch of s) {
		if (ch === "{") n++;
		if (ch === "}") n--;
	}
	return n;
};

if (braces(original) !== 0) {
	console.error(
		`Unbalanced braces in the generated file, aborting:\n${original}`,
	);
	process.exit(1);
}

// 1. Properties import (the template may or may not have it).
if (!/^import java\.util\.Properties$/m.test(src)) {
	src = `import java.util.Properties\n\n${src}`;
}

// 2. Accept only our own previous patch. A template that already sets a
// signing key must be reviewed before it can be used for release builds.
const signingBlock = `    signingConfigs {
        create("release") {
            val ksProps = Properties()
            val ksFile = rootProject.file("keystore.properties")
            if (ksFile.exists()) {
                ksFile.inputStream().use { ksProps.load(it) }
                keyAlias = ksProps.getProperty("keyAlias")
                keyPassword = ksProps.getProperty("keyPassword")
                storeFile = file(ksProps.getProperty("storeFile"))
                storePassword = ksProps.getProperty("storePassword")
            }
        }
    }

`;
const insert = `
        signingConfig = when {
            System.getenv("PAPERWREN_TEST_KEY") == "true" -> signingConfigs.getByName("debug")
            rootProject.file("keystore.properties").exists() -> signingConfigs.getByName("release")
            else -> error("Release signing requires keystore.properties")
        }`;
if (/\bsigningConfigs?\b/.test(src)) {
	const rest = src.replace(signingBlock, "").replace(insert, "");
	if (
		!src.includes(signingBlock) ||
		!src.includes(insert) ||
		/\bsigningConfigs?\b/.test(rest)
	)
		throw new Error("Unexpected Android signing configuration");
} else {
	const buildTypesAnchor = src.search(/^ {4}buildTypes\s*\{/m);
	if (buildTypesAnchor === -1) throw new Error("No buildTypes block found");
	src =
		src.slice(0, buildTypesAnchor) + signingBlock + src.slice(buildTypesAnchor);
	const releaseAnchor = src.search(/getByName\("release"\)\s*\{/);
	if (releaseAnchor === -1) {
		console.error(`No release build type found, aborting:\n${src}`);
		process.exit(1);
	}
	const openBrace = src.indexOf("{", releaseAnchor);
	src = src.slice(0, openBrace + 1) + insert + src.slice(openBrace + 1);
}

if (braces(src) !== 0) {
	console.error(`Patch left unbalanced braces, aborting:\n${src}`);
	process.exit(1);
}

writeFileSync(path, src);
console.log(`Patched ${path} with a release signing config.`);
