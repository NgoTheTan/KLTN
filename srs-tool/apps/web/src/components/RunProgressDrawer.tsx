import { useEffect, useRef, useState } from 'react';
import {
  Activity,
  AlertTriangle,
  CheckCircle2,
  ChevronDown,
  ChevronUp,
  Loader2,
  RotateCw,
  XCircle,
} from 'lucide-react';
import { api, formatApiError, type RunRecord } from '../api/client';
import { useI18n } from '../i18n/I18nProvider';
import { ConfirmDialog } from './ConfirmDialog';

interface RunProgressDrawerProps {
  run: RunRecord | null;
  onRunUpdated: (run: RunRecord) => void;
  onRunFinished: () => void;
  onRetry?: () => void;
  retrying?: boolean;
}

const STAGE_KEYS = ['s1', 's2', 's3', 's4', 's5', 's6', 's7', 's8'] as const;

function isTerminalStatus(status: RunRecord['status']): boolean {
  return (
    status === 'succeeded' ||
    status === 'waiting_input' ||
    status === 'over_budget' ||
    status === 'failed' ||
    status === 'cancelled' ||
    status === 'expired'
  );
}

export function RunProgressDrawer({
  run,
  onRunUpdated,
  onRunFinished,
  onRetry,
  retrying = false,
}: RunProgressDrawerProps) {
  const { locale, t } = useI18n();
  const [cancelling, setCancelling] = useState(false);
  const [showCancelConfirm, setShowCancelConfirm] = useState(false);
  const [pollError, setPollError] = useState(false);
  const [actionError, setActionError] = useState<{ title: string; hint?: string } | null>(null);
  const [showStages, setShowStages] = useState(false);

  const runRef = useRef<RunRecord | null>(run);
  runRef.current = run;
  const onRunUpdatedRef = useRef(onRunUpdated);
  onRunUpdatedRef.current = onRunUpdated;
  const onRunFinishedRef = useRef(onRunFinished);
  onRunFinishedRef.current = onRunFinished;

  const isRunning = run?.status === 'queued' || run?.status === 'running';

  useEffect(() => {
    if (!run?.id || !isRunning) {
      setPollError(false);
      return;
    }

    let closed = false;
    let pollTimeout: number | null = null;
    let consecutiveErrors = 0;
    let delayMs = 1000;

    const cleanupStreams = () => {
      closed = true;
      es.close();
      if (pollTimeout !== null) {
        window.clearTimeout(pollTimeout);
        pollTimeout = null;
      }
    };

    const handleEvent = (ev: MessageEvent) => {
      if (closed) return;
      try {
        const payload = JSON.parse(ev.data) as Partial<RunRecord>;
        const base = runRef.current ?? run;
        const next: RunRecord = { ...base, ...payload };
        runRef.current = next;
        onRunUpdatedRef.current(next);
        if (isTerminalStatus(next.status)) {
          cleanupStreams();
          onRunFinishedRef.current();
        }
      } catch {
        // Ignore malformed SSE chunks
      }
    };

    const es = api.subscribeToRun(run.id, handleEvent);
    es.addEventListener('progress', (ev) => handleEvent(ev as MessageEvent));

    const schedulePoll = (waitMs: number) => {
      if (closed) return;
      pollTimeout = window.setTimeout(async () => {
        if (closed) return;
        try {
          const latest = await api.projects.getRun(run.id);
          if (closed) return;
          consecutiveErrors = 0;
          delayMs = 1000;
          setPollError(false);
          runRef.current = latest;
          onRunUpdatedRef.current(latest);
          if (isTerminalStatus(latest.status)) {
            cleanupStreams();
            onRunFinishedRef.current();
            return;
          }
        } catch {
          if (closed) return;
          consecutiveErrors += 1;
          if (consecutiveErrors >= 3) {
            setPollError(true);
          }
          delayMs = Math.min(10000, delayMs * 2);
        }
        schedulePoll(delayMs);
      }, waitMs);
    };

    schedulePoll(delayMs);

    return () => {
      cleanupStreams();
    };
  }, [run?.id, isRunning]);

  if (!run) {
    return (
      <div className="rounded-xl border border-dashed border-slate-300 bg-slate-50/70 p-4 text-xs text-slate-600 flex items-center gap-2.5">
        <Activity className="h-4 w-4 text-indigo-600 shrink-0" />
        <span>{t.workflow.workerIdleNotice}</span>
      </div>
    );
  }

  const pct = Math.min(100, Math.max(0, run.progress ?? 0));
  const activeStageNum = isRunning
    ? Math.max(1, Math.min(8, Math.ceil((pct / 100) * 8)))
    : run.status === 'succeeded' || run.status === 'waiting_input'
      ? 8
      : run.fromStage || 1;
  const activeStageKey = STAGE_KEYS[activeStageNum - 1] ?? 's1';
  const succeeded = run.status === 'succeeded' || run.status === 'waiting_input';
  const canRetry =
    run.status === 'failed' ||
    run.status === 'cancelled' ||
    run.status === 'over_budget' ||
    run.status === 'expired';
  const statusLabel = t.projectDetail.workerStatusLabels[run.status] ?? run.status;

  const handleCancel = async () => {
    setCancelling(true);
    setActionError(null);
    try {
      await api.projects.cancelRun(run.id);
      const updated = await api.projects.getRun(run.id);
      onRunUpdated(updated);
      onRunFinished();
    } catch (err) {
      setActionError(formatApiError(err, locale));
    } finally {
      setCancelling(false);
      setShowCancelConfirm(false);
    }
  };

  return (
    <>
      <div className="space-y-3" aria-live="polite">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div className="flex items-center gap-2 min-w-0">
            {succeeded ? (
              <CheckCircle2 className="h-4 w-4 shrink-0 text-emerald-600" />
            ) : canRetry ? (
              <AlertTriangle className="h-4 w-4 shrink-0 text-rose-600" />
            ) : (
              <Loader2 className="h-4 w-4 shrink-0 animate-spin text-indigo-600" />
            )}
            <span className="text-xs font-semibold text-slate-900 truncate">
              {isRunning ? t.workflow.workerAutoRunning : statusLabel}
            </span>
            <span className="rounded-full bg-slate-100 px-2 py-0.5 font-mono text-xs font-medium text-slate-700 tabular-nums">
              {pct}%
            </span>
          </div>

          <div className="flex items-center gap-2">
            {isRunning && (
              <button
                type="button"
                disabled={cancelling}
                onClick={() => setShowCancelConfirm(true)}
                className="inline-flex items-center gap-1 rounded-lg border border-rose-200 bg-rose-50 px-2.5 py-1 text-xs font-medium text-rose-700 hover:bg-rose-100 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-rose-500 disabled:opacity-50"
              >
                <XCircle className="h-3.5 w-3.5" />
                {t.projectDetail.cancelRun}
              </button>
            )}
            {canRetry && onRetry && (
              <button
                type="button"
                disabled={retrying}
                onClick={onRetry}
                className="inline-flex items-center gap-1 rounded-lg bg-indigo-600 px-2.5 py-1 text-xs font-semibold text-white hover:bg-indigo-700 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-indigo-500 disabled:opacity-50"
              >
                <RotateCw className={`h-3.5 w-3.5 ${retrying ? 'animate-spin' : ''}`} />
                {t.projectDetail.retryWorker}
              </button>
            )}
          </div>
        </div>

        {/* Progress Bar */}
        <div
          className="h-2 w-full overflow-hidden rounded-full bg-slate-100"
          role="progressbar"
          aria-label={statusLabel}
          aria-valuenow={pct}
          aria-valuemin={0}
          aria-valuemax={100}
        >
          <div
            className={`h-full transition-all duration-300 ${
              succeeded
                ? 'bg-emerald-500'
                : canRetry
                  ? 'bg-rose-500'
                  : 'bg-indigo-600'
            }`}
            style={{ width: `${pct}%` }}
          />
        </div>

        <div className="flex items-center justify-between gap-2 text-xs text-slate-600">
          <span className="truncate font-medium">{t.runStages[activeStageKey]}</span>
          <button
            type="button"
            aria-expanded={showStages}
            onClick={() => setShowStages((s) => !s)}
            className="inline-flex items-center gap-1 rounded-md px-2 py-0.5 text-xs font-medium text-indigo-700 hover:bg-indigo-50 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-indigo-500"
          >
            <span>{t.projectDetail.workerStagesToggle}</span>
            {showStages ? <ChevronUp className="h-3.5 w-3.5" /> : <ChevronDown className="h-3.5 w-3.5" />}
          </button>
        </div>

        {showStages && (
          <div className="grid grid-cols-2 gap-1.5 sm:grid-cols-4">
            {STAGE_KEYS.map((key, idx) => {
              const num = idx + 1;
              const isDone = succeeded || num < activeStageNum;
              const isCurrent = isRunning && num === activeStageNum;
              return (
                <div
                  key={key}
                  className={`rounded-lg border px-2 py-1 text-xs font-medium truncate ${
                    isDone
                      ? 'border-emerald-200 bg-emerald-50 text-emerald-700'
                      : isCurrent
                        ? 'border-indigo-300 bg-indigo-50 text-indigo-700'
                        : 'border-slate-200 bg-slate-50 text-slate-500'
                  }`}
                  title={t.runStages[key]}
                >
                  {t.runStages[key]}
                </div>
              );
            })}
          </div>
        )}

        {pollError && (
          <div
            role="alert"
            className="rounded-xl border border-amber-200 bg-amber-50 px-3 py-2 text-xs text-amber-800"
          >
            {t.projectDetail.pollErrorWarning}
          </div>
        )}

        {(run.errorMessage || actionError) && (
          <div
            role="alert"
            className="rounded-xl border border-rose-200 bg-rose-50 px-3 py-2.5 text-xs text-rose-800 space-y-1"
          >
            <div className="font-semibold">
              {actionError ? actionError.title : t.projectDetail.workerFailedTitle}
            </div>
            {run.errorMessage && <div className="text-rose-700">{run.errorMessage}</div>}
            {actionError?.hint && <div className="text-rose-700">{actionError.hint}</div>}
          </div>
        )}
      </div>

      <ConfirmDialog
        open={showCancelConfirm}
        title={t.projectDetail.confirmCancelRunTitle}
        message={t.projectDetail.confirmCancelRunMsg}
        confirmLabel={t.projectDetail.cancelRun}
        tone="danger"
        busy={cancelling}
        onConfirm={handleCancel}
        onCancel={() => setShowCancelConfirm(false)}
      />
    </>
  );
}
