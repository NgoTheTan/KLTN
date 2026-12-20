import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { Link, useNavigate, useParams, useSearchParams } from 'react-router-dom';
import {
  AlertTriangle,
  ArrowRight,
  BookOpen,
  Check,
  CheckCircle2,
  FileText,
  Filter,
  HelpCircle,
  History,
  Lightbulb,
  Plus,
  RotateCcw,
  Search,
  ShieldAlert,
  Sparkles,
  X,
  XCircle,
} from 'lucide-react';
import type { CoverageReport } from '@srs-tool/schemas';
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
import { ConfirmDialog } from '../components/ConfirmDialog';
import { HelpPopover } from '../components/HelpPopover';
import { OriginBadge, StatusBadge, TierBadge } from '../components/OriginBadge';
import { RequirementsSkeleton } from '../components/Skeleton';
import { VersionDiffModal } from '../components/VersionDiffModal';
import { useDialogFocusTrap } from '../hooks/useDialogFocusTrap';
import { useUnsavedChangesGuard } from '../hooks/useUnsavedChangesGuard';
import { useI18n } from '../i18n/I18nProvider';
import {
  buildMetricPayload,
  checkPreservation,
  formatMetricToText,
} from '../utils/requirements';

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
      <mark className="rounded bg-amber-100 px-1 text-warning-ink font-medium">{quote}</mark>
      {after}
    </span>
  );
}

const EARS_KEYWORDS_PATTERN =
  '\\b(?:WHEN|WHILE|IF|WHERE|THE SYSTEM SHALL NOT|THE SYSTEM SHALL|SHALL NOT|SHALL)\\b|Khi|Trong khi|Nếu|Tại|Hệ thống phải|hệ thống phải|không được|phải';
const EARS_KEYWORDS_SPLIT_RE = new RegExp(`(${EARS_KEYWORDS_PATTERN})`, 'gi');
const EARS_KEYWORDS_MATCH_RE = new RegExp(`^(?:${EARS_KEYWORDS_PATTERN})$`, 'i');

interface RequirementListRowProps {
  r: RequirementRecord;
  active: boolean;
  checked: boolean;
  priorityLabel: string;
  selectItemLabel: string;
  onToggleCheck: (id: string) => void;
  onSelect: (id: string) => void;
}

const RequirementListRow = React.memo(function RequirementListRow({
  r,
  active,
  checked,
  priorityLabel,
  selectItemLabel,
  onToggleCheck,
  onSelect,
}: RequirementListRowProps) {
  return (
    <div
      className={`flex items-start gap-2.5 rounded-xl border p-3.5 transition-colors ${
        active
          ? 'border-accent bg-accent-soft/80 ring-1 ring-accent/30'
          : 'border-border-subtle bg-surface hover:border-border-control shadow-xs'
      }`}
    >
      <label
        htmlFor={`req-select-${r.id}`}
        className="-m-1 inline-flex min-h-10 min-w-10 sm:min-h-7 sm:min-w-7 shrink-0 cursor-pointer items-center justify-center rounded-md"
      >
        <input
          id={`req-select-${r.id}`}
          name="selectedRequirements"
          type="checkbox"
          aria-label={`${selectItemLabel}: ${r.code}`}
          checked={checked}
          onChange={() => onToggleCheck(r.id)}
          className="h-4 w-4 rounded border-border-control text-accent focus:ring-accent"
        />
      </label>
      <button
        type="button"
        aria-current={active ? 'true' : undefined}
        onClick={() => onSelect(r.id)}
        className="min-w-0 flex-1 text-left focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent rounded"
      >
        <div className="flex flex-wrap items-center justify-between gap-1.5">
          <div className="flex items-center gap-1.5">
            <span className="font-mono text-xs font-bold text-accent-ink">{r.code}</span>
            <span className="rounded bg-surface-subtle px-1.5 py-0.5 text-xs font-medium text-ink">
              {priorityLabel}
            </span>
            {r.isAsr && (
              <span className="rounded bg-purple-50 border border-purple-200 px-1.5 py-0.5 text-xs font-semibold text-purple-700">
                ASR
              </span>
            )}
          </div>
          <span className="font-mono text-xs font-semibold text-ink-muted tabular-nums">
            {r.qualityScore ?? 0}/100
          </span>
        </div>

        <p className="mt-1.5 line-clamp-2 text-sm leading-snug text-ink">{r.statement}</p>

        <div className="mt-2 flex flex-wrap items-center gap-1.5">
          <OriginBadge origin={r.origin} compact />
          <StatusBadge status={r.status} />
        </div>
      </button>
    </div>
  );
});

function EarsHighlightedStatement({ text }: { text: string }) {
  if (!text.trim()) return null;
  const parts = text.split(EARS_KEYWORDS_SPLIT_RE);
  return (
    <p className="text-sm leading-relaxed text-ink">
      {parts.map((part, i) =>
        EARS_KEYWORDS_MATCH_RE.test(part) ? (
          <span
            key={i}
            className="mx-0.5 inline-block rounded bg-accent-soft px-1.5 py-0.5 font-mono text-xs font-semibold text-accent-ink border border-accent-border"
          >
            {part}
          </span>
        ) : (
          <React.Fragment key={i}>{part}</React.Fragment>
        ),
      )}
    </p>
  );
}

type QuickViewMode = 'all' | 'triage' | 'asr';

export function RequirementsPage() {
  const { id: projectId } = useParams<{ id: string }>();
  const navigate = useNavigate();
  const [searchParams, setSearchParams] = useSearchParams();
  const { locale, t } = useI18n();
  const localeRef = useRef(locale);
  localeRef.current = locale;

  const [project, setProject] = useState<ProjectRecord | null>(null);
  const [coverage, setCoverage] = useState<CoverageReport | null>(null);
  const [items, setItems] = useState<RequirementRecord[]>([]);
  const [allItems, setAllItems] = useState<RequirementRecord[]>([]);
  const [totalReqCount, setTotalReqCount] = useState(0);
  const [approvedReqCount, setApprovedReqCount] = useState(0);
  const [globalUnconfirmedInferredCount, setGlobalUnconfirmedInferredCount] = useState(0);
  const [selected, setSelected] = useState<RequirementRecord | null>(null);
  const [checklist, setChecklist] = useState<ChecklistItemStatus[]>([]);
  const [questions, setQuestions] = useState<ClarificationQuestion[]>([]);
  const [glossary, setGlossary] = useState<GlossaryTerm[]>([]);

  // Filters + debounced search
  const [search, setSearch] = useState('');
  const [debouncedSearch, setDebouncedSearch] = useState('');
  const [typeFilter, setTypeFilter] = useState('');
  const [statusFilter, setStatusFilter] = useState('');
  const [originFilter, setOriginFilter] = useState('');
  const [quickView, setQuickView] = useState<QuickViewMode>('all');
  const [showMoreFilters, setShowMoreFilters] = useState(false);

  // Bulk selection
  const [selectedIds, setSelectedIds] = useState<Set<string>>(new Set());
  const [bulkBusy, setBulkBusy] = useState(false);
  const [showBulkRejectConfirm, setShowBulkRejectConfirm] = useState(false);
  const [showBulkInferredConfirm, setShowBulkInferredConfirm] = useState(false);

  // Detail edit state
  const [editStatement, setEditStatement] = useState('');
  const [editAcceptance, setEditAcceptance] = useState('');
  const [editRationale, setEditRationale] = useState('');
  const [editPriority, setEditPriority] = useState<RequirementRecord['priority']>('should');
  const [editEars, setEditEars] = useState<RequirementRecord['earsPattern']>('ubiquitous');
  const [editVerificationMethod, setEditVerificationMethod] =
    useState<RequirementRecord['verificationMethod']>('test');
  const [editMetricText, setEditMetricText] = useState('');

  // Drawers / Modals
  const [showInbox, setShowInbox] = useState(false);
  const [showSuggestions, setShowSuggestions] = useState(false);
  const [showDismissedSuggestions, setShowDismissedSuggestions] = useState(false);
  const [showOriginalStatement, setShowOriginalStatement] = useState(false);
  const [showGlossary, setShowGlossary] = useState(false);
  const [showDiff, setShowDiff] = useState(false);
  const [showAddModal, setShowAddModal] = useState(false);
  const [showGateModal, setShowGateModal] = useState(false);
  const [pendingSwitchId, setPendingSwitchId] = useState<string | null>(null);
  const [pendingBaselineMutation, setPendingBaselineMutation] = useState<
    null | { kind: 'save' } | { kind: 'reject' }
  >(null);
  const suggestionsDrawerRef = useDialogFocusTrap(showSuggestions);
  const gateModalRef = useDialogFocusTrap(showGateModal);
  const glossaryDrawerRef = useDialogFocusTrap(showGlossary);
  const addModalRef = useDialogFocusTrap(showAddModal);
  const detailPaneRef = useRef<HTMLDivElement>(null);

  // Add requirement form
  const [newType, setNewType] = useState<RequirementRecord['type']>('functional');
  const [newEars, setNewEars] = useState<RequirementRecord['earsPattern']>('ubiquitous');
  const [newStatement, setNewStatement] = useState('');
  const [newAcceptance, setNewAcceptance] = useState('');
  const [addModalError, setAddModalError] = useState<{ title: string; hint?: string } | null>(null);

  // Add glossary form
  const [termVi, setTermVi] = useState('');
  const [termEn, setTermEn] = useState('');
  const [termDef, setTermDef] = useState('');
  const [addingTerm, setAddingTerm] = useState(false);
  const [glossaryError, setGlossaryError] = useState<{ title: string; hint?: string } | null>(null);

  const [suggestionsError, setSuggestionsError] = useState<{ title: string; hint?: string } | null>(
    null,
  );
  const [gateError, setGateError] = useState<{ title: string; hint?: string } | null>(null);

  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [applyingItemId, setApplyingItemId] = useState<string | null>(null);
  const [confirmingDesign, setConfirmingDesign] = useState(false);
  const [error, setError] = useState<{ title: string; hint?: string } | null>(null);
  const [notice, setNotice] = useState<string | null>(null);

  const urlSelected = searchParams.get('selected');
  const urlInbox = searchParams.get('inbox');
  const selectedIdRef = useRef<string | null>(null);
  selectedIdRef.current = selected?.id ?? null;

  // Handle ?inbox=1 deep link from Step 1 Clarification CTA
  useEffect(() => {
    if (urlInbox === '1') {
      setShowInbox(true);
      const next = new URLSearchParams(searchParams);
      next.delete('inbox');
      setSearchParams(next, { replace: true });
    }
  }, [urlInbox, searchParams, setSearchParams]);

  // Debounce search input (300ms)
  useEffect(() => {
    const timer = window.setTimeout(() => setDebouncedSearch(search), 300);
    return () => window.clearTimeout(timer);
  }, [search]);

  const applyDetailFields = (detail: RequirementRecord) => {
    setShowOriginalStatement(false);
    setSelected(detail);
    setEditStatement(detail.statement);
    setEditAcceptance(detail.acceptanceCriteria ?? '');
    setEditRationale(detail.rationale ?? '');
    setEditPriority(detail.priority);
    setEditEars(detail.earsPattern);
    setEditVerificationMethod(detail.verificationMethod ?? 'test');
    setEditMetricText(formatMetricToText(detail.metric));
  };

  const isDirty = useMemo(() => {
    if (!selected) return false;
    return (
      editStatement !== selected.statement ||
      editAcceptance !== (selected.acceptanceCriteria ?? '') ||
      editRationale !== (selected.rationale ?? '') ||
      editPriority !== selected.priority ||
      editEars !== selected.earsPattern ||
      editVerificationMethod !== (selected.verificationMethod ?? 'test') ||
      editMetricText !== formatMetricToText(selected.metric)
    );
  }, [
    selected,
    editStatement,
    editAcceptance,
    editRationale,
    editPriority,
    editEars,
    editVerificationMethod,
    editMetricText,
  ]);

  useUnsavedChangesGuard(isDirty);

  const loadList = useCallback(
    async (preserveDirtySelection = false) => {
      if (!projectId) return;
      setLoading(true);
      try {
        const hasActiveFilters = Boolean(
          debouncedSearch || typeFilter || statusFilter || originFilter,
        );
        const [proj, cov, reqs, allReqsMaybe, chk, qs, gls] = await Promise.all([
          api.projects.get(projectId),
          api.projects.getCoverage(projectId),
          api.requirements.list(projectId, {
            search: debouncedSearch,
            type: typeFilter,
            status: statusFilter,
            origin: originFilter,
          }),
          hasActiveFilters
            ? api.requirements.list(projectId, {})
            : Promise.resolve<RequirementRecord[] | null>(null),
          api.projects.getChecklist(projectId),
          api.requirements.listQuestions(projectId),
          api.requirements.listGlossary(projectId),
        ]);
        const allReqs = allReqsMaybe ?? reqs;
        setProject(proj);
        setCoverage(cov);
        setItems(reqs);
        setAllItems(allReqs);
        setTotalReqCount(allReqs.length);
        setApprovedReqCount(
          allReqs.filter((r) => r.status === 'approved' || r.status === 'baseline').length,
        );
        setGlobalUnconfirmedInferredCount(
          allReqs.filter(
            (r) => r.origin === 'inferred' && r.status !== 'approved' && r.status !== 'baseline',
          ).length,
        );
        setChecklist(chk);
        setQuestions(qs);
        setGlossary(gls);
        setError(null);

        const matchedUrlId = urlSelected
          ? allReqs.find((r) => r.id === urlSelected || r.code === urlSelected)?.id ?? urlSelected
          : null;
        const targetId = matchedUrlId || selectedIdRef.current || reqs[0]?.id;
        if (targetId && (!preserveDirtySelection || targetId !== selectedIdRef.current)) {
          const detail = await api.requirements.get(projectId, targetId);
          applyDetailFields(detail);
        } else if (!targetId) {
          setSelected(null);
        }
      } catch (err) {
        setError(formatApiError(err, localeRef.current));
      } finally {
        setLoading(false);
      }
    },
    [projectId, debouncedSearch, typeFilter, statusFilter, originFilter],
  );

  useEffect(() => {
    void loadList();
  }, [loadList]);

  // Sync browser Back/Forward ?selected= changes
  useEffect(() => {
    if (!projectId || !urlSelected || isDirty) return;
    const resolvedId =
      allItems.find((r) => r.id === urlSelected || r.code === urlSelected)?.id ?? urlSelected;
    if (resolvedId === selectedIdRef.current) return;
    let active = true;
    api.requirements
      .get(projectId, resolvedId)
      .then((detail) => {
        if (active) applyDetailFields(detail);
      })
      .catch(() => {
        // Ignore stale URL ids
      });
    return () => {
      active = false;
    };
  }, [projectId, urlSelected, allItems, isDirty]);

  const selectRequirementById = useCallback(
    async (reqId: string) => {
      if (!projectId) return;
      setSearchParams({ selected: reqId });
      setNotice(null);
      setError(null);
      try {
        const detail = await api.requirements.get(projectId, reqId);
        applyDetailFields(detail);
        if (typeof window !== 'undefined' && window.innerWidth < 1024) {
          const reduced = window.matchMedia?.('(prefers-reduced-motion: reduce)').matches;
          window.requestAnimationFrame(() => {
            window.requestAnimationFrame(() => {
              detailPaneRef.current?.scrollIntoView({
                behavior: reduced ? 'auto' : 'smooth',
                block: 'start',
              });
            });
          });
        }
      } catch (err) {
        setError(formatApiError(err, localeRef.current));
      }
    },
    [projectId, setSearchParams],
  );

  const handleSelectReq = useCallback(
    (reqId: string) => {
      if (selected?.id === reqId) return;
      if (isDirty) {
        setPendingSwitchId(reqId);
        return;
      }
      void selectRequirementById(reqId);
    },
    [selected?.id, isDirty, selectRequirementById],
  );

  const visibleItems = useMemo(() => {
    if (quickView === 'asr') return items.filter((r) => r.isAsr);
    if (quickView === 'triage') {
      return items.filter(
        (r) =>
          (r.status !== 'approved' && r.status !== 'baseline' && r.status !== 'rejected') ||
          (r.origin === 'inferred' && r.status !== 'approved' && r.status !== 'baseline'),
      );
    }
    return items;
  }, [items, quickView]);

  const activeAdvancedFilterCount = [typeFilter, originFilter, statusFilter].filter(Boolean).length;
  const hasAnyActiveFilter = Boolean(
    search.trim() || typeFilter || originFilter || statusFilter || quickView !== 'all',
  );

  const clearAllFilters = () => {
    setSearch('');
    setDebouncedSearch('');
    setTypeFilter('');
    setOriginFilter('');
    setStatusFilter('');
    setQuickView('all');
  };

  const buildEditPayload = useCallback(() => {
    if (!selected) return {};
    const nextMetric = buildMetricPayload(editMetricText, selected.metric);
    return {
      statement: editStatement,
      acceptance_criteria: editAcceptance || undefined,
      rationale: editRationale || undefined,
      priority: editPriority,
      ears_pattern: editEars,
      verification_method: editVerificationMethod,
      ...(nextMetric ? { metric: nextMetric } : {}),
    };
  }, [
    selected,
    editStatement,
    editAcceptance,
    editRationale,
    editPriority,
    editEars,
    editVerificationMethod,
    editMetricText,
  ]);

  const handleSave = useCallback(async () => {
    if (!projectId || !selected || saving) return;
    setSaving(true);
    setError(null);
    setNotice(null);
    try {
      const updated = await api.requirements.update(projectId, selected.id, buildEditPayload());
      applyDetailFields(updated);
      setNotice(t.common.savedNotice);
      await loadList(true);
    } catch (err) {
      setError(formatApiError(err, localeRef.current));
    } finally {
      setSaving(false);
    }
  }, [projectId, selected, saving, buildEditPayload, t.common.savedNotice, loadList]);

  const handleStatusAction = useCallback(
    async (nextStatus: 'approved' | 'rejected', confirmInferred = false) => {
      if (!projectId || !selected || saving) return;
      setSaving(true);
      setError(null);
      setNotice(null);
      try {
        const updated = await api.requirements.update(projectId, selected.id, {
          ...(isDirty ? buildEditPayload() : {}),
          status: nextStatus,
          confirm_inferred: confirmInferred,
        });
        applyDetailFields(updated);
        setNotice(
          nextStatus === 'approved'
            ? t.requirements.approvedSingleNotice
            : t.requirements.rejectedSingleNotice,
        );
        await loadList(true);
      } catch (err) {
        setError(formatApiError(err, localeRef.current));
      } finally {
        setSaving(false);
      }
    },
    [
      projectId,
      selected,
      saving,
      isDirty,
      buildEditPayload,
      t.requirements.approvedSingleNotice,
      t.requirements.rejectedSingleNotice,
      loadList,
    ],
  );

  // Keyboard shortcuts: Cmd/Ctrl+S save, Esc close modals, j/k navigate, a approve, r reject
  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === 's' && selected) {
        e.preventDefault();
        void handleSave();
        return;
      }
      if (e.key === 'Escape') {
        if (showAddModal && !saving) setShowAddModal(false);
        else if (showGlossary && !addingTerm) setShowGlossary(false);
        else if (showSuggestions && !applyingItemId) setShowSuggestions(false);
        else if (showGateModal && !confirmingDesign) setShowGateModal(false);
        return;
      }
      if (e.metaKey || e.ctrlKey || e.altKey) return;

      const target = e.target as HTMLElement | null;
      const tag = target?.tagName;
      const isEditing =
        tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT' || target?.isContentEditable;
      const modalOpen =
        showAddModal ||
        showGlossary ||
        showSuggestions ||
        showGateModal ||
        showInbox ||
        showDiff ||
        showBulkRejectConfirm ||
        showBulkInferredConfirm ||
        pendingSwitchId !== null;
      if (isEditing || modalOpen || pendingBaselineMutation !== null) return;

      if (e.key === '/') {
        e.preventDefault();
        document.getElementById('req-search')?.focus();
        return;
      }
      const key = e.key.toLowerCase();
      if ((key === 'j' || key === 'k') && visibleItems.length > 0) {
        e.preventDefault();
        const currentIdx = selected ? visibleItems.findIndex((r) => r.id === selected.id) : -1;
        const nextIdx =
          key === 'j'
            ? currentIdx < visibleItems.length - 1
              ? currentIdx + 1
              : 0
            : currentIdx > 0
              ? currentIdx - 1
              : visibleItems.length - 1;
        handleSelectReq(visibleItems[nextIdx]!.id);
      } else if (key === 'a' && selected && !saving) {
        e.preventDefault();
        if (selected.status === 'baseline') {
          setNotice(t.requirements.baselineLockedShortcutNotice);
          return;
        }
        if (
          selected.origin === 'inferred' &&
          selected.status !== 'approved' &&
          selected.status !== 'baseline'
        ) {
          setNotice(t.requirements.inferredWarning);
          return;
        }
        void handleStatusAction('approved', false);
      } else if (key === 'r' && selected && !saving) {
        e.preventDefault();
        if (selected.status === 'baseline') {
          setNotice(t.requirements.baselineLockedShortcutNotice);
          return;
        }
        void handleStatusAction('rejected', false);
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [
    selected,
    handleSave,
    handleSelectReq,
    handleStatusAction,
    visibleItems,
    showAddModal,
    saving,
    showGlossary,
    addingTerm,
    showSuggestions,
    applyingItemId,
    showGateModal,
    confirmingDesign,
    showInbox,
    showDiff,
    showBulkRejectConfirm,
    showBulkInferredConfirm,
    pendingSwitchId,
    pendingBaselineMutation,
    t.requirements.inferredWarning,
    t.requirements.baselineLockedShortcutNotice,
  ]);

  const selectedInferredIds = useMemo(() => {
    return Array.from(selectedIds).filter((reqId) => {
      const req = items.find((r) => r.id === reqId);
      return req?.origin === 'inferred' && req.status !== 'approved' && req.status !== 'baseline';
    });
  }, [selectedIds, items]);

  const handleBulkApprove = async () => {
    if (!projectId || selectedIds.size === 0 || bulkBusy) return;
    const selectedArr = Array.from(selectedIds);
    const skippedInferredIds = selectedInferredIds;
    const eligibleIds = selectedArr.filter((reqId) => !skippedInferredIds.includes(reqId));

    if (eligibleIds.length === 0) {
      if (skippedInferredIds.length > 0) {
        setNotice(`${t.requirements.bulkSkippedInferredNotice} (${skippedInferredIds.length})`);
      }
      return;
    }

    setBulkBusy(true);
    setError(null);
    setNotice(null);
    let succeededCount = 0;
    const failedIds: string[] = [];

    for (let i = 0; i < eligibleIds.length; i += 5) {
      const chunk = eligibleIds.slice(i, i + 5);
      const results = await Promise.allSettled(
        chunk.map((reqId) =>
          api.requirements.update(projectId, reqId, { status: 'approved' }),
        ),
      );
      results.forEach((res, idx) => {
        if (res.status === 'fulfilled') succeededCount += 1;
        else failedIds.push(chunk[idx]!);
      });
    }

    setSelectedIds(new Set([...failedIds, ...skippedInferredIds]));
    if (succeededCount > 0) {
      await loadList(true);
    }
    const noticeParts: string[] = [];
    if (succeededCount > 0) {
      noticeParts.push(`${t.requirements.bulkApprovedNotice} (${succeededCount})`);
    }
    if (skippedInferredIds.length > 0) {
      noticeParts.push(`${t.requirements.bulkSkippedInferredNotice} (${skippedInferredIds.length})`);
    }
    if (noticeParts.length > 0) {
      setNotice(noticeParts.join(' · '));
    }
    if (failedIds.length > 0) {
      setError({ title: `${t.requirements.bulkPartialFailError} (${failedIds.length})` });
    }
    setBulkBusy(false);
  };

  const executeBulkConfirmInferred = async () => {
    if (!projectId || selectedInferredIds.length === 0 || bulkBusy) return;
    setBulkBusy(true);
    setError(null);
    setNotice(null);
    let succeededCount = 0;
    const failedIds: string[] = [];

    for (let i = 0; i < selectedInferredIds.length; i += 5) {
      const chunk = selectedInferredIds.slice(i, i + 5);
      const results = await Promise.allSettled(
        chunk.map((reqId) =>
          api.requirements.update(projectId, reqId, {
            status: 'approved',
            confirm_inferred: true,
          }),
        ),
      );
      results.forEach((res, idx) => {
        if (res.status === 'fulfilled') succeededCount += 1;
        else failedIds.push(chunk[idx]!);
      });
    }

    setSelectedIds((prev) => {
      const next = new Set(prev);
      for (const id of selectedInferredIds) {
        if (!failedIds.includes(id)) next.delete(id);
      }
      return next;
    });
    if (succeededCount > 0) {
      await loadList(true);
      setNotice(`${t.requirements.bulkApprovedNotice} (${succeededCount})`);
    }
    if (failedIds.length > 0) {
      setError({ title: `${t.requirements.bulkPartialFailError} (${failedIds.length})` });
    }
    setShowBulkInferredConfirm(false);
    setBulkBusy(false);
  };

  const executeBulkReject = async () => {
    if (!projectId || selectedIds.size === 0 || bulkBusy) return;
    setBulkBusy(true);
    setError(null);
    setNotice(null);
    let succeededCount = 0;
    const failedIds: string[] = [];

    const rejectIds = Array.from(selectedIds);
    for (let i = 0; i < rejectIds.length; i += 5) {
      const chunk = rejectIds.slice(i, i + 5);
      const results = await Promise.allSettled(
        chunk.map((reqId) =>
          api.requirements.update(projectId, reqId, { status: 'rejected' }),
        ),
      );
      results.forEach((res, idx) => {
        if (res.status === 'fulfilled') succeededCount += 1;
        else failedIds.push(chunk[idx]!);
      });
    }

    setSelectedIds(new Set(failedIds));
    if (succeededCount > 0) {
      await loadList(true);
      setNotice(`${t.requirements.bulkRejectedNotice} (${succeededCount})`);
    }
    if (failedIds.length > 0) {
      setError({ title: `${t.requirements.bulkPartialFailError} (${failedIds.length})` });
    }
    setShowBulkRejectConfirm(false);
    setBulkBusy(false);
  };

  const handleCreateReq = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!projectId || !newStatement.trim() || saving) return;
    setSaving(true);
    setAddModalError(null);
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
      await selectRequirementById(created.id);
    } catch (err) {
      setAddModalError(formatApiError(err, locale));
    } finally {
      setSaving(false);
    }
  };

  const handleApplySuggestion = async (item: ChecklistItemStatus) => {
    if (!projectId) return;
    setApplyingItemId(item.id);
    setSuggestionsError(null);
    setNotice(null);
    try {
      const created = await api.projects.applyChecklistTemplate(projectId, item.id, {
        statement: item.suggested_statement,
        priority: item.suggested_priority,
      });
      setNotice(t.workflow.addedSuggestion);
      await loadList();
      if (created?.id) {
        await selectRequirementById(created.id);
      }
    } catch (err) {
      setSuggestionsError(formatApiError(err, locale));
    } finally {
      setApplyingItemId(null);
    }
  };

  const handleToggleChecklistNa = async (item: ChecklistItemStatus, notApplicable: boolean) => {
    if (!projectId) return;
    setApplyingItemId(item.id);
    setSuggestionsError(null);
    try {
      await api.projects.updateChecklistItem(projectId, item.id, {
        not_applicable: notApplicable,
        reason: notApplicable ? t.requirements.dismissedReasonDefault : undefined,
      });
      await loadList(true);
    } catch (err) {
      setSuggestionsError(formatApiError(err, locale));
    } finally {
      setApplyingItemId(null);
    }
  };

  const handleConfirmRequirementsAndDesign = async () => {
    if (!projectId || confirmingDesign) return;
    setConfirmingDesign(true);
    setGateError(null);
    try {
      await api.projects.confirmRequirements(projectId);
      setShowGateModal(false);
      navigate(`/projects/${projectId}/architecture`);
    } catch (err) {
      setGateError(formatApiError(err, locale));
    } finally {
      setConfirmingDesign(false);
    }
  };

  const handleAddGlossary = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!projectId || (!termVi.trim() && !termEn.trim()) || addingTerm) return;
    setAddingTerm(true);
    setGlossaryError(null);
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
      setGlossaryError(formatApiError(err, locale));
    } finally {
      setAddingTerm(false);
    }
  };

  const toggleSelectItem = useCallback((reqId: string) => {
    setSelectedIds((prev) => {
      const next = new Set(prev);
      if (next.has(reqId)) next.delete(reqId);
      else next.add(reqId);
      return next;
    });
  }, []);

  const baselineLocked = Boolean(
    (project?.constraints as Record<string, unknown> | undefined)?.baseline_locked,
  );
  const pendingQuestionsCount = useMemo(
    () => questions.filter((q) => q.status === 'pending').length,
    [questions],
  );
  const openSuggestions = useMemo(
    () => checklist.filter((c) => c.status === 'missing' || c.status === 'mentioned'),
    [checklist],
  );
  const dismissedSuggestions = useMemo(
    () => checklist.filter((c) => c.status === 'not_applicable'),
    [checklist],
  );
  const unconfirmedInferredCount = globalUnconfirmedInferredCount;
  const coverageGaps = (coverage?.unmapped ?? 0) + (coverage?.unresolved ?? 0);
  const coveragePct = Math.round(coverage?.coverage_pct ?? 100);
  const approvedPct =
    totalReqCount > 0 ? Math.round((approvedReqCount / totalReqCount) * 100) : 0;
  const gateAllClear =
    coverageGaps === 0 &&
    pendingQuestionsCount === 0 &&
    unconfirmedInferredCount === 0 &&
    approvedReqCount > 0;

  const preservation = useMemo(
    () => (selected ? checkPreservation(selected.statementOriginal, editStatement) : null),
    [selected, editStatement],
  );

  // Prevent zero-count loading bleed-through before initial project payload arrives
  if (loading && !project && totalReqCount === 0) {
    return (
      <AppShell>
        <RequirementsSkeleton />
      </AppShell>
    );
  }

  return (
    <AppShell projectName={project?.name} hasUnsavedChanges={isDirty}>
      <div className="space-y-4">
        {/* Compact Step 2 Header */}
        <div className="flex flex-wrap items-center justify-between gap-3 rounded-2xl border border-border-subtle bg-surface px-4 py-3.5 shadow-xs">
          <div className="flex flex-wrap items-center gap-2 min-w-0">
            <h1 className="text-2xl font-bold tracking-tight text-ink">{t.workflow.step2Title}</h1>
            <HelpPopover
              label={t.requirements.helpBtn}
              title={t.requirements.helpTitle}
              showLabel
              align="left"
              items={[
                { term: t.requirements.helpEarsTerm, desc: t.requirements.helpEarsDesc },
                { term: t.requirements.helpIncoseTerm, desc: t.requirements.helpIncoseDesc },
                { term: t.requirements.helpAsrTerm, desc: t.requirements.helpAsrDesc },
                { term: t.origin.explicit, desc: t.origin.explicitDesc },
                { term: t.origin.inferred, desc: t.origin.inferredDesc },
              ]}
              footer={t.requirements.helpShortcuts}
            />
          </div>

          <div className="flex flex-wrap items-center gap-2">
            <button
              type="button"
              onClick={() => {
                setSuggestionsError(null);
                setShowSuggestions(true);
              }}
              className="inline-flex min-h-9 items-center gap-1.5 rounded-xl border border-accent-border bg-accent-soft px-3 py-2 text-xs font-semibold text-accent-ink hover:bg-indigo-100 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-indigo-500"
            >
              <Lightbulb className="h-3.5 w-3.5" />
              <span>{t.requirements.suggestionsDrawerBtn}</span>
              {openSuggestions.length > 0 && (
                <span className="rounded-full bg-indigo-200/80 px-1.5 py-0.5 font-mono text-xs tabular-nums">
                  {openSuggestions.length}
                </span>
              )}
            </button>

            {questions.length > 0 && (
              <button
                type="button"
                onClick={() => setShowInbox(true)}
                className={`inline-flex min-h-9 items-center gap-1.5 rounded-xl border px-3 py-2 text-xs font-semibold focus-visible:outline-none focus-visible:ring-2 ${
                  pendingQuestionsCount > 0
                    ? 'border-warning-border bg-warning-soft text-warning-ink hover:bg-amber-100 focus-visible:ring-amber-500'
                    : 'border-border-subtle bg-surface text-ink hover:bg-canvas focus-visible:ring-indigo-500'
                }`}
              >
                <HelpCircle className="h-3.5 w-3.5" />
                {t.requirements.clarificationInbox}
                {pendingQuestionsCount > 0 && (
                  <span className="rounded-full bg-amber-200/80 px-1.5 py-0.5 font-mono text-xs tabular-nums">
                    {pendingQuestionsCount}
                  </span>
                )}
              </button>
            )}

            <button
              type="button"
              onClick={() => {
                setGlossaryError(null);
                setShowGlossary(true);
              }}
              className="inline-flex min-h-9 items-center gap-1.5 rounded-xl border border-border-subtle bg-surface px-3 py-2 text-xs font-medium text-ink hover:bg-canvas focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-indigo-500"
            >
              <BookOpen className="h-3.5 w-3.5 text-accent" />
              {t.requirements.glossaryBtn} ({glossary.length})
            </button>

            <button
              type="button"
              disabled={confirmingDesign || totalReqCount === 0}
              onClick={() => {
                if (baselineLocked && projectId) {
                  navigate(`/projects/${projectId}/architecture`);
                  return;
                }
                setGateError(null);
                setShowGateModal(true);
              }}
              className="inline-flex min-h-9 items-center gap-2 rounded-xl bg-success px-4 py-2 text-xs font-semibold text-white shadow-sm hover:bg-emerald-800 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-emerald-600 disabled:opacity-50"
            >
              <Sparkles className="h-4 w-4" />
              <span>
                {baselineLocked ? t.workflow.baselineLockedOpenStudio : t.workflow.confirmAndDesign}
              </span>
              <ArrowRight className="h-4 w-4" />
            </button>
          </div>
        </div>

        {/* Baseline Readiness Strip */}
        <div className="grid gap-2.5 sm:grid-cols-2 lg:grid-cols-4">
          <div className="rounded-xl border border-border-subtle bg-surface px-3.5 py-2.5 shadow-xs space-y-1.5">
            <div className="flex items-center justify-between text-xs text-ink-muted">
              <span className="font-medium">{t.requirements.readinessApproved}</span>
              <span className="font-mono font-bold text-ink tabular-nums">
                {approvedReqCount}/{totalReqCount}
              </span>
            </div>
            <div
              role="progressbar"
              aria-valuenow={approvedPct}
              aria-valuemin={0}
              aria-valuemax={100}
              aria-label={t.requirements.gateApprovedLabel}
              className="h-1.5 w-full overflow-hidden rounded-full bg-surface-subtle"
            >
              <div
                className="h-full bg-emerald-600 transition-[width] motion-reduce:transition-none"
                style={{ width: `${approvedPct}%` }}
              />
            </div>
          </div>

          <button
            type="button"
            onClick={() => setShowInbox(true)}
            className={`flex items-center justify-between rounded-xl border px-3.5 py-2.5 text-left text-xs shadow-xs transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-indigo-500 ${
              pendingQuestionsCount > 0
                ? 'border-warning-border bg-warning-soft/70 text-warning-ink hover:bg-amber-100/70'
                : 'border-border-subtle bg-surface text-ink hover:bg-canvas'
            }`}
          >
            <span className="font-medium">{t.requirements.gateQuestionsLabel}</span>
            <span className="font-mono text-sm font-bold tabular-nums">{pendingQuestionsCount}</span>
          </button>

          <button
            type="button"
            onClick={() => {
              setOriginFilter((prev) => (prev === 'inferred' ? '' : 'inferred'));
              setShowMoreFilters(true);
            }}
            className={`flex items-center justify-between rounded-xl border px-3.5 py-2.5 text-left text-xs shadow-xs transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-indigo-500 ${
              unconfirmedInferredCount > 0
                ? 'border-warning-border bg-warning-soft/70 text-warning-ink hover:bg-amber-100/70'
                : 'border-border-subtle bg-surface text-ink hover:bg-canvas'
            }`}
          >
            <span className="font-medium">{t.requirements.gateInferredLabel}</span>
            <span className="font-mono text-sm font-bold tabular-nums">
              {unconfirmedInferredCount}
            </span>
          </button>

          <Link
            to={`/projects/${projectId}`}
            className={`flex items-center justify-between rounded-xl border px-3.5 py-2.5 text-xs shadow-xs transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-indigo-500 ${
              coverageGaps > 0
                ? 'border-danger-border bg-danger-soft/70 text-rose-900 hover:bg-rose-100/70'
                : 'border-success-border bg-success-soft/60 text-emerald-900 hover:bg-emerald-100/60'
            }`}
          >
            <span className="font-medium">{t.requirements.gateCoverageLabel}</span>
            <span className="font-mono text-sm font-bold tabular-nums">{coveragePct}%</span>
          </Link>
        </div>

        {/* Focused Search & Collapsible Filters */}
        <div className="rounded-2xl border border-border-subtle bg-surface p-3.5 shadow-xs space-y-2.5">
          <div className="flex flex-wrap items-center gap-2">
            <div className="relative flex-1 min-w-[200px]">
              <Search className="pointer-events-none absolute left-3 top-2.5 h-4 w-4 text-ink-muted" />
              <input
                id="req-search"
                name="reqSearch"
                type="text"
                aria-label={t.common.search}
                value={search}
                onChange={(e) => setSearch(e.target.value)}
                placeholder={`${t.common.search} (${t.requirements.searchShortcutHint})`}
                className="w-full rounded-xl border border-border-control bg-canvas py-1.5 pl-9 pr-3 text-[13px] text-ink placeholder:text-ink-muted focus:border-accent focus:bg-surface focus:outline-none focus:ring-2 focus:ring-indigo-500/20"
              />
            </div>

            <div
              role="group"
              aria-label={t.requirements.filterStatus}
              className="inline-flex rounded-xl border border-border-subtle bg-surface-subtle p-0.5 text-xs"
            >
              {(
                [
                  { id: 'all', label: t.requirements.quickViewAll },
                  { id: 'triage', label: t.requirements.quickViewTriage },
                  { id: 'asr', label: 'ASR' },
                ] as const
              ).map((mode) => (
                <button
                  key={mode.id}
                  type="button"
                  aria-pressed={quickView === mode.id}
                  onClick={() => setQuickView(mode.id)}
                  className={`min-h-10 sm:min-h-8 rounded-lg px-2.5 py-1 font-semibold transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent ${
                    quickView === mode.id
                      ? 'bg-surface text-accent-ink shadow-xs'
                      : 'text-ink-muted hover:text-ink'
                  }`}
                >
                  {mode.label}
                </button>
              ))}
            </div>

            <button
              type="button"
              aria-expanded={showMoreFilters}
              onClick={() => setShowMoreFilters((s) => !s)}
              className={`inline-flex min-h-9 items-center gap-1.5 rounded-xl border px-3 py-1.5 text-xs font-semibold focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-indigo-500 ${
                showMoreFilters || activeAdvancedFilterCount > 0
                  ? 'border-indigo-300 bg-accent-soft text-accent-ink'
                  : 'border-border-control bg-surface text-ink hover:bg-canvas'
              }`}
            >
              <Filter className="h-3.5 w-3.5" />
              <span>{t.common.filters}</span>
              {activeAdvancedFilterCount > 0 && (
                <span className="rounded-full bg-indigo-200/80 px-1.5 py-0.5 font-mono text-xs tabular-nums">
                  {activeAdvancedFilterCount}
                </span>
              )}
            </button>

            {hasAnyActiveFilter && (
              <button
                type="button"
                onClick={clearAllFilters}
                className="inline-flex min-h-9 items-center gap-1 rounded-xl border border-border-subtle bg-surface px-2.5 py-1.5 text-xs font-medium text-ink hover:bg-canvas focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-indigo-500"
              >
                <X className="h-3.5 w-3.5" />
                <span>{t.common.clearFilters}</span>
              </button>
            )}
          </div>

          {showMoreFilters && (
            <div className="grid gap-2 border-t border-border-subtle pt-2.5 sm:grid-cols-3">
              <select
                id="req-filter-type"
                name="filterType"
                aria-label={t.requirements.filterType}
                value={typeFilter}
                onChange={(e) => setTypeFilter(e.target.value)}
                className="rounded-xl border border-border-control bg-surface px-2.5 py-2 text-[13px] text-ink"
              >
                <option value="">
                  {t.requirements.filterType}: {t.common.all}
                </option>
                <option value="functional">{t.requirements.typeLabels.functional}</option>
                <option value="non-functional">
                  {t.requirements.typeLabels['non-functional']}
                </option>
                <option value="constraint">{t.requirements.typeLabels.constraint}</option>
                <option value="interface">{t.requirements.typeLabels.interface}</option>
              </select>

              <select
                id="req-filter-origin"
                name="filterOrigin"
                aria-label={t.requirements.filterOrigin}
                value={originFilter}
                onChange={(e) => setOriginFilter(e.target.value)}
                className="rounded-xl border border-border-control bg-surface px-2.5 py-2 text-[13px] text-ink"
              >
                <option value="">
                  {t.requirements.filterOrigin}: {t.common.all}
                </option>
                <option value="explicit">{t.origin.explicit}</option>
                <option value="inferred">{t.origin.inferred}</option>
                <option value="assumption">{t.origin.assumption}</option>
              </select>

              <select
                id="req-filter-status"
                name="filterStatus"
                aria-label={t.requirements.filterStatus}
                value={statusFilter}
                onChange={(e) => setStatusFilter(e.target.value)}
                className="rounded-xl border border-border-control bg-surface px-2.5 py-2 text-[13px] text-ink"
              >
                <option value="">
                  {t.requirements.filterStatus}: {t.common.all}
                </option>
                <option value="candidate">{t.status.candidate}</option>
                <option value="needs_clarification">{t.status.needs_clarification}</option>
                <option value="normalized">{t.status.normalized}</option>
                <option value="approved">{t.status.approved}</option>
                <option value="baseline">{t.status.baseline}</option>
              </select>
            </div>
          )}
        </div>

        {notice && (
          <div
            role="status"
            aria-live="polite"
            className="flex items-center gap-2 rounded-xl border border-success-border bg-success-soft px-4 py-2.5 text-[13px] font-medium text-emerald-900"
          >
            <CheckCircle2 className="h-4 w-4 shrink-0 text-emerald-600" />
            <span>{notice}</span>
          </div>
        )}

        {error && (
          <div
            role="alert"
            className="flex flex-wrap items-start justify-between gap-3 rounded-xl border border-danger-border bg-danger-soft px-4 py-3 text-[13px] text-danger-ink"
          >
            <div className="flex items-start gap-2 min-w-0">
              <ShieldAlert className="mt-0.5 h-4 w-4 shrink-0 text-danger" />
              <div>
                <div className="font-semibold">{error.title}</div>
                {error.hint && <div className="mt-0.5 text-danger-ink">{error.hint}</div>}
              </div>
            </div>
            <button
              type="button"
              onClick={() => void loadList(true)}
              className="inline-flex min-h-9 items-center rounded-lg border border-danger-border bg-surface px-3 py-1 text-xs font-semibold text-danger-ink hover:bg-rose-100 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-rose-500"
            >
              {t.common.retry}
            </button>
          </div>
        )}

        {/* 2-Column Master-Detail Workbench (5/7 split) */}
        {loading ? (
          <RequirementsSkeleton />
        ) : (
          <div className="grid gap-5 lg:grid-cols-12">
            {/* Master List (5 cols) */}
            <div className="min-w-0 space-y-2.5 lg:col-span-5">
              <div className="flex flex-wrap items-center justify-between gap-2 px-1 text-xs">
                <h2 className="text-lg font-bold text-ink tabular-nums">
                  {t.nav.requirements} ({visibleItems.length})
                </h2>
                <div className="flex items-center gap-2">
                  <button
                    type="button"
                    onClick={() => {
                      setAddModalError(null);
                      setShowAddModal(true);
                    }}
                    className="inline-flex min-h-8 items-center gap-1 rounded-lg border border-border-subtle bg-surface px-2.5 py-1 text-xs font-semibold text-ink hover:bg-canvas focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-indigo-500"
                  >
                    <Plus className="h-3.5 w-3.5" />
                    {t.requirements.addRequirement}
                  </button>
                  {visibleItems.length > 0 && (
                    <button
                      type="button"
                      onClick={() =>
                        setSelectedIds(
                          selectedIds.size === visibleItems.length
                            ? new Set()
                            : new Set(visibleItems.map((i) => i.id)),
                        )
                      }
                      className="min-h-8 px-1.5 text-xs font-medium text-accent-ink hover:underline focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-indigo-500 rounded"
                    >
                      {selectedIds.size === visibleItems.length
                        ? t.requirements.clearSelection
                        : t.requirements.selectAll}
                    </button>
                  )}
                </div>
              </div>

              {selectedIds.size > 0 && (
                <div className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-accent-border bg-accent-soft px-3 py-2 text-xs">
                  <span className="font-semibold text-indigo-900 tabular-nums">
                    {selectedIds.size} {t.requirements.bulkSelectedCount}
                  </span>
                  <div className="flex flex-wrap items-center gap-1.5">
                    <button
                      type="button"
                      disabled={bulkBusy}
                      onClick={handleBulkApprove}
                      className="min-h-8 rounded-lg bg-success px-2.5 py-1 font-semibold text-white hover:bg-emerald-800 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-emerald-600 disabled:opacity-50"
                    >
                      {t.requirements.bulkApprove}
                    </button>
                    {selectedInferredIds.length > 0 && (
                      <button
                        type="button"
                        disabled={bulkBusy}
                        onClick={() => setShowBulkInferredConfirm(true)}
                        className="min-h-8 rounded-lg bg-warning px-2.5 py-1 font-semibold text-white hover:bg-amber-800 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-amber-600 disabled:opacity-50"
                      >
                        {t.requirements.bulkConfirmInferredBtn} ({selectedInferredIds.length})
                      </button>
                    )}
                    <button
                      type="button"
                      disabled={bulkBusy}
                      onClick={() => setShowBulkRejectConfirm(true)}
                      className="min-h-8 rounded-lg border border-danger-border bg-surface px-2.5 py-1 font-medium text-danger-ink hover:bg-danger-soft focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-rose-500 disabled:opacity-50"
                    >
                      {t.requirements.bulkReject}
                    </button>
                  </div>
                </div>
              )}

              <div className="max-h-[72vh] space-y-2 overflow-y-auto pr-1">
                {visibleItems.length === 0 ? (
                  <div className="rounded-2xl border border-dashed border-border-control bg-surface p-8 text-center space-y-3">
                    <p className="text-[13px] text-ink-muted">
                      {hasAnyActiveFilter
                        ? t.requirements.emptyFilteredTitle
                        : t.requirements.emptyProjectCta}
                    </p>
                    <div className="flex flex-wrap justify-center gap-2">
                      {hasAnyActiveFilter ? (
                        <button
                          type="button"
                          onClick={clearAllFilters}
                          className="min-h-9 rounded-lg border border-border-control bg-surface px-3 py-1.5 text-xs font-semibold text-ink hover:bg-canvas focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-indigo-500"
                        >
                          {t.common.clearFilters}
                        </button>
                      ) : (
                        <>
                          <Link
                            to={`/projects/${projectId}`}
                            className="inline-flex min-h-9 items-center rounded-lg border border-border-control bg-surface px-3 py-1.5 text-xs font-semibold text-ink hover:bg-canvas focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-indigo-500"
                          >
                            {t.requirements.gateGoStep1}
                          </Link>
                          <button
                            type="button"
                            onClick={() => {
                              setAddModalError(null);
                              setShowAddModal(true);
                            }}
                            className="inline-flex min-h-9 items-center rounded-lg bg-accent px-3 py-1.5 text-xs font-semibold text-white hover:bg-accent-hover focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-indigo-500"
                          >
                            {t.requirements.addRequirement}
                          </button>
                        </>
                      )}
                    </div>
                  </div>
                ) : (
                  visibleItems.map((r) => (
                    <RequirementListRow
                      key={r.id}
                      r={r}
                      active={selected?.id === r.id}
                      checked={selectedIds.has(r.id)}
                      priorityLabel={t.requirements.priorityShort[r.priority] ?? r.priority}
                      selectItemLabel={t.requirements.selectItemLabel}
                      onToggleCheck={toggleSelectItem}
                      onSelect={handleSelectReq}
                    />
                  ))
                )}
              </div>
            </div>

            {/* EARS Specification Sheet Detail (7 cols) */}
            <div ref={detailPaneRef} className="min-w-0 lg:col-span-7 scroll-mt-20">
              {!selected ? (
                <div className="rounded-2xl border border-border-subtle bg-surface p-10 text-center text-[13px] text-ink-muted shadow-xs">
                  {t.requirements.selectPrompt}
                </div>
              ) : (
                <div className="flex flex-col overflow-hidden rounded-2xl border border-border-subtle bg-surface shadow-xs lg:sticky lg:top-[7.25rem] lg:max-h-[calc(100vh-8.25rem)]">
                  <div className="flex-1 overflow-y-auto p-6 space-y-5">
                  <div className="flex flex-wrap items-start justify-between gap-2 border-b border-border-subtle pb-3.5">
                    <div>
                      <div className="flex flex-wrap items-center gap-2">
                        <h2 className="font-mono text-lg font-bold text-ink">
                          {selected.code}
                        </h2>
                        <OriginBadge origin={selected.origin} />
                        <StatusBadge status={selected.status} />
                        {isDirty && (
                          <span className="rounded-full border border-warning-border bg-warning-soft px-2 py-0.5 text-xs font-semibold text-warning-ink">
                            {t.requirements.unsavedChanges}
                          </span>
                        )}
                      </div>
                      <div className="mt-1.5 flex flex-wrap items-center gap-2">
                        <TierBadge tier={selected.resolvedBy} />
                        <span className="text-xs text-ink-muted tabular-nums">
                          {t.requirements.qualityScore}:{' '}
                          <strong className="text-ink">{selected.qualityScore ?? 0}/100</strong>
                        </span>
                      </div>
                    </div>

                    <button
                      type="button"
                      onClick={() => setShowDiff(true)}
                      className="inline-flex min-h-9 items-center gap-1.5 rounded-lg border border-border-subtle bg-canvas px-3 py-1.5 text-xs font-medium text-ink hover:bg-surface-subtle focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-indigo-500"
                    >
                      <History className="h-3.5 w-3.5" />
                      {t.requirements.historyDiffBtn}
                    </button>
                  </div>

                  {selected.origin === 'inferred' &&
                    selected.status !== 'approved' &&
                    selected.status !== 'baseline' && (
                      <div className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-warning-border bg-warning-soft p-3.5 text-[13px] text-warning-ink">
                        <div className="flex items-start gap-2 min-w-0 flex-1">
                          <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0 text-amber-700" />
                          <span>{t.requirements.inferredWarning}</span>
                        </div>
                        <button
                          type="button"
                          disabled={saving}
                          onClick={() => handleStatusAction('approved', true)}
                          className="min-h-9 rounded-lg bg-warning px-3 py-1.5 text-xs font-semibold text-white hover:bg-amber-800 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-amber-600 disabled:opacity-50"
                        >
                          {t.requirements.confirmInferredBtn}
                        </button>
                      </div>
                    )}

                  {/* EARS Clause Structure Preview + Editable Statement */}
                  <div className="space-y-2.5">
                    <label
                      htmlFor="req-statement-editor"
                      className="block text-[13px] font-semibold text-ink"
                    >
                      {t.requirements.normalizedStatement}
                    </label>
                    <textarea
                      id="req-statement-editor"
                      rows={3}
                      value={editStatement}
                      onChange={(e) => setEditStatement(e.target.value)}
                      className="w-full rounded-xl border border-border-control bg-surface p-3 text-sm leading-relaxed text-ink focus:border-indigo-500 focus:outline-none focus:ring-2 focus:ring-indigo-500/20"
                    />
                    {editStatement.trim() && (
                      <div className="rounded-lg bg-accent-soft/65 px-3.5 py-2 space-y-0.5">
                        <div className="text-xs font-semibold text-accent-ink">
                          {t.requirements.earsPreviewLabel} ({t.requirements.earsLabels[editEars]})
                        </div>
                        <EarsHighlightedStatement text={editStatement} />
                      </div>
                    )}
                    {selected.statementOriginal && (() => {
                      const preservationOk = preservation?.ok ?? true;
                      const showBody = !preservationOk || showOriginalStatement;
                      const isExact = selected.statementOriginal.trim() === editStatement.trim();
                      return (
                        <div className="rounded-lg bg-surface-subtle/75 px-3.5 py-2 text-[13px] text-ink-muted space-y-1.5">
                          <div className="flex flex-wrap items-center justify-between gap-2">
                            <div className="flex flex-wrap items-center gap-2">
                              {preservationOk ? (
                                <span className="inline-flex items-center gap-1 text-xs font-semibold text-success-ink">
                                  <CheckCircle2 className="h-3.5 w-3.5 text-success" />
                                  {isExact
                                    ? t.requirements.originalMatchesCompact
                                    : t.requirements.preservationOk}
                                </span>
                              ) : (
                                <>
                                  <strong className="text-ink">
                                    {t.requirements.originalStatement}
                                  </strong>
                                  {preservation && (
                                    <span className="inline-flex items-center gap-1 rounded-full border border-warning-border bg-warning-soft px-2 py-0.5 text-xs font-semibold text-warning-ink">
                                      <AlertTriangle className="h-3 w-3 text-warning" />
                                      <span>
                                        {`${t.requirements.preservationWarn}${
                                          preservation.missingNumbers.length > 0
                                            ? ` (${preservation.missingNumbers.join(', ')})`
                                            : ''
                                        }`}
                                      </span>
                                    </span>
                                  )}
                                </>
                              )}
                            </div>
                            {preservationOk && (
                              <button
                                type="button"
                                onClick={() => setShowOriginalStatement((v) => !v)}
                                className="inline-flex min-h-8 sm:min-h-7 items-center rounded px-2 py-0.5 text-xs font-semibold text-accent-ink hover:underline focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent"
                              >
                                {showOriginalStatement
                                  ? t.requirements.hideOriginalBtn
                                  : t.requirements.showOriginalBtn}
                              </button>
                            )}
                          </div>
                          {showBody && (
                            <p className="leading-relaxed text-ink">{selected.statementOriginal}</p>
                          )}
                        </div>
                      );
                    })()}
                  </div>

                  {/* Source Traceability */}
                  <div className="space-y-1.5">
                    <div className="flex items-center gap-1.5 text-[13px] font-semibold text-success-ink">
                      <FileText className="h-3.5 w-3.5" />
                      {t.requirements.sourceSegments}
                    </div>
                    {selected.sources && selected.sources.length > 0 ? (
                      <div className="max-h-36 space-y-1.5 overflow-y-auto pr-1">
                        {selected.sources.map((src, i) => (
                          <div
                            key={`${src.segmentId}-${i}`}
                            className="rounded-lg bg-surface-subtle/80 px-3.5 py-2.5 text-[13px] leading-relaxed text-ink"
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
                      <div className="rounded-lg bg-surface-subtle/70 p-3 text-[13px] text-ink-muted">
                        {t.requirements.noSources}
                      </div>
                    )}
                  </div>

                  <div className="grid gap-3 sm:grid-cols-2">
                    <div>
                      <label
                        htmlFor="req-ears-select"
                        className="mb-1 block text-[13px] font-medium text-ink"
                      >
                        {t.requirements.filterEars}
                      </label>
                      <select
                        id="req-ears-select"
                        value={editEars}
                        onChange={(e) =>
                          setEditEars(e.target.value as RequirementRecord['earsPattern'])
                        }
                        className="w-full rounded-lg border border-border-control bg-surface px-2.5 py-2 text-[13px] text-ink"
                      >
                        <option value="ubiquitous">{t.requirements.earsLabels.ubiquitous}</option>
                        <option value="event-driven">
                          {t.requirements.earsLabels['event-driven']}
                        </option>
                        <option value="state-driven">
                          {t.requirements.earsLabels['state-driven']}
                        </option>
                        <option value="optional">{t.requirements.earsLabels.optional}</option>
                        <option value="unwanted">{t.requirements.earsLabels.unwanted}</option>
                        <option value="complex">{t.requirements.earsLabels.complex}</option>
                      </select>
                    </div>
                    <div>
                      <label
                        htmlFor="req-priority-select"
                        className="mb-1 block text-[13px] font-medium text-ink"
                      >
                        {t.requirements.priority}
                      </label>
                      <select
                        id="req-priority-select"
                        value={editPriority}
                        onChange={(e) =>
                          setEditPriority(e.target.value as RequirementRecord['priority'])
                        }
                        className="w-full rounded-lg border border-border-control bg-surface px-2.5 py-2 text-[13px] text-ink"
                      >
                        <option value="must">{t.requirements.priorityLabels.must}</option>
                        <option value="should">{t.requirements.priorityLabels.should}</option>
                        <option value="could">{t.requirements.priorityLabels.could}</option>
                        <option value="wont">{t.requirements.priorityLabels.wont}</option>
                      </select>
                    </div>
                    <div>
                      <label
                        htmlFor="req-verification-select"
                        className="mb-1 block text-[13px] font-medium text-ink"
                      >
                        {t.requirements.verificationMethodLabel}
                      </label>
                      <select
                        id="req-verification-select"
                        value={editVerificationMethod}
                        onChange={(e) =>
                          setEditVerificationMethod(
                            e.target.value as RequirementRecord['verificationMethod'],
                          )
                        }
                        className="w-full rounded-lg border border-border-control bg-surface px-2.5 py-2 text-[13px] text-ink"
                      >
                        <option value="test">{t.requirements.verificationMethods.test}</option>
                        <option value="analysis">
                          {t.requirements.verificationMethods.analysis}
                        </option>
                        <option value="inspection">
                          {t.requirements.verificationMethods.inspection}
                        </option>
                        <option value="demonstration">
                          {t.requirements.verificationMethods.demonstration}
                        </option>
                      </select>
                    </div>
                    <div>
                      <label
                        htmlFor="req-metric-input"
                        className="mb-1 block text-[13px] font-medium text-ink"
                      >
                        {t.requirements.metricLabel}
                      </label>
                      <input
                        id="req-metric-input"
                        type="text"
                        value={editMetricText}
                        onChange={(e) => setEditMetricText(e.target.value)}
                        placeholder={t.requirements.metricPlaceholder}
                        className="w-full rounded-lg border border-border-control bg-surface px-3 py-2 text-[13px] text-ink placeholder:text-ink-muted focus:border-indigo-500 focus:outline-none focus:ring-2 focus:ring-indigo-500/20"
                      />
                    </div>
                  </div>

                  <div className="grid gap-3 md:grid-cols-2">
                    <div>
                      <label
                        htmlFor="req-ac-editor"
                        className="mb-1 block text-[13px] font-medium text-ink"
                      >
                        {t.requirements.acceptanceCriteria}
                      </label>
                      <textarea
                        id="req-ac-editor"
                        rows={3}
                        value={editAcceptance}
                        onChange={(e) => setEditAcceptance(e.target.value)}
                        className="w-full rounded-xl border border-border-control bg-surface p-2.5 text-[13px] text-ink focus:border-indigo-500 focus:outline-none focus:ring-2 focus:ring-indigo-500/20"
                      />
                    </div>
                    <div>
                      <label
                        htmlFor="req-rationale-editor"
                        className="mb-1 block text-[13px] font-medium text-ink"
                      >
                        {t.requirements.rationale}
                      </label>
                      <textarea
                        id="req-rationale-editor"
                        rows={3}
                        value={editRationale}
                        onChange={(e) => setEditRationale(e.target.value)}
                        className="w-full rounded-xl border border-border-control bg-surface p-2.5 text-[13px] text-ink focus:border-indigo-500 focus:outline-none focus:ring-2 focus:ring-indigo-500/20"
                      />
                    </div>
                  </div>

                  {selected.issues && selected.issues.length > 0 && (
                    <div className="rounded-xl border border-warning-border bg-warning-soft p-3 text-[13px]">
                      <div className="mb-1 font-semibold text-warning-ink">
                        {t.requirements.incoseIssues}
                      </div>
                      <ul className="list-disc space-y-0.5 pl-4 text-warning-ink">
                        {selected.issues.map((iss, idx) => (
                          <li key={`${iss}-${idx}`}>{iss}</li>
                        ))}
                      </ul>
                    </div>
                  )}

                  </div>

                  <div className="shrink-0 flex flex-wrap items-center justify-between gap-2 border-t border-border-subtle bg-surface px-6 py-3.5">
                    <div className="flex flex-wrap items-center gap-2">
                      <button
                        type="button"
                        disabled={
                          saving ||
                          (!isDirty &&
                            (selected.status === 'approved' || selected.status === 'baseline'))
                        }
                        onClick={() =>
                          handleStatusAction('approved', selected.origin === 'inferred')
                        }
                        className="inline-flex min-h-10 sm:min-h-9 items-center gap-1 rounded-lg bg-success px-3 py-1.5 text-xs font-semibold text-white hover:bg-emerald-800 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-success disabled:opacity-50"
                      >
                        <Check className="h-3.5 w-3.5" />
                        {t.requirements.approveBtn}
                      </button>
                      <button
                        type="button"
                        disabled={saving || selected.status === 'rejected'}
                        onClick={() => {
                          if (selected.status === 'baseline') {
                            setPendingBaselineMutation({ kind: 'reject' });
                            return;
                          }
                          void handleStatusAction('rejected');
                        }}
                        className="inline-flex min-h-10 sm:min-h-9 items-center gap-1 rounded-lg border border-danger-border bg-danger-soft px-3 py-1.5 text-xs font-medium text-danger-ink hover:bg-rose-100 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-danger disabled:opacity-50"
                      >
                        <XCircle className="h-3.5 w-3.5" />
                        {t.requirements.rejectBtn}
                      </button>
                    </div>

                    <div className="flex items-center gap-2">
                      {isDirty && (
                        <button
                          type="button"
                          disabled={saving}
                          onClick={() => applyDetailFields(selected)}
                          className="inline-flex min-h-10 sm:min-h-9 items-center rounded-lg border border-border-subtle bg-surface px-3 py-1.5 text-xs font-medium text-ink-muted hover:bg-surface-subtle hover:text-ink focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent disabled:opacity-50"
                        >
                          {t.requirements.discardEditsBtn}
                        </button>
                      )}
                      <button
                        type="button"
                        disabled={saving || !isDirty}
                        onClick={() => {
                          if (selected.status === 'baseline') {
                            setPendingBaselineMutation({ kind: 'save' });
                            return;
                          }
                          void handleSave();
                        }}
                        className="inline-flex min-h-10 sm:min-h-9 items-center gap-2 rounded-lg bg-accent px-4 py-1.5 text-xs font-semibold text-white hover:bg-accent-hover focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent disabled:opacity-50"
                      >
                        <span>{saving ? t.common.saving : t.common.save}</span>
                        <kbd className="hidden sm:inline rounded bg-accent-hover px-1.5 py-0.5 font-mono text-xs text-accent-soft">
                          {t.diagramEditor.saveShortcutHint}
                        </kbd>
                      </button>
                    </div>
                  </div>
                </div>
              )}
            </div>
          </div>
        )}
      </div>

      {/* Platform Template Suggestions Drawer */}
      {showSuggestions && (
        <div
          className="fixed inset-0 z-50 flex justify-end bg-slate-900/35 backdrop-blur-xs"
          role="dialog"
          aria-modal="true"
          aria-labelledby="suggestions-drawer-title"
          onClick={(e) => {
            if (e.target === e.currentTarget && !applyingItemId) setShowSuggestions(false);
          }}
        >
          <div
            ref={suggestionsDrawerRef}
            tabIndex={-1}
            className="flex h-full w-full max-w-xl flex-col border-l border-border-subtle bg-surface shadow-2xl focus:outline-none"
          >
            <div className="flex items-center justify-between border-b border-border-subtle px-5 py-4">
              <div className="flex items-center gap-2.5">
                <div className="flex h-8 w-8 items-center justify-center rounded-xl bg-amber-100 text-amber-700">
                  <Lightbulb className="h-4 w-4" />
                </div>
                <div>
                  <h2 id="suggestions-drawer-title" className="text-base font-bold text-ink">
                    {t.workflow.suggestionsTitle} ({openSuggestions.length})
                  </h2>
                  <p className="text-xs text-ink-muted">{t.workflow.suggestionsSubtitle}</p>
                </div>
              </div>
              <button
                type="button"
                aria-label={t.common.close}
                onClick={() => setShowSuggestions(false)}
                className="inline-flex min-h-9 min-w-9 items-center justify-center rounded-lg text-ink-muted hover:bg-surface-subtle hover:text-ink focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-indigo-500"
              >
                <X className="h-4 w-4" />
              </button>
            </div>

            <div className="flex-1 space-y-3 overflow-y-auto bg-canvas/50 p-5">
              {suggestionsError && (
                <div
                  role="alert"
                  className="rounded-xl border border-danger-border bg-danger-soft p-3 text-xs text-danger-ink"
                >
                  <div className="font-semibold">{suggestionsError.title}</div>
                  {suggestionsError.hint && (
                    <div className="mt-0.5 text-danger-ink">{suggestionsError.hint}</div>
                  )}
                </div>
              )}

              {openSuggestions.length === 0 ? (
                <div className="rounded-xl border border-success-border bg-success-soft p-4 text-[13px] text-emerald-900 flex items-center gap-2">
                  <CheckCircle2 className="h-4 w-4 shrink-0 text-emerald-600" />
                  <span>{t.workflow.suggestionsEmpty}</span>
                </div>
              ) : (
                openSuggestions.map((item) => (
                  <div
                    key={item.id}
                    className="rounded-xl border border-border-subtle bg-surface p-4 shadow-xs space-y-2.5"
                  >
                    <div className="flex flex-wrap items-center justify-between gap-1.5">
                      <span className="text-[13px] font-bold text-ink">
                        {locale === 'en' ? item.topic.en : item.topic.vi}
                      </span>
                      <div className="flex items-center gap-1">
                        <span className="rounded bg-accent-soft border border-accent-border px-1.5 py-0.5 text-xs font-semibold uppercase text-accent-ink">
                          {item.platform}
                        </span>
                        <span className="rounded bg-warning-soft border border-warning-border px-1.5 py-0.5 text-xs font-medium text-warning-ink">
                          {t.requirements.levelLabels[item.level] ?? item.level}
                        </span>
                      </div>
                    </div>

                    {item.suggested_statement && (
                      <p className="rounded-lg border border-border-subtle bg-canvas p-2.5 text-[13px] leading-relaxed text-ink">
                        {item.suggested_statement}
                      </p>
                    )}

                    {item.default_metric && (
                      <div className="font-mono text-xs text-ink-muted">
                        {t.requirements.metricLabel}: {item.default_metric}
                      </div>
                    )}

                    <div className="flex items-center justify-between gap-2 pt-1">
                      <button
                        type="button"
                        disabled={applyingItemId === item.id}
                        onClick={() => handleToggleChecklistNa(item, true)}
                        className="min-h-8 rounded-lg border border-border-subtle bg-surface px-2.5 py-1 text-xs font-medium text-ink hover:bg-surface-subtle focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-indigo-500 disabled:opacity-50"
                      >
                        {t.projectDetail.markNa}
                      </button>
                      <button
                        type="button"
                        disabled={applyingItemId === item.id}
                        onClick={() => handleApplySuggestion(item)}
                        className="inline-flex min-h-8 items-center gap-1 rounded-lg bg-accent px-3 py-1 text-xs font-semibold text-white hover:bg-accent-hover focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-indigo-500 disabled:opacity-50"
                      >
                        <Plus className="h-3.5 w-3.5" />
                        {t.workflow.addSuggestion}
                      </button>
                    </div>
                  </div>
                ))
              )}

              {dismissedSuggestions.length > 0 && (
                <div className="pt-2 border-t border-border-subtle">
                  <button
                    type="button"
                    onClick={() => setShowDismissedSuggestions((s) => !s)}
                    className="inline-flex min-h-8 items-center rounded px-2 py-1 text-xs font-semibold text-ink-muted hover:text-accent-ink focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-indigo-500"
                  >
                    {showDismissedSuggestions
                      ? t.requirements.hideDismissed
                      : `${t.requirements.showDismissed} (${dismissedSuggestions.length})`}
                  </button>
                  {showDismissedSuggestions && (
                    <div className="mt-2 space-y-2">
                      {dismissedSuggestions.map((item) => (
                        <div
                          key={item.id}
                          className="flex items-center justify-between gap-2 rounded-xl border border-border-subtle bg-surface p-3 text-xs"
                        >
                          <span className="text-ink">
                            {locale === 'en' ? item.topic.en : item.topic.vi}
                          </span>
                          <button
                            type="button"
                            disabled={applyingItemId === item.id}
                            onClick={() => handleToggleChecklistNa(item, false)}
                            className="inline-flex items-center gap-1 rounded-lg border border-border-subtle px-2.5 py-1 text-xs font-medium text-accent-ink hover:bg-accent-soft focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-indigo-500"
                          >
                            <RotateCcw className="h-3 w-3" />
                            {t.projectDetail.reopenItem}
                          </button>
                        </div>
                      ))}
                    </div>
                  )}
                </div>
              )}
            </div>
          </div>
        </div>
      )}

      {/* Pre-flight Baseline Gate Readiness Modal */}
      {showGateModal && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/45 p-4 backdrop-blur-xs"
          role="dialog"
          aria-modal="true"
          aria-labelledby="gate-modal-title"
          onClick={(e) => {
            if (e.target === e.currentTarget && !confirmingDesign) setShowGateModal(false);
          }}
        >
          <div
            ref={gateModalRef}
            tabIndex={-1}
            className="w-full max-w-lg max-h-[90vh] overflow-y-auto rounded-2xl border border-border-subtle bg-surface p-6 shadow-2xl space-y-4 focus:outline-none"
          >
            <div className="flex items-start justify-between gap-3 border-b border-border-subtle pb-3">
              <div>
                <h2 id="gate-modal-title" className="text-base font-bold text-ink">
                  {t.requirements.gateModalTitle}
                </h2>
                <p className="mt-1 text-[13px] text-ink-muted">{t.requirements.gateModalDesc}</p>
              </div>
              <button
                type="button"
                aria-label={t.common.close}
                onClick={() => setShowGateModal(false)}
                className="inline-flex min-h-9 min-w-9 items-center justify-center rounded-lg text-ink-muted hover:bg-surface-subtle hover:text-ink focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-indigo-500"
              >
                <X className="h-4 w-4" />
              </button>
            </div>

            <div className="divide-y divide-border-subtle rounded-xl border border-border-subtle bg-canvas/70 text-[13px]">
              <div className="flex items-center justify-between gap-2 p-3.5">
                <div>
                  <div className="font-semibold text-ink">
                    {t.requirements.gateCoverageLabel}
                  </div>
                  <div className="text-xs text-ink-muted tabular-nums">
                    {coveragePct}% ({coverageGaps} {t.projectDetail.filterUnresolved}/
                    {t.projectDetail.filterUnmapped})
                  </div>
                </div>
                {coverageGaps > 0 ? (
                  <Link
                    to={`/projects/${projectId}`}
                    onClick={() => setShowGateModal(false)}
                    className="rounded-lg border border-warning-border bg-warning-soft px-2.5 py-1 text-xs font-semibold text-warning-ink hover:bg-amber-100 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-amber-600"
                  >
                    {t.requirements.gateGoStep1}
                  </Link>
                ) : (
                  <CheckCircle2 className="h-4 w-4 text-emerald-600" />
                )}
              </div>

              <div className="flex items-center justify-between gap-2 p-3.5">
                <div>
                  <div className="font-semibold text-ink">
                    {t.requirements.gateQuestionsLabel}
                  </div>
                  <div className="text-xs text-ink-muted tabular-nums">{pendingQuestionsCount}</div>
                </div>
                {pendingQuestionsCount > 0 ? (
                  <button
                    type="button"
                    onClick={() => {
                      setShowGateModal(false);
                      setShowInbox(true);
                    }}
                    className="rounded-lg border border-warning-border bg-warning-soft px-2.5 py-1 text-xs font-semibold text-warning-ink hover:bg-amber-100 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-amber-600"
                  >
                    {t.requirements.gateOpenInbox}
                  </button>
                ) : (
                  <CheckCircle2 className="h-4 w-4 text-emerald-600" />
                )}
              </div>

              <div className="flex items-center justify-between gap-2 p-3.5">
                <div>
                  <div className="font-semibold text-ink">
                    {t.requirements.gateInferredLabel}
                  </div>
                  <div className="text-xs text-ink-muted tabular-nums">
                    {unconfirmedInferredCount}
                  </div>
                </div>
                {unconfirmedInferredCount > 0 ? (
                  <button
                    type="button"
                    onClick={() => {
                      setSearch('');
                      setDebouncedSearch('');
                      setTypeFilter('');
                      setStatusFilter('');
                      setOriginFilter('inferred');
                      setShowMoreFilters(true);
                      setShowGateModal(false);
                    }}
                    className="rounded-lg border border-warning-border bg-warning-soft px-2.5 py-1 text-xs font-semibold text-warning-ink hover:bg-amber-100 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-amber-600"
                  >
                    {t.requirements.gateFilterInferred}
                  </button>
                ) : (
                  <CheckCircle2 className="h-4 w-4 text-emerald-600" />
                )}
              </div>
              <div className="flex items-center justify-between gap-2 p-3.5">
                <div>
                  <div className="font-semibold text-ink">
                    {t.requirements.gateApprovedLabel}
                  </div>
                  <div className="text-xs text-ink-muted tabular-nums">
                    {approvedReqCount}/{totalReqCount}
                    {approvedReqCount === 0 ? ` — ${t.requirements.gateNeedApprovedHint}` : ''}
                  </div>
                </div>
                {approvedReqCount === 0 ? (
                  <button
                    type="button"
                    onClick={() => {
                      setShowGateModal(false);
                      setQuickView('triage');
                      const firstUnapproved = allItems.find(
                        (r) => r.status !== 'approved' && r.status !== 'baseline',
                      );
                      if (firstUnapproved && (!selected || selected.status === 'approved' || selected.status === 'baseline')) {
                        void selectRequirementById(firstUnapproved.id);
                      }
                    }}
                    className="inline-flex min-h-8 items-center rounded-lg border border-warning-border bg-warning-soft px-2.5 py-1 text-xs font-semibold text-warning-ink hover:bg-amber-100 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-amber-600"
                  >
                    {t.requirements.gateReviewListBtn}
                  </button>
                ) : (
                  <CheckCircle2 className="h-4 w-4 text-emerald-600" />
                )}
              </div>
            </div>

            <div
              className={`rounded-xl border px-3.5 py-2.5 text-[13px] font-medium ${
                gateAllClear
                  ? 'border-success-border bg-success-soft text-emerald-900'
                  : 'border-warning-border bg-warning-soft text-warning-ink'
              }`}
            >
              {gateAllClear
                ? t.requirements.gateAllClear
                : approvedReqCount === 0
                  ? t.requirements.gateNeedApprovedHint
                  : t.requirements.gateHasBlockers}
            </div>

            {gateError && (
              <div
                role="alert"
                className="flex items-start gap-2 rounded-xl border border-danger-border bg-danger-soft p-3 text-xs text-danger-ink"
              >
                <ShieldAlert className="mt-0.5 h-4 w-4 shrink-0 text-danger" />
                <div>
                  <div className="font-semibold">{gateError.title}</div>
                  {gateError.hint && <div className="mt-0.5 text-danger-ink">{gateError.hint}</div>}
                </div>
              </div>
            )}

            <div className="flex justify-end gap-2 border-t border-border-subtle pt-3">
              <button
                type="button"
                disabled={confirmingDesign}
                onClick={() => setShowGateModal(false)}
                className="min-h-9 rounded-xl border border-border-control bg-surface px-4 py-2 text-xs font-medium text-ink hover:bg-canvas focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-indigo-500"
              >
                {t.common.cancel}
              </button>
              <button
                type="button"
                disabled={confirmingDesign || !gateAllClear}
                onClick={handleConfirmRequirementsAndDesign}
                className="inline-flex min-h-9 items-center gap-1.5 rounded-xl bg-success px-4 py-2 text-xs font-semibold text-white hover:bg-emerald-800 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-emerald-600 disabled:opacity-50"
              >
                <Sparkles className="h-3.5 w-3.5" />
                {confirmingDesign ? t.workflow.confirmingDesign : t.requirements.gateProceedConfirm}
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Clarification Inbox Drawer */}
      <ClarificationInbox
        open={showInbox}
        questions={questions}
        onClose={() => setShowInbox(false)}
        onAnswered={() => loadList(true)}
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
        <div
          className="fixed inset-0 z-50 flex justify-end bg-slate-900/35 backdrop-blur-xs"
          role="dialog"
          aria-modal="true"
          aria-labelledby="glossary-drawer-title"
          onClick={(e) => {
            if (e.target === e.currentTarget && !addingTerm) setShowGlossary(false);
          }}
        >
          <div
            ref={glossaryDrawerRef}
            tabIndex={-1}
            className="flex h-full w-full max-w-lg flex-col border-l border-border-subtle bg-surface shadow-2xl focus:outline-none"
          >
            <div className="flex items-center justify-between border-b border-border-subtle px-5 py-4">
              <div className="flex items-center gap-2">
                <BookOpen className="h-5 w-5 text-accent" />
                <h2 id="glossary-drawer-title" className="text-base font-semibold text-ink">
                  {t.requirements.glossaryTitle}
                </h2>
              </div>
              <button
                type="button"
                aria-label={t.common.close}
                onClick={() => setShowGlossary(false)}
                className="inline-flex min-h-9 min-w-9 items-center justify-center rounded-lg text-ink-muted hover:bg-surface-subtle hover:text-ink focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-indigo-500"
              >
                <X className="h-4 w-4" />
              </button>
            </div>
            <div className="flex-1 space-y-4 overflow-y-auto p-5 bg-canvas/50">
              {glossaryError && (
                <div
                  role="alert"
                  className="rounded-xl border border-danger-border bg-danger-soft p-3 text-xs text-danger-ink"
                >
                  <div className="font-semibold">{glossaryError.title}</div>
                  {glossaryError.hint && (
                    <div className="mt-0.5 text-danger-ink">{glossaryError.hint}</div>
                  )}
                </div>
              )}

              <form
                onSubmit={handleAddGlossary}
                className="space-y-2 rounded-xl border border-border-subtle bg-surface p-3.5 shadow-xs"
              >
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
                  <input
                    id="glossary-term-vi"
                    name="termVi"
                    type="text"
                    aria-label={t.requirements.termVi}
                    value={termVi}
                    onChange={(e) => setTermVi(e.target.value)}
                    placeholder={t.requirements.termVi}
                    className="rounded-lg border border-border-control bg-surface px-2.5 py-2 text-[13px] text-ink"
                  />
                  <input
                    id="glossary-term-en"
                    name="termEn"
                    type="text"
                    aria-label={t.requirements.termEn}
                    value={termEn}
                    onChange={(e) => setTermEn(e.target.value)}
                    placeholder={t.requirements.termEn}
                    className="rounded-lg border border-border-control bg-surface px-2.5 py-2 text-[13px] text-ink"
                  />
                </div>
                <input
                  id="glossary-definition"
                  name="definition"
                  type="text"
                  aria-label={t.requirements.definition}
                  value={termDef}
                  onChange={(e) => setTermDef(e.target.value)}
                  placeholder={t.requirements.definition}
                  className="w-full rounded-lg border border-border-control bg-surface px-2.5 py-2 text-[13px] text-ink"
                />
                <button
                  type="submit"
                  disabled={addingTerm}
                  className="min-h-9 rounded-lg bg-accent px-3 py-1.5 text-xs font-semibold text-white hover:bg-accent-hover focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-indigo-500 disabled:opacity-50"
                >
                  {addingTerm ? t.common.saving : t.requirements.addTerm}
                </button>
              </form>

              <div className="divide-y divide-border-subtle rounded-xl border border-border-subtle bg-surface">
                {glossary.map((g) => (
                  <div key={g.id} className="p-3 text-[13px]">
                    <div className="font-semibold text-accent-ink">
                      {g.termVi}{' '}
                      <span className="text-slate-500" aria-hidden="true">
                        ↔
                      </span>{' '}
                      {g.termEn}
                    </div>
                    {g.definition && <p className="mt-1 text-ink-muted">{g.definition}</p>}
                  </div>
                ))}
              </div>
            </div>
          </div>
        </div>
      )}

      {/* Add Requirement Modal */}
      {showAddModal && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/40 p-4 backdrop-blur-xs"
          role="dialog"
          aria-modal="true"
          aria-labelledby="add-req-modal-title"
          onClick={(e) => {
            if (e.target === e.currentTarget && !saving) setShowAddModal(false);
          }}
        >
          <div
            ref={addModalRef}
            tabIndex={-1}
            className="w-full max-w-lg max-h-[90vh] overflow-y-auto rounded-2xl border border-border-subtle bg-surface p-5 shadow-2xl space-y-4 focus:outline-none"
          >
            <div className="flex items-center justify-between border-b border-border-subtle pb-3">
              <h2 id="add-req-modal-title" className="text-base font-bold text-ink">
                {t.requirements.addRequirement}
              </h2>
              <button
                type="button"
                aria-label={t.common.close}
                onClick={() => setShowAddModal(false)}
                className="inline-flex min-h-9 min-w-9 items-center justify-center rounded-lg text-ink-muted hover:bg-surface-subtle hover:text-ink focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-indigo-500"
              >
                <X className="h-4 w-4" />
              </button>
            </div>

            {addModalError && (
              <div
                role="alert"
                className="flex items-start gap-2 rounded-xl border border-danger-border bg-danger-soft p-3 text-xs text-danger-ink"
              >
                <ShieldAlert className="mt-0.5 h-4 w-4 shrink-0 text-danger" />
                <div>
                  <div className="font-semibold">{addModalError.title}</div>
                  {addModalError.hint && (
                    <div className="mt-0.5 text-danger-ink">{addModalError.hint}</div>
                  )}
                </div>
              </div>
            )}

            <form onSubmit={handleCreateReq} className="space-y-3 text-[13px]">
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <div>
                  <label htmlFor="add-req-type" className="mb-1 block font-medium text-ink">
                    {t.requirements.filterType}
                  </label>
                  <select
                    id="add-req-type"
                    value={newType}
                    onChange={(e) => setNewType(e.target.value as RequirementRecord['type'])}
                    className="w-full rounded-lg border border-border-control bg-surface px-2.5 py-2 text-ink"
                  >
                    <option value="functional">{t.requirements.typeLabels.functional}</option>
                    <option value="non-functional">
                      {t.requirements.typeLabels['non-functional']}
                    </option>
                    <option value="constraint">{t.requirements.typeLabels.constraint}</option>
                    <option value="interface">{t.requirements.typeLabels.interface}</option>
                  </select>
                </div>
                <div>
                  <label htmlFor="add-req-ears" className="mb-1 block font-medium text-ink">
                    {t.requirements.filterEars}
                  </label>
                  <select
                    id="add-req-ears"
                    value={newEars}
                    onChange={(e) =>
                      setNewEars(e.target.value as RequirementRecord['earsPattern'])
                    }
                    className="w-full rounded-lg border border-border-control bg-surface px-2.5 py-2 text-ink"
                  >
                    <option value="ubiquitous">{t.requirements.earsLabels.ubiquitous}</option>
                    <option value="event-driven">
                      {t.requirements.earsLabels['event-driven']}
                    </option>
                    <option value="state-driven">
                      {t.requirements.earsLabels['state-driven']}
                    </option>
                    <option value="optional">{t.requirements.earsLabels.optional}</option>
                    <option value="unwanted">{t.requirements.earsLabels.unwanted}</option>
                    <option value="complex">{t.requirements.earsLabels.complex}</option>
                  </select>
                </div>
              </div>
              <div>
                <label
                  htmlFor="add-req-statement"
                  className="mb-1 block font-medium text-ink"
                >
                  {t.requirements.normalizedStatement}
                </label>
                <textarea
                  id="add-req-statement"
                  rows={3}
                  required
                  value={newStatement}
                  onChange={(e) => setNewStatement(e.target.value)}
                  placeholder={t.requirements.earsExamples[newEars]}
                  className="w-full rounded-xl border border-border-control bg-surface p-3 text-sm text-ink placeholder:text-ink-muted"
                />
                <p className="mt-1 text-xs text-ink-muted">
                  {t.requirements.earsExamples[newEars]}
                </p>
              </div>
              <div>
                <label htmlFor="add-req-ac" className="mb-1 block font-medium text-ink">
                  {t.requirements.acceptanceCriteria}
                </label>
                <textarea
                  id="add-req-ac"
                  rows={2}
                  value={newAcceptance}
                  onChange={(e) => setNewAcceptance(e.target.value)}
                  placeholder={t.requirements.acceptanceCriteria}
                  className="w-full rounded-xl border border-border-control bg-surface p-3 text-[13px] text-ink placeholder:text-ink-muted"
                />
              </div>
              <div className="flex justify-end gap-2">
                <button
                  type="button"
                  onClick={() => setShowAddModal(false)}
                  className="min-h-9 rounded-lg border border-border-control bg-surface px-3 py-1.5 text-xs font-medium text-ink hover:bg-canvas focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-indigo-500"
                >
                  {t.common.cancel}
                </button>
                <button
                  type="submit"
                  disabled={saving}
                  className="min-h-9 rounded-lg bg-accent px-4 py-1.5 text-xs font-semibold text-white hover:bg-accent-hover focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-indigo-500 disabled:opacity-50"
                >
                  {saving ? t.common.saving : t.common.create}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* Bulk Reject Confirmation */}
      <ConfirmDialog
        open={showBulkRejectConfirm}
        title={t.requirements.confirmBulkRejectTitle}
        message={`${t.requirements.confirmBulkRejectMsg} (${selectedIds.size} ${t.requirements.bulkSelectedCount})`}
        confirmLabel={t.requirements.bulkReject}
        tone="danger"
        busy={bulkBusy}
        onConfirm={executeBulkReject}
        onCancel={() => setShowBulkRejectConfirm(false)}
      />

      {/* Bulk Confirm & Approve Inferred */}
      <ConfirmDialog
        open={showBulkInferredConfirm}
        title={t.requirements.confirmBulkInferredTitle}
        message={`${t.requirements.confirmBulkInferredMsg} (${selectedInferredIds.length} ${t.requirements.bulkSelectedCount})`}
        confirmLabel={t.requirements.bulkConfirmInferredBtn}
        tone="warning"
        busy={bulkBusy}
        onConfirm={executeBulkConfirmInferred}
        onCancel={() => setShowBulkInferredConfirm(false)}
      />

      {/* Confirm mutating a baseline-locked requirement (2.A) */}
      <ConfirmDialog
        open={pendingBaselineMutation !== null}
        title={t.requirements.confirmBaselineEditTitle}
        message={t.requirements.confirmBaselineEditMsg}
        confirmLabel={t.requirements.confirmBaselineProceedBtn}
        tone={pendingBaselineMutation?.kind === 'reject' ? 'danger' : 'warning'}
        busy={saving}
        onConfirm={() => {
          const action = pendingBaselineMutation;
          setPendingBaselineMutation(null);
          if (action?.kind === 'save') {
            void handleSave();
          } else if (action?.kind === 'reject') {
            void handleStatusAction('rejected');
          }
        }}
        onCancel={() => setPendingBaselineMutation(null)}
      />

      {/* Unsaved edits guard */}
      <ConfirmDialog
        open={pendingSwitchId !== null}
        title={t.common.confirmUnsavedTitle}
        message={t.common.confirmUnsavedMsg}
        confirmLabel={t.common.discardChanges}
        cancelLabel={t.common.stayHere}
        tone="warning"
        onConfirm={() => {
          const next = pendingSwitchId;
          setPendingSwitchId(null);
          if (next) void selectRequirementById(next);
        }}
        onCancel={() => setPendingSwitchId(null)}
      />
    </AppShell>
  );
}
