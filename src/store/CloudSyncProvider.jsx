import { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState } from 'react';
import { friendlyAuthError, friendlySyncError } from '../lib/cloudCodec.js';
import { useApp } from './AppStore.jsx';
import { getMeta, setMeta } from '../lib/db.js';

const CloudContext = createContext(null);

// Firebase lives in its own lazily-loaded chunk (src/firebase.js), so the app
// opens instantly and keeps working offline even before the SDK arrives.
// (Vite statically analyses these string literals, so the chunk still splits.)
const loadFirebase = () => import('../firebase.js');
let cloudSyncPromise = null;
const loadCloudSync = () => {
  if (!cloudSyncPromise) {
    cloudSyncPromise = import('../lib/metadataSync.js').catch((err) => {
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
  const [settings, setSettings] = useState({});
  const [settingsError, setSettingsError] = useState('');
  const [settingsRetry, setSettingsRetry] = useState(0);
  const settingsRef = useRef({});
  const settingsTimer = useRef(null);
  useEffect(() => () => clearTimeout(settingsTimer.current), [user?.uid]);
  const [online, setOnline] = useState(() => typeof navigator === 'undefined' || navigator.onLine);
  useEffect(() => { const update = () => setOnline(navigator.onLine); window.addEventListener('online', update); window.addEventListener('offline', update); return () => { window.removeEventListener('online', update); window.removeEventListener('offline', update); }; }, []);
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
        // Redirect failures should remain visible with a way to try signing in again.
        fb.getRedirectResult(fb.auth).catch(err => { if (!cancelled) setInitError(friendlyAuthError(err) || 'Sign-in failed. Please try again.'); });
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
    if (!authReady || !app.loaded) return undefined;
    if (!uid) {
      setSync({ ...baseSync, state: 'signed-out' });
      return undefined;
    }
    let stopped = false;
    let handle = null;
    setSync((s) => ({ ...s, state: 'connecting', error: '', label: 'Connecting…' }));
    appRef.current.setCloudLoader(async (meta) => {
      if (stopped || meta.cloudUid !== uid) return null;
      const { downloadCloudFile } = await import('../lib/cloudFiles.js');
      const assets = await downloadCloudFile(uid, meta);
      return stopped ? null : assets;
    });

    (async () => {
      try {
        const live = appRef.current;
        const { startMetadataSync } = await loadCloudSync();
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

        handle = await startMetadataSync(uid, {
          getLocalDocs: () => live.getDocsSnapshot(),
          loadLocalAssets: (id) => live.getLocalAssets(id),
          hasLocalAssets: async (id) => Boolean(await live.getLocalAssets(id)),
          markCloudFile: (id, u, manifest, version) => live.markCloudFile(id, u, manifest, version),
          markCloudSynced: (id, u) => live.markCloudSynced(id, u),
          markCloudSkipped: (id, reason) => live.markCloudSkipped(id, reason),
          markCloudRev: (id, rev) => live.markCloudRev(id, rev),
          applyPull: (meta) => live.putRemoteDoc(meta),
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


    return () => {
      stopped = true;
      appRef.current.setCloudLoader(null);
      if (syncRef.current === handle) syncRef.current = null;
      try { handle?.stop(); } catch { /* ignore */ }
    };
  }, [configured, authReady, uid, app.loaded]);

  // Preferences, folder/tag names and an explicitly saved signature are small,
  // account-scoped records. Never move one account's settings into another.
  useEffect(() => {
    let stopped = false, off = null;
    const key = `cloud-settings:${uid || 'guest'}`;
    settingsRef.current = {};
    setSettings({});
    setSettingsError('');
    (async () => {
      const local = await getMeta(key, {});
      if (stopped) return;
      settingsRef.current = local || {}; setSettings(local || {});
      if (!uid || !configured || !authReady) return;
      try {
        const fb = await loadFirebase();
        if (stopped) return;
        const ref = fb.doc(fb.db, 'users', uid, 'settings', 'profile');
        off = fb.onSnapshot(ref, { includeMetadataChanges: true }, async snap => {
          if (stopped || snap.metadata?.fromCache) return;
          setSettingsError('');
          const remote = snap.exists() ? snap.data() : null;
          const current = settingsRef.current;
          if (remote && (remote.updatedAt || 0) > (current.updatedAt || 0)) {
            settingsRef.current = remote; setSettings(remote); await setMeta(key, remote);
          } else if ((current.updatedAt || 0) > (remote?.updatedAt || 0)) {
            fb.setDoc(ref, current).catch(() => { if (!stopped) setSettingsError('Could not sync your preferences. Check your connection and retry.'); });
          }
        }, () => { if (!stopped) setSettingsError('Could not sync your preferences. Check your connection and retry.'); });
      } catch { if (!stopped) setSettingsError('Could not sync your preferences. Check your connection and retry.'); }
    })();
    return () => { stopped = true; off?.(); };
  }, [uid, configured, authReady, settingsRetry]);

  const updateSettings = useCallback(async (patch) => {
    const next = { ...settingsRef.current, ...patch, updatedAt: Date.now() };
    settingsRef.current = next; setSettings(next);
    await setMeta(`cloud-settings:${uid || 'guest'}`, next);
    if (uid && configured) {
      clearTimeout(settingsTimer.current);
      settingsTimer.current = setTimeout(async () => {
        try {
          const fb = await loadFirebase();
          fb.setDoc(fb.doc(fb.db, 'users', uid, 'settings', 'profile'), next).catch(err => {
            setSettingsError('Could not sync your preferences. Check your connection and retry.');
            appRef.current.toast(friendlySyncError(err), { tone: 'error' });
          });
        } catch { setSettingsError('Could not sync your preferences. Check your connection and retry.'); }
      }, 800);
    }
  }, [uid, configured]);

  const emailAuth = useCallback(async (email, password, signup = false) => {
    setBusyAuth(true);
    setInitError('');
    try {
      const fb = await loadFirebase();
      if (!fb.isFirebaseConfigured) throw new Error('Cloud sign-in is not configured.');
      await (signup ? fb.createUserWithEmailAndPassword : fb.signInWithEmailAndPassword)(fb.auth, email.trim(), password);
      return true;
    } catch (err) {
      appRef.current.toast(friendlyAuthError(err), { tone: 'error', duration: 6500 });
      return false;
    } finally { setBusyAuth(false); }
  }, []);

  /* ---------------- Actions ---------------- */
  const signIn = useCallback(async () => {
    if (busyAuth) return;
    setBusyAuth(true);
    setInitError('');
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
      sync: !online && user ? { ...sync, state: 'offline', label: 'Offline — changes stay on this device' } : sync,
      settings, updateSettings, emailAuth, settingsError, retrySettings: () => setSettingsRetry(n => n + 1),
      busyAuth,
      signIn,
      signOut,
      syncNow,
    }),
    [configured, authReady, initError, user, sync, busyAuth, signIn, signOut, syncNow, settings, updateSettings, emailAuth, online, settingsError],
  );

  return <CloudContext.Provider value={value}>{children}</CloudContext.Provider>;
}

export function useCloud() {
  const ctx = useContext(CloudContext);
  if (!ctx) throw new Error('useCloud must be used inside CloudProvider');
  return ctx;
}
