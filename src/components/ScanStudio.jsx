import { useEffect, useRef, useState } from 'react';
import { ArrowLeft, Pencil, Camera, CameraOff, Plus, ChevronLeft, ChevronRight, RotateCcw, RotateCw, Crop, ScanText, Check } from 'lucide-react';
import CropStage from './CropStage.jsx';
import { Modal, Spinner } from './ui.jsx';
import { FILTERS } from '../lib/constants.js';
import { downloadBlob } from '../lib/utils.js';
import { renderPageRecipe } from '../lib/renderer.js';

export default function ScanStudio({ page, pages, index, title, setTitle, preview, thumbs, scope, setScope, onFilter, onSelect, onBack, onAdd, onRetake, onRotate, onCropChange, onDetect, onSave, onAdvanced, busy }) {
  const [editing, setEditing] = useState(false), [crop, setCrop] = useState(false), [addCard, setAddCard] = useState(false);
  const [compare, setCompare] = useState(false), [original, setOriginal] = useState('');
  const [zoom, setZoom] = useState(1), [pan, setPan] = useState({x:0,y:0});
  const points = useRef(new Map()), gesture = useRef(null), lastTap = useRef(0);
  const [ocrOpen, setOcrOpen] = useState(false), [ocrBusy, setOcrBusy] = useState(false), [ocrStatus, setOcrStatus] = useState(''), [ocrText, setOcrText] = useState(''), [ocrError, setOcrError] = useState('');
  useEffect(() => { setZoom(1); setPan({x:0,y:0}); setAddCard(false); setOriginal(''); }, [page?.id]);
  useEffect(() => {
    if (!page) return undefined;
    let cancelled = false;
    renderPageRecipe(page, { maxEdge: 1200, filter: 'original', adjust: null }).then(r => { if (!cancelled) setOriginal(r.dataUrl); }).catch(() => {});
    return () => { cancelled = true; };
  }, [page?.id, page?.corners, page?.rotation]);
  const pointerDown = e => {
    e.currentTarget.setPointerCapture(e.pointerId); points.current.set(e.pointerId,{x:e.clientX,y:e.clientY});
    const list=[...points.current.values()];
    if(list.length === 2) gesture.current={type:'pinch', dist:Math.hypot(list[0].x-list[1].x,list[0].y-list[1].y), zoom};
    else gesture.current={type:'one', x:e.clientX, y:e.clientY, pan, moved:false};
  };
  const pointerMove = e => {
    if (!points.current.has(e.pointerId)) return;
    points.current.set(e.pointerId,{x:e.clientX,y:e.clientY}); const list=[...points.current.values()], g=gesture.current;
    if(list.length>=2 && g?.type==='pinch') { setZoom(Math.max(1,Math.min(4,g.zoom*Math.hypot(list[0].x-list[1].x,list[0].y-list[1].y)/Math.max(1,g.dist)))); }
    else if(list.length===1 && g?.type==='one') { const dx=e.clientX-g.x,dy=e.clientY-g.y; if(Math.hypot(dx,dy)>8)g.moved=true; if(zoom>1) setPan({x:Math.max(-180,Math.min(180,g.pan.x+dx)),y:Math.max(-180,Math.min(180,g.pan.y+dy))}); }
  };
  const pointerUp = e => {
    const g=gesture.current; points.current.delete(e.pointerId);
    if(g?.type==='one' && !points.current.size) {
      const dx=e.clientX-g.x;
      if(zoom===1 && Math.abs(dx)>55) { if(dx<0) { if(index<pages.length-1) onSelect(pages[index+1].id); else setAddCard(true); } else if(addCard) setAddCard(false); else if(index>0) onSelect(pages[index-1].id); }
      else if(!g.moved) { const now=Date.now(); if(now-lastTap.current<320) { setZoom(z=>z>1?1:2); setPan({x:0,y:0}); lastTap.current=0; } else lastTap.current=now; }
    }
    if(!points.current.size) gesture.current=null;
  };
  const extract = async () => {
    setOcrOpen(true); setOcrBusy(true); setOcrText(''); setOcrError(''); setOcrStatus('Preparing page…'); let worker;
    try {
      const image = await renderPageRecipe(page, { maxEdge: 2200, filter: 'enhance', adjust: null });
      const Tesseract = await import('tesseract.js');
      const base = new URL(`${import.meta.env.BASE_URL}ocr/`, document.baseURI).href.replace(/\/$/, '');
      worker = await Tesseract.createWorker('eng', 1, { workerPath: `${base}/worker.min.js`, corePath: `${base}/core`, langPath: `${base}/lang`, logger: m => setOcrStatus(`${m.status || 'Working'}${m.progress != null ? ` ${Math.round(m.progress*100)}%` : ''}`) });
      const result = await worker.recognize(image.dataUrl); setOcrText(result.data.text || ''); setOcrStatus('Done');
    } catch(e) { setOcrError(e?.message || 'Could not extract text.'); }
    finally { if(worker) await worker.terminate(); setOcrBusy(false); }
  };
  return <div className="studio-enter fixed inset-0 z-40 flex w-full max-w-[100vw] flex-col overflow-x-hidden bg-[#111516] text-white" data-testid="scan-studio">
    <header className="safe-top flex min-w-0 items-center gap-1 border-b border-white/10 px-2 py-2">
      <button className="p-3" aria-label="Back" onClick={onBack}><ArrowLeft size={20}/></button>
      {editing ? <input autoFocus aria-label="Document title" className="min-w-0 flex-1 rounded bg-white/10 px-2 py-2 text-sm" value={title} onChange={e=>setTitle(e.target.value)} onBlur={()=>setEditing(false)} onKeyDown={e=>{if(e.key==='Enter')setEditing(false)}}/> : <button className="flex min-w-0 flex-1 items-center gap-2 text-left text-sm font-semibold" onClick={()=>setEditing(true)}><span className="truncate">{title}</span><Pencil size={15}/></button>}
      <button className="rounded-xl bg-emerald-500 px-3 py-2 text-sm font-bold" onClick={onAdd}><Plus size={16} className="inline"/> Add</button>
      <button className="px-2 py-2 text-xs text-white/70" onClick={onAdvanced}>More</button>
    </header>
    <main className="min-h-0 min-w-0 flex-1 overflow-y-auto px-3 pb-4">
      <div className="flex h-[49dvh] min-h-[180px] w-full max-w-full items-center justify-center overflow-hidden" style={{touchAction:'none'}} onPointerDown={pointerDown} onPointerMove={pointerMove} onPointerUp={pointerUp} onPointerCancel={pointerUp}>
        {addCard ? <button onClick={onAdd} className="flex h-[80%] w-[70%] flex-col items-center justify-center gap-3 rounded-2xl border-2 border-dashed border-white/25 text-white/75"><Camera size={32}/>Add Page</button> : preview ? <img key={`${page.id}-${page.filter}-${compare}`} alt={`Page ${index+1} preview`} data-testid="studio-preview" src={compare && original ? original : preview} draggable="false" className="studio-page max-h-[48dvh] max-w-full select-none object-contain shadow-xl" style={{transform:`translate(${pan.x}px, ${pan.y}px) scale(${zoom})`}}/> : <Spinner size={28}/>}
      </div>
      <div className="relative flex items-center justify-center py-2"><div className="flex items-center gap-3 rounded-full bg-white/10 px-2 text-sm"><button aria-label="Previous page" className="p-2 disabled:opacity-30" disabled={index<=0 && !addCard} onClick={()=>addCard?setAddCard(false):onSelect(pages[index-1].id)}><ChevronLeft size={18}/></button><span>{addCard ? 'Add' : `${index+1}/${pages.length}`}</span><button aria-label="Next page" className="p-2" onClick={()=> index<pages.length-1 ? onSelect(pages[index+1].id) : setAddCard(true)}><ChevronRight size={18}/></button></div><button className="absolute right-1 rounded-full bg-white/10 px-3 py-2 text-xs" onPointerDown={()=>setCompare(true)} onPointerUp={()=>setCompare(false)} onPointerLeave={()=>setCompare(false)} onPointerCancel={()=>setCompare(false)} onContextMenu={e=>e.preventDefault()}>Compare</button></div>
      <div className="flex items-center justify-between py-2 text-xs"><span>{index+1}/{pages.length}</span><label className="flex items-center gap-2"><input type="checkbox" checked={scope==='all'} onChange={e=>setScope(e.target.checked?'all':'current')}/> Apply to All Pages</label></div>
      <div className="no-scrollbar flex w-full min-w-0 max-w-full gap-2 overflow-x-auto pb-2" aria-label="Scanner filters">{FILTERS.map(f=><button key={f.id} type="button" data-testid={`studio-filter-${f.id}`} onClick={()=>onFilter(f.id)} className={`relative h-[82px] w-[72px] min-w-[72px] overflow-hidden rounded-lg border-2 ${page.filter===f.id?'border-emerald-400':'border-transparent'}`}><img src={thumbs[f.id]} alt="" className="h-full w-full bg-white/10 object-cover"/><span className="absolute inset-x-0 bottom-0 bg-black/75 px-0.5 py-1 text-center text-[10px] font-semibold leading-tight">{f.label}</span></button>)}</div>
      {page.filter === 'no-handwritten' && <p className="pt-1 text-xs text-amber-300">This heuristic may also fade coloured or light printed content. Check the result before saving.</p>}
    </main>
    <footer className="flex min-w-0 items-center gap-1 border-t border-white/10 bg-[#111516] px-2 pt-2 pb-[max(1rem,env(safe-area-inset-bottom))]">{[[CameraOff,'Retake',onRetake],[RotateCcw,'Left',()=>onRotate(-90)],[RotateCw,'Right',()=>onRotate(90)],[Crop,'Crop',()=>setCrop(true)],[ScanText,'Extract Text',extract]].map(([Icon,label,fn])=><button key={label} type="button" onClick={fn} disabled={busy} className="flex min-w-0 flex-1 flex-col items-center gap-1 py-2 text-[10px] text-white/80 disabled:opacity-40"><Icon size={20}/><span className="whitespace-nowrap">{label}</span></button>)}<button onClick={onSave} disabled={busy} aria-label="Save document" className="ml-1 flex h-12 w-14 shrink-0 items-center justify-center rounded-xl bg-emerald-500 disabled:opacity-40">{busy?<Spinner/>:<Check size={24}/>}</button></footer>
    {crop && <div className="fixed inset-0 z-[60] flex flex-col overflow-y-auto bg-[#111516] p-4 text-white"><div className="flex items-center justify-between py-2"><h2 className="font-bold">Crop &amp; rotate</h2><button aria-label="Apply crop" className="rounded-xl bg-emerald-500 p-3" onClick={()=>setCrop(false)}><Check size={20}/></button></div><div className="my-auto w-full min-w-0 max-w-full py-6"><CropStage page={page} onChange={onCropChange} onAutoDetect={onDetect} fullImageReset/></div><button className="mx-auto mb-4 rounded-xl bg-emerald-500 px-8 py-3 font-bold" onClick={()=>setCrop(false)}>✓ Apply crop</button></div>}
    <Modal open={ocrOpen} onClose={ocrBusy?undefined:()=>setOcrOpen(false)} title="Extract text"><p className="text-xs text-ink-500">English OCR runs on this device. Review the result for errors.</p>{ocrBusy && <p className="my-4 flex items-center gap-2 text-sm"><Spinner/>{ocrStatus}</p>}{ocrError && <p role="alert" className="my-3 text-sm text-rose-700">{ocrError}</p>}{!ocrBusy && (!ocrError || ocrText) && <><textarea aria-label="Extracted text" className="input mt-3 min-h-40" value={ocrText} onChange={e=>setOcrText(e.target.value)}/><div className="mt-3 flex gap-2"><button className="btn-white flex-1" onClick={async()=>{try {await navigator.clipboard.writeText(ocrText);setOcrStatus('Copied');}catch{setOcrError('Could not copy text. Select it above instead.');}}}>Copy Text</button><button className="btn-primary flex-1" onClick={()=>downloadBlob(new Blob([ocrText],{type:'text/plain;charset=utf-8'}),'scan-text.txt')}>Download .txt</button></div><p role="status" className="mt-2 text-xs text-ink-500">{ocrStatus}</p></>}</Modal>
  </div>;
}
