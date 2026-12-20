import { useI18n } from '../i18n/I18nProvider';

type OriginKind = 'explicit' | 'inferred' | 'assumption';
type TierKind = 'rule' | 'local' | 'llm';

export function OriginBadge({
  origin,
  compact = false,
}: {
  origin: OriginKind;
  compact?: boolean;
}) {
  const { t } = useI18n();
  const styles: Record<OriginKind, string> = {
    explicit: 'bg-success-soft text-success-ink border-success-border',
    inferred: 'bg-warning-soft text-warning-ink border-warning-border',
    assumption: 'bg-info-soft text-info-ink border-info-border',
  };
  const titles: Record<OriginKind, string> = {
    explicit: t.origin.explicitDesc,
    inferred: t.origin.inferredDesc,
    assumption: t.origin.assumptionDesc,
  };
  return (
    <span
      title={titles[origin]}
      className={`inline-flex items-center gap-1 rounded-full border px-2 py-0.5 text-xs font-medium ${styles[origin]}`}
    >
      <span
        aria-hidden="true"
        className={`h-1.5 w-1.5 rounded-full ${
          origin === 'explicit'
            ? 'bg-success'
            : origin === 'inferred'
              ? 'bg-warning'
              : 'bg-info'
        }`}
      />
      <span>{t.origin[origin]}</span>
      {!compact && <span className="sr-only"> — {titles[origin]}</span>}
    </span>
  );
}

export function StatusBadge({ status }: { status: string }) {
  const { t } = useI18n();
  const styles: Record<string, string> = {
    candidate: 'bg-surface-subtle text-ink border-border-subtle',
    classified: 'bg-accent-soft text-accent-ink border-accent-border',
    needs_clarification: 'bg-warning-soft text-warning-ink border-warning-border',
    normalized: 'bg-cyan-50 text-cyan-800 border-cyan-200',
    approved: 'bg-success-soft text-success-ink border-success-border',
    merged: 'bg-purple-50 text-purple-700 border-purple-200',
    rejected: 'bg-danger-soft text-danger-ink border-danger-border',
    baseline: 'bg-indigo-100 text-accent-ink border-indigo-300',
    deprecated: 'bg-surface-subtle text-ink-muted border-border-subtle line-through',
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
    rule: 'bg-success-soft text-success-ink border-success-border',
    local: 'bg-info-soft text-info-ink border-info-border',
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
