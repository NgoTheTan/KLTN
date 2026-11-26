import { useEffect, useState } from 'react';
import { History, RotateCcw, X } from 'lucide-react';
import { api, formatApiError, type RequirementVersionRecord } from '../api/client';
import { useI18n } from '../i18n/I18nProvider';

interface VersionDiffModalProps {
  open: boolean;
  projectId: string;
  requirementId: string;
  versions: RequirementVersionRecord[];
  onClose: () => void;
  onReverted: () => void;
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
  const [fromVer, setFromVer] = useState<number>(1);
  const [toVer, setToVer] = useState<number>(1);
  const [diffStatements, setDiffStatements] = useState<{
    v1_statement: string;
    v2_statement: string;
  } | null>(null);
  const [reverting, setReverting] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    if (!open || versions.length === 0) return;
    const latest = versions[versions.length - 1]!.version;
    const prev = versions.length > 1 ? versions[versions.length - 2]!.version : latest;
    setFromVer(prev);
    setToVer(latest);
  }, [open, versions]);

  useEffect(() => {
    if (!open || versions.length === 0) return;
    api.requirements
      .diff(projectId, requirementId, fromVer, toVer)
      .then((res) => setDiffStatements(res.diff))
      .catch(() => setDiffStatements(null));
  }, [open, projectId, requirementId, fromVer, toVer, versions.length]);

  if (!open) return null;

  const handleRevert = async (ver: number) => {
    setReverting(true);
    setError(null);
    try {
      await api.requirements.revert(projectId, requirementId, ver);
      onReverted();
      onClose();
    } catch (err) {
      setError(formatApiError(err, locale).title);
    } finally {
      setReverting(false);
    }
  };

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/40 p-4 backdrop-blur-xs">
      <div className="flex max-h-[85vh] w-full max-w-3xl flex-col rounded-2xl border border-slate-200 bg-white shadow-2xl">
        <div className="flex items-center justify-between border-b border-slate-200 px-5 py-4">
          <div className="flex items-center gap-2">
            <History className="h-5 w-5 text-indigo-600" />
            <h2 className="text-base font-semibold text-slate-900">
              {t.requirements.diffTitle}
            </h2>
          </div>
          <button
            type="button"
            onClick={onClose}
            className="rounded-lg p-1.5 text-slate-500 hover:bg-slate-100 hover:text-slate-900"
          >
            <X className="h-4 w-4" />
          </button>
        </div>

        <div className="flex-1 space-y-4 overflow-y-auto p-5">
          {error && (
            <div className="rounded-xl border border-rose-200 bg-rose-50 p-3 text-xs text-rose-700">
              {error}
            </div>
          )}

          {versions.length > 0 && (
            <div className="flex flex-wrap items-center gap-3 rounded-xl border border-slate-200 bg-slate-50 p-3 text-xs">
              <span className="font-medium text-slate-700">{t.requirements.compareVersions}:</span>
              <select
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
              <span className="text-slate-400">→</span>
              <select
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

          {diffStatements && (
            <div className="grid gap-3 md:grid-cols-2">
              <div className="rounded-xl border border-rose-200 bg-rose-50/70 p-3.5 text-xs">
                <div className="mb-1 font-mono font-semibold text-rose-700">v{fromVer}</div>
                <p className="text-slate-800">{diffStatements.v1_statement}</p>
              </div>
              <div className="rounded-xl border border-emerald-200 bg-emerald-50/70 p-3.5 text-xs">
                <div className="mb-1 font-mono font-semibold text-emerald-700">v{toVer}</div>
                <p className="text-slate-800">{diffStatements.v2_statement}</p>
              </div>
            </div>
          )}

          <div className="space-y-2">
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
                    className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-slate-200 bg-white p-3.5 text-xs"
                  >
                    <div className="min-w-0 flex-1 space-y-1">
                      <div className="flex items-center gap-2">
                        <span className="font-mono font-semibold text-indigo-700">
                          {t.requirements.versionLabel} v{v.version}
                        </span>
                        <span className="text-slate-500">
                          {t.requirements.changedBy}: {v.changedBy}
                        </span>
                        <span className="text-slate-400">
                          {new Date(v.createdAt).toLocaleString()}
                        </span>
                      </div>
                      <p className="text-slate-800">{stmt}</p>
                    </div>
                    <button
                      type="button"
                      disabled={reverting}
                      onClick={() => handleRevert(v.version)}
                      className="inline-flex shrink-0 items-center gap-1 rounded-lg border border-slate-200 bg-slate-50 px-2.5 py-1.5 font-medium text-slate-700 hover:border-indigo-300 hover:bg-indigo-50 hover:text-indigo-700"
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
  );
}
