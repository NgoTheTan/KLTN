import { useEffect, useRef, useState } from 'react';
import { Link } from 'react-router-dom';
import {
  Activity,
  AlertTriangle,
  ArrowRight,
  CheckCircle2,
  ChevronDown,
  ChevronUp,
  Cpu,
  Loader2,
  RotateCw,
  XCircle,
} from 'lucide-react';
import { api, formatApiError, type RunDecisionsReport, type RunRecord } from '../api/client';
import { useI18n } from '../i18n/I18nProvider';
import { ConfirmDialog } from './ConfirmDialog';

interface RunProgressDrawerProps {
  projectId?: string;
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
  projectId,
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
  const [decisions, setDecisions] = useState<RunDecisionsReport | null>(null);

  const runRef = useRef<RunRecord | null>(run);
  runRef.current = run;
  const onRunUpdatedRef = useRef(onRunUpdated);
  onRunUpdatedRef.current = onRunUpdated;
  const onRunFinishedRef = useRef(onRunFinished);
  onRunFinishedRef.current = onRunFinished;

  const isRunning = run?.status === 'queued' || run?.status === 'running';
  const showDecisionsStatus = run?.status === 'succeeded' || run?.status === 'waiting_input';

  useEffect(() => {
    if (!run?.id || !showDecisionsStatus) {
      setDecisions(null);
      return;
    }
    let active = true;
    api.projects
      .getRunDecisions(run.id)
      .then((res) => {
        if (active) setDecisions(res);
      })
      .catch(() => {
        if (active) setDecisions(null);
      });
    return () => {
      active = false;
    };
  }, [run?.id, showDecisionsStatus]);

  useEffect(() => {
    if (!run?.id || !isRunning) {
      setPollError(false);
      return;
    }

    let closed = false;
    let pollTimeout: number | null = null;
    let pollActive = false;
    let consecutiveErrors = 0;
    let delayMs = 1500;

    const cleanupStreams = () => {
      closed = true;
      es.close();
      if (pollTimeout !== null) {
        window.clearTimeout(pollTimeout);
        pollTimeout = null;
      }
    };

    const hasRunChanged = (prev: RunRecord | null, next: RunRecord) =>
      !prev ||
      prev.status !== next.status ||
      prev.progress !== next.progress ||
      prev.updatedAt !== next.updatedAt;

    const handleEvent = (ev: MessageEvent) => {
      if (closed) return;
      try {
        const payload = JSON.parse(ev.data) as Partial<RunRecord>;
        // Stop fallback polling once a valid SSE update arrives
        if (pollTimeout !== null) {
          window.clearTimeout(pollTimeout);
          pollTimeout = null;
        }
        pollActive = false;
        consecutiveErrors = 0;
        setPollError(false);
        const base = runRef.current ?? run;
        const next: RunRecord = { ...base, ...payload };
        if (hasRunChanged(runRef.current, next)) {
          runRef.current = next;
          onRunUpdatedRef.current(next);
        }
        if (isTerminalStatus(next.status)) {
          cleanupStreams();
          onRunFinishedRef.current();
        }
      } catch {
        // Ignore malformed SSE chunks
      }
    };

    const schedulePoll = (waitMs: number) => {
      if (closed) return;
      pollTimeout = window.setTimeout(async () => {
        if (closed) return;
        try {
          const latest = await api.projects.getRun(run.id);
          if (closed) return;
          consecutiveErrors = 0;
          delayMs = 1500;
          setPollError(false);
          if (hasRunChanged(runRef.current, latest)) {
            runRef.current = latest;
            onRunUpdatedRef.current(latest);
          }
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

    const es = api.subscribeToRun(run.id, handleEvent);
    es.addEventListener('progress', (ev) => handleEvent(ev as MessageEvent));
    // Only fall back to polling when SSE encounters an error
    es.onerror = () => {
      if (closed || pollActive) return;
      pollActive = true;
      schedulePoll(delayMs);
    };

    return () => {
      cleanupStreams();
    };
  }, [run?.id, isRunning]);

  if (!run) {
    return (
      <div className="rounded-xl bg-surface-subtle/80 px-3.5 py-3 text-[13px] text-ink-muted flex items-center gap-2.5 text-pretty">
        <Activity className="h-4 w-4 text-accent shrink-0" />
        <span>{t.workflow.workerIdleNotice}</span>
      </div>
    );
  }

  const pct = Math.min(100, Math.max(0, run.progress ?? 0));
  const isWaitingInput = run.status === 'waiting_input';
  const succeeded = run.status === 'succeeded';
  const activeStageNum = isRunning
    ? Math.max(1, Math.min(8, Math.ceil((pct / 100) * 8)))
    : succeeded
      ? 8
      : isWaitingInput
        ? 5
        : run.fromStage || 1;
  const activeStageKey = STAGE_KEYS[activeStageNum - 1] ?? 's1';
  const canRetry =
    run.status === 'failed' ||
    run.status === 'cancelled' ||
    run.status === 'over_budget' ||
    run.status === 'expired';
  const statusLabel = t.projectDetail.workerStatusLabels[run.status] ?? run.status;

  const isEcoRun =
    run.mode === 'eco' ||
    (decisions !== null && decisions.total_decisions > 0 && decisions.tier_breakdown.tier2_llm_pct === 0);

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
            ) : isWaitingInput ? (
              <AlertTriangle className="h-4 w-4 shrink-0 text-amber-600" />
            ) : canRetry ? (
              <AlertTriangle className="h-4 w-4 shrink-0 text-danger" />
            ) : (
              <Loader2 className="h-4 w-4 shrink-0 animate-spin motion-reduce:animate-none text-accent" />
            )}
            <span className="text-[13px] font-semibold text-ink truncate">
              {isRunning ? t.workflow.workerAutoRunning : statusLabel}
            </span>
            <span className="rounded-full bg-surface-subtle px-2 py-0.5 font-mono text-xs font-medium text-ink tabular-nums">
              {pct}%
            </span>
            {isEcoRun && (
              <span className="inline-flex items-center gap-1 rounded-full border border-success-border bg-success-soft px-2 py-0.5 text-xs font-semibold text-success-ink">
                {t.projectDetail.ecoZeroLlmBadge}
              </span>
            )}
          </div>

          <div className="flex items-center gap-2">
            {isWaitingInput && projectId && (
              <Link
                to={`/projects/${projectId}/requirements?inbox=1`}
                className="inline-flex min-h-8 items-center gap-1 rounded-lg bg-warning px-2.5 py-1 text-xs font-semibold text-white hover:bg-amber-800 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-amber-600"
              >
                <span>{t.projectDetail.openClarificationsBtn}</span>
                <ArrowRight className="h-3.5 w-3.5" />
              </Link>
            )}
            {isRunning && (
              <button
                type="button"
                disabled={cancelling}
                onClick={() => setShowCancelConfirm(true)}
                className="inline-flex min-h-8 items-center gap-1 rounded-lg border border-danger-border bg-danger-soft px-2.5 py-1 text-xs font-medium text-danger-ink hover:bg-rose-100 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-rose-500 disabled:opacity-50"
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
                className="inline-flex min-h-8 items-center gap-1 rounded-lg bg-accent px-2.5 py-1 text-xs font-semibold text-white hover:bg-accent-hover focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-indigo-500 disabled:opacity-50"
              >
                <RotateCw className={`h-3.5 w-3.5 ${retrying ? 'animate-spin motion-reduce:animate-none' : ''}`} />
                {t.projectDetail.retryWorker}
              </button>
            )}
          </div>
        </div>

        {/* Progress Bar */}
        <div
          className="h-2 w-full overflow-hidden rounded-full bg-surface-subtle"
          role="progressbar"
          aria-label={statusLabel}
          aria-valuenow={pct}
          aria-valuemin={0}
          aria-valuemax={100}
        >
          <div
            className={`h-full transition-[width] duration-300 motion-reduce:transition-none ${
              succeeded
                ? 'bg-success'
                : isWaitingInput
                  ? 'bg-warning'
                  : canRetry
                    ? 'bg-danger'
                    : 'bg-accent'
            }`}
            style={{ width: `${pct}%` }}
          />
        </div>

        <div className="flex items-center justify-between gap-2 text-[13px] text-ink-muted">
          <span className="truncate font-medium">{t.runStages[activeStageKey]}</span>
          <button
            type="button"
            aria-expanded={showStages}
            onClick={() => setShowStages((s) => !s)}
            className="inline-flex min-h-8 items-center gap-1 rounded-md px-2 py-1.5 text-xs font-medium text-accent-ink hover:bg-accent-soft focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-indigo-500"
          >
            <span>{t.projectDetail.workerStagesToggle}</span>
            {showStages ? <ChevronUp className="h-3.5 w-3.5" /> : <ChevronDown className="h-3.5 w-3.5" />}
          </button>
        </div>

        {/* 3-Tier DecisionRouter Telemetry */}
        {decisions && decisions.total_decisions > 0 && (
          <div className="border-t border-border-subtle pt-2.5 space-y-1.5">
            <div className="flex items-center justify-between text-xs text-ink">
              <span className="inline-flex items-center gap-1 font-semibold">
                <Cpu className="h-3.5 w-3.5 text-accent" aria-hidden="true" />
                {t.projectDetail.tierTelemetryTitle}
              </span>
              <span className="font-mono text-xs text-ink-muted tabular-nums">
                {decisions.total_decisions} {t.projectDetail.decisionsUnit}
              </span>
            </div>
            <div
              role="img"
              aria-label={`${t.projectDetail.tierTelemetryTitle}: Rule ${Math.round(decisions.tier_breakdown.tier0_rule_pct)}%, Local ${Math.round(decisions.tier_breakdown.tier1_local_pct)}%, LLM ${Math.round(decisions.tier_breakdown.tier2_llm_pct)}%`}
              className="flex h-1.5 w-full overflow-hidden rounded-full bg-surface-subtle"
            >
              {decisions.tier_breakdown.tier0_rule_pct > 0 && (
                <div
                  className="bg-success"
                  style={{ width: `${decisions.tier_breakdown.tier0_rule_pct}%` }}
                />
              )}
              {decisions.tier_breakdown.tier1_local_pct > 0 && (
                <div
                  className="bg-info"
                  style={{ width: `${decisions.tier_breakdown.tier1_local_pct}%` }}
                />
              )}
              {decisions.tier_breakdown.tier2_llm_pct > 0 && (
                <div
                  className="bg-violet-600"
                  style={{ width: `${decisions.tier_breakdown.tier2_llm_pct}%` }}
                />
              )}
            </div>
            <div className="flex flex-wrap items-center gap-x-3 gap-y-1 text-xs font-mono text-ink-muted tabular-nums">
              <span className="inline-flex items-center gap-1">
                <span className="h-2 w-2 rounded-full bg-success" aria-hidden="true" />
                Rule {Math.round(decisions.tier_breakdown.tier0_rule_pct)}%
              </span>
              <span className="inline-flex items-center gap-1">
                <span className="h-2 w-2 rounded-full bg-info" aria-hidden="true" />
                Local {Math.round(decisions.tier_breakdown.tier1_local_pct)}%
              </span>
              <span className="inline-flex items-center gap-1">
                <span className="h-2 w-2 rounded-full bg-violet-600" aria-hidden="true" />
                LLM {Math.round(decisions.tier_breakdown.tier2_llm_pct)}%
              </span>
            </div>
          </div>
        )}

        {showStages && (
          <div className="grid grid-cols-2 gap-1.5 sm:grid-cols-4">
            {STAGE_KEYS.map((key, idx) => {
              const num = idx + 1;
              const isDone = succeeded || (isWaitingInput && num < 5) || num < activeStageNum;
              const isCurrent =
                (isRunning && num === activeStageNum) || (isWaitingInput && num === 5);
              return (
                <div
                  key={key}
                  className={`rounded-lg border px-2 py-1 text-xs font-medium truncate ${
                    isDone
                      ? 'border-success-border bg-success-soft text-success-ink'
                      : isCurrent
                        ? isWaitingInput
                          ? 'border-warning-border bg-warning-soft text-warning-ink'
                          : 'border-indigo-300 bg-accent-soft text-accent-ink'
                        : 'border-border-subtle bg-canvas text-ink-muted'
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
            className="rounded-xl border border-warning-border bg-warning-soft px-3 py-2 text-xs text-warning-ink"
          >
            {t.projectDetail.pollErrorWarning}
          </div>
        )}

        {(run.errorMessage || actionError) && (
          <div
            role="alert"
            className="rounded-xl border border-danger-border bg-danger-soft px-3 py-2.5 text-xs text-danger-ink space-y-1"
          >
            <div className="font-semibold">
              {actionError ? actionError.title : t.projectDetail.workerFailedTitle}
            </div>
            {run.errorMessage && <div className="text-danger-ink">{run.errorMessage}</div>}
            {actionError?.hint && <div className="text-danger-ink">{actionError.hint}</div>}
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
