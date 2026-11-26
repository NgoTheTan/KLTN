import React, { useEffect, useRef, useState } from 'react';
import { Bot, Check, Layers, Send, Sparkles, User, X } from 'lucide-react';
import {
  api,
  formatApiError,
  type AgentPatchProposal,
  type AgentSessionDetail,
  type DiagramViewType,
} from '../api/client';
import { useI18n } from '../i18n/I18nProvider';

interface AgentPatchSidebarProps {
  projectId: string;
  activeView?: DiagramViewType;
  onModelUpdated: () => void;
  onSwitchView?: (view: DiagramViewType) => void;
}

interface ChatMessage {
  id: string;
  role: 'user' | 'assistant';
  text: string;
  proposal?: AgentPatchProposal;
  decision?: 'accepted' | 'rejected' | 'auto_applied';
}

export function AgentPatchSidebar({
  projectId,
  activeView,
  onModelUpdated,
  onSwitchView,
}: AgentPatchSidebarProps) {
  const { locale, t } = useI18n();
  const [session, setSession] = useState<AgentSessionDetail | null>(null);
  const [messages, setMessages] = useState<ChatMessage[]>([]);
  const [input, setInput] = useState('');
  const [autoApply, setAutoApply] = useState(true);
  const [sending, setSending] = useState(false);
  const [decidingId, setDecidingId] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const endRef = useRef<HTMLDivElement | null>(null);

  useEffect(() => {
    setMessages([
      {
        id: 'welcome',
        role: 'assistant',
        text: t.workflow.chatbotWelcome,
      },
    ]);
  }, [t.workflow.chatbotWelcome]);

  useEffect(() => {
    let active = true;
    api.agent
      .createSession(projectId)
      .then((s) => {
        if (active) setSession(s);
      })
      .catch(() => {});
    return () => {
      active = false;
    };
  }, [projectId]);

  useEffect(() => {
    endRef.current?.scrollIntoView({ behavior: 'smooth' });
  }, [messages]);

  const sendPrompt = async (promptText: string) => {
    if (!promptText.trim() || sending) return;
    setSending(true);
    setError(null);

    const userMsg: ChatMessage = {
      id: `u-${Date.now()}`,
      role: 'user',
      text: promptText.trim(),
    };
    setMessages((prev) => [...prev, userMsg]);
    setInput('');

    try {
      let currentSession = session;
      if (!currentSession) {
        currentSession = await api.agent.createSession(projectId);
        setSession(currentSession);
      }

      const res = await api.agent.sendMessage(currentSession.id, promptText.trim(), {
        auto_apply: autoApply,
        active_view: activeView,
      });

      if (res.suggested_diagram_type && onSwitchView) {
        onSwitchView(res.suggested_diagram_type);
      }

      const appliedImmediately = res.status === 'applied';
      if (appliedImmediately) {
        onModelUpdated();
      }

      const botMsg: ChatMessage = {
        id: `a-${res.patch_id}`,
        role: 'assistant',
        text: res.explanation,
        proposal: res,
        decision: appliedImmediately ? 'auto_applied' : undefined,
      };
      setMessages((prev) => [...prev, botMsg]);
    } catch (err) {
      setError(formatApiError(err, locale).title);
    } finally {
      setSending(false);
    }
  };

  const handleSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    void sendPrompt(input);
  };

  const handleDecision = async (msgId: string, patchId: string, accept: boolean) => {
    setDecidingId(patchId);
    setError(null);
    try {
      if (accept) {
        await api.agent.acceptPatch(patchId);
        setMessages((prev) =>
          prev.map((m) => (m.id === msgId ? { ...m, decision: 'accepted' } : m)),
        );
        onModelUpdated();
      } else {
        await api.agent.rejectPatch(patchId);
        setMessages((prev) =>
          prev.map((m) => (m.id === msgId ? { ...m, decision: 'rejected' } : m)),
        );
      }
    } catch (err) {
      setError(formatApiError(err, locale).title);
    } finally {
      setDecidingId(null);
    }
  };

  const quickChips = [
    t.workflow.chips.seq,
    t.workflow.chips.er,
    t.workflow.chips.deploy,
    t.workflow.chips.cache,
    t.workflow.chips.queue,
    t.workflow.chips.goBackend,
    t.workflow.chips.mongoDb,
  ];

  return (
    <div className="flex h-full flex-col overflow-hidden rounded-2xl border border-slate-200 bg-white shadow-xs">
      {/* Header */}
      <div className="border-b border-slate-200 bg-slate-50/80 px-4 py-3 space-y-2">
        <div className="flex items-center justify-between gap-2">
          <div className="flex items-center gap-2">
            <div className="flex h-7 w-7 items-center justify-center rounded-lg bg-indigo-600 text-white">
              <Bot className="h-4 w-4" />
            </div>
            <div>
              <h3 className="text-xs font-bold text-slate-900">{t.workflow.chatbotTitle}</h3>
              {activeView && (
                <p className="text-[10px] text-slate-500">
                  View: <span className="font-mono uppercase text-indigo-600">{activeView}</span>
                </p>
              )}
            </div>
          </div>

          <label className="flex items-center gap-1.5 text-[11px] text-slate-600 cursor-pointer select-none">
            <input
              type="checkbox"
              checked={autoApply}
              onChange={(e) => setAutoApply(e.target.checked)}
              className="h-3.5 w-3.5 rounded border-slate-300 text-indigo-600 focus:ring-indigo-500"
            />
            <span>{t.workflow.autoApplyToggle}</span>
          </label>
        </div>

        {/* Quick Prompt Chips */}
        <div className="flex flex-wrap gap-1.5">
          {quickChips.map((chip) => (
            <button
              key={chip}
              type="button"
              disabled={sending}
              onClick={() => sendPrompt(chip)}
              className="rounded-full border border-indigo-200 bg-indigo-50/70 px-2.5 py-0.5 text-[11px] font-medium text-indigo-700 hover:bg-indigo-100 transition-colors disabled:opacity-50"
            >
              {chip}
            </button>
          ))}
        </div>
      </div>

      {/* Chat Thread */}
      <div className="flex-1 space-y-3 overflow-y-auto bg-slate-50/40 p-4">
        {messages.map((m) => (
          <div
            key={m.id}
            className={`flex gap-2.5 ${m.role === 'user' ? 'justify-end' : 'justify-start'}`}
          >
            {m.role === 'assistant' && (
              <div className="mt-0.5 flex h-6 w-6 shrink-0 items-center justify-center rounded-full bg-indigo-100 text-indigo-700">
                <Sparkles className="h-3.5 w-3.5" />
              </div>
            )}

            <div
              className={`max-w-[88%] rounded-2xl px-3.5 py-2.5 text-xs leading-relaxed shadow-xs space-y-2 ${
                m.role === 'user'
                  ? 'bg-indigo-600 text-white'
                  : 'border border-slate-200 bg-white text-slate-800'
              }`}
            >
              <p className="whitespace-pre-wrap">{m.text}</p>

              {m.proposal && (
                <div className="space-y-2 border-t border-slate-100 pt-2">
                  <div className="flex flex-wrap items-center justify-between gap-2 text-[10px] text-slate-500">
                    <span className="font-mono">
                      Ops: {m.proposal.operations_count} · {m.proposal.token_cost} tokens
                    </span>
                    {m.proposal.suggested_diagram_type && (
                      <span className="inline-flex items-center gap-1 rounded bg-sky-50 px-1.5 py-0.5 font-mono uppercase text-sky-700 border border-sky-200">
                        <Layers className="h-2.5 w-2.5" />
                        {m.proposal.suggested_diagram_type}
                      </span>
                    )}
                  </div>

                  {m.proposal.preview_svg && !m.decision && (
                    <div className="max-h-40 overflow-hidden rounded-lg border border-slate-200 bg-slate-50 p-1.5">
                      <div
                        className="[&_svg]:h-auto [&_svg]:max-h-36 [&_svg]:w-full"
                        dangerouslySetInnerHTML={{ __html: m.proposal.preview_svg }}
                      />
                    </div>
                  )}

                  {m.decision === 'auto_applied' && (
                    <div className="inline-flex items-center gap-1 rounded-md bg-emerald-50 px-2 py-0.5 text-[11px] font-medium text-emerald-700 border border-emerald-200">
                      <Check className="h-3 w-3" />
                      {t.diagramEditor.patchAccepted}
                      {m.proposal.new_version ? ` (v${m.proposal.new_version})` : ''}
                    </div>
                  )}

                  {m.decision === 'accepted' && (
                    <div className="inline-flex items-center gap-1 rounded-md bg-emerald-50 px-2 py-0.5 text-[11px] font-medium text-emerald-700 border border-emerald-200">
                      <Check className="h-3 w-3" />
                      {t.diagramEditor.patchAccepted}
                    </div>
                  )}

                  {m.decision === 'rejected' && (
                    <div className="inline-flex items-center gap-1 rounded-md bg-slate-100 px-2 py-0.5 text-[11px] text-slate-600">
                      <X className="h-3 w-3" />
                      {t.diagramEditor.patchRejected}
                    </div>
                  )}

                  {!m.decision && m.proposal.operations_count > 0 && (
                    <div className="flex items-center gap-2">
                      <button
                        type="button"
                        disabled={decidingId === m.proposal.patch_id}
                        onClick={() => handleDecision(m.id, m.proposal!.patch_id, true)}
                        className="inline-flex items-center gap-1 rounded-lg bg-emerald-600 px-2.5 py-1 text-[11px] font-semibold text-white hover:bg-emerald-700 disabled:opacity-50"
                      >
                        <Check className="h-3 w-3" />
                        {t.diagramEditor.acceptPatch}
                      </button>
                      <button
                        type="button"
                        disabled={decidingId === m.proposal.patch_id}
                        onClick={() => handleDecision(m.id, m.proposal!.patch_id, false)}
                        className="inline-flex items-center gap-1 rounded-lg border border-slate-200 bg-white px-2.5 py-1 text-[11px] font-medium text-slate-700 hover:bg-slate-100 disabled:opacity-50"
                      >
                        <X className="h-3 w-3" />
                        {t.diagramEditor.rejectPatch}
                      </button>
                    </div>
                  )}
                </div>
              )}
            </div>

            {m.role === 'user' && (
              <div className="mt-0.5 flex h-6 w-6 shrink-0 items-center justify-center rounded-full bg-slate-200 text-slate-700">
                <User className="h-3.5 w-3.5" />
              </div>
            )}
          </div>
        ))}
        <div ref={endRef} />
      </div>

      {error && (
        <div className="border-t border-rose-200 bg-rose-50 px-3.5 py-2 text-[11px] text-rose-700">
          {error}
        </div>
      )}

      {/* Input Composer */}
      <form onSubmit={handleSubmit} className="border-t border-slate-200 bg-white p-3">
        <div className="flex items-center gap-2">
          <input
            type="text"
            value={input}
            onChange={(e) => setInput(e.target.value)}
            placeholder={t.workflow.chatbotPlaceholder}
            disabled={sending}
            className="flex-1 rounded-xl border border-slate-300 bg-slate-50 px-3 py-2 text-xs text-slate-900 placeholder:text-slate-400 focus:border-indigo-500 focus:bg-white focus:outline-none"
          />
          <button
            type="submit"
            disabled={sending || !input.trim()}
            className="inline-flex items-center gap-1.5 rounded-xl bg-indigo-600 px-3.5 py-2 text-xs font-semibold text-white hover:bg-indigo-700 disabled:opacity-50"
          >
            <Send className="h-3.5 w-3.5" />
            <span>{t.workflow.chatbotSend}</span>
          </button>
        </div>
      </form>
    </div>
  );
}
