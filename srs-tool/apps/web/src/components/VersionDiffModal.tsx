import { useEffect, useMemo, useRef, useState } from 'react';
import { History, Loader2, RotateCcw, ShieldAlert, X } from 'lucide-react';
import { api, formatApiError, type RequirementVersionRecord } from '../api/client';
import { useDialogFocusTrap } from '../hooks/useDialogFocusTrap';
import { useI18n } from '../i18n/I18nProvider';
import { ConfirmDialog } from './ConfirmDialog';

interface VersionDiffModalProps {
  open: boolean;
  projectId: string;
  requirementId: string;
  versions: RequirementVersionRecord[];
  onClose: () => void;
  onReverted: () => void;
}

type DiffOp = { kind: 'same' | 'removed' | 'added'; token: string };

function computeWordDiff(oldText: string, newText: string): DiffOp[] {
  const a = oldText.trim() ? oldText.trim().split(/\s+/) : [];
  const b = newText.trim() ? newText.trim().split(/\s+/) : [];
  const m = a.length;
  const n = b.length;
  const dp: number[][] = Array.from({ length: m + 1 }, () => Array<number>(n + 1).fill(0));
  for (let i = m - 1; i >= 0; i--) {
    for (let j = n - 1; j >= 0; j--) {
      if (a[i] === b[j]) dp[i]![j] = 1 + dp[i + 1]![j + 1]!;
      else dp[i]![j] = Math.max(dp[i + 1]![j]!, dp[i]![j + 1]!);
    }
  }
  const ops: DiffOp[] = [];
  let i = 0;
  let j = 0;
  while (i < m && j < n) {
    if (a[i] === b[j]) {
      ops.push({ kind: 'same', token: a[i]! });
      i++;
      j++;
    } else if (dp[i + 1]![j]! >= dp[i]![j + 1]!) {
      ops.push({ kind: 'removed', token: a[i]! });
      i++;
    } else {
      ops.push({ kind: 'added', token: b[j]! });
      j++;
    }
  }
  while (i < m) ops.push({ kind: 'removed', token: a[i++]! });
  while (j < n) ops.push({ kind: 'added', token: b[j++]! });
  return ops;
}

export function VersionDiffModal({
  open,
  projectId,
  requirementId,
  versions,
  onClose,
  onReverted,
}: VersionDiffModalProps) {
  const { locale, t } = useI18n();
  const localeRef = useRef(locale);
  localeRef.current = locale;
  const [fromVer, setFromVer] = useState<number>(1);
  const [toVer, setToVer] = useState<number>(1);
  const [diffStatements, setDiffStatements] = useState<{
    v1_statement: string;
    v2_statement: string;
  } | null>(null);
  const [loadingDiff, setLoadingDiff] = useState(false);
  const [pendingRevertVer, setPendingRevertVer] = useState<number | null>(null);
  const [reverting, setReverting] = useState(false);
  const [error, setError] = useState<{ title: string; hint?: string } | null>(null);
  const modalRef = useDialogFocusTrap(open, pendingRevertVer !== null);

  useEffect(() => {
    if (!open) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape' && pendingRevertVer === null && !reverting) {
        onClose();
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [open, pendingRevertVer, reverting, onClose]);

  useEffect(() => {
    if (!open || versions.length === 0) return;
    const latest = versions[versions.length - 1]!.version;
    const prev = versions.length > 1 ? versions[versions.length - 2]!.version : latest;
    setFromVer(prev);
    setToVer(latest);
  }, [open, versions]);

  useEffect(() => {
    if (!open || versions.length === 0) return;
    let active = true;
    setLoadingDiff(true);
    api.requirements
      .diff(projectId, requirementId, fromVer, toVer)
      .then((res) => {
        if (!active) return;
        setDiffStatements(res.diff);
        setError(null);
      })
      .catch((err) => {
        if (!active) return;
        setDiffStatements(null);
        setError(formatApiError(err, localeRef.current));
      })
      .finally(() => {
        if (active) setLoadingDiff(false);
      });
    return () => {
      active = false;
    };
  }, [open, projectId, requirementId, fromVer, toVer, versions.length]);

  const diffOps = useMemo(
    () =>
      diffStatements
        ? computeWordDiff(diffStatements.v1_statement, diffStatements.v2_statement)
        : [],
    [diffStatements],
  );

  if (!open) return null;

  const confirmRevert = async () => {
    if (pendingRevertVer === null) return;
    setReverting(true);
    setError(null);
    try {
      await api.requirements.revert(projectId, requirementId, pendingRevertVer);
      setPendingRevertVer(null);
      onReverted();
      onClose();
    } catch (err) {
      setError(formatApiError(err, locale));
      setPendingRevertVer(null);
    } finally {
      setReverting(false);
    }
  };

  return (
    <>
      <div
        className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/40 p-4 backdrop-blur-xs"
        role="dialog"
        aria-modal="true"
        aria-labelledby="version-diff-title"
        onClick={(e) => {
          if (e.target === e.currentTarget && pendingRevertVer === null && !reverting) {
            onClose();
          }
        }}
      >
        <div
          ref={modalRef}
          tabIndex={-1}
          className="flex max-h-[85vh] w-full max-w-3xl flex-col rounded-2xl border border-border-subtle bg-surface shadow-2xl focus:outline-none"
        >
          <div className="flex items-center justify-between border-b border-border-subtle px-5 py-4">
            <div className="flex items-center gap-2">
              <History className="h-5 w-5 text-accent" />
              <h2 id="version-diff-title" className="text-base font-semibold text-ink">
                {t.requirements.diffTitle}
              </h2>
            </div>
            <button
              type="button"
              aria-label={t.common.close}
              onClick={onClose}
              className="inline-flex min-h-9 min-w-9 items-center justify-center rounded-lg text-ink-muted hover:bg-surface-subtle hover:text-ink focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-indigo-500"
            >
              <X className="h-4 w-4" />
            </button>
          </div>

          <div className="flex-1 space-y-4 overflow-y-auto p-5">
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

            {versions.length > 0 && (
              <div className="flex flex-wrap items-center gap-3 rounded-xl border border-border-subtle bg-canvas p-3 text-xs">
                <span className="font-medium text-ink">{t.requirements.compareVersions}:</span>
                <select
                  id="diff-from-version"
                  name="fromVersion"
                  aria-label={`${t.requirements.compareVersions} (${t.requirements.versionLabel} 1)`}
                  value={fromVer}
                  onChange={(e) => setFromVer(Number(e.target.value))}
                  className="rounded-lg border border-border-control bg-surface px-2.5 py-1 text-ink"
                >
                  {versions.map((v) => (
                    <option key={v.version} value={v.version}>
                      v{v.version}
                    </option>
                  ))}
                </select>
                <span className="text-slate-400" aria-hidden="true">
                  →
                </span>
                <select
                  id="diff-to-version"
                  name="toVersion"
                  aria-label={`${t.requirements.compareVersions} (${t.requirements.versionLabel} 2)`}
                  value={toVer}
                  onChange={(e) => setToVer(Number(e.target.value))}
                  className="rounded-lg border border-border-control bg-surface px-2.5 py-1 text-ink"
                >
                  {versions.map((v) => (
                    <option key={v.version} value={v.version}>
                      v{v.version}
                    </option>
                  ))}
                </select>
              </div>
            )}

            {loadingDiff ? (
              <div className="flex items-center justify-center gap-2 rounded-xl border border-border-subtle bg-canvas p-6 text-xs text-ink-muted">
                <Loader2 className="h-4 w-4 animate-spin motion-reduce:animate-none text-accent" />
                <span>{t.common.loading}</span>
              </div>
            ) : diffStatements ? (
              <div className="grid gap-3 md:grid-cols-2">
                <div className="rounded-xl border border-danger-border bg-danger-soft/60 p-3.5 text-xs space-y-1.5">
                  <div className="font-mono font-semibold text-danger-ink">v{fromVer}</div>
                  <p className="text-sm leading-relaxed text-ink">
                    {diffOps
                      .filter((op) => op.kind !== 'added')
                      .map((op, i) =>
                        op.kind === 'removed' ? (
                          <del
                            key={i}
                            className="mx-0.5 rounded bg-rose-200/80 px-1 text-rose-900 line-through"
                          >
                            {op.token}
                          </del>
                        ) : (
                          <span key={i} className="mr-1">
                            {op.token}
                          </span>
                        ),
                      )}
                  </p>
                </div>
                <div className="rounded-xl border border-success-border bg-success-soft/60 p-3.5 text-xs space-y-1.5">
                  <div className="font-mono font-semibold text-success-ink">v{toVer}</div>
                  <p className="text-sm leading-relaxed text-ink">
                    {diffOps
                      .filter((op) => op.kind !== 'removed')
                      .map((op, i) =>
                        op.kind === 'added' ? (
                          <ins
                            key={i}
                            className="mx-0.5 rounded bg-emerald-200/80 px-1 font-semibold text-emerald-900 no-underline"
                          >
                            {op.token}
                          </ins>
                        ) : (
                          <span key={i} className="mr-1">
                            {op.token}
                          </span>
                        ),
                      )}
                  </p>
                </div>
              </div>
            ) : null}

            <div className="divide-y divide-border-subtle rounded-xl border border-border-subtle bg-surface">
              {versions
                .slice()
                .reverse()
                .map((v) => {
                  const stmt = String(
                    (v.snapshot as Record<string, unknown>)?.statement ?? '',
                  );
                  return (
                    <div
                      key={v.version}
                      className="flex flex-wrap items-center justify-between gap-3 p-3.5 text-xs"
                    >
                      <div className="min-w-0 flex-1 space-y-1">
                        <div className="flex flex-wrap items-center gap-2">
                          <span className="font-mono font-semibold text-accent-ink tabular-nums">
                            {t.requirements.versionLabel} v{v.version}
                          </span>
                          <span className="text-ink-muted">
                            {t.requirements.changedBy}: {v.changedBy}
                          </span>
                          <span className="text-ink-muted tabular-nums">
                            {new Date(v.createdAt).toLocaleString(locale === 'vi' ? 'vi-VN' : 'en-US')}
                          </span>
                        </div>
                        <p className="text-ink">{stmt}</p>
                      </div>
                      <button
                        type="button"
                        disabled={reverting}
                        onClick={() => setPendingRevertVer(v.version)}
                        className="inline-flex shrink-0 items-center gap-1 rounded-lg border border-border-subtle bg-canvas px-2.5 py-1.5 font-medium text-ink hover:border-indigo-300 hover:bg-accent-soft hover:text-accent-ink focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-indigo-500"
                      >
                        <RotateCcw className="h-3.5 w-3.5" />
                        {t.requirements.revertToVersion}
                      </button>
                    </div>
                  );
                })}
            </div>
          </div>
        </div>
      </div>

      <ConfirmDialog
        open={pendingRevertVer !== null}
        title={`${t.requirements.confirmRevertTitle} (v${pendingRevertVer ?? ''})`}
        message={t.requirements.confirmRevertMsg}
        confirmLabel={t.requirements.revertToVersion}
        tone="warning"
        busy={reverting}
        onConfirm={confirmRevert}
        onCancel={() => setPendingRevertVer(null)}
      />
    </>
  );
}
