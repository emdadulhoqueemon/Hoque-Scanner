import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import {
  ArrowLeft,
  ArrowRight,
  Camera,
  Check,
  CreditCard,
  Download,
  ImagePlus,
  RefreshCw,
  RotateCcw,
  RotateCw,
  Save,
  Sparkles,
  IdCard,
  Rows3,
  Columns2,
  ShieldCheck,
  Info,
  LoaderCircle,
  Trash2,
  Search,
} from 'lucide-react';
import { useApp } from '../store/AppStore.jsx';
import { useImportQueue } from '../store/ImportContext.jsx';
import { useCloud } from '../store/CloudSyncProvider.jsx';
import { getDocMeta } from '../lib/db.js';
import { hydrateCloudPage } from '../lib/cloudCodec.js';
import CropStage from '../components/CropStage.jsx';
import { Spinner, Segmented, ProgressBar } from '../components/ui.jsx';
import { ingestImageFile } from '../lib/ingest.js';
import { renderPageRecipe } from '../lib/renderer.js';
import { FINAL_LONG_EDGE, CARD_LONG_EDGE, buildIdDocMeta, buildIdAssets, renderPage } from '../lib/docActions.js';
import { composeIdCardSheet, exportIdCardPDF } from '../lib/pdf.js';
import { ID_CARD, ID_LAYOUTS, FILTERS, defaultDocTitle } from '../lib/constants.js';
import { dataURLToCanvas } from '../lib/image.js';
import { cn, uid, sanitizeFilename, downloadBlob } from '../lib/utils.js';

/* Step model: 0 = front upload/crop, 1 = back upload/crop, 2 = A4 preview/export */
const STEPS = [
  { id: 'front', label: 'Front side', short: 'Front' },
  { id: 'back', label: 'Back side', short: 'Back' },
  { id: 'preview', label: 'A4 preview', short: 'Preview' },
];

const CARD_PREVIEW_EDGE = 1400;

export default function IdCardPage() {
  const navigate = useNavigate();
  const { saveDoc, saveAssets, loadAssets, toast } = useApp();
  const { settings } = useCloud();
  const { consumeImport } = useImportQueue();

  const [step, setStep] = useState(0);
  const [front, setFront] = useState(null); // page draft or null
  const [back, setBack] = useState(null);
  const [layout, setLayout] = useState('stacked');
  const [filter, setFilter] = useState(settings.defaultFilter || 'magic');
  const [adjust, setAdjust] = useState({ brightness: 0, contrast: 0, sharpness: 0 });
  const [preview, setPreview] = useState(null); // {dataUrl, width, height}
  const [sheetPreview, setSheetPreview] = useState(null);
  const [busyMsg, setBusyMsg] = useState('');
  const [rendering, setRendering] = useState(false);
  const [exporting, setExporting] = useState(false);
  const [exportProgress, setExportProgress] = useState(0);
  const [docId, setDocId] = useState(null);
  const [title, setTitle] = useState(defaultDocTitle('id'));
  const [saving, setSaving] = useState(false);
  const [saved, setSaved] = useState(false);
  const [dirty, setDirty] = useState(false);
  const [frontAuto, setFrontAuto] = useState(false);
  const [backAuto, setBackAuto] = useState(false);

  const frontInputRef = useRef(null);
  const backInputRef = useRef(null);
  const cameraInputRef = useRef(null);
  const whichInput = useRef('front');
  const previewReq = useRef(0);
  const initPromise = useRef(null);

  const current = step === 0 ? front : step === 1 ? back : null;
  const setSide = step === 0 ? setFront : setBack;
  const sideAuto = step === 0 ? frontAuto : backAuto;
  const setSideAuto = step === 0 ? setFrontAuto : setBackAuto;
  const sideLabel = step === 0 ? 'front' : 'back';

  const activePage = useMemo(() => {
    if (!current) return null;
    return { ...current, filter, adjust };
  }, [current, filter, adjust]);

  /* ---------------- Load existing doc from ?doc= ---------------- */
  // Ref-held promise so StrictMode's double-mount cannot cancel the load.
  useEffect(() => {
    if (initPromise.current) return;
    const hashQuery = window.location.hash.split('?')[1] || '';
    const params = new URLSearchParams(hashQuery);
    const docParam = params.get('doc');
    const queued = consumeImport();
    if (!docParam && queued?.cameraCard && queued.files?.length === 2) {
      initPromise.current = (async () => {
        setBusyMsg('Preparing card sides…');
        try {
          const [f, b] = await Promise.all(queued.files.map(file => ingestImageFile(file, { idCard: true, autoDetect: false, filter })));
          const whole = [{ x: 0, y: 0 }, { x: 1, y: 0 }, { x: 1, y: 1 }, { x: 0, y: 1 }];
          setFront({ ...f, corners: whole }); setBack({ ...b, corners: whole });
          setStep(2); setDirty(true); setSaved(false);
        } catch (error) { toast(error?.message || 'Could not prepare card sides.', { tone: 'error' }); }
        finally { setBusyMsg(''); }
      })();
      return;
    }
    if (!docParam) return;
    initPromise.current = (async () => {
      setBusyMsg('Loading ID card…');
      try {
        const [assets, meta] = await Promise.all([loadAssets(docParam), getDocMeta(docParam)]);
        if (assets?.front && assets?.back && meta) {
          // Hydrate cloud-originated sides (no original photo) from their output.
          setFront(hydrateCloudPage({ ...assets.front, preview: assets.front.preview || assets.front.output }));
          setBack(hydrateCloudPage({ ...assets.back, preview: assets.back.preview || assets.back.output }));
          setLayout(meta.idLayout || assets.layout || 'stacked');
          setFilter(meta.filter || assets.filter || 'magic');
          setAdjust(meta.adjust || { brightness: 0, contrast: 0, sharpness: 0 });
          setTitle(meta.title || defaultDocTitle('id'));
          setDocId(docParam);
          setStep(2);
          setSaved(true);
        } else {
          toast('This ID card could not be found on this device.', { tone: 'error' });
        }
      } catch {
        toast('Could not load the ID card.', { tone: 'error' });
      } finally {
        setBusyMsg('');
      }
    })();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  /* ---------------- Upload handlers ---------------- */
  const handleFile = useCallback(
    async (file) => {
      if (!file) return;
      setBusyMsg(`Preparing the ${sideLabel} side…`);
      try {
        const draft = await ingestImageFile(file, { idCard: true, autoDetect: false, filter });
        // Choose a sensible starting crop: centred card rectangle (40–85% of frame)
        draft.corners = smartCardCorners(draft.srcW, draft.srcH);
        setSide(draft);
        setSideAuto(true);
        setDirty(true);
        setSaved(false);
        setSheetPreview(null);
        // Let the user fine-tune corners right away
        setStep(step);
      } catch (err) {
        toast(err?.message || 'Could not read that image.', { tone: 'error' });
      } finally {
        setBusyMsg('');
      }
    },
    [filter, setSide, sideLabel, step, toast],
  );

  const openPicker = (target, fromCamera = false) => {
    whichInput.current = target;
    if (fromCamera) cameraInputRef.current?.click();
    else if (target === 'front') frontInputRef.current?.click();
    else backInputRef.current?.click();
  };

  const onInputChange = (e) => {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (file) handleFile(file);
  };

  /* ---------------- Corner changes ---------------- */
  const handleCropChange = useCallback(
    ({ corners, rotation }) => {
      setSide((p) => {
        if (!p) return p;
        const next = { ...p, corners, rotation };
        delete next.cloudHydrated;
        delete next.cloudRev;
        delete next.cloudOutRev;
        return next;
      });
      setSideAuto(false);
      setDirty(true);
      setSaved(false);
      setSheetPreview(null);
    },
    [setSide],
  );

  const resetCorners = () => {
    if (!current) return;
    const corners = smartCardCorners(current.srcW, current.srcH);
    setSide((p) => {
      const next = { ...p, corners, rotation: 0 };
      delete next.cloudHydrated;
      delete next.cloudRev;
      delete next.cloudOutRev;
      return next;
    });
    setDirty(true);
    setSaved(false);
  };

  /* ---------------- Live preview for the active side ---------------- */
  const recipeKey = activePage
    ? [activePage.source.length, activePage.source.slice(-40), JSON.stringify(activePage.corners), activePage.rotation, filter, JSON.stringify(adjust)].join('|')
    : '';
  useEffect(() => {
    if (!activePage) {
      setPreview(null);
      return undefined;
    }
    const req = ++previewReq.current;
    const t = setTimeout(async () => {
      try {
        const res = await renderPageRecipe(activePage, { maxEdge: CARD_PREVIEW_EDGE, idCard: true, quality: 0.86 });
        if (previewReq.current !== req) return;
        setPreview({ dataUrl: res.dataUrl, width: res.width, height: res.height });
      } catch (err) {
        if (previewReq.current === req) toast(err?.message || 'Could not render the card preview.', { tone: 'error' });
      }
    }, 160);
    return () => clearTimeout(t);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [recipeKey, step]);

  /* ---------------- Step navigation ---------------- */
  const goNext = () => {
    if (step === 0) {
      if (!front) {
        toast('Add the front side of the card first.', { tone: 'error' });
        return;
      }
      setStep(1);
    } else if (step === 1) {
      if (!back) {
        toast('Add the back side of the card to continue.', { tone: 'error' });
        return;
      }
      setStep(2);
    }
  };

  const goBack = () => {
    if (step === 0) navigate('/');
    else setStep(step - 1);
  };

  /* ---------------- A4 sheet preview ---------------- */
  useEffect(() => {
    if (step !== 2 || !front || !back) return undefined;
    let cancelled = false;
    const t = setTimeout(async () => {
      setRendering(true);
      try {
        const [f, b] = await Promise.all([
          getOrRenderCard(front, filter, adjust, 'front'),
          getOrRenderCard(back, filter, adjust, 'back'),
        ]);
        if (cancelled) return;
        // Keep the rendered clean outputs on each side so thumbnails and later
        // exports reuse them instead of re-rendering.
        setFront((p) => (p && p.preview !== f.dataUrl ? { ...p, preview: f.dataUrl } : p));
        setBack((p) => (p && p.preview !== b.dataUrl ? { ...p, preview: b.dataUrl } : p));
        const [fi, bi] = await Promise.all([dataURLToCanvas(f.dataUrl), dataURLToCanvas(b.dataUrl)]);
        if (cancelled) return;
        // Compose a scaled-down preview sheet (A4 @ ~1200px long edge)
        const sheet = composeIdCardSheet({ front: fi, back: bi, layout, pageSize: 'a4' });
        const scale = 1100 / sheet.height;
        const c = document.createElement('canvas');
        c.width = Math.round(sheet.width * scale);
        c.height = Math.round(sheet.height * scale);
        const ctx = c.getContext('2d');
        ctx.fillStyle = '#ffffff';
        ctx.fillRect(0, 0, c.width, c.height);
        ctx.imageSmoothingQuality = 'high';
        ctx.drawImage(sheet.canvas, 0, 0, c.width, c.height);
        setSheetPreview(c.toDataURL('image/jpeg', 0.86));
      } catch (err) {
        if (!cancelled) toast(err?.message || 'Could not compose the A4 preview.', { tone: 'error' });
      } finally {
        if (!cancelled) setRendering(false);
      }
    }, 150);
    return () => {
      cancelled = true;
      clearTimeout(t);
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [step, layout, filter, adjust, front?.id, back?.id, front?.corners, back?.corners, front?.rotation, back?.rotation]);

  /* ---------------- Render & export helpers ---------------- */
  const renderSide = useCallback(async (page, filt, adj) => {
    const out = await renderPage({ ...page, filter: filt, adjust: adj }, { maxEdge: CARD_LONG_EDGE, idCard: true });
    return { ...page, filter: filt, adjust: adj, output: out.dataUrl, outW: out.width, outH: out.height };
  }, []);

  const exportPdf = async () => {
    if (exporting || !front || !back) return;
    setExporting(true);
    setExportProgress(10);
    setBusyMsg('Rendering card sides at 300 DPI…');
    try {
      const [f, b] = await Promise.all([renderSide(front, filter, adjust), renderSide(back, filter, adjust)]);
      setExportProgress(55);
      setBusyMsg('Composing the A4 page…');
      const { blob, pageCount } = await exportIdCardPDF({
        frontDataUrl: f.output,
        backDataUrl: b.output,
        layout,
      });
      setExportProgress(90);
      downloadBlob(blob, `${sanitizeFilename(title.trim() || defaultDocTitle('id'), 'ID Card')}.pdf`);
      // Persist quietly so the card lives in Files.
      const id = docId || uid('doc');
      const meta = await buildIdDocMeta({ id, title: title.trim() || defaultDocTitle('id'), front: f, back: b, layout, filter, createdAt: Date.now() });
      const assets = buildIdAssets({ front: f, back: b, layout, filter });
      await saveDoc(meta);
      await saveAssets(id, assets);
      setDocId(id);
      setFront((p) => ({ ...f, preview: f.output }));
      setBack((p) => ({ ...b, preview: b.output }));
      setSaved(true);
      setDirty(false);
      setTitle(meta.title);
      setExportProgress(100);
      toast(`ID card PDF ready — 1 page, 300 DPI, no watermark`, { tone: 'success' });
    } catch (err) {
      toast(err?.message || 'Could not export the ID card PDF.', { tone: 'error', duration: 5000 });
    } finally {
      setExporting(false);
      setBusyMsg('');
    }
  };

  const saveCard = async () => {
    if (saving || !front || !back) return;
    setSaving(true);
    setBusyMsg('Saving the ID card…');
    try {
      const [f, b] = await Promise.all([renderSide(front, filter, adjust), renderSide(back, filter, adjust)]);
      const id = docId || uid('doc');
      const meta = await buildIdDocMeta({ id, title: title.trim() || defaultDocTitle('id'), front: f, back: b, layout, filter, createdAt: Date.now() });
      const assets = buildIdAssets({ front: f, back: b, layout, filter });
      await saveDoc(meta);
      await saveAssets(id, assets);
      setDocId(id);
      setFront((p) => ({ ...f, preview: f.output }));
      setBack((p) => ({ ...b, preview: b.output }));
      setSaved(true);
      setDirty(false);
      setTitle(meta.title);
      toast('ID card saved to this device', { tone: 'success' });
    } catch (err) {
      toast(err?.message || 'Could not save the ID card.', { tone: 'error' });
    } finally {
      setSaving(false);
      setBusyMsg('');
    }
  };

  const resetSide = () => {
    setSide(null);
    setSideAuto(false);
    setPreview(null);
    setSheetPreview(null);
    setDirty(true);
    setSaved(false);
  };

  if (busyMsg && !front && !back && step !== 2) {
    return (
      <div className="flex h-dvh flex-col items-center justify-center gap-3 text-ink-500">
        <Spinner size={28} className="text-primary" />
        <p className="text-sm font-semibold">{busyMsg}</p>
      </div>
    );
  }

  return (
    <div className="flex min-h-dvh flex-col bg-[#F2F6F5]">
      {/* Top bar */}
      <header className="safe-top sticky top-0 z-30 border-b border-ink-100 bg-white/95 backdrop-blur">
        <div className="mx-auto flex h-14 w-full max-w-5xl items-center gap-2 px-2.5 sm:px-4">
          <button type="button" className="icon-btn" onClick={goBack} aria-label="Back">
            <ArrowLeft size={21} />
          </button>
          <div className="min-w-0 flex-1">
            <h1 className="flex items-center gap-1.5 text-[15.5px] font-semibold tracking-tight text-ink">
              <IdCard size={18} className="text-sky-500" /> ID Card Maker
            </h1>
            <p className="hidden text-[11px] font-medium text-ink-400 sm:block">NID · Student ID · Driving licence — front &amp; back on one clean A4 page</p>
          </div>
          {step === 2 && (
            <button type="button" className="btn-primary px-3.5 py-2 text-[13px]" onClick={exportPdf} disabled={exporting} data-testid="id-export-btn">
              <Download size={16} /> <span className="hidden xs:inline sm:inline">Export PDF</span>
            </button>
          )}
        </div>

        {/* Stepper */}
        <div className="mx-auto flex w-full max-w-5xl items-center gap-1.5 px-4 pb-2.5">
          {STEPS.map((s, i) => {
            const done = i < step || (i === 0 && front) || (i === 1 && back);
            const active = i === step;
            return (
              <button
                key={s.id}
                type="button"
                onClick={() => {
                  if (i === 0) setStep(0);
                  else if (i === 1 && front) setStep(1);
                  else if (i === 2 && front && back) setStep(2);
                }}
                className="group flex flex-1 items-center gap-1.5 text-left"
                aria-current={active ? 'step' : undefined}
              >
                <span
                  className={cn(
                    'flex h-6 w-6 shrink-0 items-center justify-center rounded-full text-[11px] font-bold transition-colors',
                    active ? 'bg-primary text-white shadow-[0_4px_10px_-4px_rgba(25,181,150,0.9)]' : done ? 'bg-primary-100 text-primary-700' : 'bg-ink-100 text-ink-400',
                  )}
                >
                  {done && !active ? <Check size={13} strokeWidth={3} /> : i + 1}
                </span>
                <span className={cn('truncate text-[12px] font-bold', active ? 'text-ink' : 'text-ink-400')}>{s.short}</span>
                {i < STEPS.length - 1 && <span className={cn('h-0.5 min-w-3 flex-1 rounded-full', i < step ? 'bg-primary-300' : 'bg-ink-100')} />}
              </button>
            );
          })}
        </div>
      </header>

      {docId && <div className="mx-auto w-full max-w-5xl px-4 pt-3"><button className="btn-white" disabled={dirty} title={dirty ? 'Save changes first' : 'Sign saved ID card'} onClick={() => navigate(`/pdf/studio?doc=${encodeURIComponent(docId)}`)}>Sign saved ID card PDF</button>{dirty && <span className="ml-2 text-xs">Save changes first</span>}</div>}
      {!docId && step < 2 && <div className="mx-auto w-full max-w-5xl px-4 pt-3"><button type="button" className="btn-white" onClick={() => window.dispatchEvent(new CustomEvent('open-live-camera', { detail: { mode: 'id' } }))}>Open live ID camera</button></div>}
      {/* Body */}
      <div className="mx-auto w-full max-w-5xl flex-1 px-4 pb-[calc(9rem+env(safe-area-inset-bottom,0px))] pt-4 sm:px-4 md:pb-[calc(2.5rem+env(safe-area-inset-bottom,0px))]">
        {/* ---------- Step 0/1: upload + crop ---------- */}
        {step < 2 && (
          <div className="grid gap-4 lg:grid-cols-[1fr_300px]">
            <div className="card p-3 sm:p-5">
              {current ? (
                <>
                  <div className="mb-3 flex items-center justify-between gap-2">
                    <div className="flex items-center gap-2">
                      <span className={cn('chip', step === 0 ? 'bg-primary-50 text-primary-700' : 'bg-sky-50 text-sky-700')}>
                        <CreditCard size={12} /> {step === 0 ? 'Front side' : 'Back side'}
                      </span>
                      {sideAuto && (
                        <span className="hidden items-center gap-1 text-[11px] font-semibold text-ink-400 sm:inline-flex">
                          <Sparkles size={12} className="text-primary" /> Card guide applied
                        </span>
                      )}
                    </div>
                    <div className="flex items-center gap-1">
                      <button type="button" className="btn-ghost px-2 py-1.5 text-[12px]" onClick={() => openPicker(step === 0 ? 'front' : 'back')}>
                        <RefreshCw size={14} /> Replace
                      </button>
                      <button type="button" className="btn-ghost px-2 py-1.5 text-[12px] text-rose-500 hover:bg-rose-50 hover:text-rose-600" onClick={resetSide}>
                        <Trash2 size={14} /> Remove
                      </button>
                    </div>
                  </div>
                  <CropStage page={activePage} onChange={handleCropChange} idCard onAutoDetect={null} />
                  <div className="mt-2 flex justify-center">
                    <button type="button" className="btn-ghost px-3 py-1.5 text-[12px]" onClick={resetCorners}>
                      <RotateCcw size={13} /> Reset card guide
                    </button>
                  </div>
                </>
              ) : (
                <div
                  onDragOver={(e) => e.preventDefault()}
                  onDrop={(e) => {
                    e.preventDefault();
                    const f = Array.from(e.dataTransfer.files || []).find((x) => x.type.startsWith('image/'));
                    if (f) handleFile(f);
                    else toast('Drop an image file.', { tone: 'error' });
                  }}
                  className="flex flex-col items-center rounded-2xl border-2 border-dashed border-sky-200 bg-gradient-to-b from-sky-50/50 to-white px-6 py-12 text-center"
                >
                  <div className="mb-4 flex h-16 w-16 items-center justify-center rounded-2xl bg-sky-50 text-sky-500">
                    <CreditCard size={30} />
                  </div>
                  <h2 className="text-[18px] font-semibold text-ink">{step === 0 ? 'Capture the front side' : 'Capture the back side'}</h2>
                  <p className="mt-1.5 max-w-sm text-sm leading-relaxed text-ink-500">
                    {step === 0
                      ? 'Place the ID card on a plain surface with good light. We’ll straighten it, lock it to real ID-card proportions (85.6 × 54 mm) and clean up the colours.'
                      : 'Now the back side (barcode, signature, MRZ). It will be matched to the front and placed neatly below/next to it on a single A4 page.'}
                  </p>
                  <div className="mt-6 flex w-full flex-col gap-2.5 sm:flex-row sm:justify-center">
                    <button type="button" className="btn-primary h-12 rounded-2xl px-6 text-[15px]" onClick={() => openPicker(step === 0 ? 'front' : 'back')} data-testid={`id-upload-${step === 0 ? 'front' : 'back'}`}>
                      <ImagePlus size={19} /> Upload image
                    </button>
                    <button type="button" className="btn-white h-12 rounded-2xl px-6 text-[15px]" onClick={() => openPicker(step === 0 ? 'front' : 'back', true)}>
                      <Camera size={19} /> Take photo
                    </button>
                  </div>
                  <p className="mt-4 text-[11.5px] text-ink-400">JPG · PNG · WebP · HEIC — processed only on this device</p>
                </div>
              )}
            </div>

            {/* Side panel */}
            <div className="flex flex-col gap-4">
              {/* Live preview */}
              <div className="card p-3">
                <h3 className="section-title mb-2">Clean preview</h3>
                <div className="flex aspect-[85.6/53.98] w-full items-center justify-center overflow-hidden rounded-xl bg-ink-50/70">
                  {preview ? (
                    <img src={preview.dataUrl} alt={`${sideLabel} side preview`} className="h-full w-full object-contain" draggable="false" data-testid="id-side-preview" />
                  ) : (
                    <span className="flex flex-col items-center gap-1.5 text-[11px] font-semibold text-ink-400">
                      {current ? <Spinner size={18} className="text-primary" /> : <CreditCard size={22} />}
                      {current ? 'Rendering…' : 'No image yet'}
                    </span>
                  )}
                </div>
                <p className="mt-2 text-[11px] leading-relaxed text-ink-400">Real ID-card aspect ratio · Crystal Clear filter keeps text, photo &amp; barcode razor-sharp.</p>
              </div>

              {/* Filter for this side */}
              <div className="card p-3">
                <h3 className="section-title mb-2">Look</h3>
                <div className="grid grid-cols-2 gap-1.5">
                  {FILTERS.map((f) => (
                    <button
                      key={f.id}
                      type="button"
                      onClick={() => {
                        setFilter(f.id);
                        setDirty(true);
                        setSaved(false);
                        setSheetPreview(null);
                      }}
                      className={cn(
                        'rounded-xl border-2 px-2.5 py-2 text-left text-[12px] font-bold transition-colors',
                        filter === f.id ? 'border-primary bg-primary-50 text-primary-700' : 'border-ink-100 text-ink-500 hover:border-ink-200',
                      )}
                    >
                      {f.id === 'magic' ? 'Crystal Clear' : f.label}
                    </button>
                  ))}
                </div>
                <p className="mt-2 flex items-start gap-1.5 text-[11px] leading-relaxed text-ink-400">
                  <Sparkles size={12} className="mt-0.5 shrink-0 text-primary" />
                  Applies to both sides at export.
                </p>
              </div>

              {/* Guidance */}
              <div className="hidden rounded-2xl bg-sky-50 p-3.5 text-[12px] leading-relaxed text-sky-800 lg:block">
                <p className="mb-1.5 flex items-center gap-1.5 font-bold">
                  <Info size={14} /> Tips for a perfect ID card scan
                </p>
                <ul className="list-inside list-disc space-y-1 text-sky-800/85">
                  <li>Place the card flat on a dark, plain surface.</li>
                  <li>Fill most of the frame — avoid glare from tube lights.</li>
                  <li>Drag corners right onto the card’s rounded edges.</li>
                  <li>Use Crystal Clear for vivid colour, B&amp;W for photocopies.</li>
                </ul>
              </div>
            </div>
          </div>
        )}

        {/* ---------- Step 2: A4 preview ---------- */}
        {step === 2 && (
          <div className="grid gap-4 lg:grid-cols-[1fr_330px]">
            {/* A4 sheet preview */}
            <div className="card flex flex-col items-center p-4 sm:p-6">
              <div className="mb-3 flex w-full items-center justify-between">
                <h2 className="text-[15px] font-semibold text-ink">A4 page preview</h2>
                <span className="chip bg-primary-50 text-primary-700">
                  <ShieldCheck size={12} /> Zero watermark
                </span>
              </div>
              <div className="relative w-full rounded-xl bg-ink-100/70 p-4 sm:p-6">
                <div className="relative mx-auto w-full max-w-[440px] overflow-hidden rounded-lg bg-white shadow-lift" style={{ aspectRatio: '210 / 297' }}>
                  {sheetPreview ? (
                    <img src={sheetPreview} alt="ID card A4 sheet preview" className="h-full w-full object-contain" draggable="false" data-testid="id-sheet-preview" />
                  ) : (
                    <div className="flex h-full w-full flex-col items-center justify-center gap-2 text-ink-400">
                      <Spinner size={22} className="text-primary" />
                      <span className="text-xs font-semibold">Composing A4 preview…</span>
                    </div>
                  )}
                </div>
              </div>
              <p className="mt-3 text-center text-[12px] text-ink-400">
                Printed at actual size both sides measure 85.6 × 54 mm — perfect for photocopies &amp; laminating.
              </p>
            </div>

            {/* Options */}
            <div className="flex flex-col gap-4">
              <div className="card p-4">
                <label className="section-title mb-1.5 block" htmlFor="id-card-title">Document name</label>
                <input
                  id="id-card-title"
                  className="input text-[14px] font-semibold"
                  value={title}
                  maxLength={80}
                  onChange={(e) => { setTitle(e.target.value); setDirty(true); setSaved(false); }}
                  data-testid="id-title-input"
                />
              </div>

              <div className="card p-4">
                <h3 className="section-title mb-2">Layout on the A4 page</h3>
                <div className="grid grid-cols-2 gap-2">
                  {ID_LAYOUTS.map((l) => {
                    const active = layout === l.id;
                    const Icon = l.id === 'stacked' ? Rows3 : Columns2;
                    return (
                      <button
                        key={l.id}
                        type="button"
                        role="radio"
                        aria-checked={active}
                        data-testid={`id-layout-${l.id}`}
                        onClick={() => { setLayout(l.id); setDirty(true); setSaved(false); setSheetPreview(null); }}
                        className={cn(
                          'flex flex-col items-center gap-1.5 rounded-xl border-2 px-3 py-3 transition-all',
                          active ? 'border-primary bg-primary-50 text-primary-700' : 'border-ink-100 text-ink-500 hover:border-ink-200',
                        )}
                      >
                        <Icon size={22} />
                        <span className="text-[12.5px] font-bold">{l.label}</span>
                        <span className="text-[10.5px] leading-none text-ink-400">{l.hint}</span>
                      </button>
                    );
                  })}
                </div>
              </div>

              <div className="card p-4">
                <h3 className="section-title mb-2">Both sides</h3>
                <div className="grid grid-cols-2 gap-2.5">
                  {[
                    { label: 'Front', page: front, onEdit: () => setStep(0) },
                    { label: 'Back', page: back, onEdit: () => setStep(1) },
                  ].map(({ label, page, onEdit }) => (
                    <button key={label} type="button" onClick={onEdit} className="group text-left" title={`Edit ${label.toLowerCase()} side`}>
                      <span className="mb-1 flex items-center justify-between text-[11px] font-bold text-ink-500">
                        {label} <span className="text-primary-600 opacity-0 transition-opacity group-hover:opacity-100">Edit</span>
                      </span>
                      <span className="block aspect-[85.6/53.98] w-full overflow-hidden rounded-lg border border-ink-100 bg-ink-50">
                        {page?.preview || page?.output ? (
                          <img src={page.output || page.preview} alt={`${label} side`} className="h-full w-full object-cover" />
                        ) : (
                          <span className="flex h-full w-full items-center justify-center text-ink-300"><CreditCard size={18} /></span>
                        )}
                      </span>
                    </button>
                  ))}
                </div>
              </div>

              <div className="card p-4">
                <h3 className="section-title mb-2">Enhancement</h3>
                <Segmented
                  ariaLabel="ID card filter"
                  size="sm"
                  className="w-full"
                  value={filter}
                  onChange={(v) => { setFilter(v); setDirty(true); setSaved(false); setSheetPreview(null); }}
                  options={[
                    { id: 'magic', label: 'Crystal Clear' },
                    { id: 'bw', label: 'B&W' },
                    { id: 'gray', label: 'Gray' },
                    { id: 'original', label: 'Original' },
                  ]}
                />
              </div>

              <div className="rounded-2xl bg-primary-50 p-3.5 text-[12px] leading-relaxed text-primary-800">
                <p className="flex items-center gap-1.5 font-bold"><Sparkles size={14} /> Export details</p>
                <p className="mt-1">Single-page A4 PDF at 300 DPI, embedded as a high-quality JPEG. No ads, no watermark, no account needed.</p>
              </div>
            </div>
          </div>
        )}
      </div>

      {/* Bottom action bar */}
      {step < 2 ? (
        <div className="fixed inset-x-0 bottom-0 z-30 border-t border-ink-100 bg-white/95 px-4 pt-3 pb-[calc(1.5rem+env(safe-area-inset-bottom,0px))] backdrop-blur">
          <div className="mx-auto flex w-full max-w-5xl items-center gap-2">
            <button type="button" className="btn-white px-4" onClick={goBack}>
              <ArrowLeft size={16} /> <span className="hidden sm:inline">Back</span>
            </button>
            <button
              type="button"
              className="btn-primary flex-1 h-11 rounded-xl text-[14.5px]"
              onClick={goNext}
              disabled={!current || !!busyMsg}
              data-testid="id-next-btn"
            >
              {step === 0 ? 'Continue to back side' : 'Preview on A4 page'}
              <ArrowRight size={17} />
            </button>
          </div>
        </div>
      ) : (
        <div className="fixed inset-x-0 bottom-0 z-30 border-t border-ink-100 bg-white/95 px-4 pt-3 pb-[calc(1.5rem+env(safe-area-inset-bottom,0px))] backdrop-blur md:static md:border-0 md:bg-transparent md:px-0 md:pt-4 md:pb-[calc(1.5rem+env(safe-area-inset-bottom,0px))]">
          <div className="mx-auto flex w-full max-w-5xl items-center gap-2 md:justify-end md:px-4">
            <button type="button" className="btn-white min-h-[52px] flex-1 sm:flex-none sm:px-5" onClick={saveCard} disabled={saving || saved || exporting} data-testid="id-save-btn">
              {saving ? <Spinner size={16} /> : saved ? <Check size={17} className="text-primary" /> : <Save size={17} />}
              {saving ? 'Saving…' : saved ? 'Saved' : 'Save to Files'}
            </button>
            <button type="button" className="btn-primary min-h-[52px] flex-1 rounded-xl text-[14.5px] sm:flex-none sm:px-6" onClick={exportPdf} disabled={exporting} data-testid="id-export-btn-bottom">
              {exporting ? <Spinner size={17} /> : <Download size={17} />}
              {exporting ? 'Building PDF…' : 'Download clean PDF'}
            </button>
          </div>
        </div>
      )}

      {/* Busy overlay */}
      {(busyMsg || exporting) && (
        <div className="fixed inset-0 z-[80] flex items-center justify-center bg-ink/40 px-6 backdrop-blur-[2px]" role="alert" aria-live="assertive" data-testid="id-busy-overlay">
          <div className="w-full max-w-xs rounded-2xl bg-white p-5 text-center shadow-lift">
            <LoaderCircle size={26} className="mx-auto animate-spin text-primary" />
            <p className="mt-3 text-sm font-bold text-ink">{busyMsg || 'Building your ID card PDF…'}</p>
            {exporting && <ProgressBar value={exportProgress} className="mt-3" />}
          </div>
        </div>
      )}

      {/* Hidden inputs */}
      <input ref={frontInputRef} type="file" accept="image/*" className="hidden" onChange={(e) => { whichInput.current = 'front'; onInputChange(e); }} data-testid="id-front-input" />
      <input ref={backInputRef} type="file" accept="image/*" className="hidden" onChange={(e) => { whichInput.current = 'back'; onInputChange(e); }} data-testid="id-back-input" />
      <input ref={cameraInputRef} type="file" accept="image/*" capture="environment" className="hidden" onChange={(e) => onInputChange(e)} data-testid="id-camera-input" />
    </div>
  );
}

/* ------------------------------------------------------------------ */
/* Helpers                                                              */
/* ------------------------------------------------------------------ */

/** Render a side at export resolution (or reuse existing output when clean). */
async function getOrRenderCard(page, filter, adjust, _side) {
  if (page.output && page.filter === filter && JSON.stringify(page.adjust) === JSON.stringify(adjust)) {
    return { dataUrl: page.output };
  }
  return renderPage({ ...page, filter, adjust }, { maxEdge: CARD_LONG_EDGE, idCard: true });
}

/**
 * Smart starting card guide: an ID-card-proportioned rectangle centred in the
 * image, sized to cover ~70% of the shorter dimension — the user then drags
 * corners onto the card edges.
 */
function smartCardCorners(srcW, srcH) {
  const aspect = ID_CARD.aspect; // 1.586
  const W = srcW;
  const H = srcH;
  // If the photo is portrait, the card is likely held sideways; keep the guide
  // portrait-ish (the warp auto-rotates to landscape).
  let cw = W * 0.78;
  let ch = cw / aspect;
  if (ch > H * 0.72) {
    ch = H * 0.72;
    cw = ch * aspect;
  }
  const x0 = (W - cw) / 2;
  const y0 = (H - ch) / 2;
  return [
    { x: x0 / W, y: y0 / H },
    { x: (x0 + cw) / W, y: y0 / H },
    { x: (x0 + cw) / W, y: (y0 + ch) / H },
    { x: x0 / W, y: (y0 + ch) / H },
  ];
}
