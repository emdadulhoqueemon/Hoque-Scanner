// ============================================================================
// Firebase — Google Sign-In (Auth) + Cloud Firestore (real-time sync)
// ----------------------------------------------------------------------------
// SETUP (5 minutes, the free Spark plan is enough):
//   1. Create a project → https://console.firebase.google.com
//   2. Add a Web app (the </> icon) and copy the config object it shows.
//   3. Paste your keys into `firebaseConfig` below (replace the placeholders).
//   4. In the Firebase console enable:
//        • Build → Authentication → Sign-in method → Google → Enable
//        • Build → Firestore Database → Create database (production mode)
//        • Authentication → Settings → Authorized domains → add the domains
//          you open the app from (e.g. `localhost` + your deployed domain)
//   5. Publish the security rules from `firestore.rules` (repo root) under
//      Firestore Database → Rules → Publish.
//
// Prefer not to commit keys? Put them in a `.env.local` file instead — env
// vars take precedence over the placeholders below:
//   VITE_FIREBASE_API_KEY=...             VITE_FIREBASE_AUTH_DOMAIN=...
//   VITE_FIREBASE_PROJECT_ID=...          VITE_FIREBASE_STORAGE_BUCKET=...
//   VITE_FIREBASE_MESSAGING_SENDER_ID=... VITE_FIREBASE_APP_ID=...
//
// NOTE: Firebase web config values are not secrets (they publicly identify
// the project) — access is protected by the Firestore security rules.
// ============================================================================

import { getApp, getApps, initializeApp } from 'firebase/app';
import { getAuth, GoogleAuthProvider } from 'firebase/auth';
import {
  getFirestore,
  initializeFirestore,
  persistentLocalCache,
  persistentMultipleTabManager,
} from 'firebase/firestore';

const env = import.meta.env || {};

/* ↓↓↓  PASTE YOUR FIREBASE PROJECT KEYS HERE  ↓↓↓ */
export const firebaseConfig = {
  apiKey: env.VITE_FIREBASE_API_KEY || 'AIzaSyBLb7xQ-tBH13NDLlrEvW8P4QG0OuEA1pY',
  authDomain: env.VITE_FIREBASE_AUTH_DOMAIN || 'hoque-scanner.firebaseapp.com',
  projectId: env.VITE_FIREBASE_PROJECT_ID || 'hoque-scanner',
  storageBucket: env.VITE_FIREBASE_STORAGE_BUCKET || 'hoque-scanner.firebasestorage.app',
  messagingSenderId: env.VITE_FIREBASE_MESSAGING_SENDER_ID || '577718109299',
  appId: env.VITE_FIREBASE_APP_ID || '1:577718109299:web:513f28701358d82c0d1606',
  measurementId: env.VITE_FIREBASE_MEASUREMENT_ID || 'G-7DZMK7XCSN',
};
/* ↑↑↑  PASTE YOUR FIREBASE PROJECT KEYS HERE  ↑↑↑ */

/** True once real keys have been added (placeholders start with `YOUR_`). */
export const isFirebaseConfigured = Object.values(firebaseConfig).every(
  (v) => typeof v === 'string' && v.length > 0 && !/^your_/i.test(v),
);

// ---- App ---------------------------------------------------------------------
// Reuse the app instance across Vite hot reloads.
export const app = isFirebaseConfigured ? (getApps().length ? getApp() : initializeApp(firebaseConfig)) : null;

// ---- Google Sign-In (Auth) ---------------------------------------------------
export const auth = app ? getAuth(app) : null;

export const googleProvider = new GoogleAuthProvider();
// Always let the user pick the Google account (no silent auto sign-in).
googleProvider.setCustomParameters({ prompt: 'select_account' });

// ---- Cloud Firestore with offline persistence enabled ------------------------
// persistentLocalCache keeps an IndexedDB mirror of the synced documents, so
// the app opens instantly (cached data) and keeps working offline; the
// multi-tab manager makes that cache safe when several tabs are open at once.
// This is the modern replacement for enableIndexedDbPersistence().
function createFirestore(firebaseApp) {
  try {
    return initializeFirestore(firebaseApp, {
      localCache: persistentLocalCache({ tabManager: persistentMultipleTabManager() }),
    });
  } catch {
    // Already initialized (e.g. Vite hot reload) → reuse the existing instance.
    return getFirestore(firebaseApp);
  }
}
export const db = app ? createFirestore(app) : null;

// Re-export the SDK functions the sync layer calls, so the rest of the app
// only ever imports Firebase through this one file.
export {
  signInWithEmailAndPassword,
  createUserWithEmailAndPassword,
  onAuthStateChanged,
  signInWithPopup,
  signInWithRedirect,
  getRedirectResult,
  signOut,
} from 'firebase/auth';
export {
  collection,
  doc,
  setDoc,
  getDoc,
  getDocs,
  deleteDoc,
  updateDoc,
  onSnapshot,
  serverTimestamp,
  writeBatch,
} from 'firebase/firestore';

/**
 * The sync layer imports this file lazily (`await import('../firebase.js')`),
 * so the Firebase SDK lives in its own chunk and the app opens instantly even
 * before Firebase (or a network connection) is available.
 */
export const firebase = {
  app,
  auth,
  db,
  googleProvider,
  isFirebaseConfigured,
  firebaseConfig,
};

export default firebase;
