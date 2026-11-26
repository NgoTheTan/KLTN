import React, { useCallback, useEffect, useState } from 'react';
import { Link, useNavigate } from 'react-router-dom';
import {
  ArrowRight,
  FolderKanban,
  Lock,
  Plus,
  Sparkles,
  Trash2,
  X,
  Zap,
} from 'lucide-react';
import type { Language, Platform } from '@srs-tool/schemas';
import { api, formatApiError, type ProjectRecord } from '../api/client';
import { AppShell } from '../components/AppShell';
import { useAuth } from '../auth/AuthProvider';
import { useI18n } from '../i18n/I18nProvider';

const PLATFORMS: Platform[] = ['web', 'mobile', 'iot'];

const SAMPLE_SRS_VI = `# Đặc tả Hệ thống Giám sát Nhà thông minh IoT (Mẫu Song ngữ)
1. Hệ thống phải cho phép người dùng đăng nhập bằng tài khoản OAuth 2.0 và JWT trên giao diện Web và Mobile App.
2. Cảm biến IoT phải gửi dữ liệu nhiệt độ và độ ẩm qua giao thức MQTT về hệ thống mỗi 10 giây.
3. Khi nhiệt độ vượt quá 45°C, hệ thống phải gửi cảnh báo đẩy (Push Notification) tới ứng dụng di động trong vòng 2 giây.
4. Hệ thống phải lưu trữ lịch sử dữ liệu cảm biến tối thiểu 12 tháng và hỗ trợ xuất báo cáo CSV/Markdown.
5. Thời gian phản hồi API đọc dữ liệu cảm biến phải nhỏ hơn 300ms ở p95 với 500 kết nối đồng thời.`;

const SAMPLE_SRS_EN = `# Smart Building IoT Monitoring Platform (Sample SRS)
1. The system shall authenticate users via OAuth 2.0 and JWT across both Web Dashboard and Mobile App.
2. IoT sensors shall publish telemetry readings over MQTT every 10 seconds to the ingestion broker.
3. When sensor temperature exceeds 45°C, the system shall dispatch push alerts to mobile users within 2 seconds.
4. The system shall retain sensor telemetry logs for at least 12 months and support CSV/Markdown report exports.
5. API read latency for telemetry queries shall remain under 300ms at p95 under 500 concurrent connections.`;

export function ProjectsPage() {
  const { locale, t } = useI18n();
  const { usage, refreshUsage } = useAuth();
  const navigate = useNavigate();

  const [projects, setProjects] = useState<ProjectRecord[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<{ title: string; hint?: string } | null>(null);
  const [creatingSample, setCreatingSample] = useState(false);

  const [showCreateModal, setShowCreateModal] = useState(false);
  const [name, setName] = useState('');
  const [platforms, setPlatforms] = useState<Platform[]>(['web', 'mobile']);
  const [outputLanguage, setOutputLanguage] = useState<Language>('vi');
  const [teamSize, setTeamSize] = useState(5);
  const [budgetTier, setBudgetTier] = useState<'low' | 'medium' | 'high'>('medium');
  const [openSourceOnly, setOpenSourceOnly] = useState(true);
  const [submitting, setSubmitting] = useState(false);

  const loadProjects = useCallback(async () => {
    setLoading(true);
    try {
      const list = await api.projects.list();
      setProjects(list);
      setError(null);
    } catch (err) {
      setError(formatApiError(err, locale));
    } finally {
      setLoading(false);
    }
  }, [locale]);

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
    if (!name.trim()) return;
    setSubmitting(true);
    setError(null);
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
      setError(formatApiError(err, locale));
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
        text: locale === 'vi' ? SAMPLE_SRS_VI : SAMPLE_SRS_EN,
        filename: 'smart-building-sample.md',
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

  const handleDelete = async (id: string) => {
    if (!window.confirm(t.projects.deleteConfirm)) return;
    try {
      await api.projects.delete(id);
      await loadProjects();
    } catch (err) {
      setError(formatApiError(err, locale));
    }
  };

  return (
    <AppShell>
      <div className="space-y-6">
        {/* Hero Header */}
        <div className="flex flex-wrap items-center justify-between gap-4 rounded-2xl border border-slate-200 bg-white p-6 shadow-xs">
          <div>
            <h1 className="text-2xl font-bold tracking-tight text-slate-900">
              {t.projects.title}
            </h1>
            <p className="mt-1 text-sm text-slate-600">{t.projects.subtitle}</p>
          </div>

          <div className="flex flex-wrap items-center gap-2.5">
            <button
              type="button"
              disabled={creatingSample}
              onClick={handleCreateSample}
              className="inline-flex items-center gap-2 rounded-xl border border-indigo-200 bg-indigo-50 px-4 py-2.5 text-xs font-semibold text-indigo-700 hover:bg-indigo-100 disabled:opacity-50 transition-colors"
            >
              <Sparkles className="h-4 w-4" />
              {creatingSample ? t.projects.creatingSample : t.projects.createSample}
            </button>
            <button
              type="button"
              onClick={() => setShowCreateModal(true)}
              className="inline-flex items-center gap-2 rounded-xl bg-indigo-600 px-4 py-2.5 text-xs font-semibold text-white shadow-sm hover:bg-indigo-700 transition-colors"
            >
              <Plus className="h-4 w-4" />
              {t.projects.newProject}
            </button>
          </div>
        </div>

        {/* Daily Token Quota Banner */}
        {usage && (
          <div className="flex flex-wrap items-center justify-between gap-4 rounded-2xl border border-slate-200 bg-white px-5 py-3.5 text-xs shadow-xs">
            <div className="flex flex-wrap items-center gap-3">
              <Zap className="h-4 w-4 text-amber-500" />
              <span className="font-semibold text-slate-800">{t.projects.quotaCardTitle}:</span>
              <span className="text-slate-600">
                {t.projects.used}{' '}
                <strong className="font-mono text-slate-900">
                  {usage.usedTokens.toLocaleString()}
                </strong>{' '}
                /{' '}
                <strong className="font-mono text-slate-900">
                  {usage.dailyLimitTokens.toLocaleString()}
                </strong>
              </span>
              <span className="text-slate-300">·</span>
              <span className="text-emerald-700 font-medium">
                {t.projects.remaining}:{' '}
                <strong className="font-mono">{usage.remainingTokens.toLocaleString()}</strong>{' '}
                tokens
              </span>
            </div>
            <div className="text-[11px] text-slate-500">
              3 Steps: <strong>{t.workflow.step1Short}</strong> →{' '}
              <strong>{t.workflow.step2Short}</strong> → <strong>{t.workflow.step3Short}</strong>
            </div>
          </div>
        )}

        {error && (
          <div className="rounded-xl border border-rose-200 bg-rose-50 p-4 text-sm text-rose-800">
            <div className="font-semibold">{error.title}</div>
            {error.hint && <div className="mt-1 text-xs text-rose-700">{error.hint}</div>}
          </div>
        )}

        {loading ? (
          <div className="rounded-2xl border border-slate-200 bg-white p-12 text-center text-sm text-slate-500">
            {t.common.loading}
          </div>
        ) : projects.length === 0 ? (
          <div className="flex flex-col items-center justify-center rounded-2xl border border-dashed border-slate-300 bg-white p-14 text-center">
            <FolderKanban className="h-12 w-12 text-indigo-500 mb-3" />
            <h2 className="text-base font-semibold text-slate-900">{t.projects.emptyTitle}</h2>
            <p className="mt-1 max-w-md text-sm text-slate-600">{t.projects.emptyDesc}</p>
            <div className="mt-5 flex gap-3">
              <button
                type="button"
                onClick={handleCreateSample}
                disabled={creatingSample}
                className="rounded-xl bg-indigo-600 px-4 py-2 text-xs font-semibold text-white hover:bg-indigo-700"
              >
                {t.projects.createSample}
              </button>
              <button
                type="button"
                onClick={() => setShowCreateModal(true)}
                className="rounded-xl border border-slate-300 bg-white px-4 py-2 text-xs font-semibold text-slate-700 hover:bg-slate-50"
              >
                {t.projects.newProject}
              </button>
            </div>
          </div>
        ) : (
          <div className="grid gap-4 md:grid-cols-2 lg:grid-cols-3">
            {projects.map((p) => {
              const baselineLocked = Boolean(
                (p.constraints as Record<string, unknown> | undefined)?.baseline_locked,
              );
              const covPct = Math.round(p.coverage_summary?.coverage_pct ?? 0);

              return (
                <div
                  key={p.id}
                  className="group flex flex-col justify-between rounded-2xl border border-slate-200 bg-white p-5 shadow-xs hover:border-indigo-400 hover:shadow-md transition-all"
                >
                  <div className="space-y-3">
                    <div className="flex items-start justify-between gap-2">
                      <Link
                        to={`/projects/${p.id}`}
                        className="text-base font-bold text-slate-900 group-hover:text-indigo-600 line-clamp-2"
                      >
                        {p.name}
                      </Link>
                      <button
                        type="button"
                        onClick={() => handleDelete(p.id)}
                        className="rounded-lg p-1.5 text-slate-400 hover:bg-rose-50 hover:text-rose-600"
                        title={t.common.delete}
                      >
                        <Trash2 className="h-4 w-4" />
                      </button>
                    </div>

                    <div className="flex flex-wrap gap-1.5">
                      {(p.platforms || []).map((pl) => (
                        <span
                          key={pl}
                          className="rounded-md border border-indigo-200 bg-indigo-50 px-2 py-0.5 text-[11px] font-semibold uppercase text-indigo-700"
                        >
                          {pl}
                        </span>
                      ))}
                      <span className="rounded-md border border-slate-200 bg-slate-100 px-2 py-0.5 font-mono text-[11px] uppercase text-slate-600">
                        {p.outputLanguage}
                      </span>
                      {baselineLocked && (
                        <span className="inline-flex items-center gap-1 rounded-md border border-emerald-200 bg-emerald-50 px-2 py-0.5 text-[11px] font-semibold text-emerald-700">
                          <Lock className="h-3 w-3" />
                          {t.projects.baselineLocked}
                        </span>
                      )}
                    </div>

                    <div className="space-y-1.5 pt-1">
                      <div className="flex justify-between text-xs text-slate-600">
                        <span>{t.projects.coverage}</span>
                        <span className="font-mono font-semibold text-slate-900">{covPct}%</span>
                      </div>
                      <div className="h-1.5 w-full overflow-hidden rounded-full bg-slate-100">
                        <div
                          className={`h-full transition-all ${
                            covPct === 100 ? 'bg-emerald-500' : 'bg-indigo-600'
                          }`}
                          style={{ width: `${covPct}%` }}
                        />
                      </div>
                    </div>
                  </div>

                  <div className="mt-5 flex items-center justify-between border-t border-slate-100 pt-3">
                    <span className="text-[11px] text-slate-400">
                      {new Date(p.createdAt).toLocaleDateString()}
                    </span>
                    <Link
                      to={`/projects/${p.id}`}
                      className="inline-flex items-center gap-1 text-xs font-semibold text-indigo-600 hover:text-indigo-700"
                    >
                      <span>{t.projects.openProject}</span>
                      <ArrowRight className="h-3.5 w-3.5" />
                    </Link>
                  </div>
                </div>
              );
            })}
          </div>
        )}
      </div>

      {/* Create Project Modal */}
      {showCreateModal && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/40 p-4 backdrop-blur-xs">
          <div className="w-full max-w-lg rounded-2xl border border-slate-200 bg-white p-6 shadow-2xl">
            <div className="mb-4 flex items-center justify-between border-b border-slate-100 pb-3">
              <h2 className="text-base font-bold text-slate-900">{t.projects.modalTitle}</h2>
              <button
                type="button"
                onClick={() => setShowCreateModal(false)}
                className="rounded-lg p-1 text-slate-400 hover:bg-slate-100 hover:text-slate-700"
              >
                <X className="h-4 w-4" />
              </button>
            </div>

            <form onSubmit={handleCreateProject} className="space-y-4">
              <div>
                <label className="mb-1 block text-xs font-semibold text-slate-700">
                  {t.projects.projectName}
                </label>
                <input
                  type="text"
                  required
                  value={name}
                  onChange={(e) => setName(e.target.value)}
                  placeholder={t.projects.projectNamePlaceholder}
                  className="w-full rounded-xl border border-slate-300 bg-white px-3 py-2 text-sm text-slate-900 placeholder:text-slate-400 focus:border-indigo-500 focus:outline-none"
                />
              </div>

              <div>
                <label className="mb-1.5 block text-xs font-semibold text-slate-700">
                  {t.projects.platforms}
                </label>
                <div className="flex flex-wrap gap-2">
                  {PLATFORMS.map((pl) => {
                    const active = platforms.includes(pl);
                    return (
                      <button
                        key={pl}
                        type="button"
                        onClick={() => togglePlatform(pl)}
                        className={`rounded-lg border px-3 py-1.5 text-xs font-semibold uppercase transition ${
                          active
                            ? 'border-indigo-600 bg-indigo-600 text-white'
                            : 'border-slate-300 bg-white text-slate-600 hover:border-slate-400'
                        }`}
                      >
                        {pl}
                      </button>
                    );
                  })}
                </div>
              </div>

              <div>
                <label className="mb-1.5 block text-xs font-semibold text-slate-700">
                  {t.projects.outputLang}
                </label>
                <div className="grid grid-cols-2 gap-2">
                  {(['vi', 'en'] as const).map((lang) => (
                    <button
                      key={lang}
                      type="button"
                      onClick={() => setOutputLanguage(lang)}
                      className={`rounded-lg border px-3 py-1.5 text-xs font-semibold uppercase ${
                        outputLanguage === lang
                          ? 'border-indigo-600 bg-indigo-50 text-indigo-700'
                          : 'border-slate-300 bg-white text-slate-600 hover:bg-slate-50'
                      }`}
                    >
                      {lang}
                    </button>
                  ))}
                </div>
              </div>

              <div className="rounded-xl border border-slate-200 bg-slate-50 p-3.5 space-y-3">
                <div className="text-xs font-semibold text-slate-700">
                  {t.projects.constraintsTitle}
                </div>
                <div className="grid grid-cols-2 gap-3">
                  <div>
                    <label className="mb-1 block text-[11px] text-slate-600">
                      {t.projects.teamSize}
                    </label>
                    <input
                      type="number"
                      min={1}
                      max={100}
                      value={teamSize}
                      onChange={(e) => setTeamSize(Number(e.target.value) || 1)}
                      className="w-full rounded-lg border border-slate-300 bg-white px-2.5 py-1.5 text-xs text-slate-900"
                    />
                  </div>
                  <div>
                    <label className="mb-1 block text-[11px] text-slate-600">
                      {t.projects.budgetTier}
                    </label>
                    <select
                      value={budgetTier}
                      onChange={(e) => setBudgetTier(e.target.value as 'low' | 'medium' | 'high')}
                      className="w-full rounded-lg border border-slate-300 bg-white px-2.5 py-1.5 text-xs text-slate-900"
                    >
                      <option value="low">{t.projects.budgetLow}</option>
                      <option value="medium">{t.projects.budgetMedium}</option>
                      <option value="high">{t.projects.budgetHigh}</option>
                    </select>
                  </div>
                </div>
                <label className="flex items-center gap-2 text-xs text-slate-700 cursor-pointer">
                  <input
                    type="checkbox"
                    checked={openSourceOnly}
                    onChange={(e) => setOpenSourceOnly(e.target.checked)}
                    className="h-3.5 w-3.5 rounded border-slate-300 text-indigo-600"
                  />
                  {t.projects.openSourceOnly}
                </label>
              </div>

              <div className="flex justify-end gap-2 pt-2">
                <button
                  type="button"
                  onClick={() => setShowCreateModal(false)}
                  className="rounded-xl border border-slate-300 bg-white px-4 py-2 text-xs font-medium text-slate-700 hover:bg-slate-50"
                >
                  {t.common.cancel}
                </button>
                <button
                  type="submit"
                  disabled={submitting}
                  className="rounded-xl bg-indigo-600 px-4 py-2 text-xs font-semibold text-white hover:bg-indigo-700 disabled:opacity-50"
                >
                  {submitting ? t.common.loading : t.common.create}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}
    </AppShell>
  );
}
