// ============================================================================
// Cloud sync engine (Firestore)
// ----------------------------------------------------------------------------
// Keeps the local IndexedDB library in step with users/{uid}/documents.
// The *decisions* (who wins, what to push/pull) live in the pure `planSync()`
// in cloudCodec.js — this file only does I/O:
//
//   pushDoc(uid, doc, assets)   local → cloud  (compress pages, upload deltas)
//   pullDoc(uid, cloudMeta)     cloud → local  (download pages / PDF chunks)
//   pushTombstone(uid, docId)   delete marker in the cloud
//   startCloudSync(uid, h)      real-time onSnapshot → planSync → apply
//
// Writes are ordered so a partial failure heals itself on the next pass:
//   upload pages/chunks FIRST, write document metadata LAST.
// ============================================================================

import {
  db,
  collection,
  doc,
  setDoc,
  getDocs,
  deleteDoc,
  updateDoc,
  onSnapshot,
  writeBatch,
} from '../firebase.js';
import {
  CLOUD_CHUNK_BYTES,
  MAX_CLOUD_BLOB_BYTES,
  cloudPageToAsset,
  fromCloudMeta,
  toCloudMeta,
  outputRev,
  hashString,
  splitIntoChunks,
  joinChunks,
  planSync,
} from './cloudCodec.js';
import { compressPageImage } from './cloudImage.js';

const docPath = (uid, id) => ['users', uid, 'documents', id];

/* ------------------------------------------------------------------ */
/* Collection helpers                                                   */
/* ------------------------------------------------------------------ */

function refs(uid, docId) {
  const base = docPath(uid, docId);
  return {
    doc: doc(db, ...base),
    pages: () => collection(db, ...base, 'pages'),
    page: (pageId) => doc(db, ...base, 'pages', pageId),
    chunks: () => collection(db, ...base, 'chunks'),
    chunk: (i) => doc(db, ...base, 'chunks', String(i)),
    docsCol: collection(db, 'users', uid, 'documents'),
  };
}

/** Firestore metadata payload for a local document (+ store-specific extras). */
function cloudMetaPayload(localDoc, extra = {}) {
  return { ...toCloudMeta(localDoc), ...extra };
}

/* ------------------------------------------------------------------ */
/* Listing                                                              */
/* ------------------------------------------------------------------ */

/** One-shot read of the user's cloud library → { docId: rawMeta }. */
export async function fetchCloudDocs(uid) {
  const snap = await getDocs(collection(db, 'users', uid, 'documents'));
  const out = {};
  snap.forEach((s) => {
    const raw = s.data();
    if (raw) out[s.id] = { ...raw, id: raw.id || s.id };
  });
  return out;
}

/* ------------------------------------------------------------------ */
/* Push: local → cloud                                                  */
/* ------------------------------------------------------------------ */

/** Collect ordered page images from a local document's assets. */
function localPageImages(doc, assets) {
  if (!doc || !assets) return [];
  if (doc.kind === 'id') {
    const pages = [];
    if (assets.front?.output) pages.push({ id: assets.front.id || 'front', role: 'front', order: 0, dataUrl: assets.front.output, page: assets.front });
    if (assets.back?.output) pages.push({ id: assets.back.id || 'back', role: 'back', order: 1, dataUrl: assets.back.output, page: assets.back });
    return pages;
  }
  if (doc.kind === 'scan') {
    const pages = [];
    (assets.pages || []).forEach((p, i) => {
      if (p?.output) pages.push({ id: p.id || `page-${i}`, order: i, dataUrl: p.output, page: p });
    });
    return pages;
  }
  return [];
}

/**
 * Upload a document (pages/PDF first, metadata last) to Firestore.
 * Pages whose rendered output hasn't changed since the last upload are skipped.
 *
 * @returns {Promise<{pagesUploaded:number, bytes:number, skipped?:string}>}
 */
export async function pushDoc(uid, doc, assets, { onProgress } = {}) {
  const r = refs(uid, doc.id);

  /* ---- PDF-only documents (merge / compress results) → chunked blob ---- */
  if (doc.kind === 'pdf') {
    const blob = assets?.blob;
    if (!blob) return { pagesUploaded: 0, bytes: 0, skipped: 'no-pages' };
    if (blob.size > MAX_CLOUD_BLOB_BYTES) {
      return { pagesUploaded: 0, bytes: 0, skipped: 'too-large' };
    }
    const chunkBytes = new Uint8Array(await blob.arrayBuffer());
    const chunks = splitIntoChunks(chunkBytes, CLOUD_CHUNK_BYTES);
    const contentRev = hashString(`pdf:${chunkBytes.length}:${chunks[0]?.data.slice(0, 64) || ''}`);
    // Skip rewriting chunks whose bytes and leading data match what's stored.
    const existing = new Map();
    try {
      const snap = await getDocs(r.chunks());
      snap.forEach((s) => existing.set(String(s.id), s.data()));
    } catch { /* first upload */ }

    let uploaded = 0;
    let batch = writeBatch(db);
    let inBatch = 0;
    const flush = async () => {
      if (inBatch > 0) {
        await batch.commit();
        batch = writeBatch(db);
        inBatch = 0;
      }
    };
    for (const ch of chunks) {
      const prev = existing.get(String(ch.i));
      const same = prev && prev.bytes === ch.bytes && prev.head === ch.data.slice(0, 96) && prev.tail === ch.data.slice(-96);
      if (same) continue;
      batch.set(r.chunk(ch.i), { i: ch.i, bytes: ch.bytes, head: ch.data.slice(0, 96), tail: ch.data.slice(-96), data: ch.data });
      inBatch++;
      uploaded++;
      if (inBatch >= 400) await flush();
      onProgress?.(ch.i + 1, chunks.length + 1);
    }
    await flush();
    // Drop stale trailing chunks (file shrank).
    for (const key of existing.keys()) {
      if (Number(key) >= chunks.length) await deleteDoc(r.chunk(key)).catch(() => {});
    }
    await setDoc(r.doc, cloudMetaPayload(doc, {
      store: 'chunks',
      chunkCount: chunks.length,
      blobBytes: chunkBytes.length,
      blobMime: blob.type || 'application/pdf',
      contentRev,
    }));
    return { pagesUploaded: uploaded, bytes: uploaded ? chunkBytes.length : 0, contentRev };
  }

  /* ---- Scan / ID documents → compressed page images in a sub-collection ---- */
  const imgs = localPageImages(doc, assets);
  if (!imgs.length) return { pagesUploaded: 0, bytes: 0, skipped: 'no-pages' };

  const existing = new Map();
  try {
    const snap = await getDocs(r.pages());
    snap.forEach((s) => existing.set(s.id, s.data()));
  } catch { /* first upload */ }

  let uploaded = 0;
  let bytes = 0;
  const revs = [];
  for (let i = 0; i < imgs.length; i++) {
    const { id: pageId, role, order, dataUrl, page } = imgs[i];
    onProgress?.(i + 1, imgs.length + 1);
    const localRev = outputRev(dataUrl, page?.outW || 0, page?.outH || 0);
    // Pages that came down from the cloud keep the rev they were uploaded
    // with, so they stay untouched unless the user actually edited them.
    const cameFromCloud = Boolean(page?.cloudRev && page?.cloudOutRev === localRev);
    const rev = cameFromCloud ? page.cloudRev : localRev;
    revs.push(`${pageId}:${order}:${rev}`);
    const prev = existing.get(pageId);
    // Unchanged output: skip recompression; patch only order/role if they moved.
    if (prev && prev.rev === rev) {
      if (prev.order !== order || (prev.role || null) !== (role || null)) {
        await updateDoc(r.page(pageId), { order, role: role || null });
      }
      continue;
    }

    const compressed = await compressPageImage(dataUrl);
    await setDoc(r.page(pageId), {
      id: pageId,
      role: role || null,
      order,
      name: page?.name || '',
      data: compressed.dataUrl,
      mime: compressed.mime,
      bytes: compressed.bytes,
      w: compressed.width,
      h: compressed.height,
      outW: page?.outW || compressed.width,
      outH: page?.outH || compressed.height,
      filter: page?.filter || doc.filter || 'magic',
      adjust: page?.adjust || null,
      rotation: page?.rotation || 0,
      rev,
    });
    uploaded++;
    bytes += compressed.bytes;
  }

  // Remove cloud pages that no longer exist locally (deleted/duplicated pages).
  const liveIds = new Set(imgs.map((p) => p.id));
  for (const key of existing.keys()) {
    if (!liveIds.has(key)) await deleteDoc(r.page(key)).catch(() => {});
  }

  // Metadata LAST so an interrupted upload is retried on the next pass.
  // contentRev only depends on the uploaded page revs — renames and PDF
  // settings changes don't invalidate it, so other devices skip the download.
  const contentRev = hashString(revs.join('|'));
  await setDoc(r.doc, cloudMetaPayload(doc, {
    store: 'pages',
    pageCount: imgs.length,
    contentRev,
  }));

  return { pagesUploaded: uploaded, bytes, contentRev };
}

/** Write a deletion tombstone in the cloud and free its stored pages. */
export async function pushTombstone(uid, docId, updatedAt = Date.now(), changeId = null) {
  const r = refs(uid, docId);
  // Metadata first (so the delete propagates immediately), then storage.
  await setDoc(r.doc, {
    id: docId,
    deleted: true,
    updatedAt,
    changeId,
    cloudVersion: 1,
  });
  for (const col of [r.pages(), r.chunks()]) {
    try {
      const snap = await getDocs(col);
      await Promise.all(snap.docs.map((s) => deleteDoc(s.ref).catch(() => {})));
    } catch { /* ignore — empty or offline */ }
  }
}

/* ------------------------------------------------------------------ */
/* Pull: cloud → local                                                  */
/* ------------------------------------------------------------------ */

/**
 * Download one cloud document into a local assets payload.
 *
 * When only the metadata changed (rename, PDF settings…) the pages are NOT
 * re-downloaded: `metadataOnly` tells the caller to keep the local assets.
 *
 * @param {string} uid
 * @param {object} cloudMeta  raw Firestore document data
 * @param {{ localDoc?: object }} [opts]
 * @returns {Promise<{assets: object|null, meta: object, ok: boolean, metadataOnly?: boolean}>}
 */
export async function pullDoc(uid, cloudMeta, { localDoc = null, hasLocalAssets = null } = {}) {
  const meta = fromCloudMeta(cloudMeta);
  const r = refs(uid, meta.id);

  // Same binary content (same contentRev) → nothing to download, as long as
  // the local copy is actually there (otherwise re-download it).
  if (cloudMeta.contentRev && localDoc?.contentRev && cloudMeta.contentRev === localDoc.contentRev) {
    const present = hasLocalAssets ? await hasLocalAssets(meta.id) : true;
    if (present) return { assets: null, meta, ok: true, metadataOnly: true };
  }

  try {
    if (cloudMeta.store === 'chunks') {
      const snap = await getDocs(r.chunks());
      const chunks = [];
      snap.forEach((s) => chunks.push(s.data()));
      if (!chunks.length) return { assets: null, meta, ok: true };
      const bytes = joinChunks(chunks);
      const blob = new Blob([bytes], { type: cloudMeta.blobMime || 'application/pdf' });
      return { assets: { blob }, meta, ok: true };
    }

    const snap = await getDocs(r.pages());
    const records = [];
    snap.forEach((s) => records.push({ ...s.data(), id: s.data().id || s.id }));
    if (!records.length) return { assets: null, meta, ok: true };
    records.sort((a, b) => (a.order ?? 0) - (b.order ?? 0) || String(a.id).localeCompare(String(b.id)));

    if (meta.kind === 'id') {
      const frontRec = records.find((x) => x.role === 'front') || records[0];
      const backRec = records.find((x) => x.role === 'back') || records.find((x) => x !== frontRec) || null;
      return {
        assets: {
          front: cloudPageToAsset(frontRec),
          back: cloudPageToAsset(backRec),
          layout: meta.idLayout || 'stacked',
          filter: meta.filter || 'magic',
        },
        meta,
        ok: true,
      };
    }
    return { assets: { pages: records.map((rec) => cloudPageToAsset(rec)) }, meta, ok: true };
  } catch {
    return { assets: null, meta, ok: false };
  }
}

/* ------------------------------------------------------------------ */
/* Real-time sync loop                                                  */
/* ------------------------------------------------------------------ */

/**
 * Start real-time two-way sync for a signed-in user.
 *
 * handlers:
 *   getLocalDocs()               → Promise<local docs[]>
 *   loadLocalAssets(id)          → Promise<assets | null>
 *   applyPull(meta, assets, o)   → Promise<void>  (write locally, no server echo)
 *   applyRemoteDelete(id)        → Promise<void>
 *   markCloudSynced(id, uid)     → Promise<void>  (record account ownership)
 *   markCloudSkipped(id)         → Promise<void>  (e.g. PDF too large to sync)
 *   onStatus(patch)              → void
 *   onLocalChange(cb)            → unsubscribe fn
 *
 * @returns {Promise<{trigger: () => void, stop: () => void}>}
 */
export async function startCloudSync(uid, handlers) {
  const docsCol = collection(db, 'users', uid, 'documents');
  let latestCloud = {};
  let disposed = false;
  let running = false;
  let rerun = false;
  let timer = null;

  const emit = (patch) => handlers.onStatus?.(patch);

  const runPass = async () => {
    if (disposed) return;
    if (running) {
      rerun = true;
      return;
    }
    running = true;
    const stats = { pushed: 0, pulled: 0, deleted: 0, bytes: 0 };
    try {
      emit({ state: 'syncing', label: 'Checking for changes…' });
      const localDocs = await handlers.getLocalDocs();
      const plan = planSync({ localDocs, cloudDocs: latestCloud, uid });
      const localById = new Map(localDocs.map((d) => [d.id, d]));

      // 1) PULL remote docs/changes first so the library updates instantly.
      for (let i = 0; i < plan.pull.length; i++) {
        const item = plan.pull[i];
        emit({ state: 'syncing', label: `Downloading ${i + 1} of ${plan.pull.length}…` });
        const { assets, meta, ok, metadataOnly } = await pullDoc(uid, item.cloud, {
          localDoc: localById.get(item.id) || null,
          hasLocalAssets: handlers.hasLocalAssets,
        });
        if (!ok) continue; // offline / transient — retried on the next pass
        await handlers.applyPull(meta, assets, { cloud: item.cloud, metadataOnly: Boolean(metadataOnly) });
        stats.pulled++;
      }

      // 2) PUSH local-only docs and local changes.
      for (let i = 0; i < plan.push.length; i++) {
        const item = plan.push[i];
        const doc = { ...item.doc, cloudUid: uid };
        if (item.doc.cloudUid !== uid) await handlers.markCloudSynced?.(item.id, uid);
        const assets = await handlers.loadLocalAssets(item.id);
        const res = await pushDoc(uid, doc, assets, {
          onProgress: (done, total) => emit({ state: 'syncing', label: `Uploading ${done} of ${total} pages…` }),
        });
        if (res?.skipped === 'too-large') {
          // Big PDFs stay local-only until they change or shrink.
          await handlers.markCloudSkipped?.(item.id, 'too-large');
        } else if (res?.skipped === 'no-pages') {
          // Nothing uploadable (e.g. legacy doc without outputs) — try again later.
        } else {
          if (res?.contentRev) await handlers.markCloudRev?.(item.id, res.contentRev);
          stats.pushed++;
          stats.bytes += res?.bytes || 0;
        }
      }

      // 3) Remote deletions (tombstones newer than our local copy).
      for (const id of plan.deleteLocal) {
        await handlers.applyRemoteDelete(id);
        stats.deleted++;
      }
      for (const id of plan.deleteCloudPermanent) {
        await deleteDoc(doc(db, ...docPath(uid, id))).catch(() => {});
      }

      // Keep the previous pass's stats when this pass changed nothing, so the
      // Profile summary still shows what the last real sync did.
      const hadWork = stats.pushed || stats.pulled || stats.deleted || stats.bytes;
      emit({ state: 'synced', lastSyncAt: Date.now(), ...(hadWork ? { stats } : {}), label: '' });
    } catch (err) {
      emit({ state: 'error', error: err, label: '' });
    } finally {
      running = false;
      if (rerun && !disposed) {
        rerun = false;
        schedule();
      }
    }
  };

  const schedule = () => {
    clearTimeout(timer);
    timer = setTimeout(runPass, 420);
  };

  // Real-time listener: fires right away with the cached snapshot, then on
  // every change made from any device (this one or another).
  const unsub = onSnapshot(
    docsCol,
    (snap) => {
      const next = {};
      snap.forEach((s) => {
        const raw = s.data();
        if (raw) next[s.id] = { ...raw, id: raw.id || s.id };
      });
      latestCloud = next;
      schedule();
    },
    (err) => emit({ state: 'error', error: err, label: '' }),
  );

  // Local saves notify us through the store.
  const offLocal = handlers.onLocalChange?.(() => schedule());

  return {
    trigger: () => schedule(),
    stop: () => {
      disposed = true;
      clearTimeout(timer);
      try { unsub(); } catch { /* ignore */ }
      try { offLocal?.(); } catch { /* ignore */ }
    },
  };
}
