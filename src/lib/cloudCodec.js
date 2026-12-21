// ============================================================================
// Cloud codec + sync planner (pure — no DOM, no SDK, unit-tested)
// ----------------------------------------------------------------------------
// Firestore layout:
//   users/{uid}/documents/{docId}                 ← document metadata + tombstone
//   users/{uid}/documents/{docId}/pages/{pageId}  ← one compressed page image
//   users/{uid}/documents/{docId}/chunks/{index}  ← PDF blobs split into chunks
//
// Every local document carries `updatedAt` (ms) + `changeId` (unique per save).
// Both are copied verbatim to Firestore, so the merge is a simple
// last-writer-wins comparison that converges on every device.
// ============================================================================

export const CLOUD_VERSION = 1;
/** Tombstones (deleted markers) are kept this long before being purged. */
export const TOMBSTONE_TTL = 30 * 24 * 60 * 60 * 1000;
/** Raw bytes per Firestore chunk (500 KB → ~667 KB base64, safely < 1 MiB). */
export const CLOUD_CHUNK_BYTES = 500_000;
/** Largest stored PDF blob we push to Firestore (bigger files stay local-only). */
export const MAX_CLOUD_BLOB_BYTES = 7_500_000;
/** Compressed page budget: stay under maxBytes, prefer the crispest quality. */
export const CLOUD_IMAGE_LIMITS = {
  maxBytes: 220 * 1024,
  targetBytes: 190 * 1024,
  maxQuality: 0.92,
  minQuality: 0.4,
};

/* ------------------------------------------------------------------ */
/* Page helpers                                                         */
/* ------------------------------------------------------------------ */

/** Full-frame crop used when a synced page is edited without its original photo. */
export function defaultCloudCorners() {
  return [
    { x: 0, y: 0 },
    { x: 1, y: 0 },
    { x: 1, y: 1 },
    { x: 0, y: 1 },
  ];
}

/**
 * Signature of a rendered page output. Stored next to each synced page so
 * unchanged pages are skipped instead of being re-compressed on every save.
 */
export function outputRev(dataUrl, w = 0, h = 0) {
  if (!dataUrl) return '';
  return `${dataUrl.length}:${dataUrl.slice(-24)}:${Math.round(w)}x${Math.round(h)}`;
}

/** Convert a Firestore page document into a local asset page record. */
export function cloudPageToAsset(r) {
  if (!r) return null;
  const output = r.data || null;
  const outW = r.outW || r.w || null;
  const outH = r.outH || r.h || null;
  return {
    id: r.id,
    name: r.name || '',
    // The original camera photo is not uploaded — `source: null` marks this
    // page as cloud-originated; the editors hydrate it from `output`.
    source: null,
    cloud: true,
    srcW: r.w || r.outW || 0,
    srcH: r.h || r.outH || 0,
    corners: r.corners && r.corners.length === 4 ? r.corners : defaultCloudCorners(),
    rotation: r.rotation || 0,
    filter: r.filter || 'magic',
    adjust: r.adjust || { brightness: 0, contrast: 0, sharpness: 0 },
    output,
    outW,
    outH,
    // Remember the cloud rev so an unchanged pulled page isn't re-uploaded.
    cloudRev: r.rev || null,
    cloudOutRev: output ? outputRev(output, outW || 0, outH || 0) : null,
  };
}

/**
 * Make a cloud-originated page editable: when the original photo is missing,
 * use the processed output itself as the source (full-frame crop, no rotation)
 * so the crop stage, previews and PDF export keep working. The stored filter
 * and adjust values are kept, so the renderer's fast path can return the
 * existing output untouched until the user actually changes something.
 * Transient only — editors strip the duplicated source before persisting.
 */
function adjKey(adjust) {
  if (!adjust) return '0,0,0';
  return `${adjust.brightness || 0},${adjust.contrast || 0},${adjust.sharpness || 0}`;
}

export function hydrateCloudPage(p) {
  if (!p || !p.output) return p;
  const alreadyHydrated = p.source === p.output;
  if (p.source && !alreadyHydrated) return p; // real photo present
  const filter = p.filter || 'original';
  const adjust = p.adjust || { brightness: 0, contrast: 0, sharpness: 0 };
  return {
    ...p,
    source: p.output,
    cloud: true,
    // Snapshot of the recipe this output was rendered with. The fast path in
    // the renderer only applies while filter + adjust still match this.
    cloudHydrated: { filter, adjust, corners: defaultCloudCorners() },
    srcW: p.outW || p.srcW || 0,
    srcH: p.outH || p.srcH || 0,
    corners: defaultCloudCorners(),
    rotation: 0,
    filter,
    adjust,
  };
}

/**
 * Is this page a cloud-originated page whose output is still the final,
 * processed image for the given filter + adjust (defaults to the page's own)?
 * Any difference returns false, so the page gets re-rendered normally from
 * its output used as the source.
 */
export function isHydratedCloudPage(page, filter = page?.filter, adjust = page?.adjust) {
  if (!page || !page.cloudHydrated || !page.output || page.source !== page.output) return false;
  // A non-zero rotation means the user rotated the page after hydration.
  if (page.rotation) return false;
  const h = page.cloudHydrated;
  const baseFilter = (typeof h === 'object' ? h.filter : page.filter) || 'original';
  const baseAdjust = typeof h === 'object' ? h.adjust : page.adjust;
  const baseCorners = typeof h === 'object' && h.corners ? h.corners : defaultCloudCorners();
  const sameCorners = Array.isArray(page.corners) && page.corners.length === baseCorners.length
    && page.corners.every((p, i) => p.x === baseCorners[i].x && p.y === baseCorners[i].y);
  return sameCorners && (filter || 'original') === baseFilter && adjKey(adjust) === adjKey(baseAdjust);
}

/* ------------------------------------------------------------------ */
/* Hashing                                                              */
/* ------------------------------------------------------------------ */

/** Tiny deterministic string hash (djb2 → base36). Good enough for change keys. */
export function hashString(str) {
  let h = 5381;
  const s = String(str || '');
  for (let i = 0; i < s.length; i++) {
    h = ((h << 5) + h + s.charCodeAt(i)) | 0;
  }
  return (h >>> 0).toString(36);
}

/* ------------------------------------------------------------------ */
/* Document metadata codec                                              */
/* ------------------------------------------------------------------ */

/** Local document metadata → Firestore document payload (no undefineds). */
export function toCloudMeta(doc, { now = Date.now() } = {}) {
  return {
    id: doc.id,
    kind: doc.kind || 'scan',
    title: doc.title || '',
    createdAt: Number(doc.createdAt) || now,
    updatedAt: Number(doc.updatedAt) || now,
    changeId: doc.changeId || null,
    deleted: false,
    thumb: doc.thumb || null,
    pageCount: Number(doc.pageCount) || 0,
    filter: doc.filter || null,
    adjust: doc.adjust || null,
    pdfOptions: doc.pdfOptions || null,
    idLayout: doc.idLayout || null,
    cloudVersion: CLOUD_VERSION,
  };
}

/** Firestore document payload → local document metadata. */
export function fromCloudMeta(raw) {
  return {
    id: raw.id,
    kind: raw.kind || 'scan',
    title: raw.title || '',
    createdAt: Number(raw.createdAt) || Number(raw.updatedAt) || Date.now(),
    updatedAt: Number(raw.updatedAt) || Date.now(),
    changeId: raw.changeId || null,
    thumb: raw.thumb || null,
    pageCount: Number(raw.pageCount) || 0,
    filter: raw.filter || null,
    adjust: raw.adjust || null,
    pdfOptions: raw.pdfOptions || null,
    idLayout: raw.idLayout || null,
    contentRev: raw.contentRev || null,
  };
}

/* ------------------------------------------------------------------ */
/* Binary <-> base64 helpers (for PDF chunk storage)                    */
/* ------------------------------------------------------------------ */

export function bytesToBase64(bytes) {
  const u8 = bytes instanceof Uint8Array ? bytes : new Uint8Array(bytes);
  let binary = '';
  const STEP = 0x8000; // 32 KB slices keep String.fromCharCode well under limits
  for (let i = 0; i < u8.length; i += STEP) {
    binary += String.fromCharCode.apply(null, u8.subarray(i, i + STEP));
  }
  if (typeof btoa === 'function') return btoa(binary);
  return Buffer.from(u8).toString('base64'); // Node fallback (unit tests)
}

export function base64ToBytes(str) {
  if (typeof atob === 'function') {
    const binary = atob(str || '');
    const out = new Uint8Array(binary.length);
    for (let i = 0; i < binary.length; i++) out[i] = binary.charCodeAt(i);
    return out;
  }
  return new Uint8Array(Buffer.from(str || '', 'base64'));
}

export function chunkCount(byteLength, chunkBytes = CLOUD_CHUNK_BYTES) {
  if (!byteLength || byteLength <= 0) return 0;
  return Math.ceil(byteLength / chunkBytes);
}

/** Split bytes into Firestore chunk payloads. */
export function splitIntoChunks(bytes, chunkBytes = CLOUD_CHUNK_BYTES) {
  const u8 = bytes instanceof Uint8Array ? bytes : new Uint8Array(bytes);
  const total = chunkCount(u8.length, chunkBytes);
  const out = [];
  for (let i = 0; i < total; i++) {
    const slice = u8.subarray(i * chunkBytes, Math.min(u8.length, (i + 1) * chunkBytes));
    out.push({ i, bytes: slice.length, data: bytesToBase64(slice) });
  }
  return out;
}

/** Re-assemble chunk payloads (ordered) into one byte array. */
export function joinChunks(chunks) {
  const ordered = [...chunks].sort((a, b) => (a.i ?? 0) - (b.i ?? 0));
  const parts = ordered.map((c) => base64ToBytes(c.data));
  const total = parts.reduce((n, p) => n + p.length, 0);
  const out = new Uint8Array(total);
  let off = 0;
  for (const p of parts) {
    out.set(p, off);
    off += p.length;
  }
  return out;
}

/* ------------------------------------------------------------------ */
/* Ownership + merge planner                                            */
/* ------------------------------------------------------------------ */

/**
 * Can this local document be uploaded to the signed-in account?
 * Documents synced/pulled under a *different* Google account are kept
 * local-only, so signing in as someone else never leaks another user's scans.
 */
export function isOwnedDoc(doc, uid) {
  if (!doc || !uid) return false;
  return !doc.cloudUid || doc.cloudUid === uid;
}

/**
 * Decide what to do so local + cloud libraries converge.
 *
 * @param {object} args
 * @param {Array<object>} args.localDocs   local metadata records
 * @param {Record<string, object>} args.cloudDocs  docId → raw Firestore meta
 * @param {string} args.uid                signed-in user id
 * @param {number} [args.now]
 * @param {number} [args.tombstoneTtl]
 * @returns {{push: Array, pull: Array, deleteLocal: string[], deleteCloudPermanent: string[]}}
 */
export function planSync({
  localDocs = [],
  cloudDocs = {},
  uid,
  now = Date.now(),
  tombstoneTtl = TOMBSTONE_TTL,
}) {
  const push = [];
  const pull = [];
  const deleteLocal = [];
  const deleteCloudPermanent = [];

  const localById = new Map(localDocs.map((d) => [d.id, d]));
  const cloudById = new Map(Object.entries(cloudDocs || {}));
  const ids = new Set([...localById.keys(), ...cloudById.keys()]);

  for (const id of ids) {
    const l = localById.get(id) || null;
    const c = cloudById.get(id) || null;
    // Local copies owned by a *different* Google account are left completely
    // alone: never uploaded to this account, never overwritten by it.
    if (l && !isOwnedDoc(l, uid)) continue;
    const lt = l ? Number(l.updatedAt) || 0 : 0;
    const ct = c ? Number(c.updatedAt) || 0 : 0;
    // A document that is too large for Firestore stays local-only until edited.
    const skipped = Boolean(l && l.cloudSkipReason === 'too-large' && (Number(l.cloudSkippedAt) || 0) >= lt);

    if (c) {
      if (c.deleted) {
        // Cloud says deleted — but a newer local copy (e.g. “Undo”) resurrects it.
        if (l) {
          if (lt > ct) {
            if (!skipped) push.push({ id, doc: l, cloud: c, reason: 'resurrect' });
          } else {
            deleteLocal.push(id);
          }
        } else if (now - ct > tombstoneTtl) {
          deleteCloudPermanent.push(id);
        }
        continue;
      }

      // Cloud has the doc active.
      if (!l) {
        pull.push({ id, cloud: c, reason: 'missing-local' });
        continue;
      }
      if (ct > lt) {
        pull.push({ id, cloud: c, reason: 'remote-newer' });
        continue;
      }
      if (lt > ct) {
        if (!skipped) push.push({ id, doc: l, cloud: c, reason: 'local-newer' });
        continue;
      }
      // Same timestamp: identical changeId means both sides agree.
      const lc = l.changeId || null;
      const cc = c.changeId || null;
      if (lc === cc) continue;
      if (!skipped) push.push({ id, doc: l, cloud: c, reason: 'local-changed' });
      else pull.push({ id, cloud: c, reason: 'remote-changed' });
    } else if (l) {
      // Local-only document → upload it.
      if (!skipped) push.push({ id, doc: l, cloud: null, reason: 'new' });
    }
  }

  return { push, pull, deleteLocal, deleteCloudPermanent };
}

/* ------------------------------------------------------------------ */
/* Friendly error messages                                              */
/* ------------------------------------------------------------------ */

const AUTH_ERRORS = {
  'auth/popup-closed-by-user': null, // user cancelled — no message
  'auth/cancelled-popup-request': null,
  'auth/popup-blocked': 'Your browser blocked the sign-in popup. Allow popups for this site and try again.',
  'auth/operation-not-allowed': 'Google sign-in is not enabled for this Firebase project yet. Enable it in Firebase Console → Authentication → Sign-in method.',
  'auth/unauthorized-domain': 'This website’s domain is not listed in Firebase Console → Authentication → Settings → Authorized domains.',
  'auth/invalid-api-key': 'The Firebase API key looks invalid. Check the firebaseConfig values in src/firebase.js.',
  'auth/api-key-not-valid.-please-pass-a-valid-api-key.': 'The Firebase API key looks invalid. Check the firebaseConfig values in src/firebase.js.',
  'auth/network-request-failed': 'Network error during sign-in. Check your internet connection and try again.',
  'auth/internal-error': 'Google sign-in failed unexpectedly. Please try again.',
  'auth/account-exists-with-different-credential': 'An account already exists with this email using a different sign-in method.',
};

export function friendlyAuthError(err) {
  const code = err?.code || '';
  if (code in AUTH_ERRORS) return AUTH_ERRORS[code];
  if (/api-key/i.test(code) || /api key/i.test(err?.message || '')) {
    return 'The Firebase API key looks invalid. Check the firebaseConfig values in src/firebase.js.';
  }
  return err?.message || 'Google sign-in failed. Please try again.';
}

export function friendlySyncError(err) {
  const code = err?.code || '';
  if (code === 'permission-denied' || /permission/i.test(err?.message || '')) {
    return 'Cloud sync was denied by Firestore security rules. Publish the rules from firestore.rules in the Firebase Console.';
  }
  if (code === 'unavailable' || /offline|network/i.test(err?.message || '')) {
    return 'Cloud is unreachable right now — changes are saved on this device and will sync when you are back online.';
  }
  if (code === 'unauthenticated') return 'Your session expired. Please sign in with Google again.';
  if (code === 'resource-exhausted') return 'Firestore quota reached. Try again later or upgrade your Firebase plan.';
  return err?.message || 'Cloud sync hit a problem. Retrying shortly.';
}
