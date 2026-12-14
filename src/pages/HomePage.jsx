import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import {
  Search,
  CloudCheck,
  ScanLine,
  IdCard,
  Images,
  FileStack,
  UploadCloud,
  FileText,
  Download,
  Trash2,
  Pencil,
  Eye,
  Plus,
  X,
  Check,
  Sparkles,
  ShieldCheck,
  Clock,
} from 'lucide-react';
import { useApp } from '../store/AppStore.jsx';
import { useImportQueue } from '../store/ImportContext.jsx';
import { Modal, ConfirmDialog, EmptyState, Spinner } from '../components/ui.jsx';
import { cn, formatDate } from '../lib/utils.js';
import { downloadDocPdf, describePdfOptions } from '../lib/docActions.js';
import { DOC_KINDS, MAX_BATCH_FILES } from '../lib/constants.js';

const ACCEPT_ALL = 'image/*,application/pdf';
const ACCEPT_IMAGES = 'image/*';

export default function HomePage() {
  const navigate = useNavigate();
  const { docs, loaded, toast, updateDoc, deleteDoc, loadAssets } = useApp();
  const { queueImport } = useImportQueue();
  const [query, setQuery] = useState('');
  const [dragDepth, setDragDepth] = useState(0);
  const [pendingDelete, setPendingDelete] = useState(null);
  const [renaming, setRenaming] = useState(null);
  const [renameValue, setRenameValue] = useState('');
  const [busyId, setBusyId] = useState(null);
  const inputRef = useRef(null);
  const imageInputRef = useRef(null);

  const filtered = useMemo(() => {
    const q = query.trim().toLowerCase();
    if (!q) return docs;
    return docs.filter(
      (d) =>
        (d.title || '').toLowerCase().includes(q) ||
        (DOC_KINDS[d.kind] || '').toLowerCase().includes(q),
    );
  }, [docs, query]);

  /* ---------------- Drag & drop ---------------- */
  const onDragEnter = useCallback((e) => {
    if (!e.dataTransfer?.types?.includes('Files')) return;
    e.preventDefault();
    setDragDepth((d) => d + 1);
  }, []);
  const onDragOver = useCallback((e) => {
    if (!e.dataTransfer?.types?.includes('Files')) return;
    e.preventDefault();
    e.dataTransfer.dropEffect = 'copy';
  }, []);
  const onDragLeave = useCallback((e) => {
    if (!e.dataTransfer?.types?.includes('Files')) return;
    e.preventDefault();
    setDragDepth((d) => Math.max(0, d - 1));
  }, []);

  const handleFiles = useCallback(
    (fileList) => {
      const all = Array.from(fileList || []);
      const images = all.filter((f) => f.type.startsWith('image/'));
      const pdfs = all.filter((f) => f.type === 'application/pdf' || /\.pdf$/i.test(f.name));
      const others = all.length - images.length - pdfs.length;
      if (images.length === 0 && pdfs.length === 0) {
        toast(others > 0 ? 'Only images and PDFs are supported.' : 'No files found in that drop.', { tone: 'error' });
        return;
      }
      if (pdfs.length > 0) {
        queueImport(pdfs.slice(0, MAX_BATCH_FILES), { kind: 'pdf' });
        navigate('/pdf/merge');
        if (images.length > 0) {
          toast(`${images.length} image${images.length > 1 ? 's were' : ' was'} skipped — drop images on their own to scan them.`);
        }
        return;
      }
      queueImport(images.slice(0, MAX_BATCH_FILES), { kind: 'scan' });
      navigate('/scan');
    },
    [navigate, queueImport, toast],
  );

  const onDrop = useCallback(
    (e) => {
      e.preventDefault();
      setDragDepth(0);
      handleFiles(e.dataTransfer?.files);
    },
    [handleFiles],
  );

  // Paste images anywhere on Home to scan them
  useEffect(() => {
    const onPaste = (e) => {
      const files = Array.from(e.clipboardData?.files || []).filter((f) => f.type.startsWith('image/'));
      if (files.length > 0) {
        e.preventDefault();
        handleFiles(files);
      }
    };
    window.addEventListener('paste', onPaste);
    return () => window.removeEventListener('paste', onPaste);
  }, [handleFiles]);

  const startScanFromInput = (e) => {
    const files = e.target.files;
    if (files?.length) handleFiles(files);
    e.target.value = '';
  };

  /* ---------------- Doc actions ---------------- */
  const openView = (doc) => navigate(`/doc/${doc.id}`);

  const quickPdfDownload = async (doc) => {
    if (busyId) return;
    setBusyId(doc.id);
    try {
      const assets = await loadAssets(doc.id);
      if (!assets) throw new Error('This document’s pages could not be found on this device.');
      await downloadDocPdf(doc, assets);
      toast(`Saved “${doc.title}.pdf”`, { tone: 'success' });
    } catch (err) {
      toast(err?.message || 'Could not create the PDF.', { tone: 'error', duration: 5000 });
    } finally {
      setBusyId(null);
    }
  };

  const confirmRename = async () => {
    if (!renaming) return;
    const title = renameValue.trim() || renaming.title;
    setRenaming(null);
    if (title !== renaming.title) {
      try {
        await updateDoc(renaming.id, { title });
      } catch {
        /* toast is shown by the store */
      }
    }
  };

  const confirmDelete = async () => {
    const doc = pendingDelete;
    setPendingDelete(null);
    if (!doc) return;
    try {
      await deleteDoc(doc.id);
    } catch {
      /* toast shown by store */
    }
  };

  /* ---------------- Quick actions ---------------- */
  const actions = [
    {
      title: 'Scan Assignment / Docs',
      desc: 'Crop, straighten & clean any page',
      icon: ScanLine,
      onClick: () => {
        queueImport(null);
        navigate('/scan');
      },
      tint: 'from-primary-400 to-primary-600',
      featured: true,
    },
    {
      title: 'ID Card Maker',
      desc: 'Front & back on one A4 page',
      icon: IdCard,
      onClick: () => navigate('/id'),
      tint: 'from-sky-400 to-blue-600',
    },
    {
      title: 'Batch Import Images',
      desc: 'Many photos → one clean PDF',
      icon: Images,
      onClick: () => imageInputRef.current?.click(),
      tint: 'from-violet-400 to-purple-600',
    },
    {
      title: 'PDF Merge & Compress',
      desc: 'Combine, shrink & tidy PDFs',
      icon: FileStack,
      onClick: () => navigate('/pdf/merge'),
      tint: 'from-amber-400 to-orange-500',
    },
  ];

  return (
    <div className="animate-fade-up">
      {/* Hidden inputs */}
      <input ref={inputRef} type="file" accept={ACCEPT_ALL} multiple className="hidden" onChange={startScanFromInput} data-testid="home-file-input" />
      <input ref={imageInputRef} type="file" accept={ACCEPT_IMAGES} multiple className="hidden" onChange={startScanFromInput} data-testid="home-batch-input" />

      {/* Header row: title + sync pill */}
      <div className="mb-4 flex flex-wrap items-center justify-between gap-3 md:mb-6">
        <div>
          <h1 className="hidden text-[26px] font-extrabold tracking-tight text-ink md:block">Welcome back</h1>
          <p className="hidden text-sm text-ink-500 md:mt-0.5 md:block">Scan, clean and export documents in seconds — right from your browser.</p>
          <h1 className="text-[22px] font-extrabold tracking-tight text-ink sm:hidden">Scanner Home</h1>
        </div>
        <button
          type="button"
          onClick={() => navigate('/profile')}
          className="group inline-flex items-center gap-2 rounded-full border border-primary-200 bg-primary-50 py-1.5 pl-2 pr-3.5 text-left transition-colors hover:bg-primary-100"
          title="Backup status — everything is saved on this device"
          data-testid="sync-pill"
        >
          <span className="flex h-7 w-7 items-center justify-center rounded-full bg-white text-primary shadow-soft">
            <CloudCheck size={16} />
          </span>
          <span className="leading-tight">
            <span className="block text-[12px] font-bold text-primary-800">Synced on this device</span>
            <span className="block text-[10.5px] font-medium text-primary-700/70">Backup ready · Gmail sync soon</span>
          </span>
        </button>
      </div>

      {/* Search bar */}
      <div className="relative mb-5">
        <Search size={18} className="pointer-events-none absolute left-4 top-1/2 -translate-y-1/2 text-ink-400" />
        <input
          type="search"
          value={query}
          onChange={(e) => setQuery(e.target.value)}
          placeholder="Search your documents…"
          aria-label="Search saved documents"
          data-testid="home-search"
          className="input h-12 rounded-2xl border-ink-100 bg-white pl-11 pr-11 text-[15px] shadow-card placeholder:text-ink-400 focus:border-primary"
        />
        {query && (
          <button type="button" onClick={() => setQuery('')} className="absolute right-3 top-1/2 -translate-y-1/2 rounded-lg p-1.5 text-ink-400 hover:bg-ink-100 hover:text-ink" aria-label="Clear search">
            <X size={16} />
          </button>
        )}
      </div>

      {/* Quick actions */}
      <section aria-labelledby="quick-actions-title" className="mb-6">
        <h2 id="quick-actions-title" className="section-title mb-2.5">Quick actions</h2>
        <div className="grid grid-cols-2 gap-3 lg:grid-cols-4">
          {actions.map((a) => (
            <button
              key={a.title}
              type="button"
              onClick={a.onClick}
              data-testid={`quick-${a.title.toLowerCase().replace(/[^a-z]+/g, '-')}`}
              className={cn(
                'group relative flex flex-col items-start gap-3 overflow-hidden rounded-2xl border p-4 text-left transition-all duration-200 hover:-translate-y-0.5 hover:shadow-lift focus-visible:outline focus-visible:outline-2 focus-visible:outline-primary active:scale-[0.99]',
                a.featured ? 'border-primary-200 bg-gradient-to-br from-primary-50 via-white to-white' : 'border-ink-100 bg-white shadow-card',
              )}
            >
              <span className={cn('flex h-11 w-11 items-center justify-center rounded-xl bg-gradient-to-br text-white shadow-[0_8px_16px_-8px_rgba(15,31,28,0.45)]', a.tint)}>
                <a.icon size={21} strokeWidth={2.2} />
              </span>
              <span className="min-w-0">
                <span className="block text-[14px] font-bold leading-snug text-ink">{a.title}</span>
                <span className="mt-0.5 block text-[12px] leading-snug text-ink-500">{a.desc}</span>
              </span>
              {a.featured && (
                <span className="absolute right-3 top-3 inline-flex items-center gap-1 rounded-full bg-primary px-2 py-0.5 text-[10px] font-bold text-white">
                  <Sparkles size={11} /> Fast
                </span>
              )}
            </button>
          ))}
        </div>
      </section>

      {/* Desktop drop zone */}
      <section aria-label="Drag and drop import" className="mb-7 hidden md:block">
        <div
          onDragEnter={onDragEnter}
          onDragOver={onDragOver}
          onDragLeave={onDragLeave}
          onDrop={onDrop}
          onClick={() => inputRef.current?.click()}
          role="button"
          tabIndex={0}
          data-testid="dropzone"
          onKeyDown={(e) => {
            if (e.key === 'Enter' || e.key === ' ') {
              e.preventDefault();
              inputRef.current?.click();
            }
          }}
          className={cn(
            'group relative flex cursor-pointer items-center gap-5 overflow-hidden rounded-3xl border-2 border-dashed px-6 py-5 transition-all duration-200',
            dragDepth > 0
              ? 'scale-[1.005] border-primary bg-primary-50 shadow-[0_0_0_6px_rgba(25,181,150,0.12)]'
              : 'border-primary-200/80 bg-gradient-to-r from-primary-50/70 via-white to-white hover:border-primary-300 hover:bg-primary-50/60',
          )}
        >
          <div className={cn('flex h-14 w-14 shrink-0 items-center justify-center rounded-2xl bg-white text-primary shadow-card transition-transform', dragDepth > 0 && 'scale-110')}>
            <UploadCloud size={26} strokeWidth={2} />
          </div>
          <div className="min-w-0 flex-1">
            <p className="text-[15px] font-bold text-ink">{dragDepth > 0 ? 'Drop to open the Scanner Editor' : 'Drag & drop photos of handwritten notes or documents'}</p>
            <p className="mt-0.5 text-[13px] text-ink-500">
              Drop anywhere on this page — or <span className="font-semibold text-primary-600 underline decoration-primary-300 underline-offset-2">browse files</span>. PDFs open in Merge &amp; Compress. You can also paste from the clipboard (Ctrl/⌘ + V).
            </p>
          </div>
          <div className="hidden shrink-0 items-center gap-1.5 rounded-full bg-white px-3 py-1.5 text-[11px] font-semibold text-ink-500 shadow-soft lg:flex">
            <ShieldCheck size={13} className="text-primary" /> Processed on-device
          </div>
        </div>
      </section>

      {/* Mobile upload button */}
      <button type="button" className="btn-primary mb-6 h-12 w-full rounded-2xl text-[15px] md:hidden" onClick={() => inputRef.current?.click()}>
        <UploadCloud size={19} /> Upload or capture a photo
      </button>

      {/* Recent documents */}
      <section aria-labelledby="recent-title">
        <div className="mb-2.5 flex items-center justify-between">
          <h2 id="recent-title" className="section-title">Recent documents</h2>
          {docs.length > 0 && (
            <button type="button" onClick={() => navigate('/files')} className="text-[12.5px] font-bold text-primary-600 hover:text-primary-700">
              View all ({docs.length})
            </button>
          )}
        </div>

        {!loaded ? (
          <div className="card flex items-center justify-center gap-2 py-12 text-sm text-ink-400">
            <Spinner size={18} className="text-primary" /> Loading your documents…
          </div>
        ) : filtered.length === 0 ? (
          query ? (
            <EmptyState
              compact
              icon={<Search size={24} />}
              title={`No documents match “${query}”`}
              description="Try a different search or clear the filter."
              action={
                <button type="button" className="btn-soft" onClick={() => setQuery('')}>
                  Clear search
                </button>
              }
            />
          ) : (
            <EmptyState
              icon={<ScanLine size={26} />}
              title="No documents yet"
              description="Drop a photo above or start a new scan. Your scanned documents will appear here with instant PDF export."
              action={
                <button type="button" className="btn-primary" onClick={() => navigate('/scan')}>
                  <Plus size={17} /> Start your first scan
                </button>
              }
            />
          )
        ) : (
          <ul className="flex flex-col gap-2.5" data-testid="recent-docs">
            {filtered.slice(0, 8).map((doc) => (
              <DocRow
                key={doc.id}
                doc={doc}
                busy={busyId === doc.id}
                onView={() => openView(doc)}
                onRename={() => {
                  setRenaming(doc);
                  setRenameValue(doc.title || '');
                }}
                onDownload={() => quickPdfDownload(doc)}
                onDelete={() => setPendingDelete(doc)}
              />
            ))}
            {filtered.length > 8 && (
              <li>
                <button type="button" className="btn-ghost w-full" onClick={() => navigate('/files')}>
                  Show all {filtered.length} documents
                </button>
              </li>
            )}
          </ul>
        )}
      </section>

      {/* Rename modal */}
      <Modal
        open={Boolean(renaming)}
        onClose={() => setRenaming(null)}
        title="Rename document"
        size="sm"
        footer={
          <div className="flex gap-2">
            <button type="button" className="btn-white flex-1" onClick={() => setRenaming(null)}>
              Cancel
            </button>
            <button type="button" className="btn-primary flex-1" onClick={confirmRename}>
              <Check size={17} /> Save name
            </button>
          </div>
        }
      >
        <label className="mb-1.5 block text-xs font-bold uppercase tracking-wide text-ink-500" htmlFor="rename-input">
          Document title
        </label>
        <input
          id="rename-input"
          className="input text-[15px]"
          value={renameValue}
          maxLength={80}
          onChange={(e) => setRenameValue(e.target.value)}
          onKeyDown={(e) => {
            if (e.key === 'Enter') confirmRename();
          }}
          data-autofocus
        />
      </Modal>

      <ConfirmDialog
        open={Boolean(pendingDelete)}
        title="Delete this document?"
        message={pendingDelete ? `“${pendingDelete.title}” and all of its pages will be removed from this device. You can undo right after deleting.` : ''}
        confirmLabel="Delete"
        danger
        onCancel={() => setPendingDelete(null)}
        onConfirm={confirmDelete}
      />
    </div>
  );
}

/* ------------------------------------------------------------------ */
/* Document row                                                         */
/* ------------------------------------------------------------------ */
const KIND_STYLE = {
  id: { icon: IdCard, chip: 'ID Card', tone: 'bg-sky-50 text-sky-700' },
  scan: { icon: FileText, chip: 'Document', tone: 'bg-primary-50 text-primary-700' },
  pdf: { icon: FileStack, chip: 'PDF', tone: 'bg-amber-50 text-amber-700' },
};

export function DocRow({ doc, busy, onView, onRename, onDownload, onDelete }) {
  const kind = KIND_STYLE[doc.kind] || KIND_STYLE.scan;
  const pages = doc.kind === 'id' ? 1 : doc.pageCount || 0;
  return (
    <li className="card group flex items-center gap-3 p-2.5 pr-2.5 transition-shadow hover:shadow-lift sm:gap-4 sm:p-3" data-testid="doc-row">
      <button type="button" onClick={onView} className="relative h-[62px] w-[48px] shrink-0 overflow-hidden rounded-xl border border-ink-100 bg-ink-50 sm:h-[72px] sm:w-[56px]" aria-label={`Open ${doc.title}`}>
        {doc.thumb ? (
          <img src={doc.thumb} alt="" className="h-full w-full object-cover" loading="lazy" draggable="false" />
        ) : (
          <span className="flex h-full w-full items-center justify-center text-ink-300">
            <kind.icon size={22} />
          </span>
        )}
        {doc.kind === 'id' && (
          <span className="absolute inset-x-1 bottom-1 rounded-md bg-ink/75 py-0.5 text-center text-[9px] font-bold leading-none text-white">FRONT + BACK</span>
        )}
      </button>

      <button type="button" onClick={onView} className="min-w-0 flex-1 text-left">
        <div className="flex items-center gap-2">
          <span className="truncate text-[14.5px] font-bold text-ink">{doc.title || 'Untitled'}</span>
          <span className={cn('chip hidden shrink-0 sm:inline-flex', kind.tone)}>{kind.chip}</span>
        </div>
        <div className="mt-1 flex flex-wrap items-center gap-x-2.5 gap-y-0.5 text-[12px] text-ink-500">
          <span className="inline-flex items-center gap-1">
            <kind.icon size={12.5} />
            {pages} page{pages === 1 ? '' : 's'}
          </span>
          <span className="inline-flex items-center gap-1">
            <Clock size={12.5} />
            {formatDate(doc.updatedAt || doc.createdAt)}
          </span>
          {doc.kind === 'id' && <span className={cn('chip sm:hidden', kind.tone)}>ID Card</span>}
          {doc.kind === 'scan' && <span className="hidden text-ink-400 lg:inline">· {describePdfOptions(doc)}</span>}
        </div>
      </button>

      <div className="flex shrink-0 items-center gap-0.5 sm:gap-1">
        <button type="button" className="icon-btn hidden sm:inline-flex" title="Rename" aria-label={`Rename ${doc.title}`} onClick={onRename}>
          <Pencil size={16.5} />
        </button>
        <button type="button" className="icon-btn hidden sm:inline-flex" title="View" aria-label={`View ${doc.title}`} onClick={onView}>
          <Eye size={18} />
        </button>
        <button
          type="button"
          onClick={onDownload}
          disabled={busy}
          className="inline-flex h-10 items-center gap-1.5 rounded-xl bg-primary-50 px-3 text-[12.5px] font-bold text-primary-700 transition-colors hover:bg-primary-100 active:scale-95 disabled:opacity-60"
          title="Download clean PDF"
          aria-label={`Download clean PDF of ${doc.title}`}
          data-testid="quick-pdf"
        >
          {busy ? <Spinner size={15} /> : <Download size={16} />}
          <span className="hidden lg:inline">Clean PDF</span>
        </button>
        <button type="button" className="icon-btn text-ink-400 hover:bg-rose-50 hover:text-rose-600" title="Delete" aria-label={`Delete ${doc.title}`} onClick={onDelete}>
          <Trash2 size={17} />
        </button>
      </div>
    </li>
  );
}
