export function formatMetricToText(metric?: Record<string, unknown> | null): string {
  if (!metric) return '';
  if (typeof metric.response_measure === 'string' && metric.response_measure.trim()) {
    return metric.response_measure.trim();
  }
  const entries = Object.entries(metric).filter(
    ([, val]) => val !== null && val !== undefined && String(val).trim() !== '',
  );
  if (entries.length === 0) return '';
  return entries.map(([k, val]) => `${k}: ${String(val)}`).join('; ');
}

export function buildMetricPayload(
  text: string,
  existing?: Record<string, unknown> | null,
): Record<string, unknown> | null {
  const trimmed = text.trim();
  if (!trimmed) return null;
  if (existing && typeof existing === 'object') {
    return { ...existing, response_measure: trimmed };
  }
  return { response_measure: trimmed };
}

export interface PreservationCheckResult {
  ok: boolean;
  missingNumbers: string[];
  modalityWeakened: boolean;
}

const NUMBER_TOKEN_RE = /\b\d+(?:[.,]\d+)?(?:\s*(?:%|ms|s|sec|giây|phút|min|h|giờ|kb|mb|gb|tb|°c|°f|c|fps|hz|req\/s|rps))?/gi;
const STRONG_MODALITY_RE = /\b(?:shall|must)\b|phải|bắt buộc/i;
const WEAK_MODALITY_RE = /\b(?:should|may|could|might)\b|nên|có thể/i;

function normalizeNumericToken(raw: string): string {
  return raw.trim().toLowerCase().replace(/\s+/g, '');
}

export function checkPreservation(
  original: string | null | undefined,
  normalized: string | null | undefined,
): PreservationCheckResult {
  const orig = (original ?? '').trim();
  const norm = (normalized ?? '').trim();
  if (!orig || !norm) {
    return { ok: true, missingNumbers: [], modalityWeakened: false };
  }

  const origNumbers = Array.from(orig.match(NUMBER_TOKEN_RE) ?? []).map((t) => t.trim());
  const normLower = norm.toLowerCase().replace(/\s+/g, '');

  const missingNumbers: string[] = [];
  const seen = new Set<string>();
  for (const token of origNumbers) {
    const key = normalizeNumericToken(token);
    if (seen.has(key)) continue;
    seen.add(key);
    const digitsOnly = key.match(/^\d+(?:[.,]\d+)?/)?.[0] ?? key;
    if (!normLower.includes(key) && !normLower.includes(digitsOnly)) {
      missingNumbers.push(token);
    }
  }

  const hadStrong = STRONG_MODALITY_RE.test(orig);
  const hasStrong = STRONG_MODALITY_RE.test(norm);
  const hasWeak = WEAK_MODALITY_RE.test(norm);
  const modalityWeakened = hadStrong && !hasStrong && hasWeak;

  return {
    ok: missingNumbers.length === 0 && !modalityWeakened,
    missingNumbers,
    modalityWeakened,
  };
}
