# Hoque Scanner

Ad-free, watermark-free document & ID card scanner that runs entirely in your browser.
Crop, filter, and export razor-sharp PDFs — with optional real-time cloud sync via **Google Sign-In + Firebase Firestore**.

## Features

- **Document scan** — multi-page capture, 4-corner crop, filters (Magic Color, B&W, Grayscale, Original…), brightness/contrast/sharpness, rotate, reorder, export to PDF.
- **ID card** — front & back capture, A4 / A5 / stacked layouts, one-tap ID card PDF (exact ID-1 proportions).
- **PDF tools** — merge PDFs, compress PDFs, extract pages.
- **Works offline** — every document is stored in IndexedDB in your browser; no account needed.
- **Optional Google cloud sync** — sign in with Google to mirror your library to Firestore in real time across phones and computers. Signed out, nothing ever leaves the device.
- **Smart image compression** — each synced page is auto-compressed to a crisp high-resolution WebP/JPEG (~150–220 KB) so multi-page assignments and front/back ID cards stay well inside Firestore limits while remaining sharp when zoomed or exported to PDF.

## Run locally

```bash
npm install
npm run dev       # http://localhost:5173
npm run build     # production build → dist/
npm run preview   # serve the production build
npm test          # unit tests (vitest)
```

## Enable Google Sign-In & real-time sync (Firebase)

Cloud sync is **optional**. Until you add Firebase keys, the app runs local-only and the header pill links to the Profile page.

1. **Create a project** at <https://console.firebase.google.com> (the free Spark plan is plenty).
2. **Add a web app** (`</>` icon) and copy the config object it shows.
3. **Paste your keys** into `firebaseConfig` in [`src/firebase.js`](src/firebase.js) (replace the `YOUR_*` placeholders):
   ```js
   const firebaseConfig = {
     apiKey: '…',
     authDomain: 'your-project.firebaseapp.com',
     projectId: 'your-project',
     storageBucket: 'your-project.appspot.com',
     messagingSenderId: '…',
     appId: '…',
   };
   ```
   Prefer not to commit keys? Copy `.env.example` to `.env.local` and fill in the `VITE_FIREBASE_*` variables instead — they override the placeholders. (Firebase web config values are not secrets; Firestore security rules protect the data.)
4. **Enable Google sign-in**: Firebase Console → *Build → Authentication → Sign-in method → Google → Enable* (choose a support email).
5. **Create the database**: *Build → Firestore Database → Create database* (production mode).
6. **Authorize your domains**: *Authentication → Settings → Authorized domains* → add `localhost` (usually already there) and your deployed domain.
7. **Publish the security rules**: open [`firestore.rules`](firestore.rules) and paste it under *Firestore Database → Rules → Publish*. Each user can only read/write `users/{uid}/…`.

Restart `npm run dev` after editing the keys and click **Sign in with Google** in the header or on the Profile page.

### How sync works

- **First sign-in merges automatically.** Local documents without an account owner are uploaded; documents from your other devices are downloaded. Conflict resolution is last-writer-wins on `updatedAt` (ties broken by `changeId`).
- **Real-time.** An `onSnapshot` listener on `users/{uid}/documents` pushes remote changes to the device instantly and debounces local edits (~0.4 s) into uploads. Firestore's IndexedDB cache keeps working offline and flushes when you're back online.
- **Deletes propagate** through tombstones (purged after 30 days). Deleting locally while signed in removes the cloud copy; deleting on one device removes it on the others. *Undo* during the toast resurrects it.
- **Data layout**:
  ```
  users/{uid}/documents/{docId}          metadata (kind, title, updatedAt, changeId, contentRev, …)
  users/{uid}/documents/{docId}/pages/{pageId}   one compressed page image (≥~150–220 KB WebP/JPEG)
  users/{uid}/documents/{docId}/chunks/{i}       PDF blobs split into 500 KB slices
  ```
- **Only changed pages upload.** Each page stores a `rev`; unchanged pages are skipped, and `contentRev` lets other devices skip downloads when only the title or PDF settings changed.
- **PDF blobs over 7.5 MB stay local-only** (`cloudSkipReason: 'too-large'`) so they never hit Firestore's document limits.
- **Large documents**: a scan or ID card lives as metadata + individual page documents, so each Firestore write stays tiny (~≤220 KB) and multi-page assignments or front/back ID cards sync without ever approaching the 1 MiB document limit.

## Privacy

- Image processing (crop, filters, PDF building) happens in your browser with a canvas engine + Web Worker.
- No ads, no watermarks, no trackers.
- When signed out, nothing leaves your device. When signed in, only your own compressed pages are written to your own Firebase project under `users/{uid}/`.

## Tech

React 19 · Vite · Tailwind CSS · pdf-lib / jsPDF / pdf.js · IndexedDB (custom store) · Firebase Auth + Cloud Firestore · Vitest.

## Project structure

```
src/
  firebase.js                Firebase config + Auth/Firestore initialisation
  lib/
    cloudCodec.js            pure sync planning, metadata codec, base64/chunk helpers
    cloudImage.js            WebP/JPEG compression (~150–220 KB per page)
    cloudSync.js             Firestore push / pull / real-time sync loop
    engine.js, image.js, pipeline.js, quad.js, coords.js, ingest.js, pdf.js, pdfTools.js, renderer.js, docActions.js
  store/
    AppStore.jsx             local library (IndexedDB) + events
    CloudSyncProvider.jsx    auth state, sign-in/out, sync orchestration
  components/  pages/
tests/                       vitest unit tests (engine, pdf, coords, cloudCodec)
firestore.rules              security rules to paste into the Firebase console
```
