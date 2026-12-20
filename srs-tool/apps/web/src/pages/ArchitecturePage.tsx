import { Suspense, lazy, useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { Link, useParams } from 'react-router-dom';
import {
  AlertTriangle,
  ArrowLeft,
  ArrowRight,
  Bot,
  Boxes,
  CheckCircle2,
  Code2,
  Cpu,
  Database,
  Download,
  Layers,
  Lock,
  LockOpen,
  PackageCheck,
  RefreshCw,
  RotateCcw,
  ShieldAlert,
  Sparkles,
  User,
} from 'lucide-react';
import type { ArchitectureModel } from '@srs-tool/schemas';
import {
  ApiError,
  api,
  formatApiError,
  type DiagramDetail,
  type DiagramViewType,
  type ExportRecord,
  type ProjectRecord,
  type RequirementRecord,
  type TechRecommendationRecord,
} from '../api/client';
import { AgentPatchSidebar } from '../components/AgentPatchSidebar';
import { AppShell } from '../components/AppShell';
import { ConfirmDialog } from '../components/ConfirmDialog';
import { DiagramCanvas } from '../components/DiagramCanvas';
import { HelpPopover } from '../components/HelpPopover';
import { DiagramCanvasSkeleton, WorkspaceSkeleton } from '../components/Skeleton';
import { useUnsavedChangesGuard } from '../hooks/useUnsavedChangesGuard';
import { useI18n } from '../i18n/I18nProvider';

const CodeMirrorPuml = lazy(() =>
  import('../components/CodeMirrorPuml').then((m) => ({ default: m.CodeMirrorPuml })),
);

const C4_VIEWS: DiagramViewType[] = ['context', 'container', 'component', 'deployment'];
const BEHAVIOR_VIEWS: DiagramViewType[] = ['sequence', 'dataflow', 'er'];
const ALL_VIEWS_ORDER: DiagramViewType[] = [...C4_VIEWS, ...BEHAVIOR_VIEWS];
const ALL_DIAGRAM_VIEWS = new Set<DiagramViewType>(ALL_VIEWS_ORDER);

interface GateSummary {
  baselineLocked: boolean;
  coveragePct: number;
  coverageGaps: number;
  pendingQuestions: number;
  unconfirmedInferred: number;
  reqCount: number;
  approvedReqCount: number;
}

const TECH_DISPLAY_NAMES: Record<string, string> = {
  'kotlin-swift-native': 'Kotlin / Swift Native',
  'react-native': 'React Native',
  'azure-blob': 'Azure Blob',
  gcs: 'Google Cloud Storage',
  'pg-boss': 'pg-boss',
  nestjs: 'NestJS',
  nextjs: 'Next.js',
  vue: 'Vue',
  react: 'React',
  svelte: 'Svelte',
  fastapi: 'FastAPI',
  go: 'Go',
  prisma: 'Prisma',
  drizzle: 'Drizzle',
  typeorm: 'TypeORM',
  rabbitmq: 'RabbitMQ',
  kafka: 'Kafka',
  emqx: 'EMQX',
  mosquitto: 'Mosquitto',
  bullmq: 'BullMQ',
  vite: 'Vite',
  webpack: 'Webpack',
  turbopack: 'Turbopack',
  postgresql: 'PostgreSQL',
  mysql: 'MySQL',
  cockroachdb: 'CockroachDB',
  timescaledb: 'TimescaleDB',
  influxdb: 'InfluxDB',
  graphql: 'GraphQL',
  mongodb: 'MongoDB',
  hivemq: 'HiveMQ',
  oauth2: 'OAuth 2.0',
  jwt: 'JWT',
  r2: 'Cloudflare R2',
  redis: 'Redis',
  s3: 'AWS S3',
  minio: 'MinIO',
};

function formatTechAlternative(slug: string): string {
  const key = slug.trim().toLowerCase();
  if (TECH_DISPLAY_NAMES[key]) return TECH_DISPLAY_NAMES[key];
  return slug
    .split('-')
    .filter(Boolean)
    .map((part) => (part.length <= 2 ? part.toUpperCase() : part[0]!.toUpperCase() + part.slice(1)))
    .join(' ');
}

function extractErrorLine(errMsg?: string): number | null {
  if (!errMsg) return null;
  const match = errMsg.match(/line\s+(\d+)/i) || errMsg.match(/dòng\s+(\d+)/i);
  if (match && match[1]) {
    const n = Number(match[1]);
    return Number.isFinite(n) && n > 0 ? n : null;
  }
  return null;
}

export function ArchitecturePage() {
  const { id: projectId, diagramId } = useParams<{ id: string; diagramId?: string }>();
  const { locale, t } = useI18n();
  const localeRef = useRef(locale);
  localeRef.current = locale;

  const [project, setProject] = useState<ProjectRecord | null>(null);
  const [model, setModel] = useState<ArchitectureModel | null>(null);
  const [stack, setStack] = useState<TechRecommendationRecord[]>([]);
  const [reqLookup, setReqLookup] = useState<Map<string, RequirementRecord>>(new Map());
  const [gateSummary, setGateSummary] = useState<GateSummary | null>(null);

  const [workspaceTab, setWorkspaceTab] = useState<'diagrams' | 'stack'>('diagrams');
  const [activeView, setActiveView] = useState<DiagramViewType>('container');
  const [diagram, setDiagram] = useState<DiagramDetail | null>(null);
  const [pumlCode, setPumlCode] = useState('');
  const [savedPuml, setSavedPuml] = useState('');
  const [lastValidSvg, setLastValidSvg] = useState('');
  const [syntaxError, setSyntaxError] = useState<string | null>(null);
  const [showCodeEditor, setShowCodeEditor] = useState(() => Boolean(diagramId));
  const [showAiSidebar, setShowAiSidebar] = useState(() => !diagramId);
  const [focusMode, setFocusMode] = useState(false);
  const [zoom, setZoom] = useState(1);

  const [latestExport, setLatestExport] = useState<ExportRecord | null>(null);
  const [exporting, setExporting] = useState(false);

  const [loading, setLoading] = useState(true);
  const [loadingView, setLoadingView] = useState(false);
  const [busy, setBusy] = useState(false);
  const [switchingLayer, setSwitchingLayer] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [partialFailed, setPartialFailed] = useState(false);
  const [error, setError] = useState<{ title: string; hint?: string } | null>(null);

  const [showResetConfirm, setShowResetConfirm] = useState(false);
  const [showSynthesizeConfirm, setShowSynthesizeConfirm] = useState(false);
  const [showDetachConfirm, setShowDetachConfirm] = useState(false);
  const [pendingViewSwitch, setPendingViewSwitch] = useState<DiagramViewType | null>(null);
  const [pendingTechSwap, setPendingTechSwap] = useState<{
    layer: string;
    current: string;
    next: string;
  } | null>(null);
  const diagramsTabRef = useRef<HTMLButtonElement | null>(null);
  const stackTabRef = useRef<HTMLButtonElement | null>(null);
  const viewTabRefs = useRef<Partial<Record<DiagramViewType, HTMLButtonElement | null>>>({});

  const isPumlDirty = pumlCode !== savedPuml;
  useUnsavedChangesGuard(isPumlDirty);

  const loadViewDiagram = useCallback(async (modelId: string, view: DiagramViewType) => {
    setLoadingView(true);
    try {
      const detail = await api.diagrams.getByView(modelId, view, 'json');
      const nextPuml = detail.puml ?? detail.content ?? '';
      setDiagram(detail);
      setPumlCode(nextPuml);
      setSavedPuml(nextPuml);
      if (detail.svg && !detail.error) {
        setLastValidSvg(detail.svg);
        setSyntaxError(null);
      } else if (detail.error) {
        setSyntaxError(detail.error);
      }
    } catch (err) {
      setError(formatApiError(err, localeRef.current));
    } finally {
      setLoadingView(false);
    }
  }, []);

  const fetchArchitectureOrNull = useCallback(async (projId: string) => {
    try {
      return await api.projects.getArchitecture(projId);
    } catch (err) {
      if (err instanceof ApiError && err.status === 404) {
        return null;
      }
      throw err;
    }
  }, []);

  useEffect(() => {
    if (diagramId) {
      setShowCodeEditor(true);
      setShowAiSidebar(false);
      setWorkspaceTab('diagrams');
    }
  }, [diagramId]);

  const loadData = useCallback(async () => {
    if (!projectId) return;
    setLoading(true);
    let partialFailed = false;
    try {
      const targetDiagPromise =
        diagramId && diagramId !== 'default'
          ? api.diagrams.get(diagramId, 'json').catch(() => null)
          : Promise.resolve<DiagramDetail | null>(null);

      const [proj, arch, recs, exps, targetDiag, cov, reqRows, questionRows] = await Promise.all([
        api.projects.get(projectId),
        fetchArchitectureOrNull(projectId),
        api.projects.getStack(projectId).catch(() => {
          partialFailed = true;
          return null;
        }),
        api.projects.listExports(projectId).catch(() => {
          partialFailed = true;
          return null;
        }),
        targetDiagPromise,
        api.projects.getCoverage(projectId).catch(() => null),
        api.requirements.list(projectId, {}).catch(() => [] as RequirementRecord[]),
        api.requirements.listQuestions(projectId).catch(() => []),
      ]);
      setProject(proj);

      const lookup = new Map<string, RequirementRecord>();
      for (const r of reqRows) {
        lookup.set(r.id, r);
        lookup.set(r.code, r);
      }
      setReqLookup(lookup);

      const baselineLocked = Boolean(
        (proj.constraints as Record<string, unknown> | undefined)?.baseline_locked,
      );
      const coverageGaps = (cov?.unmapped ?? 0) + (cov?.unresolved ?? 0);
      const pendingQuestions = questionRows.filter((q) => q.status === 'pending').length;
      const unconfirmedInferred = reqRows.filter(
        (r) => r.origin === 'inferred' && r.status !== 'approved' && r.status !== 'baseline',
      ).length;
      const approvedReqCount = reqRows.filter(
        (r) => r.status === 'approved' || r.status === 'baseline',
      ).length;
      setGateSummary({
        baselineLocked,
        coveragePct: Math.round(cov?.coverage_pct ?? 100),
        coverageGaps,
        pendingQuestions,
        unconfirmedInferred,
        reqCount: reqRows.length,
        approvedReqCount,
      });

      if (targetDiag && ALL_DIAGRAM_VIEWS.has(targetDiag.type as DiagramViewType)) {
        setActiveView(targetDiag.type as DiagramViewType);
      }

      if (exps) {
        const readyExport = exps.find((e) => e.status === 'ready' && e.download_url);
        if (readyExport) setLatestExport(readyExport);
      }

      if (arch) {
        setModel(arch);
        if (recs) setStack(recs);
      } else if (baselineLocked) {
        const synthesized = await api.projects.synthesizeArchitecture(projectId);
        setModel(synthesized);
        const freshStack = await api.projects.getStack(projectId).catch(() => {
          partialFailed = true;
          return null;
        });
        if (freshStack) setStack(freshStack);
      } else {
        // Respect Step 2 Baseline Gate: do not auto-synthesize when baseline is unlocked
        setModel(null);
        setStack([]);
        partialFailed = false;
      }

      setPartialFailed(partialFailed);
      setError(null);
    } catch (err) {
      setError(formatApiError(err, localeRef.current));
    } finally {
      setLoading(false);
    }
  }, [projectId, diagramId, fetchArchitectureOrNull]);

  useEffect(() => {
    void loadData();
  }, [loadData]);

  useEffect(() => {
    if (model?.id) {
      void loadViewDiagram(model.id, activeView);
    }
  }, [model?.id, activeView, loadViewDiagram]);

  const refreshAfterMutation = useCallback(async () => {
    if (!projectId) return;
    let stackFailed = false;
    try {
      const [arch, recs] = await Promise.all([
        api.projects.getArchitecture(projectId),
        api.projects.getStack(projectId).catch(() => {
          stackFailed = true;
          return null;
        }),
      ]);
      setModel(arch);
      if (recs) setStack(recs);
      setPartialFailed(stackFailed);
      await loadViewDiagram(arch.id, activeView);
    } catch (err) {
      setError(formatApiError(err, localeRef.current));
    }
  }, [projectId, activeView, loadViewDiagram]);

  const handleConfirmAndSynthesizeFromGate = async () => {
    if (!projectId || busy) return;
    setBusy(true);
    setError(null);
    setNotice(null);
    try {
      await api.projects.confirmRequirements(projectId);
      await loadData();
      setNotice(t.workflow.confirmSuccess);
    } catch (err) {
      setError(formatApiError(err, localeRef.current));
    } finally {
      setBusy(false);
    }
  };

  const handleSynthesize = async () => {
    if (!projectId) return;
    setBusy(true);
    setError(null);
    setNotice(null);
    let stackFailed = false;
    try {
      const synthesized = await api.projects.synthesizeArchitecture(projectId);
      setModel(synthesized);
      const nextStack = await api.projects.getStack(projectId).catch(() => {
        stackFailed = true;
        return null;
      });
      if (nextStack) setStack(nextStack);
      setPartialFailed(stackFailed);
      await loadViewDiagram(synthesized.id, activeView);
      setNotice(t.workflow.confirmSuccess);
      setShowSynthesizeConfirm(false);
    } catch (err) {
      setError(formatApiError(err, localeRef.current));
      setShowSynthesizeConfirm(false);
    } finally {
      setBusy(false);
    }
  };

  const handleSwapTechChoice = async (layer: string, nextChoice: string) => {
    if (!model) return;
    setSwitchingLayer(layer);
    setError(null);
    setNotice(null);
    const existing = stack.find((s) => s.layer === layer);
    const layerLabel = (t.architecture.layerLabels as Record<string, string>)[layer] ?? layer;
    const swapRationale =
      localeRef.current === 'vi'
        ? `Chọn ${nextChoice} cho tầng ${layerLabel} trong Studio Thiết kế.`
        : `Selected ${nextChoice} for ${layerLabel} in Design Studio.`;
    try {
      await api.models.applyPatch(model.id, {
        expected_version: model.version,
        operations: [
          {
            op: 'add_tech_choice',
            tech_choice: {
              layer,
              choice: nextChoice,
              alternatives: (existing?.alternatives ?? []).filter((a) => a !== nextChoice),
              rationale: swapRationale,
              requirement_ids: existing?.requirementIds ?? existing?.requirement_ids ?? [],
            },
          },
        ],
      });
      await refreshAfterMutation();
      setNotice(`${layerLabel} → ${nextChoice}`);
    } catch (err) {
      setError(formatApiError(err, locale));
    } finally {
      setSwitchingLayer(null);
    }
  };

  const executeSaveAndRenderPuml = useCallback(async () => {
    if (!diagram || busy) return;
    setBusy(true);
    setError(null);
    setNotice(null);
    try {
      const updated = await api.diagrams.updatePuml(diagram.id, pumlCode);
      setDiagram(updated);
      setSavedPuml(pumlCode);
      setShowDetachConfirm(false);
      if (updated.syntax_error) {
        setSyntaxError(updated.syntax_error);
      } else {
        setSyntaxError(null);
        if (updated.svg) setLastValidSvg(updated.svg);
        setNotice(t.diagramEditor.savedDiagramNotice);
      }
    } catch (err) {
      setError(formatApiError(err, localeRef.current));
      setShowDetachConfirm(false);
    } finally {
      setBusy(false);
    }
  }, [diagram, busy, pumlCode, t.diagramEditor.savedDiagramNotice]);

  const requestSaveAndRenderPuml = useCallback(() => {
    if (!diagram || busy) return;
    if (diagram.mode !== 'detached') {
      setShowDetachConfirm(true);
      return;
    }
    void executeSaveAndRenderPuml();
  }, [diagram, busy, executeSaveAndRenderPuml]);

  const confirmResetToModel = async () => {
    if (!diagram) return;
    setBusy(true);
    setError(null);
    setNotice(null);
    try {
      const resetDiag = await api.diagrams.reset(diagram.id);
      const nextPuml = resetDiag.puml ?? '';
      setDiagram(resetDiag);
      setPumlCode(nextPuml);
      setSavedPuml(nextPuml);
      setSyntaxError(resetDiag.error ?? null);
      if (resetDiag.svg && !resetDiag.error) {
        setLastValidSvg(resetDiag.svg);
      }
      setShowResetConfirm(false);
    } catch (err) {
      setError(formatApiError(err, locale));
      setShowResetConfirm(false);
    } finally {
      setBusy(false);
    }
  };

  const handleExportZip = async () => {
    if (!projectId) return;
    setExporting(true);
    setError(null);
    try {
      const exp = await api.projects.createExport(projectId, [
        'zip',
        'markdown',
        'csv',
        'puml',
        'svg',
      ]);
      setLatestExport(exp);
      setNotice(t.workflow.exportManifestNote);
    } catch (err) {
      setError(formatApiError(err, locale));
    } finally {
      setExporting(false);
    }
  };

  const requestViewChange = (nextView: DiagramViewType) => {
    if (nextView === activeView) return;
    if (isPumlDirty) {
      setPendingViewSwitch(nextView);
      return;
    }
    setActiveView(nextView);
  };

  const elementIcon = (kind: string) => {
    if (kind === 'datastore') return <Database className="h-4 w-4 text-emerald-600" />;
    if (kind === 'person') return <User className="h-4 w-4 text-sky-600" />;
    if (kind === 'device') return <Cpu className="h-4 w-4 text-amber-600" />;
    return <Boxes className="h-4 w-4 text-accent" />;
  };

  const elementMap = useMemo(() => {
    const map = new Map<string, string>();
    for (const el of model?.elements ?? []) {
      map.set(el.id, el.name);
    }
    return map;
  }, [model]);

  const errorLine = extractErrorLine(syntaxError ?? undefined);
  const isDetached = diagram?.mode === 'detached';
  const gateAllClear = Boolean(
    gateSummary &&
      gateSummary.reqCount > 0 &&
      gateSummary.coverageGaps === 0 &&
      gateSummary.pendingQuestions === 0 &&
      gateSummary.unconfirmedInferred === 0,
  );

  const handleViewTabKeyDown = (
    e: React.KeyboardEvent<HTMLButtonElement>,
    view: DiagramViewType,
  ) => {
    const idx = ALL_VIEWS_ORDER.indexOf(view);
    if (idx === -1) return;
    let nextIdx: number | null = null;
    if (e.key === 'ArrowRight') nextIdx = (idx + 1) % ALL_VIEWS_ORDER.length;
    else if (e.key === 'ArrowLeft')
      nextIdx = (idx - 1 + ALL_VIEWS_ORDER.length) % ALL_VIEWS_ORDER.length;
    else if (e.key === 'Home') nextIdx = 0;
    else if (e.key === 'End') nextIdx = ALL_VIEWS_ORDER.length - 1;
    if (nextIdx === null) return;
    e.preventDefault();
    const nextView = ALL_VIEWS_ORDER[nextIdx]!;
    requestViewChange(nextView);
    if (!isPumlDirty) {
      viewTabRefs.current[nextView]?.focus();
    }
  };

  useEffect(() => {
    if (workspaceTab !== 'diagrams' || !model) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.metaKey || e.ctrlKey || e.altKey) return;
      const target = e.target as HTMLElement | null;
      const tag = target?.tagName;
      if (
        tag === 'INPUT' ||
        tag === 'TEXTAREA' ||
        tag === 'SELECT' ||
        target?.isContentEditable ||
        target?.closest('.cm-editor')
      ) {
        return;
      }
      if (
        showResetConfirm ||
        showSynthesizeConfirm ||
        showDetachConfirm ||
        pendingViewSwitch !== null ||
        pendingTechSwap !== null
      ) {
        return;
      }
      const num = Number(e.key);
      if (num >= 1 && num <= ALL_VIEWS_ORDER.length) {
        e.preventDefault();
        const nextView = ALL_VIEWS_ORDER[num - 1]!;
        if (nextView !== activeView) {
          if (isPumlDirty) setPendingViewSwitch(nextView);
          else setActiveView(nextView);
        }
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [
    workspaceTab,
    model,
    activeView,
    isPumlDirty,
    showResetConfirm,
    showSynthesizeConfirm,
    showDetachConfirm,
    pendingViewSwitch,
    pendingTechSwap,
  ]);

  const renderViewButton = (view: DiagramViewType) => (
    <button
      key={view}
      ref={(el) => {
        viewTabRefs.current[view] = el;
      }}
      id={`diagram-tab-${view}`}
      type="button"
      aria-pressed={activeView === view}
      onClick={() => requestViewChange(view)}
      onKeyDown={(e) => handleViewTabKeyDown(e, view)}
      className={`min-h-10 sm:min-h-8 shrink-0 whitespace-nowrap rounded-lg px-3 py-1.5 text-xs font-semibold transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent ${
        activeView === view
          ? 'bg-accent text-white shadow-xs'
          : 'border border-border-subtle bg-surface-subtle/60 text-ink hover:border-accent-border hover:bg-surface'
      }`}
    >
      {t.workflow.diagramTypes[view]}
    </button>
  );

  if (loading && !project) {
    return (
      <AppShell>
        <WorkspaceSkeleton />
      </AppShell>
    );
  }

  return (
    <AppShell projectName={project?.name} hasUnsavedChanges={isPumlDirty}>
      <div className="space-y-4">
        {/* Compact Step 3 Header (hidden in Focus Studio mode to maximize canvas) */}
        {!focusMode && (
        <div className="flex flex-wrap items-center justify-between gap-3 rounded-2xl border border-border-subtle bg-surface px-4 py-3.5 shadow-xs">
          <div className="flex flex-wrap items-center gap-2.5 min-w-0">
            <h1 className="text-2xl font-bold tracking-tight text-ink">{t.workflow.step3Title}</h1>
            {model && (
              <span className="rounded-full border border-accent-border bg-accent-soft px-2.5 py-0.5 font-mono text-xs font-semibold text-accent-ink tabular-nums">
                {t.architecture.modelVersion} v{model.version}
              </span>
            )}
          </div>

          <div className="flex flex-wrap items-center gap-2">
            {model && workspaceTab === 'diagrams' && (
              <button
                type="button"
                aria-pressed={focusMode}
                onClick={() => {
                  setFocusMode(true);
                  setShowAiSidebar(false);
                }}
                className="inline-flex min-h-10 sm:min-h-9 items-center gap-1.5 rounded-xl border border-border-subtle bg-surface px-3 py-1.5 text-xs font-semibold text-ink hover:bg-surface-subtle focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent"
              >
                <Layers className="h-3.5 w-3.5 text-accent" />
                {t.workflow.focusModeBtn}
              </button>
            )}
            {model && (
              <button
                type="button"
                aria-pressed={showAiSidebar}
                onClick={() =>
                  setShowAiSidebar((prev) => {
                    const next = !prev;
                    if (next && typeof window !== 'undefined' && window.innerWidth < 1280) {
                      setShowCodeEditor(false);
                    }
                    return next;
                  })
                }
                className={`inline-flex min-h-10 sm:min-h-9 items-center gap-1.5 rounded-xl border px-3 py-1.5 text-xs font-semibold focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent ${
                  showAiSidebar
                    ? 'border-accent-border bg-accent-soft text-accent-ink'
                    : 'border-border-control bg-surface text-ink hover:bg-surface-subtle'
                }`}
              >
                <Bot className="h-3.5 w-3.5" />
                {showAiSidebar ? t.architecture.hideAiAssistant : t.architecture.toggleAiAssistant}
              </button>
            )}

            <button
              type="button"
              disabled={busy || loading || !model}
              onClick={() => setShowSynthesizeConfirm(true)}
              className="inline-flex min-h-9 items-center gap-1.5 rounded-xl border border-border-control bg-surface px-3 py-2 text-xs font-medium text-ink hover:bg-canvas focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-indigo-500 disabled:opacity-50"
            >
              <RefreshCw className={`h-3.5 w-3.5 ${busy ? 'animate-spin motion-reduce:animate-none' : ''}`} />
              {busy ? t.architecture.synthesizing : t.architecture.synthesizeBtn}
            </button>

            <button
              type="button"
              disabled={exporting || loading || !model}
              onClick={handleExportZip}
              className={`inline-flex min-h-9 items-center gap-1.5 rounded-xl px-3.5 py-2 text-xs font-semibold focus-visible:outline-none disabled:opacity-50 ${
                gateSummary && !gateSummary.baselineLocked
                  ? 'border border-warning-border bg-warning-soft text-warning-ink hover:bg-amber-100 focus-visible:ring-2 focus-visible:ring-amber-600'
                  : 'bg-success text-white shadow-xs hover:bg-emerald-800 focus-visible:ring-2 focus-visible:ring-emerald-600'
              }`}
            >
              <Download className="h-3.5 w-3.5" />
              {exporting
                ? t.projectDetail.generatingExport
                : gateSummary && !gateSummary.baselineLocked
                  ? t.architecture.exportDraftBtn
                  : t.workflow.exportBundleBtn}
            </button>
          </div>
        </div>
        )}

        {focusMode && (
          <div className="flex items-center justify-between gap-2 rounded-xl border border-accent-border bg-accent-soft px-3.5 py-2 text-xs">
            <h1 className="font-bold text-ink truncate">{t.workflow.step3Title}</h1>
            <button
              type="button"
              onClick={() => setFocusMode(false)}
              className="inline-flex min-h-9 sm:min-h-8 shrink-0 items-center gap-1.5 rounded-lg bg-accent px-3 py-1 text-xs font-semibold text-white hover:bg-accent-hover focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent"
            >
              {t.workflow.exitFocusModeBtn}
            </button>
          </div>
        )}

        {latestExport?.status === 'ready' && latestExport.download_url && (
          <div
            role="region"
            aria-label={t.architecture.exportReadyTitle}
            className="flex flex-wrap items-center justify-between gap-4 rounded-2xl border border-success-border bg-success-soft/80 px-5 py-4 shadow-xs"
          >
            <div className="flex items-start gap-3 min-w-0">
              <div className="flex h-9 w-9 shrink-0 items-center justify-center rounded-xl bg-emerald-100 text-success-ink">
                <PackageCheck className="h-5 w-5" />
              </div>
              <div className="min-w-0 space-y-1">
                <div className="flex flex-wrap items-center gap-2">
                  <span className="text-sm font-bold text-emerald-950">
                    {t.architecture.exportReadyTitle}
                  </span>
                  <span className="rounded-full border border-emerald-300 bg-surface px-2 py-0.5 text-xs font-semibold text-success-ink">
                    {t.projectDetail.ready}
                  </span>
                  {model && (
                    <span className="rounded bg-surface border border-success-border px-1.5 py-0.5 font-mono text-xs text-success-ink tabular-nums">
                      v{model.version}
                    </span>
                  )}
                </div>
                <p className="text-[13px] text-emerald-900">{t.workflow.exportManifestNote}</p>
                <div className="flex flex-wrap items-center gap-x-4 gap-y-1 text-xs text-success-ink">
                  <span>
                    {t.projectDetail.exportFormats}:{' '}
                    <strong className="font-mono uppercase">
                      {(latestExport.formats ?? []).join(' · ')}
                    </strong>
                  </span>
                  {typeof latestExport.size_bytes === 'number' && latestExport.size_bytes > 0 && (
                    <span className="tabular-nums">
                      {t.architecture.exportSizeLabel}:{' '}
                      <strong className="font-mono">
                        {latestExport.size_bytes >= 1024 * 1024
                          ? `${(latestExport.size_bytes / (1024 * 1024)).toFixed(1)} MB`
                          : `${Math.max(1, Math.round(latestExport.size_bytes / 1024))} KB`}
                      </strong>
                    </span>
                  )}
                  {latestExport.expires_at && (
                    <span className="tabular-nums">
                      {t.architecture.exportExpiresLabel}:{' '}
                      <strong>
                        {new Date(latestExport.expires_at).toLocaleString(
                          locale === 'vi' ? 'vi-VN' : 'en-US',
                        )}
                      </strong>
                    </span>
                  )}
                </div>
              </div>
            </div>

            <a
              href={latestExport.download_url}
              download
              className="inline-flex min-h-9 shrink-0 items-center gap-1.5 rounded-xl bg-success px-4 py-2 text-xs font-semibold text-white shadow-xs hover:bg-emerald-800 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-emerald-600"
            >
              <Download className="h-3.5 w-3.5" />
              {t.common.download} (.zip)
            </a>
          </div>
        )}

        {notice && (
          <div
            role="status"
            aria-live="polite"
            className="rounded-xl border border-success-border bg-success-soft px-4 py-2.5 text-[13px] font-medium text-emerald-900"
          >
            {notice}
          </div>
        )}

        {partialFailed && (
          <div
            role="alert"
            className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-warning-border bg-warning-soft px-4 py-2.5 text-[13px] font-medium text-warning-ink"
          >
            <span>{t.architecture.partialLoadWarning}</span>
            <button
              type="button"
              onClick={() => void loadData()}
              className="min-h-8 rounded-lg border border-warning-border bg-surface px-2.5 py-1 text-xs font-semibold text-warning-ink hover:bg-amber-100 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-amber-600"
            >
              {t.common.retry}
            </button>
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
              onClick={() => void loadData()}
              className="inline-flex min-h-9 items-center rounded-lg border border-danger-border bg-surface px-3 py-1 text-xs font-semibold text-danger-ink hover:bg-rose-100 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-rose-500"
            >
              {t.common.retry}
            </button>
          </div>
        )}

        {loading ? (
          <WorkspaceSkeleton />
        ) : !model ? (
          /* Baseline Gate Enforced Card */
          <section className="rounded-2xl border border-warning-border bg-surface p-6 shadow-xs space-y-4">
            <div className="flex items-start gap-3">
              <div className="flex h-10 w-10 shrink-0 items-center justify-center rounded-xl bg-amber-100 text-warning-ink">
                <Lock className="h-5 w-5" />
              </div>
              <div className="space-y-1">
                <h2 className="text-lg font-bold text-ink">
                  {t.architecture.gateBlockedTitle}
                </h2>
                <p className="text-[13px] leading-relaxed text-ink-muted">
                  {t.architecture.gateBlockedDesc}
                </p>
              </div>
            </div>

            {gateSummary && (
              <div className="grid gap-3 sm:grid-cols-3 text-[13px]">
                <div className="rounded-xl border border-border-subtle bg-canvas/70 p-3.5">
                  <div className="text-xs font-medium text-ink-muted">
                    {t.requirements.gateCoverageLabel}
                  </div>
                  <div className="mt-1 font-mono text-base font-bold text-ink tabular-nums">
                    {gateSummary.coveragePct}%{' '}
                    <span className="text-xs font-normal text-ink-muted">
                      ({gateSummary.coverageGaps} {t.architecture.gapsUnit})
                    </span>
                  </div>
                </div>
                <div className="rounded-xl border border-border-subtle bg-canvas/70 p-3.5">
                  <div className="text-xs font-medium text-ink-muted">
                    {t.requirements.gateQuestionsLabel}
                  </div>
                  <div className="mt-1 font-mono text-base font-bold text-ink tabular-nums">
                    {gateSummary.pendingQuestions}
                  </div>
                </div>
                <div className="rounded-xl border border-border-subtle bg-canvas/70 p-3.5">
                  <div className="text-xs font-medium text-ink-muted">
                    {t.requirements.gateInferredLabel}
                  </div>
                  <div className="mt-1 font-mono text-base font-bold text-ink tabular-nums">
                    {gateSummary.unconfirmedInferred}
                  </div>
                </div>
              </div>
            )}

            <div className="flex flex-wrap items-center gap-3 pt-1">
              <Link
                to={`/projects/${projectId}/requirements`}
                className="inline-flex min-h-9 items-center gap-1.5 rounded-xl bg-accent px-4 py-2 text-xs font-semibold text-white hover:bg-accent-hover focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-indigo-500"
              >
                <ArrowLeft className="h-3.5 w-3.5" />
                <span>{t.architecture.gateReturnStep2Btn}</span>
              </Link>

              {gateAllClear && (
                <button
                  type="button"
                  disabled={busy}
                  onClick={handleConfirmAndSynthesizeFromGate}
                  className="inline-flex min-h-9 items-center gap-1.5 rounded-xl bg-success px-4 py-2 text-xs font-semibold text-white hover:bg-emerald-800 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-emerald-600 disabled:opacity-50"
                >
                  <Sparkles className="h-3.5 w-3.5" />
                  <span>
                    {busy ? t.architecture.synthesizing : t.architecture.gateReadySynthesizeBtn}
                  </span>
                </button>
              )}
            </div>
          </section>
        ) : (
          <div className="space-y-4">
            {gateSummary && !gateSummary.baselineLocked && (
              <div
                role="status"
                aria-live="polite"
                className="flex flex-wrap items-center justify-between gap-3 rounded-2xl border border-warning-border bg-warning-soft px-4 py-3 text-[13px] text-amber-950"
              >
                <div className="flex items-start gap-2.5 min-w-0 flex-1">
                  <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0 text-amber-700" aria-hidden="true" />
                  <div className="min-w-0 space-y-0.5">
                    <div className="flex flex-wrap items-center gap-2">
                      <span className="font-semibold text-amber-950">
                        {t.architecture.draftPreviewTitle}
                      </span>
                      <span className="rounded-full border border-warning-border bg-surface px-2 py-0.5 font-mono text-xs font-semibold text-warning-ink tabular-nums">
                        {t.architecture.draftApprovedStatus}: {gateSummary.approvedReqCount}/{gateSummary.reqCount}
                      </span>
                    </div>
                    <p className="text-xs leading-relaxed text-warning-ink">
                      {t.architecture.draftPreviewDesc}
                    </p>
                  </div>
                </div>
                <div className="flex flex-wrap items-center gap-2 w-full sm:w-auto sm:shrink-0">
                  <Link
                    to={`/projects/${projectId}/requirements`}
                    className="inline-flex min-h-9 max-w-full items-center gap-1.5 rounded-xl border border-amber-400 bg-surface px-3 py-1.5 text-xs font-semibold text-amber-950 whitespace-normal text-left sm:whitespace-nowrap hover:bg-amber-100 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-amber-600"
                  >
                    <ArrowLeft className="h-3.5 w-3.5 shrink-0" />
                    <span>{t.architecture.draftPreviewGoStep2}</span>
                  </Link>
                  {gateSummary.approvedReqCount > 0 &&
                    gateSummary.coverageGaps === 0 &&
                    gateSummary.pendingQuestions === 0 &&
                    gateSummary.unconfirmedInferred === 0 && (
                      <button
                        type="button"
                        disabled={busy}
                        onClick={handleConfirmAndSynthesizeFromGate}
                        className="inline-flex min-h-9 max-w-full items-center gap-1.5 rounded-xl bg-warning px-3 py-1.5 text-xs font-semibold text-white whitespace-normal text-left sm:whitespace-nowrap hover:bg-amber-800 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-amber-600 disabled:opacity-50"
                      >
                        <Lock className="h-3.5 w-3.5 shrink-0" />
                        <span>{t.architecture.lockBaselineBtn}</span>
                      </button>
                    )}
                </div>
              </div>
            )}
            <div
              className={`grid gap-5 ${
                showCodeEditor && showAiSidebar ? 'xl:grid-cols-12' : 'lg:grid-cols-12'
              }`}
            >
            {/* Main Left Canvas: 7 Diagrams & Tech Stack */}
            <div
              className={`min-w-0 space-y-4 ${
                !showAiSidebar
                  ? 'lg:col-span-12 xl:col-span-12'
                  : showCodeEditor
                    ? 'xl:col-span-8'
                    : 'lg:col-span-8'
              }`}
            >
              {/* Workspace Mode Tabs + Grouped 7 Diagram Switcher */}
              <div className="rounded-2xl border border-border-subtle bg-surface p-3.5 shadow-xs space-y-3">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div
                    role="tablist"
                    aria-label={t.workflow.step3Title}
                    className="inline-flex rounded-xl border border-border-subtle bg-surface-subtle p-1 text-xs"
                  >
                    <button
                      ref={diagramsTabRef}
                      id="arch-tab-diagrams"
                      type="button"
                      role="tab"
                      tabIndex={workspaceTab === 'diagrams' ? 0 : -1}
                      aria-selected={workspaceTab === 'diagrams'}
                      aria-controls="arch-panel-diagrams"
                      onClick={() => setWorkspaceTab('diagrams')}
                      onKeyDown={(e) => {
                        if (
                          e.key === 'ArrowRight' ||
                          e.key === 'ArrowLeft' ||
                          e.key === 'End'
                        ) {
                          e.preventDefault();
                          setWorkspaceTab('stack');
                          stackTabRef.current?.focus();
                        }
                      }}
                      className={`inline-flex min-h-8 items-center gap-1.5 rounded-lg px-3 py-1.5 font-semibold transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-indigo-500 ${
                        workspaceTab === 'diagrams'
                          ? 'bg-surface text-accent-ink shadow-xs'
                          : 'text-ink-muted hover:text-ink'
                      }`}
                    >
                      <Layers className="h-3.5 w-3.5" />
                      {t.workflow.tabDiagrams}
                    </button>
                    <button
                      ref={stackTabRef}
                      id="arch-tab-stack"
                      type="button"
                      role="tab"
                      tabIndex={workspaceTab === 'stack' ? 0 : -1}
                      aria-selected={workspaceTab === 'stack'}
                      aria-controls="arch-panel-stack"
                      onClick={() => setWorkspaceTab('stack')}
                      onKeyDown={(e) => {
                        if (
                          e.key === 'ArrowLeft' ||
                          e.key === 'ArrowRight' ||
                          e.key === 'Home'
                        ) {
                          e.preventDefault();
                          setWorkspaceTab('diagrams');
                          diagramsTabRef.current?.focus();
                        }
                      }}
                      className={`inline-flex min-h-8 items-center gap-1.5 rounded-lg px-3 py-1.5 font-semibold transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-indigo-500 ${
                        workspaceTab === 'stack'
                          ? 'bg-surface text-accent-ink shadow-xs'
                          : 'text-ink-muted hover:text-ink'
                      }`}
                    >
                      <Cpu className="h-3.5 w-3.5" />
                      {t.workflow.tabStack} ({stack.length})
                    </button>
                  </div>

                  {workspaceTab === 'diagrams' && diagram && (
                    <div className="flex flex-wrap items-center gap-2">
                      <span
                        className={`inline-flex items-center gap-1.5 rounded-full border px-2.5 py-0.5 text-xs font-medium ${
                          isDetached
                            ? 'border-warning-border bg-warning-soft text-warning-ink'
                            : 'border-success-border bg-success-soft text-success-ink'
                        }`}
                      >
                        {isDetached ? (
                          <LockOpen className="h-3.5 w-3.5" />
                        ) : (
                          <CheckCircle2 className="h-3.5 w-3.5" />
                        )}
                        {isDetached ? t.diagramEditor.detachedMode : t.diagramEditor.modelMode}
                      </span>
                      <HelpPopover
                        label={t.diagramEditor.modeHelpBtn}
                        title={t.diagramEditor.modeHelpTitle}
                        showLabel
                        items={[
                          {
                            term: t.diagramEditor.modelMode,
                            desc: t.diagramEditor.modeHelpModelDesc,
                          },
                          {
                            term: t.diagramEditor.detachedMode,
                            desc: t.diagramEditor.modeHelpDetachedDesc,
                          },
                        ]}
                        footer={`${t.diagramEditor.modeHelpShortcuts} · ${t.architecture.viewShortcutsHint}`}
                      />
                      <button
                        type="button"
                        onClick={() =>
                          setShowCodeEditor((prev) => {
                            const next = !prev;
                            if (next && typeof window !== 'undefined' && window.innerWidth < 1280) {
                              setShowAiSidebar(false);
                            }
                            return next;
                          })
                        }
                        className={`inline-flex min-h-9 sm:min-h-8 items-center gap-1.5 rounded-lg border px-2.5 py-1.5 text-xs font-medium focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-indigo-500 ${
                          showCodeEditor
                            ? 'border-indigo-300 bg-accent-soft text-accent-ink'
                            : 'border-border-subtle bg-surface text-ink hover:bg-canvas'
                        }`}
                      >
                        <Code2 className="h-3.5 w-3.5" />
                        {showCodeEditor ? t.workflow.hidePumlBtn : t.workflow.editPumlBtn}
                        {isPumlDirty && (
                          <>
                            <span
                              className="ml-1 h-2 w-2 rounded-full bg-amber-500"
                              aria-hidden="true"
                            />
                            <span className="sr-only">{t.requirements.unsavedChanges}</span>
                          </>
                        )}
                      </button>
                    </div>
                  )}
                </div>

                {workspaceTab === 'diagrams' && (
                  <div
                    role="group"
                    aria-label={t.workflow.tabDiagrams}
                    className="flex flex-nowrap items-center gap-1.5 overflow-x-auto border-t border-border-subtle pt-2.5 pb-0.5"
                  >
                    <span
                      aria-hidden="true"
                      className="shrink-0 text-xs font-semibold text-ink-muted mr-0.5"
                    >
                      {t.workflow.groupC4}:
                    </span>
                    {C4_VIEWS.map(renderViewButton)}
                    <span
                      aria-hidden="true"
                      className="shrink-0 text-xs font-semibold text-ink-muted ml-2 mr-0.5"
                    >
                      {t.workflow.groupBehavior}:
                    </span>
                    {BEHAVIOR_VIEWS.map(renderViewButton)}
                  </div>
                )}
              </div>

              {workspaceTab === 'diagrams' ? (
                <div
                  role="tabpanel"
                  id="arch-panel-diagrams"
                  aria-labelledby="arch-tab-diagrams"
                >
                  <div
                    role="region"
                    id="diagram-view-panel"
                    aria-label={t.workflow.diagramTypes[activeView]}
                    className="space-y-4"
                  >
                    {isDetached && (
                      <div className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-warning-border bg-warning-soft px-4 py-2.5 text-[13px] text-warning-ink">
                        <span>{t.diagramEditor.detachedBanner}</span>
                        <button
                          type="button"
                          onClick={() => setShowResetConfirm(true)}
                          disabled={busy}
                          className="inline-flex min-h-8 items-center gap-1 rounded-lg bg-warning px-3 py-1.5 text-xs font-semibold text-white hover:bg-amber-800 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-amber-600 disabled:opacity-50"
                        >
                          <RotateCcw className="h-3.5 w-3.5" />
                          {t.diagramEditor.resetToModel}
                        </button>
                      </div>
                    )}

                    <div
                      className={`grid gap-4 ${
                        showCodeEditor ? (!showAiSidebar ? 'lg:grid-cols-12' : 'xl:grid-cols-12') : ''
                      }`}
                    >
                      {showCodeEditor && (
                        <div
                          className={`min-w-0 flex flex-col space-y-2 ${
                            !showAiSidebar ? 'lg:col-span-5' : 'xl:col-span-5'
                          } ${
                            !showAiSidebar ? 'h-[72vh] min-h-[480px]' : 'h-[58vh] min-h-[420px]'
                          }`}
                        >
                          {syntaxError && (
                            <div
                              role="alert"
                              className="rounded-xl border border-danger-border bg-danger-soft p-2.5 text-xs text-danger-ink"
                            >
                              <div className="font-semibold">
                                {t.diagramEditor.syntaxErrorTitle}
                                {errorLine ? ` (${t.diagramEditor.errorLineLabel} ${errorLine})` : ''}
                              </div>
                              <div className="mt-0.5 font-mono text-xs">{syntaxError}</div>
                            </div>
                          )}
                          <div className="flex-1 min-h-0">
                            <Suspense fallback={<DiagramCanvasSkeleton />}>
                              <CodeMirrorPuml
                                value={pumlCode}
                                onChange={setPumlCode}
                                errorLine={errorLine}
                                onSaveShortcut={requestSaveAndRenderPuml}
                              />
                            </Suspense>
                          </div>
                          <button
                            type="button"
                            disabled={busy || !diagram}
                            onClick={requestSaveAndRenderPuml}
                            className="inline-flex min-h-9 items-center justify-center gap-2 rounded-xl bg-accent px-3 py-2 text-xs font-semibold text-white hover:bg-accent-hover focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-indigo-500 disabled:opacity-50"
                          >
                            <span>{busy ? t.diagramEditor.savingRender : t.diagramEditor.saveRender}</span>
                            {!busy && (
                              <kbd className="hidden sm:inline rounded bg-indigo-700 px-1.5 py-0.5 font-mono text-xs text-indigo-100">
                                {t.diagramEditor.saveShortcutHint}
                              </kbd>
                            )}
                          </button>
                        </div>
                      )}

                      <div
                        className={`min-w-0 ${
                          showCodeEditor ? (!showAiSidebar ? 'lg:col-span-7' : 'xl:col-span-7') : ''
                        }`}
                      >
                        <DiagramCanvas
                          viewLabel={t.workflow.diagramTypes[activeView]}
                          viewKey={activeView}
                          svg={lastValidSvg}
                          puml={pumlCode}
                          loading={loadingView}
                          zoom={zoom}
                          onZoomChange={setZoom}
                          heightClass={
                            focusMode
                              ? 'h-[78vh] min-h-[540px]'
                              : !showAiSidebar
                                ? 'h-[72vh] min-h-[480px]'
                                : 'h-[58vh] min-h-[420px]'
                          }
                        />
                      </div>
                    </div>
                  </div>
                </div>
              ) : (
                /* Tech Stack & Architecture Elements Tab */
                <div
                  role="tabpanel"
                  id="arch-panel-stack"
                  aria-labelledby="arch-tab-stack"
                  className="space-y-5"
                >
                  <section className="rounded-2xl border border-border-subtle bg-surface p-5 shadow-xs space-y-4">
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <h2 className="text-lg font-bold text-ink">
                        {t.architecture.stackTitle} ({stack.length})
                      </h2>
                      <HelpPopover
                        label={t.architecture.stackHelpTitle}
                        title={t.architecture.stackHelpTitle}
                        showLabel
                        align="right"
                        items={[
                          {
                            term: t.architecture.stackHelpScoreTerm,
                            desc: t.architecture.stackHelpScoreDesc,
                          },
                          {
                            term: t.architecture.stackHelpAltTerm,
                            desc: t.architecture.stackHelpAltDesc,
                          },
                        ]}
                      />
                    </div>
                    {stack.length === 0 ? (
                      <div className="rounded-xl border border-dashed border-border-control bg-canvas/70 p-6 text-center text-[13px] text-ink-muted">
                        {t.architecture.stackEmptyTitle}
                      </div>
                    ) : (
                      <div className="grid gap-3 md:grid-cols-2">
                        {stack.map((item, idx) => {
                          const reqRefs = item.requirementIds ?? item.requirement_ids ?? [];
                          return (
                            <div
                              key={item.id ?? `${item.layer}-${idx}`}
                              className="rounded-xl border border-border-subtle bg-canvas/70 p-4 space-y-2.5"
                            >
                              <div className="flex items-center justify-between gap-2">
                                <span className="rounded bg-slate-200 px-2 py-0.5 text-xs font-semibold text-ink">
                                  {(t.architecture.layerLabels as Record<string, string>)[
                                    item.layer
                                  ] ?? item.layer}
                                </span>
                                {typeof item.score === 'number' && (
                                  <span className="font-mono text-xs font-bold text-success-ink tabular-nums">
                                    {t.architecture.score}: {item.score}
                                    {t.architecture.scoreScaleSuffix}
                                  </span>
                                )}
                              </div>

                              <div className="flex items-center justify-between gap-2">
                                <div className="text-sm font-bold text-accent-ink">
                                  {item.choice}
                                </div>
                                <span className="rounded-full bg-accent-soft border border-accent-border px-2 py-0.5 text-xs font-semibold text-accent-ink">
                                  {t.workflow.currentChoiceBadge}
                                </span>
                              </div>

                              <p className="text-sm leading-relaxed text-ink">
                                {item.rationale}
                              </p>

                              {reqRefs.length > 0 && (
                                <div className="flex flex-wrap items-center gap-1.5 pt-0.5">
                                  <span className="text-xs font-medium text-ink-muted">
                                    {t.architecture.tracedReqs}:
                                  </span>
                                  {reqRefs.map((rid) => {
                                    const matched = reqLookup.get(rid);
                                    const chipLabel = matched?.code ?? rid;
                                    const chipTitle = matched?.statement ?? rid;
                                    return (
                                      <Link
                                        key={rid}
                                        to={`/projects/${projectId}/requirements?selected=${encodeURIComponent(
                                          matched?.id ?? rid,
                                        )}`}
                                        title={chipTitle}
                                        className="inline-flex min-h-10 sm:min-h-6 items-center rounded border border-accent-border bg-surface px-2 py-0.5 font-mono text-xs font-semibold text-accent-ink hover:border-accent hover:bg-accent-soft focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent transition-colors"
                                      >
                                        {chipLabel}
                                      </Link>
                                    );
                                  })}
                                </div>
                              )}

                              {(item.alternatives ?? []).length > 0 && (
                                <div className="border-t border-border-subtle pt-2">
                                  <div className="mb-1.5 text-xs font-medium text-ink-muted">
                                    {t.architecture.alternatives} ({t.workflow.useChoiceBtn}):
                                  </div>
                                  <div className="flex flex-wrap gap-1.5">
                                    {(item.alternatives ?? []).map((alt) => (
                                      <button
                                        key={alt}
                                        type="button"
                                        disabled={switchingLayer === item.layer}
                                        onClick={() =>
                                          setPendingTechSwap({
                                            layer: item.layer,
                                            current: item.choice,
                                            next: alt,
                                          })
                                        }
                                        className="min-h-8 rounded-lg border border-border-control bg-surface px-2.5 py-1 text-xs font-medium text-ink hover:border-indigo-400 hover:bg-accent-soft hover:text-accent-ink focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-indigo-500 disabled:opacity-50"
                                      >
                                        {formatTechAlternative(alt)}
                                      </button>
                                    ))}
                                  </div>
                                </div>
                              )}
                            </div>
                          );
                        })}
                      </div>
                    )}
                  </section>

                  <section className="rounded-2xl border border-border-subtle bg-surface p-5 shadow-xs space-y-4">
                    <h2 className="text-lg font-bold text-ink">
                      {t.architecture.elementsTitle} ({model.elements.length})
                    </h2>
                    <div className="grid gap-3 md:grid-cols-2 lg:grid-cols-3">
                      {model.elements.map((el) => (
                        <div
                          key={el.id}
                          className="rounded-xl border border-border-subtle bg-canvas/70 p-3.5 space-y-1.5 min-w-0"
                        >
                          <div className="flex items-center justify-between gap-2 min-w-0">
                            <div className="flex items-center gap-2 min-w-0">
                              {elementIcon(el.kind)}
                              <span className="text-[13px] font-bold text-ink truncate">
                                {el.name}
                              </span>
                            </div>
                            <span className="rounded bg-surface border border-border-subtle px-1.5 py-0.5 text-xs font-medium text-ink-muted shrink-0">
                              {(t.architecture.elementKindLabels as Record<string, string>)[
                                el.kind
                              ] ?? el.kind}
                            </span>
                          </div>
                          {el.technology && (
                            <div className="font-mono text-xs text-accent-ink truncate">
                              {el.technology}
                            </div>
                          )}
                          {el.description && (
                            <p className="text-sm leading-relaxed text-ink">{el.description}</p>
                          )}
                        </div>
                      ))}
                    </div>

                    {model.relationships.length > 0 && (
                      <div className="border-t border-border-subtle pt-3">
                        <div className="mb-2 text-xs font-semibold text-ink">
                          {t.architecture.relationshipsTitle} ({model.relationships.length})
                        </div>
                        <div className="flex flex-wrap gap-2">
                          {model.relationships.map((rel) => (
                            <div
                              key={rel.id}
                              className="inline-flex items-center gap-1.5 rounded-lg border border-border-subtle bg-canvas px-2.5 py-1 text-xs text-ink"
                            >
                              <span className="font-semibold text-ink">
                                {elementMap.get(rel.source_id) ?? rel.source_id}
                              </span>
                              <ArrowRight className="h-3 w-3 text-accent" aria-hidden="true" />
                              <span className="font-semibold text-ink">
                                {elementMap.get(rel.target_id) ?? rel.target_id}
                              </span>
                              {rel.label && <span className="text-ink-muted">· {rel.label}</span>}
                            </div>
                          ))}
                        </div>
                      </div>
                    )}
                  </section>
                </div>
              )}
            </div>

            {/* Collapsible Right AI Architect Dock */}
            {showAiSidebar && (
              <div
                className={`min-w-0 ${
                  showCodeEditor ? 'xl:col-span-4' : 'lg:col-span-4'
                } h-[65vh] lg:h-[72vh] min-h-[400px] lg:min-h-[540px]`}
              >
                {projectId ? (
                  <AgentPatchSidebar
                    projectId={projectId}
                    activeView={workspaceTab === 'diagrams' ? activeView : undefined}
                    onModelUpdated={refreshAfterMutation}
                    onClose={() => setShowAiSidebar(false)}
                    onSwitchView={(nextView) => {
                      setWorkspaceTab('diagrams');
                      requestViewChange(nextView);
                    }}
                  />
                ) : null}
              </div>
            )}
          </div>
          </div>
        )}
      </div>

      {/* Confirm Reset Detached Diagram */}
      <ConfirmDialog
        open={showResetConfirm}
        title={t.diagramEditor.confirmResetTitle}
        message={t.diagramEditor.confirmResetMsg}
        confirmLabel={t.diagramEditor.resetToModel}
        tone="warning"
        busy={busy}
        onConfirm={confirmResetToModel}
        onCancel={() => setShowResetConfirm(false)}
      />

      {/* Confirm View Switch with Unsaved PUML Edits */}
      <ConfirmDialog
        open={pendingViewSwitch !== null}
        title={t.common.confirmUnsavedTitle}
        message={t.common.confirmUnsavedMsg}
        confirmLabel={t.common.discardChanges}
        cancelLabel={t.common.stayHere}
        tone="warning"
        onConfirm={() => {
          const next = pendingViewSwitch;
          setPendingViewSwitch(null);
          if (next) setActiveView(next);
        }}
        onCancel={() => setPendingViewSwitch(null)}
      />

      {/* Confirm Re-synthesize Model */}
      <ConfirmDialog
        open={showSynthesizeConfirm}
        title={t.architecture.confirmSynthesizeTitle}
        message={t.architecture.confirmSynthesizeMsg}
        confirmLabel={t.architecture.synthesizeBtn}
        tone="warning"
        busy={busy}
        onConfirm={handleSynthesize}
        onCancel={() => setShowSynthesizeConfirm(false)}
      />

      {/* Confirm Tech Stack Swap */}
      <ConfirmDialog
        open={pendingTechSwap !== null}
        title={t.architecture.confirmSwapTitle}
        message={
          pendingTechSwap
            ? `${
                (t.architecture.layerLabels as Record<string, string>)[pendingTechSwap.layer] ??
                pendingTechSwap.layer
              }: ${pendingTechSwap.current} → ${formatTechAlternative(pendingTechSwap.next)}. ${
                t.architecture.confirmSwapMsg
              }`
            : ''
        }
        confirmLabel={t.architecture.confirmSwapBtn}
        tone="warning"
        busy={switchingLayer !== null}
        onConfirm={() => {
          const target = pendingTechSwap;
          setPendingTechSwap(null);
          if (target) {
            void handleSwapTechChoice(target.layer, target.next);
          }
        }}
        onCancel={() => setPendingTechSwap(null)}
      />

      {/* Confirm Entering Detached Mode on First Manual PUML Save */}
      <ConfirmDialog
        open={showDetachConfirm}
        title={t.diagramEditor.confirmDetachTitle}
        message={t.diagramEditor.confirmDetachMsg}
        confirmLabel={t.diagramEditor.confirmDetachProceed}
        tone="warning"
        busy={busy}
        onConfirm={executeSaveAndRenderPuml}
        onCancel={() => setShowDetachConfirm(false)}
      />
    </AppShell>
  );
}
