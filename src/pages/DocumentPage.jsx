import ExportCenter from '../components/ExportCenter.jsx';
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { useNavigate, useParams } from 'react-router-dom';
import {
  ArrowLeft,
  Download,
  Trash2,
  Pencil,
  Check,
  RotateCw,
  RotateCcw,
  Save,
  FileText,
  IdCard,
  FileStack,
  Clock,
  Settings2,
  Layers,
  Crop,
  Sparkles,
  X,
  ZoomIn,
} from 'lucide-react';
import {
  DndContext,
  PointerSensor,
  TouchSensor,
  KeyboardSensor,
  closestCenter,
  useSensor,
  useSensors,
} from '@dnd-kit/core';
import { SortableContext, arrayMove, rectSortingStrategy, sortableKeyboardCoordinates, useSortable } from '@dnd-kit/sortable';
import { CSS } from '@dnd-kit/utilities';
import { useApp } from '../store/AppStore.jsx';
import { Modal, ConfirmDialog, Spinner, Segmented, EmptyState, ProgressBar } from '../components/ui.jsx';
import { cn, formatDate, formatBytes, downloadBlob } from '../lib/utils.js';
import { rotateDataUrl } from '../lib/pipeline.js';
import { makeThumb } from '../lib/pipeline.js';
import { exportDocumentPDF, composeIdCardSheet } from '../lib/pdf.js';
import { FINAL_LONG_EDGE, renderPage, pdfFilename, describePdfOptions } from '../lib/docActions.js';
import { PAGE_SIZES, MARGIN_OPTIONS, QUALITY_OPTIONS, DEFAULT_PDF_OPTIONS, PAGE_PRESETS, FILTER_LABELS } from '../lib/constants.js';
import { dataUrlBytes } from '../lib/image.js';
import { dataURLToCanvas } from '../lib/image.js';
import { openPdf, renderPdfPage } from '../lib/pdfTools.js';

export default function DocumentPage() {
  const { id } = useParams();
  const navigate = useNavigate();
  const { docs, loaded, toast, updateDoc, deleteDoc, loadAssets, saveAssets, saveDoc } = useApp();

  const doc = useMemo(() => docs.find((d) => d.id === id) || null, [docs, id]);
  const [assets, setAssets] = useState(null);
  const [loadingAssets, setLoadingAssets] = useState(true);
  const [missing, setMissing] = useState(false);
  const [busy, setBusy] = useState('');
  const [exporting, setExporting] = useState(false);
  const [exportProgress, setExportProgress] = useState(0);
  const [previewIndex, setPreviewIndex] = useState(null);
  const [renaming, setRenaming] = useState(false);
  const [titleValue, setTitleValue] = useState('');
  const [deleteOpen, setDeleteOpen] = useState(false);
  const [multiOpen, setMultiOpen] = useState(false);
  const [shareMode, setShareMode] = useState(false);
  const [settingsOpen, setSettingsOpen] = useState(false);
  const [dirty, setDirty] = useState(false);
  const [saving, setSaving] = useState(false);
  const [layoutSaving, setLayoutSaving] = useState(false);
  const [sheetPreview, setSheetPreview] = useState(null);
  const [visibleCount, setVisibleCount] = useState(12);
  // Stored-PDF docs (merge / compress results) are previewed by rasterising pages.
  const [pdfDoc, setPdfDoc] = useState(null);
  const [pdfLimit, setPdfLimit] = useState(12);
  const pdfRenderedRef = useRef(0);
  const assetsRef = useRef(assets);
  assetsRef.current = assets;

  /* Load assets */
  useEffect(() => {
    let cancelled = false;
    setLoadingAssets(true);
    setMissing(false);
    setAssets(null);
    (async () => {
      const a = await loadAssets(id);
      if (cancelled) return;
      if (!a) setMissing(true);
      else setAssets(a);
      setLoadingAssets(false);
    })();
    return () => { cancelled = true; };
  }, [id, loadAssets]);

  // Metadata can arrive before its assets; retry when sync publishes a new revision.
  useEffect(() => {
    if (!missing || !doc) return undefined;
    let cancelled = false;
    loadAssets(id).then(a => { if (!cancelled && a) { setAssets(a); setMissing(false); } }).catch(() => {});
    return () => { cancelled = true; };
  }, [id, loadAssets, missing, doc?.contentRev, doc?.updatedAt, doc?.fileRevision]);

  useEffect(() => {
    setTitleValue(doc?.title || '');
  }, [doc?.title]);

  /* Rasterise pages of a stored PDF (merge / compress results) */
  const pdfBlob = doc?.kind === 'pdf' ? assets?.blob : null;
  const pdfDocId = doc?.kind === 'pdf' ? doc.id : null;
  useEffect(() => {
    pdfRenderedRef.current = 0;
    setPdfDoc(null);
    setPdfLimit(12);
  }, [pdfDocId]);

  useEffect(() => {
    if (!pdfDocId || !pdfBlob) return undefined;
    let cancelled = false;
    let opened = null;
    (async () => {
      try {
        const { doc: pdf } = await openPdf(await pdfBlob.arrayBuffer());
        if (cancelled) { pdf.destroy?.(); return; }
        opened = pdf;
        const total = pdf.numPages;
        const start = pdfRenderedRef.current;
        const limit = Math.min(total, pdfLimit);
        setPdfDoc((p) => ({ count: total, images: p?.images || [], loading: true, error: false }));
        for (let i = start + 1; i <= limit; i++) {
          const r = await renderPdfPage(pdf, i, { maxEdge: 900, quality: 0.8 });
          if (cancelled) return;
          pdfRenderedRef.current = i;
          setPdfDoc((p) => ({ count: total, images: [...(p?.images || []), r.dataUrl], loading: i < limit, error: false }));
        }
        if (!cancelled) {
          setPdfDoc((p) => ({ count: total, images: p?.images || [], loading: false, error: false }));
        }
      } catch {
        if (!cancelled) setPdfDoc((p) => ({ count: doc?.pageCount || 0, images: p?.images || [], loading: false, error: true }));
      }
    })();
    return () => {
      cancelled = true;
      try { opened?.destroy?.(); } catch { /* ignore */ }
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [pdfDocId, pdfBlob, pdfLimit]);

  /* ID card sheet preview */
  useEffect(() => {
    if (doc?.kind !== 'id' || !assets?.front?.output || !assets?.back?.output) return undefined;
    let cancelled = false;
    (async () => {
      try {
        const [fi, bi] = await Promise.all([dataURLToCanvas(assets.front.output), dataURLToCanvas(assets.back.output)]);
        if (cancelled) return;
        const sheet = composeIdCardSheet({ front: fi, back: bi, layout: doc.idLayout || assets.layout || 'stacked', pageSize: 'a4' });
        const scale = 900 / sheet.height;
        const c = document.createElement('canvas');
        c.width = Math.round(sheet.width * scale);
        c.height = Math.round(sheet.height * scale);
        const ctx = c.getContext('2d');
        ctx.fillStyle = '#fff';
        ctx.fillRect(0, 0, c.width, c.height);
        ctx.imageSmoothingQuality = 'high';
        ctx.drawImage(sheet.canvas, 0, 0, c.width, c.height);
        setSheetPreview(c.toDataURL('image/jpeg', 0.85));
      } catch { /* ignore */ }
    })();
    return () => { cancelled = true; };
  }, [doc?.kind, doc?.idLayout, assets]);

  const sensors = useSensors(
    useSensor(PointerSensor, { activationConstraint: { distance: 6 } }),
    useSensor(TouchSensor, { activationConstraint: { delay: 180, tolerance: 6 } }),
    useSensor(KeyboardSensor, { coordinateGetter: sortableKeyboardCoordinates }),
  );

  /* -------- page ops -------- */
  const patchAssets = useCallback((fn) => {
    setAssets((a) => (a ? fn(a) : a));
    setDirty(true);
  }, []);

  const onDragEnd = (e) => {
    const { active, over } = e;
    if (!over || active.id === over.id) return;
    patchAssets((a) => {
      const from = a.pages.findIndex((p) => p.id === active.id);
      const to = a.pages.findIndex((p) => p.id === over.id);
      return { ...a, pages: arrayMove(a.pages, from, to) };
    });
  };

  const rotatePage = async (pageId) => {
    const a = assetsRef.current;
    if (!a?.pages) return;
    const page = a.pages.find((p) => p.id === pageId);
    if (!page) return;
    setBusy('Rotating…');
    try {
      let next = page;
      if (page.output) {
        const r = await rotateDataUrl(page.output, true);
        next = { ...page, output: r.dataUrl, outW: r.width, outH: r.height };
      } else {
        next = { ...page, rotation: (((page.rotation || 0) + 90) % 360 + 360) % 360 };
        const r = await renderPage(next, { maxEdge: FINAL_LONG_EDGE });
        next = { ...next, output: r.dataUrl, outW: r.width, outH: r.height };
      }
      patchAssets((cur) => ({ ...cur, pages: cur.pages.map((p) => (p.id === pageId ? next : p)) }));
    } catch (err) {
      toast(err?.message || 'Could not rotate the page.', { tone: 'error' });
    } finally {
      setBusy('');
    }
  };

  const deletePage = (pageId) => {
    patchAssets((a) => {
      const pages = a.pages.filter((p) => p.id !== pageId);
      return { ...a, pages };
    });
  };

  const persist = async ({ silent = false } = {}) => {
    const a = assetsRef.current;
    const d = doc;
    if (!a || !d) return false;
    setSaving(true);
    setBusy('Saving changes…');
    try {
      // Re-render any page whose output is missing.
      let next = a;
      if (d.kind === 'scan') {
        const pages = [];
        for (const p of a.pages) {
          if (!p.output) {
            const r = await renderPage(p, { maxEdge: FINAL_LONG_EDGE });
            pages.push({ ...p, output: r.dataUrl, outW: r.width, outH: r.height });
          } else pages.push(p);
        }
        next = { ...a, pages };
      }
      await saveAssets(d.id, next);
      let thumb = d.thumb;
      if (d.kind === 'scan' && next.pages.length) {
        try { thumb = await makeThumb(next.pages[0].output || next.pages[0].source, 240, 320, 0.7); } catch { /* keep */ }
      }
      const patch = {
        thumb,
        pageCount: d.kind === 'id' ? 1 : next.pages.length,
        pdfOptions: d.pdfOptions,
      };
      if (d.kind === 'scan') {
        patch.filter = next.pages[0]?.filter || d.filter;
        patch.adjust = next.pages[0]?.adjust || null;
      }
      await updateDoc(d.id, patch);
      setAssets(next);
      setDirty(false);
      if (!silent) toast('Changes saved', { tone: 'success' });
      return true;
    } catch (err) {
      toast(err?.message || 'Could not save changes.', { tone: 'error' });
      return false;
    } finally {
      setSaving(false);
      setBusy('');
    }
  };

  const saveTitle = async () => {
    const t = titleValue.trim() || doc?.title;
    setRenaming(false);
    if (doc && t && t !== doc.title) {
      try { await updateDoc(doc.id, { title: t }); } catch { /* handled */ }
    }
  };

  const exportPdf = async () => {
    if (!doc || !assets || exporting) return;
    // Save pending page edits first so order/rotations match the exported PDF.
    if (dirty) {
      const ok = await persist({ silent: true });
      if (!ok) return;
    }
    setExporting(true);
    setExportProgress(0);
    try {
      const opts = { ...DEFAULT_PDF_OPTIONS, ...(doc.pdfOptions || {}) };
      let blob;
      let pageCount;
      if (doc.kind === 'id') {
        setBusy('Composing the A4 page…');
        const { exportIdCardPDF } = await import('../lib/pdf.js');
        const r = await exportIdCardPDF({ frontDataUrl: assetsRef.current.front.output, backDataUrl: assetsRef.current.back.output, layout: doc.idLayout || 'stacked' });
        blob = r.blob;
        pageCount = 1;
      } else if (doc.kind === 'pdf') {
        if (!assetsRef.current.blob) throw new Error('No PDF stored for this document.');
        blob = assetsRef.current.blob;
        pageCount = doc.pageCount || 1;
      } else {
        const pages = [];
        for (let i = 0; i < assetsRef.current.pages.length; i++) {
          const p = assetsRef.current.pages[i];
          let dataUrl = p.output;
          if (!dataUrl) {
            const r = await renderPage(p, { maxEdge: FINAL_LONG_EDGE });
            dataUrl = r.dataUrl;
          }
          pages.push({ dataUrl });
          setBusy(`Preparing page ${i + 1} of ${assetsRef.current.pages.length}…`);
          setExportProgress(((i + 1) / (assetsRef.current.pages.length + 1)) * 50);
          await new Promise((r) => setTimeout(r, 0));
        }
        setBusy('Building the PDF…');
        const r = await exportDocumentPDF({
          pages,
          pageSize: opts.pageSize,
          orientation: opts.orientation,
          margin: opts.margin,
          quality: opts.quality,
          onProgress: (done, total) => setExportProgress(50 + (done / total) * 50),
        });
        blob = r.blob;
        pageCount = r.pageCount;
      }
      downloadBlob(blob, pdfFilename(doc));
      toast(`PDF downloaded — ${pageCount} page${pageCount > 1 ? 's' : ''}, ${formatBytes(blob.size)}`, { tone: 'success' });
    } catch (err) {
      toast(err?.message || 'Could not export the PDF.', { tone: 'error' });
    } finally {
      setExporting(false);
      setBusy('');
    }
  };

  const confirmDelete = async () => {
    setDeleteOpen(false);
    if (!doc) return;
    try {
      await deleteDoc(doc.id);
      navigate('/files');
    } catch { /* toast from store */ }
  };

  const updatePdfOpt = async (patch) => {
    if (!doc) return;
    try {
      await updateDoc(doc.id, { pdfOptions: { ...DEFAULT_PDF_OPTIONS, ...(doc.pdfOptions || {}), ...patch } });
    } catch { /* handled */ }
  };

  /* -------- render states -------- */
  if (loaded && !doc) {
    if (loadingAssets) {
      return <div className="flex h-[60dvh] items-center justify-center"><Spinner size={26} className="text-primary" /></div>;
    }
    return (
      <EmptyState
        icon={<FileText size={26} />}
        title="Document not found"
        description="It may have been deleted from this device."
        action={<button type="button" className="btn-primary" onClick={() => navigate('/files')}>Back to Files</button>}
      />
    );
  }

  if (!doc) {
    return <div className="flex h-[60dvh] items-center justify-center"><Spinner size={26} className="text-primary" /></div>;
  }

  if (loadingAssets) {
    return (
      <div className="flex h-[60dvh] flex-col items-center justify-center gap-3 text-ink-400">
        <Spinner size={26} className="text-primary" />
        <span className="text-sm font-medium">Loading pages…</span>
      </div>
    );
  }

  if (missing || !assets) {
    return (
      <EmptyState
        icon={<FileText size={26} />}
        title="Pages are missing"
        description="The file is unavailable on this device. Check your connection, sign in to the same account, and wait for the other device to finish syncing."
        action={<button type="button" className="btn-primary" onClick={() => navigate('/files')}>Back to Files</button>}
      />
    );
  }

  const isId = doc.kind === 'id';
  const isPdf = doc.kind === 'pdf';
  const pages = assets.pages || [];
  const pdfOpts = { ...DEFAULT_PDF_OPTIONS, ...(doc.pdfOptions || {}) };
  const totalBytes = isId
    ? dataUrlBytes(assets.front?.output) + dataUrlBytes(assets.back?.output)
    : isPdf
      ? assets.blob?.size || 0
      : pages.reduce((sum, p) => sum + dataUrlBytes(p.output || p.source), 0);

  const KindIcon = isId ? IdCard : doc.kind === 'pdf' ? FileStack : FileText;

  return (
    <div className="animate-fade-in">
      <ExportCenter open={multiOpen} onClose={() => setMultiOpen(false)} initialShare={shareMode} pageCount={isId ? 1 : isPdf ? (pdfDoc?.count || doc.pageCount || 1) : pages.length} getDocument={async () => ({ doc, assets: assetsRef.current })} />
      {/* Header */}
      <div className="mb-5 flex flex-wrap items-start justify-between gap-3">
        <div className="flex min-w-0 items-start gap-2.5">
          <button type="button" className="icon-btn -ml-2 mt-0.5" onClick={() => navigate('/files')} aria-label="Back to files">
            <ArrowLeft size={21} />
          </button>
          <div className="min-w-0">
            {renaming ? (
              <div className="flex items-center gap-1.5">
                <input
                  autoFocus
                  value={titleValue}
                  onChange={(e) => setTitleValue(e.target.value)}
                  onBlur={saveTitle}
                  onKeyDown={(e) => { if (e.key === 'Enter') saveTitle(); if (e.key === 'Escape') { setTitleValue(doc.title); setRenaming(false); } }}
                  className="input h-9 max-w-[280px] text-[17px] font-semibold"
                  maxLength={80}
                  aria-label="Document title"
                />
                <button type="button" className="icon-btn h-9 w-9 text-primary" onClick={saveTitle} aria-label="Save title"><Check size={18} /></button>
              </div>
            ) : (
              <button type="button" onClick={() => setRenaming(true)} className="group flex max-w-full items-center gap-1.5 text-left" title="Rename">
                <h1 className="truncate text-[21px] font-semibold tracking-tight text-ink md:text-[25px]">{doc.title || 'Untitled'}</h1>
                <Pencil size={15} className="shrink-0 text-ink-300 opacity-0 transition-opacity group-hover:opacity-100" />
              </button>
            )}
            <div className="mt-1 flex flex-wrap items-center gap-x-3 gap-y-1 text-[12.5px] text-ink-500">
              <span className="inline-flex items-center gap-1"><KindIcon size={13} /> {isId ? 'ID Card · Front & Back' : isPdf ? `PDF · ${pdfDoc?.count || doc.pageCount || 1} page${(pdfDoc?.count || doc.pageCount || 1) === 1 ? '' : 's'}` : `${pages.length} page${pages.length === 1 ? '' : 's'}`}</span>
              <span className="inline-flex items-center gap-1"><Clock size={13} /> Updated {formatDate(doc.updatedAt || doc.createdAt, { withTime: true })}</span>
              <span className="hidden items-center gap-1 sm:inline-flex"><Save size={13} /> {formatBytes(totalBytes)} stored</span>
            </div>
          </div>
        </div>

        <div className="flex w-full flex-wrap items-center gap-2 sm:w-auto">
          {!isId && !isPdf && (
            <button type="button" className="btn-white px-3 py-2 text-[13px]" onClick={() => navigate(`/scan?doc=${doc.id}`)} title="Re-crop or re-filter pages" aria-label="Edit scan">
              <Crop size={16} /> <span className="hidden sm:inline">Edit scan</span>
            </button>
          )}
          {isId && (
            <button type="button" className="btn-white px-3 py-2 text-[13px]" onClick={() => navigate(`/id?doc=${doc.id}`)} aria-label="Edit card">
              <Crop size={16} /> <span className="hidden sm:inline">Edit card</span>
            </button>
          )}
          {!isPdf && (
            <button type="button" className="btn-white px-3 py-2 text-[13px]" onClick={() => setSettingsOpen(true)} aria-label="PDF settings">
              <Settings2 size={16} /> <span className="hidden sm:inline">PDF settings</span>
            </button>
          )}
          {isPdf && (
            <button type="button" className="btn-white px-3 py-2 text-[13px]" onClick={() => navigate('/pdf/merge')}>
              <FileStack size={16} /> <span className="hidden sm:inline">Merge &amp; compress</span>
            </button>
          )}
          <button type="button" className="btn-white px-3 py-2 text-[13px]" onClick={() => { setShareMode(true); setMultiOpen(true); }} disabled={!!busy}>Share</button>
          <button type="button" className="btn-primary px-3 py-2 text-[13px]" onClick={() => { setShareMode(false); setMultiOpen(true); }} disabled={!!busy}>Save to Device</button>
          <button type="button" className="btn-white flex-1 px-4 py-2 text-[13.5px] sm:flex-none" onClick={exportPdf} disabled={exporting || !!busy} data-testid="doc-export-btn">
            {exporting ? <Spinner size={16} /> : <Download size={17} />} Download clean PDF
          </button>
          <button type="button" className="icon-btn text-ink-400 hover:bg-rose-50 hover:text-rose-600" onClick={() => setDeleteOpen(true)} aria-label="Delete document" title="Delete document">
            <Trash2 size={18} />
          </button>
        </div>
      </div>

      {/* ID card view */}
      {isId ? (
        <div className="grid gap-4 lg:grid-cols-[1fr_320px]">
          <div className="card p-4 sm:p-6">
            <div className="mb-3 flex items-center justify-between">
              <h2 className="text-[15px] font-semibold text-ink">A4 sheet preview</h2>
              <span className="chip bg-primary-50 text-primary-700"><Sparkles size={12} /> Zero watermark</span>
            </div>
            <div className="rounded-xl bg-ink-100/70 p-4 sm:p-8">
              <div className="relative mx-auto w-full max-w-[460px] overflow-hidden rounded-lg bg-white shadow-lift" style={{ aspectRatio: '210 / 297' }}>
                {sheetPreview ? (
                  <button type="button" onClick={() => setPreviewIndex('sheet')} className="block h-full w-full cursor-zoom-in" aria-label="Zoom A4 sheet">
                    <img src={sheetPreview} alt="ID card A4 sheet" className="h-full w-full object-contain" />
                  </button>
                ) : (
                  <div className="flex h-full w-full items-center justify-center text-ink-400"><Spinner size={22} className="text-primary" /></div>
                )}
              </div>
            </div>
            <div className="mt-4 flex flex-wrap items-center justify-between gap-2">
              <span className="text-[12px] text-ink-400">{describePdfOptions(doc)}</span>
              <div className="flex gap-1.5">
                <button type="button" className="btn-ghost px-3 py-1.5 text-[12px]" onClick={async () => {
                  setLayoutSaving(true);
                  try { await updateDoc(doc.id, { idLayout: (doc.idLayout || assets.layout) === 'side' ? 'stacked' : 'side' }); toast('Layout updated', { tone: 'success' }); }
                  catch (err) { toast(err?.message || 'Could not update layout.', { tone: 'error' }); }
                  finally { setLayoutSaving(false); }
                }} disabled={layoutSaving}>
                  {layoutSaving ? 'Updating layout…' : `Layout: ${(doc.idLayout || assets.layout) === 'side' ? 'Side by side' : 'Stacked'}`}
                </button>
              </div>
            </div>
          </div>
          <div className="flex flex-col gap-4">
            <div className="card p-4">
              <h3 className="section-title mb-2">Card sides</h3>
              <div className="flex flex-col gap-3">
                {[{ label: 'Front', src: assets.front?.output }, { label: 'Back', src: assets.back?.output }].map((s) => (
                  <button key={s.label} type="button" onClick={() => setPreviewIndex(s.label === 'Front' ? 0 : 1)} className="group text-left" aria-label={`Zoom ${s.label} side`}>
                    <span className="mb-1 flex items-center justify-between text-[11.5px] font-bold text-ink-500">
                      {s.label} <ZoomIn size={13} className="text-ink-300 group-hover:text-primary" />
                    </span>
                    <span className="block aspect-[85.6/53.98] w-full overflow-hidden rounded-lg border border-ink-100 bg-ink-50">
                      {s.src ? <img src={s.src} alt={`${s.label} side`} className="h-full w-full object-contain" /> : <span className="flex h-full w-full items-center justify-center text-ink-300"><IdCard size={20} /></span>}
                    </span>
                  </button>
                ))}
              </div>
            </div>
            <PdfSettingsCard doc={doc} opts={pdfOpts} onChange={updatePdfOpt} />
          </div>
        </div>
      ) : isPdf ? (
        /* Stored PDF view (merge / compress results) */
        <div className="grid gap-4 lg:grid-cols-[1fr_320px]">
          <div className="card p-4 sm:p-5">
            <div className="mb-3 flex flex-wrap items-center justify-between gap-2">
              <div>
                <h2 className="text-[15px] font-semibold text-ink">Pages</h2>
                <p className="text-[12px] text-ink-400">Preview rendered from the stored PDF · tap a page to zoom</p>
              </div>
              <span className="chip bg-primary-50 text-primary-700"><Sparkles size={12} /> Zero watermark</span>
            </div>
            {pdfDoc?.images?.length || pdfDoc?.loading ? (
              <ul className="grid grid-cols-2 gap-3 sm:grid-cols-3 xl:grid-cols-4" data-testid="pdf-doc-pages">
                {(pdfDoc?.images || []).map((src, i) => (
                  <li key={i} className="relative overflow-hidden rounded-xl border border-ink-100 bg-ink-50">
                    <button type="button" onClick={() => setPreviewIndex(i)} className="block w-full cursor-zoom-in" aria-label={`Zoom page ${i + 1}`}>
                      <img src={src} alt={`Page ${i + 1}`} className="block aspect-[3/4] w-full bg-white object-contain" draggable="false" />
                    </button>
                    <span className="absolute left-1.5 top-1.5 flex h-5 min-w-5 items-center justify-center rounded-md bg-ink/75 px-1 text-[10px] font-bold text-white">{i + 1}</span>
                  </li>
                ))}
                {pdfDoc?.loading && (
                  <li className="flex aspect-[3/4] items-center justify-center rounded-xl border border-dashed border-ink-200 bg-white">
                    <Spinner size={20} className="text-primary" />
                  </li>
                )}
              </ul>
            ) : pdfDoc?.error ? (
              <EmptyState compact icon={<FileStack size={22} />} title="Preview unavailable" description="The PDF is stored safely — download it to open in your PDF reader." action={<button type="button" className="btn-primary" onClick={exportPdf} disabled={exporting || !!busy}><Download size={16} /> Download PDF</button>} />
            ) : (
              <div className="flex flex-col items-center justify-center gap-3 py-14 text-ink-400">
                <Spinner size={24} className="text-primary" />
                <span className="text-[13px] font-medium">Rendering pages…</span>
              </div>
            )}
            {pdfDoc && (pdfDoc.images?.length || 0) < pdfDoc.count && !pdfDoc.loading && (
              <div className="mt-4 flex justify-center">
                <button type="button" className="btn-white px-4 py-2 text-[12.5px]" onClick={() => setPdfLimit((n) => n + 12)}>
                  Show more pages ({pdfDoc.count - pdfDoc.images.length} left)
                </button>
              </div>
            )}
          </div>
          <div className="flex flex-col gap-4">
            <div className="card p-4">
              <h3 className="section-title mb-2">PDF info</h3>
              <dl className="flex flex-col gap-1.5 text-[12.5px]">
                <div className="flex justify-between"><dt className="text-ink-400">Pages</dt><dd className="font-bold text-ink" data-testid="pdf-doc-count">{pdfDoc?.count || doc.pageCount || 1}</dd></div>
                <div className="flex justify-between"><dt className="text-ink-400">Created</dt><dd className="font-semibold text-ink">{formatDate(doc.createdAt, { withTime: true })}</dd></div>
                <div className="flex justify-between"><dt className="text-ink-400">Updated</dt><dd className="font-semibold text-ink">{formatDate(doc.updatedAt, { withTime: true })}</dd></div>
                <div className="flex justify-between"><dt className="text-ink-400">Stored size</dt><dd className="font-semibold text-ink">{formatBytes(totalBytes)}</dd></div>
                <div className="flex justify-between"><dt className="text-ink-400">Type</dt><dd className="font-semibold text-ink">PDF file</dd></div>
              </dl>
            </div>
            <div className="card p-4">
              <h3 className="section-title mb-2">Shrink this file</h3>
              <p className="text-[12.5px] leading-relaxed text-ink-500">Open Merge &amp; Compress, drop this PDF in and run a compression pass to make it easier to share.</p>
              <button type="button" className="btn-soft mt-3 w-full justify-center px-3 py-2 text-[12.5px]" onClick={() => navigate('/pdf/merge')}>
                <FileStack size={15} /> Open Merge &amp; Compress
              </button>
            </div>
          </div>
        </div>
      ) : (
        /* Multi-page document view */
        <div className="grid gap-4 lg:grid-cols-[1fr_320px]">
          <div className="card p-4 sm:p-5">
            <div className="mb-3 flex flex-wrap items-center justify-between gap-2">
              <div>
                <h2 className="text-[15px] font-semibold text-ink">Pages</h2>
                <p className="text-[12px] text-ink-400">Drag cards to reorder · tap a page to zoom · changes update the PDF</p>
              </div>
              <button type="button" className="btn-soft px-3 py-2 text-[12.5px]" onClick={() => navigate(`/scan?doc=${doc.id}`)}>
                <Crop size={15} /> Add / re-crop pages
              </button>
            </div>

            {pages.length === 0 ? (
              <EmptyState compact icon={<Layers size={22} />} title="No pages left" description="Add pages back in the scanner editor." action={<button type="button" className="btn-primary" onClick={() => navigate(`/scan?doc=${doc.id}`)}>Open editor</button>} />
            ) : (
              <DndContext sensors={sensors} collisionDetection={closestCenter} onDragEnd={onDragEnd}>
                <SortableContext items={pages.map((p) => p.id)} strategy={rectSortingStrategy}>
                  <ul className="grid grid-cols-2 gap-3 sm:grid-cols-3 xl:grid-cols-4">
                    {pages.slice(0, visibleCount).map((page, i) => (
                      <SortableDocPage
                        key={page.id}
                        page={page}
                        index={i}
                        onZoom={() => setPreviewIndex(i)}
                        onRotate={() => rotatePage(page.id)}
                        onDelete={() => deletePage(page.id)}
                      />
                    ))}
                  </ul>
                </SortableContext>
              </DndContext>
            )}
            {pages.length > visibleCount && (
              <div className="mt-4 flex justify-center">
                <button type="button" className="btn-white px-4 py-2 text-[12.5px]" onClick={() => setVisibleCount((n) => n + 12)}>
                  Show more pages ({pages.length - visibleCount} left)
                </button>
              </div>
            )}
          </div>

          <div className="flex flex-col gap-4">
            <PdfSettingsCard doc={doc} opts={pdfOpts} onChange={updatePdfOpt} />
            <div className="card p-4">
              <h3 className="section-title mb-2">Document info</h3>
              <dl className="flex flex-col gap-1.5 text-[12.5px]">
                <div className="flex justify-between"><dt className="text-ink-400">Pages</dt><dd className="font-bold text-ink">{pages.length}</dd></div>
                <div className="flex justify-between"><dt className="text-ink-400">Created</dt><dd className="font-semibold text-ink">{formatDate(doc.createdAt, { withTime: true })}</dd></div>
                <div className="flex justify-between"><dt className="text-ink-400">Updated</dt><dd className="font-semibold text-ink">{formatDate(doc.updatedAt, { withTime: true })}</dd></div>
                <div className="flex justify-between"><dt className="text-ink-400">Stored size</dt><dd className="font-semibold text-ink">{formatBytes(totalBytes)}</dd></div>
                <div className="flex justify-between"><dt className="text-ink-400">Filter</dt><dd className="font-semibold text-ink">{FILTER_LABELS[doc.filter] || 'Original'}</dd></div>
              </dl>
            </div>
          </div>
        </div>
      )}

      {/* Sticky save bar when dirty */}
      {dirty && (
        <div className="fixed inset-x-3 bottom-[calc(84px+env(safe-area-inset-bottom,0px))] z-30 md:inset-x-auto md:right-6 md:bottom-6">
          <div className="mx-auto flex max-w-md items-center gap-2 rounded-2xl border border-ink-100 bg-white p-2 pl-4 shadow-dock">
            <span className="flex-1 text-[12.5px] font-semibold text-ink-600">You have unsaved changes</span>
            <button type="button" className="btn-ghost px-3 py-2 text-[12.5px]" onClick={() => { setAssets(null); loadAssets(doc.id).then((a) => { setAssets(a); setDirty(false); }); }} disabled={saving}>
              Discard
            </button>
            <button type="button" className="btn-primary px-3.5 py-2 text-[12.5px]" onClick={() => persist()} disabled={saving} data-testid="doc-save-btn">
              {saving ? <Spinner size={14} /> : <Save size={15} />} Save changes
            </button>
          </div>
        </div>
      )}

      {/* Lightbox */}
      {previewIndex !== null && (
        <Lightbox
          pages={isId ? [assets.front?.output, assets.back?.output] : isPdf ? pdfDoc?.images || [] : pages.map((p) => p.output || p.source)}
          sheet={isId ? sheetPreview : null}
          initial={previewIndex === 'sheet' ? 'sheet' : previewIndex}
          docTitle={doc.title}
          onClose={() => setPreviewIndex(null)}
        />
      )}

      {/* PDF settings modal */}
      {!isPdf && (
        <PdfSettingsModal
          open={settingsOpen}
          onClose={() => setSettingsOpen(false)}
          opts={pdfOpts}
          onChange={updatePdfOpt}
          isId={isId}
        />
      )}

      <ConfirmDialog
        open={deleteOpen}
        title="Delete this document?"
        message={`“${doc.title}” and all of its pages will be removed from this device. You can undo right after deleting.`}
        confirmLabel="Delete"
        danger
        onCancel={() => setDeleteOpen(false)}
        onConfirm={confirmDelete}
      />

      {/* Busy overlay */}
      {(busy || exporting) && (
        <div className="fixed inset-0 z-[80] flex items-center justify-center bg-ink/40 px-6 backdrop-blur-[2px]" role="alert" aria-live="assertive">
          <div className="w-full max-w-xs rounded-2xl bg-white p-5 text-center shadow-lift">
            <Spinner size={26} className="mx-auto text-primary" />
            <p className="mt-3 text-sm font-bold text-ink">{busy || 'Building your PDF…'}</p>
            {exporting && <ProgressBar value={exportProgress} className="mt-3" />}
          </div>
        </div>
      )}
    </div>
  );
}

/* ------------------------------------------------------------------ */
/* Sortable page card                                                   */
/* ------------------------------------------------------------------ */
function SortableDocPage({ page, index, onZoom, onRotate, onDelete }) {
  const { attributes, listeners, setNodeRef, transform, transition, isDragging } = useSortable({ id: page.id });
  const style = { transform: CSS.Transform.toString(transform), transition };
  return (
    <li ref={setNodeRef} style={style} className={cn('group relative', isDragging && 'z-40')}>
      <div className={cn('overflow-hidden rounded-xl border-2 bg-white transition-all', isDragging ? 'border-primary shadow-lift' : 'border-ink-100 hover:border-primary-200 hover:shadow-card')}>
        <button
          type="button"
          {...attributes}
          {...listeners}
          className="block w-full cursor-grab touch-none active:cursor-grabbing"
          onClick={onZoom}
          aria-label={`Page ${index + 1} — tap to zoom, drag to reorder`}
          data-testid="doc-page"
        >
          <span className="block aspect-[3/4] w-full overflow-hidden bg-ink-50">
            <img src={page.output || page.source} alt={`Page ${index + 1}`} className="h-full w-full object-cover" loading="lazy" draggable="false" />
          </span>
        </button>
        <div className="flex items-center justify-between gap-1 px-2 py-1.5">
          <span className="text-[11.5px] font-bold text-ink-500">Page {index + 1}</span>
          <span className="flex items-center gap-0.5">
            <button type="button" className="rounded-md p-1 text-ink-400 hover:bg-ink-100 hover:text-ink" title="Rotate 90°" onClick={onRotate} aria-label={`Rotate page ${index + 1}`}>
              <RotateCw size={14} />
            </button>
            <button type="button" className="rounded-md p-1 text-ink-400 hover:bg-rose-50 hover:text-rose-600" title="Delete page" onClick={onDelete} aria-label={`Delete page ${index + 1}`}>
              <Trash2 size={14} />
            </button>
          </span>
        </div>
      </div>
    </li>
  );
}

/* ------------------------------------------------------------------ */
/* PDF settings widget                                                  */
/* ------------------------------------------------------------------ */
function PdfSettingsCard({ doc, opts, onChange }) {
  const preset = PAGE_PRESETS[opts.pageSize] || PAGE_PRESETS.a4;
  return (
    <div className="card p-4">
      <h3 className="section-title mb-2.5 inline-flex items-center gap-1.5"><Settings2 size={13} /> PDF export settings</h3>
      <div className="flex flex-col gap-3">
        <div>
          <span className="mb-1.5 block text-[12px] font-semibold text-ink-500">Page size</span>
          <div className="grid grid-cols-2 gap-1.5">
            {PAGE_SIZES.map((p) => (
              <button
                key={p.id}
                type="button"
                onClick={() => doc.kind === 'id' ? null : onChange({ pageSize: p.id })}
                disabled={doc.kind === 'id' && p.id !== 'a4'}
                className={cn(
                  'rounded-lg border-2 px-2.5 py-2 text-left text-[12px] font-bold transition-colors disabled:opacity-40',
                  opts.pageSize === p.id ? 'border-primary bg-primary-50 text-primary-700' : 'border-ink-100 text-ink-600 hover:border-ink-200',
                )}
                title={p.hint}
              >
                {p.label}
                <span className="mt-0.5 block text-[10px] font-medium text-ink-400">{p.hint}</span>
              </button>
            ))}
          </div>
        </div>

        <div>
          <span className="mb-1.5 block text-[12px] font-semibold text-ink-500">Orientation</span>
          <Segmented
            ariaLabel="Orientation"
            size="sm"
            className="w-full"
            value={opts.orientation}
            onChange={(v) => onChange({ orientation: v })}
            options={[
              { id: 'auto', label: 'Auto' },
              { id: 'portrait', label: 'Portrait' },
              { id: 'landscape', label: 'Landscape' },
            ]}
          />
        </div>

        <div>
          <span className="mb-1.5 block text-[12px] font-semibold text-ink-500">Margin</span>
          <Segmented
            ariaLabel="Margin"
            size="sm"
            className="w-full"
            value={opts.margin}
            onChange={(v) => onChange({ margin: v })}
            options={MARGIN_OPTIONS.map((m) => ({ id: m.id, label: m.label }))}
          />
        </div>

        <div>
          <span className="mb-1.5 block text-[12px] font-semibold text-ink-500">Quality</span>
          <div className="flex flex-col gap-1.5">
            {QUALITY_OPTIONS.map((q) => (
              <button
                key={q.id}
                type="button"
                onClick={() => onChange({ quality: q.id })}
                className={cn(
                  'flex items-center justify-between rounded-lg border-2 px-2.5 py-2 text-left transition-colors',
                  opts.quality === q.id ? 'border-primary bg-primary-50' : 'border-ink-100 hover:border-ink-200',
                )}
              >
                <span>
                  <span className={cn('block text-[12px] font-bold', opts.quality === q.id ? 'text-primary-700' : 'text-ink-600')}>{q.label}</span>
                  <span className="block text-[10px] text-ink-400">{q.hint}</span>
                </span>
                {opts.quality === q.id && <Check size={15} className="text-primary" />}
              </button>
            ))}
          </div>
        </div>
        <p className="rounded-lg bg-ink-50 px-2.5 py-2 text-[11px] leading-relaxed text-ink-500">
          {doc.kind === 'id'
            ? 'ID cards always export on a single A4 page at 300 DPI for crisp print quality.'
            : `Current layout: ${preset.label} · ${opts.orientation === 'auto' ? 'image-driven orientation' : opts.orientation} · ${MARGIN_OPTIONS.find((m) => m.id === opts.margin)?.label.toLowerCase()} margin.`}
        </p>
      </div>
    </div>
  );
}

function PdfSettingsModal({ open, onClose, opts, onChange, isId }) {
  return (
    <Modal open={open} onClose={onClose} title="PDF export settings" size="md" footer={<button type="button" className="btn-primary w-full" onClick={onClose}>Done</button>}>
      <div className="flex flex-col gap-4">
        <div>
          <h3 className="mb-2 text-[13px] font-bold text-ink">Page size</h3>
          <div className="grid grid-cols-2 gap-2">
            {PAGE_SIZES.map((p) => (
              <button
                key={p.id}
                type="button"
                disabled={isId && p.id !== 'a4'}
                onClick={() => onChange({ pageSize: p.id })}
                className={cn(
                  'rounded-xl border-2 px-3 py-2.5 text-left transition-colors disabled:opacity-40',
                  opts.pageSize === p.id ? 'border-primary bg-primary-50' : 'border-ink-100 hover:border-ink-200',
                )}
              >
                <span className={cn('block text-[13px] font-bold', opts.pageSize === p.id ? 'text-primary-700' : 'text-ink-700')}>{p.label}</span>
                <span className="block text-[10.5px] text-ink-400">{p.hint}</span>
              </button>
            ))}
          </div>
        </div>
        <div className="grid gap-4 sm:grid-cols-2">
          <div>
            <h3 className="mb-2 text-[13px] font-bold text-ink">Orientation</h3>
            <Segmented ariaLabel="Orientation" size="sm" className="w-full" value={opts.orientation} onChange={(v) => onChange({ orientation: v })} options={[{ id: 'auto', label: 'Auto' }, { id: 'portrait', label: 'Portrait' }, { id: 'landscape', label: 'Landscape' }]} />
          </div>
          <div>
            <h3 className="mb-2 text-[13px] font-bold text-ink">Margin</h3>
            <Segmented ariaLabel="Margin" size="sm" className="w-full" value={opts.margin} onChange={(v) => onChange({ margin: v })} options={MARGIN_OPTIONS.map((m) => ({ id: m.id, label: m.label }))} />
          </div>
        </div>
        <div>
          <h3 className="mb-2 text-[13px] font-bold text-ink">Quality</h3>
          <div className="flex flex-col gap-2">
            {QUALITY_OPTIONS.map((q) => (
              <button key={q.id} type="button" onClick={() => onChange({ quality: q.id })} className={cn('flex items-center justify-between rounded-xl border-2 px-3.5 py-2.5 text-left transition-colors', opts.quality === q.id ? 'border-primary bg-primary-50' : 'border-ink-100 hover:border-ink-200')}>
                <span>
                  <span className={cn('block text-[13px] font-bold', opts.quality === q.id ? 'text-primary-700' : 'text-ink-700')}>{q.label}</span>
                  <span className="block text-[11px] text-ink-400">{q.hint}</span>
                </span>
                {opts.quality === q.id && <Check size={16} className="text-primary" />}
              </button>
            ))}
          </div>
        </div>
      </div>
    </Modal>
  );
}

/* ------------------------------------------------------------------ */
/* Lightbox                                                             */
/* ------------------------------------------------------------------ */
function Lightbox({ pages, sheet, initial, docTitle, onClose }) {
  const [idx, setIdx] = useState(initial);
  const total = sheet ? 1 : pages.length;
  useEffect(() => {
    const onKey = (e) => {
      if (e.key === 'Escape') onClose();
      if (!sheet) {
        if (e.key === 'ArrowRight') setIdx((i) => (i + 1) % pages.length);
        if (e.key === 'ArrowLeft') setIdx((i) => (i - 1 + pages.length) % pages.length);
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [onClose, pages.length, sheet]);
  const src = sheet ? sheet : pages[idx];
  if (!src) return null;
  return (
    <div className="fixed inset-0 z-[95] flex flex-col bg-ink/92 animate-fade-in" role="dialog" aria-modal="true" aria-label={`${docTitle} preview`}>
      <div className="safe-top flex items-center justify-between px-4 py-3 text-white">
        <span className="text-sm font-bold">{docTitle}</span>
        <div className="flex items-center gap-2">
          {!sheet && <span className="rounded-full bg-white/10 px-2.5 py-1 text-xs font-bold">{idx + 1} / {total}</span>}
          <button type="button" onClick={onClose} className="rounded-full p-2 hover:bg-white/10" aria-label="Close preview"><X size={22} /></button>
        </div>
      </div>
      <div className="flex min-h-0 flex-1 items-center justify-center px-3 pb-6" onClick={onClose}>
        <img src={src} alt={`Preview ${idx + 1}`} className="max-h-full max-w-full rounded-lg bg-white object-contain shadow-lift" onClick={(e) => e.stopPropagation()} />
      </div>
      {!sheet && total > 1 && (
        <div className="safe-bottom absolute inset-x-0 bottom-3 flex items-center justify-center gap-2">
          <button type="button" className="rounded-full bg-white/10 px-4 py-2 text-sm font-bold text-white hover:bg-white/20" onClick={() => setIdx((i) => (i - 1 + total) % total)}>
            <RotateCcw size={16} className="mr-1 inline" /> Prev
          </button>
          <button type="button" className="rounded-full bg-white/10 px-4 py-2 text-sm font-bold text-white hover:bg-white/20" onClick={() => setIdx((i) => (i + 1) % total)}>
            Next <RotateCw size={16} className="ml-1 inline" />
          </button>
        </div>
      )}
    </div>
  );
}
