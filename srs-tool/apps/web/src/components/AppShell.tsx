import React, { useState } from 'react';
import { Link, useLocation, useParams } from 'react-router-dom';
import {
  ChevronRight,
  Cpu,
  FolderKanban,
  Globe,
  Layers,
  ListChecks,
  UploadCloud,
  UserCheck,
} from 'lucide-react';
import { useAuth } from '../auth/AuthProvider';
import { useI18n } from '../i18n/I18nProvider';

interface AppShellProps {
  projectName?: string;
  defaultDiagramId?: string;
  children: React.ReactNode;
}

export function AppShell({ projectName, children }: AppShellProps) {
  const { id: projectId } = useParams<{ id?: string }>();
  const location = useLocation();
  const { locale, setLocale, t } = useI18n();
  const { user, usage, signInDev } = useAuth();
  const [showLoginPopover, setShowLoginPopover] = useState(false);
  const [devEmail, setDevEmail] = useState(user?.email ?? 'student@srs.local');

  const handleQuickSignIn = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!devEmail.trim()) return;
    await signInDev(devEmail.trim());
    setShowLoginPopover(false);
  };

  const quotaPct = usage
    ? Math.min(100, Math.round((usage.usedTokens / Math.max(1, usage.dailyLimitTokens)) * 100))
    : 0;

  const isReqActive = location.pathname.endsWith('/requirements');
  const isDesignActive =
    location.pathname.includes('/architecture') || location.pathname.includes('/diagrams/');
  const isOverviewActive = Boolean(projectId) && !isReqActive && !isDesignActive;

  const steps = projectId
    ? [
        {
          num: 1,
          to: `/projects/${projectId}`,
          label: t.workflow.step1Short,
          icon: UploadCloud,
          active: isOverviewActive,
          done: isReqActive || isDesignActive,
        },
        {
          num: 2,
          to: `/projects/${projectId}/requirements`,
          label: t.workflow.step2Short,
          icon: ListChecks,
          active: isReqActive,
          done: isDesignActive,
        },
        {
          num: 3,
          to: `/projects/${projectId}/architecture`,
          label: t.workflow.step3Short,
          icon: Layers,
          active: isDesignActive,
          done: false,
        },
      ]
    : [];

  return (
    <div className="min-h-screen bg-slate-50 text-slate-900 flex flex-col">
      {/* Sticky Top Header (Light Mode) */}
      <header className="sticky top-0 z-30 border-b border-slate-200 bg-white/95 backdrop-blur">
        <div className="mx-auto flex max-w-7xl flex-wrap items-center justify-between gap-3 px-4 py-3 sm:px-6">
          <div className="flex items-center gap-3">
            <Link
              to="/"
              className="flex items-center gap-2.5 text-slate-900 hover:text-indigo-600 transition-colors"
            >
              <div className="flex h-9 w-9 items-center justify-center rounded-xl bg-indigo-600 text-white shadow-sm">
                <Cpu className="h-5 w-5" />
              </div>
              <div className="leading-tight">
                <div className="font-semibold tracking-tight text-sm text-slate-900">
                  {t.common.appName}
                </div>
                <div className="text-[11px] text-slate-500 hidden sm:block">
                  {t.common.appSubtitle}
                </div>
              </div>
            </Link>

            {projectId && (
              <div className="hidden lg:flex items-center gap-2 text-xs text-slate-500 pl-3 border-l border-slate-200">
                <Link
                  to="/"
                  className="hover:text-indigo-600 flex items-center gap-1 font-medium text-slate-600"
                >
                  <FolderKanban className="h-3.5 w-3.5" />
                  <span>{t.nav.projects}</span>
                </Link>
                <span className="text-slate-300">/</span>
                <span className="text-slate-900 font-semibold truncate max-w-[200px]">
                  {projectName ?? projectId}
                </span>
              </div>
            )}
          </div>

          <div className="flex items-center gap-2.5">
            {usage && (
              <div
                title={`${t.projects.used}: ${usage.usedTokens} / ${usage.dailyLimitTokens} tokens`}
                className="hidden md:flex items-center gap-2 rounded-full border border-slate-200 bg-slate-50 px-3 py-1 text-xs"
              >
                <span className="text-slate-500">{t.nav.quotaLabel}:</span>
                <div className="h-1.5 w-14 overflow-hidden rounded-full bg-slate-200">
                  <div
                    className={`h-full transition-all ${
                      quotaPct > 85 ? 'bg-amber-500' : 'bg-indigo-600'
                    }`}
                    style={{ width: `${quotaPct}%` }}
                  />
                </div>
                <span className="font-mono text-[11px] font-medium text-slate-700">
                  {usage.remainingTokens.toLocaleString()}
                </span>
              </div>
            )}

            <button
              type="button"
              onClick={() => setLocale(locale === 'vi' ? 'en' : 'vi')}
              className="flex items-center gap-1.5 rounded-lg border border-slate-200 bg-white px-2.5 py-1.5 text-xs font-medium text-slate-700 hover:border-indigo-300 hover:bg-slate-50 transition-colors"
            >
              <Globe className="h-3.5 w-3.5 text-indigo-600" />
              <span>{locale.toUpperCase()}</span>
            </button>

            <div className="relative">
              <button
                type="button"
                onClick={() => setShowLoginPopover((s) => !s)}
                className="flex items-center gap-1.5 rounded-lg border border-slate-200 bg-white px-2.5 py-1.5 text-xs text-slate-700 hover:border-indigo-300 hover:bg-slate-50 transition-colors"
              >
                <UserCheck className="h-3.5 w-3.5 text-emerald-600" />
                <span className="max-w-[130px] truncate font-medium">
                  {user?.email ?? 'student@srs.local'}
                </span>
              </button>

              {showLoginPopover && (
                <form
                  onSubmit={handleQuickSignIn}
                  className="absolute right-0 mt-2 w-72 rounded-xl border border-slate-200 bg-white p-3.5 shadow-xl z-50"
                >
                  <div className="mb-2 text-xs font-semibold text-slate-800">
                    {t.nav.switchUser}
                  </div>
                  <input
                    type="email"
                    value={devEmail}
                    onChange={(e) => setDevEmail(e.target.value)}
                    placeholder={t.nav.devEmailPlaceholder}
                    className="w-full rounded-lg border border-slate-300 bg-slate-50 px-2.5 py-1.5 text-xs text-slate-900 placeholder:text-slate-400 focus:border-indigo-500 focus:bg-white focus:outline-none"
                  />
                  <div className="mt-2.5 flex justify-end gap-2">
                    <button
                      type="button"
                      onClick={() => setShowLoginPopover(false)}
                      className="rounded-lg px-2.5 py-1 text-xs text-slate-600 hover:bg-slate-100"
                    >
                      {t.common.cancel}
                    </button>
                    <button
                      type="submit"
                      className="rounded-lg bg-indigo-600 px-3 py-1 text-xs font-semibold text-white hover:bg-indigo-700"
                    >
                      {t.nav.signIn}
                    </button>
                  </div>
                </form>
              )}
            </div>
          </div>
        </div>

        {/* Guided 3-Step Workflow Stepper */}
        {projectId && (
          <nav className="border-t border-slate-100 bg-slate-50/80">
            <div className="mx-auto flex max-w-7xl items-center gap-1 overflow-x-auto px-4 py-2 sm:px-6">
              {steps.map((step, idx) => {
                const Icon = step.icon;
                return (
                  <React.Fragment key={step.to}>
                    <Link
                      to={step.to}
                      className={`inline-flex items-center gap-2 rounded-lg px-3 py-1.5 text-xs font-semibold whitespace-nowrap transition-all ${
                        step.active
                          ? 'bg-indigo-600 text-white shadow-sm'
                          : step.done
                            ? 'bg-emerald-50 text-emerald-700 border border-emerald-200 hover:bg-emerald-100'
                            : 'text-slate-600 hover:bg-white hover:text-slate-900 hover:shadow-xs'
                      }`}
                    >
                      <Icon className="h-3.5 w-3.5" />
                      <span>{step.label}</span>
                    </Link>
                    {idx < steps.length - 1 && (
                      <ChevronRight className="h-4 w-4 shrink-0 text-slate-300" />
                    )}
                  </React.Fragment>
                );
              })}
            </div>
          </nav>
        )}
      </header>

      <main className="mx-auto w-full max-w-7xl flex-1 px-4 py-6 sm:px-6">{children}</main>
    </div>
  );
}
