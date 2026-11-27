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

  useEffect(() => {
    if (!open) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') setOpen(false);
    };
    const onMouseDown = (e: MouseEvent) => {
      if (containerRef.current && !containerRef.current.contains(e.target as Node)) {
        setOpen(false);
      }
    };
    window.addEventListener('keydown', onKeyDown);
    document.addEventListener('mousedown', onMouseDown);
    return () => {
      window.removeEventListener('keydown', onKeyDown);
      document.removeEventListener('mousedown', onMouseDown);
    };
  }, [open]);

  return (
    <div className="relative inline-block" ref={containerRef}>
      <button
        type="button"
        aria-expanded={open}
        aria-haspopup="true"
        aria-label={label}
        onClick={() => setOpen((prev) => !prev)}
        className="inline-flex items-center gap-1 rounded-lg border border-slate-200 bg-slate-50 px-2 py-1 text-xs font-medium text-slate-700 hover:border-indigo-300 hover:bg-indigo-50/60 hover:text-indigo-700 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-indigo-500 transition-colors"
      >
        <HelpCircle className="h-3.5 w-3.5 shrink-0 text-indigo-600" aria-hidden="true" />
        {showLabel && <span>{label}</span>}
      </button>

      {open && (
        <div
          role="region"
          aria-label={title}
          className={`absolute top-full z-40 mt-2 w-80 max-w-[calc(100vw-2rem)] rounded-2xl border border-slate-200 bg-white p-4 shadow-xl space-y-2.5 text-xs ${
            align === 'left' ? 'left-0' : 'right-0'
          }`}
        >
          <div className="flex items-center justify-between gap-2 border-b border-slate-100 pb-2">
            <h3 className="font-bold text-slate-900">{title}</h3>
            <button
              type="button"
              aria-label={t.common.close}
              onClick={() => setOpen(false)}
              className="rounded-md p-1 text-slate-500 hover:bg-slate-100 hover:text-slate-900 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-indigo-500"
            >
              <X className="h-3.5 w-3.5" />
            </button>
          </div>

          <dl className="space-y-2">
            {items.map((item) => (
              <div key={item.term} className="space-y-0.5">
                <dt className="font-semibold text-indigo-700">{item.term}</dt>
                <dd className="leading-relaxed text-slate-600">{item.desc}</dd>
              </div>
            ))}
          </dl>

          {footer && (
            <div className="border-t border-slate-100 pt-2 text-xs text-slate-600 font-medium">
              {footer}
            </div>
          )}
        </div>
      )}
    </div>
  );
}
