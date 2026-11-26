import React, { useCallback, useEffect, useState } from 'react';
import { useNavigate, useParams, useSearchParams } from 'react-router-dom';
import {
  AlertTriangle,
  ArrowRight,
  BookOpen,
  Check,
  CheckCircle2,
  FileText,
  HelpCircle,
  History,
  Lightbulb,
  Plus,
  Search,
  ShieldAlert,
  Sparkles,
  X,
  XCircle,
} from 'lucide-react';
import {
  api,
  formatApiError,
  type ChecklistItemStatus,
  type ClarificationQuestion,
  type GlossaryTerm,
  type ProjectRecord,
  type RequirementRecord,
} from '../api/client';
import { AppShell } from '../components/AppShell';
import { ClarificationInbox } from '../components/ClarificationInbox';
import { OriginBadge, StatusBadge, TierBadge } from '../components/OriginBadge';
import { VersionDiffModal } from '../components/VersionDiffModal';
import { useI18n } from '../i18n/I18nProvider';

function HighlightedQuote({ text, quote }: { text: string; quote?: string | null }) {
  if (!quote || !text.includes(quote)) {
    return <span>{text}</span>;
  }
  const idx = text.indexOf(quote);
  const before = text.slice(0, idx);
  const after = text.slice(idx + quote.length);
  return (
    <span>
      {before}
      <mark className="rounded bg-amber-100 px-1 text-amber-900 font-medium">{quote}</mark>
      {after}
    </span>
  );
}

export function RequirementsPage() {
  const { id: projectId } = useParams<{ id: string }>();
  const navigate = useNavigate();
  const [searchParams, setSearchParams] = useSearchParams();
  const { locale, t } = useI18n();

  const [project, setProject] = useState<ProjectRecord | null>(null);
  const [items, setItems] = useState<RequirementRecord[]>([]);
  const [selected, setSelected] = useState<RequirementRecord | null>(null);
  const [checklist, setChecklist] = useState<ChecklistItemStatus[]>([]);
  const [questions, setQuestions] = useState<ClarificationQuestion[]>([]);
  const [glossary, setGlossary] = useState<GlossaryTerm[]>([]);

  // Filters
  const [search, setSearch] = useState('');
  const [typeFilter, setTypeFilter] = useState('');
  const [statusFilter, setStatusFilter] = useState('');
  const [originFilter, setOriginFilter] = useState('');

  // Detail edit state
  const [editStatement, setEditStatement] = useState('');
  const [editAcceptance, setEditAcceptance] = useState('');
  const [editRationale, setEditRationale] = useState('');
  const [editPriority, setEditPriority] = useState<RequirementRecord['priority']>('should');
  const [editEars, setEditEars] = useState<RequirementRecord['earsPattern']>('ubiquitous');

  // Drawers / Modals
  const [showInbox, setShowInbox] = useState(false);
  const [showGlossary, setShowGlossary] = useState(false);
  const [showDiff, setShowDiff] = useState(false);
  const [showAddModal, setShowAddModal] = useState(false);

  // Add requirement form
  const [newType, setNewType] = useState<RequirementRecord['type']>('functional');
  const [newEars, setNewEars] = useState<RequirementRecord['earsPattern']>('ubiquitous');
  const [newStatement, setNewStatement] = useState('');
  const [newAcceptance, setNewAcceptance] = useState('');

  // Add glossary form
  const [termVi, setTermVi] = useState('');
  const [termEn, setTermEn] = useState('');
  const [termDef, setTermDef] = useState('');

  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [applyingItemId, setApplyingItemId] = useState<string | null>(null);
  const [confirmingDesign, setConfirmingDesign] = useState(false);
  const [error, setError] = useState<{ title: string; hint?: string } | null>(null);
  const [notice, setNotice] = useState<string | null>(null);

  const loadList = useCallback(async () => {
    if (!projectId) return;
    setLoading(true);
    try {
      const [proj, reqs, chk, qs, gls] = await Promise.all([
        api.projects.get(projectId),
        api.requirements.list(projectId, {
          search,
          type: typeFilter,
          status: statusFilter,
          origin: originFilter,
        }),
        api.projects.getChecklist(projectId).catch(() => [] as ChecklistItemStatus[]),
        api.requirements.listQuestions(projectId).catch(() => []),
        api.requirements.listGlossary(projectId).catch(() => []),
      ]);
      setProject(proj);
      setItems(reqs);
      setChecklist(chk);
      setQuestions(qs);
      setGlossary(gls);
      setError(null);

      const urlSelected = searchParams.get('selected');
      const targetId = urlSelected || selected?.id || reqs[0]?.id;
      if (targetId) {
        const detail = await api.requirements.get(projectId, targetId).catch(() => null);
        if (detail) {
          setSelected(detail);
          setEditStatement(detail.statement);
          setEditAcceptance(detail.acceptanceCriteria ?? '');
          setEditRationale(detail.rationale ?? '');
          setEditPriority(detail.priority);
          setEditEars(detail.earsPattern);
        }
      } else {
        setSelected(null);
      }
    } catch (err) {
      setError(formatApiError(err, locale));
    } finally {
      setLoading(false);
    }
  }, [projectId, search, typeFilter, statusFilter, originFilter, locale]);

  useEffect(() => {
    loadList();
  }, [loadList]);

  const handleSelectReq = async (reqId: string) => {
    if (!projectId) return;
    setSearchParams({ selected: reqId });
    setNotice(null);
    setError(null);
    try {
      const detail = await api.requirements.get(projectId, reqId);
      setSelected(detail);
      setEditStatement(detail.statement);
      setEditAcceptance(detail.acceptanceCriteria ?? '');
      setEditRationale(detail.rationale ?? '');
      setEditPriority(detail.priority);
      setEditEars(detail.earsPattern);
    } catch (err) {
      setError(formatApiError(err, locale));
    }
  };

  const handleSave = async () => {
    if (!projectId || !selected) return;
    setSaving(true);
    setError(null);
    setNotice(null);
    try {
      const updated = await api.requirements.update(projectId, selected.id, {
        statement: editStatement,
        acceptance_criteria: editAcceptance || undefined,
        rationale: editRationale || undefined,
        priority: editPriority,
        ears_pattern: editEars,
      });
      setSelected(updated);
      setNotice(t.common.save + ' ✓');
      await loadList();
    } catch (err) {
      setError(formatApiError(err, locale));
    } finally {
      setSaving(false);
    }
  };

  const handleStatusAction = async (
    nextStatus: 'approved' | 'rejected',
    confirmInferred = false,
  ) => {
    if (!projectId || !selected) return;
    setSaving(true);
    setError(null);
    setNotice(null);
    try {
      const updated = await api.requirements.update(projectId, selected.id, {
        status: nextStatus,
        confirm_inferred: confirmInferred,
      });
      setSelected(updated);
      await loadList();
    } catch (err) {
      setError(formatApiError(err, locale));
    } finally {
      setSaving(false);
    }
  };

  const handleCreateReq = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!projectId || !newStatement.trim()) return;
    setSaving(true);
    try {
      const created = await api.requirements.create(projectId, {
        type: newType,
        platforms: project?.platforms ?? ['web'],
        ears_pattern: newEars,
        statement: newStatement.trim(),
        acceptance_criteria: newAcceptance.trim() || undefined,
        origin: 'explicit',
      });
      setShowAddModal(false);
      setNewStatement('');
      setNewAcceptance('');
      await loadList();
      await handleSelectReq(created.id);
    } catch (err) {
      setError(formatApiError(err, locale));
    } finally {
      setSaving(false);
    }
  };

  const handleApplySuggestion = async (item: ChecklistItemStatus) => {
    if (!projectId) return;
    setApplyingItemId(item.id);
    setError(null);
    setNotice(null);
    try {
      const created = await api.projects.applyChecklistTemplate(projectId, item.id, {
        statement: item.suggested_statement,
        priority: item.suggested_priority,
      });
      setNotice(t.workflow.addedSuggestion);
      await loadList();
      if (created?.id) {
        await handleSelectReq(created.id);
      }
    } catch (err) {
      setError(formatApiError(err, locale));
    } finally {
      setApplyingItemId(null);
    }
  };

  const handleSkipChecklist = async (item: ChecklistItemStatus) => {
    if (!projectId) return;
    setApplyingItemId(item.id);
    try {
      await api.projects.updateChecklistItem(projectId, item.id, {
        not_applicable: true,
        reason: 'Dismissed during Step 2 review',
      });
      await loadList();
    } catch (err) {
      setError(formatApiError(err, locale));
    } finally {
      setApplyingItemId(null);
    }
  };

  const handleConfirmRequirementsAndDesign = async () => {
    if (!projectId) return;
    setConfirmingDesign(true);
    setError(null);
    try {
      await api.projects.confirmRequirements(projectId);
      setNotice(t.workflow.confirmSuccess);
      navigate(`/projects/${projectId}/architecture`);
    } catch (err) {
      setError(formatApiError(err, locale));
    } finally {
      setConfirmingDesign(false);
    }
  };

  const handleAddGlossary = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!projectId || (!termVi.trim() && !termEn.trim())) return;
    try {
      await api.requirements.addGlossary(projectId, {
        term_vi: termVi.trim(),
        term_en: termEn.trim(),
        definition: termDef.trim(),
      });
      setTermVi('');
      setTermEn('');
      setTermDef('');
      setGlossary(await api.requirements.listGlossary(projectId));
    } catch (err) {
      setError(formatApiError(err, locale));
    }
  };

  const pendingQuestionsCount = questions.filter((q) => q.status === 'pending').length;
  const openSuggestions = checklist.filter(
    (c) => c.status === 'missing' || c.status === 'mentioned',
  );

  return (
    <AppShell projectName={project?.name}>
      <div className="space-y-5">
        {/* Step 2 Header */}
        <div className="flex flex-wrap items-center justify-between gap-4 rounded-2xl border border-slate-200 bg-white p-5 shadow-xs">
          <div className="space-y-1">
            <h1 className="text-lg font-bold text-slate-900">{t.workflow.step2Title}</h1>
            <p className="text-xs text-slate-600">{t.workflow.step2Desc}</p>
          </div>

          <div className="flex flex-wrap items-center gap-2">
            {pendingQuestionsCount > 0 && (
              <button
                type="button"
                onClick={() => setShowInbox(true)}
                className="inline-flex items-center gap-1.5 rounded-xl border border-amber-200 bg-amber-50 px-3 py-2 text-xs font-semibold text-amber-800 hover:bg-amber-100"
              >
                <HelpCircle className="h-3.5 w-3.5" />
                {t.requirements.clarificationInbox}
                <span className="rounded-full bg-amber-200/80 px-1.5 py-0.5 font-mono text-[10px]">
                  {pendingQuestionsCount}
                </span>
              </button>
            )}
            <button
              type="button"
              onClick={() => setShowGlossary(true)}
              className="inline-flex items-center gap-1.5 rounded-xl border border-slate-200 bg-white px-3 py-2 text-xs font-medium text-slate-700 hover:bg-slate-50"
            >
              <BookOpen className="h-3.5 w-3.5 text-indigo-600" />
              {t.requirements.glossaryBtn} ({glossary.length})
            </button>
            <button
              type="button"
              onClick={() => setShowAddModal(true)}
              className="inline-flex items-center gap-1.5 rounded-xl border border-indigo-200 bg-indigo-50 px-3 py-2 text-xs font-semibold text-indigo-700 hover:bg-indigo-100"
            >
              <Plus className="h-3.5 w-3.5" />
              {t.requirements.addRequirement}
            </button>
            <button
              type="button"
              disabled={confirmingDesign || items.length === 0}
              onClick={handleConfirmRequirementsAndDesign}
              className="inline-flex items-center gap-2 rounded-xl bg-emerald-600 px-4 py-2 text-xs font-semibold text-white shadow-sm hover:bg-emerald-700 disabled:opacity-50"
            >
              <Sparkles className="h-4 w-4" />
              <span>
                {confirmingDesign ? t.workflow.confirmingDesign : t.workflow.confirmAndDesign}
              </span>
              <ArrowRight className="h-4 w-4" />
            </button>
          </div>
        </div>

        {/* Search & Compact Filters */}
        <div className="flex flex-wrap items-center gap-2 rounded-2xl border border-slate-200 bg-white p-3.5 shadow-xs">
          <div className="relative flex-1 min-w-[200px]">
            <Search className="pointer-events-none absolute left-3 top-2.5 h-3.5 w-3.5 text-slate-400" />
            <input
              type="text"
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              placeholder={t.common.search}
              className="w-full rounded-xl border border-slate-300 bg-slate-50 py-1.5 pl-8 pr-3 text-xs text-slate-900 placeholder:text-slate-400 focus:border-indigo-500 focus:bg-white focus:outline-none"
            />
          </div>

          <select
            value={typeFilter}
            onChange={(e) => setTypeFilter(e.target.value)}
            className="rounded-xl border border-slate-300 bg-white px-2.5 py-1.5 text-xs text-slate-700"
          >
            <option value="">{t.requirements.filterType}: {t.common.all}</option>
            <option value="functional">functional</option>
            <option value="non-functional">non-functional</option>
            <option value="constraint">constraint</option>
            <option value="interface">interface</option>
          </select>

          <select
            value={originFilter}
            onChange={(e) => setOriginFilter(e.target.value)}
            className="rounded-xl border border-slate-300 bg-white px-2.5 py-1.5 text-xs text-slate-700"
          >
            <option value="">{t.requirements.filterOrigin}: {t.common.all}</option>
            <option value="explicit">{t.origin.explicit}</option>
            <option value="inferred">{t.origin.inferred}</option>
            <option value="assumption">{t.origin.assumption}</option>
          </select>

          <select
            value={statusFilter}
            onChange={(e) => setStatusFilter(e.target.value)}
            className="rounded-xl border border-slate-300 bg-white px-2.5 py-1.5 text-xs text-slate-700"
          >
            <option value="">{t.requirements.filterStatus}: {t.common.all}</option>
            <option value="candidate">candidate</option>
            <option value="needs_clarification">needs_clarification</option>
            <option value="normalized">normalized</option>
            <option value="approved">approved</option>
            <option value="baseline">baseline</option>
          </select>
        </div>

        {notice && (
          <div className="flex items-center gap-2 rounded-xl border border-emerald-200 bg-emerald-50 px-4 py-2.5 text-xs font-medium text-emerald-800">
            <CheckCircle2 className="h-4 w-4 text-emerald-600" />
            <span>{notice}</span>
          </div>
        )}

        {error && (
          <div className="flex items-start gap-2 rounded-xl border border-rose-200 bg-rose-50 px-4 py-3 text-xs text-rose-800">
            <ShieldAlert className="mt-0.5 h-4 w-4 shrink-0 text-rose-600" />
            <div>
              <div className="font-semibold">{error.title}</div>
              {error.hint && <div className="mt-0.5 text-rose-700">{error.hint}</div>}
            </div>
          </div>
        )}

        {/* 3-Column Guided Review Workspace */}
        <div className="grid gap-5 lg:grid-cols-12">
          {/* Column 1: Requirements List (4 cols) */}
          <div className="space-y-2 lg:col-span-4">
            <div className="flex items-center justify-between px-1 text-xs font-semibold text-slate-700">
              <span>
                {t.nav.requirements} ({items.length})
              </span>
            </div>

            <div className="max-h-[72vh] space-y-2 overflow-y-auto pr-1">
              {loading ? (
                <div className="rounded-2xl border border-slate-200 bg-white p-8 text-center text-xs text-slate-500">
                  {t.common.loading}
                </div>
              ) : items.length === 0 ? (
                <div className="rounded-2xl border border-dashed border-slate-300 bg-white p-8 text-center text-xs text-slate-500">
                  {t.common.noData}
                </div>
              ) : (
                items.map((r) => {
                  const active = selected?.id === r.id;
                  return (
                    <button
                      key={r.id}
                      type="button"
                      onClick={() => handleSelectReq(r.id)}
                      className={`w-full rounded-xl border p-3.5 text-left transition-all ${
                        active
                          ? 'border-indigo-500 bg-indigo-50/70 ring-1 ring-indigo-500/30'
                          : 'border-slate-200 bg-white hover:border-slate-300 shadow-xs'
                      }`}
                    >
                      <div className="flex flex-wrap items-center justify-between gap-1.5">
                        <div className="flex items-center gap-1.5">
                          <span className="font-mono text-xs font-bold text-indigo-700">
                            {r.code}
                          </span>
                          <span className="rounded bg-slate-100 px-1.5 py-0.5 text-[10px] font-medium uppercase text-slate-600">
                            {r.priority}
                          </span>
                          {r.isAsr && (
                            <span className="rounded bg-purple-50 border border-purple-200 px-1.5 py-0.5 text-[10px] font-semibold text-purple-700">
                              ASR
                            </span>
                          )}
                        </div>
                        <span className="font-mono text-[11px] font-semibold text-slate-500">
                          {r.qualityScore ?? 0}/100
                        </span>
                      </div>

                      <p className="mt-2 line-clamp-2 text-xs leading-relaxed text-slate-800">
                        {r.statement}
                      </p>

                      <div className="mt-2.5 flex flex-wrap items-center gap-1.5">
                        <OriginBadge origin={r.origin} />
                        <StatusBadge status={r.status} />
                      </div>
                    </button>
                  );
                })
              )}
            </div>
          </div>

          {/* Column 2: Selected Requirement Detail & Traceability (4 cols) */}
          <div className="lg:col-span-4">
            {!selected ? (
              <div className="rounded-2xl border border-slate-200 bg-white p-10 text-center text-xs text-slate-500 shadow-xs">
                {t.requirements.selectPrompt}
              </div>
            ) : (
              <div className="rounded-2xl border border-slate-200 bg-white p-5 shadow-xs space-y-4">
                <div className="flex flex-wrap items-start justify-between gap-2 border-b border-slate-100 pb-3">
                  <div>
                    <div className="flex flex-wrap items-center gap-2">
                      <span className="font-mono text-base font-bold text-slate-900">
                        {selected.code}
                      </span>
                      <OriginBadge origin={selected.origin} />
                      <StatusBadge status={selected.status} />
                    </div>
                    <div className="mt-1 flex flex-wrap items-center gap-2">
                      <TierBadge tier={selected.resolvedBy} />
                      <span className="text-[11px] text-slate-500">
                        {t.requirements.qualityScore}:{' '}
                        <strong className="text-slate-900">{selected.qualityScore ?? 0}/100</strong>
                      </span>
                    </div>
                  </div>

                  <button
                    type="button"
                    onClick={() => setShowDiff(true)}
                    className="inline-flex items-center gap-1 rounded-lg border border-slate-200 bg-slate-50 px-2.5 py-1 text-[11px] font-medium text-slate-700 hover:bg-slate-100"
                  >
                    <History className="h-3.5 w-3.5" />
                    {t.requirements.historyDiffBtn}
                  </button>
                </div>

                {selected.origin === 'inferred' &&
                  selected.status !== 'approved' &&
                  selected.status !== 'baseline' && (
                  <div className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-amber-200 bg-amber-50 p-3 text-xs text-amber-900">
                    <div className="flex items-start gap-2">
                      <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0 text-amber-600" />
                      <span>{t.requirements.inferredWarning}</span>
                    </div>
                    <button
                      type="button"
                      disabled={saving}
                      onClick={() => handleStatusAction('approved', true)}
                      className="rounded-lg bg-amber-600 px-3 py-1 font-semibold text-white hover:bg-amber-700"
                    >
                      {t.requirements.confirmInferredBtn}
                    </button>
                  </div>
                )}

                <div className="space-y-2">
                  <label className="block text-xs font-semibold text-indigo-700">
                    {t.requirements.normalizedStatement}
                  </label>
                  <textarea
                    rows={4}
                    value={editStatement}
                    onChange={(e) => setEditStatement(e.target.value)}
                    className="w-full rounded-xl border border-slate-300 bg-white p-3 text-xs leading-relaxed text-slate-900 focus:border-indigo-500 focus:outline-none"
                  />
                  {selected.statementOriginal && (
                    <div className="rounded-lg bg-slate-50 p-2.5 text-[11px] text-slate-600 border border-slate-200">
                      <strong className="text-slate-800">{t.requirements.originalStatement}:</strong>{' '}
                      {selected.statementOriginal}
                    </div>
                  )}
                </div>

                {/* Source Traceability */}
                <div className="space-y-1.5">
                  <div className="flex items-center gap-1.5 text-xs font-semibold text-emerald-700">
                    <FileText className="h-3.5 w-3.5" />
                    {t.requirements.sourceSegments}
                  </div>
                  {selected.sources && selected.sources.length > 0 ? (
                    <div className="max-h-32 space-y-1.5 overflow-y-auto pr-1">
                      {selected.sources.map((src, i) => (
                        <div
                          key={`${src.segmentId}-${i}`}
                          className="rounded-xl border border-slate-200 bg-slate-50 p-2.5 text-xs text-slate-700"
                        >
                          {src.segment?.text ? (
                            <HighlightedQuote text={src.segment.text} quote={src.quote} />
                          ) : (
                            src.quote || src.segmentId
                          )}
                        </div>
                      ))}
                    </div>
                  ) : (
                    <div className="rounded-xl border border-dashed border-slate-300 bg-slate-50/70 p-3 text-[11px] text-slate-500">
                      {t.requirements.noSources}
                    </div>
                  )}
                </div>

                <div className="grid grid-cols-2 gap-2.5">
                  <div>
                    <label className="mb-1 block text-[11px] font-medium text-slate-600">
                      {t.requirements.filterEars}
                    </label>
                    <select
                      value={editEars}
                      onChange={(e) =>
                        setEditEars(e.target.value as RequirementRecord['earsPattern'])
                      }
                      className="w-full rounded-lg border border-slate-300 bg-white px-2.5 py-1.5 text-xs text-slate-800"
                    >
                      <option value="ubiquitous">ubiquitous</option>
                      <option value="event-driven">event-driven</option>
                      <option value="state-driven">state-driven</option>
                      <option value="optional">optional</option>
                      <option value="unwanted">unwanted</option>
                      <option value="complex">complex</option>
                    </select>
                  </div>
                  <div>
                    <label className="mb-1 block text-[11px] font-medium text-slate-600">
                      {t.requirements.priority}
                    </label>
                    <select
                      value={editPriority}
                      onChange={(e) =>
                        setEditPriority(e.target.value as RequirementRecord['priority'])
                      }
                      className="w-full rounded-lg border border-slate-300 bg-white px-2.5 py-1.5 text-xs text-slate-800"
                    >
                      <option value="must">must</option>
                      <option value="should">should</option>
                      <option value="could">could</option>
                      <option value="wont">wont</option>
                    </select>
                  </div>
                </div>

                <div>
                  <label className="mb-1 block text-[11px] font-medium text-slate-600">
                    {t.requirements.acceptanceCriteria}
                  </label>
                  <textarea
                    rows={2}
                    value={editAcceptance}
                    onChange={(e) => setEditAcceptance(e.target.value)}
                    className="w-full rounded-xl border border-slate-300 bg-white p-2.5 text-xs text-slate-800 focus:border-indigo-500 focus:outline-none"
                  />
                </div>

                {selected.issues && selected.issues.length > 0 && (
                  <div className="rounded-xl border border-amber-200 bg-amber-50 p-3 text-xs">
                    <div className="mb-1 font-semibold text-amber-800">
                      {t.requirements.incoseIssues}
                    </div>
                    <ul className="list-disc space-y-0.5 pl-4 text-amber-700">
                      {selected.issues.map((iss, idx) => (
                        <li key={idx}>{iss}</li>
                      ))}
                    </ul>
                  </div>
                )}

                <div className="flex flex-wrap items-center justify-between gap-2 border-t border-slate-100 pt-3">
                  <div className="flex items-center gap-1.5">
                    <button
                      type="button"
                      disabled={saving}
                      onClick={() => handleStatusAction('approved', selected.origin === 'inferred')}
                      className="inline-flex items-center gap-1 rounded-lg bg-emerald-600 px-3 py-1.5 text-xs font-semibold text-white hover:bg-emerald-700 disabled:opacity-50"
                    >
                      <Check className="h-3.5 w-3.5" />
                      {t.requirements.approveBtn}
                    </button>
                    <button
                      type="button"
                      disabled={saving}
                      onClick={() => handleStatusAction('rejected')}
                      className="inline-flex items-center gap-1 rounded-lg border border-rose-200 bg-rose-50 px-2.5 py-1.5 text-xs font-medium text-rose-700 hover:bg-rose-100 disabled:opacity-50"
                    >
                      <XCircle className="h-3.5 w-3.5" />
                      {t.requirements.rejectBtn}
                    </button>
                  </div>

                  <button
                    type="button"
                    disabled={saving}
                    onClick={handleSave}
                    className="rounded-lg bg-indigo-600 px-3.5 py-1.5 text-xs font-semibold text-white hover:bg-indigo-700 disabled:opacity-50"
                  >
                    {saving ? t.common.saving : t.common.save}
                  </button>
                </div>
              </div>
            )}
          </div>

          {/* Column 3: Platform Template Suggestions (4 cols) */}
          <div className="space-y-3 lg:col-span-4">
            <div className="rounded-2xl border border-indigo-200 bg-white p-4 shadow-xs space-y-3">
              <div className="flex items-start gap-2.5 border-b border-slate-100 pb-3">
                <div className="flex h-8 w-8 shrink-0 items-center justify-center rounded-xl bg-amber-100 text-amber-700">
                  <Lightbulb className="h-4 w-4" />
                </div>
                <div>
                  <h2 className="text-sm font-bold text-slate-900">
                    {t.workflow.suggestionsTitle} ({openSuggestions.length})
                  </h2>
                  <p className="mt-0.5 text-[11px] leading-relaxed text-slate-600">
                    {t.workflow.suggestionsSubtitle}
                  </p>
                </div>
              </div>

              <div className="max-h-[60vh] space-y-2.5 overflow-y-auto pr-1">
                {openSuggestions.length === 0 ? (
                  <div className="rounded-xl border border-emerald-200 bg-emerald-50 p-4 text-xs text-emerald-800 flex items-center gap-2">
                    <CheckCircle2 className="h-4 w-4 shrink-0 text-emerald-600" />
                    <span>{t.workflow.suggestionsEmpty}</span>
                  </div>
                ) : (
                  openSuggestions.map((item) => (
                    <div
                      key={item.id}
                      className="rounded-xl border border-slate-200 bg-slate-50/80 p-3.5 space-y-2"
                    >
                      <div className="flex flex-wrap items-center justify-between gap-1.5">
                        <span className="text-xs font-bold text-slate-900">
                          {locale === 'en' ? item.topic.en : item.topic.vi}
                        </span>
                        <div className="flex items-center gap-1">
                          <span className="rounded bg-indigo-50 border border-indigo-200 px-1.5 py-0.5 text-[10px] font-semibold uppercase text-indigo-700">
                            {item.platform}
                          </span>
                          <span className="rounded bg-amber-50 border border-amber-200 px-1.5 py-0.5 text-[10px] font-medium text-amber-800">
                            {item.level}
                          </span>
                        </div>
                      </div>

                      {item.suggested_statement && (
                        <p className="rounded-lg border border-slate-200 bg-white p-2.5 text-xs leading-relaxed text-slate-700">
                          {item.suggested_statement}
                        </p>
                      )}

                      {item.default_metric && (
                        <div className="font-mono text-[10px] text-slate-500">
                          Metric: {item.default_metric}
                        </div>
                      )}

                      <div className="flex items-center justify-between gap-2 pt-1">
                        <button
                          type="button"
                          disabled={applyingItemId === item.id}
                          onClick={() => handleSkipChecklist(item)}
                          className="rounded-lg border border-slate-200 bg-white px-2.5 py-1 text-[11px] font-medium text-slate-600 hover:bg-slate-100 disabled:opacity-50"
                        >
                          {t.projectDetail.markNa}
                        </button>
                        <button
                          type="button"
                          disabled={applyingItemId === item.id}
                          onClick={() => handleApplySuggestion(item)}
                          className="inline-flex items-center gap-1 rounded-lg bg-indigo-600 px-3 py-1 text-[11px] font-semibold text-white hover:bg-indigo-700 disabled:opacity-50"
                        >
                          <Plus className="h-3 w-3" />
                          {t.workflow.addSuggestion}
                        </button>
                      </div>
                    </div>
                  ))
                )}
              </div>
            </div>
          </div>
        </div>
      </div>

      {/* Clarification Inbox Drawer */}
      <ClarificationInbox
        open={showInbox}
        questions={questions}
        onClose={() => setShowInbox(false)}
        onAnswered={loadList}
      />

      {/* Version History & Diff Modal */}
      {selected && projectId && (
        <VersionDiffModal
          open={showDiff}
          projectId={projectId}
          requirementId={selected.id}
          versions={selected.versions ?? []}
          onClose={() => setShowDiff(false)}
          onReverted={loadList}
        />
      )}

      {/* Bilingual Glossary Drawer */}
      {showGlossary && (
        <div className="fixed inset-0 z-50 flex justify-end bg-slate-900/35 backdrop-blur-xs">
          <div className="flex h-full w-full max-w-lg flex-col border-l border-slate-200 bg-white shadow-2xl">
            <div className="flex items-center justify-between border-b border-slate-200 px-5 py-4">
              <div className="flex items-center gap-2">
                <BookOpen className="h-5 w-5 text-indigo-600" />
                <h2 className="text-base font-semibold text-slate-900">
                  {t.requirements.glossaryTitle}
                </h2>
              </div>
              <button
                type="button"
                onClick={() => setShowGlossary(false)}
                className="rounded-lg p-1.5 text-slate-500 hover:bg-slate-100"
              >
                <X className="h-4 w-4" />
              </button>
            </div>
            <div className="flex-1 space-y-4 overflow-y-auto p-5 bg-slate-50/50">
              <form
                onSubmit={handleAddGlossary}
                className="space-y-2 rounded-xl border border-slate-200 bg-white p-3.5 shadow-xs"
              >
                <div className="grid grid-cols-2 gap-2">
                  <input
                    type="text"
                    value={termVi}
                    onChange={(e) => setTermVi(e.target.value)}
                    placeholder={t.requirements.termVi}
                    className="rounded-lg border border-slate-300 bg-white px-2.5 py-1.5 text-xs text-slate-900"
                  />
                  <input
                    type="text"
                    value={termEn}
                    onChange={(e) => setTermEn(e.target.value)}
                    placeholder={t.requirements.termEn}
                    className="rounded-lg border border-slate-300 bg-white px-2.5 py-1.5 text-xs text-slate-900"
                  />
                </div>
                <input
                  type="text"
                  value={termDef}
                  onChange={(e) => setTermDef(e.target.value)}
                  placeholder={t.requirements.definition}
                  className="w-full rounded-lg border border-slate-300 bg-white px-2.5 py-1.5 text-xs text-slate-900"
                />
                <button
                  type="submit"
                  className="rounded-lg bg-indigo-600 px-3 py-1.5 text-xs font-semibold text-white hover:bg-indigo-700"
                >
                  {t.requirements.addTerm}
                </button>
              </form>

              <div className="space-y-2">
                {glossary.map((g) => (
                  <div
                    key={g.id}
                    className="rounded-xl border border-slate-200 bg-white p-3 text-xs shadow-xs"
                  >
                    <div className="font-semibold text-indigo-700">
                      {g.termVi} <span className="text-slate-400">↔</span> {g.termEn}
                    </div>
                    {g.definition && <p className="mt-1 text-slate-600">{g.definition}</p>}
                  </div>
                ))}
              </div>
            </div>
          </div>
        </div>
      )}

      {/* Add Requirement Modal */}
      {showAddModal && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/40 p-4 backdrop-blur-xs">
          <div className="w-full max-w-lg rounded-2xl border border-slate-200 bg-white p-5 shadow-2xl space-y-4">
            <div className="flex items-center justify-between border-b border-slate-100 pb-3">
              <h2 className="text-base font-bold text-slate-900">{t.requirements.addRequirement}</h2>
              <button
                type="button"
                onClick={() => setShowAddModal(false)}
                className="text-slate-400 hover:text-slate-700"
              >
                <X className="h-4 w-4" />
              </button>
            </div>
            <form onSubmit={handleCreateReq} className="space-y-3 text-xs">
              <div className="grid grid-cols-2 gap-3">
                <select
                  value={newType}
                  onChange={(e) => setNewType(e.target.value as RequirementRecord['type'])}
                  className="rounded-lg border border-slate-300 bg-white px-2.5 py-2 text-slate-800"
                >
                  <option value="functional">functional</option>
                  <option value="non-functional">non-functional</option>
                  <option value="constraint">constraint</option>
                  <option value="interface">interface</option>
                </select>
                <select
                  value={newEars}
                  onChange={(e) => setNewEars(e.target.value as RequirementRecord['earsPattern'])}
                  className="rounded-lg border border-slate-300 bg-white px-2.5 py-2 text-slate-800"
                >
                  <option value="ubiquitous">ubiquitous</option>
                  <option value="event-driven">event-driven</option>
                  <option value="state-driven">state-driven</option>
                  <option value="optional">optional</option>
                  <option value="unwanted">unwanted</option>
                </select>
              </div>
              <textarea
                rows={3}
                required
                value={newStatement}
                onChange={(e) => setNewStatement(e.target.value)}
                placeholder={t.requirements.normalizedStatement}
                className="w-full rounded-xl border border-slate-300 bg-white p-3 text-sm text-slate-900"
              />
              <textarea
                rows={2}
                value={newAcceptance}
                onChange={(e) => setNewAcceptance(e.target.value)}
                placeholder={t.requirements.acceptanceCriteria}
                className="w-full rounded-xl border border-slate-300 bg-white p-3 text-xs text-slate-900"
              />
              <div className="flex justify-end gap-2">
                <button
                  type="button"
                  onClick={() => setShowAddModal(false)}
                  className="rounded-lg border border-slate-300 bg-white px-3 py-1.5 text-slate-700 hover:bg-slate-50"
                >
                  {t.common.cancel}
                </button>
                <button
                  type="submit"
                  disabled={saving}
                  className="rounded-lg bg-indigo-600 px-4 py-1.5 font-semibold text-white hover:bg-indigo-700"
                >
                  {t.common.create}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}
    </AppShell>
  );
}
