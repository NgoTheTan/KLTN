import React, { useEffect, useRef, useState } from 'react';
import {
  Bot,
  Check,
  ChevronDown,
  ChevronUp,
  Layers,
  Loader2,
  Maximize2,
  Send,
  ShieldAlert,
  Sparkles,
  User,
  X,
} from 'lucide-react';
import {
  api,
  formatApiError,
  type AgentPatchProposal,
  type AgentSessionDetail,
  type DiagramViewType,
} from '../api/client';
import { useDialogFocusTrap } from '../hooks/useDialogFocusTrap';
import { useI18n } from '../i18n/I18nProvider';

interface AgentPatchSidebarProps {
  projectId: string;
  activeView?: DiagramViewType;
  onModelUpdated: () => void;
  onSwitchView?: (view: DiagramViewType) => void;
  onClose?: () => void;
}

interface ChatMessage {
  id: string;
  role: 'user' | 'assistant';
  text: string;
  proposal?: AgentPatchProposal;
  decision?: 'accepted' | 'rejected' | 'auto_applied';
}

function loadStoredChat(
  projectId: string,
  welcomeText: string,
): { sessionId: string | null; messages: ChatMessage[] } {
  const defaultMessages: ChatMessage[] = [
    { id: 'welcome', role: 'assistant', text: welcomeText },
  ];
  try {
    if (typeof sessionStorage === 'undefined') {
      return { sessionId: null, messages: defaultMessages };
    }
    const raw = sessionStorage.getItem(`srs_tool_chat_${projectId}`);
    if (!raw) return { sessionId: null, messages: defaultMessages };
    const parsed = JSON.parse(raw) as { sessionId?: string | null; messages?: ChatMessage[] };
    const msgs =
      Array.isArray(parsed.messages) && parsed.messages.length > 0
        ? parsed.messages
        : defaultMessages;
    return { sessionId: parsed.sessionId ?? null, messages: msgs };
  } catch {
    return { sessionId: null, messages: defaultMessages };
  }
}

export function AgentPatchSidebar({
  projectId,
  activeView,
  onModelUpdated,
  onSwitchView,
  onClose,
}: AgentPatchSidebarProps) {
  const { locale, t } = useI18n();
  const localeRef = useRef(locale);
  localeRef.current = locale;

  const [initialChat] = useState(() => loadStoredChat(projectId, t.workflow.chatbotWelcome));
  const [sessionId, setSessionId] = useState<string | null>(initialChat.sessionId);
  const [session, setSession] = useState<AgentSessionDetail | null>(null);
  const [messages, setMessages] = useState<ChatMessage[]>(initialChat.messages);
  const [input, setInput] = useState('');
  const [autoApply, setAutoApply] = useState(false);
  const [showChips, setShowChips] = useState(false);
  const [sending, setSending] = useState(false);
  const [decidingId, setDecidingId] = useState<string | null>(null);
  const [error, setError] = useState<{ title: string; hint?: string } | null>(null);
  const [expandedSvg, setExpandedSvg] = useState<string | null>(null);
  const threadRef = useRef<HTMLDivElement | null>(null);
  const prevMsgCountRef = useRef(initialChat.messages.length);
  const expandedDialogRef = useDialogFocusTrap(Boolean(expandedSvg));

  // Reload stored thread when projectId changes
  useEffect(() => {
    const loaded = loadStoredChat(projectId, t.workflow.chatbotWelcome);
    setSessionId(loaded.sessionId);
    setMessages(loaded.messages);
    setSession(null);
  }, [projectId]);

  // Persist chat thread per project across Step 2 <-> Step 3 route switches
  useEffect(() => {
    try {
      if (typeof sessionStorage === 'undefined') return;
      sessionStorage.setItem(
        `srs_tool_chat_${projectId}`,
        JSON.stringify({
          sessionId: session?.id ?? sessionId,
          messages: messages.slice(-40),
        }),
      );
    } catch {
      // Ignore storage quota errors
    }
  }, [projectId, session?.id, sessionId, messages]);

  // Update welcome copy in-place on locale switch without wiping active chat thread
  useEffect(() => {
    setMessages((prev) => {
      if (prev.length === 0) {
        return [{ id: 'welcome', role: 'assistant', text: t.workflow.chatbotWelcome }];
      }
      return prev.map((m) =>
        m.id === 'welcome' ? { ...m, text: t.workflow.chatbotWelcome } : m,
      );
    });
  }, [t.workflow.chatbotWelcome]);

  useEffect(() => {
    let active = true;
    if (sessionId) {
      api.agent
        .getSession(sessionId)
        .then((s) => {
          if (active) setSession(s);
        })
        .catch(() => {
          // Stale session; create fresh one lazily on next message or below
          api.agent
            .createSession(projectId)
            .then((s) => {
              if (active) {
                setSession(s);
                setSessionId(s.id);
              }
            })
            .catch((err) => {
              if (active) setError(formatApiError(err, localeRef.current));
            });
        });
    } else {
      api.agent
        .createSession(projectId)
        .then((s) => {
          if (active) {
            setSession(s);
            setSessionId(s.id);
          }
        })
        .catch((err) => {
          if (active) setError(formatApiError(err, localeRef.current));
        });
    }
    return () => {
      active = false;
    };
  }, [projectId]);

  useEffect(() => {
    const added = messages.length > prevMsgCountRef.current;
    prevMsgCountRef.current = messages.length;
    if (!added && !sending) return;
    const container = threadRef.current;
    if (!container) return;
    const reduced =
      typeof window !== 'undefined' &&
      window.matchMedia?.('(prefers-reduced-motion: reduce)').matches;
    container.scrollTo({ top: container.scrollHeight, behavior: reduced ? 'auto' : 'smooth' });
  }, [messages.length, sending]);

  useEffect(() => {
    if (!expandedSvg) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') setExpandedSvg(null);
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [expandedSvg]);

  const sendPrompt = async (promptText: string) => {
    const trimmed = promptText.trim();
    if (!trimmed || sending) return;
    setSending(true);
    setError(null);
    setShowChips(false);

    const userMsgId = `u-${crypto.randomUUID()}`;
    const userMsg: ChatMessage = {
      id: userMsgId,
      role: 'user',
      text: trimmed,
    };
    setMessages((prev) => [...prev, userMsg]);

    try {
      let currentSession = session;
      if (!currentSession) {
        currentSession = await api.agent.createSession(projectId);
        setSession(currentSession);
        setSessionId(currentSession.id);
      }

      const res = await api.agent.sendMessage(currentSession.id, trimmed, {
        auto_apply: autoApply,
        active_view: activeView,
      });

      setInput('');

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
      // Remove failed optimistic user bubble and restore prompt so user never loses text
      setMessages((prev) => prev.filter((m) => m.id !== userMsgId));
      setInput(trimmed);
      setError(formatApiError(err, locale));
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
      setError(formatApiError(err, locale));
    } finally {
      setDecidingId(null);
    }
  };

  const diagramChips = [
    t.workflow.chips.seq,
    t.workflow.chips.er,
    t.workflow.chips.deploy,
  ];
  const architectureChips = [
    t.workflow.chips.cache,
    t.workflow.chips.queue,
    t.workflow.chips.goBackend,
    t.workflow.chips.mongoDb,
  ];

  const activeViewLabel = activeView ? t.workflow.diagramTypes[activeView] : null;

  return (
    <>
      <div className="flex h-full flex-col overflow-hidden rounded-2xl border border-border-subtle bg-surface shadow-xs">
        {/* Header */}
        <div className="border-b border-border-subtle bg-canvas/90 px-4 py-3 space-y-2">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div className="flex items-center gap-2 min-w-0 flex-1">
              <div className="flex h-7 w-7 shrink-0 items-center justify-center rounded-lg bg-accent text-white">
                <Bot className="h-4 w-4" />
              </div>
              <div className="min-w-0">
                <h2 className="text-[13px] font-bold text-ink truncate">
                  {t.workflow.chatbotTitle}
                </h2>
                {activeViewLabel && (
                  <p className="text-xs text-ink-muted truncate font-medium">
                    {activeViewLabel}
                  </p>
                )}
              </div>
            </div>

            <div className="flex shrink-0 items-center gap-1.5">
              <button
                type="button"
                aria-expanded={showChips}
                onClick={() => setShowChips((s) => !s)}
                className="inline-flex min-h-8 shrink-0 items-center gap-1 rounded-lg border border-border-subtle bg-surface px-2.5 py-1 text-xs font-medium text-ink hover:bg-canvas focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-indigo-500"
              >
                <span>{t.workflow.quickPromptsToggle}</span>
                {showChips ? (
                  <ChevronUp className="h-3.5 w-3.5" />
                ) : (
                  <ChevronDown className="h-3.5 w-3.5" />
                )}
              </button>
              {onClose && (
                <button
                  type="button"
                  aria-label={t.architecture.hideAiAssistant}
                  title={t.architecture.hideAiAssistant}
                  onClick={onClose}
                  className="inline-flex min-h-9 min-w-9 sm:min-h-8 sm:min-w-8 items-center justify-center rounded-lg border border-border-subtle bg-surface text-ink-muted hover:bg-surface-subtle hover:text-ink focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-indigo-500"
                >
                  <X className="h-4 w-4" />
                </button>
              )}
            </div>
          </div>

          <div className="flex flex-wrap items-center justify-between gap-2 pt-0.5">
            <label htmlFor="agent-auto-apply" className="flex min-h-8 py-1 items-center gap-1.5 text-xs text-ink cursor-pointer select-none">
              <input
                id="agent-auto-apply"
                name="autoApply"
                type="checkbox"
                checked={autoApply}
                onChange={(e) => setAutoApply(e.target.checked)}
                className="h-4 w-4 rounded border-border-control text-accent focus:ring-indigo-500"
              />
              <span>{t.workflow.autoApplyToggle}</span>
            </label>
            <span
              className={`text-xs ${
                autoApply ? 'text-warning-ink font-medium' : 'text-ink-muted'
              }`}
            >
              {autoApply ? t.workflow.directApplyWarning : t.workflow.previewFirstHint}
            </span>
          </div>

          {/* Collapsible Grouped Quick Prompt Chips */}
          {showChips && (
            <div className="space-y-2 pt-1.5 border-t border-border-subtle/80">
              <div className="space-y-1">
                <div className="text-xs font-semibold text-ink">
                  {t.workflow.chipGroupDiagrams}
                </div>
                <div className="flex flex-wrap gap-1.5">
                  {diagramChips.map((chip) => (
                    <button
                      key={chip}
                      type="button"
                      disabled={sending}
                      onClick={() => sendPrompt(chip)}
                      className="min-h-10 sm:min-h-7 rounded-full border border-accent-border bg-accent-soft px-2.5 py-1 text-xs font-medium text-accent-ink hover:bg-accent-selection focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent transition-colors disabled:opacity-50"
                    >
                      {chip}
                    </button>
                  ))}
                </div>
              </div>
              <div className="space-y-1">
                <div className="text-xs font-semibold text-ink">
                  {t.workflow.chipGroupArchitecture}
                </div>
                <div className="flex flex-wrap gap-1.5">
                  {architectureChips.map((chip) => (
                    <button
                      key={chip}
                      type="button"
                      disabled={sending}
                      onClick={() => sendPrompt(chip)}
                      className="min-h-10 sm:min-h-7 rounded-full border border-accent-border bg-accent-soft px-2.5 py-1 text-xs font-medium text-accent-ink hover:bg-accent-selection focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent transition-colors disabled:opacity-50"
                    >
                      {chip}
                    </button>
                  ))}
                </div>
              </div>
            </div>
          )}
        </div>

        {/* Chat Thread */}
        <div
          ref={threadRef}
          className="flex-1 space-y-3 overflow-y-auto bg-canvas/50 p-4"
          aria-live="polite"
        >
          {messages.map((m) => (
            <div
              key={m.id}
              className={`flex gap-2.5 ${m.role === 'user' ? 'justify-end' : 'justify-start'}`}
            >
              {m.role === 'assistant' && (
                <div className="mt-0.5 flex h-6 w-6 shrink-0 items-center justify-center rounded-full bg-accent-selection text-accent-ink">
                  <Sparkles className="h-3.5 w-3.5" />
                </div>
              )}

              <div
                className={`min-w-0 max-w-[88%] rounded-2xl px-3.5 py-2.5 text-[13px] leading-relaxed space-y-2 ${
                  m.role === 'user'
                    ? 'bg-accent text-white shadow-xs'
                    : 'bg-surface-subtle text-ink'
                }`}
              >
                <p className="whitespace-pre-wrap break-words">{m.text}</p>

                {m.proposal && (
                  <div className="space-y-2 border-t border-border-subtle pt-2">
                    <div className="flex flex-wrap items-center justify-between gap-2 text-xs text-ink-muted">
                      <span className="font-mono tabular-nums">
                        {m.proposal.operations_count} {t.diagramEditor.opsUnit} ·{' '}
                        {m.proposal.token_cost} {t.diagramEditor.tokensUnit}
                      </span>
                      {m.proposal.suggested_diagram_type && (
                        <span className="inline-flex items-center gap-1 rounded bg-info-soft px-1.5 py-0.5 font-mono text-xs text-info-ink border border-info-border">
                          <Layers className="h-3 w-3" />
                          {t.workflow.diagramTypes[m.proposal.suggested_diagram_type]}
                        </span>
                      )}
                    </div>

                    {m.proposal.preview_svg && !m.decision && (
                      <div className="space-y-1.5">
                        <div className="max-h-52 overflow-auto rounded-lg border border-border-subtle bg-canvas p-1.5">
                          <div
                            className="[&_svg]:h-auto [&_svg]:w-full"
                            role="img"
                            aria-label={t.diagramEditor.draftPreview}
                            dangerouslySetInnerHTML={{ __html: m.proposal.preview_svg }}
                          />
                        </div>
                        <button
                          type="button"
                          onClick={() => setExpandedSvg(m.proposal!.preview_svg!)}
                          className="inline-flex min-h-10 sm:min-h-7 items-center gap-1 px-2 py-1 text-xs font-medium text-accent-ink hover:underline focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent rounded"
                        >
                          <Maximize2 className="h-3 w-3" />
                          {t.workflow.expandPreview}
                        </button>
                      </div>
                    )}

                    {m.decision === 'auto_applied' && (
                      <div className="inline-flex items-center gap-1 rounded-md bg-success-soft px-2 py-0.5 text-xs font-medium text-success-ink border border-success-border">
                        <Check className="h-3 w-3" />
                        {t.diagramEditor.patchAccepted}
                        {m.proposal.new_version ? ` (v${m.proposal.new_version})` : ''}
                      </div>
                    )}

                    {m.decision === 'accepted' && (
                      <div className="inline-flex items-center gap-1 rounded-md bg-success-soft px-2 py-0.5 text-xs font-medium text-success-ink border border-success-border">
                        <Check className="h-3 w-3" />
                        {t.diagramEditor.patchAccepted}
                      </div>
                    )}

                    {m.decision === 'rejected' && (
                      <div className="inline-flex items-center gap-1 rounded-md bg-surface-subtle px-2 py-0.5 text-xs text-ink-muted">
                        <X className="h-3 w-3" />
                        {t.diagramEditor.patchRejected}
                      </div>
                    )}

                    {!m.decision && m.proposal.operations_count > 0 && (
                      <div className="flex flex-wrap items-center gap-2">
                        <button
                          type="button"
                          disabled={decidingId === m.proposal.patch_id}
                          onClick={() => handleDecision(m.id, m.proposal!.patch_id, true)}
                          className="inline-flex min-h-8 items-center gap-1 rounded-lg bg-success px-2.5 py-1 text-xs font-semibold text-white hover:bg-emerald-800 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-emerald-600 disabled:opacity-50"
                        >
                          <Check className="h-3.5 w-3.5" />
                          {t.diagramEditor.acceptPatch}
                        </button>
                        <button
                          type="button"
                          disabled={decidingId === m.proposal.patch_id}
                          onClick={() => handleDecision(m.id, m.proposal!.patch_id, false)}
                          className="inline-flex min-h-8 items-center gap-1 rounded-lg border border-border-subtle bg-surface px-2.5 py-1 text-xs font-medium text-ink hover:bg-surface-subtle focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-indigo-500 disabled:opacity-50"
                        >
                          <X className="h-3.5 w-3.5" />
                          {t.diagramEditor.rejectPatch}
                        </button>
                      </div>
                    )}
                  </div>
                )}
              </div>

              {m.role === 'user' && (
                <div className="mt-0.5 flex h-6 w-6 shrink-0 items-center justify-center rounded-full bg-slate-200 text-ink">
                  <User className="h-3.5 w-3.5" />
                </div>
              )}
            </div>
          ))}

          {sending && (
            <div className="flex gap-2.5 justify-start">
              <div className="mt-0.5 flex h-6 w-6 shrink-0 items-center justify-center rounded-full bg-indigo-100 text-accent-ink">
                <Loader2 className="h-3.5 w-3.5 animate-spin motion-reduce:animate-none" />
              </div>
              <div className="rounded-2xl bg-surface-subtle px-3.5 py-2 text-[13px] text-ink-muted">
                {t.workflow.chatbotThinking}
              </div>
            </div>
          )}
        </div>

        {error && (
          <div
            role="alert"
            className="flex items-start gap-2 border-t border-danger-border bg-danger-soft px-3.5 py-2.5 text-xs text-danger-ink"
          >
            <ShieldAlert className="mt-0.5 h-3.5 w-3.5 shrink-0 text-danger" />
            <div className="min-w-0">
              <div className="font-semibold">{error.title}</div>
              {error.hint && <div className="mt-0.5 text-danger-ink">{error.hint}</div>}
            </div>
          </div>
        )}

        {/* Input Composer */}
        <form onSubmit={handleSubmit} className="border-t border-border-subtle bg-surface p-3">
          <div className="flex items-center gap-2 min-w-0">
            <input
              id="agent-chat-input"
              name="chatPrompt"
              type="text"
              aria-label={t.workflow.chatbotTitle}
              value={input}
              onChange={(e) => setInput(e.target.value)}
              placeholder={t.workflow.chatbotPlaceholder}
              disabled={sending}
              className="min-w-0 flex-1 rounded-xl border border-border-control bg-canvas px-3 py-2 text-[13px] text-ink placeholder:text-ink-muted focus:border-indigo-500 focus:bg-surface focus:outline-none focus:ring-2 focus:ring-indigo-500/20"
            />
            <button
              type="submit"
              disabled={sending || !input.trim()}
              className="inline-flex min-h-9 shrink-0 items-center gap-1.5 rounded-xl bg-accent px-3.5 py-2 text-xs font-semibold text-white hover:bg-accent-hover focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-indigo-500 disabled:opacity-50"
            >
              <Send className="h-3.5 w-3.5" />
              <span>{t.workflow.chatbotSend}</span>
            </button>
          </div>
        </form>
      </div>

      {/* Full-size SVG Preview Modal */}
      {expandedSvg && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/50 p-4 backdrop-blur-xs"
          role="dialog"
          aria-modal="true"
          aria-label={t.diagramEditor.draftPreview}
          onClick={(e) => {
            if (e.target === e.currentTarget) setExpandedSvg(null);
          }}
        >
          <div
            ref={expandedDialogRef}
            tabIndex={-1}
            className="flex max-h-[88vh] w-full max-w-4xl flex-col rounded-2xl border border-border-subtle bg-surface shadow-2xl overflow-hidden focus:outline-none"
          >
            <div className="flex items-center justify-between border-b border-border-subtle px-5 py-3">
              <h2 className="text-sm font-bold text-ink">{t.diagramEditor.draftPreview}</h2>
              <button
                type="button"
                aria-label={t.common.close}
                onClick={() => setExpandedSvg(null)}
                className="inline-flex min-h-9 min-w-9 items-center justify-center rounded-lg text-ink-muted hover:bg-surface-subtle hover:text-ink focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-indigo-500"
              >
                <X className="h-4 w-4" />
              </button>
            </div>
            <div className="blueprint-grid flex-1 overflow-auto p-6">
              <div
                className="mx-auto rounded-xl border border-border-subtle bg-surface p-4 shadow-xs [&_svg]:h-auto [&_svg]:w-full"
                role="img"
                aria-label={t.diagramEditor.draftPreview}
                dangerouslySetInnerHTML={{ __html: expandedSvg }}
              />
            </div>
          </div>
        </div>
      )}
    </>
  );
}
