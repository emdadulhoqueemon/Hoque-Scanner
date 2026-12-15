import { useCallback, useEffect, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import {
  CloudCheck,
  ShieldCheck,
  HardDrive,
  Trash2,
  Download,
  Info,
  Check,
  Sparkles,
  CircleUserRound,
  FileText,
  IdCard,
  FileStack,
  ExternalLink,
  DatabaseBackup,
  Lock,
} from 'lucide-react';
import { useApp } from '../store/AppStore.jsx';
import { useImportQueue } from '../store/ImportContext.jsx';
import { AccountCard } from '../components/CloudUi.jsx';
import { useCloud } from '../store/CloudSyncProvider.jsx';
import { ConfirmDialog, Spinner, ProgressBar } from '../components/ui.jsx';
import { estimateUsage } from '../lib/db.js';
import { clearRendererCaches } from '../lib/renderer.js';
import { exportDocumentPDF } from '../lib/pdf.js';
import { APP_NAME } from '../lib/constants.js';
import { downloadBlob, formatBytes } from '../lib/utils.js';

export default function ProfilePage() {
  const navigate = useNavigate();
  const { docs, wipeAll, toast, loadAssets } = useApp();
  const cloud = useCloud();
  const goCloud = () => {
    if (!cloud.configured) {
      toast('Add your Firebase keys to src/firebase.js to enable cloud sync.', { tone: 'default', duration: 5000 });
      return;
    }
    if (!cloud.user) cloud.signIn();
    else cloud.syncNow();
  };
  const { queueImport } = useImportQueue();
  const [usage, setUsage] = useState({ bytes: 0, quota: null });
  const [loadingUsage, setLoadingUsage] = useState(true);
  const [wipeOpen, setWipeOpen] = useState(false);
  const [wiping, setWiping] = useState(false);
  const [backupBusy, setBackupBusy] = useState(false);
  const [backupProgress, setBackupProgress] = useState(0);

  const refreshUsage = useCallback(async () => {
    setLoadingUsage(true);
    try {
      setUsage(await estimateUsage());
    } catch {
      setUsage({ bytes: 0, quota: null });
    } finally {
      setLoadingUsage(false);
    }
  }, []);

  useEffect(() => {
    refreshUsage();
  }, [refreshUsage, docs.length]);

  const counts = {
    // PDF-only files (merge / compress results) count as documents too.
    scan: docs.filter((d) => d.kind === 'scan' || d.kind === 'pdf').length,
    id: docs.filter((d) => d.kind === 'id').length,
    pdf: docs.filter((d) => d.kind === 'pdf').length,
  };
  const totalPages = docs.reduce((s, d) => s + (d.kind === 'id' ? 1 : d.pageCount || 0), 0);

  const doWipe = async () => {
    setWiping(true);
    try {
      await wipeAll();
      clearRendererCaches();
      setWipeOpen(false);
      toast('All documents removed from this device', { tone: 'success' });
    } catch (err) {
      toast(err?.message || 'Could not clear data.', { tone: 'error' });
    } finally {
      setWiping(false);
    }
  };

  const backupAllAsPdf = async () => {
    if (backupBusy) return;
    if (!docs.length) {
      toast('There are no documents to back up yet.');
      return;
    }
    setBackupBusy(true);
    setBackupProgress(0);
    try {
      // Merge every document into one archive PDF (each doc's pages appended).
      const allPages = [];
      for (const d of docs) {
        const assets = await loadAssets(d.id);
        if (!assets) continue;
        if (d.kind === 'id') {
          if (assets.front?.output) allPages.push({ dataUrl: assets.front.output });
          if (assets.back?.output) allPages.push({ dataUrl: assets.back.output });
        } else if (d.kind === 'scan') {
          for (const p of assets.pages || []) allPages.push({ dataUrl: p.output || p.source });
        } else if (d.kind === 'pdf' && assets.blob) {
          // Rasterise stored PDFs so the backup is one self-contained file.
          try {
            const { openPdf, renderPdfPage } = await import('../lib/pdfTools.js');
            const { doc: pdf } = await openPdf(await assets.blob.arrayBuffer());
            try {
              for (let i = 1; i <= pdf.numPages; i++) {
                const r = await renderPdfPage(pdf, i, { maxEdge: 1654, quality: 0.85 });
                allPages.push({ dataUrl: r.dataUrl });
              }
            } finally {
              try { await pdf.destroy?.(); } catch { /* ignore */ }
            }
          } catch { /* skip unreadable PDFs */ }
        }
      }
      if (!allPages.length) throw new Error('No pages found to back up.');
      const { blob } = await exportDocumentPDF({
        pages: allPages,
        pageSize: 'a4',
        orientation: 'auto',
        margin: 'small',
        quality: 'standard',
        onProgress: (done, total) => setBackupProgress((done / total) * 100),
      });
      const stamp = new Date().toISOString().slice(0, 10);
      downloadBlob(blob, `Hoque-Scanner-Backup-${stamp}.pdf`);
      toast(`Backup PDF saved — ${allPages.length} pages`, { tone: 'success' });
    } catch (err) {
      toast(err?.message || 'Could not create the backup PDF.', { tone: 'error' });
    } finally {
      setBackupBusy(false);
      setBackupProgress(0);
    }
  };

  const pct = usage.quota ? Math.min(100, (usage.bytes / usage.quota) * 100) : 0;

  return (
    <div className="animate-fade-up">
      <div className="mb-5">
        <h1 className="text-[22px] font-extrabold tracking-tight text-ink md:text-[26px]">Profile &amp; Cloud Sync</h1>
        <p className="mt-0.5 text-sm text-ink-500">Your scanner, your data — private by design, synced when you want it.</p>
      </div>

      <div className="mb-4" data-testid="account-section">
        <AccountCard />
        <PreferencesCard />
      </div>

      <div className="grid gap-4 lg:grid-cols-[1.15fr_1fr]">
        {/* Backup status */}
        <section className="card p-5">
          <div className="flex items-start gap-3.5">
            <span className="flex h-12 w-12 shrink-0 items-center justify-center rounded-2xl bg-primary-50 text-primary">
              <CloudCheck size={24} />
            </span>
            <div className="min-w-0 flex-1">
              <div className="flex flex-wrap items-center gap-2">
                <h2 className="text-[16px] font-extrabold text-ink">Backup options</h2>
                <span className="chip bg-primary-50 text-primary-700"><Check size={12} /> Saved on this device</span>
              </div>
              <p className="mt-1 text-[13px] leading-relaxed text-ink-500">
                Every document is saved instantly in this browser (IndexedDB) — works offline, no ads, no watermarks. Sign in above to mirror your library to your other devices, or download a single PDF archive below.
              </p>
            </div>
          </div>

          <div className="mt-4 grid gap-2.5 sm:grid-cols-2">
            <button type="button" className="btn-white justify-start px-4 py-3 text-left" onClick={backupAllAsPdf} disabled={backupBusy} data-testid="backup-pdf-btn">
              <span className="flex h-9 w-9 items-center justify-center rounded-xl bg-primary-50 text-primary"><Download size={17} /></span>
              <span className="min-w-0">
                <span className="block text-[13px] font-bold text-ink">{backupBusy ? `Building backup… ${Math.round(backupProgress)}%` : 'Download full backup'}</span>
                <span className="block text-[11px] font-medium text-ink-400">All documents merged into one PDF</span>
              </span>
            </button>
            <button type="button" className="btn-white justify-start px-4 py-3 text-left" onClick={goCloud} data-testid="gmail-backup-btn">
              <span className="flex h-9 w-9 items-center justify-center rounded-xl bg-sky-50 text-sky-600"><CloudCheck size={17} /></span>
              <span className="min-w-0">
                <span className="block text-[13px] font-bold text-ink">Cloud document sync</span>
                <span className="block text-[11px] font-medium text-ink-400">{cloud.user ? `${cloud.sync.state === 'synced' ? 'Synced' : cloud.sync.state === 'error' ? 'Paused' : 'Syncing…'} · PC ↔ phone` : 'Optional document sync'}</span>
              </span>
            </button>
          </div>
          {backupBusy && <ProgressBar value={backupProgress} className="mt-3" />}
        </section>

        {/* Storage */}
        <section className="card p-5">
          <div className="flex items-center justify-between">
            <h2 className="flex items-center gap-2 text-[16px] font-extrabold text-ink"><HardDrive size={19} className="text-primary" /> Device storage</h2>
            {loadingUsage && <Spinner size={16} className="text-primary" />}
          </div>
          <div className="mt-3 rounded-2xl bg-ink-50/80 p-4">
            <div className="flex items-baseline justify-between">
              <span className="text-[22px] font-extrabold tracking-tight text-ink">{formatBytes(usage.bytes)}</span>
              <span className="text-[12px] font-semibold text-ink-400">{usage.quota ? `of ~${formatBytes(usage.quota)} available` : 'used by scans'}</span>
            </div>
            <ProgressBar value={usage.quota ? Math.max(1.5, pct) : 0} className="mt-2.5" />
            <p className="mt-2 text-[11.5px] leading-relaxed text-ink-400">
              {usage.quota
                ? `Your browser allows about ${formatBytes(usage.quota)} for this site. Images are stored as compact JPEGs.`
                : 'Images are stored as compact JPEGs in IndexedDB.'}
            </p>
          </div>
          <div className="mt-3 grid grid-cols-3 gap-2">
            {[
              { label: 'Documents', value: counts.scan, icon: FileText },
              { label: 'ID Cards', value: counts.id, icon: IdCard },
              { label: 'Pages', value: totalPages, icon: FileStack },
            ].map((s) => (
              <div key={s.label} className="rounded-xl border border-ink-100 px-3 py-2.5 text-center">
                <s.icon size={16} className="mx-auto text-primary" />
                <p className="mt-1 text-[17px] font-extrabold leading-none text-ink">{s.value}</p>
                <p className="mt-0.5 text-[10.5px] font-semibold text-ink-400">{s.label}</p>
              </div>
            ))}
          </div>
        </section>

        {/* Privacy */}
        <section className="card p-5">
          <h2 className="flex items-center gap-2 text-[16px] font-extrabold text-ink"><ShieldCheck size={19} className="text-primary" /> Privacy promise</h2>
          <ul className="mt-3 flex flex-col gap-2.5">
            {[
              { icon: Lock, title: 'Processing stays on-device', desc: 'Crop, filters and PDF export run in your browser with a custom canvas engine + Web Worker.' },
              { icon: Sparkles, title: 'No ads, no watermarks', desc: 'Every PDF you export is completely clean — forever.' },
              { icon: CircleUserRound, title: 'Your cloud, your keys', desc: 'Optional sign-in syncs compressed document pages and PDFs; full-resolution photos remain on this device.' },
            ].map((p) => (
              <li key={p.title} className="flex items-start gap-2.5">
                <span className="mt-0.5 flex h-7 w-7 shrink-0 items-center justify-center rounded-lg bg-primary-50 text-primary"><p.icon size={14} /></span>
                <span>
                  <span className="block text-[13px] font-bold text-ink">{p.title}</span>
                  <span className="block text-[12px] leading-relaxed text-ink-500">{p.desc}</span>
                </span>
              </li>
            ))}
          </ul>
        </section>

        {/* Danger zone + about */}
        <section className="card flex flex-col p-5">
          <h2 className="flex items-center gap-2 text-[16px] font-extrabold text-ink"><DatabaseBackup size={19} className="text-rose-500" /> Data controls</h2>
          <p className="mt-1.5 text-[13px] leading-relaxed text-ink-500">
            Clearing data removes all documents, ID cards and settings from this browser. It cannot be undone.
          </p>
          <button type="button" className="btn-danger mt-3 w-full sm:w-auto sm:self-start" onClick={() => setWipeOpen(true)} disabled={docs.length === 0 && !usage.bytes} data-testid="clear-all-btn">
            <Trash2 size={16} /> Clear all data ({docs.length} doc{docs.length === 1 ? '' : 's'})
          </button>

          <div className="mt-5 border-t border-ink-100 pt-4">
            <div className="flex flex-wrap items-center gap-2 text-[12px] text-ink-500">
              <Info size={14} className="text-primary" />
              <span className="font-bold text-ink">{APP_NAME}</span>
              <span className="text-ink-300">·</span>
              <span>v1.0.0</span>
              <span className="text-ink-300">·</span>
              <span>React · Tailwind · jsPDF · custom Canvas engine</span>
            </div>
            <div className="mt-3 flex flex-wrap gap-2">
              <button type="button" className="btn-white px-3 py-2 text-[12.5px]" onClick={() => { queueImport(null); navigate('/scan'); }}>
                <Sparkles size={15} /> Start a new scan
              </button>
              <button type="button" className="btn-white px-3 py-2 text-[12.5px]" onClick={() => refreshUsage()}>
                Refresh storage info
              </button>
            </div>
          </div>
        </section>
      </div>

      {/* Wipe confirm */}
      <ConfirmDialog
        open={wipeOpen}
        title="Clear all scanner data?"
        message={`This permanently deletes ${docs.length} document${docs.length === 1 ? '' : 's'} and every stored page from this browser${cloud.user ? ' — and their metadata from your cloud library' : ''}. Download a backup first if you need them.`}
        confirmLabel={wiping ? 'Clearing…' : 'Delete everything'}
        danger
        busy={wiping}
        onCancel={() => setWipeOpen(false)}
        onConfirm={doWipe}
      />

    </div>
  );
}

function PreferencesCard() {
  const { settings, updateSettings } = useCloud();
  return <section className="card mt-4 p-5">
    <h2 className="font-extrabold">Preferences &amp; organization</h2>
    <p className="mt-1 text-xs text-ink-500">Saved locally and synced to your account when signed in.</p>
    <label className="mt-3 block text-sm font-bold">Default scan filter<select className="input mt-1 w-full" value={settings.defaultFilter || 'magic'} onChange={e => updateSettings({ defaultFilter: e.target.value })}><option value="magic">Crystal Clear</option><option value="bw">B&amp;W Document</option><option value="gray">Grayscale</option><option value="original">Original</option></select></label>
    <label className="mt-3 block text-sm font-bold">Custom folders (comma separated)<input className="input mt-1 w-full" maxLength={1000} value={settings.folders || ''} onChange={e => updateSettings({ folders: e.target.value })} /></label>
    <label className="mt-3 block text-sm font-bold">Custom tags (comma separated)<input className="input mt-1 w-full" maxLength={1000} value={settings.tags || ''} onChange={e => updateSettings({ tags: e.target.value })} /></label>
  </section>;
}
