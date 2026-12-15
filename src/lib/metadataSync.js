// Lightweight Firestore sync. Document assets never leave IndexedDB.
import { db, collection, doc, setDoc, onSnapshot } from '../firebase.js';
import { fromCloudMeta, toCloudMeta, planSync } from './cloudCodec.js';
import { getMeta, setMeta } from './db.js';
import { uid as newId } from './utils.js';
import { uploadCloudFile } from './cloudFiles.js';

export function metadataPayload(local) {
  const meta = toCloudMeta(local);
  // Keep the payload well under the Firestore limit, even for imported metadata.
  meta.thumb = typeof meta.thumb === 'string' && meta.thumb.length <= 100_000 ? meta.thumb : null;
  meta.starred = Boolean(local.starred);
  meta.folder = typeof local.folder === 'string' ? local.folder.slice(0, 200) : '';
  meta.tags = Array.isArray(local.tags) ? local.tags.filter(t => typeof t === 'string').slice(0, 50).map(t => t.slice(0, 100)) : [];
  return meta;
}

export function startMetadataSync(uid, h) {
  let stopped = false, remote = null, timer = null, retryTimer = null, running = false, again = false;
  let pending = {};
  const pendingKey = `metadata-deletes:${uid}`;
  const ready = getMeta(pendingKey, {}).then(saved => { pending = { ...saved, ...pending }; });
  const refs = collection(db, 'users', uid, 'documents');
  function trigger() { if (stopped) return; clearTimeout(timer); timer = setTimeout(run, 250); }
  async function run() {
    if (stopped || !remote) return;
    if (running) { again = true; return; }
    running = true;
    try {
      await ready;
      for (const [id, tombstone] of Object.entries(pending)) {
        const local = h.getLocalDocs().find(d => d.id === id);
        // Undo creates a newer local record and cancels the queued deletion.
        if (local && local.updatedAt > tombstone.updatedAt) { delete pending[id]; await setMeta(pendingKey, pending); continue; }
        await setDoc(doc(db, 'users', uid, 'documents', id), tombstone);
        if (stopped) return;
        remote[id] = tombstone;
        delete pending[id]; await setMeta(pendingKey, pending);
      }
      // A pre-existing 'too-large' marker from older versions must not block metadata.
      const locals = h.getLocalDocs().map(d => ({ ...d, cloudSkipReason: null }));
      const plan = planSync({ localDocs: locals, cloudDocs: remote, uid });
      // A source device may publish a file for an existing metadata-only
      // record without changing its metadata timestamp or changeId.
      for (const local of locals) {
        const cloud = remote[local.id];
        if ((!local.cloudUid || local.cloudUid === uid) && cloud && !cloud.deleted && cloud.fileRevision
            && cloud.fileRevision !== local.fileRevision && !local.fileDirty
            && (cloud.updatedAt || 0) >= (local.updatedAt || 0)
            && !plan.pull.some(p => p.id === local.id)) {
          plan.pull.push({ id: local.id, cloud });
        }
      }
      let pushed = 0, pulled = 0;
      for (const { id, cloud } of plan.pull) {
        if (stopped) return;
        const local = h.getLocalDocs().find(d => d.id === id);
        // An editor can save while a reconciliation pass is running.
        if (local && (local.updatedAt || 0) > (cloud.updatedAt || 0)) { again = true; continue; }
        await h.applyPull({ ...local, ...fromCloudMeta(cloud), fileRevision: cloud.fileRevision || null, fileParts: cloud.fileParts || 0, fileType: cloud.fileType || null, fileBytes: cloud.fileBytes || 0, starred: !!cloud.starred, folder: cloud.folder || '', tags: Array.isArray(cloud.tags) ? cloud.tags : [], cloudUid: uid });
        pulled++;
      }
      for (const id of plan.deleteLocal) {
        if (stopped) return;
        // Never destroy locally stored originals due to a remote metadata deletion.
        if (await h.hasLocalAssets(id)) continue;
        await h.applyRemoteDelete(id);
      }
      // Also migrate metadata-only records and upload edits whose metadata
      // timestamps have already reached the server.
      const pushMap = new Map(plan.push.map(p => [p.id, p.doc]));
      for (const local of locals) {
        if (local.cloudUid && local.cloudUid !== uid) continue;
        const cloud = remote[local.id];
        if (cloud && !cloud.deleted && (local.fileDirty || !cloud.fileRevision)) pushMap.set(local.id, local);
      }
      for (const [id, local] of pushMap) {
        if (stopped) return;
        let manifest = remote[id]?.fileRevision ? {
          fileRevision: remote[id].fileRevision, fileParts: remote[id].fileParts,
          fileType: remote[id].fileType, fileBytes: remote[id].fileBytes || 0,
        } : null;
        const version = local.localFileVersion;
        const assets = h.loadLocalAssets ? await h.loadLocalAssets(id) : null;
        if (!assets && !manifest && !plan.push.some(p => p.id === id)) continue;
        if (assets && (local.fileDirty || !manifest)) {
          h.onStatus({ state: 'syncing', label: 'Uploading document…' });
          manifest = await uploadCloudFile(uid, local, assets, newId('file'));
          if (stopped) return;
          const current = h.getLocalDocs().find(d => d.id === id);
          // Do not publish an old upload after the file was edited/deleted.
          if (!current || current.localFileVersion !== version) { again = true; continue; }
        }
        const latest = h.getLocalDocs().find(d => d.id === id);
        if (!latest || latest.changeId !== local.changeId || latest.localFileVersion !== version) { again = true; continue; }
        // Keep a metadata-only legacy record until its source device uploads it.
        const payload = { ...metadataPayload(local), ...(manifest || {}) };
        await setDoc(doc(db, 'users', uid, 'documents', id), payload);
        if (stopped) return;
        remote[id] = payload;
        if (manifest && h.markCloudFile) await h.markCloudFile(id, uid, manifest, version);
        else await h.markCloudSynced(id, uid);
        pushed++;
      }
      if (!stopped) h.onStatus({ state: 'synced', lastSyncAt: Date.now(), ...(pushed || pulled ? { stats: { pushed, pulled } } : {}) });
    } catch (error) { if (!stopped) { h.onStatus({ state: 'error', error }); clearTimeout(retryTimer); retryTimer = setTimeout(trigger, 10000); } }
    finally { running = false; if (again) { again = false; trigger(); } }
  }
  const unsubscribe = onSnapshot(refs, { includeMetadataChanges: true }, snap => {
    if (stopped) return;
    // Don't reconcile an incomplete cache snapshot as if it were the server.
    if (snap.metadata?.fromCache) { h.onStatus({ state: 'offline' }); return; }
    remote = {};
    snap.forEach(s => { remote[s.id] = { ...s.data(), id: s.id }; });
    trigger();
  }, error => h.onStatus({ state: 'error', error }));
  const off = h.onLocalChange(evt => {
    const deleted = evt?.type === 'delete' ? [{ ...evt.doc, id: evt.id, updatedAt: evt.updatedAt, changeId: evt.changeId }] : evt?.type === 'wipe' ? evt.docs || [] : [];
    for (const item of deleted) {
      if (!item.id || (item.cloudUid && item.cloudUid !== uid)) continue;
      pending[item.id] = { id: item.id, deleted: true, updatedAt: evt.updatedAt || Date.now(), changeId: item.changeId || null, cloudVersion: 1 };
    }
    if (deleted.length) setMeta(pendingKey, pending);
    trigger();
  });
  return { trigger, stop() { stopped = true; clearTimeout(timer); clearTimeout(retryTimer); unsubscribe(); off(); } };
}

export function pushMetadataTombstone(uid, id, updatedAt, changeId) {
  return setDoc(doc(db, 'users', uid, 'documents', id), { id, deleted: true, updatedAt, changeId: changeId || null, cloudVersion: 1 });
}
