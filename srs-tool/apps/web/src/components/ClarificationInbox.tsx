import { useState } from 'react';
import { HelpCircle, Send, SkipForward, Sparkles, X } from 'lucide-react';
import { api, formatApiError, type ClarificationQuestion } from '../api/client';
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
  const [answers, setAnswers] = useState<Record<string, string>>({});
  const [busyId, setBusyId] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  if (!open) return null;

  const pending = questions.filter((q) => q.status === 'pending');

  const handleAnswer = async (qId: string, skip = false) => {
    setBusyId(qId);
    setError(null);
    try {
      const answer = skip ? undefined : answers[qId] ?? '';
      await api.requirements.answerQuestion(qId, { answer, skip });
      onAnswered();
    } catch (err) {
      setError(formatApiError(err, locale).title);
    } finally {
      setBusyId(null);
    }
  };

  return (
    <div className="fixed inset-0 z-50 flex justify-end bg-slate-900/35 backdrop-blur-xs">
      <div className="flex h-full w-full max-w-xl flex-col border-l border-slate-200 bg-white shadow-2xl">
        <div className="flex items-center justify-between border-b border-slate-200 px-5 py-4">
          <div className="flex items-center gap-2">
            <HelpCircle className="h-5 w-5 text-amber-600" />
            <h2 className="text-base font-semibold text-slate-900">
              {t.requirements.inboxTitle} ({pending.length})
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

        <div className="flex-1 space-y-4 overflow-y-auto p-5 bg-slate-50/50">
          {error && (
            <div className="rounded-xl border border-rose-200 bg-rose-50 p-3 text-xs text-rose-700">
              {error}
            </div>
          )}

          {pending.length === 0 ? (
            <div className="rounded-xl border border-slate-200 bg-white p-8 text-center text-sm text-slate-500">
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
                      <span className="inline-block rounded bg-indigo-50 px-2 py-0.5 font-mono text-[10px] font-semibold uppercase text-indigo-700 border border-indigo-200">
                        {q.topicGroup}
                      </span>
                    )}
                    {q.ruleId && (
                      <span className="inline-block rounded bg-slate-100 px-2 py-0.5 font-mono text-[10px] text-slate-600">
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
                      className="rounded bg-amber-100 px-2 py-0.5 font-medium text-amber-900 hover:bg-amber-200"
                    >
                      {t.requirements.useProposed}
                    </button>
                  </div>
                )}

                <textarea
                  rows={2}
                  value={answers[q.id] ?? ''}
                  onChange={(e) => setAnswers((prev) => ({ ...prev, [q.id]: e.target.value }))}
                  placeholder={t.requirements.answerPlaceholder}
                  className="w-full rounded-xl border border-slate-300 bg-white p-2.5 text-xs text-slate-900 placeholder:text-slate-400 focus:border-indigo-500 focus:outline-none"
                />

                <div className="flex flex-wrap items-center justify-between gap-2">
                  <button
                    type="button"
                    disabled={busyId === q.id}
                    onClick={() => handleAnswer(q.id, true)}
                    className="inline-flex items-center gap-1.5 rounded-lg border border-slate-200 bg-white px-3 py-1.5 text-xs font-medium text-slate-700 hover:bg-slate-50 disabled:opacity-50"
                  >
                    <SkipForward className="h-3.5 w-3.5" />
                    {t.requirements.skipAsAssumption}
                  </button>
                  <button
                    type="button"
                    disabled={busyId === q.id || !(answers[q.id] ?? '').trim()}
                    onClick={() => handleAnswer(q.id, false)}
                    className="inline-flex items-center gap-1.5 rounded-lg bg-indigo-600 px-3.5 py-1.5 text-xs font-semibold text-white hover:bg-indigo-700 disabled:opacity-50"
                  >
                    <Send className="h-3.5 w-3.5" />
                    {t.requirements.submitAnswer}
                  </button>
                </div>
              </div>
            ))
          )}
        </div>
      </div>
    </div>
  );
}
