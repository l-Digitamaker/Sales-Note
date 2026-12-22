# Sales Note — dev branch

This branch is a working copy for whoever maintains the app next. **Nothing here is published.** The live site is built from `main` only: https://l-digitamaker.github.io/Sales-Note/

## What is here

- The app itself at the repo root (`index.html`, `app.js`, `sync.js`, `app.css`, `sw.js`, `manifest.json`, `fb-config.js`, `vendor/`, `icons/`, `apk/`). These are the real, unminified source files; there is no separate build step. Editing the root files and pushing to `main` is the whole "build".
- `dev/tests/` — the test suite. `dev/TEST-LOG.txt` — the last run.

## Running the tests

Needs Node 18+ and nothing else (no npm install).

```
node dev/tests/app.test.js .            # 55 checks, the app's own rules
node dev/tests/sync.test.js .           # 31 checks, two devices sharing a fake Firestore
```

`sync.test.js` runs the real `app.js` and `sync.js` in two sandboxes against one fake Firestore: device A uploads, device B pulls, B reboots, B sells offline then reconnects, a supply added on B reaches A. To prove the suite still catches the bug it was written for, run it against a tree with the pre-1.2 files: it fails 4 checks.

## Difference from `main` (1.1)

1. `sync.js`: `supplies` added to the synced collections (`COLLS` and the `first` map). Before this, supply records were written to Firestore but never read back, so a second device had no supply history.
2. `app.js` `migrate()`: the opening-supply record is now created only for products that predate supplies (no `avgCost` yet). A device that received its products from the cloud was inventing an opening supply for each of them on every reboot.

Stock, average cost and profit were never affected: they live on the product document.

## Publishing an update (needs Kero's explicit go, every time)

1. Make the change on `main` (or merge from a branch), bump the cache name in `sw.js` (`salesnote-v1-1` → next), commit, push to `main`.
2. GitHub Pages serves it in a minute or two. Verify: every file 200 from the live URL, and `app.js` on the live site is byte-identical to the file pushed.
3. Returning visitors keep the old copy until the service worker updates; telling them to close the tab and reopen is enough.

## The Android APK

- Live links: `/apk/app.apk` (stable) and `/apk/Sales-Note-<version>.apk`.
- The APK is a WebView wrapper that serves **bundled copies** of the app files from `https://localhost`. So a web publish does **not** update an installed app; an installed app needs a new APK.
- **The signing keystore is lost.** It lived in a task agent's workspace that no longer exists, along with the Android project (manifest, MainActivity, resources). A future APK therefore has to be signed with a new key, which means the user must uninstall the current app first, losing anything only on that phone.
- Consequence: get Firestore sync working and proven before shipping any new APK, so the data survives the reinstall. Alternatively rebuild the wrapper to load the live URL (updates then arrive without a new install, at the cost of the first launch needing internet).

## Firebase

- Project `shop-app-3f3a1`, same project as the Tally app, separate data namespace `salesnote/{uid}/{collection}`.
- Collections: `products`, `sales`, `expenses`, `supplies`.
- Firestore rules are edited by Kero himself in the Firebase console. The block, inside `match /databases/{database}/documents`, at the same level as the `shops` block:

```
match /salesnote/{uid}/{doc=**} {
  allow read, write: if request.auth != null && request.auth.uid == uid;
}
```

- Email/password sign-in is already enabled in that project (checked Dec 22, 2026).
