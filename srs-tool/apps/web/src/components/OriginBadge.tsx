import { useI18n } from '../i18n/I18nProvider';

type OriginKind = 'explicit' | 'inferred' | 'assumption';
type TierKind = 'rule' | 'local' | 'llm';

export function OriginBadge({ origin }: { origin: OriginKind }) {
  const { t } = useI18n();
  const styles: Record<OriginKind, string> = {
    explicit: 'bg-emerald-50 text-emerald-700 border-emerald-200',
    inferred: 'bg-amber-50 text-amber-800 border-amber-200',
    assumption: 'bg-sky-50 text-sky-700 border-sky-200',
  };
  const titles: Record<OriginKind, string> = {
    explicit: t.origin.explicitDesc,
    inferred: t.origin.inferredDesc,
    assumption: t.origin.assumptionDesc,
  };
  return (
    <span
      title={titles[origin]}
      aria-label={`${t.origin[origin]} — ${titles[origin]}`}
      className={`inline-flex items-center gap-1 rounded-full border px-2 py-0.5 text-xs font-medium ${styles[origin]}`}
    >
      <span
        className={`h-1.5 w-1.5 rounded-full ${
          origin === 'explicit'
            ? 'bg-emerald-500'
            : origin === 'inferred'
              ? 'bg-amber-500'
              : 'bg-sky-500'
        }`}
      />
      {t.origin[origin]}
    </span>
  );
}

export function StatusBadge({ status }: { status: string }) {
  const { t } = useI18n();
  const styles: Record<string, string> = {
    candidate: 'bg-slate-100 text-slate-700 border-slate-200',
    classified: 'bg-indigo-50 text-indigo-700 border-indigo-200',
    needs_clarification: 'bg-amber-50 text-amber-800 border-amber-200',
    normalized: 'bg-cyan-50 text-cyan-800 border-cyan-200',
    approved: 'bg-emerald-50 text-emerald-700 border-emerald-200',
    merged: 'bg-purple-50 text-purple-700 border-purple-200',
    rejected: 'bg-rose-50 text-rose-700 border-rose-200',
    baseline: 'bg-indigo-100 text-indigo-800 border-indigo-300',
    deprecated: 'bg-slate-100 text-slate-600 border-slate-200 line-through',
  };
  const label = (t.status as Record<string, string>)[status] ?? status;
  return (
    <span
      className={`inline-flex items-center rounded-md border px-2 py-0.5 text-xs font-medium ${
        styles[status] ?? styles.candidate
      }`}
    >
      {label}
    </span>
  );
}

export function TierBadge({ tier }: { tier?: TierKind }) {
  const { t } = useI18n();
  if (!tier) return null;
  const styles: Record<TierKind, string> = {
    rule: 'bg-emerald-50 text-emerald-700 border-emerald-200',
    local: 'bg-sky-50 text-sky-700 border-sky-200',
    llm: 'bg-violet-50 text-violet-700 border-violet-200',
  };
  return (
    <span
      className={`inline-flex items-center rounded-md border px-2 py-0.5 text-xs font-mono ${styles[tier]}`}
    >
      {t.tier[tier]}
    </span>
  );
}
