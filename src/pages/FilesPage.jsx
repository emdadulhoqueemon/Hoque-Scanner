import { useMemo, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { Search, X, LayoutGrid, List, Download, Trash2, Pencil, Check, Plus, ScanLine, FileText, IdCard, FileStack, Clock } from 'lucide-react';
import { useApp } from '../store/AppStore.jsx';
import { DocumentSyncBadge } from '../components/CloudUi.jsx';
import { Modal, ConfirmDialog, EmptyState, Spinner, Segmented } from '../components/ui.jsx';
import { cn, formatDate } from '../lib/utils.js';
import { downloadDocPdf, describePdfOptions } from '../lib/docActions.js';
import { DOC_KINDS } from '../lib/constants.js';
import { DocRow } from './HomePage.jsx';

const KIND_FILTERS = [
  { id: 'all', label: 'All' },
  { id: 'scan', label: 'Documents' },
  { id: 'id', label: 'ID Cards' },
];

export default function FilesPage() {
  const navigate = useNavigate();
  const { docs, loaded, toast, updateDoc, deleteDoc, loadAssets } = useApp();
  const [query, setQuery] = useState('');
  const [kind, setKind] = useState('all');
  const [sort, setSort] = useState('recent'); // recent | name | pages
  const [view, setView] = useState('list');
  const [renaming, setRenaming] = useState(null);
  const [renameValue, setRenameValue] = useState('');
  const [folderValue, setFolderValue] = useState('');
  const [tagsValue, setTagsValue] = useState('');
  const [starValue, setStarValue] = useState(false);
  const [pendingDelete, setPendingDelete] = useState(null);
  const [busyId, setBusyId] = useState(null);

  const filtered = useMemo(() => {
    const q = query.trim().toLowerCase();
    let list = docs.filter((d) => {
      if (kind !== 'all' && d.kind !== kind) return false;
      if (!q) return true;
      return (d.title || '').toLowerCase().includes(q) || (DOC_KINDS[d.kind] || '').toLowerCase().includes(q) || (d.folder || '').toLowerCase().includes(q) || (d.tags || []).join(' ').toLowerCase().includes(q);
    });
    if (sort === 'name') list = [...list].sort((a, b) => (a.title || '').localeCompare(b.title || ''));
    else if (sort === 'pages') list = [...list].sort((a, b) => (b.pageCount || 0) - (a.pageCount || 0));
    else list = [...list].sort((a, b) => (b.updatedAt || 0) - (a.updatedAt || 0));
    return list;
  }, [docs, query, kind, sort]);

  const grouped = useMemo(() => {
    if (sort !== 'recent') return null;
    const today = new Date().toDateString();
    const yest = new Date(Date.now() - 86400000).toDateString();
    const groups = { Today: [], Yesterday: [], Earlier: [] };
    for (const d of filtered) {
      const day = new Date(d.updatedAt || d.createdAt).toDateString();
      if (day === today) groups.Today.push(d);
      else if (day === yest) groups.Yesterday.push(d);
      else groups.Earlier.push(d);
    }
    return groups;
  }, [filtered, sort]);

  const download = async (doc) => {
    if (busyId) return;
    setBusyId(doc.id);
    try {
      const assets = await loadAssets(doc.id);
      if (!assets) throw new Error('This document’s pages could not be found on this device.');
      await downloadDocPdf(doc, assets);
      toast(`Saved “${doc.title}.pdf”`, { tone: 'success' });
    } catch (err) {
      toast(err?.message || 'Could not create the PDF.', { tone: 'error' });
    } finally {
      setBusyId(null);
    }
  };

  const confirmRename = async () => {
    if (!renaming) return;
    const title = renameValue.trim() || renaming.title;
    setRenaming(null);
    try { await updateDoc(renaming.id, { title, folder: folderValue.trim(), tags: tagsValue.split(',').map(t => t.trim()).filter(Boolean).slice(0, 50), starred: starValue }); } catch { /* handled */ }
  };

  const confirmDelete = async () => {
    const doc = pendingDelete;
    setPendingDelete(null);
    if (!doc) return;
    try { await deleteDoc(doc.id); } catch { /* handled */ }
  };

  return (
    <div className="animate-fade-up">
      <div className="mb-5 flex flex-wrap items-end justify-between gap-3">
        <div>
          <h1 className="text-[22px] font-extrabold tracking-tight text-ink md:text-[26px]">My Files</h1>
          <p className="mt-0.5 text-sm text-ink-500">
            {docs.length} document{docs.length === 1 ? '' : 's'} in your library
          </p>
        </div>
        <button type="button" className="btn-primary" onClick={() => navigate('/scan')}>
          <Plus size={17} /> New scan
        </button>
      </div>

      {/* Controls */}
      <div className="mb-4 flex flex-col gap-2.5 lg:flex-row lg:items-center">
        <div className="relative flex-1">
          <Search size={18} className="pointer-events-none absolute left-4 top-1/2 -translate-y-1/2 text-ink-400" />
          <input
            type="search"
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            placeholder="Search by title…"
            aria-label="Search files"
            className="input h-11 rounded-2xl border-ink-100 bg-white pl-11 pr-10 shadow-card"
            data-testid="files-search"
          />
          {query && (
            <button type="button" onClick={() => setQuery('')} className="absolute right-3 top-1/2 -translate-y-1/2 rounded-lg p-1.5 text-ink-400 hover:bg-ink-100" aria-label="Clear search">
              <X size={16} />
            </button>
          )}
        </div>
        <div className="flex flex-wrap items-center gap-2">
          <Segmented ariaLabel="Filter by type" size="sm" value={kind} onChange={setKind} options={KIND_FILTERS} />
          <select
            value={sort}
            onChange={(e) => setSort(e.target.value)}
            aria-label="Sort files"
            className="h-9 rounded-xl border border-ink-200 bg-white px-2.5 text-[12.5px] font-semibold text-ink-600 focus:border-primary focus:outline-none"
          >
            <option value="recent">Newest first</option>
            <option value="name">Name (A–Z)</option>
            <option value="pages">Most pages</option>
          </select>
          <Segmented
            ariaLabel="View mode"
            size="sm"
            value={view}
            onChange={setView}
            options={[
              { id: 'list', label: '', icon: <List size={15} />, hint: 'List view' },
              { id: 'grid', label: '', icon: <LayoutGrid size={15} />, hint: 'Grid view' },
            ]}
          />
        </div>
      </div>

      {!loaded ? (
        <div className="card flex items-center justify-center gap-2 py-16 text-sm text-ink-400">
          <Spinner size={18} className="text-primary" /> Loading your files…
        </div>
      ) : filtered.length === 0 ? (
        query || kind !== 'all' ? (
          <EmptyState
            icon={<Search size={24} />}
            title="Nothing matches those filters"
            description="Try another search term or switch the file type filter."
            action={
              <button type="button" className="btn-soft" onClick={() => { setQuery(''); setKind('all'); }}>
                Clear filters
              </button>
            }
          />
        ) : (
          <EmptyState
            icon={<ScanLine size={26} />}
            title="Your files are empty"
            description="Scan your first document or create an ID card sheet. Everything stays on this device."
            action={
              <div className="flex flex-wrap justify-center gap-2">
                <button type="button" className="btn-primary" onClick={() => navigate('/scan')}><ScanLine size={17} /> Scan a document</button>
                <button type="button" className="btn-white" onClick={() => navigate('/id')}><IdCard size={17} /> Make an ID card PDF</button>
              </div>
            }
          />
        )
      ) : view === 'list' ? (
        <div className="flex flex-col gap-6">
          {grouped
            ? Object.entries(grouped).map(([label, items]) =>
                items.length === 0 ? null : (
                  <section key={label}>
                    <h2 className="section-title mb-2">{label}</h2>
                    <ul className="flex flex-col gap-2.5">
                      {items.map((doc) => (
                        <DocRow
                          key={doc.id}
                          doc={doc}
                          busy={busyId === doc.id}
                          onView={() => navigate(`/doc/${doc.id}`)}
                          onRename={() => { setRenaming(doc); setRenameValue(doc.title || ''); setFolderValue(doc.folder || ''); setTagsValue((doc.tags || []).join(', ')); setStarValue(!!doc.starred); }}
                          onDownload={() => download(doc)}
                          onDelete={() => setPendingDelete(doc)}
                        />
                      ))}
                    </ul>
                  </section>
                ),
              )
            : (
              <ul className="flex flex-col gap-2.5">
                {filtered.map((doc) => (
                  <DocRow
                    key={doc.id}
                    doc={doc}
                    busy={busyId === doc.id}
                    onView={() => navigate(`/doc/${doc.id}`)}
                    onRename={() => { setRenaming(doc); setRenameValue(doc.title || ''); setFolderValue(doc.folder || ''); setTagsValue((doc.tags || []).join(', ')); setStarValue(!!doc.starred); }}
                    onDownload={() => download(doc)}
                    onDelete={() => setPendingDelete(doc)}
                  />
                ))}
              </ul>
            )}
        </div>
      ) : (
        <ul className="grid grid-cols-2 gap-3 sm:grid-cols-3 lg:grid-cols-4">
          {filtered.map((doc) => (
            <FileCard
              key={doc.id}
              doc={doc}
              busy={busyId === doc.id}
              onView={() => navigate(`/doc/${doc.id}`)}
              onRename={() => { setRenaming(doc); setRenameValue(doc.title || ''); setFolderValue(doc.folder || ''); setTagsValue((doc.tags || []).join(', ')); setStarValue(!!doc.starred); }}
              onDownload={() => download(doc)}
              onDelete={() => setPendingDelete(doc)}
            />
          ))}
        </ul>
      )}

      <Modal
        open={Boolean(renaming)}
        onClose={() => setRenaming(null)}
        title="Edit document details"
        size="sm"
        footer={
          <div className="flex gap-2">
            <button type="button" className="btn-white flex-1" onClick={() => setRenaming(null)}>Cancel</button>
            <button type="button" className="btn-primary flex-1" onClick={confirmRename}><Check size={17} /> Save details</button>
          </div>
        }
      >
        <label className="mb-1.5 block text-xs font-bold uppercase tracking-wide text-ink-500" htmlFor="files-rename-input">Document title</label>
        <input
          id="files-rename-input"
          className="input text-[15px]"
          value={renameValue}
          maxLength={80}
          autoFocus
          onChange={(e) => setRenameValue(e.target.value)}
          onKeyDown={(e) => { if (e.key === 'Enter') confirmRename(); }}
        />
        <label className="mt-3 block text-xs font-bold">Folder<input className="input mt-1 w-full" value={folderValue} maxLength={200} onChange={e => setFolderValue(e.target.value)} /></label>
        <label className="mt-3 block text-xs font-bold">Tags (comma separated)<input className="input mt-1 w-full" value={tagsValue} maxLength={1000} onChange={e => setTagsValue(e.target.value)} /></label>
        <label className="mt-3 flex items-center gap-2 text-sm font-bold"><input type="checkbox" checked={starValue} onChange={e => setStarValue(e.target.checked)} /> Starred</label>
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

function FileCard({ doc, busy, onView, onRename, onDownload, onDelete }) {
  const kind = doc.kind === 'id' ? 'ID Card' : doc.kind === 'pdf' ? 'PDF' : 'Document';
  const KindIcon = doc.kind === 'id' ? IdCard : doc.kind === 'pdf' ? FileStack : FileText;
  return (
    <li className="card group flex flex-col overflow-hidden">
      <button type="button" onClick={onView} className="relative block aspect-[3/4] w-full overflow-hidden bg-ink-50" aria-label={`Open ${doc.title}`}>
        {doc.thumb ? (
          <img src={doc.thumb} alt="" className="h-full w-full object-cover transition-transform duration-300 group-hover:scale-[1.03]" loading="lazy" draggable="false" />
        ) : (
          <span className="flex h-full w-full items-center justify-center text-ink-300"><KindIcon size={30} /></span>
        )}
        <span className="absolute left-2 top-2 chip bg-white/90 text-ink-600 shadow-soft"><KindIcon size={11} /> {kind}</span>
        {doc.kind === 'id' && (
          <span className="absolute bottom-2 left-1/2 -translate-x-1/2 rounded-md bg-ink/75 px-1.5 py-0.5 text-[9px] font-bold text-white">FRONT + BACK</span>
        )}
      </button>
      <div className="flex flex-1 flex-col p-2.5">
        <button type="button" onClick={onView} className="truncate text-left text-[13.5px] font-bold text-ink hover:text-primary-700" title={doc.title}>
          {doc.title || 'Untitled'}
        </button>
        <p className="mt-0.5 flex items-center gap-1 text-[11px] text-ink-400">
          <Clock size={11} /> {formatDate(doc.updatedAt || doc.createdAt)}
          <span className="ml-auto">{doc.kind === 'id' ? '1 pg' : `${doc.pageCount || 0} pg`}</span>
        </p>
        <p className="mt-0.5 truncate text-[10.5px] text-ink-400">{describePdfOptions(doc)}</p><DocumentSyncBadge doc={doc} />
        <div className="mt-2 flex items-center gap-1">
          <button
            type="button"
            onClick={onDownload}
            disabled={busy}
            className="inline-flex h-8 flex-1 items-center justify-center gap-1 rounded-lg bg-primary-50 text-[11.5px] font-bold text-primary-700 hover:bg-primary-100 disabled:opacity-60"
          >
            {busy ? <Spinner size={13} /> : <Download size={13} />} PDF
          </button>
          <button type="button" className="icon-btn h-8 w-8" onClick={onRename} aria-label="Rename"><Pencil size={14} /></button>
          <button type="button" className="icon-btn h-8 w-8 hover:bg-rose-50 hover:text-rose-600" onClick={onDelete} aria-label="Delete"><Trash2 size={14} /></button>
        </div>
      </div>
    </li>
  );
}
