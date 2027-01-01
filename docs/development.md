# Working on Paperwren

How to run it, test it, translate it and ship it. For what the app does, see [features](features.md).

## Contents

- [Development](#development)
- [Architecture](#architecture)
- [Builds and releases](#builds-and-releases)
- [F-Droid and IzzyOnDroid](#f-droid-and-izzyondroid)

## Development

Use Node 24.24.0 from [`.node-version`](../.node-version), as CI does. Rust is only needed for the desktop shell and `cargo test`. The website has its own lockfile. Run `npm ci` in `website/` for that project.

```bash
npm ci
npm run dev            # web preview at http://localhost:1420 (in-memory backend)
npm run lint           # biome
npm run build          # tsc + vite
npm test               # unit tests (vitest)
cargo test --manifest-path src-tauri/Cargo.toml

# Browser tests against the production build
npx playwright install chromium --with-deps
npm run build && npx playwright test
```

The browser shows the phone layout. Add `?desktop` to the address for the desktop one, `?desktop&frame` to see the window buttons the app draws on Windows, and `?desktop&lights` for the room a Mac's bar leaves for the system's buttons, with the Mac's keys (`tests/e2e/desktop.spec.ts` covers them). `?desktop&linux` shows Linux: the system keeps its title bar, so the app's bar leaves out the file name.

The Mac app is built on a Mac, with Rust and the Xcode command line tools:

```bash
npx tauri build --bundles app   # src-tauri/target/release/bundle/macos/Paperwren.app
```

It is signed ad hoc, not by a developer account; copy it to `/Applications` to install it.

Run all four checks (`lint`, `build`, `test`, `cargo test`) before pushing.

### Comparing browser test times

[Test builds](../.github/workflows/validate.yml) runs the same four Playwright
shards on each revision. The **Compare browser shards** job reports each
shard's elapsed time and how many cases needed another attempt. Its
`browser-timings` artifact includes these files.

- `run.json` lists all four shards, case IDs, skips and retries. The slowest
  time is the largest Playwright duration. Parallel cases overlap, so their
  durations cannot be added to estimate elapsed time.
- `percentiles.json` gives per-case p50 and p95 in milliseconds, sample counts
  and retry counts for this revision and cache state. Only passing first
  attempts contribute to the timing percentiles. A timeout followed by a
  pass still counts as a retried case.
- `comparison.json` compares the slowest shard across runs. It identifies
  changed cases, skips and expected outcomes, increases in the fraction of
  cases retried, and changes in p50 and p95.
- `history.json` keeps up to 30 complete successful browser runs when the CI
  cache is available. Failed shards keep separate artifacts. A partial rerun
  or a mix of cache hits and misses does not enter the history.

To evaluate a change, use Test builds on a baseline revision and repeat on
the candidate under the same runner, Playwright version and worker count.
Run each revision several times with `browser_cold_cache` selected. That
forces an empty Chromium download directory. Clear it and repeat until all
four shards report warm cache hits. This measures Playwright execution.
The cache label refers only to Chromium downloads. Installation, queue time
and app start-up performance are separate measurements.

Set `browser_baseline_sha` to the full baseline commit shown in the saved
history. Otherwise the comparison uses the latest different revision with
matching settings. Cache access depends on the branch and entries can expire.
If the cache no longer holds both revisions, keep each artifact's `run.json`
in its own directory. A CI runner can compare the saved reports without
repeating browser tests. Supply a full baseline SHA and all matching reports
from that revision and one candidate.

```bash
python3 scripts/browser_timings.py compare "$BASELINE_SHA" reports/*/run.json
```

Check cold and warm results separately. A single run cannot establish a
trend. Compare the same cases and skips, review failures, and confirm the
retry fraction has not risen. Before keeping a shard change, use the measured
per-case timings to choose the work to move, then repeat the comparison and
confirm the slowest shard is shorter. Record the evidence in
[PERFORMANCE.md](../PERFORMANCE.md).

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

Interface text is written in English in the code (`t("Open file")`) and looked up by that text. The translations live in one table, `scripts/locales/strings.py`, one row per string with every language side by side; `python3 scripts/make-locales.py` writes `src/lib/locales/*.ts` from it. Turkish came later: a row may carry it as a tenth column, and otherwise it comes from `scripts/locales/turkish.py`. Italian is maintained separately in `scripts/locales/italian.py`, including explicit singular and plural forms. The generator stops if either locale is incomplete. A unit test fails if a string in the code is missing from any language, or if a table has a string the code no longer uses.

The Urdu, Arabic, Chinese, Hindi, Spanish, French, Russian and Portuguese (Brazilian) texts were written without a native reviewer. Turkish was contributed by a Turkish speaker (#132). Orlando Giammarino contributed the Italian translation. To correct a translation, edit its source, regenerate the tables and run `npx biome format --write src/lib/locales`.

### Assets

SVG assets: `assets/icons/*.svg` (one per format), `assets/brand/wren.svg` and the app icons are exported from the same geometry the app renders: `npx vite-node scripts/export-assets.tsx`.

### Website

The marketing site (home, comparisons, privacy policy, security) lives in `website/`, built with Astro.

```bash
cd website
npm ci
node --test tests/*.test.ts
npm run dev            # http://localhost:4321/Paperwren/
npm run build          # astro check + static build into website/dist
```

The site reads GitHub’s latest public release at build time. Offline previews
use the app’s root `package.json` version and link to [the latest release](https://github.com/Razee4315/Paperwren/releases/latest)
without guessing dates or file sizes. The [website workflow](../.github/workflows/website.yml)
sets `PAPERWREN_EXPECTED_VERSION` after a release. That build fails unless
the published tag and all seven download links match. Check the two APKs,
Windows installer, Mac disk image, AppImage, DEB and RPM on the deployed page.

### Before removing styles, components or fonts

Use disposable profiles and compare the same production routes on the base
revision and the candidate. The PW-85 changes are based on source references.
Confirm each removal against both reports before keeping it.

On site pull requests the Website workflow runs the separate site suite
after the Astro build. Look for the `website-browser-report` artifact.
The command at the repository root is
`npx playwright test -c tests/website/playwright.config.ts`.
It uses the root Playwright installation and attaches route, font and CSS
coverage. It also exercises skip navigation, short menus and touch gestures.

- Open every generated site route, including 404, at desktop and phone widths.
  Compare screenshots, font requests, JS and CSS coverage, print styles,
  keyboard focus and reduced motion. Inspect dynamic markup while scrolling.
- Look for uses of Ledger, Strike, Instrument Serif, the duplicate file icons,
  retired button styles or the motion selectors listed in
  [the route checks](../tests/website/coverage.spec.ts). The Windows preview
  uses `data-scale`. It should reach its full size on scroll and stay at full
  size throughout with reduced motion.

The manual Test builds workflow runs a separate
[signing check](../tests/audit/signing.pw.ts) against the frontend artifact.
It stays outside the timed browser shards. In the `signing-coverage` artifact,
compare the pen toolbar, a placed signature and the save review at both
widths. Each language runs on both layouts. The five themes rotate across
cases. Check the desktop print view of the reopened copy too. Chromium
emulates print media here. Check the system print preview separately.

In each `css.json`, check that `penWidths` was used during signing and
`printPage` was used during desktop printing. Reloading the saved copy
starts a separate CSS report, so the same stylesheet can appear in both
phases. Check that the obsolete `penLabel` rule is absent throughout.
The check saves screenshots and CSS before rejecting obsolete rules, so
the same check can collect evidence from an older build. Check labels,
focus, clipping and right-to-left placement.
Restore any removal that changes a live consumer. Compare shipped bytes
separately from source size and CSS coverage.

## Architecture

One web layer runs inside a Tauri 2 shell on Windows, macOS, Linux and Android.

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
                  chosen.rs (what the person picked, so the page may read it),
                  save.rs (saving a copy, renaming), trace.rs (PAPERWREN_TRACE
                  start-up timings), error.rs
  tauri.windows.conf.json   Windows only: no native frame, and the webview's
                  pinch reaches the app (the Android window is in tauri.android.conf.json)
  tauri.macos.conf.json     macOS only: the system's window buttons over the app's bar
  windows/        file types in the setup .exe and the .msi: offered, never taken over
                  (a new type goes in both, and in tauri.conf.json)
  android/        MainActivity.kt: Open with / Share ingestion, Back bridge, picker bridge,
                  share, print and folder hand-offs, the system bars (slide show, theme)
scripts/          install-android.mjs (applies the activity + manifest), icon/signing helpers, fixtures
```

## Builds and releases

A push to `main` runs CI (lint, type check, unit tests, Rust tests). It does **not** bump the version, create a tag or publish a release.

For an installable test build, open [Actions → Test builds](https://github.com/Razee4315/Paperwren/actions/workflows/validate.yml), choose **Run workflow**, select `main` (or the branch to test), and run it. The workflow runs the checks and browser tests, and uploads these downloads under the run's **Artifacts** section:

- `Paperwren-windows-test`: Windows `.exe` and `.msi` installers. Extract the downloaded ZIP and run either installer.
- `Paperwren-test-android-arm64` uses a disposable test key for each run. A later APK may need a clean install. Use a test device or back up first because uninstalling can remove private data. CI checks the signature, architecture and 60 MiB size limit.
- `Paperwren-linux-test` contains the x86-64 AppImage, DEB and RPM.
- `Paperwren-macos-universal`: a universal macOS `.dmg`.

Test builds keep the current version and never publish a release or upload to Google Play. The same workflow also runs on pull requests. From the CLI: `gh workflow run validate.yml --ref main`.

### Publish a version

Write the new version's part of `CHANGELOG.md` first, with the day it comes
out on the line under its heading: `<!-- released: 2026-12-31 -->`. Settings,
About shows that day. Without the line it shows the version alone.

1. Configure the protected `release` environment. Desktop signing requires
   `TAURI_SIGNING_PRIVATE_KEY` and its password if set, in `TAURI_SIGNING_PRIVATE_KEY_PASSWORD`.
   Keep a secure backup. Installed copies verify updates against
   `plugins.updater.pubkey` in [tauri.conf.json](../src-tauri/tauri.conf.json).
   Android requires the `ANDROID_KEYSTORE_BASE64`, `ANDROID_KEYSTORE_PASSWORD`
   and `ANDROID_KEY_ALIAS` secrets and the expected `ANDROID_SIGNER_SHA256`
   certificate fingerprint variable. Set `ANDROID_KEY_PASSWORD` if it differs
   from the store password. A missing signing key stops publication.
2. In [Actions → Release](https://github.com/Razee4315/Paperwren/actions/workflows/release.yml),
   select `main`. Select `draft` to stage privately. Otherwise the workflow
   publishes after verification. Leave `resume_sha` empty for a new run.
   The workflow checks the source, bumps the patch version if there are new
   commits after the current tag, and pins the versioned commit.
3. Review the verified artifacts. The parallel jobs stage Windows installers,
   the universal Mac app and disk image, Linux AppImage, DEB and RPM, two
   Android APKs and a Play bundle. The [publisher](../scripts/release.py)
   prepares the signed desktop update feed `latest.json` and checks the uploaded
   files before publication. To resume a draft or interrupted run, use the
   full versioned commit SHA in `resume_sha` while it is still the verified
   main tip. Clear `draft` to publish that version. The publisher uploads
   `build.json` last. A completed draft reuses the exact signed files from the
   recorded run and checks every digest again. Resume before the staging
   artifacts expire (30 days for desktop). Missing or changed artifacts stop
   publication. A partial upload without the manifest can be rebuilt.
   Check the website workflow and download links after publication.
4. Play promotion is separate. Configure `PLAY_SERVICE_ACCOUNT_JSON` in the
   protected `play` environment. Dispatch [Promote to Play](../.github/workflows/play.yml)
   on `main` with the successful published Release run’s numeric `run_id`.
   It verifies the bundle against the release and uploads an internal-track draft.
5. To fix the files of a version already released without a new number, run
   the workflow with `replace`. It builds, signs and checks every package as
   usual and publishes nothing: the `replacement-<version>` artifact holds the
   files. Swap them on the release by hand, `latest.json` and `build.json`
   last, then move the tag to the new commit. Desktop apps already on that
   version are not offered the new files. Use a new number when they should be.
   Play refuses an Android version code it already has. Set `play_rebuild` to 1
   for the first rebuild of a version, and upload the bundle from the
   `stage-android` artifact. Only the code goes up; the version shown stays.
   Version 1.15.1 would have the code of the first rebuild of 1.15.0, so go to
   the next minor version after one.

Use disposable profiles to confirm upgrade, uninstall and reinstall on Android,
macOS, Linux and Windows. Try both data-removal choices where offered. Check
private notes, recognized text, stored copies and PDF marks separately from
exported files. Confirm update consent, manual checks, secondary windows and
installation on each desktop package before documenting package-specific behavior.

## F-Droid and IzzyOnDroid

Nothing has been submitted to either catalogue yet (issue #25). This section says what is ready and what is still open.

### Store metadata

[Android metadata](../fastlane/metadata/android/en-US/) holds the title,
[store description](../fastlane/metadata/android/en-US/full_description.txt),
artwork, screenshots and changelogs. Add `changelogs/<versionCode>.txt`
(500 characters at most) with each release. Tauri derives the Android
`versionCode` from `version` in `tauri.conf.json` as
`major * 1000000 + minor * 1000 + patch`.

### APKs

Each release has two APKs with the same `versionCode`. `Paperwren-v<version>-android.apk` holds arm64, armv7 and x86_64 code, about 75 MiB. `Paperwren-v<version>-android-arm64.apk` holds arm64 only; the Test builds workflow's APK, built the same way, was 26.3 MiB on 2026-12-02. IzzyOnDroid's usual limit is 30 MB, so the arm64 APK is the one to offer there. One `versionCode` is fine for separate downloads. If F-Droid builds one APK per ABI, each needs its own code, which its recipe can set (for example by adding the ABI number to the end).

### A clean Android build

These are the steps `.github/workflows/release.yml` runs, on Ubuntu:

1. Rust from `rust-toolchain.toml` (1.100.1) with the target `aarch64-linux-android` (add `armv7-linux-androideabi` and `x86_64-linux-android` for all three ABIs).
2. Node 24.24.0, then `npm ci`.
3. Java 17 (Temurin), the Android SDK, and NDK `28.2.13676358`. Set `ANDROID_HOME` and `NDK_HOME`. NDK r28 aligns native code to 16 KB pages, which Play requires.
4. `npx tauri icon assets/brand/app-icon.svg --output src-tauri/icons` and `npx tauri icon assets/brand/app-icon-foreground.svg --output .tauri-icons-android`.
5. `npx tauri android init`. `src-tauri/gen/android` is generated, not tracked.
6. `node scripts/patch-android-signing.mjs`, `node scripts/patch-android-icons.mjs`, `node scripts/install-android.mjs`.
7. `npx tauri android build --apk --target aarch64`. The APK is `src-tauri/gen/android/app/build/outputs/apk/universal/release/app-universal-release.apk`.

The [release workflow](../.github/workflows/release.yml) supplies a temporary
`src-tauri/gen/android/keystore.properties` before building. The signing patch
requires this file for release builds. Only validation sets
`PAPERWREN_TEST_KEY=true` to use a disposable test key. A catalogue supplying
its own signing process should skip the signing patch.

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
