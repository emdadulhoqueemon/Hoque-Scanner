# Hoque Scanner

An ad-free, watermark-free scanner and PDF toolkit. Scanning, editing and PDFs work locally without an account.

## Run

```bash
npm install
npm run dev
npm test
npm run build
```

## Optional Firebase sign-in and cloud file sync

The supplied Hoque Scanner Firebase web configuration is the direct fallback in `src/firebase.js` (re-exported from `src/lib/firebase.js`). Override it with `VITE_FIREBASE_*` variables in `.env.local`; see `.env.example`. Firebase web configuration is public, not a secret: access control depends on Authentication and Firestore rules. Analytics is not initialized.

In the Firebase console:

1. Enable **Google** and **Email/Password** under Authentication → Sign-in method.
2. Add the deployed host (and localhost for development) under Authentication → Settings → Authorized domains.
3. Create a Firestore database, then publish `firestore.rules` from this repository.

Use the header account button to sign in, create an email account, or stay in guest mode. Preferences, folder and tag names, explicitly saved signatures, document titles, page counts, stars and small thumbnails sync under `users/{uid}/settings/profile` and `users/{uid}/documents/{id}`. Use the edit-details action in Files for a document's folder, tags and starred status. A saved signature is optional and is synced as an image; don't save one if you don't want it stored in Firestore. Settings are scoped to the current account or to guest mode.

When signed in, processed scan and ID pages are encoded as JPEGs (at most 1600px long edge and approximately 0.82 quality), and PDFs are split into smaller chunks. Parts are uploaded to `users/{uid}/documents/{id}/pages` before the document's file manifest is published. Other devices fetch and cache the file on demand. Original full-resolution camera photos remain on the originating device; synced page images are compressed and are not equivalent to those originals. Keep your own backup before clearing browser data. Edits made while offline sync after reconnecting. Sign in to the same account and wait for the per-document **Cloud Synced** badge before opening the document elsewhere.

**Deploy the updated `firestore.rules`** before using file sync. Existing metadata-only documents will upload their files when the device holding their originals signs in. Legacy page/chunk data and superseded immutable file versions are not automatically removed; owners should manage old data in Firestore. Firestore free-tier storage and read/write quotas apply, particularly to large PDFs and repeated edits. A remote deletion does not delete originals already stored on another device.

## Privacy

Image processing happens in your browser. Sign-in is optional; when signed in, compressed document pages, PDFs, metadata, thumbnails and saved signatures are sent to Firestore. There are no ads or watermarks. Firebase Authentication and Firestore require network access for cloud operations; local tools continue working offline.

### PDF toolkit

Open **Tools → Enhance & Sign PDF** to drop in a PDF or choose a saved scan, ID card or PDF. Crystal Clear and B&W rebuild every page as an image (so text is no longer selectable). Draw a signature or upload an image, then drag it on the preview and adjust its size; it is added to the selected page in the downloaded PDF. The original remains unchanged. Saved scans and ID cards also have a signing shortcut in their editors.

**PDF Merge & Compress** accepts local PDFs/images and saved documents. Add at least two files to merge; choose Low (structural/lossless), Medium or High to compress a PDF. Medium and High rasterize the pages and can remove selectable text. The size preview is calculated locally for the first selected PDF and may be larger than the input. All PDF processing is performed in the browser.

The app includes a web manifest, install icons and a production service worker. Install it from a compatible browser's menu; previously visited assets are cached for offline use. The mobile camera option requests the rear camera, subject to the device and browser.
