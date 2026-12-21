import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import {
  ArrowLeft,
  ArrowRight,
  Combine,
  Download,
  FileStack,
  FilePlus2,
  GripVertical,
  ImagePlus,
  Layers,
  Minimize2,
  Plus,
  Trash2,
  UploadCloud,
  X,
  Check,
  Sparkles,
  FileText,
  Info,
  Save,
  RotateCw,
  ShieldCheck,
  TriangleAlert,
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
import { SortableContext, arrayMove, sortableKeyboardCoordinates, useSortable, verticalListSortingStrategy } from '@dnd-kit/sortable';
import { CSS } from '@dnd-kit/utilities';
import { useApp } from '../store/AppStore.jsx';
import { useImportQueue } from '../store/ImportContext.jsx';
import { Modal, Spinner, Segmented, ProgressBar, EmptyState } from '../components/ui.jsx';
import { inspectPdf, mergePdfs, compressPdf, openPdf, renderPdfPage } from '../lib/pdfTools.js';
import { exportDocumentPDF } from '../lib/pdf.js';
import { exportDocBlob } from '../lib/docActions.js';
import { cn, formatBytes, sanitizeFilename, downloadBlob, uid } from '../lib/utils.js';
import { JPEG_QUALITY } from '../lib/constants.js';

const COMPRESS_LEVELS = [
  { id: 'light', label: 'Low', hint: 'Lossless · keeps text selectable' },
  { id: 'medium', label: 'Medium', hint: 'Flattens pages · 150 DPI JPEG' },
  { id: 'strong', label: 'High', hint: 'Smallest · 110 DPI JPEG' },
];

const MAX_FILES = 30;

export default function PdfMergePage() {
  const navigate = useNavigate();
  const { toast, saveDoc, saveAssets, docs, loadAssets } = useApp();
  const { consumeImport } = useImportQueue();

  const [items, setItems] = useState([]); // { id, type:'pdf'|'image', name, bytes?, file?, size, pageCount, thumb?, width?, height?, loading?, error?, enabled, pages? }
  const [loading, setLoading] = useState(false);
  const [busyMsg, setBusyMsg] = useState('');
  const [consoleOpen, setConsoleOpen] = useState(false);
  const [compressLevel, setCompressLevel] = useState('medium');
  const [compressingId, setCompressingId] = useState(null);
  const [estimate, setEstimate] = useState(null);
  const [result, setResult] = useState(null); // { blob, name, pageCount, bytes, prevBytes }
  const [resultOpen, setResultOpen] = useState(false);
  const [progress, setProgress] = useState(0);
  const [previewItem, setPreviewItem] = useState(null); // pdf item to view pages
  const [previewPages, setPreviewPages] = useState([]);
  const [previewBusy, setPreviewBusy] = useState(false);
  const [dragOver, setDragOver] = useState(false);
  const [mode, setMode] = useState('merge'); // merge | compress
  const [rename, setRename] = useState('Merged document');
  const fileInputRef = useRef(null);
  const imageInputRef = useRef(null);
  const initPromise = useRef(null);
  const itemsRef = useRef(items);
  itemsRef.current = items;

  const sensors = useSensors(
    useSensor(PointerSensor, { activationConstraint: { distance: 6 } }),
    useSensor(TouchSensor, { activationConstraint: { delay: 180, tolerance: 6 } }),
    useSensor(KeyboardSensor, { coordinateGetter: sortableKeyboardCoordinates }),
  );

  /* ---------------- Incoming files ---------------- */
  const addFiles = useCallback(
    async (fileList) => {
      const all = Array.from(fileList || []);
      const pdfs = all.filter((f) => f.type === 'application/pdf' || /\.pdf$/i.test(f.name));
      const images = all.filter((f) => f.type.startsWith('image/'));
      const others = all.length - pdfs.length - images.length;
      if (!pdfs.length && !images.length) {
        toast(others ? 'Only PDF and image files are supported here.' : 'No files found.', { tone: 'error' });
        return;
      }
      if (others) toast(`${others} unsupported file${others > 1 ? 's were' : ' was'} skipped.`, { tone: 'default' });
      const room = MAX_FILES - itemsRef.current.length;
      const accepted = [...pdfs, ...images].slice(0, Math.max(0, room));
      if (accepted.length < pdfs.length + images.length) toast(`Up to ${MAX_FILES} files at once.`, { tone: 'default' });
      if (!accepted.length) return;

      setLoading(true);
      setBusyMsg('Reading files…');
      const added = [];
      for (let i = 0; i < accepted.length; i++) {
        const file = accepted[i];
        const id = uid('item');
        try {
          if (file.type === 'application/pdf' || /\.pdf$/i.test(file.name)) {
            setBusyMsg(`Reading “${file.name}” (${i + 1}/${accepted.length})…`);
            const bytes = new Uint8Array(await file.arrayBuffer());
            const info = await inspectPdf(bytes.buffer.slice(0));
            // Render a thumbnail of page 1
            let thumb = null;
            try {
              const { doc } = await openPdf(bytes.buffer.slice(0));
              try {
                const rendered = await renderPdfPage(doc, 1, { maxEdge: 320, quality: 0.72 });
                thumb = rendered.dataUrl;
              } finally {
                await doc.destroy();
              }
            } catch { /* thumbnail is optional */ }
            added.push({
              id,
              type: 'pdf',
              name: file.name,
              bytes,
              size: bytes.byteLength,
              pageCount: info.pageCount,
              pageSize: info.firstPageSize,
              thumb,
              enabled: true,
              pages: null, // all pages
            });
          } else {
            setBusyMsg(`Reading “${file.name}” (${i + 1}/${accepted.length})…`);
            const img = await readImageFile(file);
            added.push({
              id,
              type: 'image',
              name: file.name,
              file,
              size: file.size,
              pageCount: 1,
              thumb: img.thumb,
              width: img.width,
              height: img.height,
              enabled: true,
            });
          }
        } catch (err) {
          toast(`Could not read “${file.name}”: ${err?.message || 'invalid file'}`, { tone: 'error', duration: 5000 });
        }
        await new Promise((r) => setTimeout(r, 0));
      }
      setItems((list) => [...list, ...added]);
      setBusyMsg('');
      setLoading(false);
      if (added.length) setMode((m) => (added.length === 1 && added[0].type === 'pdf' ? 'compress' : m));
    },
    [toast],
  );

  // Files queued from the Home drop zone / quick action
  useEffect(() => {
    if (initPromise.current) return;
    const queued = consumeImport();
    initPromise.current = queued?.files?.length ? addFiles(queued.files) : Promise.resolve();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const removeItem = (id) => {
    setItems((list) => list.filter((i) => i.id !== id));
    setResult(null);
  };

  const toggleItem = (id) => setItems((list) => list.map((i) => (i.id === id ? { ...i, enabled: !i.enabled } : i)));

  const onDragEnd = (e) => {
    const { active, over } = e;
    if (!over || active.id === over.id) return;
    setItems((list) => arrayMove(list, list.findIndex((i) => i.id === active.id), list.findIndex((i) => i.id === over.id)));
    setResult(null);
  };

  const clearAll = () => {
    setItems([]);
    setResult(null);
    setResultOpen(false);
  };

  /* ---------------- Preview a PDF's pages ---------------- */
  const openPreview = async (item) => {
    if (item.type !== 'pdf') return;
    setPreviewItem(item);
    setPreviewPages([]);
    setPreviewBusy(true);
    try {
      const { doc, pageCount } = await openPdf(item.bytes.buffer.slice(0));
      try {
        const pages = [];
        const max = Math.min(pageCount, 12);
        for (let p = 1; p <= max; p++) {
          const r = await renderPdfPage(doc, p, { maxEdge: 520, quality: 0.78 });
          pages.push({ n: p, dataUrl: r.dataUrl });
        }
        setPreviewPages(pages);
      } finally {
        await doc.destroy();
      }
    } catch (err) {
      toast(err?.message || 'Could not preview this PDF.', { tone: 'error' });
    } finally {
      setPreviewBusy(false);
    }
  };

  /* ---------------- Merge ---------------- */
  const enabledItems = useMemo(() => items.filter((i) => i.enabled), [items]);
  const estimateItem = enabledItems.find(i => i.type === 'pdf');
  useEffect(() => {
    if (mode !== 'compress' || !estimateItem) { setEstimate(null); return undefined; }
    let cancelled = false;
    setEstimate({ loading: true });
    const timer = setTimeout(() => {
      compressPdf(estimateItem.bytes, { level: compressLevel }).then(result => {
        if (!cancelled) setEstimate({ bytes: result.bytes.byteLength, name: estimateItem.name });
      }).catch(() => { if (!cancelled) setEstimate({ error: true }); });
    }, 300);
    return () => { cancelled = true; clearTimeout(timer); };
  }, [mode, estimateItem, compressLevel]);

  const addRecent = async (id) => {
    const item = docs.find(d => d.id === id);
    if (!item) return;
    try {
      const { blob } = await exportDocBlob(item, await loadAssets(id));
      await addFiles([new File([blob], `${item.title || 'Document'}.pdf`, { type: 'application/pdf' })]);
      setMode('merge');
    } catch (err) { toast(err?.message || 'Could not open this document.', { tone: 'error' }); }
  };
  const totalPages = enabledItems.reduce((s, i) => s + (i.type === 'pdf' ? (i.pages?.length || i.pageCount) : 1), 0);
  const totalBytes = enabledItems.reduce((s, i) => s + (i.size || 0), 0);

  const doMerge = async () => {
    if (enabledItems.length < 2) {
      toast('Add at least two files to merge.', { tone: 'error' });
      return;
    }
    if (compressingId) return;
    setCompressingId('merge');
    setBusyMsg('Merging files…');
    setProgress(0);
    try {
      // Build a single document by combining PDFs and image pages in order.
      const { PDFDocument } = await import('pdf-lib');
      const out = await PDFDocument.create();
      let pageCount = 0;
      for (let i = 0; i < enabledItems.length; i++) {
        const item = enabledItems[i];
        setBusyMsg(`Merging “${item.name}” (${i + 1}/${enabledItems.length})…`);
        setProgress(((i + 0.5) / enabledItems.length) * 100);
        if (item.type === 'pdf') {
          const src = await PDFDocument.load(item.bytes, { ignoreEncryption: true });
          const all = src.getPageIndices();
          const picked = item.pages?.length ? item.pages.map((n) => n - 1).filter((n) => n >= 0 && n < all.length) : all;
          const copied = await out.copyPages(src, picked);
          copied.forEach((p) => out.addPage(p));
          pageCount += copied.length;
        } else {
          // Image → one A4 page using our clean PDF layout rules
          const { blob } = await exportDocumentPDF({ pages: [{ dataUrl: await fileToDataUrl(item.file) }], pageSize: 'a4', orientation: 'auto', margin: 'small', quality: 'high' });
          const imgDoc = await PDFDocument.load(new Uint8Array(await blob.arrayBuffer()), { ignoreEncryption: true });
          const copied = await out.copyPages(imgDoc, imgDoc.getPageIndices());
          copied.forEach((p) => out.addPage(p));
          pageCount += copied.length;
        }
        await new Promise((r) => setTimeout(r, 0));
      }
      out.setProducer('Hoque Scanner');
      out.setCreator('Hoque Scanner');
      const bytes = await out.save({ useObjectStreams: true });
      const blob = new Blob([bytes], { type: 'application/pdf' });
      setProgress(100);
      setResult({
        blob,
        name: `${sanitizeFilename(rename.trim() || 'Merged document', 'Merged document')}.pdf`,
        pageCount,
        bytes: blob.size,
        prevBytes: totalBytes,
        kind: 'merge',
      });
      setResultOpen(true);
    } catch (err) {
      toast(err?.message || 'Could not merge these files.', { tone: 'error', duration: 5000 });
    } finally {
      setCompressingId(null);
      setBusyMsg('');
    }
  };

  /* ---------------- Compress ---------------- */
  const compressOne = async (item) => {
    if (item.type !== 'pdf') {
      toast('Only PDF files can be compressed. Images are already optimised JPEGs.', { tone: 'default' });
      return;
    }
    if (compressingId) return;
    setCompressingId(item.id);
    setBusyMsg(`Compressing “${item.name}”…`);
    setProgress(0);
    try {
      const { bytes, pageCount } = await compressPdf(item.bytes, {
        level: compressLevel,
        onProgress: (done, total) => {
          setProgress((done / total) * 100);
          setBusyMsg(`Compressing page ${done} of ${total}…`);
        },
      });
      const savedPct = item.size ? Math.round((1 - bytes.byteLength / item.size) * 100) : 0;
      const blob = new Blob([bytes], { type: 'application/pdf' });
      setResult({
        blob,
        name: `${sanitizeFilename(item.name.replace(/\.pdf$/i, ''), 'Document')}-compressed.pdf`,
        pageCount,
        bytes: bytes.byteLength,
        prevBytes: item.size,
        savedPct,
        kind: 'compress',
      });
      setResultOpen(true);
    } catch (err) {
      toast(err?.message || 'Could not compress this PDF.', { tone: 'error', duration: 5000 });
    } finally {
      setCompressingId(null);
      setBusyMsg('');
    }
  };

  const downloadResult = () => {
    if (!result) return;
    downloadBlob(result.blob, result.name);
    toast('PDF downloaded', { tone: 'success' });
  };

  const saveResultToFiles = async () => {
    if (!result) return;
    try {
      const id = uid('doc');
      const title = result.name.replace(/\.pdf$/i, '');
      let thumb = null;
      try {
        const { doc } = await openPdf(await result.blob.arrayBuffer());
        try {
          const r = await renderPdfPage(doc, 1, { maxEdge: 320, quality: 0.7 });
          thumb = r.dataUrl;
        } finally {
          await doc.destroy();
        }
      } catch { /* optional */ }
      await saveDoc({ id, kind: 'pdf', title, thumb, pageCount: result.pageCount, createdAt: Date.now(), updatedAt: Date.now(), pdfOptions: {} });
      await saveAssets(id, { blob: result.blob });
      toast('Saved to Files', { tone: 'success' });
    } catch (err) {
      toast(err?.message || 'Could not save the PDF.', { tone: 'error' });
    }
  };

  /* ---------------- Render ---------------- */
  return (
    <div className="flex min-h-dvh flex-col bg-[#F2F6F5]">
      <header className="safe-top sticky top-0 z-30 border-b border-ink-100 bg-white/95 backdrop-blur">
        <div className="mx-auto flex h-14 w-full max-w-5xl items-center gap-2 px-2.5 sm:px-4">
          <button type="button" className="icon-btn" onClick={() => navigate('/tools')} aria-label="Back to tools">
            <ArrowLeft size={21} />
          </button>
          <div className="min-w-0 flex-1">
            <h1 className="flex items-center gap-1.5 text-[15.5px] font-semibold tracking-tight text-ink">
              <FileStack size={18} className="text-amber-500" /> PDF Merge &amp; Compress
            </h1>
            <p className="hidden text-[11px] font-medium text-ink-400 sm:block">Combine PDFs &amp; photos into one file, or shrink a heavy PDF — all on this device</p>
          </div>
          <button type="button" className="btn-white px-3 py-2 text-[12.5px]" onClick={() => setMode(mode === 'merge' ? 'compress' : 'merge')} title="Switch mode">
            <SegmentedToggleIcon mode={mode} />
          </button>
        </div>
      </header>

      <div className="mx-auto w-full max-w-5xl flex-1 px-4 pb-[calc(10rem+env(safe-area-inset-bottom,0px))] pt-4 sm:px-4 md:pb-[calc(9rem+env(safe-area-inset-bottom,0px))]">
        {/* Mode switch */}
        <div className="mb-4 flex flex-wrap items-center justify-between gap-2">
          <Segmented
            ariaLabel="PDF tool mode"
            value={mode}
            onChange={setMode}
            options={[
              { id: 'merge', label: 'Merge files', icon: <Combine size={15} /> },
              { id: 'compress', label: 'Compress PDF', icon: <Minimize2 size={15} /> },
            ]}
          />
          {items.length > 0 && (
            <button type="button" className="btn-ghost px-3 py-2 text-[12.5px]" onClick={clearAll}>
              <Trash2 size={14} /> Clear all
            </button>
          )}
        </div>

        {/* Drop zone / add files */}
        <div
          onDragOver={(e) => { e.preventDefault(); setDragOver(true); }}
          onDragLeave={() => setDragOver(false)}
          onDrop={(e) => { e.preventDefault(); setDragOver(false); addFiles(e.dataTransfer.files); }}
          className={cn(
            'mb-5 flex flex-col items-center rounded-3xl border-2 border-dashed px-5 py-7 text-center transition-all sm:flex-row sm:gap-5 sm:px-7 sm:py-5 sm:text-left',
            dragOver ? 'border-primary bg-primary-50 shadow-[0_0_0_6px_rgba(25,181,150,0.12)]' : 'border-primary-200/80 bg-gradient-to-r from-primary-50/60 via-white to-white',
          )}
          data-testid="pdf-dropzone"
        >
          <div className="mb-3 flex h-14 w-14 shrink-0 items-center justify-center rounded-2xl bg-white text-primary shadow-card sm:mb-0">
            <UploadCloud size={26} />
          </div>
          <div className="min-w-0 flex-1">
            <p className="text-[15px] font-bold text-ink">{dragOver ? 'Drop files to add them' : 'Drop PDFs or photos here'}</p>
            <p className="mt-0.5 text-[12.5px] leading-relaxed text-ink-500">
              {mode === 'merge'
                ? 'Mix PDFs and images — we’ll combine them in the order below (images become clean A4 pages).'
                : 'Add a PDF and choose a compression level. Nothing is uploaded.'}
            </p>
          </div>
          <div className="mt-4 flex w-full flex-col gap-2 sm:mt-0 sm:w-auto sm:flex-row">
            <button type="button" className="btn-primary h-11 rounded-xl px-4 text-[13.5px]" onClick={() => fileInputRef.current?.click()} data-testid="pdf-add-btn">
              <FilePlus2 size={17} /> Add PDFs
            </button>
            <button type="button" className="btn-white h-11 rounded-xl px-4 text-[13.5px]" onClick={() => imageInputRef.current?.click()}>
              <ImagePlus size={17} /> Add images
            </button>
          </div>
        </div>

        <label className="mb-5 block text-sm font-bold">Add from Recent Documents
          <select className="input mt-2 w-full" value="" onChange={e => addRecent(e.target.value)}>
            <option value="">Select a saved document…</option>
            {docs.map(d => <option key={d.id} value={d.id}>{d.title}</option>)}
          </select>
        </label>
        {/* Items list */}
        {items.length === 0 ? (
          <EmptyState
            icon={<FileStack size={26} />}
            title={mode === 'merge' ? 'No files added yet' : 'No PDF added yet'}
            description={
              mode === 'merge'
                ? 'Add at least two files to combine them into a single PDF — or add one PDF to compress it instead.'
                : 'Add a PDF to see how much smaller it can get. Choose Low, Medium or High compression.'
            }
          />
        ) : (
          <div className="grid gap-4 lg:grid-cols-[1fr_300px]">
            <div>
              <div className="mb-2 flex items-center justify-between px-1">
                <h2 className="section-title">{mode === 'merge' ? 'Files in order' : 'Files'}</h2>
                <span className="text-[11.5px] font-semibold text-ink-400">
                  {enabledItems.length} selected · {totalPages} page{totalPages === 1 ? '' : 's'} · {formatBytes(totalBytes)}
                </span>
              </div>
              <DndContext sensors={sensors} collisionDetection={closestCenter} onDragEnd={onDragEnd}>
                <SortableContext items={items.map((i) => i.id)} strategy={verticalListSortingStrategy}>
                  <ul className="flex flex-col gap-2.5">
                    {items.map((item, index) => (
                      <SortableFileRow
                        key={item.id}
                        item={item}
                        index={index}
                        mode={mode}
                        compressing={compressingId === item.id}
                        disabled={Boolean(compressingId)}
                        onToggle={() => toggleItem(item.id)}
                        onRemove={() => removeItem(item.id)}
                        onPreview={() => openPreview(item)}
                        onCompress={() => compressOne(item)}
                      />
                    ))}
                  </ul>
                </SortableContext>
              </DndContext>
              <button type="button" className="btn-white mt-3 w-full border-dashed py-2.5 text-[13px]" onClick={() => fileInputRef.current?.click()}>
                <Plus size={16} /> Add more files
              </button>
            </div>

            {/* Side action panel */}
            <aside className="flex flex-col gap-4">
              {mode === 'merge' ? (
                <div className="card p-4">
                  <h3 className="section-title mb-2">Output file</h3>
                  <label className="mb-1 block text-[11.5px] font-semibold text-ink-500" htmlFor="merge-name">File name</label>
                  <div className="flex items-center gap-1.5">
                    <input id="merge-name" className="input py-2 text-[13.5px] font-semibold" value={rename} maxLength={70} onChange={(e) => setRename(e.target.value)} />
                    <span className="rounded-lg bg-ink-100 px-2 py-2 text-[12px] font-bold text-ink-500">.pdf</span>
                  </div>
                  <dl className="mt-3 flex flex-col gap-1 text-[12.5px]">
                    <div className="flex justify-between"><dt className="text-ink-400">Files</dt><dd className="font-bold text-ink">{enabledItems.length}</dd></div>
                    <div className="flex justify-between"><dt className="text-ink-400">Pages</dt><dd className="font-bold text-ink">{totalPages}</dd></div>
                    <div className="flex justify-between"><dt className="text-ink-400">Input size</dt><dd className="font-bold text-ink">{formatBytes(totalBytes)}</dd></div>
                  </dl>
                  <p className="mt-2 text-[11px] leading-relaxed text-ink-400">Pages keep their original vector content — text stays selectable and files stay sharp.</p>
                </div>
              ) : (
                <div className="card p-4">
                  <h3 className="section-title mb-2">Compression level</h3>
                  <div className="flex flex-col gap-2">
                    {COMPRESS_LEVELS.map((l) => (
                      <button
                        key={l.id}
                        type="button"
                        role="radio"
                        aria-checked={compressLevel === l.id}
                        onClick={() => setCompressLevel(l.id)}
                        className={cn(
                          'flex items-start justify-between gap-2 rounded-xl border-2 px-3 py-2.5 text-left transition-colors',
                          compressLevel === l.id ? 'border-primary bg-primary-50' : 'border-ink-100 hover:border-ink-200',
                        )}
                      >
                        <span>
                          <span className={cn('block text-[13px] font-bold', compressLevel === l.id ? 'text-primary-700' : 'text-ink-700')}>{l.label}</span>
                          <span className="block text-[10.5px] leading-snug text-ink-400">{l.hint}</span>
                        </span>
                        {compressLevel === l.id && <Check size={15} className="mt-0.5 shrink-0 text-primary" />}
                      </button>
                    ))}
                  </div>
                  {estimate && <p role="status" className="mt-3 text-sm font-bold text-primary-700">{estimate.loading ? 'Calculating size…' : estimate.error ? 'Could not estimate size' : `Estimated size for ${estimate.name}: ${formatBytes(estimate.bytes)}`}</p>}
                  <p className="mt-2.5 flex items-start gap-1.5 rounded-lg bg-amber-50 px-2.5 py-2 text-[11px] leading-relaxed text-amber-800">
                    <Info size={13} className="mt-0.5 shrink-0" />
                    Medium &amp; High turn pages into images to shrink size. Text won’t be selectable afterwards.
                  </p>
                </div>
              )}

              <div className="rounded-2xl bg-primary-50 p-3.5 text-[12px] leading-relaxed text-primary-800">
                <p className="flex items-center gap-1.5 font-bold"><ShieldCheck size={14} /> 100% on-device</p>
                <p className="mt-1">PDFs are processed in your browser without watermarks. Saved documents may sync to your account when you are signed in.</p>
              </div>
            </aside>
          </div>
        )}
      </div>

      {/* Bottom action bar */}
      {items.length > 0 && (
        <div className="fixed inset-x-0 bottom-0 z-30 border-t border-ink-100 bg-white/95 px-4 pt-3 pb-[calc(1.5rem+env(safe-area-inset-bottom,0px))] backdrop-blur">
          <div className="mx-auto flex w-full max-w-5xl items-center gap-2">
            <button type="button" className="btn-white px-4" onClick={clearAll} disabled={Boolean(compressingId)}>
              <X size={16} /> <span className="hidden sm:inline">Clear</span>
            </button>
            <button
              type="button"
              className="btn-primary h-11 flex-1 rounded-xl text-[14.5px]"
              onClick={doMerge}
              disabled={enabledItems.length === 0 || Boolean(compressingId)}
              data-testid="pdf-merge-btn"
            >
              {compressingId === 'merge' ? <Spinner size={17} /> : mode === 'merge' ? <Combine size={17} /> : <Minimize2 size={17} />}
              {mode === 'merge' ? `Merge ${enabledItems.length} file${enabledItems.length === 1 ? '' : 's'} → 1 PDF` : 'Compress selected files'}
            </button>
          </div>
        </div>
      )}

      {/* Result modal */}
      <Modal
        open={resultOpen && Boolean(result)}
        onClose={() => setResultOpen(false)}
        title={result?.kind === 'merge' ? 'Merged PDF is ready' : 'Compressed PDF is ready'}
        size="md"
        footer={
          <div className="flex flex-col gap-2 sm:flex-row">
            <button type="button" className="btn-white flex-1" onClick={saveResultToFiles} data-testid="pdf-result-save">
              <Save size={16} /> Save to Files
            </button>
            <button type="button" className="btn-primary flex-1" onClick={downloadResult} data-testid="pdf-result-download">
              <Download size={17} /> Download PDF
            </button>
          </div>
        }
      >
        {result && (
          <div className="flex flex-col items-center py-2 text-center">
            <span className="flex h-14 w-14 items-center justify-center rounded-2xl bg-primary-50 text-primary">
              <Check size={28} strokeWidth={2.6} />
            </span>
            <p className="mt-3 max-w-full truncate text-[15px] font-semibold text-ink">{result.name}</p>
            <p className="mt-1 text-[12.5px] text-ink-500">{result.pageCount} page{result.pageCount === 1 ? '' : 's'} · zero watermarks</p>
            <div className="mt-4 grid w-full grid-cols-2 gap-2.5">
              <div className="rounded-xl bg-ink-50 px-3 py-3">
                <p className="text-[10.5px] font-bold uppercase tracking-wide text-ink-400">Before</p>
                <p className="mt-0.5 text-[17px] font-semibold text-ink">{formatBytes(result.prevBytes)}</p>
              </div>
              <div className="rounded-xl bg-primary-50 px-3 py-3">
                <p className="text-[10.5px] font-bold uppercase tracking-wide text-primary-600">After</p>
                <p className="mt-0.5 text-[17px] font-semibold text-primary-700">{formatBytes(result.bytes)}</p>
              </div>
            </div>
            {result.kind === 'compress' && (
              <p className="mt-3 text-[12.5px] font-bold text-primary-700">
                {result.savedPct > 0 ? `${result.savedPct}% smaller` : 'This PDF is already well compressed — try the Strong level.'}
              </p>
            )}
          </div>
        )}
      </Modal>

      {/* Page preview modal */}
      <Modal
        open={Boolean(previewItem)}
        onClose={() => { setPreviewItem(null); setPreviewPages([]); }}
        title={previewItem ? `${previewItem.name} · ${previewItem.pageCount} page${previewItem.pageCount === 1 ? '' : 's'}` : ''}
        size="lg"
      >
        {previewBusy ? (
          <div className="flex flex-col items-center gap-2 py-10 text-ink-400">
            <Spinner size={24} className="text-primary" />
            <span className="text-xs font-semibold">Rendering pages…</span>
          </div>
        ) : (
          <>
            <div className="grid grid-cols-2 gap-3 sm:grid-cols-3">
              {previewPages.map((p) => (
                <div key={p.n} className="relative overflow-hidden rounded-xl border border-ink-100 bg-white shadow-soft">
                  <img src={p.dataUrl} alt={`Page ${p.n}`} className="block w-full" />
                  <span className="absolute left-1.5 top-1.5 rounded-md bg-ink/70 px-1.5 py-0.5 text-[10px] font-bold text-white">{p.n}</span>
                </div>
              ))}
            </div>
            {previewItem && previewItem.pageCount > previewPages.length && previewPages.length > 0 && (
              <p className="mt-3 text-center text-[12px] text-ink-400">Showing the first {previewPages.length} of {previewItem.pageCount} pages</p>
            )}
          </>
        )}
      </Modal>

      {/* Busy overlay */}
      {(busyMsg || loading) && (
        <div className="fixed inset-0 z-[80] flex items-center justify-center bg-ink/40 px-6 backdrop-blur-[2px]" role="alert" aria-live="assertive" data-testid="pdf-busy-overlay">
          <div className="w-full max-w-xs rounded-2xl bg-white p-5 text-center shadow-lift">
            <Spinner size={26} className="mx-auto text-primary" />
            <p className="mt-3 text-sm font-bold text-ink">{busyMsg || 'Working…'}</p>
            <ProgressBar value={progress} className="mt-3" />
            <p className="mt-2 text-[11px] text-ink-400">Processing on your device — nothing is uploaded.</p>
          </div>
        </div>
      )}

      {/* Hidden inputs */}
      <input ref={fileInputRef} type="file" accept="application/pdf,.pdf" multiple className="hidden" onChange={(e) => { addFiles(e.target.files); e.target.value = ''; }} data-testid="pdf-file-input" />
      <input ref={imageInputRef} type="file" accept="image/*" multiple className="hidden" onChange={(e) => { addFiles(e.target.files); e.target.value = ''; }} />
    </div>
  );
}

function SegmentedToggleIcon({ mode }) {
  return mode === 'merge' ? <Minimize2 size={15} /> : <Combine size={15} />;
}

/* ------------------------------------------------------------------ */
/* Sortable file row                                                    */
/* ------------------------------------------------------------------ */
function SortableFileRow({ item, index, mode, compressing, disabled, onToggle, onRemove, onPreview, onCompress }) {
  const { attributes, listeners, setNodeRef, transform, transition, isDragging } = useSortable({ id: item.id, disabled });
  const style = { transform: CSS.Transform.toString(transform), transition };
  const isPdf = item.type === 'pdf';
  return (
    <li
      ref={setNodeRef}
      style={style}
      className={cn(
        'card flex items-center gap-2.5 p-2.5 transition-all sm:gap-3 sm:p-3',
        !item.enabled && 'opacity-55',
        isDragging && 'relative z-50 shadow-lift ring-2 ring-primary/40',
      )}
      data-testid="pdf-item"
    >
      {mode === 'merge' && (
        <button
          type="button"
          {...attributes}
          {...listeners}
          className="flex h-9 w-6 shrink-0 cursor-grab touch-none items-center justify-center rounded-md text-ink-300 hover:bg-ink-50 hover:text-ink-500 active:cursor-grabbing"
          aria-label={`Reorder ${item.name}`}
        >
          <GripVertical size={17} />
        </button>
      )}
      {mode === 'merge' && (
        <button
          type="button"
          role="checkbox"
          aria-checked={item.enabled}
          onClick={onToggle}
          disabled={disabled}
          className={cn(
            'flex h-5 w-5 shrink-0 items-center justify-center rounded-md border-2 transition-colors',
            item.enabled ? 'border-primary bg-primary text-white' : 'border-ink-200 bg-white',
          )}
          aria-label={item.enabled ? `Exclude ${item.name}` : `Include ${item.name}`}
        >
          {item.enabled && <Check size={13} strokeWidth={3.2} />}
        </button>
      )}

      <button
        type="button"
        onClick={isPdf ? onPreview : undefined}
        className={cn('relative h-[62px] w-[48px] shrink-0 overflow-hidden rounded-lg border border-ink-100 bg-ink-50', isPdf && 'cursor-zoom-in')}
        title={isPdf ? 'Preview pages' : item.name}
        aria-label={isPdf ? `Preview ${item.name}` : item.name}
      >
        {item.thumb ? (
          <img src={item.thumb} alt="" className="h-full w-full object-cover" draggable="false" />
        ) : (
          <span className="flex h-full w-full items-center justify-center text-ink-300">{isPdf ? <FileText size={20} /> : <ImagePlus size={20} />}</span>
        )}
        <span className="absolute left-0.5 top-0.5 rounded bg-ink/75 px-1 py-0.5 text-[9px] font-bold leading-none text-white">{mode === 'merge' ? index + 1 : isPdf ? 'PDF' : 'IMG'}</span>
      </button>

      <div className="min-w-0 flex-1">
        <p className="truncate text-[13.5px] font-bold text-ink" title={item.name}>{item.name}</p>
        <p className="mt-0.5 flex flex-wrap items-center gap-x-2 gap-y-0.5 text-[11.5px] text-ink-500">
          <span className={cn('chip', isPdf ? 'bg-rose-50 text-rose-600' : 'bg-violet-50 text-violet-600')}>{isPdf ? 'PDF' : 'Image'}</span>
          <span>{item.pageCount} page{item.pageCount === 1 ? '' : 's'}</span>
          <span className="text-ink-300">·</span>
          <span>{formatBytes(item.size)}</span>
        </p>
      </div>

      <div className="flex shrink-0 items-center gap-1">
        {mode === 'compress' && isPdf && (
          <button
            type="button"
            className="inline-flex h-9 items-center gap-1.5 rounded-xl bg-primary-50 px-3 text-[12px] font-bold text-primary-700 hover:bg-primary-100 disabled:opacity-60"
            onClick={onCompress}
            disabled={disabled}
            data-testid="pdf-compress-btn"
          >
            {compressing ? <Spinner size={14} /> : <Minimize2 size={14} />}
            <span className="hidden sm:inline">{compressing ? 'Compressing…' : 'Compress'}</span>
          </button>
        )}
        {isPdf && mode === 'merge' && (
          <button type="button" className="icon-btn h-9 w-9" onClick={onPreview} title="Preview pages" aria-label={`Preview ${item.name}`}>
            <Layers size={16} />
          </button>
        )}
        <button type="button" className="icon-btn h-9 w-9 text-ink-400 hover:bg-rose-50 hover:text-rose-600" onClick={onRemove} disabled={disabled} title="Remove" aria-label={`Remove ${item.name}`}>
          <Trash2 size={16} />
        </button>
      </div>
    </li>
  );
}

/* ------------------------------------------------------------------ */
/* Helpers                                                              */
/* ------------------------------------------------------------------ */
function fileToDataUrl(file) {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(String(reader.result));
    reader.onerror = () => reject(new Error('Could not read image.'));
    reader.readAsDataURL(file);
  });
}

async function readImageFile(file) {
  const dataUrl = await fileToDataUrl(file);
  const img = await new Promise((resolve, reject) => {
    const el = new Image();
    el.onload = () => resolve(el);
    el.onerror = () => reject(new Error('Unsupported or damaged image.'));
    el.src = dataUrl;
  });
  // Thumbnail (max 240px)
  const scale = Math.min(1, 240 / Math.max(img.naturalWidth, img.naturalHeight));
  const w = Math.max(1, Math.round(img.naturalWidth * scale));
  const h = Math.max(1, Math.round(img.naturalHeight * scale));
  const c = document.createElement('canvas');
  c.width = w;
  c.height = h;
  const ctx = c.getContext('2d');
  ctx.fillStyle = '#fff';
  ctx.fillRect(0, 0, w, h);
  ctx.drawImage(img, 0, 0, w, h);
  return { thumb: c.toDataURL('image/jpeg', 0.75), width: img.naturalWidth, height: img.naturalHeight };
}
