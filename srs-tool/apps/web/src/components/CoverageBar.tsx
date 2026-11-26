import type { CoverageReport } from '@srs-tool/schemas';
import { useI18n } from '../i18n/I18nProvider';

export function CoverageBar({ coverage }: { coverage: CoverageReport | null }) {
  const { t } = useI18n();

  if (!coverage) {
    return (
      <div className="rounded-xl border border-slate-200 bg-slate-50 p-4 text-xs text-slate-500">
        {t.common.noData}
      </div>
    );
  }

  const total = coverage.total_segments ?? 0;
  const pct = total > 0 ? Math.round(coverage.coverage_pct ?? 0) : 0;
  const mappedPct = total > 0 ? (coverage.mapped / total) * 100 : 0;
  const notReqPct = total > 0 ? (coverage.not_requirement / total) * 100 : 0;
  const unresolvedPct = total > 0 ? (coverage.unresolved / total) * 100 : 0;
  const unmappedPct = total > 0 ? (coverage.unmapped / total) * 100 : 0;

  return (
    <div className="rounded-xl border border-slate-200 bg-slate-50/70 p-4 space-y-2.5">
      <div className="flex items-center justify-between text-xs">
        <span className="font-semibold text-slate-800">{t.projectDetail.coverageTitle}</span>
        <span
          className={`font-mono text-sm font-bold ${
            pct === 100 ? 'text-emerald-600' : 'text-indigo-600'
          }`}
        >
          {pct}%
        </span>
      </div>

      <div className="flex h-2.5 w-full overflow-hidden rounded-full bg-slate-200">
        {mappedPct > 0 && <div className="bg-emerald-500" style={{ width: `${mappedPct}%` }} />}
        {notReqPct > 0 && <div className="bg-sky-500" style={{ width: `${notReqPct}%` }} />}
        {unresolvedPct > 0 && <div className="bg-amber-400" style={{ width: `${unresolvedPct}%` }} />}
        {unmappedPct > 0 && <div className="bg-rose-500" style={{ width: `${unmappedPct}%` }} />}
      </div>

      <div className="flex flex-wrap gap-3 text-[11px] text-slate-600">
        <span className="inline-flex items-center gap-1.5">
          <span className="h-2 w-2 rounded-full bg-emerald-500" />
          {t.projectDetail.filterMapped}: <strong className="text-slate-900">{coverage.mapped}</strong>
        </span>
        <span className="inline-flex items-center gap-1.5">
          <span className="h-2 w-2 rounded-full bg-sky-500" />
          {t.projectDetail.filterNotReq}:{' '}
          <strong className="text-slate-900">{coverage.not_requirement}</strong>
        </span>
        <span className="inline-flex items-center gap-1.5">
          <span className="h-2 w-2 rounded-full bg-amber-400" />
          {t.projectDetail.filterUnresolved}:{' '}
          <strong className="text-slate-900">{coverage.unresolved}</strong>
        </span>
        <span className="inline-flex items-center gap-1.5">
          <span className="h-2 w-2 rounded-full bg-rose-500" />
          {t.projectDetail.filterUnmapped}:{' '}
          <strong className="text-slate-900">{coverage.unmapped}</strong>
        </span>
      </div>
    </div>
  );
}
