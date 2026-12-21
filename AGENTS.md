# Rules for agents working on Paperwren

Paperwren is an offline document viewer: Tauri 2 shell, React 18 page, Android shell in Kotlin. People get a file and need to open it, mark it or sign it, privately, in an app that stays small, fast and calm. Drop ideas that add clutter, accounts or network use.

Only what the code does not show by itself is here. Commands are in [docs/development.md](docs/development.md).

## On the owner's PC

- No test suites, release builds or Android builds. CI runs them. The dev server is fine.
- Do not commit, push or open pull requests unless asked. Do not rebase a pushed branch.
- Do not name the private reader study in a tracked file. Keep personal details out of files and commits.

## Traps that cost us before

- No built script, style or page may have `%PDF` in its first 1,024 bytes: Tauri serves it as a PDF and the window stays blank. Build the literal from character codes. `scripts/check-dist.mjs` checks it.
- `build.removeUnusedCommands` is on. A Tauri command without its exact permission in `src-tauri/capabilities/` fails only in a packaged build. Add the permission and a line in `docs/unused-commands.md`.
- An opacity keyframe can freeze at 0 in Android WebView. Screen entrances on a phone animate `transform` only.
- The Android shell fills `--native-inset-*`. Use `--safe-*`, not `env()`.
- The stored window format lives in both `src-tauri/src/placement.rs` and `src/lib/windowState.ts`. Change them together.
- The build target stays `chrome89` for old Android WebViews.

## State

- Store values through `createStoredValue` (`src/lib/storedValue.ts`), never directly. Direct writes lost data to races.
- Every way out of a screen goes through `src/state/leave.ts`. Unsaved work calls `useLeaveGuard`.
- A global key handler checks `ownsKeys(depth)` first.
- An awaited action needs a ref guard, so a second click cannot run it twice.
- Say "Deleted" or "Saved" only after it happened. On failure keep the data and offer Try again.

## Speed

- Budgets are in [PERFORMANCE.md](PERFORMANCE.md) section 2. Measure before and after, log it in section 6, and keep a change only if it helps.
- In components that redraw often, use the narrow hooks (`useSetting`, `useRecentsActions`, `useNavActions`), not the whole context.
- Release what a document holds when it closes: pdf.js documents, object URLs, workers, observers.
- Nothing runs in the background while the app is hidden or covered.

## Interface

- Use the tokens in [docs/tokens.md](docs/tokens.md) and the motion rules in [MOTION.md](MOTION.md). Every theme defines every colour token.
- Text needs 4.5:1 contrast, a control's edge 3:1. Every control needs a name, a focus ring and a `forced-colors` rule for its selected state.
- Write English in code with `t("...")`. Put translations in a new `scripts/locales/<name>.py`, import it in `strings.py` and run `python3 scripts/make-locales.py`. A test fails if a language misses a string.

## Finishing

- Add behaviour changes to [BEHAVIOR_NOTES.md](BEHAVIOR_NOTES.md) with what to confirm on which platform.
- Say what you could not check. Never claim a native, phone or release result you did not see.
- Docs and commits use plain, short sentences that explain why.
