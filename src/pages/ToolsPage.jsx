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
    desc: 'Multi-page scanner with 4-corner perspective crop, Crystal Clear, B&W and grayscale filters.',
    icon: ScanLine,
    to: '/scan',
    tint: 'from-primary-400 to-primary-600',
    soft: 'bg-primary-50 text-primary-700',
    badge: 'Most used',
  },
  {
    id: 'id',
    title: 'ID Card Maker',
    desc: 'Front & back of NID, student ID or licence on a single 300-DPI A4 page, real card proportions.',
    icon: IdCard,
    to: '/id',
    tint: 'from-sky-400 to-blue-600',
    soft: 'bg-sky-50 text-sky-700',
  },
  { id: 'studio', title: 'Enhance & Sign PDF', desc: 'Clean dark PDF pages and place a drawn or uploaded signature on any page.', icon: PenLine, to: '/pdf/studio', tint: 'from-violet-400 to-purple-600' },
  {
    id: 'merge',
    title: 'PDF Merge & Compress',
    desc: 'Combine several PDFs or photos into one file, reorder pages and shrink size with one click.',
    icon: FileStack,
    to: '/pdf/merge',
    tint: 'from-amber-400 to-orange-500',
    soft: 'bg-amber-50 text-amber-700',
  },
];

const HIGHLIGHTS = [
  { icon: Crop, title: '4-corner perspective crop', desc: 'Drag corners with a live magnifier loupe — crooked pages become flat.' },
  { icon: Sparkles, title: 'Crystal Clear scan', desc: 'Local illumination normalisation erases shadows & yellow tint, keeps ink vivid.' },
  { icon: Contrast, title: 'B&W adaptive threshold', desc: 'Integral-image thresholding turns handwriting into razor-sharp black on white.' },
  { icon: FileDown, title: 'Clean PDF export', desc: 'A4 · Letter · Legal · Auto-fit, up to 300 DPI, zero watermarks, no ads.' },
  { icon: ShieldCheck, title: 'Stays on your device', desc: 'No uploads, no accounts. Documents are stored in your browser’s IndexedDB.' },
  { icon: Grid2x2, title: 'Batch & multi-page', desc: 'Import dozens of photos at once, reorder, rotate and apply a filter to all pages.' },
];

export default function ToolsPage() {
  const navigate = useNavigate();
  const { queueImport } = useImportQueue();

  return (
    <div className="animate-fade-up">
      <div className="mb-5">
        <h1 className="text-[22px] font-extrabold tracking-tight text-ink md:text-[26px]">Tools</h1>
        <p className="mt-0.5 text-sm text-ink-500">Everything you need to turn photos into clean, print-ready PDFs.</p>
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
            <span className={`flex h-12 w-12 items-center justify-center rounded-2xl bg-gradient-to-br ${t.tint} text-white shadow-[0_10px_20px_-10px_rgba(15,31,28,0.5)]`}>
              <t.icon size={23} strokeWidth={2.1} />
            </span>
            <span className="flex-1">
              <span className="flex items-center gap-2">
                <span className="text-[16px] font-extrabold text-ink">{t.title}</span>
                {t.badge && <span className="chip bg-primary-50 text-primary-700"><Sparkles size={11} /> {t.badge}</span>}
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
        <h2 className="section-title mb-3">Built for real assignments & official documents</h2>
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
