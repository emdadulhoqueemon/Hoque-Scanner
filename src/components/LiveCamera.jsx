import { useCallback, useEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { useNavigate } from 'react-router-dom';
import { Camera, X, Zap, ZapOff, ImagePlus, MoreHorizontal, ArrowLeft } from 'lucide-react';
import { useImportQueue } from '../store/ImportContext.jsx';
import { defaultCardCorners } from '../lib/engine.js';
import { detectCornersAsync } from '../lib/workerPool.js';
import { trackQuad, videoPoint } from '../lib/focusTracking.js';

const MODES = ['Scan', 'ID Cards', 'To Word', 'Sign'];

export default function LiveCameraHost() {
  const navigate = useNavigate();
  const { queueImport } = useImportQueue();
  const [open, setOpen] = useState(false);
  const [status, setStatus] = useState('requesting');
  const [mode, setMode] = useState('Scan');
  const [batch, setBatch] = useState(false);
  const [auto, setAuto] = useState(true);
  const [cardChoice, setCardChoice] = useState(null);
  const [choosingCard, setChoosingCard] = useState(false);
  const [pages, setPages] = useState([]);
  const [corners, setCorners] = useState(null);
  const [focus, setFocus] = useState(null);
  const [ready, setReady] = useState(false);
  const [pulse, setPulse] = useState(0);
  const tracker = useRef(null);
  const [dimensions, setDimensions] = useState({ width: 4, height: 3 });
  const [torchSupported, setTorchSupported] = useState(false);
  const [torch, setTorch] = useState(false);
  const [message, setMessage] = useState('');
  const [menu, setMenu] = useState(false);
  const [sweeping, setSweeping] = useState(false);
  const [retake, setRetake] = useState(false);
  const [editorMode, setEditorMode] = useState(false);
  const completionRef = useRef(null);
  const videoRef = useRef(null), streamRef = useRef(null), generation = useRef(0), cornersRef = useRef(null), pagesRef = useRef([]), fileRef = useRef(null), captureBusy = useRef(false);
  pagesRef.current = pages;
  cornersRef.current = corners;
  const stop = useCallback(() => { streamRef.current?.getTracks().forEach(track => track.stop()); streamRef.current = null; }, []);
  const close = useCallback(() => { generation.current++; stop(); setOpen(false); setPages([]); setCorners(null); }, [stop]);
  const requestCamera = useCallback(() => {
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
    const start = e => { completionRef.current = e.detail?.onComplete || null; setEditorMode(Boolean(e.detail?.onComplete)); setRetake(Boolean(e.detail?.retake)); setBatch(false); setSweeping(false); setOpen(true); setPages([]); setMode(e.detail?.mode === 'id' ? 'ID Cards' : 'Scan'); setChoosingCard(e.detail?.mode === 'id'); setCardChoice(null); setMessage(''); setFocus(null); tracker.current = null; setReady(false); setPulse(n => n + 1); requestCamera(); };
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
    if (!open || status !== 'active' || !videoRef.current || !streamRef.current) return;
    const video = videoRef.current; video.srcObject = streamRef.current;
    video.play().catch(() => setMessage('Tap the shutter when your camera is ready.'));
    const update = () => { if (video.videoWidth && video.videoHeight) setDimensions({ width: video.videoWidth, height: video.videoHeight }); };
    video.addEventListener('loadedmetadata', update); update();
    return () => { video.removeEventListener('loadedmetadata', update); video.srcObject = null; };
  }, [open, status]);
  useEffect(() => {
    if (!open || status !== 'active' || !['Scan', 'To Word'].includes(mode) || !auto) { setCorners(null); tracker.current = null; setReady(false); return; }
    const canvas = document.createElement('canvas');
    let cancelled = false, processing = false;
    const timer = setInterval(async () => {
      const video = videoRef.current;
      if (processing || !video || video.readyState < 2 || !video.videoWidth) return;
      processing = true;
      try {
        const scale = Math.min(1, 480 / Math.max(video.videoWidth, video.videoHeight));
        canvas.width = Math.max(1, Math.round(video.videoWidth * scale)); canvas.height = Math.max(1, Math.round(video.videoHeight * scale));
        const ctx = canvas.getContext('2d', { willReadFrequently: true });
        ctx.drawImage(video, 0, 0, canvas.width, canvas.height);
        const detected = await detectCornersAsync({ data: ctx.getImageData(0, 0, canvas.width, canvas.height).data, width: canvas.width, height: canvas.height, options: { centerWeighted: true, focusPoint: focus } });
        if (cancelled) return;
        tracker.current = trackQuad(tracker.current, detected, performance.now());
        setCorners(tracker.current.corners); setReady(tracker.current.ready);
      } catch { /* camera frame not ready */ }
      finally { processing = false; }
    }, 250);
    return () => { cancelled = true; clearInterval(timer); };
  }, [open, status, mode, auto, focus]);
  const isCard = mode === 'ID Cards' && (cardChoice === 'ID Card' || cardChoice === 'Driver License');
  const capture = async () => {
    const video = videoRef.current;
    if (!video || video.readyState < 2 || !video.videoWidth) { setMessage('Camera is not ready yet.'); return; }
    if (captureBusy.current) return;
    captureBusy.current = true;
    const captureGeneration = generation.current;
    try {
      const canvas = document.createElement('canvas');
      let points = auto && tracker.current?.ready ? cornersRef.current : null;
      if (isCard) {
        const frame = defaultCardCorners(video.videoWidth, video.videoHeight);
        const x = Math.round(frame[0].x * video.videoWidth), y = Math.round(frame[0].y * video.videoHeight);
        const w = Math.round((frame[1].x - frame[0].x) * video.videoWidth), h = Math.round((frame[3].y - frame[0].y) * video.videoHeight);
        canvas.width = w; canvas.height = h; canvas.getContext('2d').drawImage(video, x, y, w, h, 0, 0, w, h); points = null;
      } else { canvas.width = video.videoWidth; canvas.height = video.videoHeight; canvas.getContext('2d').drawImage(video, 0, 0); }
      setSweeping(true);
      await new Promise(resolve => setTimeout(resolve, 450));
      if (captureGeneration !== generation.current) return;
      const blob = await new Promise(resolve => canvas.toBlob(resolve, 'image/jpeg', .94));
      if (!blob) throw new Error('Could not capture this frame.');
      if (captureGeneration !== generation.current) return;
      const file = new File([blob], `capture-${Date.now()}.jpg`, { type: 'image/jpeg' });
      const item = { file, corners: points, thumb: canvas.toDataURL('image/jpeg', .35) };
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
  const fallbackFrame = [{x:.1,y:.1},{x:.9,y:.1},{x:.9,y:.9},{x:.1,y:.9}];
  const frame = isCard ? defaultCardCorners(dimensions.width, dimensions.height) : (auto && ['Scan', 'To Word'].includes(mode) ? corners || fallbackFrame : null);
  if (!open) return null;
  return createPortal(<div role="dialog" aria-modal="true" aria-label="Live smart camera scanner" className="fixed inset-0 z-[100] flex h-dvh flex-col overflow-hidden bg-[#0a1110] text-white">
    <div className="flex items-center justify-between gap-2 px-4 pb-2 pt-[max(1rem,env(safe-area-inset-top))]">
      <button className="rounded-full bg-white/10 p-2" onClick={close} aria-label="Close camera"><X size={22} /></button>
      <button className="rounded-full bg-white/10 p-2 disabled:opacity-40" disabled={!torchSupported || status !== 'active'} aria-label={torch ? 'Turn flash off' : 'Turn flash on'} onClick={async () => { try { const next = !torch; await streamRef.current.getVideoTracks()[0].applyConstraints({ advanced: [{ torch: next }] }); setTorch(next); } catch { setMessage('Torch is not available on this camera.'); } }}>{torch ? <Zap size={20}/> : <ZapOff size={20}/>}</button>
      <button className={`rounded-full px-3 py-2 text-xs font-bold ${auto ? 'bg-emerald-500 text-white' : 'bg-white/10'}`} onClick={() => setAuto(!auto)} aria-pressed={auto}>Auto-Crop {auto ? 'On' : 'Off'}</button>
      <span className="rounded-full bg-white/10 px-3 py-2 text-xs font-bold">HD</span>
      <button className="rounded-full bg-white/10 p-2" onClick={() => setMenu(!menu)} aria-label="Camera menu"><MoreHorizontal size={20}/></button>
    </div>
    {menu && <div className="mx-4 rounded-xl bg-white/10 p-3 text-xs">Your camera stays on this device. Hold steady in good light. If detection misses, adjust the crop in the editor.</div>}
    <div className="relative flex min-h-0 flex-1 items-center justify-center overflow-hidden" onPointerDown={e => {
      if (status !== 'active' || choosingCard) return;
      const point = videoPoint(e.clientX, e.clientY, e.currentTarget.getBoundingClientRect(), dimensions.width, dimensions.height);
      if (!point) return;
      setFocus(point); tracker.current = null; setReady(false); setPulse(n => n + 1);
      const track = streamRef.current?.getVideoTracks()[0];
      if (track?.getCapabilities?.().focusMode?.includes('continuous')) track.applyConstraints({ advanced: [{ focusMode: 'continuous', pointsOfInterest: [point] }] }).catch(() => {});
    }}>
      {status === 'active' ? <><video ref={videoRef} muted playsInline autoPlay className="absolute inset-0 h-full w-full object-contain" />
        <svg viewBox={`0 0 ${dimensions.width} ${dimensions.height}`} preserveAspectRatio="xMidYMid meet" className="pointer-events-none absolute inset-0 h-full w-full" aria-hidden="true">{frame && <><defs><clipPath id="camera-sweep-clip"><polygon points={frame.map(p => `${p.x * dimensions.width},${p.y * dimensions.height}`).join(' ')} /></clipPath></defs><polygon points={frame.map(p => `${p.x * dimensions.width},${p.y * dimensions.height}`).join(' ')} fill="rgba(25,181,150,.14)" stroke="#2be4bd" strokeWidth={Math.max(dimensions.width, dimensions.height) / 180} strokeLinejoin="round" />{frame.map((p, i) => <circle key={i} cx={p.x * dimensions.width} cy={p.y * dimensions.height} r={Math.max(dimensions.width, dimensions.height) / 100} fill="#fff" stroke="#0b9e80" strokeWidth={Math.max(dimensions.width, dimensions.height) / 300} />)}{sweeping && <rect x="0" y="0" width={dimensions.width} height={Math.max(8, dimensions.height*.035)} fill="#2be4bd" opacity=".85" clipPath="url(#camera-sweep-clip)"><animate attributeName="y" from="0" to={dimensions.height} dur="450ms" fill="freeze" /></rect>}</>}</svg>
        {sweeping && !frame && <div className="capture-sweep pointer-events-none absolute inset-x-[10%] h-1 bg-emerald-300 shadow-[0_0_25px_8px_rgba(45,240,194,.6)]" />}
        {auto && !isCard && <div key={pulse} className="camera-sweep pointer-events-none absolute left-[10%] right-[10%] h-px bg-emerald-300/60 shadow-[0_0_12px_2px_rgba(45,240,194,.6)]" />}
        {isCard && <div className="absolute top-4 rounded-full bg-black/60 px-5 py-2 text-sm font-bold">{pages.length ? 'Back' : 'Front'} · {cardChoice}</div>}</> : <div className="max-w-sm px-8 text-center"><Camera size={36} className="mx-auto mb-3 text-emerald-300"/><p className="font-bold">{status === 'requesting' ? 'Requesting camera access…' : 'Camera unavailable'}</p><p className="mt-2 text-sm text-white/70">{status === 'requesting' ? 'Allow camera access in your browser.' : 'Allow camera permission in your browser settings, retry, or import an image instead.'}</p>{status !== 'requesting' && <button className="mt-4 rounded-xl bg-white/15 px-4 py-2 font-bold" onClick={requestCamera}>Try again</button>}</div>}
      {choosingCard && <div className="absolute inset-0 overflow-auto bg-[#0b1715]/95 p-6"><button onClick={() => setChoosingCard(false)} className="mb-5 flex items-center gap-2 text-sm"><ArrowLeft size={17}/> Back</button><h2 className="text-xl font-extrabold">Choose a document</h2><p className="mt-1 text-sm text-white/60">ID cards and licences use a standard card frame.</p><div className="mt-4 grid grid-cols-2 gap-2">{['General','Driver License','ID Card','Passport'].map(c => <button key={c} onClick={() => setCardChoice(c)} className={`rounded-xl border p-3 text-left font-bold ${cardChoice === c ? 'border-emerald-400 bg-emerald-500/20' : 'border-white/20'}`}>{c}</button>)}</div><div className="mx-auto my-5 flex h-36 w-28 flex-col justify-center gap-2 rounded-lg bg-white p-3 shadow-xl"><div className="h-9 rounded bg-emerald-100"/><div className="h-9 rounded bg-emerald-100"/></div><button disabled={!cardChoice} onClick={() => { setChoosingCard(false); if (cardChoice === 'General' || cardChoice === 'Passport') { setMode('Scan'); setMessage('Use Scan to capture this document.'); } }} className="w-full rounded-xl bg-emerald-500 p-3 font-bold disabled:opacity-40">Make it now</button></div>}
    </div>
    <div className="bg-[#101b19] px-3 pb-[calc(1.5rem+env(safe-area-inset-bottom,0px))] pt-3">
      {ready && !message && (mode === 'Scan' || mode === 'To Word') && <p role="status" className="mb-2 text-center text-xs font-bold text-emerald-300">Document stable · ready to capture</p>}
      {message && <p role="status" className="mb-2 text-center text-xs text-white/80">{message}</p>}
      {!retake && (mode === 'Scan' || mode === 'To Word') && <div className="mb-2 flex justify-center"><div className="flex rounded-full bg-black/30 p-1 text-xs font-bold"><button className={`rounded-full px-4 py-1.5 ${!batch ? 'bg-white text-ink' : ''}`} onClick={() => setBatch(false)}>Single</button><button className={`rounded-full px-4 py-1.5 ${batch ? 'bg-white text-ink' : ''}`} onClick={() => setBatch(true)}>Batch</button></div></div>}
      <div className="mb-4 flex justify-center gap-5 overflow-x-auto whitespace-nowrap px-2 py-2 text-xs font-bold" aria-label="Camera modes">{(editorMode ? ['Scan'] : MODES).map(m => <button key={m} className={m === mode ? 'text-emerald-400' : 'text-white/65'} onClick={() => selectMode(m)}>{m}{m === mode && <span className="mx-auto mt-1 block h-1 w-1 rounded-full bg-emerald-400" />}</button>)}</div>
      <div className="mx-auto grid max-w-sm grid-cols-[minmax(0,1fr)_74px_minmax(0,1fr)] items-center gap-1">
        <div className="flex min-w-0 flex-col items-center gap-1">
          <button className="flex flex-col items-center gap-1 text-[10px]" onClick={() => fileRef.current?.click()}><ImagePlus size={21}/>Import Images</button>
          {!editorMode && <button className="text-[10px] text-white/70" onClick={() => { close(); navigate('/tools'); }}>All Features</button>}
        </div>
        <button onClick={capture} disabled={status !== 'active' || (isCard && pages.length >= 2)} aria-label="Capture page" className={`flex h-[74px] w-[74px] items-center justify-center rounded-full border-4 border-emerald-400 bg-white/10 disabled:opacity-40 ${ready ? 'shadow-[0_0_22px_rgba(45,240,194,.8)]' : ''}`}><span className="h-[54px] w-[54px] rounded-full bg-white" /></button>
        {pages.length > 0 && <div className="flex min-w-0 items-center justify-end gap-1.5"><button type="button" onClick={complete} className="relative shrink-0 rounded-lg" aria-label="Modify captured pages"><img src={pages.at(-1).thumb} alt="Latest captured page" className="h-14 w-11 rounded-lg border-2 border-white object-cover"/><span className="absolute inset-x-0 bottom-0 rounded-b-lg bg-black/70 text-center text-[9px]">Modify</span><span className="absolute -right-2 -top-2 flex h-5 w-5 items-center justify-center rounded-full bg-red-500 text-xs font-bold">{pages.length}</span></button><button className="rounded-xl bg-emerald-500 px-2 py-3 text-[11px] font-bold" onClick={complete}>Complete</button></div>}
      </div>
      <input ref={fileRef} type="file" accept="image/*,application/pdf,.pdf" multiple className="hidden" onChange={e => { importFiles(e.target.files); e.target.value = ''; }}/>

    </div>
  </div>, document.body);
}
