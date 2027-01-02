import { runConcurrent, shopifyGraphql } from './shopify.js';
import type { Store } from './store.js';
import type {
  OmnibusCheckItemInput,
  OmnibusComplianceStatus,
  OmnibusEvaluation,
  OmnibusLedgerRecord,
  OmnibusLedgerResponse,
  OmnibusLedgerSummary,
  OmnibusLedgerViewRecord,
  OmnibusMetafieldSyncResult,
  OmnibusObservationInput,
  OmnibusPriceEntry,
  ProductVariant,
} from './types.js';

export const OMNIBUS_WINDOW_DAYS = 30;
export const OMNIBUS_RETENTION_DAYS = 45;
export const OMNIBUS_PRICE_TOLERANCE = 0.005;
export const OMNIBUS_METAFIELD_BATCH_SIZE = 25;
export const OMNIBUS_METAFIELD_NAMESPACE = 'inkbevel';
export const OMNIBUS_METAFIELD_KEY = 'omnibus_30d_lowest_price';

const DAY_MS = 86_400_000;
const METAFIELD_CONCURRENCY = 4;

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

export function chunkArray<T>(items: readonly T[], size: number): T[][] {
  const safeSize = Math.max(1, Math.floor(size));
  const out: T[][] = [];
  for (let i = 0; i < items.length; i += safeSize) {
    out.push(items.slice(i, i + safeSize));
  }
  return out;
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

function resolvePriorSaleWindow(
  entries: readonly OmnibusPriceEntry[],
  salePrice: number,
  record: Pick<OmnibusLedgerRecord, 'latestPrice' | 'latestCompareAtPrice'>,
  nowMs: number,
): { priorEntries: readonly OmnibusPriceEntry[]; referenceMs: number } {
  const recordInSameSale =
    record.latestCompareAtPrice !== null &&
    Number.isFinite(record.latestCompareAtPrice) &&
    record.latestPrice < record.latestCompareAtPrice &&
    Math.abs(record.latestPrice - salePrice) <= OMNIBUS_PRICE_TOLERANCE;

  let cutIdx = entries.length;
  for (let i = entries.length - 1; i >= 0; i--) {
    const entry = entries[i];
    if (Math.abs(entry.price - salePrice) > OMNIBUS_PRICE_TOLERANCE) break;
    if (entry.compareAtPrice !== undefined) {
      if (
        entry.compareAtPrice !== null &&
        Number.isFinite(entry.compareAtPrice) &&
        entry.compareAtPrice > 0 &&
        entry.price < entry.compareAtPrice
      ) {
        cutIdx = i;
        continue;
      }
      break;
    }
    if (recordInSameSale && (entry.source === 'bulk_edit' || entry.source === 'flash_sale')) {
      cutIdx = i;
      continue;
    }
    break;
  }

  if (cutIdx === entries.length) {
    return { priorEntries: entries, referenceMs: nowMs };
  }
  const saleStartMs = Date.parse(entries[cutIdx].recordedAt);
  return {
    priorEntries: entries.slice(0, cutIdx),
    referenceMs: Number.isFinite(saleStartMs) ? saleStartMs : nowMs,
  };
}

export function mergeOmnibusObservation(
  shop: string,
  existing: OmnibusLedgerRecord | undefined,
  obs: OmnibusObservationInput,
  nowMs = Date.now(),
): OmnibusLedgerRecord {
  const currency = normalizeOmnibusCurrency(obs.currency ?? existing?.currency);
  const nextEntry: OmnibusPriceEntry = {
    price: obs.price,
    recordedAt: obs.recordedAt,
    source: obs.source,
    compareAtPrice: obs.compareAtPrice,
  };
  const mergedEntries = pruneOmnibusEntries([...(existing?.entries ?? []), nextEntry], nowMs);
  const isSale =
    obs.compareAtPrice !== null &&
    Number.isFinite(obs.compareAtPrice) &&
    obs.compareAtPrice > 0 &&
    obs.price < obs.compareAtPrice;
  const stats = isSale
    ? (() => {
        const { priorEntries, referenceMs } = resolvePriorSaleWindow(
          mergedEntries,
          obs.price,
          { latestPrice: obs.price, latestCompareAtPrice: obs.compareAtPrice },
          nowMs,
        );
        return computeOmnibusWindowStats(priorEntries, referenceMs);
      })()
    : computeOmnibusWindowStats(mergedEntries, nowMs);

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

  const hasSale =
    compareAtPrice !== null && compareAtPrice > 0 && Number.isFinite(input.price) && input.price < compareAtPrice;

  const stats = record
    ? hasSale
      ? (() => {
          const { priorEntries, referenceMs } = resolvePriorSaleWindow(
            record.entries,
            input.price,
            record,
            nowMs,
          );
          return computeOmnibusWindowStats(priorEntries, referenceMs);
        })()
      : computeOmnibusWindowStats(record.entries, nowMs)
    : { lowestPrice30d: null, lowestRecordedAt: null, observationCount: 0 };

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
): {
  checkedAt: string;
  violationCount: number;
  results: OmnibusEvaluation[];
} {
  const byKey = new Map<string, OmnibusLedgerRecord>();
  const byVariant = new Map<string, OmnibusLedgerRecord>();
  for (const r of records) {
    byKey.set(omnibusRecordKey(r.variantId, r.currency), r);
    if (!byVariant.has(r.variantId)) {
      byVariant.set(r.variantId, r);
    }
  }

  const normalizedDefault = normalizeOmnibusCurrency(defaultCurrency);
  let violationCount = 0;
  const results = items.map((item) => {
    const requestedCurrency = item.currency ? normalizeOmnibusCurrency(item.currency) : null;
    const effectiveCurrency =
      requestedCurrency && requestedCurrency !== 'DEFAULT'
        ? requestedCurrency
        : normalizedDefault;
    // Never fall back to an unrelated currency's ledger entries on cross-currency checks.
    const record =
      effectiveCurrency !== 'DEFAULT'
        ? byKey.get(omnibusRecordKey(item.variantId, effectiveCurrency))
        : (byKey.get(omnibusRecordKey(item.variantId, 'DEFAULT')) ?? byVariant.get(item.variantId));
    const evaluated = evaluateOmnibusCompliance(
      {
        variantId: item.variantId,
        price: item.price,
        compareAtPrice: item.compareAtPrice ?? null,
        currency: effectiveCurrency !== 'DEFAULT' ? effectiveCurrency : (record?.currency ?? 'DEFAULT'),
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

export async function recordOmnibusObservations(
  store: Store,
  shop: string,
  observations: readonly OmnibusObservationInput[],
  nowMs = Date.now(),
): Promise<OmnibusLedgerRecord[]> {
  if (observations.length === 0) return [];
  const existing = await store.listOmnibusLedger(shop);
  const byKey = new Map<string, OmnibusLedgerRecord>(
    existing.map((r) => [omnibusRecordKey(r.variantId, r.currency), r]),
  );

  const touchedKeys = new Set<string>();
  for (const obs of observations) {
    if (!obs.variantId || !Number.isFinite(obs.price) || obs.price < 0) continue;
    const key = omnibusRecordKey(obs.variantId, obs.currency);
    const merged = mergeOmnibusObservation(shop, byKey.get(key), obs, nowMs);
    byKey.set(key, merged);
    touchedKeys.add(key);
  }

  const updatedRecords = Array.from(touchedKeys)
    .map((key) => byKey.get(key))
    .filter((r): r is OmnibusLedgerRecord => Boolean(r));

  if (updatedRecords.length > 0) {
    await store.upsertOmnibusLedgerRecords(shop, updatedRecords);
  }
  return updatedRecords;
}

export async function safeRecordOmnibusObservations(
  store: Store,
  shop: string,
  observations: readonly OmnibusObservationInput[],
): Promise<void> {
  if (observations.length === 0) return;
  try {
    await recordOmnibusObservations(store, shop, observations);
  } catch (err) {
    console.warn(`[omnibus] failed to record price observations for ${shop}:`, err);
  }
}

export function buildOmnibusMetafieldsSetInputs(
  records: readonly OmnibusLedgerViewRecord[],
  nowIso = new Date().toISOString(),
  preferredCurrency?: string,
): Array<{
  ownerId: string;
  namespace: string;
  key: string;
  type: 'json';
  value: string;
}> {
  const targetCurrency = preferredCurrency ? normalizeOmnibusCurrency(preferredCurrency) : null;
  const byOwnerKey = new Map<string, OmnibusLedgerViewRecord>();
  for (const r of records) {
    if (r.lowestPrice30d === null || !Number.isFinite(r.lowestPrice30d)) continue;
    const dedupKey = `${r.variantId}::${OMNIBUS_METAFIELD_NAMESPACE}::${OMNIBUS_METAFIELD_KEY}`;
    const prev = byOwnerKey.get(dedupKey);
    if (!prev) {
      byOwnerKey.set(dedupKey, r);
      continue;
    }
    if (targetCurrency && r.currency === targetCurrency && prev.currency !== targetCurrency) {
      byOwnerKey.set(dedupKey, r);
    }
  }

  return Array.from(byOwnerKey.values()).map((r) => ({
    ownerId: r.variantId,
    namespace: OMNIBUS_METAFIELD_NAMESPACE,
    key: OMNIBUS_METAFIELD_KEY,
    type: 'json' as const,
    value: JSON.stringify({
      lowestPrice30d: r.lowestPrice30d,
      currency: r.currency,
      recordedAt: r.lowestRecordedAt ?? nowIso,
      compliant: r.status !== 'violation',
      windowDays: OMNIBUS_WINDOW_DAYS,
    }),
  }));
}

export async function syncOmnibusMetafieldsToShopify(
  shop: string,
  accessToken: string,
  records: readonly OmnibusLedgerViewRecord[],
  nowIso = new Date().toISOString(),
  preferredCurrency?: string,
): Promise<OmnibusMetafieldSyncResult> {
  const inputs = buildOmnibusMetafieldsSetInputs(records, nowIso, preferredCurrency);
  if (inputs.length === 0) {
    return { syncedCount: 0, batchCount: 0, userErrors: [] };
  }

  const batches = chunkArray(inputs, OMNIBUS_METAFIELD_BATCH_SIZE);
  const mutation = `
    mutation OmnibusMetafieldsSet($metafields: [MetafieldsSetInput!]!) {
      metafieldsSet(metafields: $metafields) {
        metafields {
          id
          namespace
          key
        }
        userErrors {
          field
          message
          code
        }
      }
    }
  `;

  let syncedCount = 0;
  const userErrors: Array<{ field?: string[]; message: string }> = [];

  await runConcurrent(batches, METAFIELD_CONCURRENCY, async (batch) => {
    const res = await shopifyGraphql<{
      metafieldsSet: {
        metafields: Array<{ id: string; namespace: string; key: string }> | null;
        userErrors: Array<{ field?: string[] | null; message: string; code?: string | null }>;
      };
    }>(shop, accessToken, mutation, { metafields: batch });

    const payload = res.metafieldsSet;
    const errs = payload.userErrors ?? [];
    if (errs.length > 0) {
      for (const e of errs) {
        userErrors.push({
          field: e.field ? [...e.field] : undefined,
          message: e.code ? `[${e.code}] ${e.message}` : e.message,
        });
      }
    }
    const createdCount = Array.isArray(payload.metafields)
      ? payload.metafields.length
      : errs.length === 0
        ? batch.length
        : 0;
    syncedCount += createdCount;
  });

  return {
    syncedCount,
    batchCount: batches.length,
    userErrors,
  };
}

export function createDemoOmnibusLedger(
  shop: string,
  variants: readonly ProductVariant[],
  currency = 'USD',
  nowMs = Date.now(),
): OmnibusLedgerRecord[] {
  const daysAgo = (days: number) => new Date(nowMs - days * DAY_MS).toISOString();
  const normalizedCurrency = normalizeOmnibusCurrency(currency);

  return variants.map((v, idx) => {
    const entries: OmnibusPriceEntry[] = [];
    if (v.compareAtPrice !== null && v.compareAtPrice > v.price) {
      if (idx % 3 === 0) {
        // Violation: flash sale dip inside last 30 days was lower than current compare-at price
        const dipPrice = Number(Math.max(1, v.price * 0.96).toFixed(2));
        entries.push(
          { price: v.compareAtPrice, recordedAt: daysAgo(27), source: 'baseline' },
          { price: dipPrice, recordedAt: daysAgo(14), source: 'flash_sale' },
          { price: v.price, recordedAt: daysAgo(2), source: 'bulk_edit' },
        );
      } else if (idx % 3 === 1) {
        // Compliant: compare-at matches lowest 30-day prior price before current sale
        entries.push(
          { price: v.compareAtPrice, recordedAt: daysAgo(24), source: 'baseline' },
          { price: v.compareAtPrice, recordedAt: daysAgo(10), source: 'baseline' },
        );
      } else {
        // Insufficient history: only observation is 38 days old (retained in 45d store, outside 30d window)
        entries.push({ price: v.compareAtPrice, recordedAt: daysAgo(38), source: 'baseline' });
      }
    } else {
      entries.push({ price: v.price, recordedAt: daysAgo(20 - (idx % 12)), source: 'baseline' });
    }

    const pruned = pruneOmnibusEntries(entries, nowMs);
    const stats = computeOmnibusWindowStats(pruned, nowMs);
    return {
      shop,
      variantId: v.id,
      productId: v.productId,
      currency: normalizedCurrency,
      title: v.productTitle,
      variantTitle: v.variantTitle,
      sku: v.sku,
      lowestPrice30d: stats.lowestPrice30d,
      lowestRecordedAt: stats.lowestRecordedAt,
      latestPrice: v.price,
      latestCompareAtPrice: v.compareAtPrice,
      observationCount: stats.observationCount,
      entries: pruned,
      updatedAt: new Date(nowMs).toISOString(),
    };
  });
}
