import { cn } from '../lib/utils.js';

/** Hoque Scanner brand mark: teal rounded square with scan-corner brackets. */
export function LogoMark({ size = 36, className = '' }) {
  return (
    <span
      className={cn('inline-flex shrink-0 items-center justify-center rounded-[30%] bg-gradient-to-br from-primary-400 to-primary-600 text-white shadow-[0_6px_16px_-8px_rgba(25,181,150,0.9)]', className)}
      style={{ width: size, height: size }}
      aria-hidden="true"
    >
      <svg viewBox="0 0 64 64" width={size * 0.66} height={size * 0.66} fill="none">
        <path d="M18 22V18a4 4 0 0 1 4-4h4M38 14h4a4 4 0 0 1 4 4v4M46 42v4a4 4 0 0 1-4 4h-4M26 50h-4a4 4 0 0 1-4-4v-4" stroke="currentColor" strokeWidth="4.4" strokeLinecap="round" />
        <path d="M21 32h22" stroke="currentColor" strokeWidth="4.4" strokeLinecap="round" />
        <path d="M26 24.5h12M26 39.5h8" stroke="currentColor" strokeWidth="3.2" strokeLinecap="round" opacity=".8" />
      </svg>
    </span>
  );
}

export function Logo({ compact = false, className = '' }) {
  return (
    <span className={cn('inline-flex items-center gap-2.5', className)}>
      <LogoMark size={compact ? 32 : 38} />
      <span className="leading-none">
        <span className={cn('block font-extrabold tracking-tight text-ink', compact ? 'text-[17px]' : 'text-[19px]')}>
          Hoque<span className="text-primary"> Scanner</span>
        </span>
        {!compact && <span className="mt-1 block text-[11px] font-medium tracking-wide text-ink-400">Clean scans · Zero watermarks</span>}
      </span>
    </span>
  );
}
