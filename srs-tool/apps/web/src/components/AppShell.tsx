import React, { useEffect, useRef, useState } from 'react';
import { Link, useLocation, useNavigate, useParams } from 'react-router-dom';
import {
  AlertTriangle,
  ChevronRight,
  FolderKanban,
  Globe,
  Layers,
  ListChecks,
  RotateCw,
  UploadCloud,
  UserCheck,
  WifiOff,
} from 'lucide-react';
import { formatApiError } from '../api/client';
import { useAuth } from '../auth/AuthProvider';
import { useDialogFocusTrap } from '../hooks/useDialogFocusTrap';
import { useI18n } from '../i18n/I18nProvider';
import { ConfirmDialog } from './ConfirmDialog';

interface AppShellProps {
  projectName?: string;
  hasUnsavedChanges?: boolean;
  children: React.ReactNode;
}

function SrsBrandMark() {
  return (
    <svg
      viewBox="0 0 24 24"
      fill="none"
      className="h-5 w-5"
      aria-hidden="true"
      stroke="currentColor"
      strokeWidth="1.8"
      strokeLinecap="round"
      strokeLinejoin="round"
    >
      <rect x="3.5" y="4" width="8.5" height="16" rx="2" />
      <path d="M6 8.5h3.5M6 12h3.5M6 15.5h2" />
      <path d="M12 9h3.5M12 15h3.5" />
      <rect x="15.5" y="6.5" width="5" height="5" rx="1.2" />
      <rect x="15.5" y="13" width="5" height="5" rx="1.2" />
    </svg>
  );
}

export function AppShell({ projectName, hasUnsavedChanges = false, children }: AppShellProps) {
  const { id: projectId } = useParams<{ id?: string }>();
  const location = useLocation();
  const navigate = useNavigate();
  const { locale, setLocale, t } = useI18n();
  const { user, usage, loading: authLoading, offline, signInDev, retryConnection } = useAuth();
  const [showLoginPopover, setShowLoginPopover] = useState(false);
  const [devEmail, setDevEmail] = useState(user?.email ?? 'dev@srs-tool.local');
  const [signingIn, setSigningIn] = useState(false);
  const [authError, setAuthError] = useState<{ title: string; hint?: string } | null>(null);
  const [pendingNavTo, setPendingNavTo] = useState<string | null>(null);
  const popoverRef = useRef<HTMLDivElement | null>(null);
  const loginDialogRef = useDialogFocusTrap<HTMLFormElement>(showLoginPopover);

  useEffect(() => {
    if (user?.email) setDevEmail(user.email);
  }, [user?.email]);

  useEffect(() => {
    if (!showLoginPopover) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') setShowLoginPopover(false);
    };
    const onMouseDown = (e: MouseEvent) => {
      if (popoverRef.current && !popoverRef.current.contains(e.target as Node)) {
        setShowLoginPopover(false);
      }
    };
    window.addEventListener('keydown', onKeyDown);
    document.addEventListener('mousedown', onMouseDown);
    return () => {
      window.removeEventListener('keydown', onKeyDown);
      document.removeEventListener('mousedown', onMouseDown);
    };
  }, [showLoginPopover]);

  const handleQuickSignIn = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!devEmail.trim() || signingIn) return;
    setSigningIn(true);
    setAuthError(null);
    try {
      await signInDev(devEmail.trim());
      setShowLoginPopover(false);
    } catch (err) {
      setAuthError(formatApiError(err, locale));
    } finally {
      setSigningIn(false);
    }
  };

  const handleGuardedLinkClick = (e: React.MouseEvent, to: string) => {
    if (hasUnsavedChanges && to !== location.pathname) {
      e.preventDefault();
      setPendingNavTo(to);
    }
  };

  const quotaPct = usage
    ? Math.min(100, Math.round((usage.usedTokens / Math.max(1, usage.dailyLimitTokens)) * 100))
    : 0;
  const quotaNearLimit = quotaPct > 85;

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
        },
        {
          num: 2,
          to: `/projects/${projectId}/requirements`,
          label: t.workflow.step2Short,
          icon: ListChecks,
          active: isReqActive,
        },
        {
          num: 3,
          to: `/projects/${projectId}/architecture`,
          label: t.workflow.step3Short,
          icon: Layers,
          active: isDesignActive,
        },
      ]
    : [];

  return (
    <div className="min-h-screen bg-slate-50 text-slate-900 flex flex-col">
      <header className="sticky top-0 z-30 border-b border-slate-200 bg-white/95 backdrop-blur">
        <div className="mx-auto flex max-w-7xl flex-wrap items-center justify-between gap-3 px-4 py-3 sm:px-6">
          <div className="flex items-center gap-3 min-w-0">
            <Link
              to="/"
              onClick={(e) => handleGuardedLinkClick(e, '/')}
              className="flex items-center gap-2.5 text-slate-900 hover:text-indigo-600 transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-indigo-500 rounded-lg"
            >
              <div className="flex h-9 w-9 shrink-0 items-center justify-center rounded-xl bg-indigo-600 text-white shadow-sm">
                <SrsBrandMark />
              </div>
              <div className="leading-tight">
                <div className="font-semibold tracking-tight text-sm text-slate-900">
                  {t.common.appName}
                </div>
                <div className="text-xs text-slate-600 hidden sm:block">
                  {t.common.appSubtitle}
                </div>
              </div>
            </Link>

            {projectId && (
              <div className="hidden lg:flex items-center gap-2 text-[13px] text-slate-600 pl-3 border-l border-slate-200 min-w-0">
                <Link
                  to="/"
                  onClick={(e) => handleGuardedLinkClick(e, '/')}
                  className="hover:text-indigo-600 flex items-center gap-1 font-medium text-slate-700 shrink-0 rounded focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-indigo-500"
                >
                  <FolderKanban className="h-3.5 w-3.5" />
                  <span>{t.nav.projects}</span>
                </Link>
                <span className="text-slate-400" aria-hidden="true">
                  /
                </span>
                <span className="text-slate-900 font-semibold truncate max-w-[240px]">
                  {projectName ?? projectId}
                </span>
              </div>
            )}
          </div>

          <div className="flex items-center gap-2">
            {usage && (
              <div
                title={`${t.projects.used}: ${usage.usedTokens.toLocaleString()} / ${usage.dailyLimitTokens.toLocaleString()}${
                  quotaNearLimit ? ` — ${t.common.quotaWarning}` : ''
                }`}
                className={`hidden md:flex items-center gap-2 rounded-full border px-3 py-1.5 text-xs ${
                  quotaNearLimit
                    ? 'border-amber-300 bg-amber-50 text-amber-900'
                    : 'border-slate-200 bg-slate-50 text-slate-700'
                }`}
              >
                {quotaNearLimit && (
                  <>
                    <AlertTriangle className="h-3.5 w-3.5 text-amber-700 shrink-0" aria-hidden="true" />
                    <span className="sr-only">{t.common.quotaWarning}</span>
                  </>
                )}
                <span className="font-medium">{t.nav.quotaLabel}:</span>
                <div
                  className="h-1.5 w-14 overflow-hidden rounded-full bg-slate-200"
                  role="progressbar"
                  aria-label={t.nav.quotaLabel}
                  aria-valuenow={quotaPct}
                  aria-valuemin={0}
                  aria-valuemax={100}
                >
                  <div
                    className={`h-full transition-all ${
                      quotaNearLimit ? 'bg-amber-600' : 'bg-indigo-600'
                    }`}
                    style={{ width: `${quotaPct}%` }}
                  />
                </div>
                <span className="font-mono text-xs font-semibold text-slate-800 tabular-nums">
                  {usage.remainingTokens.toLocaleString()}
                </span>
              </div>
            )}

            <button
              type="button"
              aria-label={t.common.switchLanguageLabel}
              onClick={() => setLocale(locale === 'vi' ? 'en' : 'vi')}
              className="inline-flex min-h-9 items-center gap-1.5 rounded-lg border border-slate-200 bg-white px-2.5 py-1.5 text-xs font-semibold text-slate-700 hover:border-indigo-300 hover:bg-slate-50 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-indigo-500 transition-colors"
            >
              <Globe className="h-3.5 w-3.5 text-indigo-600" />
              <span>{locale.toUpperCase()}</span>
            </button>

            {offline && !user ? (
              <div className="inline-flex min-h-9 items-center gap-1.5 rounded-lg border border-rose-200 bg-rose-50 px-2.5 py-1 text-xs font-semibold text-rose-800">
                <WifiOff className="h-3.5 w-3.5 text-rose-700 shrink-0" aria-hidden="true" />
                <span>{t.common.apiOffline}</span>
                <button
                  type="button"
                  disabled={authLoading}
                  onClick={() => void retryConnection()}
                  className="ml-1 inline-flex items-center gap-1 rounded-md border border-rose-300 bg-white px-2 py-0.5 text-xs font-semibold text-rose-800 hover:bg-rose-100 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-rose-500 disabled:opacity-50"
                >
                  <RotateCw className={`h-3 w-3 ${authLoading ? 'animate-spin' : ''}`} />
                  <span>{authLoading ? t.common.reconnecting : t.common.retry}</span>
                </button>
              </div>
            ) : (
              <div className="relative" ref={popoverRef}>
                <button
                  type="button"
                  aria-expanded={showLoginPopover}
                  aria-haspopup="dialog"
                  onClick={() => {
                    setAuthError(null);
                    setShowLoginPopover((s) => !s);
                  }}
                  className="inline-flex min-h-9 items-center gap-1.5 rounded-lg border border-slate-200 bg-white px-2.5 py-1.5 text-xs text-slate-700 hover:border-indigo-300 hover:bg-slate-50 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-indigo-500 transition-colors"
                >
                  <UserCheck
                    className={`h-3.5 w-3.5 ${user ? 'text-emerald-600' : 'text-slate-500'}`}
                    aria-hidden="true"
                  />
                  <span className="max-w-[130px] truncate font-medium">
                    {user?.email ?? (authLoading ? t.common.loading : t.nav.signIn)}
                  </span>
                </button>

                {showLoginPopover && (
                  <form
                    ref={loginDialogRef}
                    tabIndex={-1}
                    onSubmit={handleQuickSignIn}
                    role="dialog"
                    aria-label={t.nav.switchUser}
                    className="absolute right-0 mt-2 w-72 rounded-xl border border-slate-200 bg-white p-3.5 shadow-xl z-50 space-y-2.5 focus:outline-none"
                  >
                    <label
                      htmlFor="dev-signin-email"
                      className="block text-[13px] font-semibold text-slate-800"
                    >
                      {t.nav.switchUser}
                    </label>
                    <input
                      id="dev-signin-email"
                      type="email"
                      value={devEmail}
                      onChange={(e) => setDevEmail(e.target.value)}
                      placeholder={t.nav.devEmailPlaceholder}
                      className="w-full rounded-lg border border-slate-300 bg-slate-50 px-3 py-2 text-[13px] text-slate-900 placeholder:text-slate-600 focus:border-indigo-500 focus:bg-white focus:outline-none focus:ring-2 focus:ring-indigo-500/20"
                    />
                    {authError && (
                      <div className="text-xs text-rose-800 space-y-0.5" role="alert">
                        <div className="font-semibold">{authError.title}</div>
                        {authError.hint && <div className="text-rose-700">{authError.hint}</div>}
                      </div>
                    )}
                    <div className="flex justify-end gap-2">
                      <button
                        type="button"
                        onClick={() => setShowLoginPopover(false)}
                        className="min-h-9 rounded-lg px-3 py-1.5 text-xs font-medium text-slate-700 hover:bg-slate-100 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-indigo-500"
                      >
                        {t.common.cancel}
                      </button>
                      <button
                        type="submit"
                        disabled={signingIn}
                        className="min-h-9 rounded-lg bg-indigo-600 px-3.5 py-1.5 text-xs font-semibold text-white hover:bg-indigo-700 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-indigo-500 disabled:opacity-50"
                      >
                        {signingIn ? t.common.loading : t.nav.signIn}
                      </button>
                    </div>
                  </form>
                )}
              </div>
            )}
          </div>
        </div>

        {/* Compact Mobile Context Strip (visible on < lg screens when breadcrumb or quota is hidden) */}
        {(projectId || usage) && (
          <div className="lg:hidden border-t border-slate-100 bg-white px-4 py-1.5 text-xs text-slate-700 flex items-center justify-between gap-2">
            {projectId ? (
              <div className="flex items-center gap-1.5 min-w-0">
                <Link
                  to="/"
                  onClick={(e) => handleGuardedLinkClick(e, '/')}
                  className="font-medium text-indigo-700 shrink-0 hover:underline"
                >
                  {t.nav.projects}
                </Link>
                <span className="text-slate-400" aria-hidden="true">
                  /
                </span>
                <span className="font-semibold text-slate-900 truncate">
                  {projectName ?? projectId}
                </span>
              </div>
            ) : (
              <span />
            )}
            {usage && (
              <span className="md:hidden shrink-0 font-mono text-xs tabular-nums text-slate-700">
                {quotaNearLimit ? '⚠ ' : ''}
                {t.nav.quotaLabel}: <strong>{usage.remainingTokens.toLocaleString()}</strong>
              </span>
            )}
          </div>
        )}

        {/* Guided 3-Step Workflow Stepper */}
        {projectId && (
          <nav
            aria-label={t.workflow.threeStepFlowLabel}
            className="border-t border-slate-100 bg-slate-50/80"
          >
            <div className="mx-auto flex max-w-7xl items-center gap-1.5 overflow-x-auto px-4 py-2 sm:px-6">
              {steps.map((step, idx) => {
                const Icon = step.icon;
                return (
                  <React.Fragment key={step.to}>
                    <Link
                      to={step.to}
                      onClick={(e) => handleGuardedLinkClick(e, step.to)}
                      aria-current={step.active ? 'step' : undefined}
                      className={`inline-flex min-h-9 items-center gap-2 rounded-lg px-3 py-1.5 text-xs font-semibold whitespace-nowrap transition-all focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-indigo-500 ${
                        step.active
                          ? 'bg-indigo-600 text-white shadow-sm'
                          : 'border border-slate-200 bg-white text-slate-700 hover:border-indigo-300 hover:text-indigo-700'
                      }`}
                    >
                      <Icon className="h-3.5 w-3.5" />
                      <span>{step.label}</span>
                    </Link>
                    {idx < steps.length - 1 && (
                      <ChevronRight className="h-4 w-4 shrink-0 text-slate-400" aria-hidden="true" />
                    )}
                  </React.Fragment>
                );
              })}
            </div>
          </nav>
        )}
      </header>

      <main className="mx-auto w-full max-w-7xl flex-1 px-4 py-6 sm:px-6">{children}</main>

      <ConfirmDialog
        open={pendingNavTo !== null}
        title={t.common.confirmUnsavedTitle}
        message={t.common.confirmUnsavedMsg}
        confirmLabel={t.common.discardChanges}
        cancelLabel={t.common.stayHere}
        tone="warning"
        onConfirm={() => {
          const next = pendingNavTo;
          setPendingNavTo(null);
          if (next) navigate(next);
        }}
        onCancel={() => setPendingNavTo(null)}
      />
    </div>
  );
}
