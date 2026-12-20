import { useEffect, useRef, useState } from 'react';
import { Link, useNavigate, useParams } from 'react-router-dom';
import { ArrowLeft, RotateCw, ShieldAlert } from 'lucide-react';
import { api, formatApiError } from '../api/client';
import { AppShell } from '../components/AppShell';
import { WorkspaceSkeleton } from '../components/Skeleton';
import { useI18n } from '../i18n/I18nProvider';

/**
 * Lightweight deep-link redirector for standalone `/diagrams/:diagramId` URLs.
 * Resolves the owning project from the architecture model and redirects into
 * the unified Focus Studio on `ArchitecturePage`.
 */
export function DiagramEditorPage() {
  const { diagramId } = useParams<{ diagramId: string }>();
  const navigate = useNavigate();
  const { locale, t } = useI18n();
  const localeRef = useRef(locale);
  localeRef.current = locale;
  const noDataLabelRef = useRef(t.common.noData);
  noDataLabelRef.current = t.common.noData;

  const [error, setError] = useState<{ title: string; hint?: string } | null>(null);
  const [attempt, setAttempt] = useState(0);

  useEffect(() => {
    let active = true;
    setError(null);

    const resolveAndRedirect = async () => {
      if (!diagramId) {
        if (active) setError({ title: noDataLabelRef.current });
        return;
      }
      try {
        const detail = await api.diagrams.get(diagramId, 'json');
        const model = detail.modelId ? await api.models.get(detail.modelId) : null;
        const resolvedProjectId =
          (model as { project_id?: string; projectId?: string } | null)?.project_id ??
          (model as { projectId?: string } | null)?.projectId;

        if (!active) return;
        if (!resolvedProjectId) {
          setError({ title: `${noDataLabelRef.current} (${diagramId})` });
          return;
        }
        navigate(`/projects/${resolvedProjectId}/diagrams/${diagramId}`, { replace: true });
      } catch (err) {
        if (active) {
          setError(formatApiError(err, localeRef.current));
        }
      }
    };

    void resolveAndRedirect();
    return () => {
      active = false;
    };
  }, [diagramId, navigate, attempt]);

  return (
    <AppShell>
      {error ? (
        <div className="space-y-4">
          <h1 className="text-2xl font-bold tracking-tight text-ink">
            {t.workflow.step3Title}
          </h1>
          <div
            role="alert"
            className="flex flex-wrap items-start justify-between gap-3 rounded-xl border border-danger-border bg-danger-soft p-4 text-sm text-danger-ink"
          >
            <div className="flex items-start gap-2.5 min-w-0">
              <ShieldAlert className="mt-0.5 h-4 w-4 shrink-0 text-danger" />
              <div>
                <div className="font-semibold">
                  {error.title}
                  {diagramId ? ` — ${diagramId}` : ''}
                </div>
                {error.hint && <div className="mt-1 text-[13px] text-danger-ink">{error.hint}</div>}
              </div>
            </div>
            <button
              type="button"
              onClick={() => setAttempt((a) => a + 1)}
              className="inline-flex min-h-9 items-center gap-1.5 rounded-lg border border-danger-border bg-surface px-3 py-1.5 text-xs font-semibold text-danger-ink hover:bg-rose-100 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-rose-500"
            >
              <RotateCw className="h-3.5 w-3.5" />
              {t.common.retry}
            </button>
          </div>
          <Link
            to="/projects"
            className="inline-flex min-h-9 items-center gap-1.5 rounded-xl border border-border-control bg-surface px-4 py-2 text-xs font-semibold text-ink hover:bg-canvas focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-indigo-500"
          >
            <ArrowLeft className="h-3.5 w-3.5" />
            <span>{t.common.back}</span>
          </Link>
        </div>
      ) : (
        <WorkspaceSkeleton />
      )}
    </AppShell>
  );
}
