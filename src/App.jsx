import { lazy, Suspense } from 'react';
import { HashRouter, Navigate, Route, Routes } from 'react-router-dom';
import { AppProvider, useApp } from './store/AppStore.jsx';
import { CloudProvider } from './store/CloudSyncProvider.jsx';
import { ImportProvider } from './store/ImportContext.jsx';
import AppShell from './components/Layout.jsx';
import { ToastHost, Spinner } from './components/ui.jsx';
import { AccountModalHost } from './components/CloudUi.jsx';
import LiveCameraHost from './components/LiveCamera.jsx';
import { warmWorkers } from './lib/workerPool.js';

import HomePage from './pages/HomePage.jsx';
import FilesPage from './pages/FilesPage.jsx';
import ToolsPage from './pages/ToolsPage.jsx';
import ProfilePage from './pages/ProfilePage.jsx';

// Heavy editors & tools are split into their own chunks for fast first paint.
const ScannerPage = lazy(() => import('./pages/ScannerPage.jsx'));
const IdCardPage = lazy(() => import('./pages/IdCardPage.jsx'));
const DocumentPage = lazy(() => import('./pages/DocumentPage.jsx'));
const PdfStudioPage = lazy(() => import('./pages/PdfStudioPage.jsx'));
const PdfMergePage = lazy(() => import('./pages/PdfMergePage.jsx'));

// Warm up the processing worker pool after first paint.
if (typeof window !== 'undefined') {
  const idle = window.requestIdleCallback || ((fn) => setTimeout(fn, 300));
  idle(() => warmWorkers());
}

function PageLoader() {
  return (
    <div className="flex h-[60dvh] flex-col items-center justify-center gap-3 text-ink-400">
      <Spinner size={26} className="text-primary" />
      <span className="text-sm font-medium">Loading workspace…</span>
    </div>
  );
}

function RoutedApp() {
  const { toasts, dismissToast } = useApp();
  return (
    <>
      <Routes>
        <Route path="/" element={<AppShell><HomePage /></AppShell>} />
        <Route path="/files" element={<AppShell><FilesPage /></AppShell>} />
        <Route path="/tools" element={<AppShell><ToolsPage /></AppShell>} />
        <Route path="/profile" element={<AppShell><ProfilePage /></AppShell>} />
        <Route
          path="/scan"
          element={
            <Suspense fallback={<AppShell><PageLoader /></AppShell>}>
              <ScannerPage />
            </Suspense>
          }
        />
        <Route
          path="/id"
          element={
            <Suspense fallback={<AppShell><PageLoader /></AppShell>}>
              <IdCardPage />
            </Suspense>
          }
        />
        <Route
          path="/doc/:id"
          element={
            <Suspense fallback={<AppShell><PageLoader /></AppShell>}>
              <AppShell><DocumentPage /></AppShell>
            </Suspense>
          }
        />
        <Route
          path="/pdf/merge"
          element={
            <Suspense fallback={<AppShell><PageLoader /></AppShell>}>
              <PdfMergePage />
            </Suspense>
          }
        />
        <Route path="/pdf/studio" element={<Suspense fallback={<PageLoader />}><PdfStudioPage /></Suspense>} />
        <Route path="*" element={<Navigate to="/" replace />} />
      </Routes>
      <AccountModalHost />
      <LiveCameraHost />
      <ToastHost toasts={toasts} onDismiss={dismissToast} />
    </>
  );
}

export default function App() {
  return (
    <HashRouter>
      <AppProvider>
        <CloudProvider>
          <ImportProvider>
            <RoutedApp />
          </ImportProvider>
        </CloudProvider>
      </AppProvider>
    </HashRouter>
  );
}
