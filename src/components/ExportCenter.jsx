import { useEffect, useState } from 'react';
import { Download, Share2, Copy, ExternalLink } from 'lucide-react';
import { Modal, Spinner } from './ui.jsx';
import { downloadBlob } from '../lib/utils.js';
import { buildExport } from '../lib/multiExport.js';

export default function ExportCenter({ open, onClose, getDocument, pageCount = 1, currentPage = 0, initialShare = false }) {
  const [format, setFormat] = useState('pdf'); const [frame, setFrame] = useState('original');
  const [scope, setScope] = useState('all'); const [page, setPage] = useState(1);
  const [file, setFile] = useState(null); const [busy, setBusy] = useState(false); const [error, setError] = useState(''); const [fallback, setFallback] = useState(false); const [copied, setCopied] = useState(false);
  useEffect(() => { if (open) { setFile(null); setError(''); setFallback(false); setScope('all'); setPage(currentPage + 1); } }, [open]);
  useEffect(() => { setFile(null); setFallback(false); }, [format, frame, scope, page]);
  const prepare = async (download = false) => {
    setBusy(true); setError(''); setFallback(false);
    try {
      const { doc, assets } = await getDocument();
      const made = await buildExport({ doc, assets, format, scope, pageIndex: page-1, frame });
      setFile(made); if (download) downloadBlob(made, made.name);
    } catch (err) { setError(err?.message || 'Could not prepare the file.'); }
    finally { setBusy(false); }
  };
  const share = async () => {
    if (!file) return;
    if (navigator.share && navigator.canShare?.({ files: [file] })) {
      try { await navigator.share({ files: [file], title: file.name, text: 'Scanned with Hoque Scanner' }); return; }
      catch (err) { if (err.name === 'AbortError') return; }
    }
    setFallback(true);
  };
  const summary = `Scanned with Hoque Scanner: ${file?.name || 'document'}.`;
  const appUrl = `${window.location.origin}${import.meta.env.BASE_URL}`;
  return <Modal open={open} onClose={busy ? undefined : onClose} title={initialShare ? 'Share document' : 'Save to device'} size="md">
    <div className="space-y-4">
      <label className="block text-sm font-semibold">Format<select className="input mt-1" value={format} onChange={e => setFormat(e.target.value)}><option value="pdf">PDF</option><option value="jpg">JPG</option><option value="png">PNG</option><option value="docx">Word (.docx)</option></select></label>
      {pageCount > 1 && <div className="grid grid-cols-2 gap-3"><label className="text-sm font-semibold">Pages<select className="input mt-1" value={scope} onChange={e => setScope(e.target.value)}><option value="all">All pages</option><option value="current">One page</option></select></label>{scope === 'current' && <label className="text-sm font-semibold">Page number<input type="number" className="input mt-1" min="1" max={pageCount} value={page} onChange={e => setPage(Math.max(1, Math.min(pageCount, Number(e.target.value) || 1)))} /></label>}</div>}
      {(format === 'jpg' || format === 'png') && <><label className="block text-sm font-semibold">Image frame<select className="input mt-1" value={frame} onChange={e => setFrame(e.target.value)}><option value="original">Original</option><option value="a4">A4</option><option value="3:4">3:4</option></select></label>{scope === 'all' && pageCount > 1 && <p className="text-xs text-ink-500">Multiple images are downloaded as a ZIP file.</p>}</>}
      {format === 'docx' && <p className="text-xs text-ink-500">Word files contain page images. Text is not extracted or editable.</p>}
      {error && <p role="alert" className="text-sm text-rose-700">{error}</p>}
      <div className="flex flex-wrap gap-2"><button className="btn-primary flex-1" disabled={busy} onClick={() => prepare(true)}>{busy ? <Spinner size={18} /> : <Download size={18}/>} Save to Device</button><button className="btn-white flex-1" disabled={busy} onClick={() => prepare(false)}><Share2 size={18}/> Prepare to share</button></div>
      {file && <div className="rounded-xl bg-primary-50 p-4"><p className="break-all text-sm font-semibold">{file.name}</p><button className="btn-soft mt-3" onClick={share}><Share2 size={17}/> Share file</button></div>}
      {fallback && <div className="rounded-xl border border-ink-200 p-4 text-sm"><p>File sharing is not supported here. Download the file, then attach it in your chosen app. The links below share only this summary and the app link, not the file.</p><div className="mt-3 flex flex-wrap gap-2"><button className="btn-white" onClick={() => downloadBlob(file, file.name)}><Download size={16}/> Download</button><a className="btn-white" target="_blank" rel="noopener noreferrer" href={`https://web.whatsapp.com/send?text=${encodeURIComponent(summary + ' ' + appUrl)}`}>WhatsApp Web <ExternalLink size={14}/></a><a className="btn-white" target="_blank" rel="noopener noreferrer" href={`https://t.me/share/url?url=${encodeURIComponent(appUrl)}&text=${encodeURIComponent(summary)}`}>Telegram <ExternalLink size={14}/></a><button className="btn-white" onClick={async () => { try { await navigator.clipboard.writeText(summary + ' ' + appUrl); setCopied(true); } catch { setError('Could not copy. Select the summary below instead.'); } }}><Copy size={16}/>{copied ? 'Copied' : 'Copy summary'}</button></div><p className="mt-3 select-all break-all text-xs text-ink-500">{summary} {appUrl}</p></div>}
    </div>
  </Modal>;
}
