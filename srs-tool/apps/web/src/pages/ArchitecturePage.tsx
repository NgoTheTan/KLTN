import { useCallback, useEffect, useState } from 'react';
import { Link, useParams } from 'react-router-dom';
import {
  ArrowRight,
  Boxes,
  Code2,
  Cpu,
  Database,
  Download,
  ExternalLink,
  Layers,
  RefreshCw,
  RotateCcw,
  User,
  ZoomIn,
  ZoomOut,
} from 'lucide-react';
import type { ArchitectureModel } from '@srs-tool/schemas';
import {
  api,
  formatApiError,
  type DiagramDetail,
  type DiagramViewType,
  type ExportRecord,
  type ProjectRecord,
  type TechRecommendationRecord,
} from '../api/client';
import { AgentPatchSidebar } from '../components/AgentPatchSidebar';
import { AppShell } from '../components/AppShell';
import { CodeMirrorPuml } from '../components/CodeMirrorPuml';
import { useI18n } from '../i18n/I18nProvider';

const DIAGRAM_VIEWS: DiagramViewType[] = [
  'context',
  'container',
  'component',
  'sequence',
  'er',
  'deployment',
  'dataflow',
];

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
  const { id: projectId } = useParams<{ id: string }>();
  const { locale, t } = useI18n();

  const [project, setProject] = useState<ProjectRecord | null>(null);
  const [model, setModel] = useState<ArchitectureModel | null>(null);
  const [stack, setStack] = useState<TechRecommendationRecord[]>([]);
  const [workspaceTab, setWorkspaceTab] = useState<'diagrams' | 'stack'>('diagrams');
  const [activeView, setActiveView] = useState<DiagramViewType>('container');
  const [diagram, setDiagram] = useState<DiagramDetail | null>(null);
  const [pumlCode, setPumlCode] = useState('');
  const [lastValidSvg, setLastValidSvg] = useState('');
  const [syntaxError, setSyntaxError] = useState<string | null>(null);
  const [showCodeEditor, setShowCodeEditor] = useState(false);
  const [zoom, setZoom] = useState(1);

  const [latestExport, setLatestExport] = useState<ExportRecord | null>(null);
  const [exporting, setExporting] = useState(false);

  const [loading, setLoading] = useState(true);
  const [loadingView, setLoadingView] = useState(false);
  const [busy, setBusy] = useState(false);
  const [switchingLayer, setSwitchingLayer] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [error, setError] = useState<{ title: string; hint?: string } | null>(null);

  const loadViewDiagram = useCallback(
    async (modelId: string, view: DiagramViewType) => {
      setLoadingView(true);
      try {
        const detail = await api.diagrams.getByView(modelId, view, 'json');
        setDiagram(detail);
        setPumlCode(detail.puml ?? detail.content ?? '');
        if (detail.svg && !detail.error) {
          setLastValidSvg(detail.svg);
          setSyntaxError(null);
        } else if (detail.error) {
          setSyntaxError(detail.error);
        }
      } catch (err) {
        setError(formatApiError(err, locale));
      } finally {
        setLoadingView(false);
      }
    },
    [locale],
  );

  const loadData = useCallback(async () => {
    if (!projectId) return;
    setLoading(true);
    try {
      const [proj, arch, recs] = await Promise.all([
        api.projects.get(projectId),
        api.projects.getArchitecture(projectId).catch(() => null),
        api.projects.getStack(projectId).catch(() => [] as TechRecommendationRecord[]),
      ]);
      setProject(proj);

      if (arch) {
        setModel(arch);
        setStack(recs);
        await loadViewDiagram(arch.id, activeView);
      } else {
        // Synthesize initial architecture automatically if entering Step 3 directly
        const synthesized = await api.projects.synthesizeArchitecture(projectId);
        setModel(synthesized);
        const freshStack = await api.projects.getStack(projectId).catch(() => []);
        setStack(freshStack);
        await loadViewDiagram(synthesized.id, activeView);
      }
      setError(null);
    } catch (err) {
      setError(formatApiError(err, locale));
    } finally {
      setLoading(false);
    }
  }, [projectId, locale]);

  useEffect(() => {
    loadData();
  }, [loadData]);

  useEffect(() => {
    if (model?.id) {
      loadViewDiagram(model.id, activeView);
    }
  }, [model?.id, activeView, loadViewDiagram]);

  const refreshAfterMutation = useCallback(async () => {
    if (!projectId) return;
    try {
      const [arch, recs] = await Promise.all([
        api.projects.getArchitecture(projectId),
        api.projects.getStack(projectId).catch(() => []),
      ]);
      setModel(arch);
      setStack(recs);
      await loadViewDiagram(arch.id, activeView);
    } catch (err) {
      setError(formatApiError(err, locale));
    }
  }, [projectId, activeView, loadViewDiagram, locale]);

  const handleSynthesize = async () => {
    if (!projectId) return;
    setBusy(true);
    setError(null);
    setNotice(null);
    try {
      const synthesized = await api.projects.synthesizeArchitecture(projectId);
      setModel(synthesized);
      setStack(await api.projects.getStack(projectId).catch(() => []));
      await loadViewDiagram(synthesized.id, activeView);
      setNotice(t.workflow.confirmSuccess);
    } catch (err) {
      setError(formatApiError(err, locale));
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
              rationale: `Selected ${nextChoice} for ${layer} layer in Design Studio.`,
              requirement_ids: existing?.requirementIds ?? existing?.requirement_ids ?? [],
            },
          },
        ],
      });
      await refreshAfterMutation();
      setNotice(`${layer.toUpperCase()} → ${nextChoice}`);
    } catch (err) {
      setError(formatApiError(err, locale));
    } finally {
      setSwitchingLayer(null);
    }
  };

  const handleSaveAndRenderPuml = async () => {
    if (!diagram) return;
    setBusy(true);
    setError(null);
    try {
      const updated = await api.diagrams.updatePuml(diagram.id, pumlCode);
      setDiagram(updated);
      if (updated.syntax_error) {
        setSyntaxError(updated.syntax_error);
      } else {
        setSyntaxError(null);
        if (updated.svg) setLastValidSvg(updated.svg);
      }
    } catch (err) {
      setError(formatApiError(err, locale));
    } finally {
      setBusy(false);
    }
  };

  const handleResetToModel = async () => {
    if (!diagram) return;
    setBusy(true);
    try {
      const resetDiag = await api.diagrams.reset(diagram.id);
      setDiagram(resetDiag);
      setPumlCode(resetDiag.puml ?? '');
      setSyntaxError(resetDiag.error ?? null);
      if (resetDiag.svg && !resetDiag.error) {
        setLastValidSvg(resetDiag.svg);
      }
    } catch (err) {
      setError(formatApiError(err, locale));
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
      setNotice(
        locale === 'vi'
          ? 'Đã đóng gói hồ sơ SRS + Kiến trúc (.zip) sẵn sàng tải xuống.'
          : 'Exported SRS & Architecture bundle (.zip) ready for download.',
      );
    } catch (err) {
      setError(formatApiError(err, locale));
    } finally {
      setExporting(false);
    }
  };

  const downloadTextFile = (content: string, filename: string, mime: string) => {
    const blob = new Blob([content], { type: mime });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = filename;
    a.click();
    URL.revokeObjectURL(url);
  };

  const elementIcon = (kind: string) => {
    if (kind === 'datastore') return <Database className="h-4 w-4 text-emerald-600" />;
    if (kind === 'person') return <User className="h-4 w-4 text-sky-600" />;
    if (kind === 'device') return <Cpu className="h-4 w-4 text-amber-600" />;
    return <Boxes className="h-4 w-4 text-indigo-600" />;
  };

  const errorLine = extractErrorLine(syntaxError ?? undefined);
  const isDetached = diagram?.mode === 'detached';

  return (
    <AppShell projectName={project?.name} defaultDiagramId={diagram?.id}>
      <div className="space-y-5">
        {/* Step 3 Header */}
        <div className="flex flex-wrap items-center justify-between gap-4 rounded-2xl border border-slate-200 bg-white p-5 shadow-xs">
          <div className="space-y-1">
            <div className="flex flex-wrap items-center gap-2.5">
              <h1 className="text-lg font-bold text-slate-900">{t.workflow.step3Title}</h1>
              {model && (
                <span className="rounded-full border border-indigo-200 bg-indigo-50 px-2.5 py-0.5 font-mono text-xs font-semibold text-indigo-700">
                  {t.architecture.modelVersion} v{model.version}
                </span>
              )}
            </div>
            <p className="text-xs text-slate-600">{t.workflow.step3Desc}</p>
          </div>

          <div className="flex flex-wrap items-center gap-2">
            <button
              type="button"
              disabled={busy}
              onClick={handleSynthesize}
              className="inline-flex items-center gap-1.5 rounded-xl border border-slate-300 bg-white px-3 py-2 text-xs font-medium text-slate-700 hover:bg-slate-50 disabled:opacity-50"
            >
              <RefreshCw className={`h-3.5 w-3.5 ${busy ? 'animate-spin' : ''}`} />
              {busy ? t.architecture.synthesizing : t.architecture.synthesizeBtn}
            </button>

            <button
              type="button"
              disabled={exporting}
              onClick={handleExportZip}
              className="inline-flex items-center gap-1.5 rounded-xl bg-emerald-600 px-3.5 py-2 text-xs font-semibold text-white shadow-xs hover:bg-emerald-700 disabled:opacity-50"
            >
              <Download className="h-3.5 w-3.5" />
              {exporting ? t.projectDetail.generatingExport : t.workflow.exportBundleBtn}
            </button>

            {latestExport?.download_url && (
              <a
                href={latestExport.download_url}
                download
                className="inline-flex items-center gap-1 rounded-xl border border-emerald-300 bg-emerald-50 px-3 py-2 text-xs font-semibold text-emerald-800 hover:bg-emerald-100"
              >
                <Download className="h-3.5 w-3.5" />
                {t.common.download} ZIP
              </a>
            )}
          </div>
        </div>

        {notice && (
          <div className="rounded-xl border border-emerald-200 bg-emerald-50 px-4 py-2.5 text-xs font-medium text-emerald-800">
            {notice}
          </div>
        )}

        {error && (
          <div className="rounded-xl border border-rose-200 bg-rose-50 px-4 py-3 text-xs text-rose-800">
            <div className="font-semibold">{error.title}</div>
            {error.hint && <div className="mt-0.5 text-rose-700">{error.hint}</div>}
          </div>
        )}

        {loading ? (
          <div className="rounded-2xl border border-slate-200 bg-white p-12 text-center text-sm text-slate-500">
            {t.common.loading}
          </div>
        ) : (
          <div className="grid gap-5 lg:grid-cols-12">
            {/* Main Left Canvas: 7 Diagrams & Tech Stack (8 cols) */}
            <div className="space-y-4 lg:col-span-8">
              {/* Workspace Mode Tabs + 7 Diagram Switcher */}
              <div className="rounded-2xl border border-slate-200 bg-white p-3.5 shadow-xs space-y-3">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div className="inline-flex rounded-xl border border-slate-200 bg-slate-100 p-1 text-xs">
                    <button
                      type="button"
                      onClick={() => setWorkspaceTab('diagrams')}
                      className={`inline-flex items-center gap-1.5 rounded-lg px-3 py-1.5 font-semibold transition ${
                        workspaceTab === 'diagrams'
                          ? 'bg-white text-indigo-700 shadow-xs'
                          : 'text-slate-600 hover:text-slate-900'
                      }`}
                    >
                      <Layers className="h-3.5 w-3.5" />
                      {t.workflow.tabDiagrams}
                    </button>
                    <button
                      type="button"
                      onClick={() => setWorkspaceTab('stack')}
                      className={`inline-flex items-center gap-1.5 rounded-lg px-3 py-1.5 font-semibold transition ${
                        workspaceTab === 'stack'
                          ? 'bg-white text-indigo-700 shadow-xs'
                          : 'text-slate-600 hover:text-slate-900'
                      }`}
                    >
                      <Cpu className="h-3.5 w-3.5" />
                      {t.workflow.tabStack} ({stack.length})
                    </button>
                  </div>

                  {workspaceTab === 'diagrams' && diagram && (
                    <div className="flex flex-wrap items-center gap-1.5">
                      <button
                        type="button"
                        onClick={() => setShowCodeEditor((s) => !s)}
                        className={`inline-flex items-center gap-1 rounded-lg border px-2.5 py-1 text-xs font-medium ${
                          showCodeEditor
                            ? 'border-indigo-300 bg-indigo-50 text-indigo-700'
                            : 'border-slate-200 bg-white text-slate-700 hover:bg-slate-50'
                        }`}
                      >
                        <Code2 className="h-3.5 w-3.5" />
                        {showCodeEditor ? t.workflow.hidePumlBtn : t.workflow.editPumlBtn}
                      </button>
                      <Link
                        to={`/projects/${projectId}/diagrams/${diagram.id}`}
                        className="inline-flex items-center gap-1 rounded-lg border border-slate-200 bg-white px-2.5 py-1 text-xs text-slate-600 hover:text-indigo-700"
                        title={t.architecture.openStudio}
                      >
                        <ExternalLink className="h-3.5 w-3.5" />
                      </Link>
                    </div>
                  )}
                </div>

                {workspaceTab === 'diagrams' && (
                  <div className="flex flex-wrap gap-1.5 border-t border-slate-100 pt-2.5">
                    {DIAGRAM_VIEWS.map((view) => (
                      <button
                        key={view}
                        type="button"
                        onClick={() => setActiveView(view)}
                        className={`rounded-lg px-3 py-1.5 text-xs font-semibold transition ${
                          activeView === view
                            ? 'bg-indigo-600 text-white shadow-xs'
                            : 'border border-slate-200 bg-slate-50 text-slate-700 hover:border-indigo-300 hover:bg-white'
                        }`}
                      >
                        {t.workflow.diagramTypes[view]}
                      </button>
                    ))}
                  </div>
                )}
              </div>

              {workspaceTab === 'diagrams' ? (
                <div className="space-y-4">
                  {isDetached && (
                    <div className="flex items-center justify-between gap-2 rounded-xl border border-amber-200 bg-amber-50 px-4 py-2 text-xs text-amber-800">
                      <span>{t.diagramEditor.detachedBanner}</span>
                      <button
                        type="button"
                        onClick={handleResetToModel}
                        disabled={busy}
                        className="inline-flex items-center gap-1 rounded-lg bg-amber-600 px-2.5 py-1 font-semibold text-white hover:bg-amber-700"
                      >
                        <RotateCcw className="h-3 w-3" />
                        {t.diagramEditor.resetToModel}
                      </button>
                    </div>
                  )}

                  <div className={`grid gap-4 ${showCodeEditor ? 'xl:grid-cols-12' : ''}`}>
                    {showCodeEditor && (
                      <div className="flex flex-col space-y-2 xl:col-span-5" style={{ height: '58vh' }}>
                        {syntaxError && (
                          <div className="rounded-xl border border-rose-200 bg-rose-50 p-2.5 text-xs text-rose-700">
                            <div className="font-semibold">
                              {t.diagramEditor.syntaxErrorTitle}
                              {errorLine ? ` (Line ${errorLine})` : ''}
                            </div>
                            <div className="mt-0.5 font-mono text-[11px]">{syntaxError}</div>
                          </div>
                        )}
                        <div className="flex-1 min-h-0">
                          <CodeMirrorPuml
                            value={pumlCode}
                            onChange={setPumlCode}
                            errorLine={errorLine}
                          />
                        </div>
                        <button
                          type="button"
                          disabled={busy || !diagram}
                          onClick={handleSaveAndRenderPuml}
                          className="rounded-xl bg-indigo-600 px-3 py-2 text-xs font-semibold text-white hover:bg-indigo-700 disabled:opacity-50"
                        >
                          {busy ? t.diagramEditor.savingRender : t.diagramEditor.saveRender}
                        </button>
                      </div>
                    )}

                    {/* Light Mode SVG Canvas */}
                    <div
                      className={`flex flex-col overflow-hidden rounded-2xl border border-slate-200 bg-white shadow-xs ${
                        showCodeEditor ? 'xl:col-span-7' : ''
                      }`}
                      style={{ height: '58vh' }}
                    >
                      <div className="flex items-center justify-between border-b border-slate-200 bg-slate-50/70 px-4 py-2 text-xs">
                        <div className="flex items-center gap-2">
                          <span className="font-mono font-semibold uppercase text-indigo-700">
                            {t.workflow.diagramTypes[activeView]}
                          </span>
                          <span className="text-slate-400">·</span>
                          <span className="font-mono text-slate-500">
                            {Math.round(zoom * 100)}%
                          </span>
                        </div>

                        <div className="flex items-center gap-1.5">
                          <button
                            type="button"
                            disabled={!pumlCode}
                            onClick={() =>
                              downloadTextFile(
                                pumlCode,
                                `${activeView}.puml`,
                                'text/plain;charset=utf-8',
                              )
                            }
                            className="rounded-lg border border-slate-200 bg-white px-2 py-1 text-[11px] font-medium text-slate-700 hover:bg-slate-50"
                          >
                            .puml
                          </button>
                          <button
                            type="button"
                            disabled={!lastValidSvg}
                            onClick={() =>
                              downloadTextFile(
                                lastValidSvg,
                                `${activeView}.svg`,
                                'image/svg+xml;charset=utf-8',
                              )
                            }
                            className="rounded-lg border border-slate-200 bg-white px-2 py-1 text-[11px] font-medium text-slate-700 hover:bg-slate-50"
                          >
                            .svg
                          </button>
                          <div className="mx-1 h-4 w-px bg-slate-200" />
                          <button
                            type="button"
                            onClick={() => setZoom((z) => Math.max(0.5, +(z - 0.15).toFixed(2)))}
                            className="rounded-md border border-slate-200 bg-white p-1 text-slate-700 hover:bg-slate-50"
                          >
                            <ZoomOut className="h-3.5 w-3.5" />
                          </button>
                          <button
                            type="button"
                            onClick={() => setZoom(1)}
                            className="rounded-md border border-slate-200 bg-white px-2 py-0.5 text-[11px] text-slate-700 hover:bg-slate-50"
                          >
                            100%
                          </button>
                          <button
                            type="button"
                            onClick={() => setZoom((z) => Math.min(2.2, +(z + 0.15).toFixed(2)))}
                            className="rounded-md border border-slate-200 bg-white p-1 text-slate-700 hover:bg-slate-50"
                          >
                            <ZoomIn className="h-3.5 w-3.5" />
                          </button>
                        </div>
                      </div>

                      <div className="flex-1 overflow-auto bg-[#f8fafc] p-4">
                        {loadingView ? (
                          <div className="flex h-full items-center justify-center text-xs text-slate-500">
                            {t.common.loading}
                          </div>
                        ) : lastValidSvg ? (
                          <div
                            style={{
                              transform: `scale(${zoom})`,
                              transformOrigin: 'top left',
                            }}
                            className="inline-block min-w-full rounded-xl border border-slate-200 bg-white p-2 shadow-xs [&_svg]:h-auto [&_svg]:max-w-full"
                            dangerouslySetInnerHTML={{ __html: lastValidSvg }}
                          />
                        ) : (
                          <div className="flex h-full items-center justify-center text-xs text-slate-500">
                            {t.common.noData}
                          </div>
                        )}
                      </div>
                    </div>
                  </div>
                </div>
              ) : (
                /* Tech Stack & Architecture Elements Tab */
                <div className="space-y-5">
                  <section className="rounded-2xl border border-slate-200 bg-white p-5 shadow-xs space-y-4">
                    <h2 className="text-base font-bold text-slate-900">
                      {t.architecture.stackTitle} ({stack.length})
                    </h2>
                    <div className="grid gap-3 md:grid-cols-2">
                      {stack.map((item, idx) => (
                        <div
                          key={item.id ?? `${item.layer}-${idx}`}
                          className="rounded-xl border border-slate-200 bg-slate-50/70 p-4 space-y-2.5"
                        >
                          <div className="flex items-center justify-between gap-2">
                            <span className="rounded bg-slate-200 px-2 py-0.5 font-mono text-[11px] font-semibold uppercase text-slate-700">
                              {item.layer}
                            </span>
                            {typeof item.score === 'number' && (
                              <span className="font-mono text-xs font-bold text-emerald-700">
                                {item.score} pts
                              </span>
                            )}
                          </div>

                          <div className="flex items-center justify-between gap-2">
                            <div className="text-sm font-bold text-indigo-700">{item.choice}</div>
                            <span className="rounded-full bg-indigo-50 border border-indigo-200 px-2 py-0.5 text-[10px] font-semibold text-indigo-700">
                              {t.workflow.currentChoiceBadge}
                            </span>
                          </div>

                          <p className="text-xs leading-relaxed text-slate-600">{item.rationale}</p>

                          {(item.alternatives ?? []).length > 0 && (
                            <div className="border-t border-slate-200 pt-2">
                              <div className="mb-1.5 text-[11px] font-medium text-slate-500">
                                {t.architecture.alternatives} ({t.workflow.useChoiceBtn}):
                              </div>
                              <div className="flex flex-wrap gap-1.5">
                                {(item.alternatives ?? []).map((alt) => (
                                  <button
                                    key={alt}
                                    type="button"
                                    disabled={switchingLayer === item.layer}
                                    onClick={() => handleSwapTechChoice(item.layer, alt)}
                                    className="rounded-lg border border-slate-300 bg-white px-2.5 py-1 text-[11px] font-medium text-slate-700 hover:border-indigo-400 hover:bg-indigo-50 hover:text-indigo-700 disabled:opacity-50"
                                  >
                                    {alt}
                                  </button>
                                ))}
                              </div>
                            </div>
                          )}
                        </div>
                      ))}
                    </div>
                  </section>

                  {/* Architecture Elements & Relationships Summary */}
                  {model && (
                    <section className="rounded-2xl border border-slate-200 bg-white p-5 shadow-xs space-y-4">
                      <h2 className="text-sm font-bold text-slate-900">
                        {t.architecture.elementsTitle} ({model.elements.length})
                      </h2>
                      <div className="grid gap-3 md:grid-cols-2 lg:grid-cols-3">
                        {model.elements.map((el) => (
                          <div
                            key={el.id}
                            className="rounded-xl border border-slate-200 bg-slate-50/70 p-3.5 space-y-1.5"
                          >
                            <div className="flex items-center justify-between gap-2">
                              <div className="flex items-center gap-2">
                                {elementIcon(el.kind)}
                                <span className="text-xs font-bold text-slate-900">{el.name}</span>
                              </div>
                              <span className="rounded bg-white border border-slate-200 px-1.5 py-0.5 font-mono text-[10px] uppercase text-slate-600">
                                {el.kind}
                              </span>
                            </div>
                            {el.technology && (
                              <div className="font-mono text-[11px] text-indigo-700">
                                {el.technology}
                              </div>
                            )}
                            {el.description && (
                              <p className="text-[11px] text-slate-600">{el.description}</p>
                            )}
                          </div>
                        ))}
                      </div>

                      {model.relationships.length > 0 && (
                        <div className="border-t border-slate-100 pt-3">
                          <div className="mb-2 text-xs font-semibold text-slate-700">
                            {t.architecture.relationshipsTitle} ({model.relationships.length})
                          </div>
                          <div className="flex flex-wrap gap-2">
                            {model.relationships.map((rel) => (
                              <div
                                key={rel.id}
                                className="inline-flex items-center gap-1.5 rounded-lg border border-slate-200 bg-slate-50 px-2.5 py-1 text-[11px] text-slate-700"
                              >
                                <span className="font-mono font-semibold text-slate-900">
                                  {rel.source_id}
                                </span>
                                <ArrowRight className="h-3 w-3 text-indigo-600" />
                                <span className="font-mono font-semibold text-slate-900">
                                  {rel.target_id}
                                </span>
                                {rel.label && <span className="text-slate-500">· {rel.label}</span>}
                              </div>
                            ))}
                          </div>
                        </div>
                      )}
                    </section>
                  )}
                </div>
              )}
            </div>

            {/* Right Persistent Chatbot Dock (4 cols) */}
            <div className="lg:col-span-4" style={{ height: '72vh', minHeight: '540px' }}>
              {projectId ? (
                <AgentPatchSidebar
                  projectId={projectId}
                  activeView={activeView}
                  onModelUpdated={refreshAfterMutation}
                  onSwitchView={(nextView) => {
                    setWorkspaceTab('diagrams');
                    setActiveView(nextView);
                  }}
                />
              ) : null}
            </div>
          </div>
        )}
      </div>
    </AppShell>
  );
}
