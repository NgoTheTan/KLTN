import React, { useCallback, useEffect, useState } from 'react';
import { Link, useParams } from 'react-router-dom';
import {
  ArrowRight,
  CheckCircle2,
  FileText,
  ListChecks,
  Lock,
  ShieldAlert,
  Sparkles,
  Trash2,
  UploadCloud,
} from 'lucide-react';
import type { CoverageReport } from '@srs-tool/schemas';
import {
  api,
  formatApiError,
  type DocumentRecord,
  type ProjectRecord,
  type RunRecord,
} from '../api/client';
import { AppShell } from '../components/AppShell';
import { CoverageBar } from '../components/CoverageBar';
import { RunProgressDrawer } from '../components/RunProgressDrawer';
import { useAuth } from '../auth/AuthProvider';
import { useI18n } from '../i18n/I18nProvider';

type UploadedDocResponse = DocumentRecord & {
  auto_run?: {
    run_id: string;
    status: string;
    mode?: string;
    from_stage?: number;
  } | null;
};

export function ProjectDetailPage() {
  const { id } = useParams<{ id: string }>();
  const { locale, t } = useI18n();
  const { refreshUsage } = useAuth();

  const [project, setProject] = useState<ProjectRecord | null>(null);
  const [docs, setDocs] = useState<DocumentRecord[]>([]);
  const [coverage, setCoverage] = useState<CoverageReport | null>(null);
  const [reqCount, setReqCount] = useState<number>(0);
  const [activeRun, setActiveRun] = useState<RunRecord | null>(null);

  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<{ title: string; hint?: string } | null>(null);
  const [notice, setNotice] = useState<string | null>(null);

  // Ingestion state (background worker runs automatically upon upload)
  const [ingestTab, setIngestTab] = useState<'upload' | 'paste'>('upload');
  const [docKind, setDocKind] = useState<'auto' | 'srs' | 'text' | 'email'>('auto');
  const [selectedFile, setSelectedFile] = useState<File | null>(null);
  const [pasteText, setPasteText] = useState('');
  const [pasteFilename, setPasteFilename] = useState('');
  const [ingesting, setIngesting] = useState(false);

  const loadAll = useCallback(async () => {
    if (!id) return;
    try {
      const [proj, docRows, cov, reqRows, runRows] = await Promise.all([
        api.projects.get(id),
        api.projects.listDocuments(id),
        api.projects.getCoverage(id),
        api.requirements.list(id, {}).catch(() => []),
        api.projects.listRuns(id).catch(() => [] as RunRecord[]),
      ]);
      setProject(proj);
      setDocs(docRows);
      setCoverage(cov);
      setReqCount(reqRows.length);
      if (runRows.length > 0) {
        setActiveRun((prev) => {
          const latest = runRows[0]!;
          if (!prev || prev.id === latest.id || prev.status !== 'running') {
            return latest;
          }
          return prev;
        });
      }
      setError(null);
    } catch (err) {
      setError(formatApiError(err, locale));
    } finally {
      setLoading(false);
    }
  }, [id, locale]);

  useEffect(() => {
    loadAll();
  }, [loadAll]);

  const handleIngest = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!id) return;
    setIngesting(true);
    setError(null);
    setNotice(null);
    try {
      const resolvedKind = docKind === 'auto' ? undefined : docKind;
      let uploaded: UploadedDocResponse;
      if (ingestTab === 'upload') {
        if (!selectedFile) return;
        uploaded = (await api.projects.uploadDocument(
          id,
          selectedFile,
          resolvedKind,
        )) as UploadedDocResponse;
        setSelectedFile(null);
      } else {
        if (!pasteText.trim()) return;
        uploaded = (await api.projects.uploadDocument(id, {
          text: pasteText,
          filename: pasteFilename.trim() || undefined,
          kind: resolvedKind ?? 'text',
        })) as UploadedDocResponse;
        setPasteText('');
        setPasteFilename('');
      }

      if (uploaded.auto_run?.run_id) {
        const run = await api.projects.getRun(uploaded.auto_run.run_id).catch(() => null);
        if (run) setActiveRun(run);
      }
      setNotice(t.workflow.workerAutoRunning);
      await loadAll();
      await refreshUsage();
    } catch (err) {
      setError(formatApiError(err, locale));
    } finally {
      setIngesting(false);
    }
  };

  const handleDeleteDoc = async (docId: string) => {
    try {
      await api.projects.deleteDocument(docId);
      await loadAll();
    } catch (err) {
      setError(formatApiError(err, locale));
    }
  };

  const baselineLocked = Boolean(
    (project?.constraints as Record<string, unknown> | undefined)?.baseline_locked,
  );
  const workerBusy = activeRun?.status === 'queued' || activeRun?.status === 'running';

  return (
    <AppShell projectName={project?.name}>
      {loading ? (
        <div className="rounded-2xl border border-slate-200 bg-white p-12 text-center text-sm text-slate-500">
          {t.common.loading}
        </div>
      ) : (
        <div className="space-y-6">
          {/* Step 1 Header Banner */}
          <div className="flex flex-wrap items-center justify-between gap-4 rounded-2xl border border-slate-200 bg-white p-5 shadow-xs">
            <div className="space-y-1.5">
              <div className="flex flex-wrap items-center gap-2.5">
                <h1 className="text-xl font-bold text-slate-900">{project?.name}</h1>
                {baselineLocked && (
                  <span className="inline-flex items-center gap-1 rounded-full border border-emerald-200 bg-emerald-50 px-2.5 py-0.5 text-xs font-semibold text-emerald-700">
                    <Lock className="h-3 w-3" />
                    {t.projectDetail.baselineBadge}
                  </span>
                )}
              </div>
              <p className="text-sm font-medium text-indigo-700">{t.workflow.step1Title}</p>
              <p className="text-xs text-slate-600">{t.workflow.step1Desc}</p>
              <div className="flex flex-wrap items-center gap-1.5 pt-1 text-xs text-slate-500">
                {(project?.platforms || []).map((p) => (
                  <span
                    key={p}
                    className="rounded-md border border-indigo-200 bg-indigo-50 px-2 py-0.5 text-[11px] font-semibold uppercase text-indigo-700"
                  >
                    {p}
                  </span>
                ))}
                <span className="rounded-md border border-slate-200 bg-slate-100 px-2 py-0.5 font-mono text-[11px] uppercase text-slate-600">
                  {project?.outputLanguage}
                </span>
              </div>
            </div>

            <Link
              to={`/projects/${id}/requirements`}
              className="inline-flex items-center gap-2 rounded-xl bg-indigo-600 px-4 py-2.5 text-xs font-semibold text-white shadow-sm hover:bg-indigo-700 transition-colors"
            >
              <ListChecks className="h-4 w-4" />
              <span>{t.workflow.goToStep2}</span>
              {reqCount > 0 && (
                <span className="rounded-full bg-white/20 px-2 py-0.5 font-mono text-[11px]">
                  {reqCount}
                </span>
              )}
              <ArrowRight className="h-4 w-4" />
            </Link>
          </div>

          {notice && !workerBusy && activeRun?.status === 'succeeded' && (
            <div className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-emerald-200 bg-emerald-50 p-3.5 text-xs text-emerald-800">
              <div className="flex items-center gap-2 font-medium">
                <CheckCircle2 className="h-4 w-4 shrink-0 text-emerald-600" />
                <span>
                  {locale === 'vi'
                    ? `Worker đã hoàn tất lọc & chuẩn hoá (${reqCount} yêu cầu EARS). Bạn có thể sang Bước 2.`
                    : `Worker finished extracting & normalizing (${reqCount} EARS requirements). Proceed to Step 2.`}
                </span>
              </div>
              <Link
                to={`/projects/${id}/requirements`}
                className="inline-flex items-center gap-1 rounded-lg bg-emerald-600 px-3 py-1.5 font-semibold text-white hover:bg-emerald-700"
              >
                <span>{t.workflow.goToStep2}</span>
                <ArrowRight className="h-3.5 w-3.5" />
              </Link>
            </div>
          )}

          {error && (
            <div className="flex items-start gap-2.5 rounded-xl border border-rose-200 bg-rose-50 p-4 text-sm text-rose-800">
              <ShieldAlert className="mt-0.5 h-4 w-4 shrink-0 text-rose-600" />
              <div>
                <div className="font-semibold">{error.title}</div>
                {error.hint && <div className="mt-1 text-xs text-rose-700">{error.hint}</div>}
              </div>
            </div>
          )}

          <div className="grid gap-6 lg:grid-cols-12">
            {/* Left Column: Simple Document Upload / Paste */}
            <section className="rounded-2xl border border-slate-200 bg-white p-5 shadow-xs space-y-4 lg:col-span-7">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <h2 className="text-base font-bold text-slate-900">
                  {t.projectDetail.ingestionTitle}
                </h2>
                <div className="flex rounded-lg border border-slate-200 bg-slate-100 p-0.5 text-xs">
                  <button
                    type="button"
                    onClick={() => setIngestTab('upload')}
                    className={`rounded-md px-3 py-1 font-medium transition ${
                      ingestTab === 'upload'
                        ? 'bg-white text-indigo-700 shadow-xs'
                        : 'text-slate-600 hover:text-slate-900'
                    }`}
                  >
                    {t.projectDetail.tabUpload}
                  </button>
                  <button
                    type="button"
                    onClick={() => setIngestTab('paste')}
                    className={`rounded-md px-3 py-1 font-medium transition ${
                      ingestTab === 'paste'
                        ? 'bg-white text-indigo-700 shadow-xs'
                        : 'text-slate-600 hover:text-slate-900'
                    }`}
                  >
                    {t.projectDetail.tabPaste}
                  </button>
                </div>
              </div>

              <form onSubmit={handleIngest} className="space-y-3.5">
                <div className="flex items-center gap-3">
                  <label className="text-xs font-medium text-slate-600">
                    {t.projectDetail.docKind}:
                  </label>
                  <select
                    value={docKind}
                    onChange={(e) => setDocKind(e.target.value as typeof docKind)}
                    className="rounded-lg border border-slate-300 bg-white px-2.5 py-1.5 text-xs text-slate-800 focus:border-indigo-500 focus:outline-none"
                  >
                    <option value="auto">{t.projectDetail.kindAuto}</option>
                    <option value="srs">{t.projectDetail.kindSrs}</option>
                    <option value="text">{t.projectDetail.kindText}</option>
                    <option value="email">{t.projectDetail.kindEmail}</option>
                  </select>
                </div>

                {ingestTab === 'upload' ? (
                  <label className="flex cursor-pointer flex-col items-center justify-center rounded-xl border-2 border-dashed border-slate-300 bg-slate-50/70 p-8 text-center transition hover:border-indigo-400 hover:bg-indigo-50/40">
                    <UploadCloud className="mb-2 h-9 w-9 text-indigo-600" />
                    <span className="text-xs font-medium text-slate-700">
                      {selectedFile ? selectedFile.name : t.projectDetail.dropzoneHint}
                    </span>
                    <input
                      type="file"
                      accept=".pdf,.docx,.md,.txt,.eml,.markdown"
                      onChange={(e) => setSelectedFile(e.target.files?.[0] ?? null)}
                      className="hidden"
                    />
                  </label>
                ) : (
                  <div className="space-y-2.5">
                    <input
                      type="text"
                      value={pasteFilename}
                      onChange={(e) => setPasteFilename(e.target.value)}
                      placeholder={t.projectDetail.pasteFilename}
                      className="w-full rounded-xl border border-slate-300 bg-white px-3 py-2 text-xs text-slate-900 placeholder:text-slate-400 focus:border-indigo-500 focus:outline-none"
                    />
                    <textarea
                      rows={6}
                      value={pasteText}
                      onChange={(e) => setPasteText(e.target.value)}
                      placeholder={t.projectDetail.pastePlaceholder}
                      className="w-full rounded-xl border border-slate-300 bg-white p-3 text-xs text-slate-900 placeholder:text-slate-400 focus:border-indigo-500 focus:outline-none"
                    />
                  </div>
                )}

                <div className="flex flex-wrap items-center justify-between gap-3">
                  <button
                    type="submit"
                    disabled={
                      ingesting ||
                      (ingestTab === 'upload' ? !selectedFile : !pasteText.trim())
                    }
                    className="inline-flex items-center gap-2 rounded-xl bg-indigo-600 px-4 py-2.5 text-xs font-semibold text-white shadow-xs hover:bg-indigo-700 disabled:opacity-50"
                  >
                    <UploadCloud className="h-4 w-4" />
                    {ingesting ? t.projectDetail.ingesting : t.projectDetail.ingestBtn}
                  </button>

                  <span className="inline-flex items-center gap-1.5 text-[11px] text-slate-500">
                    <Sparkles className="h-3.5 w-3.5 text-indigo-500" />
                    {locale === 'vi'
                      ? 'Worker tự động chạy S1→S8 ngay sau khi nạp'
                      : 'Background worker runs S1→S8 automatically after upload'}
                  </span>
                </div>
              </form>

              <div className="border-t border-slate-200 pt-4">
                <div className="mb-2.5 text-xs font-semibold text-slate-800">
                  {t.projectDetail.uploadedDocs} ({docs.length})
                </div>
                {docs.length === 0 ? (
                  <p className="text-xs text-slate-500">{t.projectDetail.noDocs}</p>
                ) : (
                  <div className="space-y-2">
                    {docs.map((d) => (
                      <div
                        key={d.id}
                        className="flex items-center justify-between gap-2 rounded-xl border border-slate-200 bg-slate-50 px-3 py-2 text-xs"
                      >
                        <div className="flex min-w-0 items-center gap-2">
                          <FileText className="h-4 w-4 shrink-0 text-indigo-600" />
                          <span className="truncate font-medium text-slate-900">{d.filename}</span>
                          <span className="rounded bg-white border border-slate-200 px-1.5 py-0.5 text-[10px] font-medium uppercase text-slate-600">
                            {d.kind}
                          </span>
                        </div>
                        <button
                          type="button"
                          onClick={() => handleDeleteDoc(d.id)}
                          className="rounded-lg p-1 text-slate-400 hover:bg-rose-50 hover:text-rose-600"
                          title={t.common.delete}
                        >
                          <Trash2 className="h-3.5 w-3.5" />
                        </button>
                      </div>
                    ))}
                  </div>
                )}
              </div>
            </section>

            {/* Right Column: Automatic Background Worker Status & Coverage Summary */}
            <div className="space-y-6 lg:col-span-5">
              <section className="rounded-2xl border border-slate-200 bg-white p-5 shadow-xs space-y-3">
                <h2 className="text-base font-bold text-slate-900">
                  {locale === 'vi' ? 'Tiến trình Worker nền (Tự động)' : 'Background Worker Status (Auto)'}
                </h2>
                <RunProgressDrawer
                  run={activeRun}
                  onRunFinished={loadAll}
                  onRunUpdated={(updated) => setActiveRun(updated)}
                />
              </section>

              <section className="rounded-2xl border border-slate-200 bg-white p-5 shadow-xs space-y-4">
                <CoverageBar coverage={coverage} />

                <div className="flex items-center justify-between rounded-xl border border-indigo-100 bg-indigo-50/70 px-4 py-3">
                  <div className="text-xs">
                    <div className="font-semibold text-indigo-900">
                      {locale === 'vi'
                        ? `Đã trích xuất ${reqCount} yêu cầu chuẩn hoá`
                        : `Extracted ${reqCount} normalized requirements`}
                    </div>
                    <div className="text-indigo-700 mt-0.5">
                      {locale === 'vi'
                        ? 'Chuyển sang Bước 2 để xem gợi ý từ mẫu và xác nhận.'
                        : 'Continue to Step 2 to review template suggestions & confirm.'}
                    </div>
                  </div>
                  <Link
                    to={`/projects/${id}/requirements`}
                    className="inline-flex shrink-0 items-center gap-1.5 rounded-xl bg-indigo-600 px-3.5 py-2 text-xs font-semibold text-white hover:bg-indigo-700"
                  >
                    <span>{locale === 'vi' ? 'Bước 2' : 'Step 2'}</span>
                    <ArrowRight className="h-3.5 w-3.5" />
                  </Link>
                </div>
              </section>
            </div>
          </div>
        </div>
      )}
    </AppShell>
  );
}
