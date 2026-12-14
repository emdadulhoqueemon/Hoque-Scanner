import { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState } from 'react';
import { getAllDocs, putDoc, removeDocRecord, getAssets, putAssets, clearAllData } from '../lib/db.js';
import { uid } from '../lib/utils.js';

const AppContext = createContext(null);

const TOAST_TTL = 3600;

export function AppProvider({ children }) {
  const [docs, setDocs] = useState([]);
  const [loaded, setLoaded] = useState(false);
  const [toasts, setToasts] = useState([]);
  const [storageError, setStorageError] = useState(null);
  const toastId = useRef(0);
  const docsRef = useRef(docs);
  docsRef.current = docs;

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
        const sorted = (list || []).sort((a, b) => (b.updatedAt || 0) - (a.updatedAt || 0));
        setDocs(sorted);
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

  /** Insert or update a document (metadata only). */
  const saveDoc = useCallback(
    async (doc) => {
      const now = Date.now();
      const next = {
        ...doc,
        createdAt: doc.createdAt || now,
        updatedAt: now,
      };
      setDocs((list) => {
        const exists = list.some((d) => d.id === next.id);
        const merged = exists ? list.map((d) => (d.id === next.id ? next : d)) : [next, ...list];
        return merged.sort((a, b) => (b.updatedAt || 0) - (a.updatedAt || 0));
      });
      await persistDoc(next);
      return next;
    },
    [persistDoc],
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
      setDocs((list) => list.filter((d) => d.id !== id));
      try {
        await removeDocRecord(id);
      } catch (err) {
        setDocs(prev);
        toast('Could not delete document.', { tone: 'error' });
        throw err;
      }
      if (target) {
        toast(`Deleted “${target.title}”`, {
          action: {
            label: 'Undo',
            onClick: async () => {
              setDocs((list) => [target, ...list.filter((d) => d.id !== target.id)].sort((a, b) => (b.updatedAt || 0) - (a.updatedAt || 0)));
              try {
                await putDoc(target);
              } catch {
                /* ignore */
              }
            },
          },
        });
      }
    },
    [toast],
  );

  const saveAssets = useCallback(async (id, data) => {
    try {
      await putAssets(id, data);
    } catch (err) {
      toast(err?.message || 'Could not store images. Device storage may be full.', { tone: 'error', duration: 5000 });
      throw err;
    }
  }, [toast]);

  const loadAssets = useCallback(async (id) => {
    try {
      return await getAssets(id);
    } catch {
      return null;
    }
  }, []);

  const wipeAll = useCallback(async () => {
    await clearAllData();
    setDocs([]);
  }, []);

  const getDoc = useCallback((id) => docsRef.current.find((d) => d.id === id) || null, []);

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
      wipeAll,
      getDoc,
      newId: uid,
    }),
    [docs, loaded, toasts, storageError, toast, dismissToast, saveDoc, updateDoc, deleteDoc, saveAssets, loadAssets, wipeAll, getDoc],
  );

  return <AppContext.Provider value={value}>{children}</AppContext.Provider>;
}

export function useApp() {
  const ctx = useContext(AppContext);
  if (!ctx) throw new Error('useApp must be used inside AppProvider');
  return ctx;
}
