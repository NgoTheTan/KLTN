import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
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

  const filteredSegments = useMemo(
    () =>
      segments.filter((seg) => {
        if (segFilter !== 'all' && seg.coverageStatus !== segFilter) return false;
        if (segSearch.trim()) {
          const q = segSearch.trim().toLowerCase();
          const haystack = `${seg.text} ${seg.document_filename ?? ''}`.toLowerCase();
          if (!haystack.includes(q)) return false;
        }
        return true;
      }),
    [segments, segFilter, segSearch],
  );

  const statusPillStyle = (status: SegmentRecord['coverageStatus']) => {
    if (status === 'mapped') return 'border-success-border bg-success-soft text-success-ink';
    if (status === 'not_requirement') return 'border-info-border bg-info-soft text-info-ink';
    if (status === 'unresolved') return 'border-warning-border bg-warning-soft text-warning-ink';
    return 'border-danger-border bg-danger-soft text-danger-ink';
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
          <div className="flex flex-wrap items-center justify-between gap-4 rounded-2xl border border-border-subtle bg-surface p-5 shadow-xs">
            <div className="space-y-1.5">
              <div className="flex flex-wrap items-center gap-2.5">
                <h1 className="text-2xl font-bold tracking-tight text-ink text-balance">
                  {project?.name || t.workflow.step1Title}
                </h1>
                {baselineLocked && (
                  <span className="inline-flex items-center gap-1 rounded-full border border-success-border bg-success-soft px-2.5 py-0.5 text-xs font-semibold text-success-ink">
                    <Lock className="h-3 w-3" />
                    {t.projectDetail.baselineBadge}
                  </span>
                )}
              </div>
              <p className="text-sm font-medium text-accent-ink">{t.workflow.step1Title}</p>
              <p className="text-xs text-ink-muted">{t.workflow.step1Desc}</p>
              <div className="flex flex-wrap items-center gap-1.5 pt-1 text-xs text-ink-muted">
                {(project?.platforms || []).map((p) => (
                  <span
                    key={p}
                    className="rounded-md border border-accent-border bg-accent-soft px-2 py-0.5 text-xs font-semibold uppercase text-accent-ink"
                  >
                    {p}
                  </span>
                ))}
                <span className="rounded-md border border-border-subtle bg-surface-subtle px-2 py-0.5 font-mono text-xs uppercase text-ink">
                  {project?.outputLanguage}
                </span>
              </div>
            </div>

            {docs.length > 0 && (
              <Link
                to={`/projects/${id}/requirements`}
                className="inline-flex items-center gap-2 rounded-xl bg-accent px-4 py-2.5 text-xs font-semibold text-white shadow-sm hover:bg-accent-hover focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-indigo-500 transition-colors"
              >
                <ListChecks className="h-4 w-4" />
                <span>{t.workflow.goToStep2}</span>
                {reqCount > 0 && (
                  <span className="rounded-full bg-indigo-800 px-2 py-0.5 font-mono text-xs tabular-nums">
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
              className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-success-border bg-success-soft px-4 py-3 text-[13px] font-medium text-emerald-900"
            >
              <div className="flex items-center gap-2 min-w-0">
                <CheckCircle2 className="h-4 w-4 shrink-0 text-emerald-600" />
                <span>{t.workflow.workerReadyBanner}</span>
              </div>
              <Link
                to={`/projects/${id}/requirements`}
                className="inline-flex min-h-9 shrink-0 items-center gap-1.5 rounded-lg bg-success px-3 py-1.5 text-xs font-semibold text-white hover:bg-emerald-800 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-emerald-600"
              >
                <span>{t.workflow.goToStep2}</span>
                <ArrowRight className="h-3.5 w-3.5" />
              </Link>
            </div>
          )}

          {error && (
            <div
              role="alert"
              className="flex flex-wrap items-start justify-between gap-3 rounded-xl border border-danger-border bg-danger-soft p-4 text-sm text-danger-ink"
            >
              <div className="flex items-start gap-2.5 min-w-0">
                <ShieldAlert className="mt-0.5 h-4 w-4 shrink-0 text-danger" />
                <div>
                  <div className="font-semibold">{error.title}</div>
                  {error.hint && <div className="mt-1 text-[13px] text-danger-ink">{error.hint}</div>}
                </div>
              </div>
              <button
                type="button"
                onClick={() => void loadAll()}
                className="inline-flex min-h-9 items-center gap-1.5 rounded-lg border border-danger-border bg-surface px-3 py-1.5 text-xs font-semibold text-danger-ink hover:bg-rose-100 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-rose-500"
              >
                {t.common.retry}
              </button>
            </div>
          )}

          <div className="grid gap-6 lg:grid-cols-12">
            {/* Left Column: Document Upload / Paste */}
            <section className="min-w-0 rounded-2xl border border-border-subtle bg-surface p-5 shadow-xs space-y-4 lg:col-span-7">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <h2 className="text-lg font-bold text-ink">
                  {t.projectDetail.ingestionTitle}
                </h2>
                <div
                  role="tablist"
                  aria-label={t.projectDetail.ingestionTitle}
                  className="flex rounded-lg border border-border-subtle bg-surface-subtle p-0.5 text-xs"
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
                    className={`min-h-10 sm:min-h-7 rounded-md px-3 py-1 font-medium transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent ${
                      ingestTab === 'upload'
                        ? 'bg-surface text-accent-ink shadow-xs'
                        : 'text-ink-muted hover:text-ink'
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
                    className={`min-h-10 sm:min-h-7 rounded-md px-3 py-1 font-medium transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent ${
                      ingestTab === 'paste'
                        ? 'bg-surface text-accent-ink shadow-xs'
                        : 'text-ink-muted hover:text-ink'
                    }`}
                  >
                    {t.projectDetail.tabPaste}
                  </button>
                </div>
              </div>

              <form onSubmit={handleIngest} className="space-y-3.5">
                <div className="flex items-center gap-3">
                  <label htmlFor="doc-kind-select" className="text-xs font-medium text-ink-muted">
                    {t.projectDetail.docKind}:
                  </label>
                  <select
                    id="doc-kind-select"
                    value={docKind}
                    onChange={(e) => setDocKind(e.target.value as typeof docKind)}
                    className="rounded-lg border border-border-control bg-surface px-2.5 py-1.5 text-xs text-ink focus:border-indigo-500 focus:outline-none focus:ring-2 focus:ring-indigo-500/20"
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
                          className={`flex min-w-0 w-full cursor-pointer flex-col items-center justify-center overflow-hidden rounded-xl border-2 border-dashed p-5 sm:p-8 text-center transition-colors focus-within:ring-2 focus-within:ring-indigo-500 ${
                            isDragging
                              ? 'border-indigo-500 bg-accent-soft/70'
                              : 'border-border-control bg-canvas/70 hover:border-indigo-400 hover:bg-accent-soft/40'
                          }`}
                        >
                          <UploadCloud className="mb-2 h-9 w-9 text-accent" />
                          <span className="max-w-full break-words text-xs font-medium text-ink">
                            {isDragging
                              ? t.projectDetail.dropActiveHint
                              : selectedFiles.length > 0
                                ? `${selectedFiles.length} ${t.projectDetail.selectedFilesCount}`
                                : t.projectDetail.dropzoneHint}
                          </span>
                          <input
                            id="project-file-upload"
                            name="files"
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
                          <ul className="divide-y divide-border-subtle border-y border-border-subtle bg-canvas/50">
                            {selectedFiles.map((file, idx) => (
                              <li
                                key={`${file.name}-${file.size}-${idx}`}
                                className="flex items-center justify-between gap-2 px-3 py-2 text-[13px]"
                              >
                                <div className="flex min-w-0 items-center gap-2">
                                  <FileText className="h-3.5 w-3.5 shrink-0 text-accent" />
                                  <span className="truncate font-medium text-ink">
                                    {file.name}
                                  </span>
                                  <span className="shrink-0 font-mono text-xs text-ink-muted tabular-nums">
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
                                  className="inline-flex min-h-9 min-w-9 items-center justify-center rounded-md text-ink-muted hover:bg-danger-soft hover:text-danger focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-rose-500"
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
                        id="paste-filename"
                        name="pasteFilename"
                        type="text"
                        aria-label={t.projectDetail.pasteFilename}
                        value={pasteFilename}
                        onChange={(e) => setPasteFilename(e.target.value)}
                        placeholder={t.projectDetail.pasteFilename}
                        className="w-full rounded-xl border border-border-control bg-surface px-3 py-2 text-[13px] text-ink placeholder:text-ink-muted focus:border-indigo-500 focus:outline-none focus:ring-2 focus:ring-indigo-500/20"
                      />
                      <textarea
                        id="paste-text"
                        name="pasteText"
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
                        className="w-full rounded-xl border border-border-control bg-surface p-3 text-[13px] text-ink placeholder:text-ink-muted focus:border-indigo-500 focus:outline-none focus:ring-2 focus:ring-indigo-500/20"
                      />
                      <p className="text-xs text-ink-muted">{t.projectDetail.pasteShortcutHint}</p>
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
                    className="inline-flex items-center gap-2 rounded-xl bg-accent px-4 py-2.5 text-xs font-semibold text-white shadow-xs hover:bg-accent-hover focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-indigo-500 disabled:opacity-50"
                  >
                    <UploadCloud className="h-4 w-4" />
                    {ingesting ? t.projectDetail.ingesting : t.projectDetail.ingestBtn}
                  </button>

                  <span className="inline-flex items-center gap-1.5 text-xs text-ink-muted">
                    <Sparkles className="h-3.5 w-3.5 text-indigo-500" />
                    {workerBusy || ingesting
                      ? t.workflow.workerAutoRunning
                      : t.workflow.workerIdleHint}
                  </span>
                </div>
              </form>

              <div className="border-t border-border-subtle pt-4">
                <div className="mb-2.5 text-xs font-semibold text-ink">
                  {t.projectDetail.uploadedDocs} ({docs.length})
                </div>
                {docs.length === 0 ? (
                  <p className="text-[13px] text-ink-muted text-pretty">{t.projectDetail.noDocs}</p>
                ) : (
                  <div className="divide-y divide-border-subtle">
                    {docs.map((d) => (
                      <div
                        key={d.id}
                        className="flex items-center justify-between gap-2 px-3.5 py-2.5 text-[13px]"
                      >
                        <div className="flex min-w-0 items-center gap-2">
                          <FileText className="h-4 w-4 shrink-0 text-accent" />
                          <span className="truncate font-medium text-ink">{d.filename}</span>
                          <span className="rounded bg-surface-subtle border border-border-subtle px-1.5 py-0.5 text-xs font-medium text-ink shrink-0">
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
                          className="inline-flex min-h-9 min-w-9 items-center justify-center rounded-lg text-ink-muted hover:bg-danger-soft hover:text-danger focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-rose-500"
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
            <div className="min-w-0 space-y-6 lg:col-span-5">
              <section className="rounded-2xl border border-border-subtle bg-surface p-5 shadow-xs space-y-3">
                <div className="flex items-center justify-between gap-2">
                  <h2 className="text-lg font-bold text-ink">
                    {t.projectDetail.pipelineTitle}
                  </h2>
                  <HelpPopover
                    label={t.projectDetail.helpBtn}
                    title={t.projectDetail.helpTitle}
                    showLabel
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

              <section className="rounded-2xl border border-border-subtle bg-surface p-5 shadow-xs space-y-3">
                <CoverageBar
                  coverage={coverage}
                  activeFilter={segFilter}
                  onFilterChange={(next) => {
                    setSegFilter(next);
                    setShowLedger(true);
                  }}
                />
                <div className="flex items-center justify-between border-t border-border-subtle pt-3 text-xs text-ink-muted">
                  <span>
                    {t.nav.requirements}:{' '}
                    <strong className="font-mono text-ink tabular-nums">{reqCount}</strong>
                  </span>
                  <button
                    type="button"
                    aria-expanded={showLedger}
                    onClick={() => setShowLedger((s) => !s)}
                    className="inline-flex min-h-6 py-1 items-center gap-1 font-semibold text-accent-ink hover:underline focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-indigo-500 rounded"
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
            <section className="rounded-2xl border border-border-subtle bg-surface p-5 shadow-xs space-y-4">
              <div className="flex flex-wrap items-center justify-between gap-3">
                <div>
                  <h2 className="text-lg font-bold text-ink text-balance">
                    {t.projectDetail.segmentsTitle} ({filteredSegments.length}/{segments.length})
                  </h2>
                </div>

                <div className="flex flex-wrap items-center gap-2">
                  <div className="relative w-full sm:w-72">
                    <Search className="pointer-events-none absolute left-2.5 top-2 h-3.5 w-3.5 text-slate-500" />
                    <input
                      id="ledger-search"
                      name="ledgerSearch"
                      type="text"
                      aria-label={t.projectDetail.ledgerSearchPlaceholder}
                      value={segSearch}
                      onChange={(e) => setSegSearch(e.target.value)}
                      placeholder={t.projectDetail.ledgerSearchPlaceholder}
                      className="w-full rounded-lg border border-border-control bg-canvas py-1.5 pl-8 pr-3 text-xs text-ink placeholder:text-ink-muted focus:border-accent focus:bg-surface focus:outline-none focus:ring-2 focus:ring-indigo-500/20"
                    />
                  </div>
                  {segFilter !== 'all' && (
                    <span className="inline-flex items-center gap-1.5 rounded-lg border border-accent-border bg-accent-soft px-2.5 py-1 text-xs font-semibold text-accent-ink">
                      <span>{statusPillLabel(segFilter)}</span>
                      <button
                        type="button"
                        aria-label={t.common.reset}
                        onClick={() => setSegFilter('all')}
                        className="inline-flex min-h-6 min-w-6 items-center justify-center rounded-full text-accent-ink hover:bg-indigo-100 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-indigo-500"
                      >
                        <X className="h-3 w-3" />
                      </button>
                    </span>
                  )}
                </div>
              </div>

              {filteredSegments.length === 0 ? (
                <div className="rounded-xl bg-canvas/80 px-4 py-6 text-center text-xs text-ink-muted text-pretty">
                  {t.projectDetail.noSegments}
                </div>
              ) : (
                <div
                  className={`divide-y divide-border-subtle border-t border-border-subtle ${
                    filteredSegments.length > 15 ? 'max-h-96 overflow-y-auto' : ''
                  }`}
                >
                  {filteredSegments.map((seg) => (
                    <div key={seg.id} className="p-3.5 text-xs space-y-2 hover:bg-canvas/60">
                      <div className="flex flex-wrap items-center justify-between gap-2">
                        <div className="flex flex-wrap items-center gap-2">
                          <span className="font-mono font-semibold text-ink tabular-nums">
                            #{seg.ordinal + 1}
                          </span>
                          {seg.document_filename && (
                            <span className="rounded bg-surface-subtle px-2 py-0.5 text-xs text-ink">
                              {seg.document_filename}
                            </span>
                          )}
                          <span className="rounded border border-border-subtle bg-surface px-1.5 py-0.5 font-mono text-xs uppercase text-ink-muted">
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

                      <p className="text-sm leading-relaxed text-ink">{seg.text}</p>

                      {seg.linked_requirements && seg.linked_requirements.length > 0 && (
                        <div className="flex flex-wrap items-center gap-1.5 pt-0.5">
                          <span className="text-ink-muted">{t.projectDetail.linkedReqs}:</span>
                          {seg.linked_requirements.map((lr) => (
                            <Link
                              key={lr.id}
                              to={`/projects/${id}/requirements?selected=${lr.id}`}
                              className="inline-flex min-h-6 items-center gap-1 rounded-md border border-accent-border bg-accent-soft px-2 py-0.5 font-mono text-xs font-semibold text-accent-ink hover:bg-indigo-100 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-indigo-500"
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
        message={
          baselineLocked
            ? t.projectDetail.confirmDeleteDocLockedMsg
            : t.projectDetail.confirmDeleteDocMsg
        }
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
