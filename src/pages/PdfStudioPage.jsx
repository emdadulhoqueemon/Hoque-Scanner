import { useEffect, useRef, useState } from 'react';
import { useNavigate, useSearchParams } from 'react-router-dom';
import { useApp } from '../store/AppStore.jsx';
import { useCloud } from '../store/CloudSyncProvider.jsx';
import { exportDocBlob } from '../lib/docActions.js';
import { openPdf, renderPdfPage, getPdfLib } from '../lib/pdfTools.js';
import { enhanceBufferAsync } from '../lib/workerPool.js';
import { downloadBlob } from '../lib/utils.js';

export default function PdfStudioPage() {
  const navigate = useNavigate();
  const [params] = useSearchParams();
  const { docs, loadAssets } = useApp();
  const { settings, updateSettings } = useCloud();
  const [source, setSource] = useState(null);
  const [page, setPage] = useState(1);
  const [count, setCount] = useState(0);
  const [preview, setPreview] = useState('');
  const [filter, setFilter] = useState('original');
  const [signature, setSignature] = useState('');
  const [placement, setPlacement] = useState({ x: .1, y: .7, width: .3 });
  const [busy, setBusy] = useState('');
  const [error, setError] = useState('');
  const pad = useRef(null);
  const drawing = useRef(false);
  const stage = useRef(null);
  const loadedParam = useRef('');

  async function loadFile(file) {
    if (!file) return;
    setBusy('Opening PDF…'); setError('');
    try {
      if (file.type !== 'application/pdf' && !/\.pdf$/i.test(file.name)) throw new Error('Please choose a PDF file.');
      const bytes = new Uint8Array(await file.arrayBuffer());
      const { doc, pageCount } = await openPdf(bytes.slice().buffer);
      await doc.destroy();
      setSource({ bytes, name: file.name }); setCount(pageCount); setPage(1); setSignature('');
    } catch (e) { setError(e.message || 'Could not open this PDF.'); }
    finally { setBusy(''); }
  }
  async function loadRecent(id) {
    const item = docs.find(d => d.id === id);
    if (!item) return;
    setBusy('Preparing document…'); setError('');
    try {
      const { blob } = await exportDocBlob(item, await loadAssets(id));
      await loadFile(new File([blob], `${item.title || 'document'}.pdf`, { type: 'application/pdf' }));
    } catch (e) { setError(e.message || 'Could not open this document.'); setBusy(''); }
  }
  useEffect(() => {
    const id = params.get('doc');
    if (id && docs.some(d => d.id === id) && loadedParam.current !== id) { loadedParam.current = id; loadRecent(id); }
  }, [docs, params]); // load once when documents become available
  useEffect(() => {
    if (!source) return undefined;
    let cancelled = false;
    (async () => {
      let doc;
      try {
        ({ doc } = await openPdf(source.bytes.slice().buffer));
        const result = await renderPdfPage(doc, page, { maxEdge: 1200, quality: .85 });
        if (!cancelled) setPreview(result.dataUrl);
      } catch (e) { if (!cancelled) setError(e.message || 'Could not preview page.'); }
      finally { if (doc) await doc.destroy(); }
    })();
    return () => { cancelled = true; };
  }, [source, page]);

  function point(e) {
    const canvas = pad.current, rect = canvas.getBoundingClientRect();
    return [(e.clientX - rect.left) * canvas.width / rect.width, (e.clientY - rect.top) * canvas.height / rect.height];
  }
  function startDraw(e) {
    e.preventDefault(); e.currentTarget.setPointerCapture(e.pointerId); drawing.current = true;
    const ctx = pad.current.getContext('2d'); const [x,y] = point(e);
    ctx.lineWidth = 3; ctx.lineCap = 'round'; ctx.lineJoin = 'round'; ctx.strokeStyle = '#111827'; ctx.beginPath(); ctx.moveTo(x,y);
  }
  function draw(e) { if (!drawing.current) return; const [x,y] = point(e); const ctx = pad.current.getContext('2d'); ctx.lineTo(x,y); ctx.stroke(); }
  function endDraw() { if (!drawing.current) return; drawing.current = false; setSignature(pad.current.toDataURL('image/png')); }
  function moveStamp(e) {
    const r = stage.current.getBoundingClientRect();
    setPlacement(p => ({ ...p, x: Math.max(0, Math.min(1-p.width, (e.clientX-r.left)/r.width-p.width/2)), y: Math.max(0, Math.min(.95, (e.clientY-r.top)/r.height)) }));
  }
  async function uploadSignature(file) {
    if (!file || !file.type.startsWith('image/')) { setError('Choose a PNG or other image for your signature.'); return; }
    const url = URL.createObjectURL(file);
    try {
      const img = new Image(); img.src = url; await img.decode();
      const c = document.createElement('canvas'); c.width = img.naturalWidth; c.height = img.naturalHeight;
      c.getContext('2d').drawImage(img, 0, 0); setSignature(c.toDataURL('image/png')); setError('');
    } catch { setError('Could not read this image.'); } finally { URL.revokeObjectURL(url); }
  }
  async function exportPdf() {
    if (!source) return;
    setError(''); setBusy('Preparing PDF…'); let pdf;
    try {
      const { PDFDocument } = await getPdfLib();
      const out = filter === 'original' ? await PDFDocument.load(source.bytes) : await PDFDocument.create();
      if (filter !== 'original') {
        ({ doc: pdf } = await openPdf(source.bytes.slice().buffer));
        for (let n = 1; n <= count; n++) {
          setBusy(`Enhancing page ${n} of ${count}…`);
          const p = await pdf.getPage(n); const vp = p.getViewport({ scale: 1 });
          const rendered = await renderPdfPage(pdf, n, { maxEdge: 2000, quality: .95 });
          const image = new Image(); image.src = rendered.dataUrl; await image.decode();
          const canvas = document.createElement('canvas'); canvas.width = image.width; canvas.height = image.height;
          const ctx = canvas.getContext('2d'); ctx.drawImage(image, 0, 0);
          const pixels = ctx.getImageData(0, 0, canvas.width, canvas.height);
          pixels.data.set(await enhanceBufferAsync({ data: pixels.data, width: canvas.width, height: canvas.height, filter }));
          ctx.putImageData(pixels, 0, 0);
          const jpg = await out.embedJpg(canvas.toDataURL('image/jpeg', .9));
          out.addPage([vp.width, vp.height]).drawImage(jpg, { x: 0, y: 0, width: vp.width, height: vp.height });
        }
      }
      if (signature) {
        const target = out.getPage(page - 1); const png = await out.embedPng(signature);
        const w = target.getWidth() * placement.width;
        const h = w * png.height / png.width;
        target.drawImage(png, { x: target.getWidth() * placement.x, y: target.getHeight() * (1 - placement.y) - h, width: w, height: h });
      }
      const bytes = await out.save();
      downloadBlob(new Blob([bytes], { type: 'application/pdf' }), `${source.name.replace(/\.pdf$/i, '')}-edited.pdf`);
    } catch (e) { setError(e.message || 'Could not export PDF.'); }
    finally { if (pdf) await pdf.destroy(); setBusy(''); }
  }
  return <div className="mx-auto max-w-5xl p-4 pb-[calc(3rem+env(safe-area-inset-bottom,0px))]">
    <button className="btn-white mb-4" onClick={() => navigate('/tools')}>← Tools</button>
    <h1 className="text-2xl font-semibold">Enhance &amp; sign PDF</h1>
    <p className="mt-1 text-sm text-ink-500">Everything stays on this device. Enhancing flattens pages into images; signing alone preserves PDF text.</p>
    <div className="my-4 rounded-2xl border-2 border-dashed border-primary-200 p-5" onDragOver={e => e.preventDefault()} onDrop={e => { e.preventDefault(); loadFile(e.dataTransfer.files[0]); }}>
      <label className="block font-bold">Drop a PDF here or choose a file <input className="mt-2 block w-full max-w-full text-sm" type="file" accept="application/pdf,.pdf" onChange={e => { loadFile(e.target.files[0]); e.target.value = ''; }} /></label>
      <label className="mt-3 block text-sm font-bold">Or open a saved scan, ID card or PDF <select className="input mt-1 block w-full" value="" onChange={e => loadRecent(e.target.value)}><option value="">Choose from recent documents…</option>{docs.map(d => <option key={d.id} value={d.id}>{d.title}</option>)}</select></label>
    </div>
    {error && <p role="alert" className="my-3 rounded-xl bg-red-50 p-3 text-sm text-red-700">{error}</p>}
    {busy && <p role="status" className="my-3 text-sm font-bold text-primary">{busy}</p>}
    {source && <div className="grid gap-5 md:grid-cols-[1fr_300px]">
      <section><div className="mb-2 flex items-center justify-between gap-2"><button className="btn-white" disabled={page <= 1} onClick={() => setPage(page-1)}>← Previous</button><span className="text-sm">Page {page} of {count}</span><button className="btn-white" disabled={page >= count} onClick={() => setPage(page+1)}>Next →</button></div>
        <div ref={stage} className="relative mx-auto w-full overflow-hidden bg-white shadow-card" style={{ touchAction: 'none' }} onPointerDown={e => { if (signature) { e.currentTarget.setPointerCapture(e.pointerId); moveStamp(e); } }} onPointerMove={e => { if (signature && e.buttons) moveStamp(e); }}>
          {preview && <img src={preview} alt={`PDF page ${page}`} className="block w-full" draggable="false" />}
          {signature && <img src={signature} alt="Signature placement" draggable="false" className="pointer-events-none absolute border border-dashed border-primary" style={{ left: `${placement.x*100}%`, top: `${placement.y*100}%`, width: `${placement.width*100}%` }} />}
        </div><p className="mt-2 text-xs text-ink-500">Drag or tap on the page to position the signature. It is applied to the currently selected page.</p>
      </section>
      <aside className="space-y-4"><div className="card p-4"><label className="block font-bold">Enhance all pages<select className="input mt-2 w-full" value={filter} onChange={e => setFilter(e.target.value)}><option value="original">Original (no enhancement)</option><option value="magic">Crystal Clear Scan</option><option value="bw">B&amp;W Document</option></select></label><p className="mt-2 text-xs text-ink-500">Filter is applied when you download; the preview shows the original.</p></div>
        <div className="card p-4"><h2 className="font-bold">Draw signature or stamp</h2><canvas ref={pad} width="600" height="180" className="mt-2 w-full rounded-xl border border-ink-200 bg-white" style={{ touchAction: 'none' }} onPointerDown={startDraw} onPointerMove={draw} onPointerUp={endDraw} onPointerCancel={endDraw} aria-label="Signature drawing pad" /><button className="btn-white mt-2" onClick={() => { pad.current.getContext('2d').clearRect(0,0,600,180); setSignature(''); }}>Clear signature</button>{signature && <button className="btn-white mt-2 ml-2" onClick={() => { if (signature.length > 120000) { setError('Signature image is too large to save. Use a smaller image (under 90 KB).'); return; } updateSettings({ signature }); }}>Save signature</button>}{settings.signature && <div className="mt-2 flex gap-2"><button className="btn-white" onClick={() => setSignature(settings.signature)}>Use saved signature</button><button className="btn-white" onClick={() => updateSettings({ signature: '' })}>Delete saved</button></div>}<label className="mt-3 block text-xs font-bold">Or upload a transparent image<input type="file" accept="image/*" className="mt-2 block w-full text-xs" onChange={e => { uploadSignature(e.target.files[0]); e.target.value = ''; }} /></label>{signature && <label className="mt-3 block text-sm">Signature size<input type="range" min="10" max="80" value={placement.width*100} onChange={e => setPlacement(p => ({ ...p, width: +e.target.value/100, x: Math.min(p.x, 1-(+e.target.value/100)) }))} className="block w-full" /></label>}</div>
        <button className="btn-primary w-full" disabled={!!busy} onClick={exportPdf}>Download edited PDF</button>
      </aside></div>}
  </div>;
}
