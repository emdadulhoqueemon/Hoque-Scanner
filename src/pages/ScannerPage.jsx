import ScanStudio from '../components/ScanStudio.jsx';
import ExportCenter from '../components/ExportCenter.jsx';
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import {
  ArrowLeft,
  Check,
  ChevronLeft,
  ChevronRight,
  Download,
  Share2,
  FileUp,
  Crop,
  SlidersHorizontal,
  Layers,
  Plus,
  Trash2,
  Copy,
  RotateCw,
  RotateCcw,
  GripVertical,
  CheckCheck,
  Sparkles,
  LoaderCircle,
  ImagePlus,
  AlertTriangle,
  Save,
  FileText,
  Crop as CropIcon,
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
import { useCloud } from '../store/CloudSyncProvider.jsx';
import { getDocMeta } from '../lib/db.js';
import { hydrateCloudPage } from '../lib/cloudCodec.js';
import { useImportQueue } from '../store/ImportContext.jsx';
import CropStage from '../components/CropStage.jsx';
import FilterPanel from '../components/FilterPanel.jsx';
import { Modal, ConfirmDialog, Spinner, Segmented, ProgressBar, EmptyState } from '../components/ui.jsx';
import { ingestImageFiles } from '../lib/ingest.js';
import { renderPageRecipe, renderFilterThumbs, getSourceInfo, cornersKey, adjustKey } from '../lib/renderer.js';
import { detectDocumentCorners } from '../lib/engine.js';
import { FINAL_LONG_EDGE, buildScanDocMeta, buildScanAssets, renderPage } from '../lib/docActions.js';
import { exportDocumentPDF } from '../lib/pdf.js';
import { PAGE_SIZES, MARGIN_OPTIONS, QUALITY_OPTIONS, DEFAULT_PDF_OPTIONS, MAX_BATCH_FILES, defaultDocTitle, FILTERS } from '../lib/constants.js';
import { cn, uid, sanitizeFilename, downloadBlob } from '../lib/utils.js';

const PREVIEW_EDGE = 1200;

export default function ScannerPage() {
  const navigate = useNavigate();
  const { saveDoc, saveAssets, loadAssets, toast } = useApp();
  const { settings } = useCloud();
  const { consumeImport } = useImportQueue();

  const [pages, setPages] = useState([]);
  const [activeId, setActiveId] = useState(null);
  const [tool, setTool] = useState('crop'); // 'crop' | 'filter'
  const [loading, setLoading] = useState(true);
  const [busyMsg, setBusyMsg] = useState('');
  const [progress, setProgress] = useState(null); // {done,total}
  const [preview, setPreview] = useState(null); // {dataUrl,width,height,key}
  const [thumbs, setThumbs] = useState({});
  const [thumbsLoading, setThumbsLoading] = useState(false);
  const [docId, setDocId] = useState(null);
  const [title, setTitle] = useState('');
  const [editingTitle, setEditingTitle] = useState(false);
  const [createdAt, setCreatedAt] = useState(null);
  const [saving, setSaving] = useState(false);
  const [saved, setSaved] = useState(true);
  const [dirty, setDirty] = useState(false);
  const [exportOpen, setExportOpen] = useState(false);
  const [multiOpen, setMultiOpen] = useState(false);
  const [shareMode, setShareMode] = useState(false);
  const [initialExportFormat, setInitialExportFormat] = useState('pdf');
  const [filterScope, setFilterScope] = useState('current');
  const [pdfOpts, setPdfOpts] = useState({ ...DEFAULT_PDF_OPTIONS });
  const [exporting, setExporting] = useState(false);
  const [exportProgress, setExportProgress] = useState(0);
  const [pendingNav, setPendingNav] = useState(null);
  const [showPages, setShowPages] = useState(false);
  const [comparing, setComparing] = useState(false);
  const [cameraReview, setCameraReview] = useState(false);
  const [studio, setStudio] = useState(true);
  const [applyAllBusy, setApplyAllBusy] = useState(false);

  const fileInputRef = useRef(null);
  const cameraInputRef = useRef(null);
  const previewReq = useRef(0);
  const pagesRef = useRef(pages);
  pagesRef.current = pages;
  const activeIdRef = useRef(activeId);
  activeIdRef.current = activeId;
  const initPromise = useRef(null);

  const activePage = useMemo(() => pages.find((p) => p.id === activeId) || null, [pages, activeId]);

  /* ------------------------------------------------------------ */
  /* Initial load: imported files or ?doc=id                       */
  /* ------------------------------------------------------------ */
  // The load runs once and lives in a ref-held promise so React StrictMode's
  // double effect invocation (mount → cleanup → mount) cannot cancel it.
  useEffect(() => {
    if (!initPromise.current) {
      initPromise.current = (async () => {
        try {
          const hashQuery = window.location.hash.split('?')[1] || '';
          const params = new URLSearchParams(hashQuery);
          const docParam = params.get('doc');
          const queued = consumeImport();

          if (queued?.files?.length) {
            const { pages: newPages, errors } = await ingestImageFiles(
              queued.files.slice(0, MAX_BATCH_FILES),
              { filter: queued.filter || settings.defaultFilter || 'enhance', autoDetect: queued.autoDetect !== false },
              (done, total) => setBusyMsg(`Reading image ${done} of ${total}…`),
            );
            if (errors.length) toast(errors[0] + (errors.length > 1 ? ` (+${errors.length - 1} more)` : ''), { tone: 'error', duration: 5000 });
            if (newPages.length) {
              if (queued.cameraCorners && queued.autoDetect !== false) {
                for (let i = 0; i < newPages.length; i++) {
                  const p = newPages[i];
                  if (!p.autoDetected && queued.cameraCorners[i]) { p.corners = queued.cameraCorners[i]; p.autoDetected = true; }
                  if (p.autoDetected) {
                    const rendered = await renderPageRecipe(p, { maxEdge: PREVIEW_EDGE, quality: 0.9 });
                    p.preview = rendered.dataUrl;
                  }
                }
                if (newPages.some(p => !p.autoDetected)) toast('Page edges were not clear. Adjust the crop manually before saving.', { tone: 'default', duration: 6000 });
              }
              if (queued.cameraCorners) { setTool('filter'); setCameraReview(true); }
              if (queued.exportFormat === 'docx') { setInitialExportFormat('docx'); setShareMode(false); setMultiOpen(true); }
              setPages(newPages);
              setActiveId(newPages[0].id);
              setTitle(queued.title || defaultDocTitle('scan').replace(/^Scan /, 'Hoque Scanner '));
              setCreatedAt(Date.now());
              setDirty(true);
              setSaved(false);
            }
          } else if (docParam) {
            const [assets, meta] = await Promise.all([loadAssets(docParam), getDocMeta(docParam)]);
            if (assets?.pages?.length) {
              // Start from saved outputs; every page keeps its recipe so it can
              // be re-cropped or re-filtered non-destructively.
              // Cloud-originated pages have no original photo — hydrate them
              // from their processed output so crop/filter/preview work.
              setPages(assets.pages.map((p) => hydrateCloudPage({ ...p, preview: p.output || null })));
              setActiveId(assets.pages[0].id);
              setDocId(docParam);
              setTitle(meta?.title || '');
              setCreatedAt(meta?.createdAt || Date.now());
              setPdfOpts({ ...DEFAULT_PDF_OPTIONS, ...(meta?.pdfOptions || {}) });
              setDirty(false);
              setSaved(true);
            } else {
              toast('This document could not be found on this device.', { tone: 'error' });
            }
          }
        } catch (err) {
          toast(err?.message || 'Could not open the editor.', { tone: 'error' });
        } finally {
          setBusyMsg('');
          setLoading(false);
        }
      })();
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  /* ------------------------------------------------------------ */
  /* Live preview for the active page (debounced while dragging)  */
  /* ------------------------------------------------------------ */
  const previewKey = activePage
    ? [activePage.source.length, activePage.source.slice(-40), cornersKey(activePage.corners), activePage.rotation, activePage.filter, adjustKey(activePage.adjust)].join('|')
    : '';

  useEffect(() => {
    if (!activePage) {
      setPreview(null);
      return undefined;
    }
    const req = ++previewReq.current;
    const pageId = activePage.id;
    let timer = null;
    // Debounce the expensive render while the user is dragging handles/sliders.
    const delay = tool === 'crop' ? 180 : 90;
    timer = setTimeout(async () => {
      try {
        const res = await renderPageRecipe(activePage, { maxEdge: PREVIEW_EDGE, quality: 0.86 });
        if (previewReq.current !== req) return;
        setPreview({ dataUrl: res.dataUrl, width: res.width, height: res.height, key: res.key, pageId });
        // Keep the rail thumbnail in sync with the processed look (not persisted).
        setPages((list) => list.map((p) => (p.id === pageId && p.preview !== res.dataUrl ? { ...p, preview: res.dataUrl } : p)));
      } catch (err) {
        if (previewReq.current === req) toast(err?.message || 'Could not render the page.', { tone: 'error' });
      }
    }, delay);
    return () => clearTimeout(timer);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [previewKey, tool, activePage?.id]);

  /* ------------------------------------------------------------ */
  /* Filter thumbnails for the active page                         */
  /* ------------------------------------------------------------ */
  useEffect(() => {
    if (!activePage) return undefined;
    let cancelled = false;
    setThumbsLoading(true);
    const t = setTimeout(async () => {
      try {
        const src = await renderFilterThumbs(activePage, { idCard: false });
        if (!cancelled) setThumbs(src);
      } catch {
        /* non critical */
      } finally {
        if (!cancelled) setThumbsLoading(false);
      }
    }, 120);
    return () => {
      cancelled = true;
      clearTimeout(t);
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [activePage?.source, activePage?.id, cornersKey(activePage?.corners), activePage?.rotation]);

  /* ------------------------------------------------------------ */
  /* Page update helpers                                           */
  /* ------------------------------------------------------------ */
  const patchPage = useCallback((id, patch) => {
    // Any edit to a page invalidates its cloud sync markers so the next push
    // re-uploads the changed pixels.
    const touchesContent = ['corners', 'rotation', 'filter', 'adjust', 'output'].some((k) => k in patch);
    setPages((list) => list.map((p) => {
      if (p.id !== id) return p;
      const next = { ...p, ...patch };
      if (touchesContent) {
        delete next.cloudRev;
        delete next.cloudOutRev;
        delete next.cloudHydrated;
      }
      return next;
    }));
    setDirty(true);
  }, []);

  const handleCropChange = useCallback(
    ({ corners, rotation }) => {
      const id = activeIdRef.current;
      if (!id) return;
      patchPage(id, { corners, rotation });
    },
    [patchPage],
  );

  const handleAutoDetect = useCallback(async () => {
    const page = pagesRef.current.find((p) => p.id === activeIdRef.current);
    if (!page) return null;
    const { canvas } = await getSourceInfo(page.source);
    const ctx = canvas.getContext('2d', { willReadFrequently: true });
    const data = ctx.getImageData(0, 0, canvas.width, canvas.height).data;
    const found = detectDocumentCorners(data, canvas.width, canvas.height);
    if (!found) {
      toast('Could not find clear page edges — drag the corners manually.', { tone: 'default' });
      return null;
    }
    return found;
  }, [toast]);

  const handleFilterChange = useCallback(
    (filter) => {
      const id = activeIdRef.current;
      if (!id) return;
      if (filterScope === 'all') {
        setPages(list => list.map(p => { const next = { ...p, filter }; delete next.cloudRev; delete next.cloudOutRev; delete next.cloudHydrated; return next; }));
        setDirty(true);
      } else patchPage(id, { filter });
    },
    [patchPage, filterScope],
  );

  const handleAdjustChange = useCallback(
    (adjust) => {
      const id = activeIdRef.current;
      if (!id) return;
      patchPage(id, { adjust });
    },
    [patchPage],
  );

  /* ------------------------------------------------------------ */
  /* Page management                                               */
  /* ------------------------------------------------------------ */
  const selectPage = (id) => {
    setActiveId(id);
    setPreview((p) => (p && p.pageId === id ? p : null));
  };

  const addFiles = async (fileList) => {
    const files = Array.from(fileList || []).filter((f) => f.type.startsWith('image/'));
    if (!files.length) {
      toast('Choose image files (JPG, PNG, HEIC, WebP).', { tone: 'error' });
      return;
    }
    setBusyMsg('Adding pages…');
    const { pages: added, errors } = await ingestImageFiles(files.slice(0, MAX_BATCH_FILES), { filter: activePage?.filter || settings.defaultFilter || 'enhance' }, (done, total) =>
      setBusyMsg(`Reading image ${done} of ${total}…`),
    );
    setBusyMsg('');
    if (errors.length) toast(errors[0], { tone: 'error' });
    if (added.length) {
      setPages((list) => [...list, ...added]);
      if (!activeIdRef.current) { setActiveId(added[0].id); setTitle(defaultDocTitle('scan').replace(/^Scan /, 'Hoque Scanner ')); }
      setDirty(true);
      toast(`${added.length} page${added.length > 1 ? 's' : ''} added`, { tone: 'success' });
    }
  };

  const deletePage = (id) => {
    setPages((list) => {
      const idx = list.findIndex((p) => p.id === id);
      const next = list.filter((p) => p.id !== id);
      if (id === activeIdRef.current) {
        const fallback = next[Math.min(idx, next.length - 1)];
        setActiveId(fallback ? fallback.id : null);
      }
      return next;
    });
    setDirty(true);
  };

  const duplicatePage = (id) => {
    setPages((list) => {
      const idx = list.findIndex((p) => p.id === id);
      if (idx < 0) return list;
      const copy = { ...list[idx], id: uid('page'), output: null, outW: null, outH: null };
      delete copy.cloudRev;
      delete copy.cloudOutRev;
      delete copy.cloudHydrated;
      const next = [...list.slice(0, idx + 1), copy, ...list.slice(idx + 1)];
      return next;
    });
    setDirty(true);
    toast('Page duplicated');
  };

  const rotatePageImage = async (id, deg) => {
    // Rotate the already-processed output (fast, pixel-exact for 90° steps).
    const page = pagesRef.current.find((p) => p.id === id);
    if (!page) return;
    if (!page.output) {
      // No final output yet: rotate the recipe instead.
      patchPage(id, { rotation: (((page.rotation || 0) + deg) % 360 + 360) % 360 });
      return;
    }
    try {
      const { rotateDataUrl } = await import('../lib/pipeline.js');
      const res = await rotateDataUrl(page.output, deg > 0);
      patchPage(id, { output: res.dataUrl, outW: res.width, outH: res.height });
    } catch {
      toast('Could not rotate this page.', { tone: 'error' });
    }
  };

  const applyFilterToAll = async () => {
    const src = activePage;
    if (!src) return;
    const filter = src.filter;
    const adjust = { ...(src.adjust || { brightness: 0, contrast: 0, sharpness: 0 }) };
    setApplyAllBusy(true);
    setBusyMsg(`Applying “${filter === 'magic' ? 'Crystal Clear' : filter === 'bw' ? 'B&W Document' : filter === 'gray' ? 'Grayscale' : 'Original'}” to ${pagesRef.current.length} pages…`);
    try {
      const next = [...pagesRef.current];
      for (let i = 0; i < next.length; i++) {
        const p = next[i];
        if (p.filter === filter && adjustKey(p.adjust) === adjustKey(adjust)) continue;
        // Changing filter/adjust on a cloud-originated page means re-filtering
        // its output — drop the "already final" marker first.
        const req = { ...p, filter, adjust };
        delete req.cloudHydrated;
        const out = await renderPage(req, { maxEdge: FINAL_LONG_EDGE });
        const edited = { ...p, filter, adjust, output: out.dataUrl, outW: out.width, outH: out.height };
        delete edited.cloudRev;
        delete edited.cloudOutRev;
        delete edited.cloudHydrated;
        next[i] = edited;
        setBusyMsg(`Applying filter · page ${i + 1} of ${next.length}`);
        await new Promise((r) => setTimeout(r, 0));
      }
      setPages(next);
      setDirty(true);
      toast(`Filter applied to all ${next.length} pages`, { tone: 'success' });
    } catch (err) {
      toast(err?.message || 'Could not apply filter to all pages.', { tone: 'error' });
    } finally {
      setApplyAllBusy(false);
      setBusyMsg('');
    }
  };

  /* ------------------------------------------------------------ */
  /* DnD reorder                                                   */
  /* ------------------------------------------------------------ */
  const sensors = useSensors(
    useSensor(PointerSensor, { activationConstraint: { distance: 6 } }),
    useSensor(TouchSensor, { activationConstraint: { delay: 180, tolerance: 6 } }),
    useSensor(KeyboardSensor, { coordinateGetter: sortableKeyboardCoordinates }),
  );

  const onDragEnd = (e) => {
    const { active, over } = e;
    if (!over || active.id === over.id) return;
    setPages((list) => {
      const from = list.findIndex((p) => p.id === active.id);
      const to = list.findIndex((p) => p.id === over.id);
      return arrayMove(list, from, to);
    });
    setDirty(true);
  };

  /* ------------------------------------------------------------ */
  /* Finalize + Save                                               */
  /* ------------------------------------------------------------ */
  const finalizeAllPages = useCallback(
    async (targetPages, onStep) => {
      const out = [];
      for (let i = 0; i < targetPages.length; i++) {
        const p = targetPages[i];
        onStep?.(i + 1, targetPages.length);
        if (!p.source) {
          // Synced page without its original photo: its output is already final.
          out.push({ ...p, preview: null });
          continue;
        }
        const fresh = await renderPage(p, { maxEdge: FINAL_LONG_EDGE });
        out.push({ ...p, output: fresh.dataUrl, outW: fresh.width, outH: fresh.height, preview: null });
        await new Promise((r) => setTimeout(r, 0));
      }
      return out;
    },
    [],
  );

  const saveDocument = useCallback(
    async ({ silent = false } = {}) => {
      if (!pagesRef.current.length) return null;
      if (saving) return null;
      setSaving(true);
      try {
        const id = docId || uid('doc');
        const finalPages = await finalizeAllPages(pagesRef.current, (done, total) => setBusyMsg(`Optimising page ${done} of ${total}…`));
        const metaBase = await buildScanDocMeta({
          id,
          title: title?.trim() || defaultDocTitle('scan'),
          pages: finalPages,
          pdfOptions: pdfOpts,
          createdAt: createdAt || undefined,
        });
        await saveDoc(metaBase);
        await saveAssets(id, buildScanAssets(finalPages));
        setPages(finalPages);
        setDocId(id);
        setCreatedAt(metaBase.createdAt);
        setSaved(true);
        setDirty(false);
        if (!title) setTitle(metaBase.title);
        if (!silent) toast('Document saved to this device', { tone: 'success' });
        return { id, meta: metaBase, pages: finalPages };
      } catch (err) {
        toast(err?.message || 'Could not save the document.', { tone: 'error', duration: 5000 });
        return null;
      } finally {
        setSaving(false);
        setBusyMsg('');
      }
    },
    [docId, title, pdfOpts, createdAt, saving, saveDoc, saveAssets, toast, finalizeAllPages],
  );

  /* ------------------------------------------------------------ */
  /* Export PDF                                                    */
  /* ------------------------------------------------------------ */
  const doExport = async () => {
    if (exporting) return;
    setExporting(true);
    setExportProgress(0);
    try {
      // Make sure every page has an up-to-date final render.
      const finalPages = await finalizeAllPages(pagesRef.current, (done, total) => {
        setBusyMsg(`Preparing page ${done} of ${total}…`);
        setExportProgress((done / (total + 1)) * 100);
      });
      setBusyMsg('');
      const { blob, pageCount } = await exportDocumentPDF({
        pages: finalPages.map((p) => ({ dataUrl: p.output })),
        pageSize: pdfOpts.pageSize,
        orientation: pdfOpts.orientation,
        margin: pdfOpts.margin,
        quality: pdfOpts.quality,
        onProgress: (done, total) => setExportProgress(50 + (done / total) * 50),
      });
      downloadBlob(blob, `${sanitizeFilename(title?.trim() || defaultDocTitle('scan'), 'Scan')}.pdf`);
      setPages(finalPages);
      // Save quietly so the library and PDF settings stay in sync.
      const id = docId || uid('doc');
      const meta = await buildScanDocMeta({
        id,
        title: title?.trim() || defaultDocTitle('scan'),
        pages: finalPages,
        pdfOptions: pdfOpts,
        createdAt: createdAt || undefined,
      });
      await saveDoc(meta);
      await saveAssets(id, buildScanAssets(finalPages));
      setDocId(id);
      setSaved(true);
      setDirty(false);
      setExportOpen(false);
      toast(`PDF ready — ${pageCount} page${pageCount > 1 ? 's' : ''}, zero watermarks`, { tone: 'success' });
    } catch (err) {
      toast(err?.message || 'Could not export the PDF.', { tone: 'error', duration: 5000 });
    } finally {
      setExporting(false);
      setBusyMsg('');
    }
  };

  const requestExport = () => {
    if (!pagesRef.current.length) return;
    setExportOpen(true);
  };

  /* ------------------------------------------------------------ */
  /* Guarded navigation                                            */
  /* ------------------------------------------------------------ */
  const leave = useCallback(
    async (to) => {
      if (dirty && pagesRef.current.length) {
        setPendingNav(to);
        return;
      }
      navigate(to ?? '/');
    },
    [dirty, navigate],
  );

  const saveAndLeave = async () => {
    const target = pendingNav || '/';
    setPendingNav(null);
    const res = await saveDocument({ silent: true });
    if (res) navigate(target);
  };

  const discardAndLeave = () => {
    const target = pendingNav || '/';
    setPendingNav(null);
    setDirty(false);
    navigate(target);
  };

  const openCameraForEditor = (retake = false) => {
    const targetId = activeIdRef.current;
    window.dispatchEvent(new CustomEvent('open-live-camera', { detail: { retake, onComplete: async (files, opts) => {
      setBusyMsg(retake ? 'Preparing replacement…' : 'Adding pages…');
      try {
        const current = pagesRef.current.find(p => p.id === targetId);
        const { pages: incoming, errors } = await ingestImageFiles((retake ? files.slice(0, 1) : files).slice(0, MAX_BATCH_FILES), { filter: current?.filter || 'enhance', autoDetect: opts.autoDetect !== false });
        if (errors.length) toast(errors[0], { tone: 'error' });
        if (!incoming.length) return;
        for (let i = 0; i < incoming.length; i++) {
          const p = incoming[i];
          if (!p.autoDetected && opts.cameraCorners?.[i]) { p.corners = opts.cameraCorners[i]; p.autoDetected = true; }
          if (opts.autoDetect !== false && p.autoDetected) {
            const rendered = await renderPageRecipe(p, { maxEdge: PREVIEW_EDGE, quality: 0.9 });
            p.preview = rendered.dataUrl;
          }
        }
        if (opts.autoDetect !== false && incoming.some(p => !p.autoDetected)) toast('Page edges were not clear. Adjust the crop manually.', { tone: 'default' });
        if (retake) {
          setPages(list => list.map(p => p.id === targetId ? { ...incoming[0], id: targetId } : p));
          setActiveId(targetId);
        } else {
          setPages(list => [...list, ...incoming]); setActiveId(incoming[0].id);
        }
        setDirty(true); setSaved(false);
      } catch (err) { toast(err?.message || 'Could not add the page.', { tone: 'error' }); }
      finally { setBusyMsg(''); }
    } } }));
  };

  /* ------------------------------------------------------------ */
  /* Render                                                        */
  /* ------------------------------------------------------------ */
  const pageCount = pages.length;
  const activeIndex = pages.findIndex((p) => p.id === activeId);
  const previewFresh = preview && preview.pageId === activeId;

  if (loading) {
    return (
      <div className="flex h-dvh flex-col items-center justify-center gap-3 text-ink-500">
        <Spinner size={28} className="text-primary" />
        <p className="text-sm font-semibold">{busyMsg || 'Preparing the scanner…'}</p>
      </div>
    );
  }

  if (pageCount === 0) {
    return (
      <div className="mx-auto flex min-h-dvh w-full max-w-xl flex-col px-4 pb-10 pt-4 sm:pt-8">
        <div className="mb-6 flex items-center gap-2">
          <button type="button" className="icon-btn -ml-1" onClick={() => navigate('/')} aria-label="Back to Home">
            <ArrowLeft size={21} />
          </button>
          <h1 className="text-[20px] font-semibold tracking-tight text-ink">New Scan</h1>
        </div>
        <div
          onDragOver={(e) => e.preventDefault()}
          onDrop={(e) => {
            e.preventDefault();
            addFiles(e.dataTransfer.files);
          }}
          className="card flex flex-col items-center px-6 py-10 text-center"
        >
          <div className="mb-4 flex h-16 w-16 items-center justify-center rounded-2xl bg-primary-50 text-primary">
            <FileUp size={30} />
          </div>
          <h2 className="text-[18px] font-semibold text-ink">Add pages to scan</h2>
          <p className="mt-1.5 max-w-sm text-sm leading-relaxed text-ink-500">
            Drop photos here or choose files. We’ll auto-detect the page edges, straighten the perspective and clean up shadows — all on this device.
          </p>
          <div className="mt-6 flex w-full flex-col gap-2.5 sm:flex-row sm:justify-center">
            <button type="button" className="btn-primary h-12 rounded-2xl text-[15px]" onClick={() => fileInputRef.current?.click()}>
              <ImagePlus size={19} /> Choose images
            </button>
            <button type="button" className="btn-white h-12 rounded-2xl text-[15px]" onClick={() => cameraInputRef.current?.click()}>
              <Plus size={19} /> Take a photo
            </button>
          </div>
          <p className="mt-4 text-[11.5px] text-ink-400">JPG · PNG · WebP · HEIC · up to {MAX_BATCH_FILES} images at once</p>
        </div>
        <input ref={fileInputRef} type="file" accept="image/*" multiple className="hidden" onChange={(e) => { addFiles(e.target.files); e.target.value = ''; }} data-testid="scan-file-input" />
        <input ref={cameraInputRef} type="file" accept="image/*" capture="environment" className="hidden" onChange={(e) => { addFiles(e.target.files); e.target.value = ''; }} />
      </div>
    );
  }

  return (
    <div className="flex min-h-dvh w-full max-w-full flex-col overflow-x-hidden bg-[#F2F6F5]">
      {studio && activePage && <ScanStudio page={activePage} pages={pages} index={activeIndex} title={title || defaultDocTitle('scan').replace(/^Scan /, 'Hoque Scanner ')} setTitle={value => { setTitle(value); setDirty(true); }} preview={previewFresh ? preview.dataUrl : activePage.preview} thumbs={thumbs} scope={filterScope} setScope={setFilterScope} onFilter={handleFilterChange} onSelect={selectPage} onBack={() => leave('/')} onAdd={() => openCameraForEditor(false)} onRetake={() => openCameraForEditor(true)} onRotate={deg => patchPage(activeId, { rotation: (((activePage.rotation || 0) + deg) % 360 + 360) % 360 })} onCropChange={handleCropChange} onDetect={handleAutoDetect} onSave={async () => { const result = dirty || !docId ? await saveDocument() : { id: docId }; if (result?.id) navigate(`/doc/${encodeURIComponent(result.id)}`); }} onAdvanced={() => setStudio(false)} busy={saving || !!busyMsg} />}
      {/* ---------- Top bar ---------- */}
      <header className="safe-top sticky top-0 z-30 border-b border-ink-100 bg-white/95 backdrop-blur">
        <div className="mx-auto flex h-14 min-w-0 w-full max-w-6xl items-center gap-1.5 px-2.5 sm:px-4">
          <button type="button" className="icon-btn h-12 w-12" onClick={() => leave('/')} aria-label="Back" data-testid="scan-back">
            <ArrowLeft size={21} />
          </button>

          <div className="min-w-0 max-w-full flex-1">
            {editingTitle ? (
              <input
                autoFocus
                value={title}
                onChange={(e) => setTitle(e.target.value)}
                onBlur={() => { setEditingTitle(false); setDirty(true); }}
                onKeyDown={(e) => { if (e.key === 'Enter') { setEditingTitle(false); setDirty(true); } }}
                className="w-full rounded-lg border border-primary bg-white px-2 py-1 text-[15px] font-bold text-ink outline-none ring-4 ring-primary/15"
                maxLength={80}
                aria-label="Document title"
                data-testid="title-input"
              />
            ) : (
              <button type="button" onClick={() => setEditingTitle(true)} className="flex max-w-full items-center gap-1.5 rounded-lg px-1.5 py-1 text-left hover:bg-ink-50" title="Tap to rename">
                <span className="truncate text-[15px] font-semibold tracking-tight text-ink" data-testid="doc-title">{title || defaultDocTitle('scan')}</span>
                <span className="shrink-0 rounded-md bg-ink-100 px-1.5 py-0.5 text-[10px] font-bold text-ink-500">
                  {pageCount} page{pageCount > 1 ? 's' : ''}
                </span>
              </button>
            )}
          </div>

          <button
            type="button"
            onClick={() => setShowPages(true)}
            className="btn-ghost min-h-[48px] px-2 py-2 text-sm md:hidden"
            aria-label="Edit pages"
            data-testid="pages-drawer-btn"
          >
            <Layers size={17} />
            <span>{pageCount}</span>
          </button>
          <button type="button" className="btn-white px-2 py-2 text-xs" onClick={() => setStudio(true)}>Studio</button>
          <button type="button" className="btn-white hidden px-3 py-2 text-[12.5px] sm:inline-flex" onClick={() => fileInputRef.current?.click()} disabled={!!busyMsg}>
            <Plus size={15} /> Add
          </button>
          <button type="button" className="btn-white min-h-[48px] shrink-0 px-2.5 py-2 text-sm sm:px-3" onClick={() => { setInitialExportFormat('pdf'); setShareMode(true); setMultiOpen(true); }} disabled={!!busyMsg || exporting} aria-label="Share"><Share2 size={16} /><span className="hidden sm:inline">Share</span></button>
          <button type="button" className="btn-primary min-h-[48px] shrink-0 px-2.5 py-2 text-sm sm:px-3" onClick={() => { setInitialExportFormat('pdf'); setShareMode(false); setMultiOpen(true); }} disabled={!!busyMsg || exporting} aria-label="Save to Device"><Save size={16} /><span className="hidden sm:inline">Save to Device</span></button>
          <button
            type="button"
            className="btn-white min-h-[48px] shrink-0 px-2.5 py-2 text-sm sm:px-3.5"
            aria-label="Export PDF"
            onClick={requestExport}
            disabled={!!busyMsg || exporting}
            data-testid="export-btn"
          >
            <Download size={16} /> <span className="hidden lg:inline">Export PDF</span>
          </button>
        </div>
        {(busyMsg || saving || exporting) && (
          <div className="absolute inset-x-0 -bottom-px h-0.5 overflow-hidden bg-primary-100">
            <div className="h-full w-1/3 animate-[shimmer_1.2s_linear_infinite] bg-primary" style={{ animationName: 'slide', animation: 'shimmer 1.2s linear infinite', backgroundImage: 'linear-gradient(90deg, transparent, #19B596, transparent)', backgroundSize: '200px 100%' }} />
          </div>
        )}
      </header>

      {/* ---------- Body ---------- */}
      <div className="mx-auto flex min-w-0 w-full max-w-full flex-1 flex-col gap-4 md:max-w-6xl px-4 pb-[calc(11rem+env(safe-area-inset-bottom,0px))] pt-4 sm:px-4 md:flex-row md:items-start md:gap-6 md:pb-[calc(9rem+env(safe-area-inset-bottom,0px))] md:pt-5 lg:px-6">
        {/* Pages rail (desktop) */}
        <aside className="hidden w-[172px] shrink-0 flex-col gap-2 md:flex">
          <div className="flex items-center justify-between px-1">
            <span className="section-title">Pages</span>
            <span className="text-[11px] font-bold text-ink-400">{pageCount}</span>
          </div>
          <SortablePageList pages={pages} activeId={activeId} sensors={sensors} onDragEnd={onDragEnd} onSelect={selectPage} onDelete={deletePage} onDuplicate={duplicatePage} onRotate={rotatePageImage} variant="rail" />
          <button type="button" className="btn-white w-full py-2 text-[12px]" onClick={() => fileInputRef.current?.click()} disabled={!!busyMsg}>
            <Plus size={15} /> Add page
          </button>
        </aside>

        {/* Main workspace */}
        <section className="min-w-0 max-w-full flex-1">
          {/* Tool tabs */}
          <div className="mb-3 flex items-center justify-between gap-2">
            <Segmented
              ariaLabel="Editing tool"
              value={tool}
              onChange={setTool}
              options={[
                { id: 'crop', label: 'Crop & rotate', icon: <CropIcon size={15} /> },
                { id: 'filter', label: 'Filter & fine-tune', icon: <SlidersHorizontal size={15} /> },
              ]}
            />
            {activeIndex >= 0 && (
              <span className="hidden text-[12px] font-semibold text-ink-400 sm:inline">
                Page {activeIndex + 1} of {pageCount}
              </span>
            )}
          </div>

          {!studio && tool === 'crop' && activePage && (
            <div className="card p-3 sm:p-5">
              <CropStage page={activePage} onChange={handleCropChange} onAutoDetect={handleAutoDetect} />
            </div>
          )}

          {tool === 'filter' && activePage && (
            <div className="grid min-w-0 w-full max-w-full grid-cols-[minmax(0,1fr)] gap-4 lg:grid-cols-[minmax(0,1fr)_300px]">
              {/* Preview */}
              <div className="card relative flex min-w-0 w-full max-w-full items-center justify-center overflow-hidden bg-ink-50/60 p-3 sm:p-5" style={{ minHeight: 260 }}>
                {previewFresh ? (
                  <img
                    src={comparing ? activePage.source : preview.dataUrl}
                    alt={`Preview of page ${activeIndex + 1}`}
                    className="max-h-[46dvh] w-full max-w-full rounded-lg bg-white object-contain shadow-lift"
                    data-testid="filter-preview"
                    draggable="false"
                  />
                ) : (
                  <div className="flex flex-col items-center gap-2 py-16 text-ink-400">
                    <Spinner size={24} className="text-primary" />
                    <span className="text-xs font-semibold">Rendering preview…</span>
                  </div>
                )}
                {previewFresh && <button type="button" className="absolute right-3 top-3 rounded-full bg-white/90 px-3 py-2 text-xs font-bold text-ink shadow-soft" onPointerDown={() => setComparing(true)} onPointerUp={() => setComparing(false)} onPointerCancel={() => setComparing(false)} onPointerLeave={() => setComparing(false)} onContextMenu={e => e.preventDefault()}>Hold to compare original</button>}
                {previewFresh && (
                  <span className="pointer-events-none absolute left-3 top-3 rounded-full bg-white/90 px-2.5 py-1 text-[10.5px] font-bold uppercase tracking-wide text-ink-500 shadow-soft">
                    {FILTERS.find(f => f.id === activePage.filter)?.label || 'Original'}
                  </span>
                )}
              </div>

              {/* Controls */}
              <div className="card flex min-w-0 w-full max-w-full flex-col gap-4 p-4">
                <label className="flex items-center justify-between gap-3 text-sm font-semibold">Apply filter to <select className="input w-auto" value={filterScope} onChange={e => setFilterScope(e.target.value)}><option value="current">Current page</option><option value="all">All pages</option></select></label>
                <FilterPanel
                  filter={activePage.filter}
                  onFilterChange={handleFilterChange}
                  adjust={activePage.adjust || { brightness: 0, contrast: 0, sharpness: 0 }}
                  onAdjustChange={handleAdjustChange}
                  thumbs={thumbs}
                  thumbsLoading={thumbsLoading}
                />
                <button
                  type="button"
                  className="btn-soft min-h-[48px] w-full text-sm"
                  onClick={applyFilterToAll}
                  disabled={applyAllBusy || pageCount < 2 || !!busyMsg}
                  title={pageCount < 2 ? 'Add more pages to use this' : 'Apply this filter and fine-tuning to every page'}
                  data-testid="apply-all-btn"
                >
                  {applyAllBusy ? <Spinner size={15} /> : <CheckCheck size={16} />} Apply to all {pageCount} pages
                </button>
              </div>
            </div>
          )}

          {/* Mobile page strip */}
          <div className="mt-4 md:hidden">
            <div className="mb-2 flex items-center justify-between px-1">
              <span className="section-title">Pages</span>
              <button type="button" className="text-[12px] font-bold text-primary-600" onClick={() => setShowPages(true)}>
                Reorder
              </button>
            </div>
            <div className="no-scrollbar flex min-w-0 w-full max-w-full gap-2.5 overflow-x-auto pb-1">
              {pages.map((p, i) => (
                <PageThumb
                  key={p.id}
                  page={p}
                  index={i}
                  active={p.id === activeId}
                  onSelect={() => selectPage(p.id)}
                  variant="strip"
                />
              ))}
              <button
                type="button"
                onClick={() => fileInputRef.current?.click()}
                className="flex h-[86px] w-[64px] shrink-0 flex-col items-center justify-center gap-1 rounded-xl border-2 border-dashed border-ink-200 bg-white/70 text-ink-400 hover:border-primary-300 hover:text-primary"
              >
                <Plus size={18} />
                <span className="text-[10px] font-bold">Add</span>
              </button>
            </div>
          </div>
        </section>
      </div>

      {/* ---------- Bottom action bar ---------- */}
      <div className="fixed inset-x-0 bottom-0 z-30 border-t border-ink-100 bg-white/95 px-4 pt-3 pb-[calc(1.5rem+env(safe-area-inset-bottom,0px))] backdrop-blur md:px-6">
        <div className="mx-auto flex w-full max-w-6xl items-center gap-2">
          <span className="mr-auto hidden items-center gap-1.5 text-[12px] font-medium text-ink-400 md:flex">
            <Sparkles size={14} className="text-primary" /> Enhanced with {activePage?.filter === 'magic' ? 'Crystal Clear' : activePage?.filter === 'bw' ? 'B&W Document' : activePage?.filter === 'gray' ? 'Grayscale' : 'Original'} · rendered at 200 DPI for PDF
          </span>
          <button type="button" className="btn-white min-h-[52px] flex-1 sm:flex-none sm:px-5" onClick={() => saveDocument()} disabled={saving || !!busyMsg || !dirty} data-testid="save-btn">
            {saving ? <Spinner size={16} /> : dirty ? <Save size={17} /> : <Check size={17} className="text-primary" />}
            <span data-testid="save-label">{saving ? 'Saving…' : dirty ? 'Save' : 'Saved'}</span>
          </button>
          {cameraReview && <button type="button" className="btn-soft min-h-[52px]" onClick={async () => { const result = dirty ? await saveDocument() : { id: docId }; if (result?.id) navigate('/files'); }} disabled={saving || !!busyMsg} aria-label="Save and go to Files"><Check size={20} /></button>}
          <button type="button" className="btn-primary min-h-[52px] flex-1 sm:flex-none sm:px-6" onClick={requestExport} disabled={!!busyMsg || exporting} data-testid="export-btn-bottom">
            <FileText size={17} /> Export clean PDF
          </button>
        </div>
      </div>

      {docId && <div className="fixed bottom-[calc(100px+env(safe-area-inset-bottom,0px))] right-4 z-20"><button className="btn-white shadow-card" disabled={dirty} title={dirty ? 'Save changes first' : 'Sign saved scan'} onClick={() => navigate(`/pdf/studio?doc=${encodeURIComponent(docId)}`)}>Sign saved scan</button></div>}
      {/* Hidden file inputs */}
      <input ref={fileInputRef} type="file" accept="image/*" multiple className="hidden" onChange={(e) => { addFiles(e.target.files); e.target.value = ''; }} data-testid="scan-file-input" />
      <input ref={cameraInputRef} type="file" accept="image/*" capture="environment" className="hidden" onChange={(e) => { addFiles(e.target.files); e.target.value = ''; }} />

      {/* ---------- Pages drawer (mobile) ---------- */}
      <Modal open={showPages} onClose={() => setShowPages(false)} title={`Pages (${pageCount})`} size="md">
        <p className="mb-3 text-[12.5px] text-ink-500">Drag the grip to reorder pages. Changes apply to the PDF in this order.</p>
        <SortablePageList
          pages={pages}
          activeId={activeId}
          sensors={sensors}
          onDragEnd={onDragEnd}
          onSelect={(id) => { selectPage(id); setShowPages(false); }}
          onDelete={deletePage}
          onDuplicate={duplicatePage}
          onRotate={rotatePageImage}
          variant="list"
        />
        <button type="button" className="btn-soft mt-3 w-full" onClick={() => { setShowPages(false); fileInputRef.current?.click(); }}>
          <Plus size={16} /> Add more pages
        </button>
      </Modal>

      <ExportCenter open={multiOpen} onClose={() => setMultiOpen(false)} initialShare={shareMode} initialFormat={initialExportFormat} pageCount={pageCount} currentPage={Math.max(0, pages.findIndex(p => p.id === activeId))} getDocument={async () => {
        const finalPages = await finalizeAllPages(pagesRef.current);
        return { doc: { kind: 'scan', title: title?.trim() || defaultDocTitle('scan'), pdfOptions: pdfOpts }, assets: buildScanAssets(finalPages) };
      }} />
      {/* ---------- Export modal ---------- */}
      <ExportDialog
        open={exportOpen}
        onClose={() => { if (!exporting) { setExportOpen(false); setPendingNav(null); } }}
        opts={pdfOpts}
        setOpts={setPdfOpts}
        pageCount={pageCount}
        exporting={exporting}
        progress={exportProgress}
        onExport={doExport}
      />

      {/* ---------- Busy overlay ---------- */}
      {(busyMsg || exporting) && (
        <div className="fixed inset-0 z-[80] flex items-center justify-center bg-ink/40 px-6 backdrop-blur-[2px]" role="alert" aria-live="assertive" data-testid="busy-overlay">
          <div className="w-full max-w-xs rounded-2xl bg-white p-5 text-center shadow-lift">
            <LoaderCircle size={26} className="mx-auto animate-spin text-primary" />
            <p className="mt-3 text-sm font-bold text-ink">{exporting ? 'Building your PDF…' : busyMsg}</p>
            {exporting ? (
              <ProgressBar value={exportProgress} className="mt-3" />
            ) : (
              <p className="mt-1 text-xs text-ink-500">Processing on your device — nothing is uploaded.</p>
            )}
          </div>
        </div>
      )}

      {/* ---------- Unsaved changes dialog ---------- */}
      <ConfirmDialog
        open={Boolean(pendingNav) && !exportOpen}
        title="Save changes before leaving?"
        message="You have unsaved changes in this scan. Save them to Files so you can come back later."
        confirmLabel={saving ? 'Saving…' : 'Save & leave'}
        cancelLabel="Discard"
        busy={saving}
        onConfirm={saveAndLeave}
        onCancel={discardAndLeave}
      />
    </div>
  );
}

/* ------------------------------------------------------------------ */
/* Page thumbnails                                                      */
/* ------------------------------------------------------------------ */
function PageThumb({ page, index, active, onSelect, variant = 'strip', dragHandleProps = null, innerRef = null, style = null, onDelete = null, onDuplicate = null, onRotate = null, isDragging = false }) {
  const src = page.preview || page.output || page.source;
  if (variant === 'strip') {
    return (
      <button
        type="button"
        onClick={onSelect}
        className={cn(
          'relative h-[86px] w-[64px] shrink-0 overflow-hidden rounded-xl border-2 bg-white transition-all',
          active ? 'border-primary shadow-[0_6px_14px_-8px_rgba(25,181,150,0.9)]' : 'border-ink-100 opacity-90',
        )}
        aria-label={`Page ${index + 1}`}
        aria-pressed={active}
      >
        <img src={src} alt="" className="h-full w-full object-cover" draggable="false" />
        <span className="absolute left-1 top-1 flex h-5 min-w-5 items-center justify-center rounded-md bg-ink/75 px-1 text-[10px] font-bold text-white">{index + 1}</span>
      </button>
    );
  }

  // list (drawer) variant
  if (variant === 'list') {
    return (
      <div
        ref={innerRef}
        style={style}
        className={cn(
          'flex items-center gap-2 rounded-xl border-2 bg-white p-1.5 transition-all',
          active ? 'border-primary shadow-[0_6px_14px_-10px_rgba(25,181,150,0.9)]' : 'border-ink-100 hover:border-ink-200',
          isDragging && 'z-50 opacity-90 shadow-lift',
        )}
        data-testid="page-thumb"
      >
        <button
          type="button"
          {...(dragHandleProps || {})}
          className="flex h-10 w-7 shrink-0 cursor-grab touch-none items-center justify-center rounded-md text-ink-300 hover:bg-ink-50 hover:text-ink-500 active:cursor-grabbing"
          aria-label={`Reorder page ${index + 1}`}
        >
          <GripVertical size={17} />
        </button>
        <button type="button" onClick={onSelect} className="relative h-[68px] w-[51px] shrink-0 overflow-hidden rounded-lg bg-ink-50" aria-label={`Select page ${index + 1}`}>
          <img src={src} alt="" className="h-full w-full object-cover" draggable="false" />
          <span className="absolute left-0.5 top-0.5 flex h-4 min-w-4 items-center justify-center rounded bg-ink/75 px-0.5 text-[9px] font-bold text-white">{index + 1}</span>
        </button>
        <div className="min-w-0 max-w-full flex-1">
          <div className="truncate text-[12.5px] font-bold text-ink">Page {index + 1}</div>
          <div className="mt-1 flex items-center gap-1">
            {onRotate && (
              <button type="button" className="rounded-lg bg-ink-50 p-1.5 text-ink-500 hover:bg-ink-100 hover:text-ink" title="Rotate page 90°" onClick={(e) => { e.stopPropagation(); onRotate(page.id, 90); }}>
                <RotateCw size={14} />
              </button>
            )}
            {onDuplicate && (
              <button type="button" className="rounded-lg bg-ink-50 p-1.5 text-ink-500 hover:bg-ink-100 hover:text-ink" title="Duplicate page" onClick={(e) => { e.stopPropagation(); onDuplicate(page.id); }}>
                <Copy size={14} />
              </button>
            )}
            {onDelete && (
              <button type="button" className="rounded-lg bg-ink-50 p-1.5 text-ink-500 hover:bg-rose-50 hover:text-rose-600" title="Delete page" onClick={(e) => { e.stopPropagation(); onDelete(page.id); }}>
                <Trash2 size={14} />
              </button>
            )}
          </div>
        </div>
      </div>
    );
  }

  // rail (desktop) — thumbnail card with overlaid controls
  return (
    <div
      ref={innerRef}
      style={style}
      className={cn(
        'group relative overflow-hidden rounded-xl border-2 bg-white transition-all',
        active ? 'border-primary shadow-[0_6px_14px_-10px_rgba(25,181,150,0.9)]' : 'border-ink-100 hover:border-ink-200',
        isDragging && 'z-50 opacity-90 shadow-lift',
      )}
      data-testid="page-thumb"
    >
      <button type="button" onClick={onSelect} className="relative block w-full bg-ink-50" aria-label={`Select page ${index + 1}`} aria-pressed={active}>
        <img src={src} alt="" className="block aspect-[3/4] w-full object-cover" draggable="false" />
        <span className="absolute left-1 top-1 flex h-5 min-w-5 items-center justify-center rounded-md bg-ink/75 px-1 text-[10px] font-bold text-white">{index + 1}</span>
      </button>
      <div className="flex items-center justify-between gap-0.5 bg-white px-1 py-1">
        <button
          type="button"
          {...(dragHandleProps || {})}
          className="flex h-6 w-5 shrink-0 cursor-grab touch-none items-center justify-center rounded text-ink-300 hover:bg-ink-50 hover:text-ink-500 active:cursor-grabbing"
          aria-label={`Reorder page ${index + 1}`}
          title="Drag to reorder"
        >
          <GripVertical size={14} />
        </button>
        <div className="flex items-center gap-0.5">
          {onRotate && (
            <button type="button" className="rounded p-1 text-ink-400 hover:bg-ink-100 hover:text-ink" title="Rotate page 90°" aria-label={`Rotate page ${index + 1}`} onClick={(e) => { e.stopPropagation(); onRotate(page.id, 90); }}>
              <RotateCw size={13} />
            </button>
          )}
          {onDuplicate && (
            <button type="button" className="rounded p-1 text-ink-400 hover:bg-ink-100 hover:text-ink" title="Duplicate page" aria-label={`Duplicate page ${index + 1}`} onClick={(e) => { e.stopPropagation(); onDuplicate(page.id); }}>
              <Copy size={13} />
            </button>
          )}
          {onDelete && (
            <button type="button" className="rounded p-1 text-ink-400 hover:bg-rose-50 hover:text-rose-600" title="Delete page" aria-label={`Delete page ${index + 1}`} onClick={(e) => { e.stopPropagation(); onDelete(page.id); }}>
              <Trash2 size={13} />
            </button>
          )}
        </div>
      </div>
    </div>
  );
}

function SortablePage({ page, index, active, onSelect, onDelete, onDuplicate, onRotate, variant }) {
  const { attributes, listeners, setNodeRef, transform, transition, isDragging } = useSortable({ id: page.id });
  const style = { transform: CSS.Transform.toString(transform), transition };
  return (
    <div ref={setNodeRef} style={style}>
      <PageThumb
        page={page}
        index={index}
        active={active}
        onSelect={onSelect}
        variant={variant}
        dragHandleProps={{ ...attributes, ...listeners }}
        onDelete={onDelete}
        onDuplicate={onDuplicate}
        onRotate={onRotate}
        isDragging={isDragging}
      />
    </div>
  );
}

function SortablePageList({ pages, activeId, sensors, onDragEnd, onSelect, onDelete, onDuplicate, onRotate, variant = 'rail' }) {
  return (
    <DndContext sensors={sensors} collisionDetection={closestCenter} onDragEnd={onDragEnd}>
      <SortableContext items={pages.map((p) => p.id)} strategy={verticalListSortingStrategy}>
        <div className={cn('flex flex-col gap-2', variant === 'rail' && 'max-h-[calc(100dvh-260px)] overflow-y-auto pr-0.5 scrollbar-thin')}>
          {pages.map((p, i) => (
            <SortablePage
              key={p.id}
              page={p}
              index={i}
              active={p.id === activeId}
              onSelect={() => onSelect(p.id)}
              onDelete={onDelete}
              onDuplicate={onDuplicate}
              onRotate={onRotate}
              variant={variant}
            />
          ))}
        </div>
      </SortableContext>
    </DndContext>
  );
}

/* ------------------------------------------------------------------ */
/* Export dialog                                                        */
/* ------------------------------------------------------------------ */
function ExportDialog({ open, onClose, opts, setOpts, pageCount, exporting, progress, onExport }) {
  const set = (patch) => setOpts((o) => ({ ...o, ...patch }));
  return (
    <Modal
      open={open}
      onClose={onClose}
      title="Export clean PDF"
      size="lg"
      footer={
        <button type="button" className="btn-primary h-12 w-full rounded-2xl text-[15px]" onClick={onExport} disabled={exporting} data-testid="export-confirm">
          {exporting ? <Spinner size={18} /> : <Download size={18} />}
          {exporting ? `Building PDF… ${Math.round(progress)}%` : `Download PDF · ${pageCount} page${pageCount > 1 ? 's' : ''}`}
        </button>
      }
    >
      <div className="flex flex-col gap-5">
        <div>
          <h3 className="mb-2 text-[13px] font-bold text-ink">Page size</h3>
          <div className="grid grid-cols-2 gap-2 sm:grid-cols-4" role="radiogroup" aria-label="Page size">
            {PAGE_SIZES.map((p) => {
              const active = opts.pageSize === p.id;
              return (
                <button
                  key={p.id}
                  type="button"
                  role="radio"
                  aria-checked={active}
                  data-testid={`pagesize-${p.id}`}
                  onClick={() => set({ pageSize: p.id })}
                  className={cn(
                    'flex flex-col items-start rounded-xl border-2 px-3 py-2.5 text-left transition-all',
                    active ? 'border-primary bg-primary-50' : 'border-ink-100 bg-white hover:border-ink-200',
                  )}
                >
                  <span className={cn('flex items-center gap-1.5 text-[13px] font-bold', active ? 'text-primary-700' : 'text-ink-700')}>
                    {active && <Check size={14} />} {p.label}
                  </span>
                  <span className="mt-0.5 text-[10.5px] leading-tight text-ink-400">{p.hint}</span>
                </button>
              );
            })}
          </div>
        </div>

        <div className="grid gap-4 sm:grid-cols-2">
          <div>
            <h3 className="mb-2 text-[13px] font-bold text-ink">Orientation</h3>
            <Segmented
              ariaLabel="Orientation"
              size="sm"
              className="w-full"
              value={opts.orientation}
              onChange={(v) => set({ orientation: v })}
              options={[
                { id: 'auto', label: 'Auto' },
                { id: 'portrait', label: 'Portrait' },
                { id: 'landscape', label: 'Landscape' },
              ]}
            />
          </div>
          <div>
            <h3 className="mb-2 text-[13px] font-bold text-ink">Margin</h3>
            <Segmented
              ariaLabel="Margin"
              size="sm"
              className="w-full"
              value={opts.margin}
              onChange={(v) => set({ margin: v })}
              options={MARGIN_OPTIONS.map((m) => ({ id: m.id, label: m.label }))}
            />
          </div>
        </div>

        <div>
          <h3 className="mb-2 text-[13px] font-bold text-ink">Quality</h3>
          <div className="flex flex-col gap-2">
            {QUALITY_OPTIONS.map((q) => {
              const active = opts.quality === q.id;
              return (
                <button
                  key={q.id}
                  type="button"
                  role="radio"
                  aria-checked={active}
                  onClick={() => set({ quality: q.id })}
                  className={cn(
                    'flex items-center justify-between gap-3 rounded-xl border-2 px-3.5 py-2.5 text-left transition-all',
                    active ? 'border-primary bg-primary-50' : 'border-ink-100 bg-white hover:border-ink-200',
                  )}
                >
                  <span>
                    <span className={cn('block text-[13px] font-bold', active ? 'text-primary-700' : 'text-ink-700')}>{q.label}</span>
                    <span className="block text-[11px] text-ink-400">{q.hint}</span>
                  </span>
                  <span className={cn('flex h-5 w-5 items-center justify-center rounded-full border-2', active ? 'border-primary bg-primary text-white' : 'border-ink-200')}>
                    {active && <Check size={12} strokeWidth={3} />}
                  </span>
                </button>
              );
            })}
          </div>
        </div>

        <div className="flex items-start gap-2 rounded-xl bg-primary-50 px-3.5 py-3 text-[12px] leading-relaxed text-primary-800">
          <Sparkles size={15} className="mt-0.5 shrink-0" />
          <span>
            <strong>Zero watermarks, no ads.</strong> Pages are rendered at up to 300 DPI and embedded as high-quality JPEGs directly in the PDF.
            {opts.pageSize === 'auto' && ' Auto-fit sizes every page to its image.'}
          </span>
        </div>
      </div>
    </Modal>
  );
}
