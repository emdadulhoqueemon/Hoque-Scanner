// ============================================================================
// Local persistence
// ----------------------------------------------------------------------------
// Documents live fully on the user's device:
//   - `docs`    store: lightweight metadata + thumbnail (fast lists)
//   - `assets`  store: heavy page images / recipes (loaded when editing)
//   - `meta`    store: settings and flags
// Uses IndexedDB when available, with a localStorage fallback.
// ============================================================================

const DB_NAME = 'hoque-scanner';
const DB_VERSION = 1;
const STORES = ['docs', 'assets', 'meta'];
const LS_PREFIX = 'hoque-scanner:';

let dbPromise = null;
let useLocalStorage = false;

function hasIDB() {
  try {
    return typeof indexedDB !== 'undefined';
  } catch {
    return false;
  }
}

function openDB() {
  if (dbPromise) return dbPromise;
  dbPromise = new Promise((resolve, reject) => {
    let req;
    try {
      req = indexedDB.open(DB_NAME, DB_VERSION);
    } catch (err) {
      reject(err);
      return;
    }
    req.onupgradeneeded = () => {
      const db = req.result;
      for (const name of STORES) {
        if (!db.objectStoreNames.contains(name)) {
          db.createObjectStore(name, { keyPath: name === 'meta' ? 'key' : 'id' });
        }
      }
    };
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error || new Error('IndexedDB unavailable'));
    req.onblocked = () => reject(new Error('IndexedDB blocked'));
  });
  return dbPromise;
}

async function withStore(storeName, mode, fn) {
  if (useLocalStorage || !hasIDB()) return fn(null);
  try {
    const db = await openDB();
    return await new Promise((resolve, reject) => {
      const tx = db.transaction(storeName, mode);
      const store = tx.objectStore(storeName);
      let result;
      const r = fn(store);
      if (r && typeof r.then === 'function') {
        // not used; IDB requests are sync handles
      }
      if (r && 'onsuccess' in r) {
        r.onsuccess = () => {
          result = r.result;
        };
        r.onerror = () => reject(r.error);
      }
      tx.oncomplete = () => resolve(result);
      tx.onerror = () => reject(tx.error || new Error('IndexedDB transaction failed'));
      tx.onabort = () => reject(tx.error || new Error('IndexedDB transaction aborted'));
    });
  } catch (err) {
    // QuotaExceededError should surface to callers; other failures → LS fallback.
    if (err && (err.name === 'QuotaExceededError' || /quota/i.test(err.message || ''))) {
      throw new Error('Device storage is full. Delete some old documents or clear browser data and try again.');
    }
    if (mode === 'readonly') {
      useLocalStorage = true;
      return fn(null);
    }
    throw err;
  }
}

function lsGet(storeName) {
  try {
    const raw = localStorage.getItem(LS_PREFIX + storeName);
    return raw ? JSON.parse(raw) : [];
  } catch {
    return [];
  }
}

function lsSet(storeName, items) {
  try {
    localStorage.setItem(LS_PREFIX + storeName, JSON.stringify(items));
  } catch {
    throw new Error('Device storage is full. Delete some old documents and try again.');
  }
}

// ---- docs -----------------------------------------------------------------

export async function getAllDocs() {
  if (useLocalStorage || !hasIDB()) return lsGet('docs');
  try {
    return await withStore('docs', 'readonly', (store) => (store ? store.getAll() : null));
  } catch {
    return lsGet('docs');
  }
}

export async function getDocMeta(id) {
  if (useLocalStorage || !hasIDB()) return lsGet('docs').find((d) => d.id === id) || null;
  try {
    return await withStore('docs', 'readonly', (store) => (store ? store.get(id) : null));
  } catch {
    return lsGet('docs').find((d) => d.id === id) || null;
  }
}

export async function putDoc(doc) {
  if (useLocalStorage || !hasIDB()) {
    const all = lsGet('docs').filter((d) => d.id !== doc.id);
    all.push(doc);
    lsSet('docs', all);
    return doc;
  }
  return withStore('docs', 'readwrite', (store) => store.put(doc));
}

export async function removeDocRecord(id) {
  if (useLocalStorage || !hasIDB()) {
    lsSet('docs', lsGet('docs').filter((d) => d.id !== id));
    lsSet('assets', lsGet('assets').filter((a) => a.id !== id));
    return;
  }
  await withStore('docs', 'readwrite', (store) => store.delete(id));
  await withStore('assets', 'readwrite', (store) => store.delete(id));
}

// ---- assets ---------------------------------------------------------------

export async function getAssets(id) {
  if (useLocalStorage || !hasIDB()) {
    const found = lsGet('assets').find((a) => a.id === id) || null;
    return found ? found.data : null;
  }
  try {
    const rec = await withStore('assets', 'readonly', (store) => (store ? store.get(id) : null));
    return rec ? rec.data : null;
  } catch {
    const found = lsGet('assets').find((a) => a.id === id) || null;
    return found ? found.data : null;
  }
}

export async function putAssets(id, data) {
  if (useLocalStorage || !hasIDB()) {
    const all = lsGet('assets').filter((a) => a.id !== id);
    all.push({ id, data });
    lsSet('assets', all);
    return;
  }
  return withStore('assets', 'readwrite', (store) => store.put({ id, data }));
}

// ---- meta -----------------------------------------------------------------

export async function getMeta(key, fallback = null) {
  if (useLocalStorage || !hasIDB()) {
    try {
      const raw = localStorage.getItem(LS_PREFIX + 'meta:' + key);
      return raw ? JSON.parse(raw) : fallback;
    } catch {
      return fallback;
    }
  }
  try {
    const rec = await withStore('meta', 'readonly', (store) => (store ? store.get(key) : null));
    return rec ? rec.value : fallback;
  } catch {
    try {
      const raw = localStorage.getItem(LS_PREFIX + 'meta:' + key);
      return raw ? JSON.parse(raw) : fallback;
    } catch {
      return fallback;
    }
  }
}

export async function setMeta(key, value) {
  if (useLocalStorage || !hasIDB()) {
    try {
      localStorage.setItem(LS_PREFIX + 'meta:' + key, JSON.stringify(value));
    } catch {
      /* ignore */
    }
    return;
  }
  try {
    await withStore('meta', 'readwrite', (store) => store.put({ key, value }));
  } catch {
    try {
      localStorage.setItem(LS_PREFIX + 'meta:' + key, JSON.stringify(value));
    } catch {
      /* ignore */
    }
  }
}

/** Wipe all documents and assets (used by Profile → Clear data). */
export async function clearAllData() {
  if (useLocalStorage || !hasIDB()) {
    for (const name of ['docs', 'assets', 'meta']) localStorage.removeItem(LS_PREFIX + name);
    return;
  }
  await withStore('docs', 'readwrite', (store) => store.clear());
  await withStore('assets', 'readwrite', (store) => store.clear());
  await withStore('meta', 'readwrite', (store) => store.clear());
}

/** Rough storage usage in bytes (documents + assets). */
export async function estimateUsage() {
  try {
    let bytes = 0;
    const docs = await getAllDocs();
    bytes += JSON.stringify(docs).length;
    if (!useLocalStorage && hasIDB()) {
      // Sum assets sizes by reading them (accurate enough for a personal app)
      const assets = await withStore('assets', 'readonly', (store) => (store ? store.getAll() : null));
      if (assets) bytes = JSON.stringify(docs).length + JSON.stringify(assets).length;
    }
    let quota = null;
    if (typeof navigator !== 'undefined' && navigator.storage?.estimate) {
      const est = await navigator.storage.estimate();
      quota = est.quota ?? null;
      // Prefer browser-reported usage when available
      if (typeof est.usage === 'number' && est.usage > 0) bytes = Math.max(bytes, est.usage);
    }
    return { bytes, quota };
  } catch {
    return { bytes: 0, quota: null };
  }
}
