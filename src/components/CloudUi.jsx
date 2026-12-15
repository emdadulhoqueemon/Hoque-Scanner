import { useEffect, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { CloudCheck, CloudOff, CloudUpload, LogOut, RefreshCw, AlertTriangle, Settings2 } from 'lucide-react';
import { useCloud } from '../store/CloudSyncProvider.jsx';
import { Spinner, Modal } from './ui.jsx';
import { cn, formatDate } from '../lib/utils.js';

/* ------------------------------------------------------------------ */
/* Google "G" mark (official multi-colour SVG)                          */
/* ------------------------------------------------------------------ */
export function GoogleMark({ size = 18, className = '' }) {
  return (
    <svg width={size} height={size} viewBox="0 0 48 48" className={className} aria-hidden="true">
      <path fill="#EA4335" d="M24 9.5c3.54 0 6.71 1.22 9.21 3.6l6.85-6.85C35.9 2.38 30.47 0 24 0 14.62 0 6.51 5.38 2.56 13.22l7.98 6.19C12.43 13.72 17.74 9.5 24 9.5z" />
      <path fill="#4285F4" d="M46.98 24.55c0-1.57-.15-3.09-.38-4.55H24v9.02h12.94c-.58 2.96-2.26 5.48-4.78 7.18l7.73 6c4.51-4.18 7.09-10.36 7.09-17.65z" />
      <path fill="#FBBC05" d="M10.53 28.59c-.48-1.45-.76-2.99-.76-4.59s.27-3.14.76-4.59l-7.98-6.19C.92 16.46 0 20.12 0 24c0 3.88.92 7.54 2.56 10.78l7.97-6.19z" />
      <path fill="#34A853" d="M24 48c6.48 0 11.93-2.13 15.89-5.81l-7.73-6c-2.15 1.45-4.92 2.3-8.16 2.3-6.26 0-11.57-4.22-13.47-9.91l-7.98 6.19C6.51 42.62 14.62 48 24 48z" />
    </svg>
  );
}

/* ------------------------------------------------------------------ */
/* Sign in with Google button                                           */
/* ------------------------------------------------------------------ */
export function GoogleSignInButton({ className = '', label = 'Sign in with Google', block = false }) {
  const { configured, configuredKnown, busyAuth, signIn } = useCloud();
  return (
    <button
      type="button"
      onClick={signIn}
      disabled={!configuredKnown || !configured || busyAuth}
      data-testid="google-signin-btn"
      title={configured ? 'Sign in with your Google account to sync across devices' : 'Add your Firebase keys in src/firebase.js to enable Google Sign-In'}
      className={cn(
        'inline-flex h-11 items-center justify-center gap-2.5 rounded-xl border border-ink-200 bg-white px-4 text-[14px] font-bold text-ink shadow-soft transition-all hover:border-ink-300 hover:bg-ink-50 active:scale-[0.98] disabled:cursor-not-allowed disabled:opacity-50',
        block && 'w-full',
        className,
      )}
    >
      {busyAuth ? <Spinner size={18} className="text-primary" /> : <GoogleMark size={18} />}
      <span>{busyAuth ? 'Signing in…' : label}</span>
    </button>
  );
}

/* ------------------------------------------------------------------ */
/* Avatar (Google photo with initials fallback)                         */
/* ------------------------------------------------------------------ */
export function UserAvatar({ user, size = 36, className = '' }) {
  const initials = (user?.displayName || user?.email || '?')
    .split(/\s+/)
    .map((s) => s[0])
    .filter(Boolean)
    .slice(0, 2)
    .join('')
    .toUpperCase();
  return (
    <span
      className={cn('relative inline-flex shrink-0 items-center justify-center overflow-hidden rounded-full bg-primary-100 text-[13px] font-extrabold text-primary-800 ring-2 ring-white', className)}
      style={{ width: size, height: size }}
    >
      {user?.photoURL ? (
        <img src={user.photoURL} alt="" referrerPolicy="no-referrer" className="h-full w-full object-cover" draggable="false" />
      ) : (
        initials || '?'
      )}
    </span>
  );
}

/* ------------------------------------------------------------------ */
/* Header sync pill — a real sign-in button when signed out             */
/* ------------------------------------------------------------------ */
export function HeaderSyncButton() {
  const navigate = useNavigate();
  const { configured, configuredKnown, user, sync, busyAuth, signIn } = useCloud();

  if (!configuredKnown) {
    // Firebase chunk is still loading — show a calm placeholder, not a wrong state.
    return (
      <span
        data-testid="sync-pill"
        className="inline-flex items-center gap-2 rounded-full border border-ink-100 bg-white py-1.5 pl-2 pr-3.5"
      >
        <span className="flex h-7 w-7 items-center justify-center rounded-full bg-ink-50"><Spinner size={14} className="text-ink-300" /></span>
        <span className="leading-tight">
          <span className="block text-[12px] font-bold text-ink-500">Checking sync…</span>
          <span className="block text-[10.5px] font-medium text-ink-400">Cloud status</span>
        </span>
      </span>
    );
  }

  if (!configured) {
    // Firebase keys not added yet → local-only mode, with a shortcut to setup.
    return (
      <button
        type="button"
        onClick={() => window.dispatchEvent(new Event('open-account'))}
        data-testid="sync-pill"
        title="Cloud sync is not set up yet — open Profile to add your Firebase keys"
        className="group inline-flex items-center gap-2 rounded-full border border-primary-200 bg-primary-50 py-1.5 pl-2 pr-3.5 text-left transition-colors hover:bg-primary-100"
      >
        <span className="flex h-7 w-7 items-center justify-center rounded-full bg-white text-primary shadow-soft">
          <CloudCheck size={16} />
        </span>
        <span className="leading-tight">
          <span className="block text-[12px] font-bold text-primary-800">On-device only</span>
          <span className="block text-[10.5px] font-medium text-primary-700/70">Tap to enable Google sync</span>
        </span>
      </button>
    );
  }

  if (!user) {
    return (
      <button
        type="button"
        onClick={() => window.dispatchEvent(new Event('open-account'))}
        disabled={busyAuth}
        data-testid="sync-pill"
        title="Sign in with Google to sync documents between your PC and phone"
        className="group inline-flex items-center gap-2 rounded-full border border-primary-200 bg-primary-50 py-1.5 pl-2 pr-3.5 text-left transition-colors hover:bg-primary-100 disabled:opacity-70"
      >
        <span className="flex h-7 w-7 items-center justify-center rounded-full bg-white shadow-soft">
          {busyAuth ? <Spinner size={15} className="text-primary" /> : <GoogleMark size={15} />}
        </span>
        <span className="leading-tight">
          <span className="block text-[12px] font-bold text-primary-800">{busyAuth ? 'Signing in…' : 'Sync to Cloud'}</span>
          <span className="block text-[10.5px] font-medium text-primary-700/70">Local only · optional sign in</span>
        </span>
      </button>
    );
  }

  const syncing = sync.state === 'syncing' || sync.state === 'connecting';
  const error = sync.state === 'error' || sync.state === 'offline';
  return (
    <button
      type="button"
      onClick={() => window.dispatchEvent(new Event('open-account'))}
      data-testid="sync-pill"
      title="Cloud sync status — open Profile for details"
      className="group inline-flex items-center gap-2 rounded-full border border-primary-200 bg-primary-50 py-1.5 pl-1.5 pr-3.5 text-left transition-colors hover:bg-primary-100"
    >
      <UserAvatar user={user} size={28} />
      <span className="leading-tight">
        <span className="flex items-center gap-1.5 text-[12px] font-bold text-primary-800">
          {syncing ? <Spinner size={12} className="text-primary" /> : error ? <AlertTriangle size={12} className="text-amber-500" /> : <CloudCheck size={13} className="text-primary" />}
          {syncing ? 'Syncing…' : sync.state === 'offline' ? 'Offline' : error ? 'Sync paused' : 'Synced'}
        </span>
        <span className="block max-w-[150px] truncate text-[10.5px] font-medium text-primary-700/70">{user.displayName || user.email}</span>
      </span>
    </button>
  );
}

/* ------------------------------------------------------------------ */
/* Profile account card                                                 */
/* ------------------------------------------------------------------ */
export function AccountCard() {
  const { configured, configuredKnown, authReady, initError, user, sync, signOut, syncNow } = useCloud();
  const syncing = sync.state === 'syncing' || sync.state === 'connecting';

  if (!configuredKnown) {
    return (
      <section className="card flex items-center gap-3 p-5" data-testid="account-card">
        <Spinner size={20} className="text-primary" />
        <span className="text-[13px] font-semibold text-ink-500">Checking cloud sync…</span>
      </section>
    );
  }

  if (!configured) {
    return (
      <section className="card p-5" data-testid="account-card">
        <div className="flex items-start gap-3.5">
          <span className="flex h-12 w-12 shrink-0 items-center justify-center rounded-2xl bg-amber-50 text-amber-600">
            <Settings2 size={24} />
          </span>
          <div className="min-w-0 flex-1">
            <div className="flex flex-wrap items-center gap-2">
              <h2 className="text-[16px] font-extrabold text-ink">Cloud sync</h2>
              <span className="chip bg-amber-50 text-amber-700">Setup needed</span>
            </div>
            <p className="mt-1 text-[13px] leading-relaxed text-ink-500">
              Google Sign-In and real-time sync are ready — add your Firebase project keys to switch them on.
            </p>
          </div>
        </div>
        <ol className="mt-4 flex flex-col gap-2 rounded-2xl bg-ink-50/80 p-4 text-[12.5px] leading-relaxed text-ink-600">
          <li><b>1.</b> Open <code className="rounded bg-white px-1.5 py-0.5 font-mono text-[11.5px] text-ink-800">src/firebase.js</code> and paste your Firebase web config into <code className="rounded bg-white px-1.5 py-0.5 font-mono text-[11.5px] text-ink-800">firebaseConfig</code>.</li>
          <li><b>2.</b> In the Firebase Console enable <b>Authentication → Google</b> and create a <b>Firestore Database</b>.</li>
          <li><b>3.</b> Publish the rules from <code className="rounded bg-white px-1.5 py-0.5 font-mono text-[11.5px] text-ink-800">firestore.rules</code>, then reload this page.</li>
        </ol>
        <p className="mt-3 text-[12px] text-ink-400">Until then, everything keeps working on this device with IndexedDB.</p>
      </section>
    );
  }

  if (!authReady) {
    return (
      <section className="card flex items-center gap-3 p-5" data-testid="account-card">
        <Spinner size={20} className="text-primary" />
        <span className="text-[13px] font-semibold text-ink-500">Checking your Google account…</span>
      </section>
    );
  }

  if (!user) {
    return (
      <section className="card p-5" data-testid="account-card">
        <div className="flex items-start gap-3.5">
          <span className="flex h-12 w-12 shrink-0 items-center justify-center rounded-2xl bg-primary-50">
            <GoogleMark size={24} />
          </span>
          <div className="min-w-0 flex-1">
            <h2 className="text-[16px] font-extrabold text-ink">Sync across your devices</h2>
            <p className="mt-1 text-[13px] leading-relaxed text-ink-500">
              Sign in to sync document pages, PDFs, metadata, preferences and saved signatures across devices. Original high-resolution photos remain on this device.
            </p>
          </div>
        </div>
        <div className="mt-4 flex flex-col gap-2 sm:flex-row sm:items-center">
          <GoogleSignInButton />
          <span className="text-[12px] leading-relaxed text-ink-400">Guest mode remains available. Compressed pages and PDFs are stored in your Firestore account.</span>
        </div>
        <EmailAuthForm />
        {initError && <p className="mt-3 text-[12px] font-semibold text-rose-600">{initError}</p>}
      </section>
    );
  }

  const error = sync.state === 'error' || sync.state === 'offline';
  const ok = sync.state === 'synced';
  const stats = sync.stats;

  return (
    <section className="card p-5" data-testid="account-card">
      <div className="flex flex-wrap items-start gap-3.5">
        <UserAvatar user={user} size={52} className="ring-4 ring-primary-50" />
        <div className="min-w-0 flex-1">
          <div className="flex flex-wrap items-center gap-2">
            <h2 className="max-w-full truncate text-[16px] font-extrabold text-ink" data-testid="account-name">{user.displayName || user.email || 'Account'}</h2>
            <span
              data-testid="sync-status"
              className={cn(
                'chip',
                error ? 'bg-amber-50 text-amber-700' : ok ? 'bg-primary-50 text-primary-700' : 'bg-sky-50 text-sky-700',
              )}
            >
              {syncing ? <Spinner size={12} /> : ok ? <CloudCheck size={12} /> : error ? <CloudOff size={12} /> : <CloudUpload size={12} />}
              {syncing ? 'Syncing…' : ok ? 'Synced' : sync.state === 'offline' ? 'Offline' : error ? 'Sync paused' : 'Connecting…'}
            </span>
          </div>
          <p className="mt-0.5 truncate text-[13px] text-ink-500" data-testid="account-email">{user.email}</p>
          <p className="mt-1 text-[12px] text-ink-400">
            {ok && sync.lastSyncAt
              ? `Last synced ${formatDate(sync.lastSyncAt, { withTime: true })}${stats?.pushed ? ` · ${stats.pushed} uploaded` : ''}${stats?.pulled ? ` · ${stats.pulled} downloaded` : ''}${stats?.deleted ? ` · ${stats.deleted} removed` : ''}`
              : syncing
                ? sync.label || 'Syncing with your devices…'
                : error
                  ? sync.error
                  : 'Your library syncs automatically in real time.'}
          </p>
        </div>
      </div>

      <div className="mt-4 flex flex-wrap gap-2">
        <button type="button" className="btn-soft px-3.5 py-2 text-[12.5px]" onClick={syncNow} disabled={syncing} data-testid="sync-now-btn">
          <RefreshCw size={15} className={syncing ? 'animate-spin' : ''} /> Sync now
        </button>
        <button type="button" className="btn-white px-3.5 py-2 text-[12.5px]" onClick={signOut} data-testid="signout-btn">
          <LogOut size={15} /> Sign out
        </button>
      </div>

      <div className="mt-4 grid grid-cols-3 gap-2">
        {[
          { label: 'Uploaded', value: stats?.pushed ?? '—' },
          { label: 'Downloaded', value: stats?.pulled ?? '—' },
          { label: 'Cloud data', value: stats?.bytes ? `${Math.max(1, Math.round(stats.bytes / 1024))} KB` : '—' },
        ].map((s) => (
          <div key={s.label} className="rounded-xl border border-ink-100 px-3 py-2 text-center">
            <p className="text-[15px] font-extrabold leading-none text-ink">{s.value}</p>
            <p className="mt-1 text-[10.5px] font-semibold text-ink-400">{s.label}</p>
          </div>
        ))}
      </div>

      <p className="mt-3 text-[11.5px] leading-relaxed text-ink-400">
        Compressed scan pages, PDF data and metadata sync to Firestore. Full-resolution source photos remain on this device. Firestore quotas apply.
      </p>
    </section>
  );
}

function EmailAuthForm() {
  const { emailAuth, busyAuth } = useCloud();
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [signup, setSignup] = useState(false);
  return <form className="mt-4 grid gap-2 rounded-xl bg-ink-50 p-3" onSubmit={async e => { e.preventDefault(); if (await emailAuth(email, password, signup)) setPassword(''); }}>
    <p className="text-sm font-bold">{signup ? 'Create an email account' : 'Sign in with email'}</p>
    <label className="text-xs font-bold">Email<input className="input mt-1 w-full" type="email" autoComplete="email" required value={email} onChange={e => setEmail(e.target.value)} /></label>
    <label className="text-xs font-bold">Password<input className="input mt-1 w-full" type="password" autoComplete={signup ? 'new-password' : 'current-password'} required minLength={6} value={password} onChange={e => setPassword(e.target.value)} /></label>
    <div className="flex flex-wrap gap-2"><button className="btn-primary" disabled={busyAuth} type="submit">{signup ? 'Create account' : 'Sign in'}</button><button type="button" className="btn-white" onClick={() => setSignup(!signup)}>{signup ? 'Already have an account?' : 'Create account'}</button></div>
  </form>;
}

export function AccountModalHost() {
  const [open, setOpen] = useState(false);
  useEffect(() => { const show = () => setOpen(true); window.addEventListener('open-account', show); return () => window.removeEventListener('open-account', show); }, []);
  return <Modal open={open} onClose={() => setOpen(false)} title="Account & cloud sync"><AccountCard /></Modal>;
}

export function DocumentSyncBadge({ doc }) {
  const { user, sync } = useCloud();
  if (!user || (doc.cloudUid && doc.cloudUid !== user.uid)) return null;
  const pending = doc.fileDirty || !doc.fileRevision;
  return <span className="text-[10.5px] font-bold text-primary-700" title={pending ? 'Waiting for file upload' : 'File available in cloud'}>{pending ? (sync.state === 'offline' ? 'Offline · waiting' : sync.state === 'error' ? 'Sync paused' : 'Syncing…') : '✓ Cloud Synced'}</span>;
}
