import { describe, expect, it } from 'vitest';
import { ApiError, formatApiError } from '../api/client';
import { en } from '../i18n/locales/en';
import { vi } from '../i18n/locales/vi';
import {
  buildMetricPayload,
  checkPreservation,
  formatMetricToText,
} from '../utils/requirements';

function flattenKeys(obj: Record<string, unknown>, prefix = ''): string[] {
  const keys: string[] = [];
  for (const [k, v] of Object.entries(obj)) {
    const full = prefix ? `${prefix}.${k}` : k;
    if (v && typeof v === 'object' && !Array.isArray(v)) {
      keys.push(...flattenKeys(v as Record<string, unknown>, full));
    } else {
      keys.push(full);
      expect(typeof v).toBe('string');
      expect((v as string).trim().length).toBeGreaterThan(0);
    }
  }
  return keys;
}

describe('@srs-tool/web Phase 2', () => {
  it('maintains 100% key parity between vi and en dictionaries (NFR-USA-001)', () => {
    const viKeys = flattenKeys(vi as unknown as Record<string, unknown>).sort();
    const enKeys = flattenKeys(en as unknown as Record<string, unknown>).sort();
    expect(enKeys).toEqual(viKeys);
    expect(viKeys.length).toBeGreaterThan(100);
  });

  it('produces actionable bilingual error hints for 422 scanned PDF, 403 quota, 409 baseline lock, and offline errors (NFR-USA-005)', () => {
    const pdfVi = formatApiError(new ApiError('Scanned PDF detected', 422), 'vi');
    expect(pdfVi.hint).toContain('PDF');

    const pdfEn = formatApiError(new ApiError('Scanned PDF detected', 422), 'en');
    expect(pdfEn.hint).toContain('text-selectable PDF');

    const quotaVi = formatApiError(new ApiError('Token quota exceeded', 403), 'vi');
    expect(quotaVi.hint).toContain('Eco');

    const quotaEn = formatApiError(new ApiError('Token quota exceeded', 403), 'en');
    expect(quotaEn.hint).toContain('Eco');

    const conflictEn = formatApiError(new ApiError('Baseline blocked', 409), 'en');
    expect(conflictEn.hint).toContain('Inferred');

    const netVi = formatApiError(new TypeError('Failed to fetch'), 'vi');
    expect(netVi.title).toContain('API');
    expect(netVi.hint).toContain('3001');

    const netEn = formatApiError(new TypeError('Failed to fetch'), 'en');
    expect(netEn.title).toContain('API');
    expect(netEn.hint).toContain('Retry');
  });

  it('detects dropped numeric values and weakened obligation modality in checkPreservation', () => {
    const preserved = checkPreservation(
      'Thời gian phản hồi phải nhỏ hơn 300ms với 500 kết nối.',
      'Hệ thống phải phản hồi trong thời gian dưới 300ms với 500 kết nối đồng thời.',
    );
    expect(preserved.ok).toBe(true);
    expect(preserved.missingNumbers).toEqual([]);
    expect(preserved.modalityWeakened).toBe(false);

    const droppedNumber = checkPreservation(
      'The system shall respond within 300ms for 500 users.',
      'The system shall respond quickly for 500 users.',
    );
    expect(droppedNumber.ok).toBe(false);
    expect(droppedNumber.missingNumbers).toContain('300ms');

    const weakenedEn = checkPreservation(
      'The system shall encrypt all tokens.',
      'The system should encrypt all tokens.',
    );
    expect(weakenedEn.ok).toBe(false);
    expect(weakenedEn.modalityWeakened).toBe(true);

    const weakenedVi = checkPreservation(
      'Hệ thống phải lưu nhật ký tối thiểu 12 tháng.',
      'Hệ thống nên lưu nhật ký tối thiểu 12 tháng.',
    );
    expect(weakenedVi.ok).toBe(false);
    expect(weakenedVi.modalityWeakened).toBe(true);
  });

  it('formats and builds NFR metric payloads cleanly', () => {
    expect(formatMetricToText({ response_measure: 'p95 < 300ms' })).toBe('p95 < 300ms');
    expect(formatMetricToText({ latency: '200ms', availability: '99.9%' })).toBe(
      'latency: 200ms; availability: 99.9%',
    );
    expect(buildMetricPayload('  p99 < 500ms  ')).toEqual({ response_measure: 'p99 < 500ms' });
    expect(buildMetricPayload('   ')).toBeNull();
  });
});
