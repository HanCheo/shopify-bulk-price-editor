import crypto from 'node:crypto';
import {
  extractOmnibusObservations,
  filterVariants,
  getCurrencyDecimals,
  roundMoney,
  roundNonNegativeMoney,
} from './engine.js';
import {
  computeAutoMarketPrice,
  pushShopifyMarketFixedPrices,
} from './markets.js';
import { safeRecordOmnibusObservations } from './omnibusLedger.js';
import {
  getCatalogForShop,
  getMarketsForShop,
  invalidateCatalogCache,
  isPlanEnforced,
  pruneShopSnapshots,
} from './scheduler.js';
import { PLAN_LIMITS, getValidAccessToken, normalizePlan } from './shopify.js';
import type { Store } from './store.js';
import {
  PlanLimitError,
  ValidationError,
  type MarketCatalogInfo,
  type MarketRoundingMode,
  type MarketsMarginLockInput,
  type MarketsMarginLockItem,
  type MarketsMarginLockSummary,
  type PriceJob,
  type ProductVariant,
  type SnapshotItem,
} from './types.js';

const VALID_ROUNDING_MODES = new Set<MarketRoundingMode>([
  'none',
  'dot99',
  'dot95',
  'dot00',
  'krw900',
  'jpy980',
]);

export interface NormalizedMarginLockInput {
  marketId?: string;
  priceListId?: string;
  currency: string;
  fxRate: number;
  vatPct: number;
  taxInclusive: boolean;
  intlShippingCost: number;
  intlShippingInBase: boolean;
  paymentFeePct: number;
  fixedFeeLocal: number;
  targetNetMarginPct: number;
  rounding: MarketRoundingMode;
}

export function validateMarginLockInput(
  raw: Partial<MarketsMarginLockInput> | undefined | null,
  fallbackCurrency = 'USD',
): NormalizedMarginLockInput {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) {
    throw new ValidationError('Margin lock configuration object is required');
  }

  const fxRate = Number(raw.fxRate);
  if (!Number.isFinite(fxRate) || fxRate <= 0 || fxRate > 1_000_000) {
    throw new ValidationError('fxRate must be a positive finite number');
  }

  const vatPct = raw.vatPct === undefined ? 0 : Number(raw.vatPct);
  if (!Number.isFinite(vatPct) || vatPct < 0 || vatPct >= 100) {
    throw new ValidationError('vatPct must be between 0 and 99.99');
  }

  const taxInclusive = Boolean(raw.taxInclusive);

  const intlShippingCost = raw.intlShippingCost === undefined ? 0 : Number(raw.intlShippingCost);
  if (!Number.isFinite(intlShippingCost) || intlShippingCost < 0) {
    throw new ValidationError('intlShippingCost must be a non-negative finite number');
  }

  const paymentFeePct = raw.paymentFeePct === undefined ? 2.9 : Number(raw.paymentFeePct);
  if (!Number.isFinite(paymentFeePct) || paymentFeePct < 0 || paymentFeePct >= 100) {
    throw new ValidationError('paymentFeePct must be between 0 and 99.99');
  }

  const fixedFeeLocal = raw.fixedFeeLocal === undefined ? 0 : Number(raw.fixedFeeLocal);
  if (!Number.isFinite(fixedFeeLocal) || fixedFeeLocal < 0) {
    throw new ValidationError('fixedFeeLocal must be a non-negative finite number');
  }

  const targetNetMarginPct = Number(raw.targetNetMarginPct);
  if (!Number.isFinite(targetNetMarginPct) || targetNetMarginPct < 0 || targetNetMarginPct >= 100) {
    throw new ValidationError('targetNetMarginPct must be between 0 and 99.99');
  }

  const rounding = (raw.rounding ?? 'none') as MarketRoundingMode;
  if (!VALID_ROUNDING_MODES.has(rounding)) {
    throw new ValidationError(
      'rounding must be one of none, dot99, dot95, dot00, krw900, jpy980',
    );
  }

  // Verify mathematical feasibility: netRev*(1 - m) - gross*f must have positive coefficient.
  const v = vatPct / 100;
  const f = paymentFeePct / 100;
  const m = targetNetMarginPct / 100;
  const denom = taxInclusive ? (1 - m) / (1 + v) - f : 1 - m - f * (1 + v);
  if (denom <= 1e-6) {
    throw new ValidationError(
      `Impossible margin target: targetNetMarginPct (${targetNetMarginPct}%), paymentFeePct (${paymentFeePct}%), and vatPct (${vatPct}%) leave no positive margin denominator`,
    );
  }

  const currency = (raw.currency?.trim() || fallbackCurrency || 'USD').toUpperCase();

  return {
    marketId: raw.marketId?.trim() || undefined,
    priceListId: raw.priceListId?.trim() || undefined,
    currency,
    fxRate,
    vatPct,
    taxInclusive,
    intlShippingCost,
    intlShippingInBase: Boolean(raw.intlShippingInBase),
    paymentFeePct,
    fixedFeeLocal,
    targetNetMarginPct,
    rounding,
  };
}

/**
 * Always rounds UP to the next psychological ending >= rawPrice so net margin never dips below floor.
 */
export function roundUpPsychological(
  rawPrice: number,
  rounding: MarketRoundingMode,
  currencyCode: string,
): number {
  const safeRaw = Math.max(0, rawPrice);
  const eps = 1e-9;

  switch (rounding) {
    case 'none': {
      const decimals = getCurrencyDecimals(currencyCode);
      const factor = 10 ** decimals;
      const minVal = 1 / factor;
      return Math.max(minVal, Math.ceil((safeRaw - eps) * factor) / factor);
    }
    case 'dot99': {
      if (getCurrencyDecimals(currencyCode) === 0) {
        return Math.max(1, Math.ceil(safeRaw - eps));
      }
      const whole = Math.floor(Math.max(0, safeRaw - eps));
      const candidate = whole + 0.99;
      return Number((candidate + eps >= safeRaw ? candidate : whole + 1.99).toFixed(2));
    }
    case 'dot95': {
      if (getCurrencyDecimals(currencyCode) === 0) {
        return Math.max(1, Math.ceil(safeRaw - eps));
      }
      const whole = Math.floor(Math.max(0, safeRaw - eps));
      const candidate = whole + 0.95;
      return Number((candidate + eps >= safeRaw ? candidate : whole + 1.95).toFixed(2));
    }
    case 'dot00': {
      return Math.max(1, Math.ceil(safeRaw - eps));
    }
    case 'krw900': {
      const base = Math.floor(Math.max(0, safeRaw - eps) / 1000) * 1000;
      const candidate = base + 900;
      return candidate + eps >= safeRaw ? candidate : base + 1900;
    }
    case 'jpy980': {
      const base = Math.floor(Math.max(0, safeRaw - eps) / 1000) * 1000;
      const candidate = base + 980;
      return candidate + eps >= safeRaw ? candidate : base + 1980;
    }
  }
}

export function solveVariantMarginLock(
  variant: ProductVariant,
  params: NormalizedMarginLockInput,
  market?: MarketCatalogInfo | null,
  storeCurrencyCode = 'USD',
): MarketsMarginLockItem {
  const currency = params.currency;
  const intlShippingLocal = params.intlShippingInBase
    ? params.intlShippingCost * params.fxRate
    : params.intlShippingCost;

  const existingFixed = market?.fixedPrices[variant.id];
  const prevMarketFixed = existingFixed?.originType === 'FIXED';
  const isCrossCurrency =
    Boolean(market) &&
    market!.currencyCode.toUpperCase() !== storeCurrencyCode.toUpperCase();
  const currentMarketPrice = existingFixed
    ? existingFixed.price
    : market && !isCrossCurrency
      ? computeAutoMarketPrice(variant.price, market)
      : null;

  if (variant.unitCost === null || !Number.isFinite(variant.unitCost)) {
    return {
      variantId: variant.id,
      productId: variant.productId,
      productTitle: variant.productTitle,
      variantTitle: variant.variantTitle,
      sku: variant.sku,
      basePrice: variant.price,
      unitCostBase: null,
      unitCostLocal: null,
      currentMarketPrice,
      prevMarketFixed,
      rawMinPrice: null,
      lockedPrice: null,
      netRevenueLocal: null,
      vatAmountLocal: null,
      paymentFeeLocal: null,
      intlShippingLocal: roundNonNegativeMoney(intlShippingLocal, currency),
      netProfitLocal: null,
      netMarginPct: null,
      meetsTarget: false,
      missingCost: true,
    };
  }

  const v = params.vatPct / 100;
  const f = params.paymentFeePct / 100;
  const m = params.targetNetMarginPct / 100;
  const cogsLocal = variant.unitCost * params.fxRate;
  const totalFixedCosts = cogsLocal + intlShippingLocal + params.fixedFeeLocal;

  const denom = params.taxInclusive
    ? (1 - m) / (1 + v) - f
    : 1 - m - f * (1 + v);
  if (denom <= 1e-6) {
    throw new ValidationError(
      'Impossible margin target: denominator must be greater than 0',
    );
  }

  const rawMinExact = totalFixedCosts / denom;
  const decimals = getCurrencyDecimals(currency);
  const factor = 10 ** decimals;
  const minUnit = 1 / factor;
  const rawMinPrice = Math.max(minUnit, Math.ceil((rawMinExact - 1e-9) * factor) / factor);
  const lockedPrice = roundUpPsychological(Math.max(minUnit, rawMinExact), params.rounding, currency);

  const customerCharged = params.taxInclusive ? lockedPrice : lockedPrice * (1 + v);
  const netRevenueLocal = params.taxInclusive ? lockedPrice / (1 + v) : lockedPrice;
  const vatAmountLocal = customerCharged - netRevenueLocal;
  const paymentFeeLocal = customerCharged * f + params.fixedFeeLocal;
  const netProfitLocal = netRevenueLocal - cogsLocal - paymentFeeLocal - intlShippingLocal;
  const netMarginPct = netRevenueLocal > 0 ? (netProfitLocal / netRevenueLocal) * 100 : -100;

  return {
    variantId: variant.id,
    productId: variant.productId,
    productTitle: variant.productTitle,
    variantTitle: variant.variantTitle,
    sku: variant.sku,
    basePrice: variant.price,
    unitCostBase: variant.unitCost,
    unitCostLocal: roundNonNegativeMoney(cogsLocal, currency),
    currentMarketPrice,
    prevMarketFixed,
    rawMinPrice: roundMoney(rawMinPrice, currency),
    lockedPrice,
    netRevenueLocal: Number(netRevenueLocal.toFixed(Math.max(2, decimals))),
    vatAmountLocal: Number(vatAmountLocal.toFixed(Math.max(2, decimals))),
    paymentFeeLocal: Number(paymentFeeLocal.toFixed(Math.max(2, decimals))),
    intlShippingLocal: roundNonNegativeMoney(intlShippingLocal, currency),
    netProfitLocal: Number(netProfitLocal.toFixed(Math.max(2, decimals))),
    netMarginPct: Number(netMarginPct.toFixed(2)),
    meetsTarget: netMarginPct >= params.targetNetMarginPct - 1e-4,
    missingCost: false,
  };
}

export function previewMarketsMarginLock(
  variants: ProductVariant[],
  rawInput: MarketsMarginLockInput,
  market?: MarketCatalogInfo | null,
  storeCurrencyCode = 'USD',
): {
  params: NormalizedMarginLockInput;
  items: MarketsMarginLockItem[];
  summary: MarketsMarginLockSummary;
} {
  const params = validateMarginLockInput(rawInput, market?.currencyCode ?? storeCurrencyCode);
  const targets = rawInput.filter ? filterVariants(variants, rawInput.filter) : variants;
  const items = targets.map((v) =>
    solveVariantMarginLock(v, params, market, storeCurrencyCode),
  );
  const lockable = items.filter((item) => !item.missingCost && item.netMarginPct !== null);
  const avgNetMarginPct =
    lockable.length > 0
      ? Number(
          (
            lockable.reduce((acc, item) => acc + (item.netMarginPct ?? 0), 0) / lockable.length
          ).toFixed(2),
        )
      : null;
  const minNetMarginPct =
    lockable.length > 0
      ? Math.min(...lockable.map((item) => item.netMarginPct ?? Infinity))
      : null;

  return {
    params,
    items,
    summary: {
      totalVariants: items.length,
      lockableCount: lockable.length,
      missingCostCount: items.length - lockable.length,
      avgNetMarginPct,
      minNetMarginPct,
      currency: params.currency,
      fxRate: params.fxRate,
      vatPct: params.vatPct,
      taxInclusive: params.taxInclusive,
      rounding: params.rounding,
    },
  };
}

function summarizeMarginLockRule(
  market: MarketCatalogInfo,
  params: NormalizedMarginLockInput,
): string {
  const taxLabel = params.taxInclusive ? `VAT ${params.vatPct}% incl.` : `VAT ${params.vatPct}% excl.`;
  const parts = [
    `${market.title} (${params.currency})`,
    `Margin Lock >=${params.targetNetMarginPct}%`,
    `FX ${params.fxRate}`,
    taxLabel,
  ];
  if (params.rounding !== 'none') {
    parts.push(params.rounding);
  }
  return parts.join(' · ');
}

function findTargetMarket(
  markets: MarketCatalogInfo[],
  input: MarketsMarginLockInput,
): MarketCatalogInfo | null {
  if (input.priceListId) {
    const byPl = markets.find((m) => m.priceListId === input.priceListId);
    if (byPl) return byPl;
  }
  if (input.marketId) {
    const byId = markets.find(
      (m) => m.id === input.marketId || m.priceListId === input.marketId,
    );
    if (byId) return byId;
  }
  return null;
}

export async function previewMarketsMarginLockForShop(
  store: Store,
  shop: string,
  input: MarketsMarginLockInput,
  sessionToken?: string,
): Promise<{
  market: { id: string; title: string; priceListId: string; currencyCode: string };
  summary: MarketsMarginLockSummary;
  items: MarketsMarginLockItem[];
}> {
  const [{ variants, currencyCode: storeCurrencyCode }, { markets }] = await Promise.all([
    getCatalogForShop(store, shop, sessionToken),
    getMarketsForShop(store, shop, sessionToken),
  ]);
  const market = findTargetMarket(markets, input);
  if (!market) {
    throw new ValidationError('Selected market price list was not found');
  }
  const result = previewMarketsMarginLock(
    variants,
    { ...input, currency: input.currency || market.currencyCode },
    market,
    storeCurrencyCode,
  );
  return {
    market: {
      id: market.id,
      title: market.title,
      priceListId: market.priceListId,
      currencyCode: market.currencyCode,
    },
    summary: result.summary,
    items: result.items,
  };
}

export async function applyMarketsMarginLockJob(
  store: Store,
  params: {
    shop: string;
    input: MarketsMarginLockInput;
    sessionToken?: string;
  },
): Promise<{ job: PriceJob; summary: MarketsMarginLockSummary }> {
  const session = await store.getShop(params.shop, { bypassCache: true });
  const plan = normalizePlan(session?.plan);
  const limits = PLAN_LIMITS[plan];

  if (
    isPlanEnforced() &&
    params.shop !== 'demo-sandbox.myshopify.com' &&
    !limits.allowMarketPrices
  ) {
    throw new PlanLimitError(
      'Shopify Markets Margin-Lock requires Inkbevel Bulk Editor Scale.',
    );
  }

  const [{ variants, connected, currencyCode: storeCurrencyCode }, { markets }] = await Promise.all([
    getCatalogForShop(store, params.shop, params.sessionToken),
    getMarketsForShop(store, params.shop, params.sessionToken),
  ]);
  const market = findTargetMarket(markets, params.input);
  if (!market) {
    throw new ValidationError('Selected market price list was not found');
  }

  const preview = previewMarketsMarginLock(
    variants,
    { ...params.input, currency: market.currencyCode },
    market,
    storeCurrencyCode,
  );

  const lockableItems = preview.items.filter(
    (item) => !item.missingCost && item.lockedPrice !== null,
  );
  if (lockableItems.length === 0) {
    throw new ValidationError(
      'No matching variants with unit cost (COGS) were found to lock market prices.',
    );
  }

  if (
    isPlanEnforced() &&
    params.shop !== 'demo-sandbox.myshopify.com' &&
    lockableItems.length > limits.maxVariantsPerJob
  ) {
    throw new PlanLimitError(
      `${limits.name} allows up to ${limits.maxVariantsPerJob.toLocaleString()} variants per job (${lockableItems.length.toLocaleString()} matched). Upgrade your plan to run larger jobs.`,
    );
  }

  const isCrossCurrency =
    market.currencyCode.toUpperCase() !== storeCurrencyCode.toUpperCase();
  const variantById = new Map(variants.map((v) => [v.id, v]));
  const snapshots: SnapshotItem[] = lockableItems.map((item) => {
    const variant = variantById.get(item.variantId)!;
    const existing = market.fixedPrices[variant.id];
    const prevMarketFixed = existing?.originType === 'FIXED';
    const prevPrice = existing ? existing.price : item.currentMarketPrice ?? 0;
    const prevCompareAt = existing ? existing.compareAtPrice : null;
    const newCompareAt =
      prevCompareAt !== null && prevCompareAt > item.lockedPrice! ? prevCompareAt : null;

    return {
      productId: variant.productId,
      variantId: variant.id,
      productTitle: variant.productTitle,
      variantTitle: variant.variantTitle,
      prevPrice,
      newPrice: item.lockedPrice!,
      prevCompareAt,
      newCompareAt,
      prevCost: variant.unitCost,
      newCost: variant.unitCost,
      prevTags: variant.tags,
      newTags: variant.tags,
      prevMarketFixed,
      newMarketFixed: true,
      fxUnavailable: (!existing && isCrossCurrency) || undefined,
    };
  });

  const ruleSummary = summarizeMarginLockRule(market, preview.params);
  const title =
    params.input.title?.trim() ||
    `${market.title} Margin Lock (>=${preview.params.targetNetMarginPct}%)`;

  if (connected && snapshots.length > 0) {
    const mutatedIds = new Set<string>();
    try {
      const accessToken = await getValidAccessToken(store, params.shop, params.sessionToken);
      await pushShopifyMarketFixedPrices(
        params.shop,
        accessToken,
        market.priceListId,
        market.currencyCode,
        snapshots.map((s) => ({
          variantId: s.variantId,
          price: s.newPrice,
          compareAtPrice: s.newCompareAt,
        })),
        (ids) => {
          for (const id of ids) mutatedIds.add(id);
        },
      );
      invalidateCatalogCache(params.shop);
    } catch (err) {
      const partialSnapshots =
        mutatedIds.size > 0 ? snapshots.filter((s) => mutatedIds.has(s.variantId)) : [];
      if (partialSnapshots.length > 0) invalidateCatalogCache(params.shop);
      if (partialSnapshots.length > 0) {
        const partialJob: PriceJob = {
          id: `job_${crypto.randomBytes(6).toString('hex')}`,
          shop: params.shop,
          kind: 'market_price',
          title: `${title} (Partial)`,
          ruleSummary: `${ruleSummary} · Partial failure (${partialSnapshots.length}/${snapshots.length} applied): ${(err as Error).message}`,
          status: 'applied',
          affectedCount: partialSnapshots.length,
          hasSnapshot: true,
          snapshotCount: partialSnapshots.length,
          createdAt: new Date().toISOString(),
          revertedAt: null,
          marketMeta: {
            priceListId: market.priceListId,
            marketTitle: market.title,
            currencyCode: market.currencyCode,
          },
          snapshots: partialSnapshots,
        };
        try {
          await store.createJob(partialJob, limits.snapshotRetentionDays);
          await pruneShopSnapshots(store, params.shop);
        } catch (saveErr) {
          console.error(
            `[markets-margin-lock] failed to persist partial rollback job ${partialJob.id}:`,
            saveErr,
          );
        }
        throw new Error(
          `${(err as Error).message} (partial rollback snapshot ${partialJob.id} saved for ${partialSnapshots.length}/${snapshots.length} variants)`,
        );
      }
      throw err;
    }
  } else if (snapshots.length > 0) {
    const updatedMarkets = markets.map((m) => {
      if (m.priceListId !== market.priceListId) return m;
      const nextFixed = { ...m.fixedPrices };
      for (const s of snapshots) {
        nextFixed[s.variantId] = {
          variantId: s.variantId,
          price: s.newPrice,
          compareAtPrice: s.newCompareAt,
          originType: 'FIXED',
        };
      }
      return { ...m, fixedPrices: nextFixed };
    });
    await store.saveDemoMarkets(updatedMarkets);
  }

  const job: PriceJob = {
    id: `job_${crypto.randomBytes(6).toString('hex')}`,
    shop: params.shop,
    kind: 'market_price',
    title,
    ruleSummary,
    status: 'applied',
    affectedCount: snapshots.length,
    hasSnapshot: snapshots.length > 0,
    snapshotCount: snapshots.length,
    createdAt: new Date().toISOString(),
    revertedAt: null,
    marketMeta: {
      priceListId: market.priceListId,
      marketTitle: market.title,
      currencyCode: market.currencyCode,
    },
    snapshots,
  };
  await store.createJob(job, limits.snapshotRetentionDays);
  await pruneShopSnapshots(store, params.shop);
  if (snapshots.length > 0) {
    const skuByVariantId = new Map(variants.map((v) => [v.id, v.sku]));
    await safeRecordOmnibusObservations(
      store,
      params.shop,
      extractOmnibusObservations(snapshots, {
        source: 'bulk_edit',
        direction: 'apply',
        currency: market.currencyCode,
        recordedAt: job.createdAt,
        skuByVariantId,
      }),
    );
  }
  return { job, summary: preview.summary };
}
