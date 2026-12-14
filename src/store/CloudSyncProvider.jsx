import { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState } from 'react';
import { friendlyAuthError, friendlySyncError } from '../lib/cloudCodec.js';
import { useApp } from './AppStore.jsx';

const CloudContext = createContext(null);

// Firebase lives in its own lazily-loaded chunk (src/firebase.js), so the app
// opens instantly and keeps working offline even before the SDK arrives.
// (Vite statically analyses these string literals, so the chunk still splits.)
const loadFirebase = () => import('../firebase.js');
let cloudSyncPromise = null;
const loadCloudSync = () => {
  if (!cloudSyncPromise) {
    cloudSyncPromise = import('../lib/cloudSync.js').catch((err) => {
      cloudSyncPromise = null;
      throw err;
    });
  }
  return cloudSyncPromise;
};

/** Pick the few profile fields the UI shows. */
function pickUser(u) {
  if (!u) return null;
  return {
    uid: u.uid,
    displayName: u.displayName || '',
    email: u.email || '',
    photoURL: u.photoURL || '',
  };
}

const baseSync = {
  // unconfigured | signed-out | connecting | syncing | synced | error
  state: 'connecting',
  label: '',
  lastSyncAt: null,
  error: '',
  stats: null,
};

export function CloudProvider({ children }) {
  const app = useApp();
  const [configured, setConfigured] = useState(null); // null = still checking
  const [authReady, setAuthReady] = useState(false);
  const [user, setUser] = useState(null);
  const [initError, setInitError] = useState('');
  const [sync, setSync] = useState(baseSync);
  const [busyAuth, setBusyAuth] = useState(false);
  const syncRef = useRef(null);
  const lastToastRef = useRef(0);
  const appRef = useRef(app);
  appRef.current = app;

  /* ---------------- Auth state ---------------- */
  useEffect(() => {
    let cancelled = false;
    let unsub = null;
    (async () => {
      let fb;
      try {
        fb = await loadFirebase();
      } catch (err) {
        if (!cancelled) {
          setInitError(err?.message || 'Could not load Firebase.');
          setConfigured(false);
          setAuthReady(true);
        }
        return;
      }
      if (cancelled) return;
      // Keys still placeholders → run local-only, no SDK calls at all.
      setConfigured(Boolean(fb.isFirebaseConfigured));
      if (!fb.isFirebaseConfigured) {
        setAuthReady(true);
        setSync({ ...baseSync, state: 'unconfigured' });
        return;
      }
      try {
        // Complete a pending redirect sign-in (popup fallback), ignoring errors.
        fb.getRedirectResult(fb.auth).catch(() => {});
        unsub = fb.onAuthStateChanged(fb.auth, (u) => {
          if (cancelled) return;
          setUser(pickUser(u));
          setAuthReady(true);
        });
      } catch (err) {
        if (cancelled) return;
        setInitError(err?.message || 'Could not start Firebase Auth.');
        setAuthReady(true);
      }
    })();
    return () => {
      cancelled = true;
      try { unsub?.(); } catch { /* ignore */ }
    };
  }, []);

  /* ---------------- Real-time sync while signed in ---------------- */
  const uid = user?.uid || null;
  useEffect(() => {
    if (!configured) {
      if (configured === false) setSync((s) => (s.state === 'connecting' ? { ...s, state: 'unconfigured' } : s));
      return undefined;
    }
    if (!authReady) return undefined;
    if (!uid) {
      setSync({ ...baseSync, state: 'signed-out' });
      return undefined;
    }
    let stopped = false;
    let handle = null;
    setSync((s) => ({ ...s, state: 'connecting', error: '', label: 'Connecting…' }));

    (async () => {
      try {
        const live = appRef.current;
        const { startCloudSync } = await loadCloudSync();
        const onStatus = (patch) => {
          if (stopped) return;
          setSync((prev) => {
            const next = { ...prev, ...patch };
            if (patch.state === 'error') {
              next.error = friendlySyncError(patch.error);
              next.state = 'error';
              next.label = '';
              // One toast per distinct error, at most every 20 s.
              const now = Date.now();
              if (now - lastToastRef.current > 20000) {
                lastToastRef.current = now;
                live.toast(next.error, { tone: 'error', duration: 6000 });
              }
            } else if (patch.state === 'synced') {
              next.error = '';
            }
            return next;
          });
        };

        handle = await startCloudSync(uid, {
          getLocalDocs: () => live.getDocsSnapshot(),
          loadLocalAssets: (id) => live.loadAssets(id),
          hasLocalAssets: async (id) => Boolean(await live.loadAssets(id)),
          markCloudSynced: (id, u) => live.markCloudSynced(id, u),
          markCloudSkipped: (id, reason) => live.markCloudSkipped(id, reason),
          markCloudRev: (id, rev) => live.markCloudRev(id, rev),
          applyPull: async (meta, assets, { metadataOnly, cloud } = {}) => {
            const nextMeta = { ...meta, cloudUid: uid, contentRev: cloud?.contentRev || null };
            if (!metadataOnly && assets) await live.putRemoteAssets(nextMeta.id, assets);
            await live.putRemoteDoc(nextMeta);
          },
          applyRemoteDelete: (id) => live.removeLocalDocSilently(id),
          onStatus,
          onLocalChange: (cb) => live.subscribeLocal(cb),
        });
        if (stopped) {
          handle.stop();
          return;
        }
        syncRef.current = handle;
      } catch (err) {
        if (!stopped) setSync({ ...baseSync, state: 'error', error: friendlySyncError(err) });
      }
    })();

    // Local mutations → schedule a sync pass; deletions become cloud tombstones.
    const offLocal = appRef.current.subscribeLocal((evt) => {
      if (!handle) return;
      if (evt?.type === 'delete' && evt.id) {
        (async () => {
          try {
            setSync((s) => ({ ...s, state: 'syncing', label: 'Removing from cloud…' }));
            const { pushTombstone } = await loadCloudSync();
            await pushTombstone(uid, evt.id, evt.updatedAt, evt.changeId);
            handle?.trigger();
          } catch (err) {
            setSync((s) => ({ ...s, state: 'error', error: friendlySyncError(err), label: '' }));
          }
        })();
      } else if (evt?.type === 'wipe') {
        (async () => {
          try {
            const { pushTombstone } = await loadCloudSync();
            for (const d of evt.docs || []) {
              await pushTombstone(uid, d.id, d.updatedAt || Date.now(), null).catch(() => {});
            }
            handle?.trigger();
          } catch { /* ignore */ }
        })();
      } else {
        handle.trigger();
      }
    });

    return () => {
      stopped = true;
      if (syncRef.current === handle) syncRef.current = null;
      try { offLocal?.(); } catch { /* ignore */ }
      try { handle?.stop(); } catch { /* ignore */ }
    };
  }, [configured, authReady, uid]);

  /* ---------------- Actions ---------------- */
  const signIn = useCallback(async () => {
    if (busyAuth) return;
    setBusyAuth(true);
    try {
      const fb = await loadFirebase();
      if (!fb.isFirebaseConfigured) {
        appRef.current.toast('Add your Firebase keys in src/firebase.js to enable Google Sign-In.', { tone: 'default', duration: 5000 });
        return;
      }
      try {
        await fb.signInWithPopup(fb.auth, fb.googleProvider);
      } catch (err) {
        const code = err?.code || '';
        // Popup blocked / unsupported → fall back to a full-page redirect.
        if (code === 'auth/popup-blocked' || code === 'auth/operation-not-supported-in-this-environment') {
          await fb.signInWithRedirect(fb.auth, fb.googleProvider);
          return;
        }
        const msg = friendlyAuthError(err);
        if (msg) appRef.current.toast(msg, { tone: 'error', duration: 6500 });
      }
    } catch (err) {
      const msg = friendlyAuthError(err);
      if (msg) appRef.current.toast(msg, { tone: 'error', duration: 6500 });
    } finally {
      setBusyAuth(false);
    }
  }, [busyAuth]);

  const signOut = useCallback(async () => {
    try {
      const fb = await loadFirebase();
      await fb.signOut(fb.auth);
      setSync({ ...baseSync, state: 'signed-out' });
      appRef.current.toast('Signed out — your documents stay on this device', { tone: 'success' });
    } catch (err) {
      appRef.current.toast(err?.message || 'Could not sign out.', { tone: 'error' });
    }
  }, []);

  const syncNow = useCallback(() => {
    syncRef.current?.trigger();
  }, []);

  const value = useMemo(
    () => ({
      configured: Boolean(configured),
      configuredKnown: configured !== null,
      authReady,
      initError,
      user,
      sync,
      busyAuth,
      signIn,
      signOut,
      syncNow,
    }),
    [configured, authReady, initError, user, sync, busyAuth, signIn, signOut, syncNow],
  );

  return <CloudContext.Provider value={value}>{children}</CloudContext.Provider>;
}

export function useCloud() {
  const ctx = useContext(CloudContext);
  if (!ctx) throw new Error('useCloud must be used inside CloudProvider');
  return ctx;
}
