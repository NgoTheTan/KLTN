import React, { useCallback, useEffect, useRef, useState } from 'react';
import { Link, useParams } from 'react-router-dom';
import {
  ArrowRight,
  CheckCircle2,
  ChevronDown,
  ChevronUp,
  FileText,
  ListChecks,
  Lock,
  Search,
  ShieldAlert,
  Sparkles,
  Trash2,
  UploadCloud,
  X,
} from 'lucide-react';
import type { CoverageReport } from '@srs-tool/schemas';
import {
  api,
  formatApiError,
  type DocumentRecord,
  type ProjectRecord,
  type RunRecord,
  type SegmentRecord,
} from '../api/client';
import { AppShell } from '../components/AppShell';
import { ConfirmDialog } from '../components/ConfirmDialog';
import { CoverageBar, type CoverageFilterValue } from '../components/CoverageBar';
import { HelpPopover } from '../components/HelpPopover';
import { RunProgressDrawer } from '../components/RunProgressDrawer';
import { WorkspaceSkeleton } from '../components/Skeleton';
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

const MAX_FILE_BYTES = 20 * 1024 * 1024;
const MAX_PROJECT_FILES = 10;
const ALLOWED_EXT_RE = /\.(pdf|docx|md|txt|eml|markdown)$/i;

export function ProjectDetailPage() {
  const { id } = useParams<{ id: string }>();
  const { locale, t } = useI18n();
  const localeRef = useRef(locale);
  localeRef.current = locale;
  const { refreshUsage } = useAuth();

  const [project, setProject] = useState<ProjectRecord | null>(null);
  const [docs, setDocs] = useState<DocumentRecord[]>([]);
  const [coverage, setCoverage] = useState<CoverageReport | null>(null);
  const [segments, setSegments] = useState<SegmentRecord[]>([]);
  const [reqCount, setReqCount] = useState<number>(0);
  const [activeRun, setActiveRun] = useState<RunRecord | null>(null);

  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<{ title: string; hint?: string } | null>(null);
  const [notice, setNotice] = useState<string | null>(null);

  // Ingestion state (background worker runs automatically upon upload)
  const [ingestTab, setIngestTab] = useState<'upload' | 'paste'>('upload');
  const [docKind, setDocKind] = useState<'auto' | 'srs' | 'text' | 'email'>('auto');
  const [selectedFiles, setSelectedFiles] = useState<File[]>([]);
  const [isDragging, setIsDragging] = useState(false);
  const [pasteText, setPasteText] = useState('');
  const [pasteFilename, setPasteFilename] = useState('');
  const [ingesting, setIngesting] = useState(false);
  const [retryingRun, setRetryingRun] = useState(false);

  // Delete confirmation
  const [pendingDeleteDocId, setPendingDeleteDocId] = useState<string | null>(null);
  const [deletingDoc, setDeletingDoc] = useState(false);
  const [deleteError, setDeleteError] = useState<{ title: string; hint?: string } | null>(null);

  // Coverage Ledger inspector
  const [showLedger, setShowLedger] = useState(true);
  const [segFilter, setSegFilter] = useState<CoverageFilterValue>('all');
  const [segSearch, setSegSearch] = useState('');
  const uploadTabRef = useRef<HTMLButtonElement | null>(null);
  const pasteTabRef = useRef<HTMLButtonElement | null>(null);

  const loadAll = useCallback(async () => {
    if (!id) return;
    try {
      const [proj, docRows, cov, segRows, reqRows, runRows] = await Promise.all([
        api.projects.get(id),
        api.projects.listDocuments(id),
        api.projects.getCoverage(id),
        api.projects.getSegments(id),
        api.requirements.list(id, {}),
        api.projects.listRuns(id),
      ]);
      setProject(proj);
      setDocs(docRows);
      setCoverage(cov);
      setSegments(segRows);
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
      setError(formatApiError(err, localeRef.current));
    } finally {
      setLoading(false);
    }
  }, [id]);

  useEffect(() => {
    loadAll();
  }, [loadAll]);

  const validateAndQueueFiles = (incoming: FileList | File[]) => {
    const list = Array.from(incoming);
    if (list.length === 0) return;

    const existingKeys = new Set(
      selectedFiles.map((f) => `${f.name}:${f.size}:${f.lastModified}`),
    );
    const remainingSlots = Math.max(0, MAX_PROJECT_FILES - docs.length - selectedFiles.length);

    const valid: File[] = [];
    const rejected: string[] = [];
    for (const file of list) {
      if (!ALLOWED_EXT_RE.test(file.name)) {
        rejected.push(`${file.name}: ${t.projectDetail.unsupportedFileError}`);
        continue;
      }
      if (file.size > MAX_FILE_BYTES) {
        rejected.push(`${file.name}: ${t.projectDetail.fileTooLargeError}`);
        continue;
      }
      const key = `${file.name}:${file.size}:${file.lastModified}`;
      if (existingKeys.has(key)) {
        continue;
      }
      if (valid.length >= remainingSlots) {
        rejected.push(`${file.name}: ${t.projectDetail.maxFilesError}`);
        continue;
      }
      existingKeys.add(key);
      valid.push(file);
    }
    if (valid.length > 0) {
      setSelectedFiles((prev) => [...prev, ...valid]);
    }
    if (rejected.length > 0) {
      setError({
        title: t.projectDetail.rejectedFilesPrefix,
        hint: rejected.join(' · '),
      });
    } else {
      setError(null);
    }
  };

  const handleIngest = async (e?: React.FormEvent) => {
    e?.preventDefault();
    if (!id || ingesting) return;
    setIngesting(true);
    setError(null);
    setNotice(null);
    try {
      const resolvedKind = docKind === 'auto' ? undefined : docKind;
      let latestRunId: string | undefined;

      if (ingestTab === 'upload') {
        if (selectedFiles.length === 0) return;
        for (const file of selectedFiles) {
          const uploaded = (await api.projects.uploadDocument(
            id,
            file,
            resolvedKind,
          )) as UploadedDocResponse;
          if (uploaded.auto_run?.run_id) {
            latestRunId = uploaded.auto_run.run_id;
          }
        }
        setSelectedFiles([]);
      } else {
        if (!pasteText.trim()) return;
        const uploaded = (await api.projects.uploadDocument(id, {
          text: pasteText,
          filename: pasteFilename.trim() || undefined,
          kind: resolvedKind,
        })) as UploadedDocResponse;
        latestRunId = uploaded.auto_run?.run_id;
        setPasteText('');
        setPasteFilename('');
      }

      if (latestRunId) {
        try {
          const run = await api.projects.getRun(latestRunId);
          setActiveRun(run);
        } catch {
          // Run list refresh in loadAll() will still pick up the run
        }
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

  const handleRetryWorker = async () => {
    if (!id || retryingRun) return;
    setRetryingRun(true);
    setError(null);
    try {
      const started = await api.projects.startRun(id, { mode: 'standard', from_stage: 1 });
      const run = await api.projects.getRun(started.run_id);
      setActiveRun(run);
      setNotice(t.workflow.workerAutoRunning);
      await loadAll();
    } catch (err) {
      setError(formatApiError(err, locale));
    } finally {
      setRetryingRun(false);
    }
  };

  const confirmDeleteDoc = async () => {
    if (!pendingDeleteDocId) return;
    setDeletingDoc(true);
    setDeleteError(null);
    try {
      await api.projects.deleteDocument(pendingDeleteDocId);
      setPendingDeleteDocId(null);
      await loadAll();
    } catch (err) {
      setDeleteError(formatApiError(err, locale));
    } finally {
      setDeletingDoc(false);
    }
  };

  const baselineLocked = Boolean(
    (project?.constraints as Record<string, unknown> | undefined)?.baseline_locked,
  );
  const workerBusy = activeRun?.status === 'queued' || activeRun?.status === 'running';

  const filteredSegments = segments.filter((seg) => {
    if (segFilter !== 'all' && seg.coverageStatus !== segFilter) return false;
    if (segSearch.trim()) {
      const q = segSearch.trim().toLowerCase();
      const haystack = `${seg.text} ${seg.document_filename ?? ''}`.toLowerCase();
      if (!haystack.includes(q)) return false;
    }
    return true;
  });

  const statusPillStyle = (status: SegmentRecord['coverageStatus']) => {
    if (status === 'mapped') return 'border-emerald-200 bg-emerald-50 text-emerald-700';
    if (status === 'not_requirement') return 'border-sky-200 bg-sky-50 text-sky-700';
    if (status === 'unresolved') return 'border-amber-200 bg-amber-50 text-amber-800';
    return 'border-rose-200 bg-rose-50 text-rose-700';
  };

  const statusPillLabel = (status: SegmentRecord['coverageStatus']) => {
    if (status === 'mapped') return t.projectDetail.filterMapped;
    if (status === 'not_requirement') return t.projectDetail.filterNotReq;
    if (status === 'unresolved') return t.projectDetail.filterUnresolved;
    return t.projectDetail.filterUnmapped;
  };

  const docKindLabel = (kind: DocumentRecord['kind']) => {
    if (kind === 'srs') return t.projectDetail.kindSrs;
    if (kind === 'email') return t.projectDetail.kindEmail;
    return t.projectDetail.kindText;
  };

  return (
    <AppShell projectName={project?.name}>
      {loading ? (
        <WorkspaceSkeleton />
      ) : (
        <div className="space-y-6">
          {/* Step 1 Header */}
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
              <div className="flex flex-wrap items-center gap-1.5 pt-1 text-xs text-slate-600">
                {(project?.platforms || []).map((p) => (
                  <span
                    key={p}
                    className="rounded-md border border-indigo-200 bg-indigo-50 px-2 py-0.5 text-xs font-semibold uppercase text-indigo-700"
                  >
                    {p}
                  </span>
                ))}
                <span className="rounded-md border border-slate-200 bg-slate-100 px-2 py-0.5 font-mono text-xs uppercase text-slate-700">
                  {project?.outputLanguage}
                </span>
              </div>
            </div>

            {docs.length > 0 && (
              <Link
                to={`/projects/${id}/requirements`}
                className="inline-flex items-center gap-2 rounded-xl bg-indigo-600 px-4 py-2.5 text-xs font-semibold text-white shadow-sm hover:bg-indigo-700 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-indigo-500 transition-colors"
              >
                <ListChecks className="h-4 w-4" />
                <span>{t.workflow.goToStep2}</span>
                {reqCount > 0 && (
                  <span className="rounded-full bg-white/20 px-2 py-0.5 font-mono text-xs tabular-nums">
                    {reqCount}
                  </span>
                )}
                <ArrowRight className="h-4 w-4" />
              </Link>
            )}
          </div>

          {notice && !workerBusy && activeRun?.status === 'succeeded' && (
            <div
              role="status"
              aria-live="polite"
              className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-emerald-200 bg-emerald-50 px-4 py-3 text-[13px] font-medium text-emerald-900"
            >
              <div className="flex items-center gap-2 min-w-0">
                <CheckCircle2 className="h-4 w-4 shrink-0 text-emerald-600" />
                <span>{t.workflow.workerReadyBanner}</span>
              </div>
              <Link
                to={`/projects/${id}/requirements`}
                className="inline-flex min-h-9 shrink-0 items-center gap-1.5 rounded-lg bg-emerald-700 px-3 py-1.5 text-xs font-semibold text-white hover:bg-emerald-800 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-emerald-600"
              >
                <span>{t.workflow.goToStep2}</span>
                <ArrowRight className="h-3.5 w-3.5" />
              </Link>
            </div>
          )}

          {error && (
            <div
              role="alert"
              className="flex flex-wrap items-start justify-between gap-3 rounded-xl border border-rose-200 bg-rose-50 p-4 text-sm text-rose-800"
            >
              <div className="flex items-start gap-2.5 min-w-0">
                <ShieldAlert className="mt-0.5 h-4 w-4 shrink-0 text-rose-600" />
                <div>
                  <div className="font-semibold">{error.title}</div>
                  {error.hint && <div className="mt-1 text-[13px] text-rose-700">{error.hint}</div>}
                </div>
              </div>
              <button
                type="button"
                onClick={() => void loadAll()}
                className="inline-flex min-h-9 items-center gap-1.5 rounded-lg border border-rose-300 bg-white px-3 py-1.5 text-xs font-semibold text-rose-800 hover:bg-rose-100 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-rose-500"
              >
                {t.common.retry}
              </button>
            </div>
          )}

          <div className="grid gap-6 lg:grid-cols-12">
            {/* Left Column: Document Upload / Paste */}
            <section className="rounded-2xl border border-slate-200 bg-white p-5 shadow-xs space-y-4 lg:col-span-7">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <h2 className="text-base font-bold text-slate-900">
                  {t.projectDetail.ingestionTitle}
                </h2>
                <div
                  role="tablist"
                  aria-label={t.projectDetail.ingestionTitle}
                  className="flex rounded-lg border border-slate-200 bg-slate-100 p-0.5 text-xs"
                >
                  <button
                    ref={uploadTabRef}
                    id="ingest-tab-upload"
                    type="button"
                    role="tab"
                    tabIndex={ingestTab === 'upload' ? 0 : -1}
                    aria-selected={ingestTab === 'upload'}
                    aria-controls="ingest-panel-upload"
                    onClick={() => setIngestTab('upload')}
                    onKeyDown={(e) => {
                      if (
                        e.key === 'ArrowRight' ||
                        e.key === 'ArrowLeft' ||
                        e.key === 'End'
                      ) {
                        e.preventDefault();
                        setIngestTab('paste');
                        pasteTabRef.current?.focus();
                      }
                    }}
                    className={`rounded-md px-3 py-1 font-medium transition focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-indigo-500 ${
                      ingestTab === 'upload'
                        ? 'bg-white text-indigo-700 shadow-xs'
                        : 'text-slate-600 hover:text-slate-900'
                    }`}
                  >
                    {t.projectDetail.tabUpload}
                  </button>
                  <button
                    ref={pasteTabRef}
                    id="ingest-tab-paste"
                    type="button"
                    role="tab"
                    tabIndex={ingestTab === 'paste' ? 0 : -1}
                    aria-selected={ingestTab === 'paste'}
                    aria-controls="ingest-panel-paste"
                    onClick={() => setIngestTab('paste')}
                    onKeyDown={(e) => {
                      if (
                        e.key === 'ArrowLeft' ||
                        e.key === 'ArrowRight' ||
                        e.key === 'Home'
                      ) {
                        e.preventDefault();
                        setIngestTab('upload');
                        uploadTabRef.current?.focus();
                      }
                    }}
                    className={`rounded-md px-3 py-1 font-medium transition focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-indigo-500 ${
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
                  <label htmlFor="doc-kind-select" className="text-xs font-medium text-slate-600">
                    {t.projectDetail.docKind}:
                  </label>
                  <select
                    id="doc-kind-select"
                    value={docKind}
                    onChange={(e) => setDocKind(e.target.value as typeof docKind)}
                    className="rounded-lg border border-slate-300 bg-white px-2.5 py-1.5 text-xs text-slate-800 focus:border-indigo-500 focus:outline-none focus:ring-2 focus:ring-indigo-500/20"
                  >
                    <option value="auto">{t.projectDetail.kindAuto}</option>
                    <option value="srs">{t.projectDetail.kindSrs}</option>
                    <option value="text">{t.projectDetail.kindText}</option>
                    <option value="email">{t.projectDetail.kindEmail}</option>
                  </select>
                </div>

                  <div
                    role="tabpanel"
                    id={ingestTab === 'upload' ? 'ingest-panel-upload' : 'ingest-panel-paste'}
                    aria-labelledby={ingestTab === 'upload' ? 'ingest-tab-upload' : 'ingest-tab-paste'}
                  >
                    {ingestTab === 'upload' ? (
                      <div className="space-y-2.5">
                        <label
                          onDragEnter={(e) => {
                            e.preventDefault();
                            e.stopPropagation();
                            setIsDragging(true);
                          }}
                          onDragOver={(e) => {
                            e.preventDefault();
                            e.stopPropagation();
                            if (!isDragging) setIsDragging(true);
                          }}
                          onDragLeave={(e) => {
                            e.preventDefault();
                            e.stopPropagation();
                            setIsDragging(false);
                          }}
                          onDrop={(e) => {
                            e.preventDefault();
                            e.stopPropagation();
                            setIsDragging(false);
                            if (e.dataTransfer?.files) {
                              validateAndQueueFiles(e.dataTransfer.files);
                            }
                          }}
                          className={`flex cursor-pointer flex-col items-center justify-center rounded-xl border-2 border-dashed p-8 text-center transition focus-within:ring-2 focus-within:ring-indigo-500 ${
                            isDragging
                              ? 'border-indigo-500 bg-indigo-50/70'
                              : 'border-slate-300 bg-slate-50/70 hover:border-indigo-400 hover:bg-indigo-50/40'
                          }`}
                        >
                          <UploadCloud className="mb-2 h-9 w-9 text-indigo-600" />
                          <span className="text-xs font-medium text-slate-700">
                            {isDragging
                              ? t.projectDetail.dropActiveHint
                              : selectedFiles.length > 0
                                ? `${selectedFiles.length} ${t.projectDetail.selectedFilesCount}`
                                : t.projectDetail.dropzoneHint}
                          </span>
                          <input
                            type="file"
                            multiple
                            accept=".pdf,.docx,.md,.txt,.eml,.markdown"
                            onChange={(e) => {
                              if (e.target.files) validateAndQueueFiles(e.target.files);
                              e.target.value = '';
                            }}
                            className="sr-only"
                          />
                        </label>

                        {selectedFiles.length > 0 && (
                          <ul className="divide-y divide-slate-200 rounded-xl border border-slate-200 bg-slate-50/60">
                            {selectedFiles.map((file, idx) => (
                              <li
                                key={`${file.name}-${file.size}-${idx}`}
                                className="flex items-center justify-between gap-2 px-3 py-2 text-[13px]"
                              >
                                <div className="flex min-w-0 items-center gap-2">
                                  <FileText className="h-3.5 w-3.5 shrink-0 text-indigo-600" />
                                  <span className="truncate font-medium text-slate-800">
                                    {file.name}
                                  </span>
                                  <span className="shrink-0 font-mono text-xs text-slate-600 tabular-nums">
                                    {file.size >= 1024 * 1024
                                      ? `${(file.size / (1024 * 1024)).toFixed(1)} MB`
                                      : `${Math.max(1, Math.round(file.size / 1024))} KB`}
                                  </span>
                                </div>
                                <button
                                  type="button"
                                  aria-label={`${t.requirements.removeFileLabel}: ${file.name}`}
                                  onClick={() =>
                                    setSelectedFiles((prev) => prev.filter((_, i) => i !== idx))
                                  }
                                  className="inline-flex min-h-9 min-w-9 items-center justify-center rounded-md text-slate-600 hover:bg-rose-50 hover:text-rose-600 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-rose-500"
                                >
                                  <X className="h-4 w-4" />
                                </button>
                              </li>
                            ))}
                          </ul>
                        )}
                      </div>
                    ) : (
                    <div className="space-y-2.5">
                      <input
                        type="text"
                        aria-label={t.projectDetail.pasteFilename}
                        value={pasteFilename}
                        onChange={(e) => setPasteFilename(e.target.value)}
                        placeholder={t.projectDetail.pasteFilename}
                        className="w-full rounded-xl border border-slate-300 bg-white px-3 py-2 text-[13px] text-slate-900 placeholder:text-slate-600 focus:border-indigo-500 focus:outline-none focus:ring-2 focus:ring-indigo-500/20"
                      />
                      <textarea
                        rows={6}
                        aria-label={t.projectDetail.pastePlaceholder}
                        value={pasteText}
                        onChange={(e) => setPasteText(e.target.value)}
                        onKeyDown={(e) => {
                          if ((e.metaKey || e.ctrlKey) && e.key === 'Enter') {
                            e.preventDefault();
                            void handleIngest();
                          }
                        }}
                        placeholder={t.projectDetail.pastePlaceholder}
                        className="w-full rounded-xl border border-slate-300 bg-white p-3 text-[13px] text-slate-900 placeholder:text-slate-600 focus:border-indigo-500 focus:outline-none focus:ring-2 focus:ring-indigo-500/20"
                      />
                      <p className="text-xs text-slate-600">{t.projectDetail.pasteShortcutHint}</p>
                    </div>
                  )}
                </div>

                <div className="flex flex-wrap items-center justify-between gap-3">
                  <button
                    type="submit"
                    disabled={
                      ingesting ||
                      (ingestTab === 'upload' ? selectedFiles.length === 0 : !pasteText.trim())
                    }
                    className="inline-flex items-center gap-2 rounded-xl bg-indigo-600 px-4 py-2.5 text-xs font-semibold text-white shadow-xs hover:bg-indigo-700 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-indigo-500 disabled:opacity-50"
                  >
                    <UploadCloud className="h-4 w-4" />
                    {ingesting ? t.projectDetail.ingesting : t.projectDetail.ingestBtn}
                  </button>

                  <span className="inline-flex items-center gap-1.5 text-xs text-slate-600">
                    <Sparkles className="h-3.5 w-3.5 text-indigo-500" />
                    {workerBusy || ingesting
                      ? t.workflow.workerAutoRunning
                      : t.workflow.workerIdleHint}
                  </span>
                </div>
              </form>

              <div className="border-t border-slate-200 pt-4">
                <div className="mb-2.5 text-xs font-semibold text-slate-800">
                  {t.projectDetail.uploadedDocs} ({docs.length})
                </div>
                {docs.length === 0 ? (
                  <p className="text-[13px] text-slate-600">{t.projectDetail.noDocs}</p>
                ) : (
                  <div className="divide-y divide-slate-200 rounded-xl border border-slate-200 bg-white">
                    {docs.map((d) => (
                      <div
                        key={d.id}
                        className="flex items-center justify-between gap-2 px-3.5 py-2.5 text-[13px]"
                      >
                        <div className="flex min-w-0 items-center gap-2">
                          <FileText className="h-4 w-4 shrink-0 text-indigo-600" />
                          <span className="truncate font-medium text-slate-900">{d.filename}</span>
                          <span className="rounded bg-slate-100 border border-slate-200 px-1.5 py-0.5 text-xs font-medium text-slate-700 shrink-0">
                            {docKindLabel(d.kind)}
                          </span>
                        </div>
                        <button
                          type="button"
                          onClick={() => {
                            setDeleteError(null);
                            setPendingDeleteDocId(d.id);
                          }}
                          aria-label={`${t.common.delete}: ${d.filename}`}
                          title={t.common.delete}
                          className="inline-flex min-h-9 min-w-9 items-center justify-center rounded-lg text-slate-600 hover:bg-rose-50 hover:text-rose-600 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-rose-500"
                        >
                          <Trash2 className="h-4 w-4" />
                        </button>
                      </div>
                    ))}
                  </div>
                )}
              </div>
            </section>

            {/* Right Column: Background Worker Status & Coverage Summary */}
            <div className="space-y-6 lg:col-span-5">
              <section className="rounded-2xl border border-slate-200 bg-white p-5 shadow-xs space-y-3">
                <div className="flex items-center justify-between gap-2">
                  <h2 className="text-base font-bold text-slate-900">
                    {t.projectDetail.pipelineTitle}
                  </h2>
                  <HelpPopover
                    label={t.projectDetail.helpBtn}
                    title={t.projectDetail.helpTitle}
                    items={[
                      {
                        term: t.projectDetail.helpS1S8Term,
                        desc: t.projectDetail.helpS1S8Desc,
                      },
                      {
                        term: t.projectDetail.filterMapped,
                        desc: t.projectDetail.helpMappedDesc,
                      },
                      {
                        term: t.projectDetail.filterNotReq,
                        desc: t.projectDetail.helpNotReqDesc,
                      },
                      {
                        term: t.projectDetail.filterUnresolved,
                        desc: t.projectDetail.helpUnresolvedDesc,
                      },
                      {
                        term: t.projectDetail.filterUnmapped,
                        desc: t.projectDetail.helpUnmappedDesc,
                      },
                    ]}
                  />
                </div>
                <RunProgressDrawer
                  projectId={id}
                  run={activeRun}
                  onRunFinished={() => {
                    void loadAll();
                    void refreshUsage();
                  }}
                  onRunUpdated={(updated) => setActiveRun(updated)}
                  onRetry={handleRetryWorker}
                  retrying={retryingRun}
                />
              </section>

              <section className="rounded-2xl border border-slate-200 bg-white p-5 shadow-xs space-y-3">
                <CoverageBar
                  coverage={coverage}
                  activeFilter={segFilter}
                  onFilterChange={(next) => {
                    setSegFilter(next);
                    setShowLedger(true);
                  }}
                />
                <div className="flex items-center justify-between border-t border-slate-100 pt-3 text-xs text-slate-600">
                  <span>
                    {t.nav.requirements}:{' '}
                    <strong className="font-mono text-slate-900 tabular-nums">{reqCount}</strong>
                  </span>
                  <button
                    type="button"
                    aria-expanded={showLedger}
                    onClick={() => setShowLedger((s) => !s)}
                    className="inline-flex items-center gap-1 font-semibold text-indigo-700 hover:underline focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-indigo-500 rounded"
                  >
                    <span>{showLedger ? t.projectDetail.hideLedger : t.projectDetail.showLedger}</span>
                    {showLedger ? (
                      <ChevronUp className="h-3.5 w-3.5" />
                    ) : (
                      <ChevronDown className="h-3.5 w-3.5" />
                    )}
                  </button>
                </div>
              </section>
            </div>
          </div>

          {/* Lossless Source Segments Coverage Ledger */}
          {showLedger && (
            <section className="rounded-2xl border border-slate-200 bg-white p-5 shadow-xs space-y-4">
              <div className="flex flex-wrap items-center justify-between gap-3">
                <div>
                  <h2 className="text-base font-bold text-slate-900">
                    {t.projectDetail.segmentsTitle} ({filteredSegments.length}/{segments.length})
                  </h2>
                </div>

                <div className="flex flex-wrap items-center gap-2">
                  <div className="relative">
                    <Search className="pointer-events-none absolute left-2.5 top-2 h-3.5 w-3.5 text-slate-500" />
                    <input
                      type="text"
                      aria-label={t.projectDetail.ledgerSearchPlaceholder}
                      value={segSearch}
                      onChange={(e) => setSegSearch(e.target.value)}
                      placeholder={t.projectDetail.ledgerSearchPlaceholder}
                      className="rounded-lg border border-slate-300 bg-slate-50 py-1.5 pl-8 pr-3 text-xs text-slate-900 placeholder:text-slate-500 focus:border-indigo-500 focus:bg-white focus:outline-none focus:ring-2 focus:ring-indigo-500/20"
                    />
                  </div>
                  {segFilter !== 'all' && (
                    <span className="inline-flex items-center gap-1.5 rounded-lg border border-indigo-200 bg-indigo-50 px-2.5 py-1 text-xs font-semibold text-indigo-800">
                      <span>{statusPillLabel(segFilter)}</span>
                      <button
                        type="button"
                        aria-label={t.common.reset}
                        onClick={() => setSegFilter('all')}
                        className="rounded p-0.5 text-indigo-700 hover:bg-indigo-100 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-indigo-500"
                      >
                        <X className="h-3 w-3" />
                      </button>
                    </span>
                  )}
                </div>
              </div>

              {filteredSegments.length === 0 ? (
                <div className="rounded-xl border border-dashed border-slate-300 bg-slate-50/70 p-6 text-center text-xs text-slate-600">
                  {t.projectDetail.noSegments}
                </div>
              ) : (
                <div className="max-h-96 overflow-y-auto divide-y divide-slate-200 rounded-xl border border-slate-200">
                  {filteredSegments.map((seg) => (
                    <div key={seg.id} className="p-3.5 text-xs space-y-2 hover:bg-slate-50/60">
                      <div className="flex flex-wrap items-center justify-between gap-2">
                        <div className="flex flex-wrap items-center gap-2">
                          <span className="font-mono font-semibold text-slate-700 tabular-nums">
                            #{seg.ordinal}
                          </span>
                          {seg.document_filename && (
                            <span className="rounded bg-slate-100 px-2 py-0.5 text-xs text-slate-700">
                              {seg.document_filename}
                            </span>
                          )}
                          <span className="rounded border border-slate-200 bg-white px-1.5 py-0.5 font-mono text-xs uppercase text-slate-600">
                            {seg.language}
                          </span>
                        </div>
                        <span
                          className={`rounded-full border px-2 py-0.5 text-xs font-semibold ${statusPillStyle(
                            seg.coverageStatus,
                          )}`}
                        >
                          {statusPillLabel(seg.coverageStatus)}
                        </span>
                      </div>

                      <p className="text-sm leading-relaxed text-slate-800">{seg.text}</p>

                      {seg.linked_requirements && seg.linked_requirements.length > 0 && (
                        <div className="flex flex-wrap items-center gap-1.5 pt-0.5">
                          <span className="text-slate-600">{t.projectDetail.linkedReqs}:</span>
                          {seg.linked_requirements.map((lr) => (
                            <Link
                              key={lr.id}
                              to={`/projects/${id}/requirements?selected=${lr.id}`}
                              className="inline-flex items-center gap-1 rounded-md border border-indigo-200 bg-indigo-50 px-2 py-0.5 font-mono text-xs font-semibold text-indigo-700 hover:bg-indigo-100 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-indigo-500"
                            >
                              {lr.code}
                            </Link>
                          ))}
                        </div>
                      )}
                    </div>
                  ))}
                </div>
              )}
            </section>
          )}
        </div>
      )}

      <ConfirmDialog
        open={pendingDeleteDocId !== null}
        title={t.projectDetail.confirmDeleteDocTitle}
        message={t.projectDetail.confirmDeleteDocMsg}
        confirmLabel={t.common.delete}
        tone="danger"
        busy={deletingDoc}
        error={deleteError}
        onConfirm={confirmDeleteDoc}
        onCancel={() => setPendingDeleteDocId(null)}
      />
    </AppShell>
  );
}
