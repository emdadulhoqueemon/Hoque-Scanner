import { useEffect, useId, useRef } from 'react';
import { createPortal } from 'react-dom';
import { X, CheckCircle2, AlertTriangle, Info, LoaderCircle } from 'lucide-react';
import { cn } from '../lib/utils.js';

/* ------------------------------------------------------------------ */
/* Spinner                                                              */
/* ------------------------------------------------------------------ */
export function Spinner({ className = '', size = 18 }) {
  return <LoaderCircle size={size} className={cn('animate-spin', className)} aria-hidden="true" />;
}

/* ------------------------------------------------------------------ */
/* Modal / bottom sheet                                                 */
/* ------------------------------------------------------------------ */
export function Modal({ open, onClose, title, children, footer, size = 'md', sheetOnMobile = true, hideClose = false }) {
  const titleId = useId();
  const panelRef = useRef(null);
  const closeRef = useRef(onClose);
  closeRef.current = onClose;

  useEffect(() => {
    if (!open) return undefined;
    const previousFocus = document.activeElement;
    const onKey = (e) => {
      const panel = panelRef.current;
      const dialogs = document.querySelectorAll('[role="dialog"][aria-modal="true"]');
      if (!panel || dialogs[dialogs.length - 1] !== panel.parentElement) return;
      if (e.key === 'Escape' && closeRef.current) { e.preventDefault(); closeRef.current(); }
      if (e.key !== 'Tab') return;
      const focusable = [...panel.querySelectorAll('a[href], button:not([disabled]), input:not([disabled]), select:not([disabled]), textarea:not([disabled]), [tabindex]:not([tabindex="-1"])')]
        .filter(el => el.getClientRects().length > 0);
      if (!focusable.length) { e.preventDefault(); panel.focus(); return; }
      const first = focusable[0], last = focusable[focusable.length - 1];
      if (e.shiftKey && (document.activeElement === first || !panel.contains(document.activeElement) || document.activeElement === panel)) { e.preventDefault(); last.focus(); }
      else if (!e.shiftKey && (document.activeElement === last || !panel.contains(document.activeElement))) { e.preventDefault(); first.focus(); }
    };
    document.addEventListener('keydown', onKey);
    const prevOverflow = document.body.style.overflow;
    document.body.style.overflow = 'hidden';
    const t = setTimeout(() => {
      const el = panelRef.current?.querySelector('[data-autofocus]') || panelRef.current;
      el?.focus?.({ preventScroll: true });
    }, 30);
    return () => {
      clearTimeout(t);
      document.removeEventListener('keydown', onKey);
      document.body.style.overflow = prevOverflow;
      if (previousFocus?.isConnected) previousFocus.focus?.({ preventScroll: true });
    };
  }, [open]);

  if (!open) return null;

  const sizes = {
    sm: 'sm:max-w-sm',
    md: 'sm:max-w-md',
    lg: 'sm:max-w-lg',
    xl: 'sm:max-w-2xl',
    xxl: 'sm:max-w-4xl',
    full: 'sm:max-w-[min(96vw,1200px)]',
  };

  // A portal keeps the fixed backdrop viewport-relative even inside transformed pages.
  return createPortal(
    <div className={cn('fixed inset-0 z-[70] flex justify-center md:items-center md:p-4', sheetOnMobile ? 'items-end' : 'items-center p-4')} role="dialog" aria-modal="true" aria-labelledby={title ? titleId : undefined}>
      <button
        type="button"
        aria-label="Close dialog"
        className="absolute inset-0 bg-ink/45 backdrop-blur-xs animate-fade-in"
        onClick={onClose}
        tabIndex={-1}
      />
      <div
        ref={panelRef}
        tabIndex={-1}
        className={cn(
          'relative flex max-h-[88vh] max-h-[88dvh] w-full flex-col overflow-hidden bg-white shadow-lift outline-none animate-sheet-up md:animate-pop-in',
          sheetOnMobile ? 'rounded-t-3xl md:rounded-3xl' : 'rounded-3xl',
          'md:max-h-[85vh] md:max-h-[85dvh]',
          sizes[size] || sizes.md,
        )}
      >
        {(title || !hideClose) && (
          <div className="flex shrink-0 items-center justify-between gap-3 border-b border-ink-100 px-5 py-4">
            {title ? (
              <h2 id={titleId} className="text-base font-bold text-ink">
                {title}
              </h2>
            ) : (
              <span />
            )}
            {!hideClose && (
              <button type="button" className="icon-btn -mr-2 h-9 w-9" onClick={onClose} aria-label="Close">
                <X size={20} />
              </button>
            )}
          </div>
        )}
        <div className={cn("min-h-0 flex-1 overflow-y-auto px-5 py-4", !footer && "pb-[calc(1.5rem+env(safe-area-inset-bottom,0px))]")}>{children}</div>
        {footer && <div className="shrink-0 border-t border-ink-100 bg-white px-5 pb-[calc(1.5rem+env(safe-area-inset-bottom,0px))] pt-3 md:pb-4">{footer}</div>}
      </div>
    </div>,
    document.body,
  );
}

/* ------------------------------------------------------------------ */
/* Confirm dialog                                                       */
/* ------------------------------------------------------------------ */
export function ConfirmDialog({ open, title, message, confirmLabel = 'Confirm', cancelLabel = 'Cancel', danger = false, onConfirm, onCancel, busy = false }) {
  return (
    <Modal
      open={open}
      onClose={busy ? undefined : onCancel}
      title={title}
      size="sm"
      footer={
        <div className="flex gap-2">
          <button type="button" className="btn-white flex-1" onClick={onCancel} disabled={busy}>
            {cancelLabel}
          </button>
          <button
            type="button"
            className={cn('flex-1', danger ? 'btn bg-rose-500 text-white hover:bg-rose-600' : 'btn-primary')}
            onClick={onConfirm}
            disabled={busy}
            data-autofocus
          >
            {busy ? <Spinner size={16} /> : null}
            {confirmLabel}
          </button>
        </div>
      }
    >
      <p className="text-sm leading-relaxed text-ink-600">{message}</p>
    </Modal>
  );
}

/* ------------------------------------------------------------------ */
/* Toast host                                                          */
/* ------------------------------------------------------------------ */
export function ToastHost({ toasts, onDismiss }) {
  return (
    <div className="pointer-events-none fixed inset-x-0 top-[calc(4.5rem+env(safe-area-inset-top,0px))] z-[90] flex flex-col items-center gap-2 px-3 md:top-5" aria-live="polite">
      {toasts.map((t) => {
        const tone = t.tone || 'default';
        return (
          <div
            key={t.id}
            className={cn(
              'pointer-events-auto flex w-full max-w-md items-center gap-2.5 rounded-2xl px-4 py-3 text-sm font-medium shadow-lift animate-toast-in',
              tone === 'error' ? 'bg-rose-600 text-white' : tone === 'success' ? 'bg-ink text-white' : 'bg-ink text-white',
            )}
            role="status"
          >
            {tone === 'error' ? (
              <AlertTriangle size={17} className="shrink-0" />
            ) : tone === 'success' ? (
              <CheckCircle2 size={17} className="shrink-0 text-primary-300" />
            ) : (
              <Info size={17} className="shrink-0 text-primary-300" />
            )}
            <span className="min-w-0 flex-1 leading-snug">{t.message}</span>
            {t.action && (
              <button
                type="button"
                className="shrink-0 rounded-lg bg-white/15 px-2.5 py-1 text-xs font-bold uppercase tracking-wide hover:bg-white/25"
                onClick={() => {
                  t.action.onClick?.();
                  onDismiss(t.id);
                }}
              >
                {t.action.label}
              </button>
            )}
            <button type="button" onClick={() => onDismiss(t.id)} className="shrink-0 rounded-md p-1 opacity-70 hover:opacity-100" aria-label="Dismiss">
              <X size={14} />
            </button>
          </div>
        );
      })}
    </div>
  );
}

/* ------------------------------------------------------------------ */
/* Segmented control                                                    */
/* ------------------------------------------------------------------ */
export function Segmented({ options, value, onChange, size = 'md', className = '', ariaLabel }) {
  return (
    <div
      role="tablist"
      aria-label={ariaLabel}
      className={cn('inline-flex rounded-xl bg-ink-100/80 p-1', className)}
    >
      {options.map((opt) => {
        const active = opt.id === value;
        return (
          <button
            key={opt.id}
            type="button"
            role="tab"
            aria-selected={active}
            title={opt.hint}
            onClick={() => onChange(opt.id)}
            className={cn(
              'inline-flex flex-1 items-center justify-center gap-1.5 whitespace-nowrap rounded-lg font-semibold transition-all',
              size === 'sm' ? 'px-2.5 py-1.5 text-xs' : 'px-3.5 py-2 text-[13px]',
              active ? 'bg-white text-ink shadow-soft' : 'text-ink-500 hover:text-ink-700',
            )}
          >
            {opt.icon}
            {opt.label}
          </button>
        );
      })}
    </div>
  );
}

/* ------------------------------------------------------------------ */
/* Empty state                                                          */
/* ------------------------------------------------------------------ */
export function EmptyState({ icon, title, description, action, compact = false }) {
  return (
    <div className={cn('flex flex-col items-center justify-center rounded-2xl border border-dashed border-ink-200 bg-white/60 px-6 text-center', compact ? 'py-8' : 'py-14')}>
      {icon && <div className="mb-3 flex h-14 w-14 items-center justify-center rounded-2xl bg-primary-50 text-primary">{icon}</div>}
      <h3 className="text-[15px] font-bold text-ink">{title}</h3>
      {description && <p className="mt-1 max-w-sm text-sm leading-relaxed text-ink-500">{description}</p>}
      {action && <div className="mt-4">{action}</div>}
    </div>
  );
}

/* ------------------------------------------------------------------ */
/* Badge                                                                */
/* ------------------------------------------------------------------ */
export function Badge({ children, tone = 'default', className = '' }) {
  const tones = {
    default: 'bg-ink-100 text-ink-600',
    primary: 'bg-primary-50 text-primary-700',
    solid: 'bg-primary text-white',
    warn: 'bg-amber-50 text-amber-700',
    danger: 'bg-rose-50 text-rose-600',
  };
  return <span className={cn('chip', tones[tone] || tones.default, className)}>{children}</span>;
}

/* ------------------------------------------------------------------ */
/* Progress bar                                                         */
/* ------------------------------------------------------------------ */
export function ProgressBar({ value = 0, className = '' }) {
  const pct = Math.max(0, Math.min(100, value));
  return (
    <div className={cn('h-2 w-full overflow-hidden rounded-full bg-ink-100', className)} role="progressbar" aria-valuenow={Math.round(pct)} aria-valuemin={0} aria-valuemax={100}>
      <div className="h-full rounded-full bg-primary transition-[width] duration-300 ease-out" style={{ width: `${pct}%` }} />
    </div>
  );
}
