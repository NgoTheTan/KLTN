import { useEffect, useRef, useState } from 'react';
import { HelpCircle, X } from 'lucide-react';
import { useI18n } from '../i18n/I18nProvider';

export interface HelpPopoverItem {
  term: string;
  desc: string;
}

interface HelpPopoverProps {
  label: string;
  title: string;
  items: HelpPopoverItem[];
  footer?: string;
  showLabel?: boolean;
  align?: 'left' | 'right';
}

export function HelpPopover({
  label,
  title,
  items,
  footer,
  showLabel = false,
  align = 'right',
}: HelpPopoverProps) {
  const { t } = useI18n();
  const [open, setOpen] = useState(false);
  const containerRef = useRef<HTMLDivElement | null>(null);
  const triggerRef = useRef<HTMLButtonElement | null>(null);
  const panelRef = useRef<HTMLDivElement | null>(null);

  useEffect(() => {
    if (!open) return;
    panelRef.current?.focus();
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        setOpen(false);
        triggerRef.current?.focus();
      }
    };
    const onPointerDown = (e: PointerEvent) => {
      if (containerRef.current && !containerRef.current.contains(e.target as Node)) {
        setOpen(false);
      }
    };
    window.addEventListener('keydown', onKeyDown);
    document.addEventListener('pointerdown', onPointerDown);
    return () => {
      window.removeEventListener('keydown', onKeyDown);
      document.removeEventListener('pointerdown', onPointerDown);
    };
  }, [open]);

  const closePopover = () => {
    setOpen(false);
    triggerRef.current?.focus();
  };

  return (
    <div className="relative inline-block" ref={containerRef}>
      <button
        ref={triggerRef}
        type="button"
        aria-expanded={open}
        aria-haspopup="dialog"
        aria-label={label}
        onClick={() => setOpen((prev) => !prev)}
        className="inline-flex min-h-11 min-w-11 sm:min-h-8 sm:min-w-8 items-center justify-center gap-1.5 rounded-lg border border-border-subtle bg-surface-subtle px-2.5 py-1 text-xs font-medium text-ink hover:border-accent-border hover:bg-accent-soft hover:text-accent-ink focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent transition-colors"
      >
        <HelpCircle className="h-3.5 w-3.5 shrink-0 text-accent" aria-hidden="true" />
        {showLabel && <span>{label}</span>}
      </button>

      {open && (
        <div
          ref={panelRef}
          tabIndex={-1}
          role="dialog"
          aria-modal="false"
          aria-label={title}
          className={`fixed inset-x-4 top-20 z-40 max-h-[calc(100dvh-6rem)] overflow-y-auto sm:absolute sm:inset-x-auto sm:top-full sm:mt-2 sm:max-h-[70vh] sm:w-80 max-w-[calc(100vw-2rem)] rounded-2xl border border-border-subtle bg-surface p-4 shadow-xl space-y-2.5 text-[13px] focus:outline-none ${
            align === 'left' ? 'sm:left-0' : 'sm:right-0'
          }`}
        >
          <div className="flex items-center justify-between gap-2 border-b border-border-subtle pb-2">
            <h2 className="font-bold text-ink text-sm">{title}</h2>
            <button
              type="button"
              aria-label={t.common.close}
              onClick={closePopover}
              className="inline-flex min-h-9 min-w-9 sm:min-h-8 sm:min-w-8 items-center justify-center rounded-md text-ink-muted hover:bg-surface-subtle hover:text-ink focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-indigo-500"
            >
              <X className="h-4 w-4" />
            </button>
          </div>

          <dl className="space-y-2">
            {items.map((item) => (
              <div key={item.term} className="space-y-0.5">
                <dt className="font-semibold text-accent-ink">{item.term}</dt>
                <dd className="leading-relaxed text-ink-muted">{item.desc}</dd>
              </div>
            ))}
          </dl>

          {footer && (
            <div className="border-t border-border-subtle pt-2 text-xs text-ink-muted font-medium">
              {footer}
            </div>
          )}
        </div>
      )}
    </div>
  );
}
