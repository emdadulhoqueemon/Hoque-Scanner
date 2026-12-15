import { useNavigate } from 'react-router-dom';
import {
  ScanLine,
  IdCard,
  Images,
  FileStack,
  ArrowRight,
  Sparkles,
  ShieldCheck,
  Crop,
  Contrast,
  Grid2x2,
  Minimize2,
  PenLine,
  FileDown,
} from 'lucide-react';
import { useImportQueue } from '../store/ImportContext.jsx';

const TOOLS = [
  {
    id: 'scan',
    title: 'Scan Document',
    desc: 'Crop, straighten and enhance multi-page scans.',
    icon: ScanLine,
    to: '/scan',
    tint: 'from-primary-400 to-primary-600',
    soft: 'bg-primary-50 text-primary-700',
  },
  {
    id: 'id',
    title: 'ID Card Maker',
    desc: 'Place the front and back of a card on one A4 page.',
    icon: IdCard,
    to: '/id',
    tint: 'from-primary-50 to-primary-100',
    soft: 'bg-sky-50 text-sky-700',
  },
  { id: 'studio', title: 'Enhance & Sign PDF', desc: 'Clean dark PDF pages and place a drawn or uploaded signature on any page.', icon: PenLine, to: '/pdf/studio', tint: 'from-primary-50 to-primary-100' },
  {
    id: 'merge',
    title: 'PDF Merge & Compress',
    desc: 'Combine PDFs or photos, reorder pages and reduce file size.',
    icon: FileStack,
    to: '/pdf/merge',
    tint: 'from-primary-50 to-primary-100',
    soft: 'bg-amber-50 text-amber-700',
  },
];

const HIGHLIGHTS = [
  { icon: Crop, title: '4-corner perspective crop', desc: 'Adjust each corner to straighten a page.' },
  { icon: Sparkles, title: 'Crystal Clear scan', desc: 'Reduce uneven lighting and make text easier to read.' },
  { icon: Contrast, title: 'B&W adaptive threshold', desc: 'Convert documents to black and white.' },
  { icon: FileDown, title: 'Clean PDF export', desc: 'Choose a page size and export without a watermark.' },
  { icon: ShieldCheck, title: 'Stays on your device', desc: 'Scans are saved locally. Cloud sync is optional.' },
  { icon: Grid2x2, title: 'Batch & multi-page', desc: 'Import images, reorder pages and apply filters in batches.' },
];

export default function ToolsPage() {
  const navigate = useNavigate();
  const { queueImport } = useImportQueue();

  return (
    <div className="animate-fade-up">
      <div className="mb-5">
        <h1 className="text-[22px] font-semibold tracking-tight text-ink md:text-[26px]">Tools</h1>
        <p className="mt-0.5 text-sm text-ink-500">Scan, edit and prepare your documents.</p>
      </div>

      <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-3">
        {TOOLS.map((t) => (
          <button
            key={t.id}
            type="button"
            data-testid={`tool-${t.id}`}
            onClick={() => {
              if (t.to === '/scan') queueImport(null);
              navigate(t.to);
            }}
            className="card group relative flex flex-col items-start gap-3 p-5 text-left transition-all duration-200 hover:-translate-y-0.5 hover:shadow-lift active:scale-[0.99]"
          >
            <span className={`flex h-12 w-12 items-center justify-center rounded-xl bg-gradient-to-br ${t.tint} ${t.id === 'scan' ? 'text-white shadow-soft' : 'text-primary-700'}`}>
              <t.icon size={24} strokeWidth={2} />
            </span>
            <span className="flex-1">
              <span className="flex items-center gap-2">
                <span className="text-base font-semibold text-ink">{t.title}</span>
              </span>
              <span className="mt-1 block text-[13px] leading-relaxed text-ink-500">{t.desc}</span>
            </span>
            <span className="inline-flex items-center gap-1.5 text-[13px] font-bold text-primary-600 transition-transform group-hover:translate-x-0.5">
              Open tool <ArrowRight size={15} />
            </span>
          </button>
        ))}
      </div>

      <div className="mt-8">
        <h2 className="section-title mb-3">Scanning essentials</h2>
        <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-3">
          {HIGHLIGHTS.map((h) => (
            <div key={h.title} className="flex items-start gap-3 rounded-2xl border border-ink-100 bg-white/70 p-4">
              <span className="flex h-9 w-9 shrink-0 items-center justify-center rounded-xl bg-primary-50 text-primary">
                <h.icon size={18} />
              </span>
              <div>
                <p className="text-[13.5px] font-bold text-ink">{h.title}</p>
                <p className="mt-0.5 text-[12px] leading-relaxed text-ink-500">{h.desc}</p>
              </div>
            </div>
          ))}
        </div>
      </div>
    </div>
  );
}
