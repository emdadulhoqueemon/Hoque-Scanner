import { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState } from 'react';
import { getAllDocs, putDoc, removeDocRecord, getAssets, putAssets, clearAllData } from '../lib/db.js';
import { uid } from '../lib/utils.js';

const AppContext = createContext(null);

const TOAST_TTL = 3600;

const sortDocs = (list) => [...list].sort((a, b) => (b.updatedAt || 0) - (a.updatedAt || 0));

export function AppProvider({ children }) {
  const [docs, setDocs] = useState([]);
  const [loaded, setLoaded] = useState(false);
  const [toasts, setToasts] = useState([]);
  const [storageError, setStorageError] = useState(null);
  const toastId = useRef(0);
  const docsRef = useRef(docs);
  docsRef.current = docs;
  // Local mutation listeners (the cloud sync layer subscribes here).
  const localListeners = useRef(new Set());
  const cloudLoaderRef = useRef(null);
  const setCloudLoader = useCallback((loader) => { cloudLoaderRef.current = loader; }, []);

  const emitLocal = useCallback((evt) => {
    for (const fn of localListeners.current) {
      try {
        fn(evt);
      } catch {
        /* listener errors never break saving */
      }
    }
  }, []);

  const subscribeLocal = useCallback((fn) => {
    localListeners.current.add(fn);
    return () => localListeners.current.delete(fn);
  }, []);

  const dismissToast = useCallback((id) => {
    setToasts((list) => list.filter((t) => t.id !== id));
  }, []);

  const toast = useCallback(
    (message, opts = {}) => {
      const id = ++toastId.current;
      const item = {
        id,
        message,
        tone: opts.tone || 'default', // default | success | error
        action: opts.action || null,
        duration: opts.duration ?? TOAST_TTL,
      };
      setToasts((list) => [...list.slice(-2), item]);
      if (item.duration > 0) {
        setTimeout(() => dismissToast(id), item.duration);
      }
      return id;
    },
    [dismissToast],
  );

  // Initial load
  useEffect(() => {
    let cancelled = false;
    (async () => {
      try {
        const list = await getAllDocs();
        if (cancelled) return;
        setDocs(sortDocs(list || []));
      } catch (err) {
        if (!cancelled) setStorageError(err?.message || 'Could not read saved documents.');
      } finally {
        if (!cancelled) setLoaded(true);
      }
    })();
    return () => {
      cancelled = true;
    };
  }, []);

  const persistDoc = useCallback(async (doc) => {
    try {
      await putDoc(doc);
      setStorageError(null);
    } catch (err) {
      setStorageError(err?.message || 'Could not save document.');
      toast(err?.message || 'Could not save document. Device storage may be full.', { tone: 'error', duration: 5000 });
      throw err;
    }
  }, [toast]);

  /**
   * Insert or update a document (metadata only).
   * Every save gets a fresh `changeId` and `updatedAt` so cloud sync can tell
   * which side changed last. Local-only fields (cloudUid) are preserved.
   */
  const saveDoc = useCallback(
    async (doc) => {
      const now = Date.now();
      const prev = docsRef.current.find((d) => d.id === doc.id) || null;
      const next = {
        ...(prev?.cloudUid ? { cloudUid: prev.cloudUid } : {}),
        ...(prev ? { starred: !!prev.starred, folder: prev.folder || '', tags: prev.tags || [], fileRevision: prev.fileRevision, fileParts: prev.fileParts, fileType: prev.fileType, fileBytes: prev.fileBytes, fileDirty: prev.fileDirty, localFileVersion: prev.localFileVersion, fileCacheRevision: prev.fileCacheRevision, localOriginal: prev.localOriginal } : {}),
        ...doc,
        createdAt: doc.createdAt || prev?.createdAt || now,
        updatedAt: now,
        changeId: uid('chg'),
      };
      // A fresh save is a new cloud sync attempt.
      delete next.cloudSkippedAt;
      delete next.cloudSkipReason;
      const updated = (() => {
        const exists = docsRef.current.some((d) => d.id === next.id);
        return sortDocs(exists ? docsRef.current.map((d) => (d.id === next.id ? next : d)) : [next, ...docsRef.current]);
      })();
      docsRef.current = updated;
      setDocs(updated);
      await persistDoc(next);
      emitLocal({ type: 'save', id: next.id });
      return next;
    },
    [persistDoc, emitLocal],
  );

  const updateDoc = useCallback(
    async (id, patch) => {
      const current = docsRef.current.find((d) => d.id === id);
      if (!current) return null;
      return saveDoc({ ...current, ...(typeof patch === 'function' ? patch(current) : patch) });
    },
    [saveDoc],
  );

  const deleteDoc = useCallback(
    async (id) => {
      const prev = docsRef.current;
      const target = prev.find((d) => d.id === id);
      // Keep a snapshot of the assets so “Undo” restores the full document.
      const assetSnapshot = target ? await getAssets(id).catch(() => null) : null;
      const deletedAt = Date.now();
      const changeId = uid('chg');
      docsRef.current = prev.filter((d) => d.id !== id);
      setDocs(docsRef.current);
      try {
        await removeDocRecord(id);
      } catch (err) {
        docsRef.current = prev;
        setDocs(prev);
        toast('Could not delete document.', { tone: 'error' });
        throw err;
      }
      if (target) {
        emitLocal({ type: 'delete', id, doc: target, updatedAt: deletedAt, changeId });
        toast(`Deleted “${target.title}”`, {
          action: {
            label: 'Undo',
            onClick: async () => {
              const restored = {
                ...target,
                updatedAt: Date.now(),
                changeId: uid('chg'),
              };
              docsRef.current = sortDocs([restored, ...docsRef.current.filter((d) => d.id !== restored.id)]);
              setDocs(docsRef.current);
              try {
                await putDoc(restored);
                if (assetSnapshot) await putAssets(id, assetSnapshot);
              } catch {
                /* ignore */
              }
              emitLocal({ type: 'save', id, doc: restored });
            },
          },
        });
      }
    },
    [toast, emitLocal],
  );

  const saveAssets = useCallback(async (id, data) => {
    try {
      await putAssets(id, data);
    } catch (err) {
      toast(err?.message || 'Could not store images. Device storage may be full.', { tone: 'error', duration: 5000 });
      throw err;
    }
    const current = docsRef.current.find(d => d.id === id);
    if (current) {
      const next = { ...current, fileDirty: true, localOriginal: true, localFileVersion: uid('file') };
      docsRef.current = docsRef.current.map(d => d.id === id ? next : d);
      setDocs(docsRef.current);
      await putDoc(next);
    }
    emitLocal({ type: 'assets', id });
  }, [toast, emitLocal]);

  const getLocalAssets = useCallback((id) => getAssets(id), []);
  const loadAssets = useCallback(async (id) => {
    try {
      const local = await getAssets(id);
      const meta = docsRef.current.find(d => d.id === id);
      if (local && (meta?.fileDirty || !meta?.fileRevision || meta.fileCacheRevision === meta.fileRevision)) return local;
      if (!cloudLoaderRef.current || !meta?.fileRevision) {
        if (local) toast('The latest version is unavailable. Connect and try again.', { tone: 'error' });
        return null;
      }
      try {
        const revision = meta.fileRevision;
        const data = await cloudLoaderRef.current(meta);
        const current = docsRef.current.find(d => d.id === id);
        // Never overwrite a local edit, a newly selected account, or a newer revision.
        if (!data || !current || current.fileRevision !== revision || current.fileDirty) return local || null;
        await putAssets(id, data);
        const next = { ...current, localOriginal: false, fileCacheRevision: revision };
        docsRef.current = docsRef.current.map(d => d.id === id ? next : d);
        setDocs(docsRef.current); await putDoc(next);
        return data;
      } catch (error) {
        toast(error?.message || 'The latest version is unavailable. Try again when online.', { tone: 'error' });
        return null;
      }
    } catch { return null; }
  }, [toast]);

  /** Write a document pulled from the cloud verbatim (keeps remote timestamps). */
  const putRemoteDoc = useCallback(async (meta) => {
    await persistDoc(meta);
    const updated = sortDocs(
      docsRef.current.some((d) => d.id === meta.id)
        ? docsRef.current.map((d) => (d.id === meta.id ? meta : d))
        : [meta, ...docsRef.current],
    );
    docsRef.current = updated;
    setDocs(updated);
  }, [persistDoc]);

  /** Store assets that came from the cloud without echoing a local change. */
  const putRemoteAssets = useCallback(async (id, data) => {
    try {
      await putAssets(id, data);
    } catch {
      /* device storage may be full — the cloud copy still exists */
    }
  }, []);

  /** Remove a document deleted on another device (no tombstone, no toast). */
  const removeLocalDocSilently = useCallback(async (id) => {
    docsRef.current = docsRef.current.filter((d) => d.id !== id);
    setDocs(docsRef.current);
    try {
      await removeDocRecord(id);
    } catch {
      /* ignore */
    }
  }, []);

  /**
   * Patch a local document's sync markers (cloudUid / contentRev / skip flags)
   * WITHOUT bumping updatedAt or emitting a local change event.
   * `docsRef.current` is updated synchronously so back-to-back markers
   * (cloudUid → contentRev) can't overwrite each other before React re-renders.
   */
  const patchSyncMarker = useCallback(async (id, patch) => {
    const cur = docsRef.current.find((d) => d.id === id);
    if (!cur) return;
    const next = { ...cur, ...patch };
    if (Object.keys(patch).every((k) => cur[k] === next[k])) return;
    docsRef.current = docsRef.current.map((d) => (d.id === id ? next : d));
    setDocs((list) => list.map((d) => (d.id === id ? next : d)));
    try {
      await putDoc(next);
    } catch {
      /* ignore */
    }
  }, []);

  const markCloudFile = useCallback(async (id, cloudUid, manifest, version) => {
    const current = docsRef.current.find(d => d.id === id);
    if (!current) return;
    const unchanged = current.localFileVersion === version;
    await patchSyncMarker(id, { cloudUid, ...manifest, ...(unchanged ? { fileDirty: false, fileCacheRevision: manifest.fileRevision } : {}) });
  }, [patchSyncMarker]);

  /** Record which Google account owns a synced document (local-only marker). */
  const markCloudSynced = useCallback(
    (id, cloudUid) => patchSyncMarker(id, { cloudUid }),
    [patchSyncMarker],
  );

  /**
   * Record the cloud content signature after a push (local-only marker).
   * Deliberately does NOT bump updatedAt/changeId, so it never triggers a sync.
   */
  const markCloudRev = useCallback(
    (id, contentRev) => patchSyncMarker(id, { contentRev: contentRev || null }),
    [patchSyncMarker],
  );

  /** Remember that a document can't be pushed (e.g. PDF too large for Firestore). */
  const markCloudSkipped = useCallback(async (id, reason = 'too-large') => {
    const cur = docsRef.current.find((d) => d.id === id);
    if (!cur) return;
    return patchSyncMarker(id, { cloudSkippedAt: cur.updatedAt || Date.now(), cloudSkipReason: reason });
  }, [patchSyncMarker]);

  const wipeAll = useCallback(async () => {
    const removed = docsRef.current;
    await clearAllData();
    docsRef.current = [];
    setDocs([]);
    emitLocal({ type: 'wipe', docs: removed });
  }, [emitLocal]);

  const getDoc = useCallback((id) => docsRef.current.find((d) => d.id === id) || null, []);
  const getDocsSnapshot = useCallback(() => docsRef.current, []);

  const value = useMemo(
    () => ({
      docs,
      loaded,
      toasts,
      storageError,
      toast,
      dismissToast,
      saveDoc,
      updateDoc,
      deleteDoc,
      saveAssets,
      loadAssets,
      getLocalAssets, setCloudLoader, markCloudFile,
      putRemoteDoc,
      putRemoteAssets,
      removeLocalDocSilently,
      markCloudSynced,
      markCloudSkipped,
      markCloudRev,
      subscribeLocal,
      wipeAll,
      getDoc,
      getDocsSnapshot,
      newId: uid,
    }),
    [docs, loaded, toasts, storageError, toast, dismissToast, saveDoc, updateDoc, deleteDoc, saveAssets, loadAssets, getLocalAssets, setCloudLoader, markCloudFile, putRemoteDoc, putRemoteAssets, removeLocalDocSilently, markCloudSynced, markCloudSkipped, markCloudRev, subscribeLocal, wipeAll, getDoc, getDocsSnapshot],
  );

  return <AppContext.Provider value={value}>{children}</AppContext.Provider>;
}

export function useApp() {
  const ctx = useContext(AppContext);
  if (!ctx) throw new Error('useApp must be used inside AppProvider');
  return ctx;
}
