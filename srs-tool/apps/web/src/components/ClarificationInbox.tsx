import { useEffect, useState } from 'react';
import { HelpCircle, Send, ShieldAlert, SkipForward, Sparkles, X } from 'lucide-react';
import { api, formatApiError, type ClarificationQuestion } from '../api/client';
import { useDialogFocusTrap } from '../hooks/useDialogFocusTrap';
import { useI18n } from '../i18n/I18nProvider';

interface ClarificationInboxProps {
  open: boolean;
  questions: ClarificationQuestion[];
  onClose: () => void;
  onAnswered: () => void;
}

export function ClarificationInbox({
  open,
  questions,
  onClose,
  onAnswered,
}: ClarificationInboxProps) {
  const { locale, t } = useI18n();
  const drawerRef = useDialogFocusTrap(open);
  const [answers, setAnswers] = useState<Record<string, string>>({});
  const [busyId, setBusyId] = useState<string | null>(null);
  const [error, setError] = useState<{ title: string; hint?: string } | null>(null);

  useEffect(() => {
    if (!open) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape' && !busyId) onClose();
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [open, busyId, onClose]);

  if (!open) return null;

  const pending = questions.filter((q) => q.status === 'pending');
  const resolved = questions.filter((q) => q.status !== 'pending');

  const handleAnswer = async (qId: string, skip = false) => {
    setBusyId(qId);
    setError(null);
    try {
      const answer = skip ? undefined : answers[qId] ?? '';
      await api.requirements.answerQuestion(qId, { answer, skip });
      onAnswered();
    } catch (err) {
      setError(formatApiError(err, locale));
    } finally {
      setBusyId(null);
    }
  };

  return (
    <div
      className="fixed inset-0 z-50 flex justify-end bg-slate-900/35 backdrop-blur-xs"
      role="dialog"
      aria-modal="true"
      aria-labelledby="clarification-inbox-title"
      onClick={(e) => {
        if (e.target === e.currentTarget && !busyId) onClose();
      }}
    >
      <div
        ref={drawerRef}
        tabIndex={-1}
        className="flex h-full w-full max-w-xl flex-col border-l border-slate-200 bg-white shadow-2xl focus:outline-none"
      >
        <div className="flex items-center justify-between border-b border-slate-200 px-5 py-4">
          <div className="flex items-center gap-2">
            <HelpCircle className="h-5 w-5 text-amber-600" />
            <h2 id="clarification-inbox-title" className="text-base font-semibold text-slate-900">
              {t.requirements.inboxTitle} ({pending.length})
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

        <div className="flex-1 space-y-4 overflow-y-auto p-5 bg-slate-50/50">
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

          {pending.length === 0 ? (
            <div className="rounded-xl border border-slate-200 bg-white p-8 text-center text-sm text-slate-600">
              {t.requirements.inboxEmpty}
            </div>
          ) : (
            pending.map((q) => (
              <div
                key={q.id}
                className="rounded-xl border border-slate-200 bg-white p-4 shadow-xs space-y-3"
              >
                <div className="space-y-1">
                  <div className="flex flex-wrap items-center gap-1.5">
                    {q.topicGroup && (
                      <span className="inline-block rounded bg-indigo-50 px-2 py-0.5 font-mono text-xs font-semibold uppercase text-indigo-700 border border-indigo-200">
                        {q.topicGroup}
                      </span>
                    )}
                    {q.ruleId && (
                      <span className="inline-block rounded bg-slate-100 px-2 py-0.5 font-mono text-xs text-slate-600">
                        {q.ruleId}
                      </span>
                    )}
                  </div>
                  <p className="text-sm font-medium text-slate-900">{q.text}</p>
                </div>

                {q.proposedValue && (
                  <div className="flex flex-wrap items-center justify-between gap-2 rounded-lg border border-amber-200 bg-amber-50 px-3 py-2 text-xs">
                    <div className="flex items-center gap-1.5 text-amber-800">
                      <Sparkles className="h-3.5 w-3.5" />
                      <span>
                        {t.requirements.proposedValue}: <strong>{q.proposedValue}</strong>
                      </span>
                    </div>
                    <button
                      type="button"
                      onClick={() =>
                        setAnswers((prev) => ({ ...prev, [q.id]: q.proposedValue ?? '' }))
                      }
                      className="rounded bg-amber-100 px-2 py-0.5 font-medium text-amber-900 hover:bg-amber-200 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-amber-500"
                    >
                      {t.requirements.useProposed}
                    </button>
                  </div>
                )}

                <textarea
                  rows={2}
                  aria-label={q.text}
                  value={answers[q.id] ?? ''}
                  onChange={(e) => setAnswers((prev) => ({ ...prev, [q.id]: e.target.value }))}
                  placeholder={t.requirements.answerPlaceholder}
                  className="w-full rounded-xl border border-slate-300 bg-white p-2.5 text-[13px] text-slate-900 placeholder:text-slate-600 focus:border-indigo-500 focus:outline-none focus:ring-2 focus:ring-indigo-500/20"
                />

                <div className="flex flex-wrap items-center justify-between gap-2">
                  <button
                    type="button"
                    disabled={busyId === q.id}
                    onClick={() => handleAnswer(q.id, true)}
                    className="inline-flex items-center gap-1.5 rounded-lg border border-slate-200 bg-white px-3 py-1.5 text-xs font-medium text-slate-700 hover:bg-slate-50 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-indigo-500 disabled:opacity-50"
                  >
                    <SkipForward className="h-3.5 w-3.5" />
                    {t.requirements.skipAsAssumption}
                  </button>
                  <button
                    type="button"
                    disabled={busyId === q.id || !(answers[q.id] ?? '').trim()}
                    onClick={() => handleAnswer(q.id, false)}
                    className="inline-flex items-center gap-1.5 rounded-lg bg-indigo-600 px-3.5 py-1.5 text-xs font-semibold text-white hover:bg-indigo-700 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-indigo-500 disabled:opacity-50"
                  >
                    <Send className="h-3.5 w-3.5" />
                    {t.requirements.submitAnswer}
                  </button>
                </div>
              </div>
            ))
          )}

          {resolved.length > 0 && (
            <div className="space-y-2.5 border-t border-slate-200 pt-4">
              <h3 className="text-xs font-semibold text-slate-700">
                {t.requirements.inboxResolvedTitle} ({resolved.length})
              </h3>
              <div className="space-y-2">
                {resolved.map((q) => (
                  <div
                    key={q.id}
                    className="rounded-xl border border-slate-200 bg-white/80 p-3 text-xs space-y-1.5"
                  >
                    <div className="flex items-start justify-between gap-2">
                      <p className="text-sm font-medium text-slate-800">{q.text}</p>
                      <span
                        className={`shrink-0 rounded-full border px-2 py-0.5 text-xs font-medium ${
                          q.status === 'skipped'
                            ? 'border-sky-200 bg-sky-50 text-sky-700'
                            : 'border-emerald-200 bg-emerald-50 text-emerald-700'
                        }`}
                      >
                        {q.status === 'skipped'
                          ? t.requirements.inboxSkippedLabel
                          : t.requirements.inboxAnsweredLabel}
                      </span>
                    </div>
                    {q.answer && (
                      <p className="rounded-lg bg-slate-50 px-2.5 py-1.5 text-slate-700 border border-slate-200">
                        {q.answer}
                      </p>
                    )}
                  </div>
                ))}
              </div>
            </div>
          )}
        </div>
      </div>
    </div>
  );
}
