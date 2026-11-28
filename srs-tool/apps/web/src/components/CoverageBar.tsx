import type { CoverageReport } from '@srs-tool/schemas';
import { useI18n } from '../i18n/I18nProvider';

export type CoverageFilterValue = 'all' | 'mapped' | 'not_requirement' | 'unresolved' | 'unmapped';

interface CoverageBarProps {
  coverage: CoverageReport | null;
  activeFilter?: CoverageFilterValue;
  onFilterChange?: (status: CoverageFilterValue) => void;
}

export function CoverageBar({
  coverage,
  activeFilter,
  onFilterChange,
}: CoverageBarProps) {
  const { t } = useI18n();

  if (!coverage) {
    return (
      <div className="rounded-xl border border-slate-200 bg-slate-50 p-4 text-xs text-slate-600">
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

  const legend: Array<{
    key: Exclude<CoverageFilterValue, 'all'>;
    label: string;
    count: number;
    dotCls: string;
  }> = [
    { key: 'mapped', label: t.projectDetail.filterMapped, count: coverage.mapped, dotCls: 'bg-emerald-500' },
    { key: 'not_requirement', label: t.projectDetail.filterNotReq, count: coverage.not_requirement, dotCls: 'bg-sky-500' },
    { key: 'unresolved', label: t.projectDetail.filterUnresolved, count: coverage.unresolved, dotCls: 'bg-amber-400' },
    { key: 'unmapped', label: t.projectDetail.filterUnmapped, count: coverage.unmapped, dotCls: 'bg-rose-500' },
  ];

  return (
    <div className="space-y-2.5">
      <div className="flex items-center justify-between text-[13px]">
        <span className="font-semibold text-slate-800">{t.projectDetail.coverageTitle}</span>
        <span
          className={`font-mono text-sm font-bold tabular-nums ${
            pct === 100 ? 'text-emerald-700' : 'text-indigo-700'
          }`}
        >
          {pct}%
        </span>
      </div>

      <div
        className="flex h-2.5 w-full overflow-hidden rounded-full bg-slate-200"
        role="progressbar"
        aria-label={t.projectDetail.coverageTitle}
        aria-valuenow={pct}
        aria-valuemin={0}
        aria-valuemax={100}
      >
        {mappedPct > 0 && <div className="bg-emerald-500" style={{ width: `${mappedPct}%` }} />}
        {notReqPct > 0 && <div className="bg-sky-500" style={{ width: `${notReqPct}%` }} />}
        {unresolvedPct > 0 && <div className="bg-amber-400" style={{ width: `${unresolvedPct}%` }} />}
        {unmappedPct > 0 && <div className="bg-rose-500" style={{ width: `${unmappedPct}%` }} />}
      </div>

      <div className="flex flex-wrap gap-2 text-xs text-slate-600">
        {legend.map((item) => {
          const isSelected = activeFilter === item.key;
          if (onFilterChange) {
            return (
              <button
                key={item.key}
                type="button"
                aria-pressed={isSelected}
                onClick={() => onFilterChange(isSelected ? 'all' : item.key)}
                className={`inline-flex items-center gap-1.5 rounded-lg border px-2 py-1 text-xs transition focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-indigo-500 ${
                  isSelected
                    ? 'border-indigo-400 bg-indigo-50 text-indigo-800 font-semibold'
                    : 'border-slate-200 bg-white hover:bg-slate-50'
                }`}
              >
                <span className={`h-2 w-2 rounded-full ${item.dotCls}`} aria-hidden="true" />
                <span>{item.label}:</span>
                <strong className="font-mono text-slate-900 tabular-nums">{item.count}</strong>
              </button>
            );
          }
          return (
            <span key={item.key} className="inline-flex items-center gap-1.5">
              <span className={`h-2 w-2 rounded-full ${item.dotCls}`} aria-hidden="true" />
              {item.label}:{' '}
              <strong className="font-mono text-slate-900 tabular-nums">{item.count}</strong>
            </span>
          );
        })}
      </div>
    </div>
  );
}
