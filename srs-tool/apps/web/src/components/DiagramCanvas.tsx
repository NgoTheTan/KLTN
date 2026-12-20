import React, { useEffect, useMemo, useRef, useState } from 'react';
import { Maximize2, ZoomIn, ZoomOut } from 'lucide-react';
import { useI18n } from '../i18n/I18nProvider';
import { DiagramCanvasSkeleton } from './Skeleton';

interface DiagramCanvasProps {
  viewLabel: string;
  svg: string;
  puml: string;
  viewKey: string;
  loading?: boolean;
  zoom: number;
  onZoomChange: (nextZoom: number) => void;
  minZoom?: number;
  maxZoom?: number;
  heightClass?: string;
}

export const DiagramCanvas = React.memo(function DiagramCanvas({
  viewLabel,
  svg,
  puml,
  viewKey,
  loading = false,
  zoom,
  onZoomChange,
  minZoom = 0.5,
  maxZoom = 2.4,
  heightClass = 'h-[58vh] min-h-[420px]',
}: DiagramCanvasProps) {
  const { t } = useI18n();
  const scrollRef = useRef<HTMLDivElement | null>(null);
  const dragStateRef = useRef<{
    pointerId: number;
    startX: number;
    startY: number;
    scrollLeft: number;
    scrollTop: number;
  } | null>(null);
  const [dragging, setDragging] = useState(false);
  const [exportingPng, setExportingPng] = useState(false);
  const [pngError, setPngError] = useState<string | null>(null);
  const [showOfflineHint, setShowOfflineHint] = useState(false);

  useEffect(() => {
    const endDrag = () => {
      dragStateRef.current = null;
      setDragging(false);
    };
    window.addEventListener('blur', endDrag);
    return () => window.removeEventListener('blur', endDrag);
  }, []);

  const downloadBlob = (blob: Blob, filename: string) => {
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = filename;
    a.click();
    URL.revokeObjectURL(url);
  };

  const downloadTextFile = (content: string, filename: string, mime: string) => {
    downloadBlob(new Blob([content], { type: mime }), filename);
  };

  const exportPng = async () => {
    if (!svg || exportingPng) return;
    setExportingPng(true);
    setPngError(null);
    try {
      const svgBlob = new Blob([svg], { type: 'image/svg+xml;charset=utf-8' });
      const svgUrl = URL.createObjectURL(svgBlob);
      try {
        const img = new Image();
        await new Promise<void>((resolve, reject) => {
          img.onload = () => resolve();
          img.onerror = () => reject(new Error('SVG load failed'));
          img.src = svgUrl;
        });

        const width = Math.max(1, img.naturalWidth || img.width || 1200);
        const height = Math.max(1, img.naturalHeight || img.height || 800);
        const scale = 2;
        const canvas = document.createElement('canvas');
        canvas.width = width * scale;
        canvas.height = height * scale;
        const ctx = canvas.getContext('2d');
        if (!ctx) throw new Error('Canvas unavailable');

        const surfaceColor =
          (typeof window !== 'undefined' &&
            getComputedStyle(document.documentElement).getPropertyValue('--color-surface').trim()) ||
          '#ffffff';
        ctx.fillStyle = surfaceColor;
        ctx.fillRect(0, 0, canvas.width, canvas.height);
        ctx.scale(scale, scale);
        ctx.drawImage(img, 0, 0, width, height);

        const pngBlob = await new Promise<Blob>((resolve, reject) => {
          canvas.toBlob((blob) => {
            if (blob) resolve(blob);
            else reject(new Error('PNG encode failed'));
          }, 'image/png');
        });
        downloadBlob(pngBlob, `${viewKey}.png`);
      } finally {
        URL.revokeObjectURL(svgUrl);
      }
    } catch {
      setPngError(t.architecture.pngExportError);
    } finally {
      setExportingPng(false);
    }
  };

  const getScrollBehavior = (): ScrollBehavior => {
    if (typeof window === 'undefined') return 'auto';
    return window.matchMedia?.('(prefers-reduced-motion: reduce)').matches ? 'auto' : 'smooth';
  };

  const handleFit = () => {
    onZoomChange(1);
    if (scrollRef.current) {
      scrollRef.current.scrollTo({ top: 0, left: 0, behavior: getScrollBehavior() });
    }
  };

  const handlePointerDown = (e: React.PointerEvent<HTMLDivElement>) => {
    if (e.pointerType === 'touch' || e.button !== 0 || !scrollRef.current) return;
    if (dragStateRef.current) return;
    e.currentTarget.setPointerCapture(e.pointerId);
    dragStateRef.current = {
      pointerId: e.pointerId,
      startX: e.clientX,
      startY: e.clientY,
      scrollLeft: scrollRef.current.scrollLeft,
      scrollTop: scrollRef.current.scrollTop,
    };
    setDragging(true);
  };

  const handlePointerMove = (e: React.PointerEvent<HTMLDivElement>) => {
    const state = dragStateRef.current;
    if (!state || state.pointerId !== e.pointerId || !scrollRef.current) return;
    const dx = e.clientX - state.startX;
    const dy = e.clientY - state.startY;
    scrollRef.current.scrollLeft = state.scrollLeft - dx;
    scrollRef.current.scrollTop = state.scrollTop - dy;
  };

  const clearDrag = (e: React.PointerEvent<HTMLDivElement>) => {
    const state = dragStateRef.current;
    if (!state || state.pointerId !== e.pointerId) return;
    dragStateRef.current = null;
    setDragging(false);
    if (e.currentTarget.hasPointerCapture?.(e.pointerId)) {
      e.currentTarget.releasePointerCapture(e.pointerId);
    }
  };

  const widthPct = Math.round(zoom * 100);
  const isOfflineFallback = useMemo(
    () => Boolean(svg && svg.includes('data-renderer="offline-fallback"')),
    [svg],
  );

  return (
    <div
      className={`flex flex-col overflow-hidden rounded-2xl border border-border-subtle bg-surface shadow-xs ${heightClass}`}
    >
      <div className="flex flex-wrap items-center justify-between gap-2 border-b border-border-subtle bg-canvas/90 px-4 py-2 text-xs">
        <div className="flex flex-wrap items-center gap-2 min-w-0">
          <span className="font-mono font-semibold uppercase text-accent-ink truncate">
            {viewLabel}
          </span>
          <span className="text-slate-400" aria-hidden="true">
            ·
          </span>
          <span className="font-mono text-ink tabular-nums">{widthPct}%</span>
          {isOfflineFallback && (
            <button
              type="button"
              aria-expanded={showOfflineHint}
              onClick={() => setShowOfflineHint((v) => !v)}
              className="inline-flex min-h-8 sm:min-h-6 items-center rounded-full border border-warning-border bg-warning-soft px-2.5 py-0.5 text-xs font-medium text-warning-ink hover:bg-amber-100 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-warning"
            >
              {t.diagramEditor.offlinePreviewBadge}
            </button>
          )}
          <span className="hidden sm:inline text-ink-muted">· {t.workflow.panDragHint}</span>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <div className="inline-flex items-center overflow-hidden rounded-lg border border-border-subtle bg-surface divide-x divide-border-subtle">
            <button
              type="button"
              disabled={!puml}
              onClick={() =>
                downloadTextFile(puml, `${viewKey}.puml`, 'text/plain;charset=utf-8')
              }
              className="min-h-11 md:min-h-8 px-2.5 py-1 text-xs font-medium text-ink hover:bg-surface-subtle focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-accent disabled:opacity-50"
            >
              .puml
            </button>
            <button
              type="button"
              disabled={!svg}
              onClick={() =>
                downloadTextFile(svg, `${viewKey}.svg`, 'image/svg+xml;charset=utf-8')
              }
              className="min-h-11 md:min-h-8 px-2.5 py-1 text-xs font-medium text-ink hover:bg-surface-subtle focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-accent disabled:opacity-50"
            >
              .svg
            </button>
            <button
              type="button"
              disabled={!svg || exportingPng}
              onClick={() => void exportPng()}
              className="min-h-11 md:min-h-8 px-2.5 py-1 text-xs font-medium text-ink hover:bg-surface-subtle focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-accent disabled:opacity-50"
            >
              .png
            </button>
          </div>
          <div className="inline-flex items-center overflow-hidden rounded-lg border border-border-subtle bg-surface divide-x divide-border-subtle">
            <button
              type="button"
              onClick={() => onZoomChange(Math.max(minZoom, +(zoom - 0.15).toFixed(2)))}
              aria-label={t.diagramEditor.zoomOut}
              title={t.diagramEditor.zoomOut}
              className="inline-flex min-h-11 min-w-11 md:min-h-8 md:min-w-8 items-center justify-center text-ink hover:bg-surface-subtle focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-accent"
            >
              <ZoomOut className="h-3.5 w-3.5" />
            </button>
            <button
              type="button"
              onClick={handleFit}
              className="inline-flex min-h-11 md:min-h-8 items-center gap-1 px-2.5 py-1 text-xs font-medium text-ink hover:bg-surface-subtle focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-accent"
            >
              <Maximize2 className="h-3 w-3" />
              <span>{t.workflow.fitToScreen}</span>
            </button>
            <button
              type="button"
              onClick={() => onZoomChange(Math.min(maxZoom, +(zoom + 0.15).toFixed(2)))}
              aria-label={t.diagramEditor.zoomIn}
              title={t.diagramEditor.zoomIn}
              className="inline-flex min-h-11 min-w-11 md:min-h-8 md:min-w-8 items-center justify-center text-ink hover:bg-surface-subtle focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-accent"
            >
              <ZoomIn className="h-3.5 w-3.5" />
            </button>
          </div>
        </div>
      </div>

      {isOfflineFallback && showOfflineHint && (
        <div
          role="status"
          className="border-b border-warning-border bg-warning-soft px-4 py-2 text-xs text-warning-ink"
        >
          {t.diagramEditor.offlinePreviewTooltip}
        </div>
      )}

      {pngError && (
        <div role="alert" className="border-b border-danger-border bg-danger-soft px-4 py-1.5 text-xs text-danger-ink">
          {pngError}
        </div>
      )}

      <div
        ref={scrollRef}
        tabIndex={0}
        role="region"
        aria-label={`${viewLabel} — ${t.workflow.panDragHint}`}
        onKeyDown={(e) => {
          const el = scrollRef.current;
          if (!el) return;
          const step = 64;
          if (e.key === 'ArrowLeft') {
            e.preventDefault();
            el.scrollBy({ left: -step, behavior: getScrollBehavior() });
          } else if (e.key === 'ArrowRight') {
            e.preventDefault();
            el.scrollBy({ left: step, behavior: getScrollBehavior() });
          } else if (e.key === 'ArrowUp') {
            e.preventDefault();
            el.scrollBy({ top: -step, behavior: getScrollBehavior() });
          } else if (e.key === 'ArrowDown') {
            e.preventDefault();
            el.scrollBy({ top: step, behavior: getScrollBehavior() });
          } else if (e.key === '+' || e.key === '=') {
            e.preventDefault();
            onZoomChange(Math.min(maxZoom, +(zoom + 0.15).toFixed(2)));
          } else if (e.key === '-') {
            e.preventDefault();
            onZoomChange(Math.max(minZoom, +(zoom - 0.15).toFixed(2)));
          } else if (e.key === '0') {
            e.preventDefault();
            handleFit();
          }
        }}
        onPointerDown={handlePointerDown}
        onPointerMove={handlePointerMove}
        onPointerUp={clearDrag}
        onPointerCancel={clearDrag}
        onLostPointerCapture={clearDrag}
        className={`blueprint-grid flex-1 overflow-auto p-4 select-none [touch-action:pan-x_pan-y_pinch-zoom] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-indigo-500 ${
          dragging ? 'cursor-grabbing' : 'cursor-grab'
        }`}
      >
        {loading ? (
          <DiagramCanvasSkeleton />
        ) : svg ? (
          <div
            style={{ width: `${Math.max(Math.round(minZoom * 100), widthPct)}%` }}
            className={`mx-auto rounded-lg bg-surface p-3 [&_svg]:h-auto [&_svg]:w-full ${
              isOfflineFallback && zoom >= 1 ? 'min-w-[640px] sm:min-w-0' : 'min-w-0'
            }`}
            role="img"
            aria-label={viewLabel}
            dangerouslySetInnerHTML={{ __html: svg }}
          />
        ) : (
          <div className="flex h-full items-center justify-center text-[13px] text-ink-muted">
            {t.common.noData}
          </div>
        )}
      </div>
    </div>
  );
});
