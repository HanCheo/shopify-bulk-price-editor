import type {
  OmnibusCheckItemInput,
  OmnibusCheckResponse,
  OmnibusComplianceStatus,
  OmnibusEvaluation,
  OmnibusLedgerRecord,
  OmnibusLedgerResponse,
  OmnibusLedgerSummary,
  OmnibusLedgerViewRecord,
  OmnibusObservationSource,
  OmnibusPriceEntry,
} from '../types';

export const OMNIBUS_WINDOW_DAYS = 30;
export const OMNIBUS_RETENTION_DAYS = 45;
export const OMNIBUS_PRICE_TOLERANCE = 0.005;
export const OMNIBUS_METAFIELD_BATCH_SIZE = 25;

const DAY_MS = 86_400_000;

const STATUS_SORT_ORDER: Record<OmnibusComplianceStatus, number> = {
  violation: 0,
  insufficient_history: 1,
  compliant: 2,
  no_sale: 3,
};

export function normalizeOmnibusCurrency(currency?: string | null): string {
  const trimmed = typeof currency === 'string' ? currency.trim().toUpperCase() : '';
  return trimmed || 'DEFAULT';
}

export function omnibusRecordKey(variantId: string, currency?: string | null): string {
  return `${variantId}::${normalizeOmnibusCurrency(currency)}`;
}

export function pruneOmnibusEntries(
  entries: readonly OmnibusPriceEntry[],
  nowMs = Date.now(),
  retentionDays = OMNIBUS_RETENTION_DAYS,
): OmnibusPriceEntry[] {
  const cutoffMs = nowMs - retentionDays * DAY_MS;
  return entries
    .filter((e) => {
      if (!Number.isFinite(e.price) || e.price < 0) return false;
      const ms = Date.parse(e.recordedAt);
      return Number.isFinite(ms) && ms >= cutoffMs;
    })
    .sort((a, b) => Date.parse(a.recordedAt) - Date.parse(b.recordedAt));
}

export function computeOmnibusWindowStats(
  entries: readonly OmnibusPriceEntry[],
  nowMs = Date.now(),
  windowDays = OMNIBUS_WINDOW_DAYS,
): {
  lowestPrice30d: number | null;
  lowestRecordedAt: string | null;
  observationCount: number;
} {
  const cutoffMs = nowMs - windowDays * DAY_MS;
  let lowestPrice30d: number | null = null;
  let lowestRecordedAt: string | null = null;
  let observationCount = 0;

  for (const entry of entries) {
    if (!Number.isFinite(entry.price) || entry.price < 0) continue;
    const ms = Date.parse(entry.recordedAt);
    if (!Number.isFinite(ms) || ms < cutoffMs || ms > nowMs + 60_000) continue;
    observationCount += 1;
    if (lowestPrice30d === null || entry.price <= lowestPrice30d) {
      lowestPrice30d = entry.price;
      lowestRecordedAt = entry.recordedAt;
    }
  }

  return { lowestPrice30d, lowestRecordedAt, observationCount };
}

export function mergeOmnibusObservation(
  shop: string,
  existing: OmnibusLedgerRecord | undefined,
  obs: {
    variantId: string;
    productId: string;
    currency?: string | null;
    title: string;
    variantTitle: string;
    sku?: string;
    price: number;
    compareAtPrice: number | null;
    recordedAt: string;
    source: OmnibusObservationSource;
  },
  nowMs = Date.now(),
): OmnibusLedgerRecord {
  const currency = normalizeOmnibusCurrency(obs.currency ?? existing?.currency);
  const mergedEntries = pruneOmnibusEntries(
    [...(existing?.entries ?? []), { price: obs.price, recordedAt: obs.recordedAt, source: obs.source }],
    nowMs,
  );
  const stats = computeOmnibusWindowStats(mergedEntries, nowMs);

  return {
    shop,
    variantId: obs.variantId,
    productId: obs.productId || existing?.productId || '',
    currency,
    title: obs.title || existing?.title || '',
    variantTitle: obs.variantTitle || existing?.variantTitle || '',
    sku: obs.sku !== undefined && obs.sku !== '' ? obs.sku : (existing?.sku ?? ''),
    lowestPrice30d: stats.lowestPrice30d,
    lowestRecordedAt: stats.lowestRecordedAt,
    latestPrice: obs.price,
    latestCompareAtPrice: obs.compareAtPrice,
    observationCount: stats.observationCount,
    entries: mergedEntries,
    updatedAt: new Date(nowMs).toISOString(),
  };
}

export function evaluateOmnibusCompliance(
  input: {
    variantId: string;
    price: number;
    compareAtPrice?: number | null;
    currency?: string | null;
  },
  record: OmnibusLedgerRecord | null | undefined,
  nowMs = Date.now(),
): OmnibusEvaluation {
  const currency = normalizeOmnibusCurrency(input.currency ?? record?.currency);
  const compareAtPrice =
    input.compareAtPrice !== undefined &&
    input.compareAtPrice !== null &&
    Number.isFinite(input.compareAtPrice)
      ? input.compareAtPrice
      : null;

  const stats = record
    ? computeOmnibusWindowStats(record.entries, nowMs)
    : { lowestPrice30d: null, lowestRecordedAt: null, observationCount: 0 };

  const hasSale =
    compareAtPrice !== null &&
    compareAtPrice > 0 &&
    Number.isFinite(input.price) &&
    input.price < compareAtPrice;

  if (!hasSale) {
    return {
      variantId: input.variantId,
      currency,
      price: input.price,
      compareAtPrice,
      lowestPrice30d: stats.lowestPrice30d,
      lowestRecordedAt: stats.lowestRecordedAt,
      observationCount: stats.observationCount,
      status: 'no_sale',
      compliantCompareAtPrice: compareAtPrice,
      explanation: 'No price reduction announced',
    };
  }

  if (stats.observationCount === 0 || stats.lowestPrice30d === null) {
    return {
      variantId: input.variantId,
      currency,
      price: input.price,
      compareAtPrice,
      lowestPrice30d: null,
      lowestRecordedAt: null,
      observationCount: 0,
      status: 'insufficient_history',
      compliantCompareAtPrice: null,
      explanation: 'No trailing 30-day price observation recorded',
    };
  }

  if (compareAtPrice > stats.lowestPrice30d + OMNIBUS_PRICE_TOLERANCE) {
    return {
      variantId: input.variantId,
      currency,
      price: input.price,
      compareAtPrice,
      lowestPrice30d: stats.lowestPrice30d,
      lowestRecordedAt: stats.lowestRecordedAt,
      observationCount: stats.observationCount,
      status: 'violation',
      compliantCompareAtPrice: stats.lowestPrice30d,
      explanation: 'Compare-at price exceeds 30-day lowest price',
    };
  }

  return {
    variantId: input.variantId,
    currency,
    price: input.price,
    compareAtPrice,
    lowestPrice30d: stats.lowestPrice30d,
    lowestRecordedAt: stats.lowestRecordedAt,
    observationCount: stats.observationCount,
    status: 'compliant',
    compliantCompareAtPrice: compareAtPrice,
    explanation: 'Compare-at price is compliant with EU Omnibus 30-day lowest price',
  };
}

export function buildOmnibusLedgerResponse(
  records: readonly OmnibusLedgerRecord[],
  currency: string,
  nowMs = Date.now(),
): OmnibusLedgerResponse {
  let lastBaselineAt: string | null = null;
  let lastBaselineMs = -Infinity;

  const summary: OmnibusLedgerSummary = {
    totalTracked: records.length,
    compliantCount: 0,
    violationCount: 0,
    noSaleCount: 0,
    insufficientHistoryCount: 0,
  };

  const viewRecords: OmnibusLedgerViewRecord[] = records.map((record) => {
    for (const entry of record.entries) {
      if (entry.source === 'baseline') {
        const ms = Date.parse(entry.recordedAt);
        if (Number.isFinite(ms) && ms > lastBaselineMs) {
          lastBaselineMs = ms;
          lastBaselineAt = entry.recordedAt;
        }
      }
    }

    const evaluation = evaluateOmnibusCompliance(
      {
        variantId: record.variantId,
        price: record.latestPrice,
        compareAtPrice: record.latestCompareAtPrice,
        currency: record.currency,
      },
      record,
      nowMs,
    );

    if (evaluation.status === 'compliant') summary.compliantCount += 1;
    else if (evaluation.status === 'violation') summary.violationCount += 1;
    else if (evaluation.status === 'no_sale') summary.noSaleCount += 1;
    else summary.insufficientHistoryCount += 1;

    return {
      ...record,
      lowestPrice30d: evaluation.lowestPrice30d,
      lowestRecordedAt: evaluation.lowestRecordedAt,
      observationCount: evaluation.observationCount,
      status: evaluation.status,
      compliantCompareAtPrice: evaluation.compliantCompareAtPrice,
      explanation: evaluation.explanation,
    };
  });

  viewRecords.sort((a, b) => {
    const orderDiff = STATUS_SORT_ORDER[a.status] - STATUS_SORT_ORDER[b.status];
    if (orderDiff !== 0) return orderDiff;
    const titleDiff = a.title.localeCompare(b.title);
    if (titleDiff !== 0) return titleDiff;
    return a.variantTitle.localeCompare(b.variantTitle);
  });

  return {
    currency: normalizeOmnibusCurrency(currency),
    lastBaselineAt,
    summary,
    records: viewRecords,
  };
}

export function checkOmnibusItems(
  items: readonly OmnibusCheckItemInput[],
  records: readonly OmnibusLedgerRecord[],
  defaultCurrency = 'DEFAULT',
  nowMs = Date.now(),
): OmnibusCheckResponse {
  const byKey = new Map<string, OmnibusLedgerRecord>();
  const byVariant = new Map<string, OmnibusLedgerRecord>();
  for (const r of records) {
    byKey.set(omnibusRecordKey(r.variantId, r.currency), r);
    if (!byVariant.has(r.variantId)) {
      byVariant.set(r.variantId, r);
    }
  }

  let violationCount = 0;
  const results = items.map((item) => {
    const requestedCurrency = item.currency ? normalizeOmnibusCurrency(item.currency) : null;
    const record =
      (requestedCurrency ? byKey.get(omnibusRecordKey(item.variantId, requestedCurrency)) : undefined) ??
      byKey.get(omnibusRecordKey(item.variantId, defaultCurrency)) ??
      byKey.get(omnibusRecordKey(item.variantId, 'DEFAULT')) ??
      byVariant.get(item.variantId);
    const evaluated = evaluateOmnibusCompliance(
      {
        variantId: item.variantId,
        price: item.price,
        compareAtPrice: item.compareAtPrice ?? null,
        currency: requestedCurrency ?? record?.currency ?? defaultCurrency,
      },
      record,
      nowMs,
    );
    if (evaluated.status === 'violation') violationCount += 1;
    return evaluated;
  });

  return {
    checkedAt: new Date(nowMs).toISOString(),
    violationCount,
    results,
  };
}

// Strict spreadsheet formula-injection guard: prefix =, +, -, @, \t, \r with '
export function escapeAuditCsvCell(val: string | number | null | undefined): string {
  const raw = val === null || val === undefined ? '' : String(val);
  const safe = /^[=+\-@\t\r]/.test(raw) ? `'${raw}` : raw;
  if (/[",\n\r]/.test(safe)) {
    return `"${safe.replace(/"/g, '""')}"`;
  }
  return safe;
}

export function buildAuditCsvContent(
  headers: readonly string[],
  rows: ReadonlyArray<ReadonlyArray<string | number | null | undefined>>,
): string {
  const lines = [
    headers.map(escapeAuditCsvCell).join(','),
    ...rows.map((r) => r.map(escapeAuditCsvCell).join(',')),
  ];
  return '\uFEFF' + lines.join('\r\n');
}

export function downloadAuditCsv(
  filename: string,
  headers: readonly string[],
  rows: ReadonlyArray<ReadonlyArray<string | number | null | undefined>>,
): void {
  const content = buildAuditCsvContent(headers, rows);
  const blob = new Blob([content], { type: 'text/csv;charset=utf-8;' });
  const url = URL.createObjectURL(blob);
  const link = document.createElement('a');
  link.href = url;
  link.download = filename;
  document.body.appendChild(link);
  link.click();
  document.body.removeChild(link);
  URL.revokeObjectURL(url);
}
