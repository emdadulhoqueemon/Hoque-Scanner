import { NavLink, useLocation, useNavigate } from 'react-router-dom';
import { House, Files, Wrench, CircleUserRound, ScanLine, Plus, CloudCheck, Camera } from 'lucide-react';
import { Logo, LogoMark } from './Logo.jsx';
import { UserAvatar, GoogleMark } from './CloudUi.jsx';
import { useCloud } from '../store/CloudSyncProvider.jsx';
import { cn } from '../lib/utils.js';
import { useImportQueue } from '../store/ImportContext.jsx';

export const NAV_ITEMS = [
  { to: '/', label: 'Home', icon: House, end: true },
  { to: '/files', label: 'Files', icon: Files },
  { to: '/tools', label: 'Tools', icon: Wrench },
  { to: '/profile', label: 'Profile', icon: CircleUserRound },
];

/* ------------------------------------------------------------------ */
/* Sidebar account block (sign-in button or profile + sync badge)       */
/* ------------------------------------------------------------------ */
function SidebarAccount() {
  const navigate = useNavigate();
  const { configured, configuredKnown, user, sync, busyAuth, signIn } = useCloud();
  if (!configuredKnown || !configured) return null;

  if (!user) {
    return (
      <button
        type="button"
        onClick={() => window.dispatchEvent(new Event('open-account'))}
        disabled={busyAuth}
        className="mb-3 flex w-full items-center gap-3 rounded-2xl border border-ink-100 bg-white px-3 py-3 text-left shadow-soft transition-colors hover:border-primary-200 hover:bg-primary-50/60 disabled:opacity-70"
        data-testid="sidebar-signin"
        title="Sign in with Google to sync across devices"
      >
        <span className="flex h-8 w-8 shrink-0 items-center justify-center rounded-full bg-ink-50"><GoogleMark size={16} /></span>
        <span className="min-w-0 leading-tight">
          <span className="block text-[12.5px] font-bold text-ink">Sync to Cloud</span>
          <span className="block text-[10.5px] font-medium text-ink-400">Sync PC ↔ mobile</span>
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
      className="mb-3 flex w-full items-center gap-3 rounded-2xl border border-ink-100 bg-white px-3 py-3 text-left shadow-soft transition-colors hover:border-primary-200 hover:bg-primary-50/60"
      data-testid="sidebar-account"
      title="Cloud sync — open Profile"
    >
      <UserAvatar user={user} size={32} />
      <span className="min-w-0 flex-1 leading-tight">
        <span className="block truncate text-[12.5px] font-bold text-ink">{user.displayName || user.email}</span>
        <span className={cn('flex items-center gap-1 text-[10.5px] font-semibold', error ? 'text-amber-600' : 'text-primary-600')}>
          <CloudCheck size={11} /> {syncing ? 'Syncing…' : sync.state === 'offline' ? 'Offline' : error ? 'Sync paused' : 'Synced'}
        </span>
      </span>
    </button>
  );
}

/* ------------------------------------------------------------------ */
/* Desktop sidebar                                                      */
/* ------------------------------------------------------------------ */
export function Sidebar() {
  const navigate = useNavigate();
  return (
    <aside className="sticky top-0 hidden h-dvh w-[248px] shrink-0 flex-col border-r border-ink-100 bg-white/85 px-4 py-6 backdrop-blur md:flex">
      <button type="button" onClick={() => navigate('/')} className="mb-8 flex items-center px-2 text-left" aria-label="Hoque Scanner home">
        <Logo />
      </button>

      <nav className="flex flex-col gap-1" aria-label="Main">
        {NAV_ITEMS.map(({ to, label, icon: Icon, end }) => (
          <NavLink
            key={to}
            to={to}
            end={end}
            className={({ isActive }) =>
              cn(
                'group flex items-center gap-3 rounded-xl px-4 py-3 text-[14px] font-semibold transition-colors',
                isActive ? 'bg-primary-50 text-primary-700' : 'text-ink-500 hover:bg-ink-50 hover:text-ink',
              )
            }
          >
            {({ isActive }) => (
              <>
                <span
                  className={cn(
                    'flex h-8 w-8 items-center justify-center rounded-lg transition-colors',
                    isActive ? 'bg-primary text-white shadow-[0_5px_12px_-6px_rgba(25,181,150,0.9)]' : 'bg-ink-100/70 text-ink-500 group-hover:text-ink',
                  )}
                >
                  <Icon size={20} strokeWidth={2} />
                </span>
                {label}
              </>
            )}
          </NavLink>
        ))}
      </nav>

      <div className="mt-auto">
        <SidebarAccount />
        <div className="rounded-2xl bg-gradient-to-br from-primary-50 to-primary-100/60 p-4">
          <div className="mb-2 flex h-9 w-9 items-center justify-center rounded-xl bg-white text-primary shadow-soft">
            <ScanLine size={18} />
          </div>
          <p className="text-[13px] font-bold text-ink-800">On-device by default</p>
          <p className="mt-0.5 text-xs leading-relaxed text-ink-500">Your files stay here unless you choose to sync them.</p>
          <button type="button" className="btn-primary mt-3 w-full py-2 text-[13px]" onClick={() => navigate('/scan')}>
            <Plus size={16} /> New Scan
          </button>
        </div>
      </div>
    </aside>
  );
}

/* ------------------------------------------------------------------ */
/* Mobile floating bottom navigation                                    */
/* ------------------------------------------------------------------ */
export function BottomNav() {
  const location = useLocation();
  const { queueImport } = useImportQueue();
  const isEditor = /^\/(scan|id|pdf-tools\/merge|doc\/)/.test(location.pathname);
  if (isEditor) return null;

  return (
    <nav
      className="fixed inset-x-0 bottom-0 z-40 flex justify-center px-3 pb-[calc(1.5rem+env(safe-area-inset-bottom,0px))] pt-2 md:hidden"
      aria-label="Main"
    >
      <div className="relative flex w-full max-w-md items-center justify-between rounded-3xl border border-ink-100/80 bg-white/95 px-2 py-2 shadow-dock backdrop-blur-lg">
        {NAV_ITEMS.slice(0, 2).map((item) => (
          <BottomNavItem key={item.to} item={item} />
        ))}

        <button
          type="button"
          onClick={() => {
            window.dispatchEvent(new CustomEvent('open-live-camera'));
          }}
          aria-label="Open live camera"
          className="relative -mt-7 flex h-14 w-14 shrink-0 items-center justify-center rounded-full bg-gradient-to-br from-primary-400 to-primary-600 text-white shadow-[0_5px_16px_-6px_rgba(14,149,125,0.55)] ring-4 ring-white transition-transform active:scale-95"
        >
          <Camera size={25} strokeWidth={2.2} />
        </button>

        {NAV_ITEMS.slice(2).map((item) => (
          <BottomNavItem key={item.to} item={item} />
        ))}
      </div>
    </nav>
  );
}

function BottomNavItem({ item }) {
  const { to, label, icon: Icon, end } = item;
  return (
    <NavLink
      to={to}
      end={end}
      className={({ isActive }) =>
        cn(
          'flex w-[64px] flex-col items-center gap-0.5 rounded-2xl px-1 py-1.5 text-[10.5px] font-semibold transition-colors',
          isActive ? 'text-primary-600' : 'text-ink-400 active:text-ink-600',
        )
      }
    >
      {({ isActive }) => (
        <>
          <span className={cn('flex h-7 w-11 items-center justify-center rounded-full transition-colors', isActive && 'bg-primary-50')}>
            <Icon size={19} strokeWidth={isActive ? 2.5 : 2} />
          </span>
          {label}
        </>
      )}
    </NavLink>
  );
}

/* ------------------------------------------------------------------ */
/* Mobile top brand bar (shown above page content on small screens)     */
/* ------------------------------------------------------------------ */
function MobileAccountChip() {
  const navigate = useNavigate();
  const { configured, configuredKnown, user, sync, busyAuth, signIn } = useCloud();
  if (!configuredKnown || !configured) return null;
  if (!user) {
    return (
      <button
        type="button"
        onClick={() => window.dispatchEvent(new Event('open-account'))}
        disabled={busyAuth}
        className="inline-flex items-center gap-1.5 rounded-full border border-ink-200 bg-white px-2.5 py-1.5 text-[11.5px] font-bold text-ink shadow-soft disabled:opacity-60"
        data-testid="mobile-signin"
      >
        <GoogleMark size={14} /> {busyAuth ? 'Signing in…' : 'Sign in'}
      </button>
    );
  }
  const syncing = sync.state === 'syncing' || sync.state === 'connecting';
  return (
    <button type="button" onClick={() => window.dispatchEvent(new Event('open-account'))} className="inline-flex items-center gap-1.5" aria-label="Cloud sync status" data-testid="mobile-account">
      <span className={cn('flex items-center gap-1 text-[10.5px] font-bold', sync.state === 'error' ? 'text-amber-600' : 'text-primary-600')}>
        <CloudCheck size={12} /> {syncing ? 'Syncing…' : sync.state === 'offline' ? 'Offline' : sync.state === 'error' ? 'Paused' : 'Synced'}
      </span>
      <UserAvatar user={user} size={30} />
    </button>
  );
}

export function MobileTopBar() {
  const location = useLocation();
  const isEditor = /^\/(scan|id|pdf-tools\/merge|doc\/)/.test(location.pathname);
  if (isEditor) return null;
  return (
    <header className="safe-top md:hidden">
      <div className="flex items-center justify-between px-4 pb-1 pt-3">
        <div className="flex items-center gap-2">
          <LogoMark size={30} />
          <span className="text-[16px] font-semibold tracking-tight text-ink">
            Hoque<span className="text-primary"> Scanner</span>
          </span>
        </div>
        <MobileAccountChip />
      </div>
    </header>
  );
}

/* ------------------------------------------------------------------ */
/* App layout shell                                                     */
/* ------------------------------------------------------------------ */
export default function AppShell({ children, wide = false, bare = false }) {
  return (
    <div className="flex min-h-dvh">
      <Sidebar />
      <div className="flex min-w-0 flex-1 flex-col">
        <MobileTopBar />
        <main
          className={cn(
            'mx-auto w-full flex-1',
            bare ? '' : 'max-w-7xl px-4 pb-8 pt-2 sm:px-6 md:pt-5 lg:px-8 lg:pt-7',
            wide && 'max-w-none',
          )}
        >
          {children}
        </main>
        <footer className="mx-auto w-full max-w-7xl px-4 pb-[calc(9rem+env(safe-area-inset-bottom,0px))] pt-4 text-xs leading-5 text-ink-500 sm:px-6 md:pb-[calc(2rem+env(safe-area-inset-bottom,0px))] lg:px-8">
          <div className="flex flex-col gap-1 border-t border-ink-200 pt-5 sm:flex-row sm:justify-between sm:gap-4">
            <span>Developed by Md. Emdadul Hoque</span>
            <span>Copyright 2027 All Rights Reserved by HoqueScanner</span>
          </div>
        </footer>
        <BottomNav />
      </div>
    </div>
  );
}
