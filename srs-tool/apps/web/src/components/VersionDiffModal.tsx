import { useEffect, useRef, useState } from 'react';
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
  const modalRef = useDialogFocusTrap(open && pendingRevertVer === null);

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

  const diffOps = diffStatements
    ? computeWordDiff(diffStatements.v1_statement, diffStatements.v2_statement)
    : [];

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
          className="flex max-h-[85vh] w-full max-w-3xl flex-col rounded-2xl border border-slate-200 bg-white shadow-2xl focus:outline-none"
        >
          <div className="flex items-center justify-between border-b border-slate-200 px-5 py-4">
            <div className="flex items-center gap-2">
              <History className="h-5 w-5 text-indigo-600" />
              <h2 id="version-diff-title" className="text-base font-semibold text-slate-900">
                {t.requirements.diffTitle}
              </h2>
            </div>
            <button
              type="button"
              aria-label={t.common.close}
              onClick={onClose}
              className="inline-flex min-h-9 min-w-9 items-center justify-center rounded-lg text-slate-600 hover:bg-slate-100 hover:text-slate-900 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-indigo-500"
            >
              <X className="h-4 w-4" />
            </button>
          </div>

          <div className="flex-1 space-y-4 overflow-y-auto p-5">
            {error && (
              <div
                role="alert"
                className="flex items-start gap-2 rounded-xl border border-rose-200 bg-rose-50 p-3 text-xs text-rose-800"
              >
                <ShieldAlert className="mt-0.5 h-4 w-4 shrink-0 text-rose-600" />
                <div>
                  <div className="font-semibold">{error.title}</div>
                  {error.hint && <div className="mt-0.5 text-rose-700">{error.hint}</div>}
                </div>
              </div>
            )}

            {versions.length > 0 && (
              <div className="flex flex-wrap items-center gap-3 rounded-xl border border-slate-200 bg-slate-50 p-3 text-xs">
                <span className="font-medium text-slate-700">{t.requirements.compareVersions}:</span>
                <select
                  aria-label={`${t.requirements.compareVersions} (${t.requirements.versionLabel} 1)`}
                  value={fromVer}
                  onChange={(e) => setFromVer(Number(e.target.value))}
                  className="rounded-lg border border-slate-300 bg-white px-2.5 py-1 text-slate-800"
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
                  aria-label={`${t.requirements.compareVersions} (${t.requirements.versionLabel} 2)`}
                  value={toVer}
                  onChange={(e) => setToVer(Number(e.target.value))}
                  className="rounded-lg border border-slate-300 bg-white px-2.5 py-1 text-slate-800"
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
              <div className="flex items-center justify-center gap-2 rounded-xl border border-slate-200 bg-slate-50 p-6 text-xs text-slate-600">
                <Loader2 className="h-4 w-4 animate-spin text-indigo-600" />
                <span>{t.common.loading}</span>
              </div>
            ) : diffStatements ? (
              <div className="grid gap-3 md:grid-cols-2">
                <div className="rounded-xl border border-rose-200 bg-rose-50/60 p-3.5 text-xs space-y-1.5">
                  <div className="font-mono font-semibold text-rose-700">v{fromVer}</div>
                  <p className="text-sm leading-relaxed text-slate-800">
                    {diffOps
                      .filter((op) => op.kind !== 'added')
                      .map((op, i) => (
                        <span
                          key={i}
                          className={
                            op.kind === 'removed'
                              ? 'mx-0.5 rounded bg-rose-200/80 px-1 text-rose-900 line-through'
                              : 'mr-1'
                          }
                        >
                          {op.token}
                        </span>
                      ))}
                  </p>
                </div>
                <div className="rounded-xl border border-emerald-200 bg-emerald-50/60 p-3.5 text-xs space-y-1.5">
                  <div className="font-mono font-semibold text-emerald-700">v{toVer}</div>
                  <p className="text-sm leading-relaxed text-slate-800">
                    {diffOps
                      .filter((op) => op.kind !== 'removed')
                      .map((op, i) => (
                        <span
                          key={i}
                          className={
                            op.kind === 'added'
                              ? 'mx-0.5 rounded bg-emerald-200/80 px-1 font-semibold text-emerald-900'
                              : 'mr-1'
                          }
                        >
                          {op.token}
                        </span>
                      ))}
                  </p>
                </div>
              </div>
            ) : null}

            <div className="divide-y divide-slate-200 rounded-xl border border-slate-200 bg-white">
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
                          <span className="font-mono font-semibold text-indigo-700 tabular-nums">
                            {t.requirements.versionLabel} v{v.version}
                          </span>
                          <span className="text-slate-600">
                            {t.requirements.changedBy}: {v.changedBy}
                          </span>
                          <span className="text-slate-600 tabular-nums">
                            {new Date(v.createdAt).toLocaleString(locale === 'vi' ? 'vi-VN' : 'en-US')}
                          </span>
                        </div>
                        <p className="text-slate-800">{stmt}</p>
                      </div>
                      <button
                        type="button"
                        disabled={reverting}
                        onClick={() => setPendingRevertVer(v.version)}
                        className="inline-flex shrink-0 items-center gap-1 rounded-lg border border-slate-200 bg-slate-50 px-2.5 py-1.5 font-medium text-slate-700 hover:border-indigo-300 hover:bg-indigo-50 hover:text-indigo-700 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-indigo-500"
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
