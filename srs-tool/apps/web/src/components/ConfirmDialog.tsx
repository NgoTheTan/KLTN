import { useEffect } from 'react';
import { AlertTriangle, ShieldAlert, X } from 'lucide-react';
import { useDialogFocusTrap } from '../hooks/useDialogFocusTrap';
import { useI18n } from '../i18n/I18nProvider';

interface ConfirmDialogProps {
  open: boolean;
  title: string;
  message: string;
  confirmLabel: string;
  cancelLabel?: string;
  tone?: 'danger' | 'warning' | 'primary';
  busy?: boolean;
  error?: { title: string; hint?: string } | null;
  onConfirm: () => void;
  onCancel: () => void;
}

export function ConfirmDialog({
  open,
  title,
  message,
  confirmLabel,
  cancelLabel,
  tone = 'danger',
  busy = false,
  error = null,
  onConfirm,
  onCancel,
}: ConfirmDialogProps) {
  const { t } = useI18n();
  const dialogRef = useDialogFocusTrap(open);

  useEffect(() => {
    if (!open) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape' && !busy) {
        onCancel();
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [open, busy, onCancel]);

  if (!open) return null;

  const confirmBtnCls =
    tone === 'danger'
      ? 'bg-rose-600 hover:bg-rose-700 focus-visible:ring-rose-500'
      : tone === 'warning'
        ? 'bg-warning hover:bg-amber-800 focus-visible:ring-amber-600'
        : 'bg-accent hover:bg-accent-hover focus-visible:ring-indigo-500';

  const iconBgCls =
    tone === 'danger'
      ? 'bg-rose-100 text-danger-ink'
      : tone === 'warning'
        ? 'bg-amber-100 text-amber-700'
        : 'bg-indigo-100 text-accent-ink';

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/45 p-4 backdrop-blur-xs"
      role="dialog"
      aria-modal="true"
      aria-labelledby="confirm-dialog-title"
      onClick={(e) => {
        if (e.target === e.currentTarget && !busy) onCancel();
      }}
    >
      <div
        ref={dialogRef}
        tabIndex={-1}
        className="w-full max-w-md max-h-[90vh] overflow-y-auto rounded-2xl border border-border-subtle bg-surface p-6 shadow-2xl space-y-4 focus:outline-none"
      >
        <div className="flex items-start justify-between gap-3">
          <div className="flex items-start gap-3">
            <div className={`flex h-9 w-9 shrink-0 items-center justify-center rounded-xl ${iconBgCls}`}>
              <AlertTriangle className="h-4.5 w-4.5" />
            </div>
            <div>
              <h2 id="confirm-dialog-title" className="text-base font-bold text-ink">
                {title}
              </h2>
              <p className="mt-1 text-[13px] leading-relaxed text-ink-muted">{message}</p>
            </div>
          </div>
          <button
            type="button"
            disabled={busy}
            onClick={onCancel}
            aria-label={t.common.close}
            className="inline-flex min-h-9 min-w-9 items-center justify-center rounded-lg text-ink-muted hover:bg-surface-subtle hover:text-ink focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-indigo-500 disabled:opacity-50"
          >
            <X className="h-4 w-4" />
          </button>
        </div>

        {error && (
          <div
            role="alert"
            className="flex items-start gap-2 rounded-xl border border-danger-border bg-danger-soft p-3 text-xs text-danger-ink"
          >
            <ShieldAlert className="mt-0.5 h-4 w-4 shrink-0 text-danger" />
            <div>
              <div className="font-semibold">{error.title}</div>
              {error.hint && <div className="mt-0.5 text-danger-ink">{error.hint}</div>}
            </div>
          </div>
        )}

        <div className="flex justify-end gap-2 border-t border-border-subtle pt-3">
          <button
            type="button"
            disabled={busy}
            onClick={onCancel}
            className="rounded-xl border border-border-control bg-surface px-4 py-2 text-xs font-medium text-ink hover:bg-canvas focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-indigo-500 disabled:opacity-50"
          >
            {cancelLabel ?? t.common.cancel}
          </button>
          <button
            type="button"
            disabled={busy}
            onClick={onConfirm}
            className={`rounded-xl px-4 py-2 text-xs font-semibold text-white focus-visible:outline-none focus-visible:ring-2 disabled:opacity-50 ${confirmBtnCls}`}
          >
            {busy ? t.common.loading : confirmLabel}
          </button>
        </div>
      </div>
    </div>
  );
}
