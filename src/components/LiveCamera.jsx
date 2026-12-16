import { useCallback, useEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { useNavigate } from 'react-router-dom';
import { Camera, X, Zap, ZapOff, ImagePlus, MoreHorizontal, ArrowLeft } from 'lucide-react';
import { useImportQueue } from '../store/ImportContext.jsx';
import { defaultCardCorners } from '../lib/engine.js';
import { detectCornersAsync, warpBufferAsync } from '../lib/workerPool.js';
import { trackQuad, videoPoint, springQuad, opticalMotion, coverGeometry } from '../lib/focusTracking.js';

const MODES = ['ID Cards', 'Scan', 'To Word', 'Sign'];

// Keep the ID-card guide inside the visible crop and use the identical source
// rectangle for capture, even when object-cover hides much of the video frame.
function cardFrameForCover(width, height, viewport) {
  const cover = coverGeometry(viewport.width, viewport.height, width, height);
  if (!cover) return defaultCardCorners(width, height);
  const visibleWidth = viewport.width / cover.scale, visibleHeight = viewport.height / cover.scale;
  const left = -cover.offsetX / cover.scale, top = -cover.offsetY / cover.scale;
  return defaultCardCorners(visibleWidth, visibleHeight).map(p => ({
    x: (left + p.x * visibleWidth) / width,
    y: (top + p.y * visibleHeight) / height,
  }));
}

export default function LiveCameraHost() {
  const navigate = useNavigate();
  const { queueImport } = useImportQueue();
  const [open, setOpen] = useState(false);
  const [status, setStatus] = useState('requesting');
  const [mode, setMode] = useState('Scan');
  const [batch, setBatch] = useState(false);
  const [auto, setAuto] = useState(true);
  const [orientation, setOrientation] = useState(null);
  const [flash, setFlash] = useState(0);
  const [detectionKind, setDetectionKind] = useState(null);
  const [cardChoice, setCardChoice] = useState(null);
  const [choosingCard, setChoosingCard] = useState(false);
  const [pages, setPages] = useState([]);
  const [corners, setCorners] = useState(null);
  const [focus, setFocus] = useState(null);
  const [ready, setReady] = useState(false);
  const [pulse, setPulse] = useState(0);
  const tracker = useRef(null);
  const targetRef = useRef(null), kindRef = useRef(null), motionRef = useRef({ lastMove: performance.now(), lastSensor: 0, armed: true });
  const carouselRef = useRef(null), carouselTimer = useRef(null);
  const [dimensions, setDimensions] = useState({ width: 4, height: 3 });
  const [viewport, setViewport] = useState({ width: 0, height: 0 });
  const viewportRef = useRef(null);
  const [torchSupported, setTorchSupported] = useState(false);
  const [torch, setTorch] = useState(false);
  const [message, setMessage] = useState('');
  const [menu, setMenu] = useState(false);
  const [sweeping, setSweeping] = useState(false);
  const [retake, setRetake] = useState(false);
  const [editorMode, setEditorMode] = useState(false);
  const completionRef = useRef(null);
  const videoRef = useRef(null), streamRef = useRef(null), generation = useRef(0), pagesRef = useRef([]), fileRef = useRef(null), captureBusy = useRef(false);
  pagesRef.current = pages;
  const stop = useCallback(() => { streamRef.current?.getTracks().forEach(track => track.stop()); streamRef.current = null; }, []);
  const close = useCallback(() => { generation.current++; stop(); setOpen(false); setPages([]); setCorners(null); }, [stop]);
  const requestCamera = useCallback(() => {
    // iOS requires the permission request to be initiated directly by a gesture.
    for (const Sensor of [window.DeviceMotionEvent, window.DeviceOrientationEvent]) {
      try { if (typeof Sensor?.requestPermission === 'function') Sensor.requestPermission().catch(() => {}); } catch { /* permission is optional */ }
    }
    const id = ++generation.current;
    stop(); setStatus('requesting'); setTorch(false); setTorchSupported(false);
    if (!navigator.mediaDevices?.getUserMedia) { setStatus('unavailable'); return; }
    // Called directly by the button event, preserving the browser's user gesture.
    navigator.mediaDevices.getUserMedia({ video: { facingMode: { ideal: 'environment' }, width: { ideal: 1920 }, height: { ideal: 1080 } }, audio: false }).then(stream => {
      if (id !== generation.current) { stream.getTracks().forEach(t => t.stop()); return; }
      streamRef.current = stream;
      const track = stream.getVideoTracks()[0];
      setTorchSupported(Boolean(track?.getCapabilities?.().torch));
      setStatus('active');
    }).catch(() => { if (id === generation.current) setStatus('denied'); });
  }, [stop]);
  useEffect(() => {
    const start = e => { completionRef.current = e.detail?.onComplete || null; setEditorMode(Boolean(e.detail?.onComplete)); setRetake(Boolean(e.detail?.retake)); setBatch(false); setSweeping(false); setOpen(true); setPages([]); setMode(e.detail?.mode === 'id' ? 'ID Cards' : 'Scan'); setChoosingCard(e.detail?.mode === 'id'); setCardChoice(null); setMessage(''); setFocus(null); tracker.current = null; targetRef.current = null; kindRef.current = null; motionRef.current = { lastMove: performance.now(), lastSensor: 0, armed: true }; setReady(false); setPulse(n => n + 1); requestCamera(); };
    window.addEventListener('open-live-camera', start);
    return () => { window.removeEventListener('open-live-camera', start); generation.current++; stop(); };
  }, [requestCamera, stop]);
  useEffect(() => {
    if (!open) return undefined;
    const onVisibility = () => { if (document.hidden) { generation.current++; stop(); setStatus('paused'); } };
    document.addEventListener('visibilitychange', onVisibility);
    return () => document.removeEventListener('visibilitychange', onVisibility);
  }, [open, stop]);
  useEffect(() => {
    if (!open || !viewportRef.current) return undefined;
    const element = viewportRef.current;
    const measure = () => { const r = element.getBoundingClientRect(); setViewport({ width: r.width, height: r.height }); };
    measure();
    const observer = typeof ResizeObserver !== 'undefined' ? new ResizeObserver(measure) : null;
    observer?.observe(element);
    window.addEventListener('resize', measure);
    return () => { observer?.disconnect(); window.removeEventListener('resize', measure); };
  }, [open]);
  useEffect(() => {
    if (!open || status !== 'active' || !videoRef.current || !streamRef.current) return;
    const video = videoRef.current; video.srcObject = streamRef.current;
    video.play().catch(() => setMessage('Tap the shutter when your camera is ready.'));
    const update = () => { if (video.videoWidth && video.videoHeight) setDimensions({ width: video.videoWidth, height: video.videoHeight }); };
    video.addEventListener('loadedmetadata', update); update();
    return () => { video.removeEventListener('loadedmetadata', update); video.srcObject = null; };
  }, [open, status]);
  useEffect(() => {
    if (!open || status !== 'active') return undefined;
    const move = (event) => {
      const a = event.acceleration, r = event.rotationRate;
      const hasData = [a?.x, a?.y, a?.z, r?.alpha, r?.beta, r?.gamma].some(v => typeof v === 'number' && Number.isFinite(v));
      if (!hasData) return;
      const now = performance.now();
      motionRef.current.lastSensor = now;
      const accel = Math.hypot(a?.x || 0, a?.y || 0, a?.z || 0);
      const rotation = Math.hypot(r?.alpha || 0, r?.beta || 0, r?.gamma || 0);
      if (accel > 0.8 || rotation > 12) {
        motionRef.current.lastMove = now;
        if (tracker.current) { tracker.current.stableSince = now; tracker.current.ready = false; }
      }
    };
    const orient = event => {
      if (Number.isFinite(event.beta) && Number.isFinite(event.gamma)) setOrientation({ beta: event.beta, gamma: event.gamma });
    };
    window.addEventListener('devicemotion', move);
    window.addEventListener('deviceorientation', orient);
    return () => { window.removeEventListener('devicemotion', move); window.removeEventListener('deviceorientation', orient); };
  }, [open, status]);
  useEffect(() => {
    if (!open || status !== 'active' || !['Scan', 'To Word'].includes(mode) || !auto) {
      setCorners(null); targetRef.current = null; kindRef.current = null; tracker.current = null; setReady(false); setDetectionKind(null); return;
    }
    const canvas = document.createElement('canvas');
    let cancelled = false, processing = false, previousPixels = null;
    const detect = async () => {
      const video = videoRef.current;
      if (processing || !video || video.readyState < 2 || !video.videoWidth) return;
      processing = true;
      try {
        const scale = Math.min(1, 500 / Math.max(video.videoWidth, video.videoHeight));
        canvas.width = Math.max(1, Math.round(video.videoWidth * scale)); canvas.height = Math.max(1, Math.round(video.videoHeight * scale));
        const ctx = canvas.getContext('2d', { willReadFrequently: true });
        ctx.drawImage(video, 0, 0, canvas.width, canvas.height);
        const data = ctx.getImageData(0, 0, canvas.width, canvas.height).data;
        const sample = new Uint8Array(Math.ceil(data.length / 64));
        for (let i = 0; i < sample.length; i++) { const k=i*64; sample[i] = (data[k]*.299 + data[k+1]*.587 + data[k+2]*.114)|0; }
        const diff = opticalMotion(previousPixels, sample); previousPixels = sample;
        const now = performance.now();
        if (now - motionRef.current.lastSensor > 1500 && diff !== null && diff > 8) {
          motionRef.current.lastMove = now;
          if (tracker.current) { tracker.current.stableSince = now; tracker.current.ready = false; }
        }
        const result = await detectCornersAsync({ data, width: canvas.width, height: canvas.height, options: { centerWeighted: true, focusPoint: focus, detailed: true } });
        if (cancelled) return;
        const detected = result?.corners || null;
        if (kindRef.current !== result?.kind) tracker.current = null;
        kindRef.current = result?.kind || null; setDetectionKind(kindRef.current);
        tracker.current = trackQuad(tracker.current, detected, performance.now(), { stableMs: 950 });
        targetRef.current = tracker.current.corners;
        setReady(Boolean(result?.kind === 'page' && tracker.current.ready));
      } catch { if (!cancelled) { targetRef.current = null; kindRef.current = null; tracker.current = null; setReady(false); setDetectionKind(null); } }
      finally { processing = false; }
    };
    detect();
    const timer = setInterval(detect, 100);
    let raf, last = performance.now(), shape = null, velocities = null;
    const animate = now => {
      const next = springQuad(shape, targetRef.current, velocities, (now-last)/1000);
      shape = next.corners; velocities = next.velocities; last = now; setCorners(shape);
      raf = requestAnimationFrame(animate);
    };
    raf = requestAnimationFrame(animate);
    return () => { cancelled = true; clearInterval(timer); cancelAnimationFrame(raf); };
  }, [open, status, mode, auto, focus]);
  useEffect(() => {
    if (!open) return;
    const el = carouselRef.current;
    const button = el?.querySelector(`[data-mode="${mode}"]`);
    if (el && button) el.scrollLeft += button.getBoundingClientRect().left + button.offsetWidth / 2 - (el.getBoundingClientRect().left + el.clientWidth / 2);
  }, [open, editorMode]);
  useEffect(() => () => clearTimeout(carouselTimer.current), []);
  const isCard = mode === 'ID Cards' && (cardChoice === 'ID Card' || cardChoice === 'Driver License');
  const capture = async () => {
    const video = videoRef.current;
    if (!video || video.readyState < 2 || !video.videoWidth) { setMessage('Camera is not ready yet.'); return; }
    if (captureBusy.current) return;
    captureBusy.current = true;
    const captureGeneration = generation.current;
    try {
      const canvas = document.createElement('canvas');
      let points = auto && kindRef.current === 'page' ? targetRef.current?.map(p => ({ ...p })) : null;
      if (isCard) {
        const frame = cardFrameForCover(video.videoWidth, video.videoHeight, viewport);
        const x = Math.round(frame[0].x * video.videoWidth), y = Math.round(frame[0].y * video.videoHeight);
        const w = Math.round((frame[1].x - frame[0].x) * video.videoWidth), h = Math.round((frame[3].y - frame[0].y) * video.videoHeight);
        canvas.width = w; canvas.height = h; canvas.getContext('2d').drawImage(video, x, y, w, h, 0, 0, w, h); points = null;
      } else { canvas.width = video.videoWidth; canvas.height = video.videoHeight; canvas.getContext('2d').drawImage(video, 0, 0); }
      setSweeping(true); setFlash(n => n + 1);
      await new Promise(resolve => setTimeout(resolve, 120));
      if (captureGeneration !== generation.current) return;
      const blob = await new Promise(resolve => canvas.toBlob(resolve, 'image/jpeg', .94));
      if (!blob) throw new Error('Could not capture this frame.');
      if (captureGeneration !== generation.current) return;
      const file = new File([blob], `capture-${Date.now()}.jpg`, { type: 'image/jpeg' });
      // Keep the original for editable crops; warp only a small gallery preview.
      let thumb = canvas.toDataURL('image/jpeg', .35);
      if (points) {
        try {
          const preview = document.createElement('canvas');
          const scale = Math.min(1, 420 / Math.max(canvas.width, canvas.height));
          preview.width = Math.max(1, Math.round(canvas.width * scale)); preview.height = Math.max(1, Math.round(canvas.height * scale));
          const ctx = preview.getContext('2d', { willReadFrequently: true }); ctx.drawImage(canvas, 0, 0, preview.width, preview.height);
          const warped = await warpBufferAsync({ data: ctx.getImageData(0, 0, preview.width, preview.height).data, width: preview.width, height: preview.height, corners: points, trim: true, maxEdge: 420 });
          preview.width = warped.width; preview.height = warped.height;
          preview.getContext('2d').putImageData(new ImageData(new Uint8ClampedArray(warped.data), warped.width, warped.height), 0, 0);
          thumb = preview.toDataURL('image/jpeg', .6);
        } catch { /* Keep the full-frame preview if cropping fails. */ }
      }
      if (captureGeneration !== generation.current) return;
      const item = { file, corners: points, thumb };
      setPages(current => isCard ? [...current, item].slice(0, 2) : batch ? [...current, item] : [item]);
      setMessage(isCard ? (pagesRef.current.length ? 'Both sides captured. Tap Complete.' : 'Front captured. Now scan the back.') : 'Page captured. Tap Complete to review.');
    } catch (error) { if (captureGeneration === generation.current) setMessage(error.message || 'Could not capture the page.'); }
    finally { captureBusy.current = false; setSweeping(false); }
  };
  const complete = () => {
    if (!pages.length) return;
    if (isCard && pages.length < 2) { setMessage('Capture both the front and back first.'); return; }
    const files = pages.map(p => p.file);
    const opts = { cameraCorners: pages.map(p => p.corners), autoDetect: auto, cameraCard: isCard, exportFormat: mode === 'To Word' ? 'docx' : undefined };
    const callback = completionRef.current; completionRef.current = null;
    if (callback) { close(); callback(files, opts); }
    else { queueImport(files, opts); close(); navigate(isCard ? '/id' : '/scan'); }
  };
  const importFiles = files => {
    const all = Array.from(files || []);
    const pdfs = all.filter(f => f.type === 'application/pdf' || /\.pdf$/i.test(f.name));
    if (pdfs.length) { if (completionRef.current) { setMessage('Choose an image when editing a scan.'); return; } queueImport(pdfs); close(); navigate('/pdf/merge'); return; }
    const images = all.filter(f => f.type.startsWith('image/'));
    if (!images.length) return;
    const opts = { autoDetect: auto, exportFormat: mode === 'To Word' ? 'docx' : undefined };
    const callback = completionRef.current; completionRef.current = null;
    if (callback) { close(); callback(retake ? images.slice(0, 1) : images, opts); }
    else { queueImport(images, opts); close(); navigate('/scan'); }
  };
  const selectMode = next => {
    setMessage('');
    if (next === 'ID Cards') { setMode(next); setChoosingCard(true); setCardChoice(null); setPages([]); }
    else if (next === 'Scan' || next === 'To Word') { setMode(next); setChoosingCard(false); setPages([]); }
    else if (next === 'Sign') { close(); navigate('/pdf/studio'); }
    
  };
  const frame = isCard ? cardFrameForCover(dimensions.width, dimensions.height, viewport) : (auto && ['Scan', 'To Word'].includes(mode) ? corners : null);
  const cover = coverGeometry(viewport.width, viewport.height, dimensions.width, dimensions.height);
  const screenFrame = frame && cover ? frame.map(p => ({ x: p.x * dimensions.width * cover.scale + cover.offsetX, y: p.y * dimensions.height * cover.scale + cover.offsetY })) : null;
  if (!open) return null;
  return createPortal(<div role="dialog" aria-modal="true" aria-label="Live smart camera scanner" className="fixed inset-0 z-[100] h-[100dvh] w-full overflow-hidden bg-black text-white">
    <div className="absolute inset-x-0 top-0 z-30 flex items-center justify-between gap-2 bg-black/45 px-4 pb-2 pt-[max(1rem,env(safe-area-inset-top))] backdrop-blur-md">
      <button className="rounded-full bg-white/10 p-2" onClick={close} aria-label="Close camera"><X size={22} /></button>
      <button className="rounded-full bg-white/10 p-2 disabled:opacity-40" disabled={!torchSupported || status !== 'active'} aria-label={torch ? 'Turn flash off' : 'Turn flash on'} onClick={async () => { try { const next = !torch; await streamRef.current.getVideoTracks()[0].applyConstraints({ advanced: [{ torch: next }] }); setTorch(next); } catch { setMessage('Torch is not available on this camera.'); } }}>{torch ? <Zap size={20}/> : <ZapOff size={20}/>}</button>
      <button className={`rounded-full px-3 py-2 text-xs font-bold ${auto ? 'bg-emerald-500 text-white' : 'bg-white/10'}`} onClick={() => setAuto(!auto)} aria-pressed={auto}>Auto-Crop {auto ? 'On' : 'Off'}</button>
      <button className="rounded-full bg-white/10 p-2" onClick={() => setMenu(!menu)} aria-label="Camera menu"><MoreHorizontal size={20}/></button>
    </div>
    {menu && <div className="absolute left-4 right-4 top-20 z-30 rounded-xl bg-black/70 p-3 text-xs backdrop-blur-md">Your camera stays on this device. Hold steady in good light. If detection misses, adjust the crop in the editor.</div>}
    <div ref={viewportRef} data-testid="camera-viewfinder" className="absolute inset-0 flex items-center justify-center overflow-hidden" onPointerDown={e => {
      if (status !== 'active' || choosingCard) return;
      const point = videoPoint(e.clientX, e.clientY, e.currentTarget.getBoundingClientRect(), dimensions.width, dimensions.height, 'cover');
      if (!point) return;
      setFocus(point); tracker.current = null; setReady(false); setPulse(n => n + 1);
      const track = streamRef.current?.getVideoTracks()[0];
      if (track?.getCapabilities?.().focusMode?.includes('continuous')) track.applyConstraints({ advanced: [{ focusMode: 'continuous', pointsOfInterest: [point] }] }).catch(() => {});
    }}>
      {status === 'active' && flash > 0 && <div key={flash} className="camera-flash pointer-events-none absolute inset-0 z-20 bg-white" />}
      {status === 'active' && auto && !frame && <div className="camera-search pointer-events-none absolute z-10 h-32 w-32" aria-label="Searching for document" />}
      {status === 'active' && orientation && orientation.beta >= 0 && orientation.beta <= 45 && <div className="pointer-events-none absolute z-10 flex h-16 w-16 items-center justify-center rounded-full border border-white/30" aria-label="Camera level"><span className="absolute h-px w-10 bg-white/40"/><span className="absolute h-10 w-px bg-white/40"/><span className="h-2 w-2 rounded-full bg-white/60"/><span className={`absolute h-2.5 w-2.5 rounded-full ${Math.abs(orientation.gamma) < 3 && orientation.beta < 3 ? 'bg-emerald-400' : 'bg-white/70'}`} style={{transform:`translate(${Math.max(-20,Math.min(20,orientation.gamma))}px, ${Math.max(-20,Math.min(20,orientation.beta))}px)`}} /></div>}
      {status === 'active' ? <><video ref={videoRef} muted playsInline autoPlay className="absolute inset-0 h-full w-full object-cover" />
        {cover && <svg data-testid="camera-overlay" viewBox={`0 0 ${viewport.width} ${viewport.height}`} preserveAspectRatio="none" className="pointer-events-none absolute inset-0 h-full w-full" aria-hidden="true">{screenFrame && <><defs><clipPath id="camera-sweep-clip"><polygon points={screenFrame.map(p => `${p.x},${p.y}`).join(' ')} /></clipPath></defs><polygon data-testid="camera-polygon" points={screenFrame.map(p => `${p.x},${p.y}`).join(' ')} fill="rgba(25,181,150,.14)" stroke="#2be4bd" strokeWidth="2.5" strokeLinejoin="round" />{screenFrame.map((p, i) => <circle key={i} cx={p.x} cy={p.y} r="4" fill="#fff" stroke="#0b9e80" strokeWidth="1.5" />)}{sweeping && <rect x="0" y="0" width={viewport.width} height={Math.max(8, viewport.height*.035)} fill="#2be4bd" opacity=".85" clipPath="url(#camera-sweep-clip)"><animate attributeName="y" from="0" to={viewport.height} dur="450ms" fill="freeze" /></rect>}</>}</svg>}
        {sweeping && !frame && <div className="capture-sweep pointer-events-none absolute inset-x-[10%] h-1 bg-emerald-300 shadow-[0_0_25px_8px_rgba(45,240,194,.6)]" />}
        {auto && !isCard && <div key={pulse} className="camera-sweep pointer-events-none absolute left-[10%] right-[10%] h-px bg-emerald-300/60 shadow-[0_0_12px_2px_rgba(45,240,194,.6)]" />}
        {isCard && <div className="absolute top-24 rounded-full bg-black/60 px-5 py-2 text-sm font-bold">{pages.length ? 'Back' : 'Front'} · {cardChoice}</div>}</> : <div className="max-w-sm px-8 text-center"><Camera size={36} className="mx-auto mb-3 text-emerald-300"/><p className="font-bold">{status === 'requesting' ? 'Requesting camera access…' : 'Camera unavailable'}</p><p className="mt-2 text-sm text-white/70">{status === 'requesting' ? 'Allow camera access in your browser.' : 'Allow camera permission in your browser settings, retry, or import an image instead.'}</p>{status !== 'requesting' && <button className="mt-4 rounded-xl bg-white/15 px-4 py-2 font-bold" onClick={requestCamera}>Try again</button>}</div>}
      {choosingCard && <div className="absolute inset-0 overflow-auto bg-[#0b1715]/95 p-6"><button onClick={() => setChoosingCard(false)} className="mb-5 flex items-center gap-2 text-sm"><ArrowLeft size={17}/> Back</button><h2 className="text-xl font-extrabold">Choose a document</h2><p className="mt-1 text-sm text-white/60">ID cards and licences use a standard card frame.</p><div className="mt-4 grid grid-cols-2 gap-2">{['General','Driver License','ID Card','Passport'].map(c => <button key={c} onClick={() => setCardChoice(c)} className={`rounded-xl border p-3 text-left font-bold ${cardChoice === c ? 'border-emerald-400 bg-emerald-500/20' : 'border-white/20'}`}>{c}</button>)}</div><div className="mx-auto my-5 flex h-36 w-28 flex-col justify-center gap-2 rounded-lg bg-white p-3 shadow-xl"><div className="h-9 rounded bg-emerald-100"/><div className="h-9 rounded bg-emerald-100"/></div><button disabled={!cardChoice} onClick={() => { setChoosingCard(false); if (cardChoice === 'General' || cardChoice === 'Passport') { setMode('Scan'); setMessage('Use Scan to capture this document.'); } }} className="w-full rounded-xl bg-emerald-500 p-3 font-bold disabled:opacity-40">Make it now</button></div>}
    </div>
    <div data-testid="camera-controls" className="absolute inset-x-0 bottom-0 z-30 h-[calc(15rem+env(safe-area-inset-bottom,0px))] bg-black/45 px-3 pb-[calc(1rem+env(safe-area-inset-bottom,0px))] pt-2 backdrop-blur-md">
      <p role="status" className="h-6 truncate text-center text-xs font-bold text-emerald-300">{message || (ready && (mode === 'Scan' || mode === 'To Word') ? 'Document stable · ready to capture' : '')}</p>
      <div className="mb-2 flex h-8 justify-center">{!retake && (mode === 'Scan' || mode === 'To Word') && <div><div className="flex rounded-full bg-black/30 p-1 text-xs font-bold"><button className={`rounded-full px-4 py-1.5 ${!batch ? 'bg-white text-ink' : ''}`} onClick={() => setBatch(false)}>Single</button><button className={`rounded-full px-4 py-1.5 ${batch ? 'bg-white text-ink' : ''}`} onClick={() => setBatch(true)}>Batch</button></div></div>}</div>
      <div ref={carouselRef} className="camera-modes mb-4 flex snap-x snap-mandatory overflow-x-auto whitespace-nowrap py-2 text-xs font-bold" aria-label="Camera modes" onScroll={e => { const el=e.currentTarget; clearTimeout(carouselTimer.current); carouselTimer.current=setTimeout(() => { const children=[...el.children]; const center=el.getBoundingClientRect().left+el.clientWidth/2; const nearest=children.reduce((a,b) => Math.abs(b.getBoundingClientRect().left+b.offsetWidth/2-center)<Math.abs(a.getBoundingClientRect().left+a.offsetWidth/2-center)?b:a); const next=nearest?.dataset.mode; if (next && next !== mode) selectMode(next); }, 120); }}>
        {(editorMode ? ['Scan'] : MODES).map(m => <button key={m} data-mode={m} className={`camera-mode snap-center shrink-0 ${m === mode ? 'text-emerald-400' : 'text-white/65'}`} onClick={e => { e.currentTarget.scrollIntoView({behavior:'smooth',block:'nearest',inline:'center'}); if (m !== mode) selectMode(m); }}>{m}<span className={`mx-auto mt-1 block h-1 w-1 rounded-full ${m === mode ? 'bg-emerald-400' : 'bg-transparent'}`} /></button>)}
      </div>
      <div className="mx-auto grid max-w-sm grid-cols-[minmax(0,1fr)_74px_minmax(0,1fr)] items-center gap-1">
        <div className="flex min-w-0 flex-col items-center gap-1">
          <button className="flex flex-col items-center gap-1 text-[10px]" onClick={() => fileRef.current?.click()}><ImagePlus size={21}/>Import Images</button>
          {!editorMode && <button className="text-[10px] text-white/70" onClick={() => { close(); navigate('/tools'); }}>All Features</button>}
        </div>
        <button onClick={capture} disabled={status !== 'active' || (isCard && pages.length >= 2)} aria-label="Capture page" className={`relative flex h-[74px] w-[74px] items-center justify-center rounded-full border-4 border-emerald-400 bg-white/10 disabled:opacity-40 ${ready ? 'shadow-[0_0_22px_rgba(45,240,194,.8)]' : ''}`}><span className="h-[54px] w-[54px] rounded-full bg-white" /></button>
        <div className="flex h-[74px] min-w-0 items-center justify-end gap-1.5">{pages.length > 0 && <><button type="button" onClick={complete} className="relative h-[68px] w-14 shrink-0 rounded-lg" aria-label="Modify captured pages">{pages.length > 1 && <span aria-hidden="true" className="absolute inset-0 rotate-6 rounded-lg border border-white/70 bg-white/30" />}<img src={pages.at(-1).thumb} alt="Latest captured page" className="camera-thumbnail pointer-events-none relative h-full w-full rounded-lg border-2 border-white object-cover"/><span className="absolute inset-x-0 bottom-0 rounded-b-lg bg-black/70 text-center text-[9px]">Modify</span><span className="camera-badge absolute -right-1.5 -top-1.5 flex h-5 min-w-5 items-center justify-center rounded-full bg-red-500 px-1 text-xs font-bold">{pages.length}</span></button><button className="rounded-xl bg-emerald-500 px-2 py-3 text-[11px] font-bold" onClick={complete}>Complete</button></>}</div>
      </div>
      <input ref={fileRef} type="file" accept="image/*,application/pdf,.pdf" multiple className="hidden" onChange={e => { importFiles(e.target.files); e.target.value = ''; }}/>

    </div>
  </div>, document.body);
}
