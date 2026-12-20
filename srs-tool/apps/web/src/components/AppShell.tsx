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
  const activeStepRef = useRef<HTMLAnchorElement | null>(null);
  const loginTriggerRef = useRef<HTMLButtonElement | null>(null);
  const loginDialogRef = useRef<HTMLFormElement | null>(null);

  useEffect(() => {
    if (user?.email) setDevEmail(user.email);
  }, [user?.email]);

  useEffect(() => {
    if (!showLoginPopover) return;
    window.requestAnimationFrame(() => {
      const emailInput = document.getElementById('dev-signin-email');
      if (emailInput) emailInput.focus();
      else loginDialogRef.current?.focus();
    });
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        setShowLoginPopover(false);
        loginTriggerRef.current?.focus();
      }
    };
    const onPointerDown = (e: PointerEvent) => {
      if (popoverRef.current && !popoverRef.current.contains(e.target as Node)) {
        setShowLoginPopover(false);
      }
    };
    window.addEventListener('keydown', onKeyDown);
    document.addEventListener('pointerdown', onPointerDown);
    return () => {
      window.removeEventListener('keydown', onKeyDown);
      document.removeEventListener('pointerdown', onPointerDown);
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
      loginTriggerRef.current?.focus();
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

  useEffect(() => {
    if (!projectId || !activeStepRef.current) return;
    const reduced =
      typeof window !== 'undefined' &&
      window.matchMedia?.('(prefers-reduced-motion: reduce)').matches;
    activeStepRef.current.scrollIntoView({
      inline: 'center',
      block: 'nearest',
      behavior: reduced ? 'auto' : 'smooth',
    });
  }, [projectId, location.pathname]);

  return (
    <div className="min-h-screen bg-canvas text-ink flex flex-col">
      <a
        href="#main-content"
        className="sr-only focus:not-sr-only focus:fixed focus:top-2 focus:left-2 focus:z-50 focus:rounded-lg focus:bg-accent focus:px-3.5 focus:py-2 focus:text-xs focus:font-semibold focus:text-white focus:shadow-lg focus:outline-none focus:ring-2 focus:ring-indigo-300"
      >
        {t.common.skipToContent}
      </a>
      <header className="contents lg:block lg:sticky lg:top-0 lg:z-30 lg:border-b lg:border-border-subtle lg:bg-surface/95 lg:backdrop-blur">
        <div className="sticky top-0 z-30 lg:static border-b border-border-subtle lg:border-b-0 bg-surface/95 lg:bg-transparent backdrop-blur lg:backdrop-blur-none">
        <div className="mx-auto flex max-w-7xl flex-wrap items-center justify-between gap-3 px-4 py-2.5 sm:py-3 sm:px-6">
          <div className="flex items-center gap-3 min-w-0">
            <Link
              to="/"
              onClick={(e) => handleGuardedLinkClick(e, '/')}
              className="flex items-center gap-2.5 text-ink hover:text-accent transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-indigo-500 rounded-lg"
            >
              <div className="flex h-9 w-9 shrink-0 items-center justify-center rounded-xl bg-accent text-white shadow-sm">
                <SrsBrandMark />
              </div>
              <div className="leading-tight">
                <div className="font-semibold tracking-tight text-sm text-ink">
                  {t.common.appName}
                </div>
                <div className="text-xs text-ink-muted hidden sm:block">
                  {t.common.appSubtitle}
                </div>
              </div>
            </Link>

            {projectId && (
              <div className="hidden lg:flex items-center gap-2 text-[13px] text-ink-muted pl-3 border-l border-border-subtle min-w-0">
                <Link
                  to="/"
                  onClick={(e) => handleGuardedLinkClick(e, '/')}
                  className="hover:text-accent flex items-center gap-1 font-medium text-ink shrink-0 rounded focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-indigo-500"
                >
                  <FolderKanban className="h-3.5 w-3.5" />
                  <span>{t.nav.projects}</span>
                </Link>
                <span className="text-slate-400" aria-hidden="true">
                  /
                </span>
                <span
                  title={projectName ?? projectId}
                  className="text-ink font-semibold truncate max-w-[240px]"
                >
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
                    ? 'border-warning-border bg-warning-soft text-warning-ink'
                    : 'border-border-subtle bg-canvas text-ink-muted'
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
                  className="h-1.5 w-14 overflow-hidden rounded-full bg-surface-subtle"
                  role="progressbar"
                  aria-label={t.nav.quotaLabel}
                  aria-valuenow={quotaPct}
                  aria-valuemin={0}
                  aria-valuemax={100}
                >
                  <div
                    className={`h-full transition-[width] motion-reduce:transition-none ${
                      quotaNearLimit ? 'bg-warning' : 'bg-accent'
                    }`}
                    style={{ width: `${quotaPct}%` }}
                  />
                </div>
                <span className="font-mono text-xs font-semibold text-ink tabular-nums">
                  {usage.remainingTokens.toLocaleString()}
                </span>
                <span className="text-ink-muted">{t.nav.quotaRemainingUnit}</span>
              </div>
            )}

            <button
              type="button"
              aria-label={t.common.switchLanguageLabel}
              onClick={() => setLocale(locale === 'vi' ? 'en' : 'vi')}
              className="inline-flex min-h-9 items-center gap-1.5 rounded-lg border border-border-subtle bg-surface px-2.5 py-1.5 text-xs font-semibold text-ink hover:border-indigo-300 hover:bg-canvas focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-indigo-500 transition-colors"
            >
              <Globe className="h-3.5 w-3.5 text-accent" />
              <span>{locale.toUpperCase()}</span>
            </button>

            {offline && !user ? (
              <div
                role="alert"
                className="inline-flex min-h-9 items-center gap-1.5 rounded-lg border border-danger-border bg-danger-soft px-2.5 py-1 text-xs font-semibold text-danger-ink"
              >
                <WifiOff className="h-3.5 w-3.5 text-danger-ink shrink-0" aria-hidden="true" />
                <span>{t.common.apiOffline}</span>
                <button
                  type="button"
                  disabled={authLoading}
                  onClick={() => void retryConnection()}
                  className="ml-1 inline-flex min-h-10 sm:min-h-7 items-center gap-1 rounded-md border border-danger-border bg-surface px-2.5 py-1 text-xs font-semibold text-danger-ink hover:bg-danger-soft focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-danger disabled:opacity-50"
                >
                  <RotateCw className={`h-3 w-3 ${authLoading ? 'animate-spin motion-reduce:animate-none' : ''}`} />
                  <span>{authLoading ? t.common.reconnecting : t.common.retry}</span>
                </button>
              </div>
            ) : (
              <div className="relative" ref={popoverRef}>
                <button
                  ref={loginTriggerRef}
                  type="button"
                  aria-expanded={showLoginPopover}
                  aria-haspopup="dialog"
                  onClick={() => {
                    setAuthError(null);
                    setShowLoginPopover((s) => !s);
                  }}
                  className="inline-flex min-h-9 items-center gap-1.5 rounded-lg border border-border-subtle bg-surface px-2.5 py-1.5 text-xs text-ink hover:border-indigo-300 hover:bg-canvas focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-indigo-500 transition-colors"
                >
                  <UserCheck
                    className={`h-3.5 w-3.5 ${user ? 'text-success' : 'text-ink-muted'}`}
                    aria-hidden="true"
                  />
                  <span
                    title={user?.email ?? undefined}
                    className="max-w-[130px] truncate font-medium"
                  >
                    {user?.email ?? (authLoading ? t.common.loading : t.nav.signIn)}
                  </span>
                </button>

                {showLoginPopover && (
                  <form
                    ref={loginDialogRef}
                    tabIndex={-1}
                    onSubmit={handleQuickSignIn}
                    role="dialog"
                    aria-modal="false"
                    aria-label={t.nav.switchUser}
                    className="absolute right-0 mt-2 w-72 max-w-[calc(100vw-2rem)] rounded-xl border border-border-subtle bg-surface p-3.5 shadow-xl z-50 space-y-2.5 focus:outline-none"
                  >
                    <label
                      htmlFor="dev-signin-email"
                      className="block text-[13px] font-semibold text-ink"
                    >
                      {t.nav.switchUser}
                    </label>
                    <input
                      id="dev-signin-email"
                      type="email"
                      value={devEmail}
                      onChange={(e) => setDevEmail(e.target.value)}
                      placeholder={t.nav.devEmailPlaceholder}
                      className="w-full rounded-lg border border-border-control bg-canvas px-3 py-2 text-[13px] text-ink placeholder:text-ink-muted focus:border-indigo-500 focus:bg-surface focus:outline-none focus:ring-2 focus:ring-indigo-500/20"
                    />
                    {authError && (
                      <div className="text-xs text-danger-ink space-y-0.5" role="alert">
                        <div className="font-semibold">{authError.title}</div>
                        {authError.hint && <div className="text-danger-ink">{authError.hint}</div>}
                      </div>
                    )}
                    <div className="flex justify-end gap-2">
                    <button
                      type="button"
                      onClick={() => {
                        setShowLoginPopover(false);
                        loginTriggerRef.current?.focus();
                      }}
                      className="min-h-9 rounded-lg px-3 py-1.5 text-xs font-medium text-ink-muted hover:bg-surface-subtle focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent"
                    >
                      {t.common.cancel}
                    </button>
                      <button
                        type="submit"
                        disabled={signingIn}
                        className="min-h-9 rounded-lg bg-accent px-3.5 py-1.5 text-xs font-semibold text-white hover:bg-accent-hover focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-indigo-500 disabled:opacity-50"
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
        </div>

        {/* Compact Mobile Context Strip (scrolls away on < lg to reclaim viewport height) */}
        {(projectId || usage) && (
          <div className="lg:hidden border-t border-border-subtle bg-surface px-4 py-1.5 text-xs text-ink-muted flex items-center justify-between gap-2">
            {projectId ? (
              <div className="flex items-center gap-1.5 min-w-0">
                <Link
                  to="/"
                  onClick={(e) => handleGuardedLinkClick(e, '/')}
                  className="inline-flex min-h-10 sm:min-h-7 items-center py-0.5 font-medium text-accent-ink shrink-0 hover:underline"
                >
                  {t.nav.projects}
                </Link>
                <span className="text-slate-400" aria-hidden="true">
                  /
                </span>
                <span className="font-semibold text-ink truncate">
                  {projectName ?? projectId}
                </span>
              </div>
            ) : (
              <span />
            )}
            {usage && (
              <span className="md:hidden shrink-0 font-mono text-xs tabular-nums text-ink-muted">
                {quotaNearLimit ? '⚠ ' : ''}
                {t.nav.quotaLabel}:{' '}
                <strong className="text-ink">{usage.remainingTokens.toLocaleString()}</strong>{' '}
                {t.nav.quotaRemainingUnit}
              </span>
            )}
          </div>
        )}

        {/* Guided 3-Step Workflow Stepper */}
        {projectId && (
          <nav
            aria-label={t.workflow.threeStepFlowLabel}
            className="border-t border-border-subtle bg-canvas/90"
          >
            <div className="mx-auto flex max-w-7xl items-center gap-1.5 overflow-x-auto px-4 py-2 sm:px-6">
              {steps.map((step, idx) => {
                const Icon = step.icon;
                return (
                  <React.Fragment key={step.to}>
                    <Link
                      ref={step.active ? activeStepRef : undefined}
                      to={step.to}
                      onClick={(e) => handleGuardedLinkClick(e, step.to)}
                      aria-current={step.active ? 'step' : undefined}
                      className={`inline-flex min-h-10 lg:min-h-9 items-center gap-1.5 sm:gap-2 rounded-lg px-2.5 sm:px-3 py-1.5 text-xs font-semibold whitespace-nowrap transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-indigo-500 ${
                        step.active
                          ? 'bg-accent text-white shadow-sm'
                          : 'border border-border-subtle bg-surface text-ink hover:border-indigo-300 hover:text-accent-ink'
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

      <main
        id="main-content"
        tabIndex={-1}
        className="mx-auto w-full max-w-7xl flex-1 px-4 py-6 sm:px-6 focus:outline-none"
      >
        {children}
      </main>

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
