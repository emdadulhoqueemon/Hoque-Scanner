# Hoque Scanner

An ad-free, watermark-free scanner and PDF toolkit. Scanning, editing and PDFs work locally without an account.

## Run

```bash
npm install
npm run dev
npm test
npm run build
```

## Optional Firebase sign-in and metadata sync

The supplied Hoque Scanner Firebase web configuration is the direct fallback in `src/firebase.js` (re-exported from `src/lib/firebase.js`). Override it with `VITE_FIREBASE_*` variables in `.env.local`; see `.env.example`. Firebase web configuration is public, not a secret: access control depends on Authentication and Firestore rules. Analytics is not initialized.

In the Firebase console:

1. Enable **Google** and **Email/Password** under Authentication → Sign-in method.
2. Add the deployed host (and localhost for development) under Authentication → Settings → Authorized domains.
3. Create a Firestore database, then publish `firestore.rules` from this repository.

Use the header account button to sign in, create an email account, or stay in guest mode. Preferences, folder and tag names, explicitly saved signatures, document titles, page counts, stars and small thumbnails sync under `users/{uid}/settings/profile` and `users/{uid}/documents/{id}`. Use the edit-details action in Files for a document's folder, tags and starred status. A saved signature is optional and is synced as an image; don't save one if you don't want it stored in Firestore. Settings are scoped to the current account or to guest mode.

**Cloud sync is not a file backup:** raw scans, ID images and PDFs stay in local IndexedDB. A document from another device may appear as metadata and a thumbnail, but its pages cannot be opened or exported on this device unless the originals are available locally. Export a backup before clearing browser data or switching devices. Metadata changes use timestamps for conflict resolution; local edits remain available offline and reconcile after reconnecting. A remote deletion does not delete originals already stored on another device.

Earlier versions uploaded compressed pages and PDF chunks to Firestore. This version neither uploads nor downloads them, and the new rules deny new writes to those subcollections; **existing cloud blobs are not automatically deleted**. Review and delete any legacy `pages` or `chunks` in the Firebase console if no longer needed. Deploy rules before enabling production access.

## Privacy

Image processing happens in your browser. Sign-in is optional; when signed in, the metadata, thumbnails and saved signature described above are sent to Firestore. There are no ads or watermarks. Firebase Authentication and Firestore require network access for cloud operations; local tools continue working offline.

### PDF toolkit

Open **Tools → Enhance & Sign PDF** to drop in a PDF or choose a saved scan, ID card or PDF. Crystal Clear and B&W rebuild every page as an image (so text is no longer selectable). Draw a signature or upload an image, then drag it on the preview and adjust its size; it is added to the selected page in the downloaded PDF. The original remains unchanged. Saved scans and ID cards also have a signing shortcut in their editors.

**PDF Merge & Compress** accepts local PDFs/images and saved documents. Add at least two files to merge; choose Low (structural/lossless), Medium or High to compress a PDF. Medium and High rasterize the pages and can remove selectable text. The size preview is calculated locally for the first selected PDF and may be larger than the input. All PDF processing is performed in the browser.

The app includes a web manifest, install icons and a production service worker. Install it from a compatible browser's menu; previously visited assets are cached for offline use. The mobile camera option requests the rear camera, subject to the device and browser.
