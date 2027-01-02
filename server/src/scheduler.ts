import crypto from 'node:crypto';
import { setTimeout as sleep } from 'node:timers/promises';
import { createDemoStoreDiscounts } from './demoCatalog.js';
import {
  clampToCharmFloor,
  computeCatalogChange,
  computeInventoryChange,
  computePriceChange,
  computeTagChange,
  extractOmnibusObservations,
  filterVariants,
  getFilterCollections,
  normalizeCompareAt,
  summarizeCatalogRule,
  summarizeInventoryRule,
  summarizePriceRule,
  summarizeTagRule,
} from './engine.js';
import { previewCsvImport } from './csv.js';
import { safeRecordOmnibusObservations } from './omnibusLedger.js';
import {
  autoDiscountToStoreDiscount,
  evaluateVariantWithDiscounts,
  fetchShopifyMarginAuditDiscounts,
  normalizeMarginAuditAssumptions,
  runMarginAudit,
  simulateDraftDiscount,
  type CollectionMembershipMap,
  type MarginAuditScanOptions,
} from './marginAudit.js';
import { runMarginDriftTick } from './marginDriftMonitor.js';
import {
  computeMarketPriceSnapshot,
  deleteShopifyMarketFixedPrices,
  fetchShopifyMarkets,
  pushShopifyMarketFixedPrices,
  summarizeMarketPriceRule,
} from './markets.js';
import {
  PLAN_LIMITS,
  fetchShopifyInventoryAtLocation,
  fetchShopifyLocations,
  fetchShopifyProducts,
  getValidAccessToken,
  normalizePlan,
  pushShopifyInventoryAdjustQuantities,
  pushShopifyInventoryCosts,
  pushShopifyInventorySetQuantities,
  pushShopifyProductCatalogUpdates,
  pushShopifyProductTags,
  pushShopifyVariantPrices,
} from './shopify.js';
import type { Store } from './store.js';
import {
  ConflictError,
  PlanLimitError,
  ValidationError,
  type CatalogRule,
  type CsvGuardrailOptions,
  type DiscountDraftInput,
  type DiscountSimulationResult,
  type FilterSpec,
  type InventoryRule,
  type JobRuleConfig,
  type MarginAuditScanResult,
  type MarketCatalogInfo,
  type MarketPriceRule,
  type PlanLimits,
  type PriceJob,
  type PriceRule,
  type ProductHistoryEntry,
  type ProductVariant,
  type ScheduledSale,
  type ShopifyLocation,
  type SnapshotItem,
  type StoreDiscount,
  type TagRule,
} from './types.js';

const DEMO_LOCATIONS: ShopifyLocation[] = [
  { id: 'gid://shopify/Location/7001', name: 'Main Warehouse (Brooklyn)', isActive: true },
  { id: 'gid://shopify/Location/7002', name: 'SoHo Flagship Store', isActive: true },
];

const OMNIBUS_PRICE_JOB_KINDS = new Set<PriceJob['kind']>([
  'price',
  'flash_sale',
  'csv_import',
  'market_price',
]);

// Diff exact tag strings so case-only replacements emit both remove(oldCase) and add(newCase).
function diffProductTags(
  fromTags: readonly string[],
  toTags: readonly string[],
): { add: string[]; remove: string[] } {
  const fromExact = new Set(fromTags);
  const toExact = new Set(toTags);
  return {
    add: toTags.filter((t) => !fromExact.has(t)),
    remove: fromTags.filter((t) => !toExact.has(t)),
  };
}

function applyPartialTagMutations(
  startTags: readonly string[],
  entry: { added: ReadonlySet<string>; removed: ReadonlySet<string> },
): string[] {
  const out = startTags.filter((t) => !entry.removed.has(t));
  const outExact = new Set(out);
  for (const t of entry.added) {
    if (!outExact.has(t)) {
      out.push(t);
      outExact.add(t);
    }
  }
  return out;
}

function computePriceSnapshotsWithStacking(
  targets: readonly ProductVariant[],
  rule: PriceRule,
  currencyCode: string,
  stackContext: {
    discounts: StoreDiscount[];
    collectionMembership: CollectionMembershipMap;
  } | null,
): SnapshotItem[] {
  return targets.map((v) => {
    const baseDiff = computePriceChange(v, rule, currencyCode);
    if (!stackContext || !rule.marginFloorPct || baseDiff.newCost === null) {
      return baseDiff;
    }
    const audit = evaluateVariantWithDiscounts(
      v,
      stackContext.discounts,
      {
        feePct: rule.paymentFeePct ?? 0,
        fixedFee: (rule.paymentFeeFixed ?? 0) + (rule.shippingCost ?? 0),
        shippingCost: 0,
        minMarginPct: rule.marginFloorPct,
        includeScheduled: false,
        rounding: 'none',
      },
      currencyCode,
      stackContext.collectionMembership,
      baseDiff.unclampedPrice ?? baseDiff.newPrice,
      baseDiff.newCost,
    );
    const unclamped = baseDiff.unclampedPrice ?? baseDiff.newPrice;
    if (audit.recommendedSafePrice === null) {
      return {
        ...baseDiff,
        newPrice: v.price,
        newCompareAt: v.compareAtPrice,
        newCost: v.unitCost,
        guardrail: 'skipped' as const,
      };
    }
    if (unclamped >= audit.recommendedSafePrice - 1e-6) {
      return baseDiff;
    }
    if ((rule.marginFloorMode ?? 'clamp') === 'skip') {
      return {
        ...baseDiff,
        newPrice: v.price,
        newCompareAt: v.compareAtPrice,
        newCost: v.unitCost,
        guardrail: 'skipped' as const,
      };
    }
    const clampedPrice = clampToCharmFloor(
      audit.recommendedSafePrice,
      rule.rounding,
      currencyCode,
    );
    const newCompareAt = normalizeCompareAt(
      rule.compareAtMode === 'move_current'
        ? v.price > clampedPrice
          ? v.price
          : v.compareAtPrice
        : rule.compareAtMode === 'clear'
          ? null
          : rule.compareAtMode === 'add_pct'
            ? clampToCharmFloor(
                clampedPrice * (1 + (rule.compareAtPct ?? 25) / 100),
                rule.rounding,
                currencyCode,
              )
            : v.compareAtPrice,
      clampedPrice,
      rule.compareAtMode,
      rule.rounding,
      currencyCode,
    );
    return {
      ...baseDiff,
      newPrice: clampedPrice,
      newCompareAt,
      guardrail: 'clamped' as const,
    };
  });
}

function sanitizeFilterForConfig(filter?: FilterSpec): Partial<FilterSpec> | undefined {
  if (!filter || typeof filter !== 'object') return undefined;
  const out: Partial<FilterSpec> = {};
  if (filter.search) out.search = filter.search;
  const activeCollections = getFilterCollections(filter);
  if (activeCollections.length > 0) {
    out.collections = activeCollections;
    if (activeCollections.length === 1) out.collection = activeCollections[0];
  }
  if (filter.vendor) out.vendor = filter.vendor;
  if (filter.productType) out.productType = filter.productType;
  if (filter.status) out.status = filter.status;
  if (filter.tag) out.tag = filter.tag;
  if (Array.isArray(filter.tags) && filter.tags.length > 0) out.tags = [...filter.tags];
  if (filter.tagMatchMode && filter.tagMatchMode !== 'any') out.tagMatchMode = filter.tagMatchMode;
  if (filter.excludeTag) out.excludeTag = filter.excludeTag;
  if (filter.minPrice !== undefined && filter.minPrice !== '') out.minPrice = filter.minPrice;
  if (filter.maxPrice !== undefined && filter.maxPrice !== '') out.maxPrice = filter.maxPrice;
  if (filter.minInventory !== undefined && filter.minInventory !== '') {
    out.minInventory = filter.minInventory;
  }
  if (filter.maxInventory !== undefined && filter.maxInventory !== '') {
    out.maxInventory = filter.maxInventory;
  }
  if (filter.minMarginPct !== undefined && filter.minMarginPct !== '') {
    out.minMarginPct = filter.minMarginPct;
  }
  if (filter.maxMarginPct !== undefined && filter.maxMarginPct !== '') {
    out.maxMarginPct = filter.maxMarginPct;
  }
  if (filter.hasCompareAt) out.hasCompareAt = filter.hasCompareAt;
  return Object.keys(out).length > 0 ? out : undefined;
}

export function isPlanEnforced(): boolean {
  return Boolean(process.env.SHOPIFY_API_KEY?.trim());
}

function currentUsageMonth(): string {
  return new Date().toISOString().slice(0, 7);
}

async function getShopLimits(store: Store, shop: string): Promise<PlanLimits> {
  const session = await store.getShop(shop, { bypassCache: true });
  return PLAN_LIMITS[normalizePlan(session?.plan)];
}

interface QuotaReservation {
  month: string;
  reserved: number;
}

async function reserveJobQuota(
  store: Store,
  shop: string,
  targetCount: number,
  jobTotalCount = targetCount,
): Promise<QuotaReservation> {
  const month = currentUsageMonth();
  const enforced = isPlanEnforced();
  const session = await store.getShop(shop, { bypassCache: true });
  const limits = PLAN_LIMITS[normalizePlan(session?.plan)];

  if (enforced && jobTotalCount > limits.maxVariantsPerJob) {
    throw new PlanLimitError(
      `${limits.name} allows up to ${limits.maxVariantsPerJob.toLocaleString()} variants per job (${jobTotalCount.toLocaleString()} matched). Upgrade your plan to run larger jobs.`,
    );
  }

  if (targetCount <= 0 || !session) {
    return { month, reserved: 0 };
  }

  const limit = enforced ? limits.monthlyVariantLimit : null;
  const res = await store.reserveMonthlyUsage(shop, month, 1, limit);
  if (!res.allowed) {
    throw new PlanLimitError(
      `${limits.name} includes ${(limits.monthlyVariantLimit ?? 0).toLocaleString()} monthly edits (${res.used.toLocaleString()}/${(limits.monthlyVariantLimit ?? 0).toLocaleString()} used in ${month}). Upgrade to Inkbevel Bulk Editor Growth ($9.99/mo) for unlimited monthly edits.`,
    );
  }
  return { month, reserved: 1 };
}

async function releaseJobQuota(
  store: Store,
  shop: string,
  quota: QuotaReservation,
  appliedCount: number,
): Promise<void> {
  if (quota.reserved <= 0 || appliedCount > 0) return;
  await store.releaseMonthlyUsage(shop, quota.month, quota.reserved).catch((err) => {
    console.error(`[quota] failed to release ${quota.reserved} reserved edit for ${shop}:`, err);
  });
}

function applySnapshotsToVariants(
  variants: ProductVariant[],
  snapshots: SnapshotItem[],
): ProductVariant[] {
  const byId = new Map(snapshots.map((s) => [s.variantId, s]));
  return variants.map((v) => {
    const s = byId.get(v.id);
    return s
      ? { ...v, price: s.newPrice, compareAtPrice: s.newCompareAt, unitCost: s.newCost }
      : v;
  });
}

function buildPartialPriceSnapshots(
  snapshots: SnapshotItem[],
  mutatedPrices: Set<string>,
  mutatedCosts: Set<string>,
): SnapshotItem[] {
  const partial: SnapshotItem[] = [];
  for (const s of snapshots) {
    const priceMutated = mutatedPrices.has(s.variantId);
    const costMutated = Boolean(s.inventoryItemId && mutatedCosts.has(s.inventoryItemId));
    if (!priceMutated && !costMutated) continue;
    partial.push({
      ...s,
      ...(priceMutated ? {} : { newPrice: s.prevPrice, newCompareAt: s.prevCompareAt }),
      ...(costMutated ? {} : { newCost: s.prevCost }),
    });
  }
  return partial;
}

async function applyPriceSnapshotsToTarget(
  shop: string,
  accessToken: string | null,
  variants: ProductVariant[],
  snapshots: SnapshotItem[],
  direction: 'apply' | 'revert',
  callbacks?: {
    onPriceBatch?: (variantIds: string[]) => void;
    onCostItem?: (inventoryItemId: string) => void;
  },
  currencyCode?: string,
): Promise<ProductVariant[] | null> {
  if (snapshots.length === 0) return null;
  if (accessToken) {
    const priceUpdates = snapshots
      .filter((s) => s.newPrice !== s.prevPrice || s.newCompareAt !== s.prevCompareAt)
      .map((s) => ({
        productId: s.productId,
        variantId: s.variantId,
        price: direction === 'apply' ? s.newPrice : s.prevPrice,
        compareAtPrice: direction === 'apply' ? s.newCompareAt : s.prevCompareAt,
      }));
    if (priceUpdates.length > 0) {
      await pushShopifyVariantPrices(
        shop,
        accessToken,
        priceUpdates,
        callbacks?.onPriceBatch,
        currencyCode,
      );
    }

    const costUpdates = snapshots
      .filter((s) => {
        if (s.newCost === s.prevCost || !s.inventoryItemId) return false;
        return direction === 'apply' ? s.newCost !== null : true;
      })
      .map((s) => ({
        inventoryItemId: s.inventoryItemId!,
        cost: direction === 'apply' ? s.newCost : s.prevCost,
      }));
    if (costUpdates.length > 0) {
      await pushShopifyInventoryCosts(
        shop,
        accessToken,
        costUpdates,
        callbacks?.onCostItem,
        currencyCode,
      );
    }
    return null;
  }

  const byId = new Map(snapshots.map((s) => [s.variantId, s]));
  return variants.map((v) => {
    const s = byId.get(v.id);
    if (!s) return v;
    return direction === 'apply'
      ? { ...v, price: s.newPrice, compareAtPrice: s.newCompareAt, unitCost: s.newCost }
      : { ...v, price: s.prevPrice, compareAtPrice: s.prevCompareAt, unitCost: s.prevCost };
  });
}


export async function pruneShopSnapshots(store: Store, shop: string): Promise<number> {
  const [limits, schedules] = await Promise.all([
    getShopLimits(store, shop),
    store.listSchedules(shop),
  ]);
  const protectedJobIds = new Set<string>();
  for (const s of schedules) {
    if (s.status === 'active' && s.jobId) {
      protectedJobIds.add(s.jobId);
    }
  }
  return store.pruneSnapshots(shop, limits, protectedJobIds);
}

const DEMO_SHOP = 'demo-sandbox.myshopify.com';
const CATALOG_CACHE_TTL_MS = 60_000;
const CATALOG_CACHE_MAX_SHOPS = 30;

export interface CatalogResult {
  variants: ProductVariant[];
  connected: boolean;
  currencyCode: string;
}

interface CatalogCacheEntry {
  data: CatalogResult;
  expiresAt: number;
}

// shortcut: in-memory per-instance bounded LRU/TTL cache; upgrade to Redis if multi-instance cache sharing is needed
const catalogCache = new Map<string, CatalogCacheEntry>();
const inFlightCatalogFetches = new Map<string, Promise<CatalogResult>>();

function normalizeShopKey(shop: string): string {
  return shop.trim().toLowerCase();
}

function setCatalogCache(shopKey: string, data: CatalogResult): void {
  if (!shopKey || shopKey === DEMO_SHOP) return;
  const now = Date.now();
  catalogCache.delete(shopKey);
  if (catalogCache.size >= CATALOG_CACHE_MAX_SHOPS) {
    for (const [k, entry] of catalogCache) {
      if (entry.expiresAt <= now) catalogCache.delete(k);
    }
    while (catalogCache.size >= CATALOG_CACHE_MAX_SHOPS) {
      const oldest = catalogCache.keys().next().value;
      if (oldest === undefined) break;
      catalogCache.delete(oldest);
    }
  }
  catalogCache.set(shopKey, { data, expiresAt: now + CATALOG_CACHE_TTL_MS });
}

export function invalidateCatalogCache(shop: string): void {
  const shopKey = normalizeShopKey(shop);
  if (!shopKey || shopKey === DEMO_SHOP) return;
  catalogCache.delete(shopKey);
  inFlightCatalogFetches.delete(shopKey);
}

export async function getCatalogForShop(
  store: Store,
  shop: string,
  sessionToken?: string,
  options?: { forceRefresh?: boolean },
): Promise<CatalogResult> {
  const shopKey = normalizeShopKey(shop);
  if (shopKey === DEMO_SHOP) {
    return { variants: await store.getDemoCatalog(), connected: false, currencyCode: 'USD' };
  }

  const forceRefresh = Boolean(options?.forceRefresh);
  if (!forceRefresh) {
    const cached = catalogCache.get(shopKey);
    if (cached) {
      if (cached.expiresAt > Date.now()) {
        // Refresh LRU position on hit
        catalogCache.delete(shopKey);
        catalogCache.set(shopKey, cached);
        return cached.data;
      }
      catalogCache.delete(shopKey);
    }

    const inflight = inFlightCatalogFetches.get(shopKey);
    if (inflight) return inflight;
  }

  let fetchPromise: Promise<CatalogResult> | null = null;
  fetchPromise = (async () => {
    const session = await store.getShop(shop);
    if (!session) {
      return { variants: await store.getDemoCatalog(), connected: false, currencyCode: 'USD' };
    }
    const accessToken = await getValidAccessToken(store, shop, sessionToken);
    const { variants, currencyCode } = await fetchShopifyProducts(shop, accessToken);
    const result: CatalogResult = { variants, connected: true, currencyCode };
    // Only populate cache if this fetch was not superseded by invalidateCatalogCache or forceRefresh
    if (fetchPromise && inFlightCatalogFetches.get(shopKey) === fetchPromise) {
      setCatalogCache(shopKey, result);
    }
    return result;
  })().finally(() => {
    if (fetchPromise && inFlightCatalogFetches.get(shopKey) === fetchPromise) {
      inFlightCatalogFetches.delete(shopKey);
    }
  });

  inFlightCatalogFetches.set(shopKey, fetchPromise);
  return fetchPromise;
}

export async function getMarginAuditDiscountsForShop(
  store: Store,
  shop: string,
  sessionToken?: string,
  currencyCode = 'USD',
): Promise<{
  discounts: StoreDiscount[];
  collectionMembership: CollectionMembershipMap;
  connected: boolean;
}> {
  if (shop !== 'demo-sandbox.myshopify.com') {
    const session = await store.getShop(shop);
    if (session) {
      const accessToken = await getValidAccessToken(store, shop, sessionToken);
      const { discounts, collectionMembership } = await fetchShopifyMarginAuditDiscounts(
        shop,
        accessToken,
        currencyCode,
      );
      return { discounts, collectionMembership, connected: true };
    }
  }
  const baseDiscounts = createDemoStoreDiscounts();
  const demoAutoDiscounts = await store.getDemoDiscounts();
  const merged = [...baseDiscounts];
  const seenIds = new Set(merged.map((d) => d.id));
  for (const d of demoAutoDiscounts) {
    // Include scheduled demo discounts or any user-created automatic discounts without duplicating seed active promo
    if (d.id === 'gid://shopify/DiscountAutomaticNode/9001') continue;
    if (d.status !== 'ACTIVE' && d.status !== 'SCHEDULED') continue;
    if (seenIds.has(d.id)) continue;
    seenIds.add(d.id);
    merged.push(autoDiscountToStoreDiscount(d, currencyCode));
  }
  return {
    discounts: merged,
    collectionMembership: { byCollectionId: {}, titleByCollectionId: {} },
    connected: false,
  };
}

export async function runMarginAuditForShop(
  store: Store,
  shop: string,
  options: MarginAuditScanOptions,
  sessionToken?: string,
): Promise<MarginAuditScanResult> {
  const normalized = normalizeMarginAuditAssumptions(options);
  const { variants, currencyCode } = await getCatalogForShop(store, shop, sessionToken);
  const { discounts, collectionMembership } = await getMarginAuditDiscountsForShop(
    store,
    shop,
    sessionToken,
    currencyCode,
  );
  return runMarginAudit(
    variants,
    discounts,
    { ...normalized, proposedPrices: options.proposedPrices },
    currencyCode,
    collectionMembership,
  );
}

export async function simulateDiscountForShop(
  store: Store,
  shop: string,
  draft: DiscountDraftInput,
  sessionToken?: string,
): Promise<{ simulation: DiscountSimulationResult; allProductIds: string[] }> {
  const { variants, currencyCode } = await getCatalogForShop(store, shop, sessionToken);
  const { discounts, collectionMembership } = await getMarginAuditDiscountsForShop(
    store,
    shop,
    sessionToken,
    currencyCode,
  );
  const simulation = simulateDraftDiscount(
    variants,
    discounts,
    draft,
    currencyCode,
    collectionMembership,
  );
  const allProductIds = Array.from(new Set(variants.map((v) => v.productId)));
  return { simulation, allProductIds };
}

export async function applySafeFloorPricesJob(
  store: Store,
  params: {
    shop: string;
    variantIds: string[];
    options: MarginAuditScanOptions;
    sessionToken?: string;
  },
): Promise<{ job: PriceJob; appliedCount: number; skippedCount: number }> {
  const assumptions = normalizeMarginAuditAssumptions(params.options);
  const uniqueIds = Array.from(new Set(params.variantIds.map((id) => id.trim()).filter(Boolean)));
  if (uniqueIds.length === 0) {
    throw new ValidationError('variantIds must contain at least one variant ID');
  }

  const limits = await getShopLimits(store, params.shop);
  if (isPlanEnforced() && uniqueIds.length > limits.maxVariantsPerJob) {
    throw new PlanLimitError(
      `${limits.name} allows up to ${limits.maxVariantsPerJob.toLocaleString()} variants per job (${uniqueIds.length.toLocaleString()} selected). Upgrade your plan to apply larger batches.`,
    );
  }

  const { variants, connected, currencyCode } = await getCatalogForShop(
    store,
    params.shop,
    params.sessionToken,
  );
  const { discounts, collectionMembership } = await getMarginAuditDiscountsForShop(
    store,
    params.shop,
    params.sessionToken,
    currencyCode,
  );

  // Recompute safe floor prices strictly server-side from live catalog + active discounts
  const scan = runMarginAudit(variants, discounts, assumptions, currencyCode, collectionMembership);
  const variantById = new Map(variants.map((v) => [v.id, v]));
  const auditById = new Map(scan.items.map((item) => [item.variantId, item]));

  const snapshots: SnapshotItem[] = [];
  let skippedCount = 0;

  for (const variantId of uniqueIds) {
    const variant = variantById.get(variantId);
    const audit = auditById.get(variantId);
    if (!variant || !audit || audit.recommendedSafePrice === null) {
      skippedCount += 1;
      continue;
    }
    if (audit.recommendedSafePrice <= variant.price + 1e-6) {
      skippedCount += 1;
      continue;
    }
    const newPrice = audit.recommendedSafePrice;
    const newCompareAt = normalizeCompareAt(
      variant.compareAtPrice,
      newPrice,
      'keep',
      assumptions.rounding,
      currencyCode,
    );
    snapshots.push({
      productId: variant.productId,
      variantId: variant.id,
      productTitle: variant.productTitle,
      variantTitle: variant.variantTitle,
      prevPrice: variant.price,
      newPrice,
      unclampedPrice: variant.price,
      guardrail: 'clamped',
      prevCompareAt: variant.compareAtPrice,
      newCompareAt,
      prevCost: variant.unitCost,
      newCost: variant.unitCost,
      prevTags: variant.tags,
      newTags: variant.tags,
      inventoryItemId: variant.inventoryItemId,
    });
  }

  if (snapshots.length === 0) {
    throw new ValidationError(
      'None of the selected variants require a price increase to meet the target margin floor.',
    );
  }

  const quota = await reserveJobQuota(store, params.shop, snapshots.length, snapshots.length);
  const title = `Safe Floor Prices (Min ${assumptions.minMarginPct}% net margin)`;
  const ruleSummary = `Discount-stacking safe floor · min ${assumptions.minMarginPct}% net margin (fee ${assumptions.feePct}%+${assumptions.fixedFee}${assumptions.shippingCost > 0 ? `, ship ${assumptions.shippingCost}` : ''}${assumptions.rounding === '99' ? ', .99' : ''})`;

  const mutatedPrices = new Set<string>();
  const mutatedCosts = new Set<string>();
  try {
    const accessToken = connected
      ? await getValidAccessToken(store, params.shop, params.sessionToken)
      : null;
    const nextCatalog = await applyPriceSnapshotsToTarget(
      params.shop,
      accessToken,
      variants,
      snapshots,
      'apply',
      connected
        ? {
            onPriceBatch: (ids) => {
              for (const id of ids) mutatedPrices.add(id);
            },
          }
        : undefined,
      currencyCode,
    );
    if (nextCatalog) {
      await store.saveDemoCatalog(nextCatalog);
    } else if (connected) {
      invalidateCatalogCache(params.shop);
    }
  } catch (err) {
    const newlyMutated = connected
      ? buildPartialPriceSnapshots(snapshots, mutatedPrices, mutatedCosts)
      : [];
    if (newlyMutated.length > 0) invalidateCatalogCache(params.shop);
    await releaseJobQuota(store, params.shop, quota, newlyMutated.length);
    if (newlyMutated.length > 0) {
      const partialJob: PriceJob = {
        id: `job_${crypto.randomBytes(6).toString('hex')}`,
        shop: params.shop,
        kind: 'price',
        title: `${title} (Partial)`,
        ruleSummary: `${ruleSummary} · Partial failure (${newlyMutated.length}/${snapshots.length} applied): ${(err as Error).message}`,
        status: 'applied',
        affectedCount: newlyMutated.length,
        hasSnapshot: true,
        snapshotCount: newlyMutated.length,
        createdAt: new Date().toISOString(),
        revertedAt: null,
        snapshots: newlyMutated,
      };
      try {
        await store.createJob(partialJob, limits.snapshotRetentionDays);
        await pruneShopSnapshots(store, params.shop);
      } catch (saveErr) {
        console.error(`[jobs] failed to persist partial safe-floor job ${partialJob.id}:`, saveErr);
      }
      throw new Error(
        `${(err as Error).message} (partial rollback snapshot ${partialJob.id} saved for ${newlyMutated.length}/${snapshots.length} variants)`,
      );
    }
    throw err;
  }

  const job: PriceJob = {
    id: `job_${crypto.randomBytes(6).toString('hex')}`,
    shop: params.shop,
    kind: 'price',
    title,
    ruleSummary,
    status: 'applied',
    affectedCount: snapshots.length,
    hasSnapshot: true,
    snapshotCount: snapshots.length,
    createdAt: new Date().toISOString(),
    revertedAt: null,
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
        currency: currencyCode,
        recordedAt: job.createdAt,
        skuByVariantId,
      }),
    );
  }
  return { job, appliedCount: snapshots.length, skippedCount };
}

export async function applyBulkPriceJob(
  store: Store,
  params: {
    id?: string;
    shop: string;
    title: string;
    kind: 'price' | 'flash_sale';
    filter: FilterSpec;
    configFilter?: FilterSpec;
    rule: PriceRule;
    sessionToken?: string;
    retentionDays?: number;
    skipPrune?: boolean;
  },
): Promise<PriceJob> {
  const jobConfig: JobRuleConfig = {
    ...(sanitizeFilterForConfig(params.configFilter ?? params.filter)
      ? { filter: sanitizeFilterForConfig(params.configFilter ?? params.filter) }
      : {}),
    rule: { ...params.rule },
  };
  const limits = await getShopLimits(store, params.shop);
  if (
    isPlanEnforced() &&
    params.rule.unitCostOp &&
    params.rule.unitCostOp !== 'keep' &&
    !limits.allowCostEditor
  ) {
    throw new PlanLimitError('Unit cost editing requires Inkbevel Bulk Editor Scale.');
  }

  const { variants, connected, currencyCode } = await getCatalogForShop(
    store,
    params.shop,
    params.sessionToken,
  );
  const targets = filterVariants(variants, params.filter);
  if (targets.length === 0) {
    throw new ValidationError('No matching variants found for this rule.');
  }

  // When retrying a deterministic job ID after partial failure, preserve already-mutated
  // variants' original pre-change snapshots and only mutate the remaining unapplied variants.
  const existingJob = params.id ? await store.getJob(params.shop, params.id) : null;
  const priorSnapshots =
    existingJob && existingJob.status === 'applied' && existingJob.snapshots.length > 0
      ? existingJob.snapshots
      : [];
  const alreadyAppliedIds = new Set(priorSnapshots.map((s) => s.variantId));
  const pendingTargets =
    alreadyAppliedIds.size > 0
      ? targets.filter((v) => !alreadyAppliedIds.has(v.id))
      : targets;

  let stackContext: {
    discounts: StoreDiscount[];
    collectionMembership: CollectionMembershipMap;
  } | null = null;
  if (
    params.rule.includeDiscountStacking &&
    params.rule.marginFloorPct !== undefined &&
    params.rule.marginFloorPct !== null &&
    params.rule.marginFloorPct > 0
  ) {
    stackContext = await getMarginAuditDiscountsForShop(
      store,
      params.shop,
      params.sessionToken,
      currencyCode,
    );
  }

  const pendingSnapshots = computePriceSnapshotsWithStacking(
    pendingTargets,
    params.rule,
    currencyCode,
    stackContext,
  );
  const quota = await reserveJobQuota(store, params.shop, pendingSnapshots.length, targets.length);

  if (pendingSnapshots.length > 0) {
    const mutatedPrices = new Set<string>();
    const mutatedCosts = new Set<string>();
    try {
      const accessToken = connected
        ? await getValidAccessToken(store, params.shop, params.sessionToken)
        : null;
      const nextCatalog = await applyPriceSnapshotsToTarget(
        params.shop,
        accessToken,
        variants,
        pendingSnapshots,
        'apply',
        connected
          ? {
              onPriceBatch: (ids) => {
                for (const id of ids) mutatedPrices.add(id);
              },
              onCostItem: (id) => {
                mutatedCosts.add(id);
              },
            }
          : undefined,
        currencyCode,
      );
      if (nextCatalog) {
        await store.saveDemoCatalog(nextCatalog);
      } else if (connected) {
        invalidateCatalogCache(params.shop);
      }
    } catch (err) {
      const newlyMutated = connected
        ? buildPartialPriceSnapshots(pendingSnapshots, mutatedPrices, mutatedCosts)
        : [];
      if (newlyMutated.length > 0) invalidateCatalogCache(params.shop);
      await releaseJobQuota(store, params.shop, quota, newlyMutated.length);
      if (newlyMutated.length > 0) {
        const mergedPartial = [...priorSnapshots, ...newlyMutated];
        const totalExpected = priorSnapshots.length + pendingSnapshots.length;
        const partialJob: PriceJob = {
          id: params.id ?? `job_${crypto.randomBytes(6).toString('hex')}`,
          shop: params.shop,
          kind: params.kind,
          title: `${params.title} (Partial)`,
          ruleSummary: `${summarizePriceRule(params.rule, currencyCode)} · Partial failure (${mergedPartial.length}/${totalExpected} applied): ${(err as Error).message}`,
          status: 'applied',
          affectedCount: mergedPartial.length,
          hasSnapshot: true,
          snapshotCount: mergedPartial.length,
          createdAt: existingJob?.createdAt ?? new Date().toISOString(),
          revertedAt: null,
          config: jobConfig,
          snapshots: mergedPartial,
        };
        try {
          await store.createJob(partialJob, params.retentionDays ?? limits.snapshotRetentionDays);
          if (!params.skipPrune) {
            await pruneShopSnapshots(store, params.shop);
          }
        } catch (saveErr) {
          console.error(`[jobs] failed to persist partial rollback job ${partialJob.id}:`, saveErr);
        }
        throw new Error(
          `${(err as Error).message} (partial rollback snapshot ${partialJob.id} saved for ${mergedPartial.length}/${totalExpected} variants)`,
        );
      }
      throw err;
    }
  }
  const finalSnapshots = [...priorSnapshots, ...pendingSnapshots];
  const job: PriceJob = {
    id: params.id ?? `job_${crypto.randomBytes(6).toString('hex')}`,
    shop: params.shop,
    kind: params.kind,
    title: params.title,
    ruleSummary: summarizePriceRule(params.rule, currencyCode),
    status: 'applied',
    affectedCount: finalSnapshots.length,
    hasSnapshot: finalSnapshots.length > 0,
    snapshotCount: finalSnapshots.length,
    createdAt: existingJob?.createdAt ?? new Date().toISOString(),
    revertedAt: null,
    config: jobConfig,
    snapshots: finalSnapshots,
  };
  await store.createJob(job, params.retentionDays ?? limits.snapshotRetentionDays);
  if (!params.skipPrune) {
    await pruneShopSnapshots(store, params.shop);
  }
  if (pendingSnapshots.length > 0) {
    const skuByVariantId = new Map(variants.map((v) => [v.id, v.sku]));
    await safeRecordOmnibusObservations(
      store,
      params.shop,
      extractOmnibusObservations(pendingSnapshots, {
        source: params.kind === 'flash_sale' ? 'flash_sale' : 'bulk_edit',
        direction: 'apply',
        currency: currencyCode,
        recordedAt: job.createdAt,
        skuByVariantId,
      }),
    );
  }
  return job;
}

export async function getMarketsForShop(
  store: Store,
  shop: string,
  sessionToken?: string,
): Promise<{
  markets: MarketCatalogInfo[];
  connected: boolean;
}> {
  if (shop !== 'demo-sandbox.myshopify.com') {
    const session = await store.getShop(shop);
    if (session) {
      const accessToken = await getValidAccessToken(store, shop, sessionToken);
      const markets = await fetchShopifyMarkets(shop, accessToken);
      return { markets, connected: true };
    }
  }
  return { markets: await store.getDemoMarkets(), connected: false };
}

export async function applyMarketPriceJob(
  store: Store,
  params: {
    shop: string;
    title: string;
    priceListId: string;
    filter: FilterSpec;
    rule: MarketPriceRule;
    sessionToken?: string;
  },
): Promise<PriceJob> {
  const limits = await getShopLimits(store, params.shop);
  if (isPlanEnforced() && !limits.allowMarketPrices) {
    throw new PlanLimitError(
      `${limits.name} does not include Market Price Editor. Upgrade to Inkbevel Bulk Editor Scale to edit per-market fixed prices.`,
    );
  }

  const [{ variants, connected, currencyCode: storeCurrencyCode }, { markets }] = await Promise.all([
    getCatalogForShop(store, params.shop, params.sessionToken),
    getMarketsForShop(store, params.shop, params.sessionToken),
  ]);
  const market = markets.find((m) => m.priceListId === params.priceListId);
  if (!market) {
    throw new ValidationError('Selected market price list was not found');
  }

  const targets = filterVariants(variants, params.filter);
  if (targets.length === 0) {
    throw new ValidationError('No matching variants found for this rule.');
  }
  const rawSnapshots = targets.map((v) =>
    computeMarketPriceSnapshot(v, market, params.rule, storeCurrencyCode),
  );
  const snapshots =
    params.rule.mode === 'reset'
      ? rawSnapshots
      : rawSnapshots.filter((s) => !(s.fxUnavailable && s.guardrail === 'skipped'));
  if (params.rule.mode === 'apply' && rawSnapshots.length > 0 && snapshots.length === 0) {
    throw new ValidationError(
      `Cannot apply a relative rule to ${market.title} (${market.currencyCode}) without existing market prices from Shopify. Use "Set fixed price" in ${market.currencyCode} instead.`,
      422,
    );
  }
  const quota = await reserveJobQuota(store, params.shop, snapshots.length, targets.length);

  if (connected && snapshots.length > 0) {
    const mutatedIds = new Set<string>();
    const onBatchApplied = (ids: string[]) => {
      for (const id of ids) mutatedIds.add(id);
    };
    try {
      const accessToken = await getValidAccessToken(store, params.shop, params.sessionToken);
      if (params.rule.mode === 'reset') {
        await deleteShopifyMarketFixedPrices(
          params.shop,
          accessToken,
          market.priceListId,
          snapshots.map((s) => s.variantId),
          onBatchApplied,
        );
      } else {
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
          onBatchApplied,
        );
      }
      invalidateCatalogCache(params.shop);
    } catch (err) {
      const partialSnapshots =
        mutatedIds.size > 0 ? snapshots.filter((s) => mutatedIds.has(s.variantId)) : [];
      if (partialSnapshots.length > 0) invalidateCatalogCache(params.shop);
      await releaseJobQuota(store, params.shop, quota, partialSnapshots.length);
      if (partialSnapshots.length > 0) {
        const partialJob: PriceJob = {
          id: `job_${crypto.randomBytes(6).toString('hex')}`,
          shop: params.shop,
          kind: 'market_price',
          title: `${params.title} (Partial)`,
          ruleSummary: `${summarizeMarketPriceRule(params.rule, market.title, market.currencyCode)} · Partial failure (${partialSnapshots.length}/${snapshots.length} applied): ${(err as Error).message}`,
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
          console.error(`[jobs] failed to persist partial market rollback job ${partialJob.id}:`, saveErr);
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
        if (params.rule.mode === 'reset') {
          delete nextFixed[s.variantId];
        } else {
          nextFixed[s.variantId] = {
            variantId: s.variantId,
            price: s.newPrice,
            compareAtPrice: s.newCompareAt,
            originType: 'FIXED',
          };
        }
      }
      return { ...m, fixedPrices: nextFixed };
    });
    await store.saveDemoMarkets(updatedMarkets);
  }

  const job: PriceJob = {
    id: `job_${crypto.randomBytes(6).toString('hex')}`,
    shop: params.shop,
    kind: 'market_price',
    title: params.title,
    ruleSummary: summarizeMarketPriceRule(params.rule, market.title, market.currencyCode),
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
  if (params.rule.mode === 'apply' && snapshots.length > 0) {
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
  return job;
}

export async function applyBulkTagJob(
  store: Store,
  params: {
    shop: string;
    title: string;
    filter: FilterSpec;
    configFilter?: FilterSpec;
    rule: TagRule;
    sessionToken?: string;
  },
): Promise<PriceJob> {
  const jobConfig: JobRuleConfig = {
    ...(sanitizeFilterForConfig(params.configFilter ?? params.filter)
      ? { filter: sanitizeFilterForConfig(params.configFilter ?? params.filter) }
      : {}),
    tagRule: {
      op: params.rule.op,
      tags: [...params.rule.tags],
      tagsInput: params.rule.tags.join(', '),
      replaceFrom: params.rule.replaceFrom ?? '',
      replaceTo: params.rule.replaceTo ?? '',
    },
  };
  const { variants, connected } = await getCatalogForShop(store, params.shop, params.sessionToken);
  const targets = filterVariants(variants, params.filter);
  if (targets.length === 0) {
    throw new ValidationError('No matching variants found for this rule.');
  }
  const snapshots = targets.map((v) => computeTagChange(v, params.rule));
  const quota = await reserveJobQuota(store, params.shop, snapshots.length, targets.length);

  if (connected && snapshots.length > 0) {
    const seenProduct = new Set<string>();
    const productChanges: Array<{ productId: string; add: string[]; remove: string[] }> = [];
    for (const s of snapshots) {
      if (seenProduct.has(s.productId)) continue;
      seenProduct.add(s.productId);
      const { add, remove } = diffProductTags(s.prevTags, s.newTags);
      productChanges.push({
        productId: s.productId,
        add,
        remove,
      });
    }
    const productMutations = new Map<string, { added: Set<string>; removed: Set<string> }>();
    try {
      const accessToken = await getValidAccessToken(store, params.shop, params.sessionToken);
      await pushShopifyProductTags(params.shop, accessToken, productChanges, (m) => {
        const entry = productMutations.get(m.productId) ?? { added: new Set(), removed: new Set() };
        for (const t of m.added) entry.added.add(t);
        for (const t of m.removed) entry.removed.add(t);
        productMutations.set(m.productId, entry);
      });
      invalidateCatalogCache(params.shop);
    } catch (err) {
      const partialSnapshots: SnapshotItem[] = [];
      if (productMutations.size > 0) {
        invalidateCatalogCache(params.shop);
        for (const s of snapshots) {
          const entry = productMutations.get(s.productId);
          if (!entry) continue;
          const actualTags = applyPartialTagMutations(s.prevTags, entry);
          partialSnapshots.push({ ...s, newTags: actualTags });
        }
      }
      await releaseJobQuota(store, params.shop, quota, partialSnapshots.length);
      if (partialSnapshots.length > 0) {
        const limits = await getShopLimits(store, params.shop);
        const partialJob: PriceJob = {
          id: `job_${crypto.randomBytes(6).toString('hex')}`,
          shop: params.shop,
          kind: 'tags',
          title: `${params.title} (Partial)`,
          ruleSummary: `${summarizeTagRule(params.rule)} · Partial failure (${partialSnapshots.length}/${snapshots.length} applied): ${(err as Error).message}`,
          status: 'applied',
          affectedCount: partialSnapshots.length,
          hasSnapshot: true,
          snapshotCount: partialSnapshots.length,
          createdAt: new Date().toISOString(),
          revertedAt: null,
          config: jobConfig,
          snapshots: partialSnapshots,
        };
        try {
          await store.createJob(partialJob, limits.snapshotRetentionDays);
          await pruneShopSnapshots(store, params.shop);
        } catch (saveErr) {
          console.error(`[jobs] failed to persist partial tag rollback job ${partialJob.id}:`, saveErr);
        }
        throw new Error(
          `${(err as Error).message} (partial rollback snapshot ${partialJob.id} saved for ${partialSnapshots.length}/${snapshots.length} variants)`,
        );
      }
      throw err;
    }
  } else if (snapshots.length > 0) {
    const byId = new Map(snapshots.map((s) => [s.variantId, s]));
    const nextCatalog = variants.map((v) => {
      const s = byId.get(v.id);
      return s ? { ...v, tags: s.newTags } : v;
    });
    await store.saveDemoCatalog(nextCatalog);
  }

  const limits = await getShopLimits(store, params.shop);
  const job: PriceJob = {
    id: `job_${crypto.randomBytes(6).toString('hex')}`,
    shop: params.shop,
    kind: 'tags',
    title: params.title,
    ruleSummary: summarizeTagRule(params.rule),
    status: 'applied',
    affectedCount: snapshots.length,
    hasSnapshot: snapshots.length > 0,
    snapshotCount: snapshots.length,
    createdAt: new Date().toISOString(),
    revertedAt: null,
    config: jobConfig,
    snapshots,
  };
  await store.createJob(job, limits.snapshotRetentionDays);
  await pruneShopSnapshots(store, params.shop);
  return job;
}

export async function applyCsvImportJob(
  store: Store,
  params: {
    shop: string;
    title: string;
    csv: string;
    guardrail?: CsvGuardrailOptions;
    sessionToken?: string;
  },
): Promise<PriceJob> {
  const limits = await getShopLimits(store, params.shop);
  const { variants, connected, currencyCode } = await getCatalogForShop(
    store,
    params.shop,
    params.sessionToken,
  );
  const preview = previewCsvImport(variants, params.csv, params.guardrail ?? {}, currencyCode);
  const changedRows = preview.matched.filter((m) => m.changed);
  if (changedRows.length === 0) {
    throw new ValidationError('No changed variants found in this CSV import.');
  }

  const snapshots = changedRows.map((m) => m.snapshot);
  const touchesCost = snapshots.some((s) => s.newCost !== s.prevCost);
  if (isPlanEnforced() && touchesCost && !limits.allowCostEditor) {
    throw new PlanLimitError('Unit cost editing via CSV requires Inkbevel Bulk Editor Scale.');
  }

  const quota = await reserveJobQuota(store, params.shop, snapshots.length, snapshots.length);

  if (connected) {
    const mutatedPrices = new Set<string>();
    const mutatedCosts = new Set<string>();
    const mutatedCatalog = new Set<string>();
    const productTagMutations = new Map<string, { added: Set<string>; removed: Set<string> }>();

    try {
      const accessToken = await getValidAccessToken(store, params.shop, params.sessionToken);

      await applyPriceSnapshotsToTarget(
        params.shop,
        accessToken,
        variants,
        snapshots,
        'apply',
        {
          onPriceBatch: (ids) => {
            for (const id of ids) mutatedPrices.add(id);
          },
          onCostItem: (id) => {
            mutatedCosts.add(id);
          },
        },
        currencyCode,
      );

      // Deduplicate product-level tag updates
      const seenTagProducts = new Set<string>();
      const tagChanges: Array<{ productId: string; add: string[]; remove: string[] }> = [];
      for (const s of snapshots) {
        if (seenTagProducts.has(s.productId)) continue;
        const { add, remove } = diffProductTags(s.prevTags, s.newTags);
        if (add.length > 0 || remove.length > 0) {
          seenTagProducts.add(s.productId);
          tagChanges.push({ productId: s.productId, add, remove });
        }
      }
      if (tagChanges.length > 0) {
        await pushShopifyProductTags(params.shop, accessToken, tagChanges, (m) => {
          const entry = productTagMutations.get(m.productId) ?? {
            added: new Set(),
            removed: new Set(),
          };
          for (const t of m.added) entry.added.add(t);
          for (const t of m.removed) entry.removed.add(t);
          productTagMutations.set(m.productId, entry);
        });
      }

      // Deduplicate product-level title/status updates
      const seenCatalogProducts = new Set<string>();
      const catalogUpdates: Array<{
        productId: string;
        title?: string;
        status?: 'ACTIVE' | 'DRAFT' | 'ARCHIVED';
      }> = [];
      for (const s of snapshots) {
        if (seenCatalogProducts.has(s.productId)) continue;
        const titleChanged = s.newTitle !== undefined && s.newTitle !== s.prevTitle;
        const statusChanged = s.newStatus !== undefined && s.newStatus !== s.prevStatus;
        if (titleChanged || statusChanged) {
          seenCatalogProducts.add(s.productId);
          catalogUpdates.push({
            productId: s.productId,
            ...(titleChanged ? { title: s.newTitle } : {}),
            ...(statusChanged ? { status: s.newStatus } : {}),
          });
        }
      }
      if (catalogUpdates.length > 0) {
        await pushShopifyProductCatalogUpdates(params.shop, accessToken, catalogUpdates, (pid) => {
          mutatedCatalog.add(pid);
        });
      }
      invalidateCatalogCache(params.shop);
    } catch (err) {
      const partialSnapshots: SnapshotItem[] = [];
      for (const s of snapshots) {
        const priceDone = mutatedPrices.has(s.variantId);
        const costDone = Boolean(s.inventoryItemId && mutatedCosts.has(s.inventoryItemId));
        const tagEntry = productTagMutations.get(s.productId);
        const catalogDone = mutatedCatalog.has(s.productId);
        if (!priceDone && !costDone && !tagEntry && !catalogDone) continue;
        let actualTags = s.prevTags;
        if (tagEntry) {
          actualTags = applyPartialTagMutations(s.prevTags, tagEntry);
        }
        partialSnapshots.push({
          ...s,
          ...(priceDone ? {} : { newPrice: s.prevPrice, newCompareAt: s.prevCompareAt }),
          ...(costDone ? {} : { newCost: s.prevCost }),
          newTags: actualTags,
          ...(catalogDone
            ? {}
            : {
                newTitle: s.prevTitle,
                newStatus: s.prevStatus,
              }),
        });
      }
      if (partialSnapshots.length > 0) invalidateCatalogCache(params.shop);
      await releaseJobQuota(store, params.shop, quota, partialSnapshots.length);
      if (partialSnapshots.length > 0) {
        const partialJob: PriceJob = {
          id: `job_${crypto.randomBytes(6).toString('hex')}`,
          shop: params.shop,
          kind: 'csv_import',
          title: `${params.title} (Partial)`,
          ruleSummary: `CSV import (${partialSnapshots.length}/${snapshots.length} applied): ${(err as Error).message}`,
          status: 'applied',
          affectedCount: partialSnapshots.length,
          hasSnapshot: true,
          snapshotCount: partialSnapshots.length,
          createdAt: new Date().toISOString(),
          revertedAt: null,
          snapshots: partialSnapshots,
        };
        try {
          await store.createJob(partialJob, limits.snapshotRetentionDays);
          await pruneShopSnapshots(store, params.shop);
        } catch (saveErr) {
          console.error(`[jobs] failed to persist partial CSV rollback job ${partialJob.id}:`, saveErr);
        }
        throw new Error(
          `${(err as Error).message} (partial rollback snapshot ${partialJob.id} saved for ${partialSnapshots.length}/${snapshots.length} variants)`,
        );
      }
      throw err;
    }
  } else {
    const byVariantId = new Map(snapshots.map((s) => [s.variantId, s]));
    const productPatchById = new Map<
      string,
      { title?: string; status?: 'ACTIVE' | 'DRAFT' | 'ARCHIVED'; tags?: string[] }
    >();
    for (const s of snapshots) {
      const patch = productPatchById.get(s.productId) ?? {};
      if (s.newTitle !== undefined && s.newTitle !== s.prevTitle) patch.title = s.newTitle;
      if (s.newStatus !== undefined && s.newStatus !== s.prevStatus) patch.status = s.newStatus;
      if (s.newTags.join('|') !== s.prevTags.join('|')) patch.tags = s.newTags;
      productPatchById.set(s.productId, patch);
    }
    const nextCatalog = variants.map((v) => {
      const s = byVariantId.get(v.id);
      const pPatch = productPatchById.get(v.productId);
      if (!s && !pPatch) return v;
      return {
        ...v,
        ...(s ? { price: s.newPrice, compareAtPrice: s.newCompareAt, unitCost: s.newCost } : {}),
        ...(pPatch?.title !== undefined ? { productTitle: pPatch.title } : {}),
        ...(pPatch?.status !== undefined ? { status: pPatch.status } : {}),
        ...(pPatch?.tags !== undefined ? { tags: pPatch.tags } : {}),
      };
    });
    await store.saveDemoCatalog(nextCatalog);
  }

  const summaryParts = [
    `${snapshots.length} variants`,
    `fields: ${preview.detectedColumns.join(', ')}`,
  ];
  if (preview.clampedCount > 0) summaryParts.push(`${preview.clampedCount} margin-clamped`);
  if (preview.skippedCount > 0) summaryParts.push(`${preview.skippedCount} margin-skipped`);

  const job: PriceJob = {
    id: `job_${crypto.randomBytes(6).toString('hex')}`,
    shop: params.shop,
    kind: 'csv_import',
    title: params.title,
    ruleSummary: `CSV import · ${summaryParts.join(' · ')}`,
    status: 'applied',
    affectedCount: snapshots.length,
    hasSnapshot: snapshots.length > 0,
    snapshotCount: snapshots.length,
    createdAt: new Date().toISOString(),
    revertedAt: null,
    snapshots,
  };
  await store.createJob(job, limits.snapshotRetentionDays);
  await pruneShopSnapshots(store, params.shop);
  const priceSnapshots = snapshots.filter(
    (s) => s.newPrice !== s.prevPrice || s.newCompareAt !== s.prevCompareAt,
  );
  if (priceSnapshots.length > 0) {
    const skuByVariantId = new Map(variants.map((v) => [v.id, v.sku]));
    await safeRecordOmnibusObservations(
      store,
      params.shop,
      extractOmnibusObservations(priceSnapshots, {
        source: 'bulk_edit',
        direction: 'apply',
        currency: currencyCode,
        recordedAt: job.createdAt,
        skuByVariantId,
      }),
    );
  }
  return job;
}

export async function applyBulkCatalogJob(
  store: Store,
  params: {
    shop: string;
    title: string;
    filter: FilterSpec;
    rule: CatalogRule;
    sessionToken?: string;
  },
): Promise<PriceJob> {
  const limits = await getShopLimits(store, params.shop);
  const { variants, connected } = await getCatalogForShop(store, params.shop, params.sessionToken);
  const targets = filterVariants(variants, params.filter);
  if (targets.length === 0) {
    throw new ValidationError('No matching products found for this rule.');
  }
  const allSnapshots = targets.map((v) => computeCatalogChange(v, params.rule));
  const snapshots = allSnapshots.filter(
    (s) =>
      s.newTitle !== s.prevTitle ||
      s.newStatus !== s.prevStatus ||
      s.newVendor !== s.prevVendor ||
      s.newProductType !== s.prevProductType,
  );
  if (snapshots.length === 0) {
    throw new ValidationError('No catalog fields would change for the selected products.');
  }

  const quota = await reserveJobQuota(store, params.shop, snapshots.length, targets.length);

  if (connected) {
    const seen = new Set<string>();
    const updates: Array<{
      productId: string;
      title?: string;
      status?: 'ACTIVE' | 'DRAFT' | 'ARCHIVED';
      vendor?: string;
      productType?: string;
    }> = [];
    for (const s of snapshots) {
      if (seen.has(s.productId)) continue;
      seen.add(s.productId);
      updates.push({
        productId: s.productId,
        ...(s.newTitle !== s.prevTitle ? { title: s.newTitle } : {}),
        ...(s.newStatus !== s.prevStatus ? { status: s.newStatus } : {}),
        ...(s.newVendor !== s.prevVendor ? { vendor: s.newVendor } : {}),
        ...(s.newProductType !== s.prevProductType ? { productType: s.newProductType } : {}),
      });
    }
    const mutatedProducts = new Set<string>();
    try {
      const accessToken = await getValidAccessToken(store, params.shop, params.sessionToken);
      await pushShopifyProductCatalogUpdates(params.shop, accessToken, updates, (pid) => {
        mutatedProducts.add(pid);
      });
      invalidateCatalogCache(params.shop);
    } catch (err) {
      const partialSnapshots = snapshots.filter((s) => mutatedProducts.has(s.productId));
      if (partialSnapshots.length > 0) invalidateCatalogCache(params.shop);
      await releaseJobQuota(store, params.shop, quota, partialSnapshots.length);
      if (partialSnapshots.length > 0) {
        const partialJob: PriceJob = {
          id: `job_${crypto.randomBytes(6).toString('hex')}`,
          shop: params.shop,
          kind: 'catalog',
          title: `${params.title} (Partial)`,
          ruleSummary: `${summarizeCatalogRule(params.rule)} · Partial failure (${partialSnapshots.length}/${snapshots.length} applied): ${(err as Error).message}`,
          status: 'applied',
          affectedCount: partialSnapshots.length,
          hasSnapshot: true,
          snapshotCount: partialSnapshots.length,
          createdAt: new Date().toISOString(),
          revertedAt: null,
          snapshots: partialSnapshots,
        };
        try {
          await store.createJob(partialJob, limits.snapshotRetentionDays);
          await pruneShopSnapshots(store, params.shop);
        } catch (saveErr) {
          console.error(`[jobs] failed to persist partial catalog rollback job ${partialJob.id}:`, saveErr);
        }
        throw new Error(
          `${(err as Error).message} (partial rollback snapshot ${partialJob.id} saved for ${partialSnapshots.length}/${snapshots.length} variants)`,
        );
      }
      throw err;
    }
  } else {
    const byProductId = new Map<string, SnapshotItem>();
    for (const s of snapshots) {
      if (!byProductId.has(s.productId)) byProductId.set(s.productId, s);
    }
    const nextCatalog = variants.map((v) => {
      const s = byProductId.get(v.productId);
      if (!s) return v;
      return {
        ...v,
        productTitle: s.newTitle ?? v.productTitle,
        status: s.newStatus ?? v.status,
        vendor: s.newVendor ?? v.vendor,
        productType: s.newProductType ?? v.productType,
      };
    });
    await store.saveDemoCatalog(nextCatalog);
  }

  const job: PriceJob = {
    id: `job_${crypto.randomBytes(6).toString('hex')}`,
    shop: params.shop,
    kind: 'catalog',
    title: params.title,
    ruleSummary: summarizeCatalogRule(params.rule),
    status: 'applied',
    affectedCount: snapshots.length,
    hasSnapshot: snapshots.length > 0,
    snapshotCount: snapshots.length,
    createdAt: new Date().toISOString(),
    revertedAt: null,
    snapshots,
  };
  await store.createJob(job, limits.snapshotRetentionDays);
  await pruneShopSnapshots(store, params.shop);
  return job;
}

export async function getLocationsForShop(
  store: Store,
  shop: string,
  sessionToken?: string,
): Promise<{ locations: ShopifyLocation[]; connected: boolean }> {
  if (shop !== 'demo-sandbox.myshopify.com') {
    const session = await store.getShop(shop);
    if (session) {
      const accessToken = await getValidAccessToken(store, shop, sessionToken);
      const locations = await fetchShopifyLocations(shop, accessToken);
      return { locations, connected: true };
    }
  }
  return { locations: DEMO_LOCATIONS, connected: false };
}

export async function getInventoryLevelsForShop(
  store: Store,
  shop: string,
  locationId: string,
  sessionToken?: string,
): Promise<{ levels: Record<string, number>; connected: boolean }> {
  const { variants, connected } = await getCatalogForShop(store, shop, sessionToken);
  if (connected) {
    const accessToken = await getValidAccessToken(store, shop, sessionToken);
    const invIds = variants
      .map((v) => v.inventoryItemId)
      .filter((id): id is string => Boolean(id));
    const map = await fetchShopifyInventoryAtLocation(shop, accessToken, locationId, invIds);
    const levels: Record<string, number> = {};
    for (const v of variants) {
      if (v.inventoryItemId && map.has(v.inventoryItemId)) {
        levels[v.id] = map.get(v.inventoryItemId)!;
      }
    }
    return { levels, connected: true };
  }
  const levels: Record<string, number> = {};
  for (const v of variants) {
    levels[v.id] = v.inventoryQuantity ?? 0;
  }
  return { levels, connected: false };
}

export async function applyBulkInventoryJob(
  store: Store,
  params: {
    shop: string;
    title: string;
    locationId: string;
    locationName?: string;
    filter: FilterSpec;
    rule: InventoryRule;
    sessionToken?: string;
  },
): Promise<PriceJob> {
  const limits = await getShopLimits(store, params.shop);
  const { variants, connected } = await getCatalogForShop(store, params.shop, params.sessionToken);
  const targets = filterVariants(variants, params.filter);
  if (targets.length === 0) {
    throw new ValidationError('No matching variants found for this inventory update.');
  }

  let locationName = params.locationName?.trim() || '';
  let locationLevels = new Map<string, number>();
  let accessToken: string | null = null;

  if (connected) {
    accessToken = await getValidAccessToken(store, params.shop, params.sessionToken);
    const locations = await fetchShopifyLocations(params.shop, accessToken);
    const loc = locations.find((l) => l.id === params.locationId);
    if (!loc) {
      throw new ValidationError('Selected inventory location was not found.');
    }
    locationName = loc.name;
    const invIds = targets
      .map((v) => v.inventoryItemId)
      .filter((id): id is string => Boolean(id));
    locationLevels = await fetchShopifyInventoryAtLocation(
      params.shop,
      accessToken,
      params.locationId,
      invIds,
    );
  } else {
    const loc = DEMO_LOCATIONS.find((l) => l.id === params.locationId) ?? DEMO_LOCATIONS[0];
    locationName = locationName || loc.name;
  }

  const snapshots = targets
    .filter((v) => !connected || (Boolean(v.inventoryItemId) && locationLevels.has(v.inventoryItemId!)))
    .map((v) => {
      const currentQty = connected
        ? locationLevels.get(v.inventoryItemId!)!
        : (v.inventoryQuantity ?? 0);
      return computeInventoryChange(v, params.rule, params.locationId, locationName, currentQty);
    });

  if (snapshots.length === 0) {
    throw new ValidationError(
      connected
        ? 'None of the selected variants are stocked at the selected location.'
        : 'Selected variants do not have tracked Shopify inventory items.',
    );
  }

  const quota = await reserveJobQuota(store, params.shop, snapshots.length, targets.length);

  if (connected && accessToken) {
    const mutatedInvIds = new Set<string>();
    const onBatch = (ids: string[]) => {
      for (const id of ids) mutatedInvIds.add(id);
    };
    try {
      if (params.rule.op === 'set') {
        await pushShopifyInventorySetQuantities(
          params.shop,
          accessToken,
          params.locationId,
          snapshots.map((s) => ({
            inventoryItemId: s.inventoryItemId!,
            quantity: s.newInventory ?? 0,
          })),
          onBatch,
        );
      } else {
        const changes = snapshots
          .map((s) => ({
            inventoryItemId: s.inventoryItemId!,
            delta: (s.newInventory ?? 0) - (s.prevInventory ?? 0),
          }))
          .filter((c) => c.delta !== 0);
        if (changes.length > 0) {
          await pushShopifyInventoryAdjustQuantities(
            params.shop,
            accessToken,
            params.locationId,
            changes,
            onBatch,
          );
        }
      }
      invalidateCatalogCache(params.shop);
    } catch (err) {
      const partialSnapshots = snapshots.filter(
        (s) => s.inventoryItemId && mutatedInvIds.has(s.inventoryItemId),
      );
      if (partialSnapshots.length > 0) invalidateCatalogCache(params.shop);
      await releaseJobQuota(store, params.shop, quota, partialSnapshots.length);
      if (partialSnapshots.length > 0) {
        const partialJob: PriceJob = {
          id: `job_${crypto.randomBytes(6).toString('hex')}`,
          shop: params.shop,
          kind: 'inventory',
          title: `${params.title} (Partial)`,
          ruleSummary: `${summarizeInventoryRule(params.rule, locationName)} · Partial failure (${partialSnapshots.length}/${snapshots.length} applied): ${(err as Error).message}`,
          status: 'applied',
          affectedCount: partialSnapshots.length,
          hasSnapshot: true,
          snapshotCount: partialSnapshots.length,
          createdAt: new Date().toISOString(),
          revertedAt: null,
          snapshots: partialSnapshots,
        };
        try {
          await store.createJob(partialJob, limits.snapshotRetentionDays);
          await pruneShopSnapshots(store, params.shop);
        } catch (saveErr) {
          console.error(`[jobs] failed to persist partial inventory rollback job ${partialJob.id}:`, saveErr);
        }
        throw new Error(
          `${(err as Error).message} (partial rollback snapshot ${partialJob.id} saved for ${partialSnapshots.length}/${snapshots.length} variants)`,
        );
      }
      throw err;
    }
  } else {
    const byId = new Map(snapshots.map((s) => [s.variantId, s]));
    const nextCatalog = variants.map((v) => {
      const s = byId.get(v.id);
      return s && s.newInventory !== undefined ? { ...v, inventoryQuantity: s.newInventory } : v;
    });
    await store.saveDemoCatalog(nextCatalog);
  }

  const job: PriceJob = {
    id: `job_${crypto.randomBytes(6).toString('hex')}`,
    shop: params.shop,
    kind: 'inventory',
    title: params.title,
    ruleSummary: summarizeInventoryRule(params.rule, locationName),
    status: 'applied',
    affectedCount: snapshots.length,
    hasSnapshot: snapshots.length > 0,
    snapshotCount: snapshots.length,
    createdAt: new Date().toISOString(),
    revertedAt: null,
    snapshots,
  };
  await store.createJob(job, limits.snapshotRetentionDays);
  await pruneShopSnapshots(store, params.shop);
  return job;
}

export async function getProductHistoryForShop(
  store: Store,
  shop: string,
  options: {
    productId?: string;
    q?: string;
    limit?: number;
  },
): Promise<{ entries: ProductHistoryEntry[]; scannedJobs: number; truncated: boolean }> {
  const maxLimit = Math.min(Math.max(1, Math.floor(options.limit ?? 60)), 100);
  const productIdFilter = options.productId?.trim() || '';
  const query = options.q?.trim().toLowerCase() || '';

  const jobs = (await store.listJobs(shop)).filter((j) => j.hasSnapshot).slice(0, 25);
  const entries: ProductHistoryEntry[] = [];
  let truncated = false;

  // Iterate sequentially so at most one decompressed job snapshot is in memory at a time.
  for (const meta of jobs) {
    const full = await store.getJob(shop, meta.id);
    if (!full || full.snapshots.length === 0) continue;
    for (const s of full.snapshots) {
      if (productIdFilter && s.productId !== productIdFilter) continue;
      if (query) {
        const hay = `${s.productTitle} ${s.variantTitle} ${s.productId} ${s.variantId} ${full.title}`.toLowerCase();
        if (!hay.includes(query)) continue;
      }
      entries.push({
        jobId: full.id,
        jobTitle: full.title,
        jobKind: full.kind,
        jobStatus: full.status,
        ruleSummary: full.ruleSummary,
        createdAt: full.createdAt,
        revertedAt: full.revertedAt,
        currencyCode: full.marketMeta?.currencyCode,
        hasConfig: Boolean(full.config),
        ...(full.config ? { config: full.config } : {}),
        productId: s.productId,
        variantId: s.variantId,
        productTitle: s.productTitle,
        variantTitle: s.variantTitle,
        prevPrice: s.prevPrice,
        newPrice: s.newPrice,
        prevCompareAt: s.prevCompareAt,
        newCompareAt: s.newCompareAt,
        prevCost: s.prevCost,
        newCost: s.newCost,
        prevTags: s.prevTags,
        newTags: s.newTags,
        ...(s.guardrail ? { guardrail: s.guardrail } : {}),
        ...(s.prevTitle !== undefined ? { prevTitle: s.prevTitle } : {}),
        ...(s.newTitle !== undefined ? { newTitle: s.newTitle } : {}),
        ...(s.prevStatus !== undefined ? { prevStatus: s.prevStatus } : {}),
        ...(s.newStatus !== undefined ? { newStatus: s.newStatus } : {}),
        ...(s.prevVendor !== undefined ? { prevVendor: s.prevVendor } : {}),
        ...(s.newVendor !== undefined ? { newVendor: s.newVendor } : {}),
        ...(s.prevProductType !== undefined ? { prevProductType: s.prevProductType } : {}),
        ...(s.newProductType !== undefined ? { newProductType: s.newProductType } : {}),
        ...(s.locationName !== undefined ? { locationName: s.locationName } : {}),
        ...(s.prevInventory !== undefined ? { prevInventory: s.prevInventory } : {}),
        ...(s.newInventory !== undefined ? { newInventory: s.newInventory } : {}),
      });
      if (entries.length >= maxLimit) {
        truncated = true;
        return { entries, scannedJobs: jobs.length, truncated };
      }
    }
  }

  return { entries, scannedJobs: jobs.length, truncated };
}

export async function revertJob(
  store: Store,
  shop: string,
  jobId: string,
  sessionToken?: string,
  options?: { skipMonthlyQuota?: boolean },
): Promise<PriceJob | null> {
  const leaseToken = crypto.randomBytes(12).toString('hex');
  const { claimed, job } = await store.claimJobRevert(shop, jobId, leaseToken);
  if (!job || job.shop !== shop) return null;
  if (job.status === 'reverted') return job;
  if (!claimed) {
    throw new ConflictError('This job is already being reverted. Please wait a moment and try again.');
  }

  let reservedRevertMonth: string | null = null;

  try {
    if (job.affectedCount > 0 && (!job.hasSnapshot || job.snapshots.length === 0)) {
      throw new ValidationError(
        'Rollback snapshot has expired and is no longer available for this job',
        422,
      );
    }

    if (isPlanEnforced() && !options?.skipMonthlyQuota) {
      const session = await store.getShop(shop, { bypassCache: true });
      if (session) {
        const limits = PLAN_LIMITS[normalizePlan(session.plan)];
        const month = currentUsageMonth();
        const res = await store.reserveMonthlyRevert(shop, month, limits.maxMonthlyReverts);
        if (!res.allowed) {
          throw new PlanLimitError(
            `Monthly free rollback used (${res.used}/${limits.maxMonthlyReverts ?? 1}) — Upgrade to Growth ($9.99/mo) for unlimited rollbacks & 30-day retention.`,
          );
        }
        reservedRevertMonth = month;
      }
    }

    let revertCurrency: string | undefined = job.marketMeta?.currencyCode;
    let revertSkuByVariantId: Map<string, string> | undefined;

    if (job.kind === 'market_price' && job.marketMeta && job.snapshots.length > 0) {
      const isLive = job.shop !== 'demo-sandbox.myshopify.com' && Boolean(await store.getShop(job.shop));
      if (isLive) {
        const { variants } = await getCatalogForShop(store, job.shop, sessionToken);
        const liveVariantIds = new Set(variants.map((v) => v.id));
        const liveSnapshots = job.snapshots.filter((s) => liveVariantIds.has(s.variantId));
        const accessToken = await getValidAccessToken(store, job.shop, sessionToken);
        const toRestore = liveSnapshots.filter((s) => s.prevMarketFixed);
        const toDelete = liveSnapshots.filter((s) => !s.prevMarketFixed).map((s) => s.variantId);
        const restoredIds = new Set<string>();
        const deletedIds = new Set<string>();
        try {
          if (toRestore.length > 0) {
            await pushShopifyMarketFixedPrices(
              job.shop,
              accessToken,
              job.marketMeta.priceListId,
              job.marketMeta.currencyCode,
              toRestore.map((s) => ({
                variantId: s.variantId,
                price: s.prevPrice,
                compareAtPrice: s.prevCompareAt,
              })),
              (ids) => {
                for (const id of ids) restoredIds.add(id);
              },
              { ignoreNotFound: true },
            );
          }
          if (toDelete.length > 0) {
            await deleteShopifyMarketFixedPrices(
              job.shop,
              accessToken,
              job.marketMeta.priceListId,
              toDelete,
              (ids) => {
                for (const id of ids) deletedIds.add(id);
              },
              { ignoreNotFound: true },
            );
          }
          invalidateCatalogCache(job.shop);
        } catch (revertErr) {
          if (restoredIds.size > 0 || deletedIds.size > 0) {
            invalidateCatalogCache(job.shop);
            const remainingSnapshots = liveSnapshots.filter((s) =>
              s.prevMarketFixed ? !restoredIds.has(s.variantId) : !deletedIds.has(s.variantId),
            );
            if (remainingSnapshots.length > 0) {
              await store
                .replaceJobSnapshots(job.shop, job.id, remainingSnapshots)
                .catch((saveErr) => {
                  console.error(
                    `[revert] failed to narrow remaining market snapshots for ${job.id}:`,
                    saveErr,
                  );
                });
              const doneCount = restoredIds.size + deletedIds.size;
              throw new Error(
                `${(revertErr as Error).message} (${doneCount} market price(s) already restored; retry 1-Click Revert to finish remaining ${remainingSnapshots.length} item(s))`,
              );
            }
          }
          throw revertErr;
        }
      } else {
        const demoMarkets = await store.getDemoMarkets();
        const updatedMarkets = demoMarkets.map((m) => {
          if (m.priceListId !== job.marketMeta!.priceListId) return m;
          const nextFixed = { ...m.fixedPrices };
          for (const s of job.snapshots) {
            if (s.prevMarketFixed) {
              nextFixed[s.variantId] = {
                variantId: s.variantId,
                price: s.prevPrice,
                compareAtPrice: s.prevCompareAt,
                originType: 'FIXED',
              };
            } else {
              delete nextFixed[s.variantId];
            }
          }
          return { ...m, fixedPrices: nextFixed };
        });
        await store.saveDemoMarkets(updatedMarkets);
      }
    } else {
      const { variants, connected, currencyCode } = await getCatalogForShop(store, job.shop, sessionToken);
      revertCurrency = currencyCode;
      revertSkuByVariantId = new Map(variants.map((v) => [v.id, v.sku]));
      if (connected && job.snapshots.length > 0) {
        const accessToken = await getValidAccessToken(store, job.shop, sessionToken);
        if (job.kind === 'catalog') {
          const liveProductIds = new Set(variants.map((v) => v.productId));
          const liveSnapshots = job.snapshots.filter((s) => liveProductIds.has(s.productId));
          const seen = new Set<string>();
          const updates: Array<{
            productId: string;
            title?: string;
            status?: 'ACTIVE' | 'DRAFT' | 'ARCHIVED';
            vendor?: string;
            productType?: string;
          }> = [];
          for (const s of liveSnapshots) {
            if (seen.has(s.productId)) continue;
            seen.add(s.productId);
            updates.push({
              productId: s.productId,
              ...(s.prevTitle !== undefined && s.prevTitle !== s.newTitle ? { title: s.prevTitle } : {}),
              ...(s.prevStatus !== undefined && s.prevStatus !== s.newStatus ? { status: s.prevStatus } : {}),
              ...(s.prevVendor !== undefined && s.prevVendor !== s.newVendor ? { vendor: s.prevVendor } : {}),
              ...(s.prevProductType !== undefined && s.prevProductType !== s.newProductType
                ? { productType: s.prevProductType }
                : {}),
            });
          }
          const revertedProducts = new Set<string>();
          try {
            if (updates.length > 0) {
              await pushShopifyProductCatalogUpdates(job.shop, accessToken, updates, (pid) => {
                revertedProducts.add(pid);
              });
              invalidateCatalogCache(job.shop);
            }
          } catch (revertErr) {
            if (revertedProducts.size > 0) {
              invalidateCatalogCache(job.shop);
              const remainingSnapshots = liveSnapshots.filter((s) => !revertedProducts.has(s.productId));
              if (remainingSnapshots.length > 0) {
                await store.replaceJobSnapshots(job.shop, job.id, remainingSnapshots).catch((saveErr) => {
                  console.error(`[revert] failed to narrow remaining catalog snapshots for ${job.id}:`, saveErr);
                });
                throw new Error(
                  `${(revertErr as Error).message} (${revertedProducts.size} product(s) already restored; retry 1-Click Revert to finish remaining ${remainingSnapshots.length} item(s))`,
                );
              }
            }
            throw revertErr;
          }
        } else if (job.kind === 'inventory') {
          const liveInventoryItemIds = new Set(
            variants.map((v) => v.inventoryItemId).filter((id): id is string => Boolean(id)),
          );
          const liveSnapshots = job.snapshots.filter(
            (s) =>
              Boolean(s.inventoryItemId) &&
              liveInventoryItemIds.has(s.inventoryItemId!) &&
              Boolean(s.locationId) &&
              s.prevInventory !== undefined,
          );
          const byLocation = new Map<string, SnapshotItem[]>();
          for (const s of liveSnapshots) {
            const arr = byLocation.get(s.locationId!) ?? [];
            arr.push(s);
            byLocation.set(s.locationId!, arr);
          }
          const revertedInvIds = new Set<string>();
          try {
            for (const [locId, locSnaps] of byLocation.entries()) {
              await pushShopifyInventorySetQuantities(
                job.shop,
                accessToken,
                locId,
                locSnaps.map((s) => ({
                  inventoryItemId: s.inventoryItemId!,
                  quantity: s.prevInventory!,
                })),
                (ids) => {
                  for (const id of ids) revertedInvIds.add(`${locId}:${id}`);
                },
              );
            }
            if (byLocation.size > 0) invalidateCatalogCache(job.shop);
          } catch (revertErr) {
            if (revertedInvIds.size > 0) {
              invalidateCatalogCache(job.shop);
              const remainingSnapshots = liveSnapshots.filter(
                (s) => !revertedInvIds.has(`${s.locationId}:${s.inventoryItemId}`),
              );
              if (remainingSnapshots.length > 0) {
                await store.replaceJobSnapshots(job.shop, job.id, remainingSnapshots).catch((saveErr) => {
                  console.error(`[revert] failed to narrow remaining inventory snapshots for ${job.id}:`, saveErr);
                });
                throw new Error(
                  `${(revertErr as Error).message} (${revertedInvIds.size} inventory item(s) already restored; retry 1-Click Revert to finish remaining ${remainingSnapshots.length} item(s))`,
                );
              }
            }
            throw revertErr;
          }
        } else if (job.kind === 'csv_import') {
          const liveVariantIds = new Set(variants.map((v) => v.id));
          const liveProductIds = new Set(variants.map((v) => v.productId));
          const liveInventoryItemIds = new Set(
            variants.map((v) => v.inventoryItemId).filter((id): id is string => Boolean(id)),
          );
          const liveSnapshots = job.snapshots
            .filter((s) => liveVariantIds.has(s.variantId) || liveProductIds.has(s.productId))
            .map((s) =>
              s.inventoryItemId && !liveInventoryItemIds.has(s.inventoryItemId)
                ? { ...s, inventoryItemId: undefined }
                : s,
            );
          const revertedPrices = new Set<string>();
          const revertedCosts = new Set<string>();
          const revertedCatalog = new Set<string>();
          const tagMutations = new Map<string, { added: Set<string>; removed: Set<string> }>();
          try {
            const priceSnaps = liveSnapshots.filter((s) => liveVariantIds.has(s.variantId));
            if (priceSnaps.length > 0) {
              await applyPriceSnapshotsToTarget(
                job.shop,
                accessToken,
                variants,
                priceSnaps,
                'revert',
                {
                  onPriceBatch: (ids) => {
                    for (const id of ids) revertedPrices.add(id);
                  },
                  onCostItem: (id) => {
                    revertedCosts.add(id);
                  },
                },
                currencyCode,
              );
            }
            const seenTagProd = new Set<string>();
            const tagRevertChanges: Array<{ productId: string; add: string[]; remove: string[] }> = [];
            for (const s of liveSnapshots) {
              if (!liveProductIds.has(s.productId) || seenTagProd.has(s.productId)) continue;
              const { add, remove } = diffProductTags(s.newTags, s.prevTags);
              if (add.length > 0 || remove.length > 0) {
                seenTagProd.add(s.productId);
                tagRevertChanges.push({ productId: s.productId, add, remove });
              }
            }
            if (tagRevertChanges.length > 0) {
              await pushShopifyProductTags(job.shop, accessToken, tagRevertChanges, (m) => {
                const entry = tagMutations.get(m.productId) ?? { added: new Set(), removed: new Set() };
                for (const t of m.added) entry.added.add(t);
                for (const t of m.removed) entry.removed.add(t);
                tagMutations.set(m.productId, entry);
              });
            }
            const seenCatProd = new Set<string>();
            const catRevertUpdates: Array<{
              productId: string;
              title?: string;
              status?: 'ACTIVE' | 'DRAFT' | 'ARCHIVED';
            }> = [];
            for (const s of liveSnapshots) {
              if (!liveProductIds.has(s.productId) || seenCatProd.has(s.productId)) continue;
              const titleChanged = s.prevTitle !== undefined && s.prevTitle !== s.newTitle;
              const statusChanged = s.prevStatus !== undefined && s.prevStatus !== s.newStatus;
              if (titleChanged || statusChanged) {
                seenCatProd.add(s.productId);
                catRevertUpdates.push({
                  productId: s.productId,
                  ...(titleChanged ? { title: s.prevTitle } : {}),
                  ...(statusChanged ? { status: s.prevStatus } : {}),
                });
              }
            }
            if (catRevertUpdates.length > 0) {
              await pushShopifyProductCatalogUpdates(job.shop, accessToken, catRevertUpdates, (pid) => {
                revertedCatalog.add(pid);
              });
            }
            invalidateCatalogCache(job.shop);
          } catch (revertErr) {
            if (
              revertedPrices.size > 0 ||
              revertedCosts.size > 0 ||
              revertedCatalog.size > 0 ||
              tagMutations.size > 0
            ) {
              invalidateCatalogCache(job.shop);
              const remainingSnapshots = liveSnapshots
                .map((s) => {
                  const priceDone = revertedPrices.has(s.variantId);
                  const costDone = Boolean(s.inventoryItemId && revertedCosts.has(s.inventoryItemId));
                  const catDone = revertedCatalog.has(s.productId);
                  const tagEntry = tagMutations.get(s.productId);
                  let curTags = s.newTags;
                  if (tagEntry) {
                    curTags = applyPartialTagMutations(s.newTags, tagEntry);
                  }
                  return {
                    ...s,
                    newPrice: priceDone ? s.prevPrice : s.newPrice,
                    newCompareAt: priceDone ? s.prevCompareAt : s.newCompareAt,
                    newCost: costDone ? s.prevCost : s.newCost,
                    newTags: curTags,
                    newTitle: catDone ? s.prevTitle : s.newTitle,
                    newStatus: catDone ? s.prevStatus : s.newStatus,
                  };
                })
                .filter((s) => {
                  const tagDiff = diffProductTags(s.newTags, s.prevTags);
                  const tagsRemain = tagDiff.add.length > 0 || tagDiff.remove.length > 0;
                  return (
                    s.newPrice !== s.prevPrice ||
                    s.newCompareAt !== s.prevCompareAt ||
                    (s.newCost !== s.prevCost && Boolean(s.inventoryItemId)) ||
                    tagsRemain ||
                    (s.prevTitle !== undefined && s.newTitle !== s.prevTitle) ||
                    (s.prevStatus !== undefined && s.newStatus !== s.prevStatus)
                  );
                });
              if (remainingSnapshots.length > 0) {
                await store.replaceJobSnapshots(job.shop, job.id, remainingSnapshots).catch((saveErr) => {
                  console.error(`[revert] failed to narrow remaining CSV snapshots for ${job.id}:`, saveErr);
                });
                throw new Error(
                  `${(revertErr as Error).message} (partial restore completed; retry 1-Click Revert to finish remaining ${remainingSnapshots.length} item(s))`,
                );
              }
            }
            throw revertErr;
          }
        } else if (job.kind === 'tags') {
          const liveProductIds = new Set(variants.map((v) => v.productId));
          const liveSnapshots = job.snapshots.filter((s) => liveProductIds.has(s.productId));
          const seen = new Set<string>();
          const changes: Array<{ productId: string; add: string[]; remove: string[] }> = [];
          for (const s of liveSnapshots) {
            if (seen.has(s.productId)) continue;
            seen.add(s.productId);
            const { add, remove } = diffProductTags(s.newTags, s.prevTags);
            changes.push({
              productId: s.productId,
              add,
              remove,
            });
          }
          const productMutations = new Map<string, { added: Set<string>; removed: Set<string> }>();
          try {
            if (changes.length > 0) {
              await pushShopifyProductTags(job.shop, accessToken, changes, (m) => {
                const entry = productMutations.get(m.productId) ?? {
                  added: new Set(),
                  removed: new Set(),
                };
                for (const t of m.added) entry.added.add(t);
                for (const t of m.removed) entry.removed.add(t);
                productMutations.set(m.productId, entry);
              });
              invalidateCatalogCache(job.shop);
            }
          } catch (revertErr) {
            if (productMutations.size > 0) {
              invalidateCatalogCache(job.shop);
              const remainingSnapshots = liveSnapshots
                .map((s) => {
                  const entry = productMutations.get(s.productId);
                  if (!entry) return s;
                  const currentTags = applyPartialTagMutations(s.newTags, entry);
                  return { ...s, newTags: currentTags };
                })
                .filter((s) => {
                  const diff = diffProductTags(s.newTags, s.prevTags);
                  return diff.add.length > 0 || diff.remove.length > 0;
                });
              if (remainingSnapshots.length > 0) {
                await store
                  .replaceJobSnapshots(job.shop, job.id, remainingSnapshots)
                  .catch((saveErr) => {
                    console.error(
                      `[revert] failed to narrow remaining tag snapshots for ${job.id}:`,
                      saveErr,
                    );
                  });
                throw new Error(
                  `${(revertErr as Error).message} (${productMutations.size} product(s) already updated; retry 1-Click Revert to finish remaining ${remainingSnapshots.length} item(s))`,
                );
              }
            }
            throw revertErr;
          }
        } else {
          const liveVariantIds = new Set(variants.map((v) => v.id));
          const liveInventoryItemIds = new Set(
            variants.map((v) => v.inventoryItemId).filter((id): id is string => Boolean(id)),
          );
          const liveSnapshots = job.snapshots
            .filter((s) => liveVariantIds.has(s.variantId))
            .map((s) =>
              s.inventoryItemId && !liveInventoryItemIds.has(s.inventoryItemId)
                ? { ...s, inventoryItemId: undefined }
                : s,
            );
          const revertedPrices = new Set<string>();
          const revertedCosts = new Set<string>();
          try {
            if (liveSnapshots.length > 0) {
              await applyPriceSnapshotsToTarget(
                job.shop,
                accessToken,
                variants,
                liveSnapshots,
                'revert',
                {
                  onPriceBatch: (ids) => {
                    for (const id of ids) revertedPrices.add(id);
                  },
                  onCostItem: (id) => {
                    revertedCosts.add(id);
                  },
                },
                currencyCode,
              );
              invalidateCatalogCache(job.shop);
            }
          } catch (revertErr) {
            if (revertedPrices.size > 0 || revertedCosts.size > 0) {
              invalidateCatalogCache(job.shop);
              const remainingSnapshots = liveSnapshots
                .map((s) => {
                  const priceDone = revertedPrices.has(s.variantId);
                  const costDone = Boolean(s.inventoryItemId && revertedCosts.has(s.inventoryItemId));
                  return {
                    ...s,
                    newPrice: priceDone ? s.prevPrice : s.newPrice,
                    newCompareAt: priceDone ? s.prevCompareAt : s.newCompareAt,
                    newCost: costDone ? s.prevCost : s.newCost,
                  };
                })
                .filter(
                  (s) =>
                    s.newPrice !== s.prevPrice ||
                    s.newCompareAt !== s.prevCompareAt ||
                    (s.newCost !== s.prevCost && Boolean(s.inventoryItemId)),
                );
              if (remainingSnapshots.length > 0) {
                await store
                  .replaceJobSnapshots(job.shop, job.id, remainingSnapshots)
                  .catch((saveErr) => {
                    console.error(
                      `[revert] failed to narrow remaining snapshots for ${job.id}:`,
                      saveErr,
                    );
                  });
                throw new Error(
                  `${(revertErr as Error).message} (${revertedPrices.size} price(s) and ${revertedCosts.size} cost(s) already restored; retry 1-Click Revert to finish remaining ${remainingSnapshots.length} item(s))`,
                );
              }
            }
            throw revertErr;
          }
        }
      } else if (job.snapshots.length > 0) {
        if (job.kind === 'tags') {
          const byId = new Map<string, SnapshotItem>(job.snapshots.map((s) => [s.variantId, s]));
          const nextCatalog = variants.map((v) => {
            const s = byId.get(v.id);
            return s ? { ...v, tags: s.prevTags } : v;
          });
          await store.saveDemoCatalog(nextCatalog);
        } else if (job.kind === 'catalog') {
          const byProductId = new Map<string, SnapshotItem>();
          for (const s of job.snapshots) {
            if (!byProductId.has(s.productId)) byProductId.set(s.productId, s);
          }
          const nextCatalog = variants.map((v) => {
            const s = byProductId.get(v.productId);
            if (!s) return v;
            return {
              ...v,
              productTitle: s.prevTitle ?? v.productTitle,
              status: s.prevStatus ?? v.status,
              vendor: s.prevVendor ?? v.vendor,
              productType: s.prevProductType ?? v.productType,
            };
          });
          await store.saveDemoCatalog(nextCatalog);
        } else if (job.kind === 'inventory') {
          const byId = new Map<string, SnapshotItem>(job.snapshots.map((s) => [s.variantId, s]));
          const nextCatalog = variants.map((v) => {
            const s = byId.get(v.id);
            return s && s.prevInventory !== undefined
              ? { ...v, inventoryQuantity: s.prevInventory }
              : v;
          });
          await store.saveDemoCatalog(nextCatalog);
        } else if (job.kind === 'csv_import') {
          const byId = new Map<string, SnapshotItem>(job.snapshots.map((s) => [s.variantId, s]));
          const byProductId = new Map<string, SnapshotItem>();
          for (const s of job.snapshots) {
            if (!byProductId.has(s.productId)) byProductId.set(s.productId, s);
          }
          const nextCatalog = variants.map((v) => {
            const s = byId.get(v.id);
            const p = byProductId.get(v.productId);
            if (!s && !p) return v;
            return {
              ...v,
              ...(s
                ? {
                    price: s.prevPrice,
                    compareAtPrice: s.prevCompareAt,
                    unitCost: s.prevCost,
                  }
                : {}),
              ...(p?.prevTitle !== undefined ? { productTitle: p.prevTitle } : {}),
              ...(p?.prevStatus !== undefined ? { status: p.prevStatus } : {}),
              ...(p ? { tags: p.prevTags } : {}),
            };
          });
          await store.saveDemoCatalog(nextCatalog);
        } else {
          const nextCatalog = await applyPriceSnapshotsToTarget(
            job.shop,
            null,
            variants,
            job.snapshots,
            'revert',
          );
          if (nextCatalog) {
            await store.saveDemoCatalog(nextCatalog);
          }
        }
      }
    }

    const revertedAt = new Date().toISOString();
    await store.markJobReverted(job.shop, job.id, revertedAt);
    reservedRevertMonth = null;
    await pruneShopSnapshots(store, job.shop);
    if (OMNIBUS_PRICE_JOB_KINDS.has(job.kind) && job.snapshots.length > 0) {
      await safeRecordOmnibusObservations(
        store,
        job.shop,
        extractOmnibusObservations(job.snapshots, {
          source: 'revert',
          direction: 'revert',
          currency: revertCurrency,
          recordedAt: revertedAt,
          skuByVariantId: revertSkuByVariantId,
          jobKind: job.kind,
        }),
      );
    }
    return { ...job, status: 'reverted', revertedAt };
  } catch (err) {
    if (reservedRevertMonth) {
      await store.releaseMonthlyRevert(shop, reservedRevertMonth).catch((relErr) => {
        console.error(`[quota] failed to release monthly revert for ${shop}:`, relErr);
      });
    }
    await store.releaseJobRevertLease(shop, jobId, leaseToken).catch(() => {});
    throw err;
  }
}

const WEEKDAY_MAP: Record<string, number> = {
  Sun: 0,
  Mon: 1,
  Tue: 2,
  Wed: 3,
  Thu: 4,
  Fri: 5,
  Sat: 6,
};

function parseTimeMinutes(hhmm?: string): number | null {
  if (!hhmm) return null;
  const match = /^(\d{2}):(\d{2})$/.exec(hhmm.trim());
  if (!match) return null;
  const h = Number(match[1]);
  const m = Number(match[2]);
  if (h < 0 || h > 23 || m < 0 || m > 59) return null;
  return h * 60 + m;
}

export function getActiveWeeklyWindowKey(now: Date, sale: ScheduledSale): string | null {
  if (sale.scheduleType !== 'weekly') return null;
  const days = sale.weeklyDays ?? [];
  const startMin = parseTimeMinutes(sale.weeklyStartTime);
  const endMin = parseTimeMinutes(sale.weeklyEndTime);
  if (days.length === 0 || startMin === null || endMin === null || startMin === endMin) {
    return null;
  }

  let formatter: Intl.DateTimeFormat;
  try {
    formatter = new Intl.DateTimeFormat('en-US', {
      timeZone: sale.timezone || 'UTC',
      year: 'numeric',
      month: '2-digit',
      day: '2-digit',
      weekday: 'short',
      hour: '2-digit',
      minute: '2-digit',
      hourCycle: 'h23',
    });
  } catch {
    formatter = new Intl.DateTimeFormat('en-US', {
      timeZone: 'UTC',
      year: 'numeric',
      month: '2-digit',
      day: '2-digit',
      weekday: 'short',
      hour: '2-digit',
      minute: '2-digit',
      hourCycle: 'h23',
    });
  }

  const parts: Record<string, string> = {};
  for (const p of formatter.formatToParts(now)) {
    parts[p.type] = p.value;
  }
  const weekday = WEEKDAY_MAP[parts.weekday ?? ''] ?? 0;
  const hour = Number(parts.hour ?? 0) % 24;
  const minute = Number(parts.minute ?? 0);
  const currentMin = hour * 60 + minute;
  const dateKey = `${parts.year}-${parts.month}-${parts.day}`;

  if (startMin < endMin) {
    if (days.includes(weekday) && currentMin >= startMin && currentMin < endMin) {
      return `${dateKey}@${sale.weeklyStartTime}`;
    }
    return null;
  }

  if (days.includes(weekday) && currentMin >= startMin) {
    return `${dateKey}@${sale.weeklyStartTime}`;
  }
  if (currentMin < endMin && days.includes((weekday + 6) % 7)) {
    const prevDate = new Date(
      Date.UTC(Number(parts.year), Number(parts.month) - 1, Number(parts.day) - 1),
    );
    const prevKey = `${prevDate.getUTCFullYear()}-${String(prevDate.getUTCMonth() + 1).padStart(2, '0')}-${String(prevDate.getUTCDate()).padStart(2, '0')}`;
    return `${prevKey}@${sale.weeklyStartTime}`;
  }
  return null;
}

export async function activateScheduledSale(
  store: Store,
  sale: ScheduledSale,
  sessionToken?: string,
  windowKey?: string | null,
): Promise<ScheduledSale> {
  if (sale.status !== 'scheduled') return sale;
  const leaseToken = crypto.randomBytes(12).toString('hex');
  const { claimed, current } = await store.claimScheduleTransition(sale.id, 'scheduled', leaseToken);
  if (!claimed) {
    if (current && current.status !== 'scheduled') return current;
    throw new ConflictError('This scheduled sale is already starting. Please wait a moment.');
  }
  const activeSale = current!;

  try {
    const limits = await getShopLimits(store, activeSale.shop);
    if (isPlanEnforced()) {
      if (activeSale.scheduleType === 'weekly' && !limits.allowWeeklySchedule) {
        throw new PlanLimitError(
          `${limits.name} does not include recurring weekly schedules. Upgrade to Inkbevel Bulk Editor Pro or Scale.`,
        );
      }
      if (limits.maxActiveSchedules <= 0) {
        throw new PlanLimitError(
          `${limits.name} does not include scheduled flash sales. Upgrade to Inkbevel Bulk Editor Growth or higher.`,
        );
      }
      const existingSchedules = await store.listSchedules(activeSale.shop);
      const activeOtherCount = existingSchedules.filter(
        (s) => s.id !== activeSale.id && s.status === 'active',
      ).length;
      if (activeOtherCount >= limits.maxActiveSchedules) {
        throw new PlanLimitError(
          `${limits.name} supports up to ${limits.maxActiveSchedules} active flash sales. Upgrade your plan or end another active sale.`,
        );
      }
    }

    const deterministicKey =
      activeSale.scheduleType === 'weekly'
        ? windowKey && windowKey !== 'manual'
          ? `${activeSale.id}:${windowKey}`
          : null
        : `${activeSale.id}:once`;
    const deterministicJobId = deterministicKey
      ? `sched_${crypto.createHash('sha256').update(deterministicKey).digest('hex').slice(0, 16)}`
      : undefined;

    let job: PriceJob | null = deterministicJobId
      ? await store.getJob(activeSale.shop, deterministicJobId)
      : null;

    if (!job || job.status !== 'applied' || job.title.endsWith(' (Partial)')) {
      const targetJobId =
        deterministicJobId && job?.status === 'reverted'
          ? `${deterministicJobId}_${crypto.randomBytes(3).toString('hex')}`
          : deterministicJobId;
      const endMs = activeSale.endsAt ? new Date(activeSale.endsAt).getTime() : NaN;
      const daysUntilEnd = Number.isFinite(endMs)
        ? Math.max(0, Math.ceil((endMs - Date.now()) / 86_400_000))
        : 7;
      job = await applyBulkPriceJob(store, {
        id: targetJobId,
        shop: activeSale.shop,
        title: `Flash Sale: ${activeSale.name}`,
        kind: 'flash_sale',
        filter: activeSale.filter,
        rule: activeSale.rule,
        sessionToken,
        retentionDays: Math.max(limits.snapshotRetentionDays, daysUntilEnd + 7),
        skipPrune: true,
      });
    }

    const updated: ScheduledSale = {
      ...activeSale,
      status: 'active',
      jobId: job.id,
      lastTriggeredWindowKey: windowKey ?? activeSale.lastTriggeredWindowKey ?? null,
    };
    try {
      await store.upsertSchedule(updated);
    } catch {
      await sleep(250);
      await store.upsertSchedule(updated);
    }
    await pruneShopSnapshots(store, activeSale.shop);
    return updated;
  } catch (err) {
    await store.releaseScheduleLease(activeSale.id, leaseToken).catch(() => {});
    throw err;
  }
}

export async function revertScheduledSale(
  store: Store,
  sale: ScheduledSale,
  sessionToken?: string,
): Promise<ScheduledSale> {
  if (sale.status !== 'active') return sale;
  const leaseToken = crypto.randomBytes(12).toString('hex');
  const { claimed, current } = await store.claimScheduleTransition(sale.id, 'active', leaseToken);
  if (!claimed) {
    if (current && current.status !== 'active') return current;
    throw new ConflictError('This scheduled sale is already reverting. Please wait a moment.');
  }
  const activeSale = current!;

  try {
    if (activeSale.jobId) {
      await revertJob(store, activeSale.shop, activeSale.jobId, sessionToken, {
        skipMonthlyQuota: true,
      });
    }
    const updated: ScheduledSale =
      activeSale.scheduleType === 'weekly'
        ? { ...activeSale, status: 'scheduled', jobId: null }
        : { ...activeSale, status: 'reverted' };
    await store.upsertSchedule(updated);
    await pruneShopSnapshots(store, activeSale.shop);
    return updated;
  } catch (err) {
    await store.releaseScheduleLease(activeSale.id, leaseToken).catch(() => {});
    throw err;
  }
}

export async function syncActiveSchedulesForShop(
  store: Store,
  shop: string,
  sessionToken?: string,
): Promise<number> {
  const enforced = isPlanEnforced();
  const limits = await getShopLimits(store, shop);
  if (enforced && !limits.allowNewProductSync) return 0;
  const sales = await store.listSchedules(shop);
  const activeSyncSales = sales.filter(
    (s) => s.status === 'active' && Boolean(s.syncNewProducts) && Boolean(s.jobId),
  );
  if (activeSyncSales.length === 0) return 0;

  const { variants, connected, currencyCode } = await getCatalogForShop(store, shop, sessionToken);
  let workingVariants = variants;
  let demoChanged = false;
  let totalSynced = 0;
  let cachedStackContext:
    | {
        discounts: StoreDiscount[];
        collectionMembership: CollectionMembershipMap;
      }
    | null
    | undefined;

  for (const sale of activeSyncSales) {
    const leaseToken = crypto.randomBytes(12).toString('hex');
    const { claimed, current } = await store.claimScheduleTransition(
      sale.id,
      'active',
      leaseToken,
    );
    if (!claimed) {
      continue;
    }
    try {
      if (!current || !current.jobId || !current.syncNewProducts) {
        continue;
      }
      if (
        enforced &&
        current.rule.unitCostOp &&
        current.rule.unitCostOp !== 'keep' &&
        !limits.allowCostEditor
      ) {
        throw new PlanLimitError('Unit cost editing requires Inkbevel Bulk Editor Scale.');
      }
      const job = await store.getJob(shop, current.jobId);
      if (!job || job.status !== 'applied') continue;

      const existingIds = new Set(job.snapshots.map((s) => s.variantId));
      const newTargets = filterVariants(workingVariants, {
        ...current.filter,
        variantIds: undefined,
      }).filter((v) => !existingIds.has(v.id));
      if (newTargets.length === 0) continue;

      let stackContext: {
        discounts: StoreDiscount[];
        collectionMembership: CollectionMembershipMap;
      } | null = null;
      if (
        current.rule.includeDiscountStacking &&
        current.rule.marginFloorPct !== undefined &&
        current.rule.marginFloorPct !== null &&
        current.rule.marginFloorPct > 0
      ) {
        if (cachedStackContext === undefined) {
          cachedStackContext = await getMarginAuditDiscountsForShop(
            store,
            shop,
            sessionToken,
            currencyCode,
          );
        }
        stackContext = cachedStackContext;
      }

      const newSnapshots = computePriceSnapshotsWithStacking(
        newTargets,
        current.rule,
        currencyCode,
        stackContext,
      );
      const quota = await reserveJobQuota(
        store,
        shop,
        newSnapshots.length,
        job.affectedCount + newTargets.length,
      );
      const mutatedPrices = new Set<string>();
      const mutatedCosts = new Set<string>();
      try {
        const accessToken = connected ? await getValidAccessToken(store, shop, sessionToken) : null;
        const nextCatalog = await applyPriceSnapshotsToTarget(
          shop,
          accessToken,
          workingVariants,
          newSnapshots,
          'apply',
          connected
            ? {
                onPriceBatch: (ids) => {
                  for (const id of ids) mutatedPrices.add(id);
                },
                onCostItem: (id) => {
                  mutatedCosts.add(id);
                },
              }
            : undefined,
          currencyCode,
        );
        if (nextCatalog) {
          workingVariants = nextCatalog;
          demoChanged = true;
        } else {
          workingVariants = applySnapshotsToVariants(workingVariants, newSnapshots);
          if (connected) invalidateCatalogCache(shop);
        }
      } catch (err) {
        const partialSnapshots = connected
          ? buildPartialPriceSnapshots(newSnapshots, mutatedPrices, mutatedCosts)
          : [];
        if (partialSnapshots.length > 0) invalidateCatalogCache(shop);
        await releaseJobQuota(store, shop, quota, partialSnapshots.length);
        if (partialSnapshots.length > 0) {
          workingVariants = applySnapshotsToVariants(workingVariants, partialSnapshots);
          try {
            await store.appendJobSnapshots(shop, job.id, partialSnapshots);
            totalSynced += partialSnapshots.length;
          } catch (saveErr) {
            console.error(`[scheduler] failed to append partial sync snapshots for ${current.id}:`, saveErr);
          }
        }
        throw err;
      }

      await store.appendJobSnapshots(shop, job.id, newSnapshots);
      totalSynced += newSnapshots.length;
      const skuByVariantId = new Map(workingVariants.map((v) => [v.id, v.sku]));
      await safeRecordOmnibusObservations(
        store,
        shop,
        extractOmnibusObservations(newSnapshots, {
          source: 'flash_sale',
          direction: 'apply',
          currency: currencyCode,
          skuByVariantId,
        }),
      );
    } catch (err) {
      console.error(`[scheduler] sync failed for schedule ${current?.id ?? sale.id} (${shop}):`, err);
    } finally {
      await store.releaseScheduleLease(sale.id, leaseToken).catch(() => {});
    }
  }

  if (!connected && demoChanged) {
    await store.saveDemoCatalog(workingVariants);
  }
  return totalSynced;
}

export async function runSchedulerTick(store: Store): Promise<{
  started: number;
  reverted: number;
  driftChecked: number;
  driftAlerts: number;
  checkedAt: string;
}> {
  const now = Date.now();
  const nowDate = new Date(now);
  const sales = await store.listSchedules();
  const syncShops = new Set<string>();
  const pruneShops = new Set<string>();
  const isHourlyPrune = nowDate.getUTCMinutes() === 0;
  // Webhooks (products/create, products/update) handle real-time sync; poll every 15m as fallback.
  const isPeriodicSync = nowDate.getUTCMinutes() % 15 === 0;
  let started = 0;
  let reverted = 0;

  for (const sale of sales) {
    if (isHourlyPrune) pruneShops.add(sale.shop);
    let becameActive = false;
    let becameReverted = false;
    try {
      if (sale.scheduleType === 'weekly') {
        const windowKey = getActiveWeeklyWindowKey(nowDate, sale);
        if (sale.status === 'scheduled' && windowKey && windowKey !== sale.lastTriggeredWindowKey) {
          const updated = await activateScheduledSale(store, sale, undefined, windowKey);
          if (updated.status === 'active' && updated.jobId !== sale.jobId) {
            started += 1;
            becameActive = true;
          }
        } else if (
          sale.status === 'active' &&
          sale.lastTriggeredWindowKey !== 'manual' &&
          windowKey !== sale.lastTriggeredWindowKey
        ) {
          if (sale.autoRevert) {
            const updated = await revertScheduledSale(store, sale);
            if (updated.status !== 'active') {
              reverted += 1;
              becameReverted = true;
            }
          } else {
            const leaseToken = crypto.randomBytes(12).toString('hex');
            const { claimed, current } = await store.claimScheduleTransition(
              sale.id,
              'active',
              leaseToken,
            );
            if (claimed && current) {
              try {
                await store.upsertSchedule({ ...current, status: 'scheduled', jobId: null });
                becameReverted = true;
              } catch (resetErr) {
                await store.releaseScheduleLease(sale.id, leaseToken).catch(() => {});
                throw resetErr;
              }
            }
          }
        }
      } else if (sale.status === 'scheduled' && sale.startsAt && new Date(sale.startsAt).getTime() <= now) {
        const endsAtMs = sale.endsAt ? new Date(sale.endsAt).getTime() : NaN;
        if (Number.isFinite(endsAtMs) && endsAtMs <= now) {
          // Missed one-time window: close cleanly without flickering prices.
          const leaseToken = crypto.randomBytes(12).toString('hex');
          const { claimed, current } = await store.claimScheduleTransition(
            sale.id,
            'scheduled',
            leaseToken,
          );
          if (claimed && current) {
            try {
              await store.upsertSchedule({ ...current, status: 'reverted' });
              becameReverted = true;
            } catch (expireErr) {
              await store.releaseScheduleLease(sale.id, leaseToken).catch(() => {});
              throw expireErr;
            }
          }
        } else {
          const updated = await activateScheduledSale(store, sale);
          if (updated.status === 'active' && updated.jobId !== sale.jobId) {
            started += 1;
            becameActive = true;
          }
        }
      } else if (
        sale.status === 'active' &&
        sale.endsAt &&
        new Date(sale.endsAt).getTime() <= now
      ) {
        if (sale.autoRevert) {
          const updated = await revertScheduledSale(store, sale);
          if (updated.status !== 'active') {
            reverted += 1;
            becameReverted = true;
          }
        } else {
          const leaseToken = crypto.randomBytes(12).toString('hex');
          const { claimed, current } = await store.claimScheduleTransition(
            sale.id,
            'active',
            leaseToken,
          );
          if (claimed && current) {
            try {
              await store.upsertSchedule({ ...current, status: 'reverted' });
              becameReverted = true;
            } catch (completeErr) {
              await store.releaseScheduleLease(sale.id, leaseToken).catch(() => {});
              throw completeErr;
            }
          }
        }
      }
    } catch (err) {
      if (!(err instanceof ConflictError)) {
        console.error(`[scheduler] schedule ${sale.id} (${sale.shop}) failed:`, err);
      }
    }

    if (becameActive || becameReverted) {
      pruneShops.add(sale.shop);
    }
    const stillActive = (sale.status === 'active' && !becameReverted) || becameActive;
    if (
      stillActive &&
      sale.syncNewProducts &&
      (sale.jobId || becameActive) &&
      (becameActive || isPeriodicSync)
    ) {
      syncShops.add(sale.shop);
    }
  }

  for (const shop of syncShops) {
    try {
      await syncActiveSchedulesForShop(store, shop);
    } catch (err) {
      console.error(`[scheduler] sync failed for ${shop}:`, err);
    }
  }
  for (const shop of pruneShops) {
    try {
      await pruneShopSnapshots(store, shop);
    } catch (err) {
      console.error(`[scheduler] prune failed for ${shop}:`, err);
    }
  }
  let driftChecked = 0;
  let driftAlerts = 0;
  try {
    const drift = await runMarginDriftTick(store);
    driftChecked = drift.checked;
    driftAlerts = drift.alertsTriggered;
  } catch (err) {
    console.error('[scheduler] margin drift tick failed:', err);
  }
  return { started, reverted, driftChecked, driftAlerts, checkedAt: nowDate.toISOString() };
}

export function startScheduler(store: Store): NodeJS.Timeout {
  return setInterval(() => {
    void runSchedulerTick(store).catch((err) => {
      console.error('[scheduler] tick failed:', err);
    });
  }, 60_000);
}
