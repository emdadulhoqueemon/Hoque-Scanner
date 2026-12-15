import { useCallback } from 'react';
import { RotateCcw } from 'lucide-react';
import { SlidersHorizontal, Sparkles, Contrast, Droplets, Image as ImageIcon } from 'lucide-react';
import { FILTERS } from '../lib/constants.js';
import { cn } from '../lib/utils.js';

const FILTER_ICONS = {
  magic: Sparkles,
  bw: Contrast,
  gray: Droplets,
  original: ImageIcon,
};

/**
 * Filter selector with live thumbnails + manual fine-tune sliders.
 *
 * Props:
 *  - filter, onFilterChange
 *  - adjust: {brightness, contrast, sharpness}, onAdjustChange
 *  - thumbs: Record<filterId, dataUrl>
 *  - thumbsLoading: boolean
 *  - compact: boolean
 */
export default function FilterPanel({
  filter,
  onFilterChange,
  adjust,
  onAdjustChange,
  thumbs = {},
  thumbsLoading = false,
  className = '',
}) {
  const set = useCallback(
    (key, value) => {
      onAdjustChange({ ...adjust, [key]: value });
    },
    [adjust, onAdjustChange],
  );

  const dirty = (adjust.brightness || 0) !== 0 || (adjust.contrast || 0) !== 0 || (adjust.sharpness || 0) !== 0;

  return (
    <div className={cn('flex min-w-0 w-full max-w-full flex-col gap-4', className)}>
      {/* Filter thumbnails */}
      <div>
        <div className="mb-2 flex items-center justify-between">
          <h3 className="section-title">Enhance</h3>
          {thumbsLoading && <span className="text-[11px] font-medium text-ink-400">Updating previews…</span>}
        </div>
        <div className="no-scrollbar flex min-w-0 w-full max-w-full gap-2 overflow-x-auto pb-2" role="radiogroup" aria-label="Scanner filters">
          {FILTERS.map((f) => {
            const active = filter === f.id;
            const Icon = FILTER_ICONS[f.id] || Sparkles;
            return (
              <button
                key={f.id}
                type="button"
                role="radio"
                aria-checked={active}
                title={f.hint}
                data-testid={`filter-${f.id}`}
                onClick={() => onFilterChange(f.id)}
                className={cn(
                  'group flex w-20 min-w-[76px] shrink-0 flex-col items-center gap-1 rounded-xl border-2 p-1 pb-1.5 transition-all focus-visible:outline focus-visible:outline-2 focus-visible:outline-primary',
                  active ? 'border-primary bg-primary-50 shadow-[0_6px_16px_-10px_rgba(25,181,150,0.9)]' : 'border-transparent bg-ink-50/80 hover:border-ink-200',
                )}
              >
                <span className="relative block aspect-[3/4] w-full overflow-hidden rounded-lg bg-white shadow-soft">
                  {thumbs[f.id] ? (
                    <img src={thumbs[f.id]} alt="" className="h-full w-full object-cover" draggable="false" />
                  ) : (
                    <span className="flex h-full w-full items-center justify-center text-ink-300">
                      <Icon size={18} />
                    </span>
                  )}
                  {active && (
                    <span className="absolute right-1 top-1 flex h-4 w-4 items-center justify-center rounded-full bg-primary text-white shadow">
                      <svg width="10" height="10" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="3.5" strokeLinecap="round" strokeLinejoin="round"><path d="M20 6 9 17l-5-5" /></svg>
                    </span>
                  )}
                </span>
                <span className={cn('flex min-h-[26px] w-full items-center justify-center text-center text-[10.5px] font-bold leading-[1.15]', active ? 'text-primary-700' : 'text-ink-600')}>
                  {f.short || f.label}
                </span>
              </button>
            );
          })}
        </div>
        {filter === 'no-handwritten' && <p className="mt-2 text-xs text-amber-700">Fades coloured and light marks, including some printed content. Check the preview before saving.</p>}
      </div>

      {/* Manual fine-tuning */}
      <div>
        <div className="mb-1 flex items-center justify-between">
          <h3 className="section-title inline-flex items-center gap-1.5">
            <SlidersHorizontal size={13} /> Fine tune
          </h3>
          {dirty && (
            <button
              type="button"
              className="inline-flex items-center gap-1 text-[11.5px] font-bold text-primary-600 hover:text-primary-700"
              onClick={() => onAdjustChange({ brightness: 0, contrast: 0, sharpness: 0 })}
            >
              <RotateCcw size={12} /> Reset
            </button>
          )}
        </div>
        <div className="flex flex-col gap-2.5">
          <Slider label="Brightness" value={adjust.brightness || 0} min={-100} max={100} onChange={(v) => set('brightness', v)} testId="slider-brightness" />
          <Slider label="Contrast" value={adjust.contrast || 0} min={-100} max={100} onChange={(v) => set('contrast', v)} testId="slider-contrast" />
          <Slider label="Sharpness" value={adjust.sharpness || 0} min={0} max={100} onChange={(v) => set('sharpness', v)} testId="slider-sharpness" />
        </div>
      </div>
    </div>
  );
}

export function Slider({ label, value, min, max, step = 1, onChange, testId, disabled = false, format }) {
  const fill = ((value - min) / (max - min)) * 100;
  const display = format ? format(value) : value > 0 && min < 0 ? `+${value}` : `${value}`;
  return (
    <label className="block" data-testid={testId ? `${testId}-wrap` : undefined}>
      <span className="mb-0.5 flex items-center justify-between text-[12px]">
        <span className="font-semibold text-ink-600">{label}</span>
        <span className={cn('min-w-[34px] rounded-md px-1.5 py-0.5 text-right text-[11px] font-bold tabular-nums', value !== 0 ? 'bg-primary-50 text-primary-700' : 'text-ink-400')}>
          {display}
        </span>
      </span>
      <input
        type="range"
        min={min}
        max={max}
        step={step}
        value={value}
        disabled={disabled}
        aria-label={label}
        data-testid={testId}
        onChange={(e) => onChange(Number(e.target.value))}
        onDoubleClick={() => onChange(0)}
        style={{ '--fill': `${fill}%` }}
      />
    </label>
  );
}
