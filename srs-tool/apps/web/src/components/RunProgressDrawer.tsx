import { useEffect, useState } from 'react';
import { Activity, AlertTriangle, CheckCircle2, Loader2, XCircle } from 'lucide-react';
import { api, type RunRecord } from '../api/client';
import { useI18n } from '../i18n/I18nProvider';

interface RunProgressDrawerProps {
  run: RunRecord | null;
  onRunUpdated: (run: RunRecord) => void;
  onRunFinished: () => void;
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
}: RunProgressDrawerProps) {
  const { t } = useI18n();
  const [cancelling, setCancelling] = useState(false);

  const isRunning = run?.status === 'queued' || run?.status === 'running';

  useEffect(() => {
    if (!run || !isRunning) return;

    let closed = false;
    const handleEvent = (ev: MessageEvent) => {
      try {
        const payload = JSON.parse(ev.data) as Partial<RunRecord>;
        const next: RunRecord = { ...run, ...payload };
        onRunUpdated(next);
        if (isTerminalStatus(next.status)) {
          closed = true;
          es.close();
          onRunFinished();
        }
      } catch {
        // Ignore malformed SSE chunks
      }
    };

    const es = api.subscribeToRun(run.id, handleEvent);
    es.addEventListener('progress', (ev) => handleEvent(ev as MessageEvent));

    const pollTimer = window.setInterval(async () => {
      if (closed) return;
      try {
        const latest = await api.projects.getRun(run.id);
        onRunUpdated(latest);
        if (isTerminalStatus(latest.status)) {
          closed = true;
          es.close();
          window.clearInterval(pollTimer);
          onRunFinished();
        }
      } catch {
        // Transient network hiccup during poll
      }
    }, 1000);

    return () => {
      closed = true;
      es.close();
      window.clearInterval(pollTimer);
    };
  }, [run?.id, run?.status]);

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
  const succeeded = run.status === 'succeeded' || run.status === 'waiting_input';

  const handleCancel = async () => {
    setCancelling(true);
    try {
      await api.projects.cancelRun(run.id);
      const updated = await api.projects.getRun(run.id);
      onRunUpdated(updated);
      onRunFinished();
    } finally {
      setCancelling(false);
    }
  };

  return (
    <div className="rounded-xl border border-slate-200 bg-white p-4 shadow-xs space-y-3">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex items-center gap-2">
          {succeeded ? (
            <CheckCircle2 className="h-4 w-4 text-emerald-600" />
          ) : run.status === 'failed' || run.status === 'cancelled' ? (
            <AlertTriangle className="h-4 w-4 text-rose-600" />
          ) : (
            <Loader2 className="h-4 w-4 animate-spin text-indigo-600" />
          )}
          <span className="text-xs font-semibold text-slate-800">
            {isRunning ? t.workflow.workerAutoRunning : `Worker · ${run.status.toUpperCase()}`}
          </span>
          <span className="rounded-full bg-slate-100 px-2 py-0.5 font-mono text-[11px] font-medium text-slate-700">
            {pct}%
          </span>
        </div>

        <div className="flex items-center gap-2">
          {isRunning && (
            <button
              type="button"
              disabled={cancelling}
              onClick={handleCancel}
              className="inline-flex items-center gap-1 rounded-lg border border-rose-200 bg-rose-50 px-2.5 py-1 text-[11px] font-medium text-rose-700 hover:bg-rose-100 disabled:opacity-50"
            >
              <XCircle className="h-3 w-3" />
              {t.projectDetail.cancelRun}
            </button>
          )}
        </div>
      </div>

      {/* Progress Bar */}
      <div className="h-2 w-full overflow-hidden rounded-full bg-slate-100">
        <div
          className={`h-full transition-all duration-300 ${
            succeeded
              ? 'bg-emerald-500'
              : run.status === 'failed' || run.status === 'cancelled'
                ? 'bg-rose-500'
                : 'bg-indigo-600'
          }`}
          style={{ width: `${pct}%` }}
        />
      </div>

      {/* Stage Stepper S1..S8 */}
      <div className="grid grid-cols-2 gap-1.5 sm:grid-cols-4">
        {STAGE_KEYS.map((key, idx) => {
          const num = idx + 1;
          const isDone = succeeded || num < activeStageNum;
          const isCurrent = isRunning && num === activeStageNum;
          return (
            <div
              key={key}
              className={`rounded-lg border px-2 py-1 text-[11px] font-medium truncate ${
                isDone
                  ? 'border-emerald-200 bg-emerald-50 text-emerald-700'
                  : isCurrent
                    ? 'border-indigo-300 bg-indigo-50 text-indigo-700 animate-pulse'
                    : 'border-slate-200 bg-slate-50 text-slate-500'
              }`}
              title={t.runStages[key]}
            >
              {t.runStages[key]}
            </div>
          );
        })}
      </div>

      {run.errorMessage && (
        <div className="rounded-lg border border-rose-200 bg-rose-50 px-3 py-2 text-xs text-rose-700">
          {run.errorMessage}
        </div>
      )}
    </div>
  );
}
