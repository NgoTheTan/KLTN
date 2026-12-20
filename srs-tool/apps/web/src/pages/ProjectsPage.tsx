import React, { useCallback, useEffect, useRef, useState } from 'react';
import { Link, useNavigate } from 'react-router-dom';
import {
  ArrowRight,
  ChevronDown,
  ChevronUp,
  FolderKanban,
  Lock,
  Plus,
  ShieldAlert,
  Sparkles,
  Trash2,
  X,
} from 'lucide-react';
import type { Language, Platform } from '@srs-tool/schemas';
import { api, formatApiError, type ProjectRecord } from '../api/client';
import { AppShell } from '../components/AppShell';
import { ConfirmDialog } from '../components/ConfirmDialog';
import { ProjectCardsSkeleton } from '../components/Skeleton';
import { useAuth } from '../auth/AuthProvider';
import { useDialogFocusTrap } from '../hooks/useDialogFocusTrap';
import { useI18n } from '../i18n/I18nProvider';

const PLATFORMS: Platform[] = ['web', 'mobile', 'iot'];

const SAMPLE_SRS_BILINGUAL = `# Smart Building IoT Monitoring Platform (Đặc tả Song ngữ VI/EN)
1. Hệ thống phải cho phép người dùng đăng nhập bằng tài khoản OAuth 2.0 và JWT trên giao diện Web và Mobile App.
2. IoT sensors shall publish temperature and humidity telemetry over MQTT every 10 seconds to the ingestion broker.
3. Khi nhiệt độ vượt quá 45°C, hệ thống phải gửi cảnh báo đẩy (Push Notification) tới ứng dụng di động trong vòng 2 giây.
4. The system shall retain sensor telemetry logs for at least 12 months and support CSV/Markdown report exports.
5. Thời gian phản hồi API đọc dữ liệu cảm biến phải nhỏ hơn 300ms ở p95 với 500 kết nối đồng thời.`;

export function ProjectsPage() {
  const { locale, t } = useI18n();
  const localeRef = useRef(locale);
  localeRef.current = locale;
  const { refreshUsage, retryConnection } = useAuth();
  const navigate = useNavigate();

  const [projects, setProjects] = useState<ProjectRecord[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<{ title: string; hint?: string } | null>(null);
  const [creatingSample, setCreatingSample] = useState(false);

  const [showCreateModal, setShowCreateModal] = useState(false);
  const [showConstraints, setShowConstraints] = useState(false);
  const [name, setName] = useState('');
  const [platforms, setPlatforms] = useState<Platform[]>(['web', 'mobile']);
  const [outputLanguage, setOutputLanguage] = useState<Language>(locale);
  const [teamSize, setTeamSize] = useState(5);
  const [budgetTier, setBudgetTier] = useState<'low' | 'medium' | 'high'>('medium');
  const [openSourceOnly, setOpenSourceOnly] = useState(true);
  const [submitting, setSubmitting] = useState(false);
  const [modalError, setModalError] = useState<{ title: string; hint?: string } | null>(null);

  const [pendingDeleteId, setPendingDeleteId] = useState<string | null>(null);
  const [deleting, setDeleting] = useState(false);
  const [deleteError, setDeleteError] = useState<{ title: string; hint?: string } | null>(null);
  const createModalRef = useDialogFocusTrap(showCreateModal);

  useEffect(() => {
    if (!showCreateModal) {
      setOutputLanguage(locale);
    }
  }, [locale, showCreateModal]);

  useEffect(() => {
    if (!showCreateModal) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape' && !submitting) {
        setShowCreateModal(false);
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [showCreateModal, submitting]);

  const loadProjects = useCallback(async () => {
    setLoading(true);
    try {
      const list = await api.projects.list();
      setProjects(list);
      setError(null);
    } catch (err) {
      setError(formatApiError(err, localeRef.current));
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    loadProjects();
  }, [loadProjects]);

  const togglePlatform = (p: Platform) => {
    setPlatforms((prev) =>
      prev.includes(p) ? (prev.length > 1 ? prev.filter((x) => x !== p) : prev) : [...prev, p],
    );
  };

  const handleCreateProject = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!name.trim() || submitting) return;
    setSubmitting(true);
    setModalError(null);
    try {
      const created = await api.projects.create({
        name: name.trim(),
        platforms,
        output_language: outputLanguage,
        constraints: {
          team_size: teamSize,
          budget_tier: budgetTier,
          open_source_only: openSourceOnly,
        },
      });
      setShowCreateModal(false);
      setName('');
      await refreshUsage();
      navigate(`/projects/${created.id}`);
    } catch (err) {
      setModalError(formatApiError(err, locale));
    } finally {
      setSubmitting(false);
    }
  };

  const handleCreateSample = async () => {
    setCreatingSample(true);
    setError(null);
    try {
      const created = await api.projects.create({
        name:
          locale === 'vi'
            ? 'Smart Building IoT Platform (Mẫu)'
            : 'Smart Building IoT Platform (Sample)',
        platforms: ['web', 'mobile', 'iot'],
        output_language: locale,
        constraints: {
          team_size: 4,
          budget_tier: 'medium',
          open_source_only: true,
        },
      });
      await api.projects.uploadDocument(created.id, {
        text: SAMPLE_SRS_BILINGUAL,
        filename: 'smart-building-bilingual-sample.md',
        kind: 'srs',
      });
      await refreshUsage();
      navigate(`/projects/${created.id}`);
    } catch (err) {
      setError(formatApiError(err, locale));
    } finally {
      setCreatingSample(false);
    }
  };

  const confirmDelete = async () => {
    if (!pendingDeleteId) return;
    setDeleting(true);
    setDeleteError(null);
    try {
      await api.projects.delete(pendingDeleteId);
      setPendingDeleteId(null);
      await loadProjects();
    } catch (err) {
      setDeleteError(formatApiError(err, locale));
    } finally {
      setDeleting(false);
    }
  };

  return (
    <AppShell>
      <div className="space-y-6">
        {/* Header */}
        <div className="flex flex-wrap items-center justify-between gap-4 rounded-2xl border border-border-subtle bg-surface p-6 shadow-xs">
          <div className="space-y-1">
            <h1 className="text-2xl font-bold tracking-tight text-ink">
              {t.projects.title}
            </h1>
            <p className="text-sm text-ink-muted">{t.projects.subtitle}</p>
            <div className="pt-1 text-xs text-ink-muted">
              <span className="font-semibold text-ink">{t.workflow.threeStepFlowLabel}:</span>{' '}
              <span>{t.workflow.step1Short}</span> → <span>{t.workflow.step2Short}</span> →{' '}
              <span>{t.workflow.step3Short}</span>
            </div>
          </div>

          {(loading || projects.length > 0) && (
            <div className="flex flex-wrap items-center gap-2.5">
              <button
                type="button"
                disabled={creatingSample}
                onClick={handleCreateSample}
                className="inline-flex items-center gap-2 rounded-xl border border-accent-border bg-accent-soft px-4 py-2.5 text-xs font-semibold text-accent-ink hover:bg-indigo-100 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-indigo-500 disabled:opacity-50 transition-colors"
              >
                <Sparkles className="h-4 w-4" />
                {creatingSample ? t.projects.creatingSample : t.projects.createSample}
              </button>
              <button
                type="button"
                onClick={() => {
                  setModalError(null);
                  setShowCreateModal(true);
                }}
                className="inline-flex items-center gap-2 rounded-xl bg-accent px-4 py-2.5 text-xs font-semibold text-white shadow-sm hover:bg-accent-hover focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-indigo-500 transition-colors"
              >
                <Plus className="h-4 w-4" />
                {t.projects.newProject}
              </button>
            </div>
          )}
        </div>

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
              onClick={() => {
                void (async () => {
                  await retryConnection();
                  await loadProjects();
                })();
              }}
              className="inline-flex min-h-9 items-center gap-1.5 rounded-lg border border-danger-border bg-surface px-3 py-1.5 text-xs font-semibold text-danger-ink hover:bg-rose-100 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-rose-500"
            >
              {t.common.retry}
            </button>
          </div>
        )}

        {loading ? (
          <ProjectCardsSkeleton />
        ) : projects.length === 0 ? (
          error ? null : (
          <div className="flex flex-col items-center justify-center rounded-2xl border border-dashed border-border-control bg-surface p-6 sm:p-14 text-center">
            <FolderKanban className="h-12 w-12 text-indigo-500 mb-3" />
            <h2 className="text-base font-semibold text-ink">{t.projects.emptyTitle}</h2>
            <p className="mt-1 max-w-md text-sm text-ink-muted text-pretty">{t.projects.emptyDesc}</p>
            <div className="mt-5 flex flex-wrap justify-center gap-3">
              <button
                type="button"
                onClick={handleCreateSample}
                disabled={creatingSample}
                className="min-h-10 rounded-xl bg-accent px-4 py-2.5 text-xs font-semibold text-white hover:bg-accent-hover focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-indigo-500 disabled:opacity-50"
              >
                {t.projects.createSample}
              </button>
              <button
                type="button"
                onClick={() => {
                  setModalError(null);
                  setShowCreateModal(true);
                }}
                className="min-h-10 rounded-xl border border-border-control bg-surface px-4 py-2.5 text-xs font-semibold text-ink hover:bg-canvas focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-indigo-500"
              >
                {t.projects.newProject}
              </button>
            </div>
          </div>
          )
        ) : (
          <div className="grid gap-4 md:grid-cols-2 lg:grid-cols-3">
            {projects.map((p) => {
              const baselineLocked = Boolean(
                (p.constraints as Record<string, unknown> | undefined)?.baseline_locked,
              );
              const covPct = p.coverage_summary
                ? Math.round(p.coverage_summary.coverage_pct ?? 0)
                : baselineLocked
                  ? 100
                  : null;

              return (
                <div
                  key={p.id}
                  className="group flex flex-col justify-between rounded-2xl border border-border-subtle bg-surface p-5 shadow-xs hover:border-indigo-400 hover:shadow-md transition-colors"
                >
                  <div className="space-y-3">
                    <div className="flex items-start justify-between gap-2 min-w-0">
                      <h2 className="min-w-0 flex-1 text-lg font-bold text-ink">
                        <Link
                          to={`/projects/${p.id}`}
                          className="group-hover:text-accent line-clamp-2 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-indigo-500 rounded"
                        >
                          {p.name}
                        </Link>
                      </h2>
                      <button
                        type="button"
                        onClick={() => {
                          setDeleteError(null);
                          setPendingDeleteId(p.id);
                        }}
                        aria-label={`${t.common.delete}: ${p.name}`}
                        title={t.common.delete}
                        className="inline-flex min-h-9 min-w-9 items-center justify-center rounded-lg text-ink-muted hover:bg-danger-soft hover:text-danger focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-rose-500"
                      >
                        <Trash2 className="h-4 w-4" />
                      </button>
                    </div>

                    <div className="flex flex-wrap gap-1.5">
                      {(p.platforms || []).map((pl) => (
                        <span
                          key={pl}
                          className="rounded-md border border-accent-border bg-accent-soft px-2 py-0.5 text-xs font-semibold uppercase text-accent-ink"
                        >
                          {pl}
                        </span>
                      ))}
                      <span className="rounded-md border border-border-subtle bg-surface-subtle px-2 py-0.5 font-mono text-xs uppercase text-ink">
                        {p.outputLanguage}
                      </span>
                      {baselineLocked && (
                        <span className="inline-flex items-center gap-1 rounded-md border border-success-border bg-success-soft px-2 py-0.5 text-xs font-semibold text-success-ink">
                          <Lock className="h-3 w-3" />
                          {t.projects.baselineLocked}
                        </span>
                      )}
                    </div>

                    <div className="space-y-1.5 pt-1">
                      <div className="flex justify-between text-xs text-ink-muted">
                        <span>{t.projects.coverage}</span>
                        <span className="font-mono font-semibold text-ink tabular-nums">
                          {covPct === null ? '—' : `${covPct}%`}
                        </span>
                      </div>
                      <div
                        className="h-1.5 w-full overflow-hidden rounded-full bg-surface-subtle"
                        role="progressbar"
                        aria-label={t.projects.coverage}
                        aria-valuenow={covPct ?? 0}
                        aria-valuemin={0}
                        aria-valuemax={100}
                      >
                        {covPct !== null && (
                          <div
                            className={`h-full transition-[width] motion-reduce:transition-none ${
                              covPct === 100 ? 'bg-success' : 'bg-accent'
                            }`}
                            style={{ width: `${covPct}%` }}
                          />
                        )}
                      </div>
                    </div>
                  </div>

                  <div className="mt-5 flex items-center justify-between border-t border-border-subtle pt-3">
                    <span className="text-xs text-ink-muted tabular-nums">
                      {new Date(p.createdAt).toLocaleDateString(
                        locale === 'vi' ? 'vi-VN' : 'en-US',
                      )}
                    </span>
                    <div className="flex flex-wrap items-center gap-2">
                      {baselineLocked && (
                        <div className="flex items-center gap-1.5 text-xs">
                          <Link
                            to={`/projects/${p.id}/requirements`}
                            className="inline-flex min-h-10 sm:min-h-7 items-center rounded-md px-2 py-1 font-medium text-ink-muted hover:bg-surface-subtle hover:text-accent-ink focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent"
                          >
                            {t.nav.requirements}
                          </Link>
                          <Link
                            to={`/projects/${p.id}/architecture`}
                            className="inline-flex min-h-10 sm:min-h-7 items-center rounded-md px-2 py-1 font-medium text-ink-muted hover:bg-surface-subtle hover:text-accent-ink focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent"
                          >
                            {t.nav.architecture}
                          </Link>
                        </div>
                      )}
                      <Link
                        to={`/projects/${p.id}`}
                        className="inline-flex min-h-10 sm:min-h-7 py-1 items-center gap-1 text-xs font-semibold text-accent-ink hover:underline focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent rounded"
                      >
                        <span>{t.projects.openProject}</span>
                        <ArrowRight className="h-3.5 w-3.5" />
                      </Link>
                    </div>
                  </div>
                </div>
              );
            })}
          </div>
        )}
      </div>

      {/* Create Project Modal */}
      {showCreateModal && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/40 p-4 backdrop-blur-xs"
          role="dialog"
          aria-modal="true"
          aria-labelledby="create-project-title"
          onClick={(e) => {
            if (e.target === e.currentTarget && !submitting) setShowCreateModal(false);
          }}
        >
          <div
            ref={createModalRef}
            tabIndex={-1}
            className="w-full max-w-lg max-h-[90vh] overflow-y-auto rounded-2xl border border-border-subtle bg-surface p-6 shadow-2xl focus:outline-none"
          >
            <div className="mb-4 flex items-center justify-between border-b border-border-subtle pb-3">
              <h2 id="create-project-title" className="text-base font-bold text-ink">
                {t.projects.modalTitle}
              </h2>
              <button
                type="button"
                aria-label={t.common.close}
                onClick={() => setShowCreateModal(false)}
                className="inline-flex min-h-9 min-w-9 items-center justify-center rounded-lg text-ink-muted hover:bg-surface-subtle hover:text-ink focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-indigo-500"
              >
                <X className="h-4 w-4" />
              </button>
            </div>

            {modalError && (
              <div
                role="alert"
                className="mb-4 flex items-start gap-2 rounded-xl border border-danger-border bg-danger-soft p-3 text-xs text-danger-ink"
              >
                <ShieldAlert className="mt-0.5 h-4 w-4 shrink-0 text-danger" />
                <div>
                  <div className="font-semibold">{modalError.title}</div>
                  {modalError.hint && <div className="mt-0.5 text-danger-ink">{modalError.hint}</div>}
                </div>
              </div>
            )}

            <form onSubmit={handleCreateProject} className="space-y-4">
              <div>
                <label
                  htmlFor="new-project-name"
                  className="mb-1 block text-xs font-semibold text-ink"
                >
                  {t.projects.projectName}
                </label>
                <input
                  id="new-project-name"
                  type="text"
                  required
                  value={name}
                  onChange={(e) => setName(e.target.value)}
                  placeholder={t.projects.projectNamePlaceholder}
                  className="w-full rounded-xl border border-border-control bg-surface px-3 py-2 text-sm text-ink placeholder:text-ink-muted focus:border-indigo-500 focus:outline-none focus:ring-2 focus:ring-indigo-500/20"
                />
              </div>

              <fieldset>
                <legend className="mb-1.5 text-xs font-semibold text-ink">
                  {t.projects.platforms}
                </legend>
                <div className="flex flex-wrap gap-2">
                  {PLATFORMS.map((pl) => {
                    const active = platforms.includes(pl);
                    return (
                      <button
                        key={pl}
                        type="button"
                        aria-pressed={active}
                        onClick={() => togglePlatform(pl)}
                        className={`rounded-lg border px-3 py-1.5 text-xs font-semibold uppercase transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-indigo-500 ${
                          active
                            ? 'border-indigo-600 bg-accent text-white'
                            : 'border-border-control bg-surface text-ink hover:border-slate-400'
                        }`}
                      >
                        {pl}
                      </button>
                    );
                  })}
                </div>
              </fieldset>

              <fieldset>
                <legend className="mb-1.5 text-xs font-semibold text-ink">
                  {t.projects.outputLang}
                </legend>
                <div className="grid grid-cols-2 gap-2">
                  {(['vi', 'en'] as const).map((lang) => (
                    <button
                      key={lang}
                      type="button"
                      aria-pressed={outputLanguage === lang}
                      onClick={() => setOutputLanguage(lang)}
                      className={`rounded-lg border px-3 py-1.5 text-xs font-semibold uppercase focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-indigo-500 ${
                        outputLanguage === lang
                          ? 'border-indigo-600 bg-accent-soft text-accent-ink'
                          : 'border-border-control bg-surface text-ink hover:bg-canvas'
                      }`}
                    >
                      {lang}
                    </button>
                  ))}
                </div>
              </fieldset>

              <div className="rounded-xl border border-border-subtle bg-canvas/70">
                <button
                  type="button"
                  aria-expanded={showConstraints}
                  onClick={() => setShowConstraints((s) => !s)}
                  className="flex w-full items-center justify-between px-3.5 py-2.5 text-xs font-semibold text-ink hover:text-ink focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-indigo-500 rounded-xl"
                >
                  <span>{t.projects.constraintsTitle}</span>
                  {showConstraints ? (
                    <ChevronUp className="h-4 w-4 text-slate-500" />
                  ) : (
                    <ChevronDown className="h-4 w-4 text-slate-500" />
                  )}
                </button>

                {showConstraints && (
                  <div className="border-t border-border-subtle p-3.5 space-y-3">
                    <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                      <div>
                        <label
                          htmlFor="new-project-team-size"
                          className="mb-1 block text-xs text-ink-muted"
                        >
                          {t.projects.teamSize}
                        </label>
                        <input
                          id="new-project-team-size"
                          type="number"
                          min={1}
                          max={100}
                          value={teamSize}
                          onChange={(e) => setTeamSize(Number(e.target.value) || 1)}
                          className="w-full rounded-lg border border-border-control bg-surface px-2.5 py-1.5 text-xs text-ink"
                        />
                      </div>
                      <div>
                        <label
                          htmlFor="new-project-budget"
                          className="mb-1 block text-xs text-ink-muted"
                        >
                          {t.projects.budgetTier}
                        </label>
                        <select
                          id="new-project-budget"
                          value={budgetTier}
                          onChange={(e) =>
                            setBudgetTier(e.target.value as 'low' | 'medium' | 'high')
                          }
                          className="w-full rounded-lg border border-border-control bg-surface px-2.5 py-1.5 text-xs text-ink"
                        >
                          <option value="low">{t.projects.budgetLow}</option>
                          <option value="medium">{t.projects.budgetMedium}</option>
                          <option value="high">{t.projects.budgetHigh}</option>
                        </select>
                      </div>
                    </div>
                    <label htmlFor="project-open-source" className="flex min-h-9 py-1 items-center gap-2 text-xs text-ink cursor-pointer">
                      <input
                        id="project-open-source"
                        name="openSourceOnly"
                        type="checkbox"
                        checked={openSourceOnly}
                        onChange={(e) => setOpenSourceOnly(e.target.checked)}
                        className="h-3.5 w-3.5 rounded border-border-control text-accent"
                      />
                      {t.projects.openSourceOnly}
                    </label>
                  </div>
                )}
              </div>

              <div className="flex justify-end gap-2 pt-2">
                <button
                  type="button"
                  onClick={() => setShowCreateModal(false)}
                  className="rounded-xl border border-border-control bg-surface px-4 py-2 text-xs font-medium text-ink hover:bg-canvas focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-indigo-500"
                >
                  {t.common.cancel}
                </button>
                <button
                  type="submit"
                  disabled={submitting}
                  className="rounded-xl bg-accent px-4 py-2 text-xs font-semibold text-white hover:bg-accent-hover focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-indigo-500 disabled:opacity-50"
                >
                  {submitting ? t.common.loading : t.common.create}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      <ConfirmDialog
        open={pendingDeleteId !== null}
        title={t.projects.confirmDeleteProjectTitle}
        message={t.projects.deleteConfirm}
        confirmLabel={t.common.delete}
        tone="danger"
        busy={deleting}
        error={deleteError}
        onConfirm={confirmDelete}
        onCancel={() => setPendingDeleteId(null)}
      />
    </AppShell>
  );
}
