# Working on Paperwren

How to run it, test it, translate it and ship it. For what the app does, see [features](features.md).

## Contents

- [Development](#development)
- [Architecture](#architecture)
- [Builds and releases](#builds-and-releases)
- [F-Droid and IzzyOnDroid](#f-droid-and-izzyondroid)

## Development

Requirements: Node 20+. Rust is only needed for the desktop shell and `cargo test`.

```bash
npm install
npm run dev            # web preview at http://localhost:1420 (in-memory backend)
npm run lint           # biome
npm run build          # tsc + vite
npm test               # unit tests (vitest)
cargo test --manifest-path src-tauri/Cargo.toml

# Browser tests against the production build
npm i --no-save @playwright/test && npx playwright install chromium
npm run build && npx playwright test
```

The browser shows the phone layout. Add `?desktop` to the address for the desktop one, `?desktop&frame` to see the window buttons the app draws on Windows, and `?desktop&lights` for the room a Mac's bar leaves for the system's buttons, with the Mac's keys (`tests/e2e/desktop.spec.ts` covers them). `?desktop&linux` shows Linux: the system keeps its title bar, so the app's bar leaves out the file name.

The Mac app is built on a Mac, with Rust and the Xcode command line tools:

```bash
npx tauri build --bundles app   # src-tauri/target/release/bundle/macos/Paperwren.app
```

It is signed ad hoc, not by a developer account; copy it to `/Applications` to install it.

Run all four checks (`lint`, `build`, `test`, `cargo test`) before pushing.

### Tracing a slow start

To find where a slow start goes, run the desktop app with `PAPERWREN_TRACE=1` (for example `PAPERWREN_TRACE=1 ./Paperwren.AppImage`, or `$env:PAPERWREN_TRACE=1` before the exe in PowerShell). It writes one line per milestone to stderr, `paperwren-trace: <ms> <milestone>`, with the milliseconds counted from the start of `run` in `src-tauri/src/lib.rs` (time the loader spends before that is not counted): process start, an `environment` line (OS, version, and on Linux `XDG_SESSION_TYPE`, the `WEBKIT_DISABLE_*` variables if set, and whether it is an AppImage), window created, page load started and finished (from the webview), `web: page loaded` (the first script running), `web: code loaded` (the rest of the scripts evaluated), `web: Home ready` and `web: first document page drawn` (open a document to see it). Without the variable nothing is written. The web layer reports through `src/lib/trace.ts`, which does nothing outside the desktop app; the lines come from the shell's one clock, so a web line is stamped when the shell receives it, a few milliseconds after it happened. A report with these lines gives numbers to work from before any WebKit setting is tried.

### Fixtures

- `bash scripts/make-digital-id-fixtures.sh`: throwaway digital IDs for offline PDF signing (OpenSSL 3.x; passwords and algorithms in `fixtures/digital-id/README.md`).
- `python3 scripts/make-office-fixtures.py`: the basic Office/ODF/RTF samples (needs python-pptx, python-docx and LibreOffice).
- `python3 scripts/make-rich-fixtures.py`: styled and frozen workbooks, chart and effect decks, right-to-left text, a picture, and password-protected PDF and Office files (needs openpyxl, Pillow, python-pptx, reportlab, msoffcrypto-tool). The password is `wren`.
- `python3 scripts/make-feature-fixtures.py`: the files for the reading features in `fixtures/features/` (a PDF with pictures, comments, attachments, layers and wide margins, an EPUB and a locked one, a comic book, pictures in newer formats, a workbook with conditional formatting and a CSV in a Windows code page; needs reportlab, pypdf, Pillow, pillow-heif and openpyxl). `notes.md`, `data.json` and `wren.py` there are written by hand.
- `node scripts/make-model-fixtures.mjs`: the 3D model files in `fixtures/` (`model.glb`, a cube with a colour on every face; `model-animated.glb`, the same cube turning; `model-compressed.glb` and `model-external.glb`, which Paperwren must refuse; `model-truncated.glb`). Each is a few kilobytes, written with no libraries. The browser tests for the model viewer need a Chromium that can draw WebGL.
- `fixtures/legacy/` and `fixtures/odf/` are real files from the Apache POI and LibreOffice test suites; see the README in each.

### Translations

Interface text is written in English in the code (`t("Open file")`) and looked up by that text. The translations live in one table, `scripts/locales/strings.py`, one row per string with every language side by side; `python3 scripts/make-locales.py` writes `src/lib/locales/*.ts` from it. Turkish came later: a row may carry it as a tenth column, and otherwise it comes from `scripts/locales/turkish.py`. The script stops if a string has no Turkish. A unit test fails if a string in the code is missing from any language, or if a table has a string the code no longer uses.

The Urdu, Arabic, Chinese, Hindi, Spanish, French, Russian and Portuguese (Brazilian) texts were written without a native reviewer. Turkish was contributed by a Turkish speaker (#132). Corrections are welcome: edit the row in `strings.py` (or `turkish.py`) and regenerate.

### Assets

SVG assets: `assets/icons/*.svg` (one per format), `assets/brand/wren.svg` and the app icons are exported from the same geometry the app renders: `npx vite-node scripts/export-assets.tsx`.

### Website

The marketing site (home, comparisons, privacy policy, security) lives in `website/`, built with Astro.

```bash
cd website
npm install
npm run dev            # http://localhost:4321/Paperwren/
npm run build          # astro check + static build into website/dist
```

## Architecture

One web layer runs everywhere; a thin Tauri 2 shell wraps it on Windows, macOS and Android.

```
src/
  lib/            pure logic, unit-tested
    formats.ts    format registry + magic-byte sniffing
    recents.ts    recents rules (dedupe, pinning, limits, migration)
    settings.ts   settings validation + migration
    backend.ts    the one platform boundary (Tauri or browser)
    env.ts        which layout this is: phone, or desktop (?desktop in a browser)
    windowState.ts, fullscreen.ts   the desktop window: where it was left, F11
    keys.ts, macMenu.ts   a Mac: shortcuts written with ⌘, and its menu bar
    i18n.ts       interface languages; locales/ holds the generated tables
    office/       legacy and ODF readers (.doc, .ppt, .odt, .odp, RTF),
                  and decryption of password-protected Office files
    pptx/         PowerPoint parser (theme, layout/master inheritance, charts)
    sheetStyles.ts  cell styles, frozen panes, charts and pictures of a workbook
    print.ts      lays a document out again for paper
    parseWorker.ts  SheetJS, legacy Office parsing and decryption, off the main thread
  state/          React providers: settings, recents, navigation/Back
  ui/             small component kit (CSS Modules)
  screens/        Home, Settings, viewer/ (one lazily loaded chunk per engine),
                  tools/ (fill & sign, the PDF tools)
    pdfTools.ts   the PDF tools on pdf-lib: fill and sign, build, number, mark, lock
src-tauri/
  src/            Rust core: store.rs (atomic JSON store), imports.rs (managed copies),
                  open.rs (desktop hand-offs, the files Finder asks for),
                  save.rs (saving a copy, renaming), trace.rs (PAPERWREN_TRACE
                  start-up timings), error.rs
  tauri.windows.conf.json   Windows only: no native frame, and the webview's
                  pinch reaches the app (the Android window is in tauri.android.conf.json)
  tauri.macos.conf.json     macOS only: the system's window buttons over the app's bar
  android/        MainActivity.kt: Open with / Share ingestion, Back bridge, picker bridge,
                  share, print and folder hand-offs, the system bars (slide show, theme)
scripts/          install-android.mjs (applies the activity + manifest), icon/signing helpers, fixtures
```

## Builds and releases

A push to `main` runs CI (lint, type check, unit tests, Rust tests). It does **not** bump the version, create a tag or publish a release.

For an installable test build, open [Actions → Test builds](https://github.com/Razee4315/Paperwren/actions/workflows/validate.yml), choose **Run workflow**, select `main` (or the branch to test), and run it. The workflow runs the checks and browser tests, and uploads these downloads under the run's **Artifacts** section:

- `Paperwren-windows-test`: Windows `.exe` and `.msi` installers. Extract the downloaded ZIP and run either installer.
- `Paperwren-test-android-arm64`: a size-optimized APK for an ARM64 Android device, built with the release compiler profile and signed with the cached test key. It can update a previous test APK signed with that key. Installing over an app signed with a different key requires uninstalling that app first, which removes its saved data. CI checks its signature, architecture and a 60 MiB size limit.
- `Paperwren-macos-universal`: a universal macOS `.dmg`.

Test builds keep the current version and never publish a release or upload to Google Play. The same workflow also runs on pull requests. From the CLI: `gh workflow run validate.yml --ref main`.

Only run [Actions → Release](https://github.com/Razee4315/Paperwren/actions/workflows/release.yml) when a new version is wanted. Select `main` and **Run workflow**, or use `gh workflow run release.yml --ref main`. If the current version is already tagged and there are new commits, it bumps the patch version, then publishes Windows installers, a universal macOS app and disk image, two Android APKs and a Play bundle. `Paperwren-v<version>-android.apk` runs on every supported phone; `Paperwren-v<version>-android-arm64.apk` holds only 64-bit ARM code and is much smaller. Other branches cannot release. With the upload keystore in the repository's secrets the bundle is signed for Google Play; without it the build falls back to a debug key and is only good for testing.

Installed copies on Windows and macOS update from that release. The pipeline signs their updates with the key in the `TAURI_SIGNING_PRIVATE_KEY` and `TAURI_SIGNING_PRIVATE_KEY_PASSWORD` secrets; its public half is `plugins.updater.pubkey` in `tauri.conf.json`, and the release's `latest.json` is the feed. Without the key secret a release still ships, with a warning, but installed copies are not offered it. Keep the private key safe: an update signed with any other key is refused, so losing it means installed copies can no longer update.

## F-Droid and IzzyOnDroid

Nothing has been submitted to either catalogue yet (issue #25). This section says what is ready and what is still open.

### Store metadata

`fastlane/metadata/android/en-US/` holds the title, short and full description, icon, feature graphic, phone screenshots and one changelog per released version. Both catalogues read it from the repo. A changelog is named after the Android `versionCode`. No file in the repo states it: Tauri derives it from `version` in `tauri.conf.json` as `major * 1000000 + minor * 1000 + patch` (1.7.0 is `1007000`, 1.12.0 will be `1012000`). Add `changelogs/<versionCode>.txt` (500 characters at most) with each release. The Play Store text is in `store/LISTING.md`.

### APKs

Each release has two APKs with the same `versionCode`. `Paperwren-v<version>-android.apk` holds arm64, armv7 and x86_64 code, about 75 MiB. `Paperwren-v<version>-android-arm64.apk` holds arm64 only; the Test builds workflow's APK, built the same way, was 26.3 MiB on 2026-12-02. IzzyOnDroid's usual limit is 30 MB, so the arm64 APK is the one to offer there. One `versionCode` is fine for separate downloads. If F-Droid builds one APK per ABI, each needs its own code, which its recipe can set (for example by adding the ABI number to the end).

### A clean Android build

These are the steps `.github/workflows/release.yml` runs, on Ubuntu:

1. Rust from `rust-toolchain.toml` (1.100.1) with the target `aarch64-linux-android` (add `armv7-linux-androideabi` and `x86_64-linux-android` for all three ABIs).
2. Node 22, then `npm ci`.
3. Java 17 (Temurin), the Android SDK, and NDK `28.2.13676358`. Set `ANDROID_HOME` and `NDK_HOME`. NDK r28 aligns native code to 16 KB pages, which Play requires.
4. `npx tauri icon assets/brand/app-icon.svg --output src-tauri/icons` and `npx tauri icon assets/brand/app-icon-foreground.svg --output .tauri-icons-android`.
5. `npx tauri android init`. `src-tauri/gen/android` is generated, not tracked.
6. `node scripts/patch-android-signing.mjs`, `node scripts/patch-android-icons.mjs`, `node scripts/install-android.mjs`.
7. `npx tauri android build --apk --target aarch64`. The APK is `src-tauri/gen/android/app/build/outputs/apk/universal/release/app-universal-release.apk`.

Step 6's signing patch signs with `src-tauri/gen/android/keystore.properties` when it exists and with the debug key when it does not. A catalogue that signs with its own key should skip that one script; the APK is then unsigned.

Reproducible builds are not done yet. Rust is pinned. Two things still change the output from one machine to the next:

- Build paths. Rust writes source paths into the library. `--remap-path-prefix` fixes that, but `.cargo/config.toml` cannot hold it: the path differs per machine, and Tauri's Android build may set `RUSTFLAGS`, which replaces any flags in that file. A recipe can pass it, for example `RUSTFLAGS="--remap-path-prefix=$PWD=."`. Check that Tauri keeps it before relying on it.
- Time stamps. Set `SOURCE_DATE_EPOCH` to the commit time. Nobody has compared two builds yet.

### Prebuilt parts

Some npm packages ship compiled WebAssembly or a model instead of source. A catalogue may ask about each one.

| Part | Package | Licence | Source |
|---|---|---|---|
| OCR engine (wasm) | `tesseract.js-core` 7.0.0 | Apache-2.0 | github.com/naptha/tesseract.js-core |
| OCR language files, `public/ocr/*.traineddata` | copied into the repo | Apache-2.0 | github.com/tesseract-ocr/tessdata_fast, commit `87416418657359cb625c412a48b6e1d6d41c29bd` |
| HEIC decoder, libheif and libde265 (wasm) | `libheif-js` 1.23.5 | LGPL-3.0 | github.com/catdad-experiments/libheif-js |
| Page finder model (`doccornernet_lean.ort`) and a trimmed ONNX Runtime (wasm) | `scanic-ml` 0.2.0 | MIT, see the open question below | github.com/marquaye/scanic |
| Classic page finder (wasm inside `scanic.js`) | `scanic` 1.7.1 | MIT | github.com/marquaye/scanic |
| PDF engine, with an OpenJPEG decoder (wasm inside the worker) | `pdfjs-dist` 4.10.38 | Apache-2.0 | github.com/mozilla/pdf.js |
| Spreadsheet reader | `xlsx` 0.20.3, a tarball from cdn.sheetjs.com, not the npm registry | Apache-2.0 | git.sheetjs.com/SheetJS/sheetjs |

The Tauri CLI in `@tauri-apps/cli` is also a prebuilt binary. F-Droid would build it from source with `cargo install tauri-cli --version <the same version> --locked`.

### Open questions

- **Scanner model licence.** The page finder's weights are labelled MIT, but the model was trained on datasets marked for research use. Options: ask the author, accept F-Droid's `NonFreeAssets` anti-feature label, or leave the model out of F-Droid builds. Without it the scanner falls back to scanic's classic finder (`findPage` in `src/lib/scan/detect.ts`), which missed pages the model found in testing.
- **Signing keys.** Google Play, F-Droid, IzzyOnDroid and the GitHub APK may each be signed with a different key. Android will not update an app signed with one key from another source, so moving between them means uninstalling first, which removes saved data.
- **A draft F-Droid recipe** is in `docs/fdroid/app.paperwren.docs.yml`. It has not been tried or submitted.
