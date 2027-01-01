# Microsoft Store edition

Paperwren has two Windows editions from one code base.

| | GitHub (installer) | Microsoft Store |
| --- | --- | --- |
| Package | NSIS and MSI, signed for the updater | MSIX, signed by the Store |
| Updates | Paperwren asks GitHub, if the reader allows it | the Store |
| App id | `app.paperwren.docs` | `app.paperwren.store` |
| Goes online | only to look for an update | never |

Both can be installed side by side. They keep separate settings, notes, marks and recent files.
Windows deletes the Store edition's data when it is uninstalled, so back up notes and marks first.

The Store page is <https://apps.microsoft.com/detail/9P9ZVB2KMWCL>. A GitHub release does not
update it. Each version needs its own package and its own submission.

## What is different in the code

`PAPERWREN_STORE=1` (read by `vite.config.ts`) and the cargo feature `store` go together:

- `canUpdate` in `src/lib/updates.ts` is false. Settings has no Updates tab, nothing asks about
  updates, and Privacy says the app never connects to the internet.
- The updater and process plugins are not registered in `src-tauri/src/lib.rs`.

The package offers the file types in `tauri.conf.json` under "Open with". `build.ps1` reads that
list, so a new type needs no second edit.

## Identity

Three Actions variables hold the values from **Product management > Product identity** in
[Partner Center](https://partner.microsoft.com/dashboard): `STORE_IDENTITY_NAME`,
`STORE_PUBLISHER` and `STORE_PUBLISHER_DISPLAY_NAME`. They are not secret: every installed package
shows them. They must match Partner Center letter for letter. Without them the workflow builds a
test package, which the Store refuses.

## Make a package

Run **Actions > Microsoft Store package** ([store.yml](../.github/workflows/store.yml)), or push a
branch named `store/<anything>`. It:

1. builds the Store edition;
2. checks that it needs no Visual C++ runtime, which a clean Windows lacks
   (`packaging/check-runtime.ps1`), and packs it (`packaging/msix/build.ps1`);
3. installs a self-signed copy on clean Windows Server and Windows 11 machines, opens five
   documents as Explorer does, fills in a form, saves it through the Windows save window, and
   starts the app again (`smoke-test.ps1`, `drive.mjs`). The run keeps pictures of each step;
4. attaches `paperwren-store-msix`. It is unsigned on purpose: the Store signs it.

The version is the one in `tauri.conf.json` with a fourth number, which the Store requires to be
0. Every upload needs a higher version than the last.

## Submit it

The text for the form is in [listing.md](../packaging/msix/listing.md). For an update, choose
**Start update** in Partner Center, upload the package, write what is new and submit.

The Store shows the 1:1 and 9:16 pictures as the app's icon, in its install window for one. Both
must be the wren icon, large and centred, not a word or a scene.
