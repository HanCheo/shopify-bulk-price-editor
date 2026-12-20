import crypto from 'node:crypto';
import {
  computePriceChange,
  computeTagChange,
  filterVariants,
  summarizePriceRule,
  summarizeTagRule,
} from './engine.js';
import {
  PLAN_LIMITS,
  fetchShopifyProducts,
  getValidAccessToken,
  normalizePlan,
  pushShopifyProductTags,
  pushShopifyVariantPrices,
} from './shopify.js';
import type { Store } from './store.js';
import {
  PlanLimitError,
  type FilterSpec,
  type PlanLimits,
  type PriceJob,
  type PriceRule,
  type ProductVariant,
  type ScheduledSale,
  type SnapshotItem,
  type TagRule,
} from './types.js';

function isPlanEnforced(): boolean {
  return Boolean(process.env.SHOPIFY_API_KEY?.trim());
}

function currentUsageMonth(): string {
  return new Date().toISOString().slice(0, 7);
}

async function getShopLimits(store: Store, shop: string): Promise<PlanLimits> {
  const session = await store.getShop(shop);
  return PLAN_LIMITS[normalizePlan(session?.plan)];
}

async function enforceJobLimits(store: Store, shop: string, targetCount: number): Promise<void> {
  if (!isPlanEnforced()) return;
  const session = await store.getShop(shop);
  const limits = PLAN_LIMITS[normalizePlan(session?.plan)];

  if (targetCount > limits.maxVariantsPerJob) {
    throw new PlanLimitError(
      `${limits.name} allows up to ${limits.maxVariantsPerJob.toLocaleString()} variants per job (${targetCount.toLocaleString()} matched). Upgrade your plan to run larger jobs.`,
    );
  }

  if (limits.monthlyVariantLimit !== null) {
    const month = currentUsageMonth();
    const used = session && session.usageMonth === month ? (session.monthlyVariantCount ?? 0) : 0;
    if (used + targetCount > limits.monthlyVariantLimit) {
      throw new PlanLimitError(
        `${limits.name} includes ${limits.monthlyVariantLimit.toLocaleString()} variant edits per month (${used.toLocaleString()} used in ${month}). Upgrade to Takt Growth or Takt Pro for unlimited monthly edits.`,
      );
    }
  }
}

async function recordMonthlyUsage(store: Store, shop: string, count: number): Promise<void> {
  if (count <= 0) return;
  const session = await store.getShop(shop);
  if (!session) return;
  const month = currentUsageMonth();
  const prev = session.usageMonth === month ? (session.monthlyVariantCount ?? 0) : 0;
  await store.upsertShop({
    ...session,
    usageMonth: month,
    monthlyVariantCount: prev + count,
    updatedAt: new Date().toISOString(),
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

export async function getCatalogForShop(
  store: Store,
  shop: string,
  sessionToken?: string,
): Promise<{
  variants: ProductVariant[];
  connected: boolean;
}> {
  if (shop !== 'demo-sandbox.myshopify.com') {
    const session = await store.getShop(shop);
    if (session) {
      const accessToken = await getValidAccessToken(store, shop, sessionToken);
      const variants = await fetchShopifyProducts(shop, accessToken);
      return { variants, connected: true };
    }
  }
  return { variants: await store.getDemoCatalog(), connected: false };
}

export async function applyBulkPriceJob(
  store: Store,
  params: {
    shop: string;
    title: string;
    kind: 'price' | 'flash_sale';
    filter: FilterSpec;
    rule: PriceRule;
    sessionToken?: string;
    retentionDays?: number;
    skipPrune?: boolean;
  },
): Promise<PriceJob> {
  const { variants, connected } = await getCatalogForShop(store, params.shop, params.sessionToken);
  const targets = filterVariants(variants, params.filter);
  await enforceJobLimits(store, params.shop, targets.length);
  const snapshots = targets.map((v) => computePriceChange(v, params.rule));

  if (connected && snapshots.length > 0) {
    const accessToken = await getValidAccessToken(store, params.shop, params.sessionToken);
    await pushShopifyVariantPrices(
      params.shop,
      accessToken,
      snapshots.map((s) => ({
        productId: s.productId,
        variantId: s.variantId,
        price: s.newPrice,
        compareAtPrice: s.newCompareAt,
      })),
    );
  } else if (snapshots.length > 0) {
    const byId = new Map(snapshots.map((s) => [s.variantId, s]));
    const nextCatalog = variants.map((v) => {
      const s = byId.get(v.id);
      if (!s) return v;
      return { ...v, price: s.newPrice, compareAtPrice: s.newCompareAt, unitCost: s.newCost };
    });
    await store.saveDemoCatalog(nextCatalog);
  }

  const limits = await getShopLimits(store, params.shop);
  const job: PriceJob = {
    id: `job_${crypto.randomBytes(6).toString('hex')}`,
    shop: params.shop,
    kind: params.kind,
    title: params.title,
    ruleSummary: summarizePriceRule(params.rule),
    status: 'applied',
    affectedCount: snapshots.length,
    hasSnapshot: snapshots.length > 0,
    snapshotCount: snapshots.length,
    createdAt: new Date().toISOString(),
    revertedAt: null,
    snapshots,
  };
  await store.createJob(job, params.retentionDays ?? limits.snapshotRetentionDays);
  await recordMonthlyUsage(store, params.shop, snapshots.length);
  if (!params.skipPrune) {
    await pruneShopSnapshots(store, params.shop);
  }
  return job;
}

export async function applyBulkTagJob(
  store: Store,
  params: {
    shop: string;
    title: string;
    filter: FilterSpec;
    rule: TagRule;
    sessionToken?: string;
  },
): Promise<PriceJob> {
  const { variants, connected } = await getCatalogForShop(store, params.shop, params.sessionToken);
  const targets = filterVariants(variants, params.filter);
  await enforceJobLimits(store, params.shop, targets.length);
  const snapshots = targets.map((v) => computeTagChange(v, params.rule));

  if (connected && snapshots.length > 0) {
    const accessToken = await getValidAccessToken(store, params.shop, params.sessionToken);
    const seenProduct = new Set<string>();
    const productChanges: Array<{ productId: string; add: string[]; remove: string[] }> = [];
    for (const s of snapshots) {
      if (seenProduct.has(s.productId)) continue;
      seenProduct.add(s.productId);
      const prevSet = new Set(s.prevTags);
      const nextSet = new Set(s.newTags);
      productChanges.push({
        productId: s.productId,
        add: s.newTags.filter((t) => !prevSet.has(t)),
        remove: s.prevTags.filter((t) => !nextSet.has(t)),
      });
    }
    await pushShopifyProductTags(params.shop, accessToken, productChanges);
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
    snapshots,
  };
  await store.createJob(job, limits.snapshotRetentionDays);
  await recordMonthlyUsage(store, params.shop, snapshots.length);
  await pruneShopSnapshots(store, params.shop);
  return job;
}

export async function revertJob(
  store: Store,
  shop: string,
  jobId: string,
  sessionToken?: string,
): Promise<PriceJob | null> {
  const job = await store.getJob(shop, jobId);
  if (!job || job.status === 'reverted') return job;

  if (job.affectedCount > 0 && (!job.hasSnapshot || job.snapshots.length === 0)) {
    throw new Error('Rollback snapshot has expired and is no longer available for this job');
  }

  const { variants, connected } = await getCatalogForShop(store, job.shop, sessionToken);
  if (connected && job.snapshots.length > 0) {
    const accessToken = await getValidAccessToken(store, job.shop, sessionToken);
    if (job.kind === 'tags') {
      const seen = new Set<string>();
      const changes: Array<{ productId: string; add: string[]; remove: string[] }> = [];
      for (const s of job.snapshots) {
        if (seen.has(s.productId)) continue;
        seen.add(s.productId);
        const prevSet = new Set(s.prevTags);
        const newSet = new Set(s.newTags);
        changes.push({
          productId: s.productId,
          add: s.prevTags.filter((t) => !newSet.has(t)),
          remove: s.newTags.filter((t) => !prevSet.has(t)),
        });
      }
      await pushShopifyProductTags(job.shop, accessToken, changes);
    } else {
      await pushShopifyVariantPrices(
        job.shop,
        accessToken,
        job.snapshots.map((s) => ({
          productId: s.productId,
          variantId: s.variantId,
          price: s.prevPrice,
          compareAtPrice: s.prevCompareAt,
        })),
      );
    }
  } else if (job.snapshots.length > 0) {
    const byId = new Map<string, SnapshotItem>(job.snapshots.map((s) => [s.variantId, s]));
    const nextCatalog = variants.map((v) => {
      const s = byId.get(v.id);
      if (!s) return v;
      return job.kind === 'tags'
        ? { ...v, tags: s.prevTags }
        : { ...v, price: s.prevPrice, compareAtPrice: s.prevCompareAt, unitCost: s.prevCost };
    });
    await store.saveDemoCatalog(nextCatalog);
  }

  const revertedAt = new Date().toISOString();
  await store.markJobReverted(job.shop, job.id, revertedAt);
  await pruneShopSnapshots(store, job.shop);
  return { ...job, status: 'reverted', revertedAt };
}

export async function activateScheduledSale(
  store: Store,
  sale: ScheduledSale,
  sessionToken?: string,
): Promise<ScheduledSale> {
  if (sale.status !== 'scheduled') return sale;
  const limits = await getShopLimits(store, sale.shop);
  const daysUntilEnd = Math.max(
    0,
    Math.ceil((new Date(sale.endsAt).getTime() - Date.now()) / 86_400_000),
  );
  const job = await applyBulkPriceJob(store, {
    shop: sale.shop,
    title: `Flash Sale: ${sale.name}`,
    kind: 'flash_sale',
    filter: sale.filter,
    rule: sale.rule,
    sessionToken,
    retentionDays: Math.max(limits.snapshotRetentionDays, daysUntilEnd + 7),
    skipPrune: true,
  });
  const updated: ScheduledSale = { ...sale, status: 'active', jobId: job.id };
  await store.upsertSchedule(updated);
  await pruneShopSnapshots(store, sale.shop);
  return updated;
}

export async function revertScheduledSale(
  store: Store,
  sale: ScheduledSale,
  sessionToken?: string,
): Promise<ScheduledSale> {
  if (sale.status !== 'active') return sale;
  if (sale.jobId) {
    await revertJob(store, sale.shop, sale.jobId, sessionToken);
  }
  const updated: ScheduledSale = { ...sale, status: 'reverted' };
  await store.upsertSchedule(updated);
  await pruneShopSnapshots(store, sale.shop);
  return updated;
}

export async function runSchedulerTick(store: Store): Promise<{
  started: number;
  reverted: number;
  checkedAt: string;
}> {
  const now = Date.now();
  const sales = await store.listSchedules();
  const touchedShops = new Set<string>();
  let started = 0;
  let reverted = 0;
  for (const sale of sales) {
    touchedShops.add(sale.shop);
    if (sale.status === 'scheduled' && new Date(sale.startsAt).getTime() <= now) {
      await activateScheduledSale(store, sale);
      started += 1;
    } else if (
      sale.status === 'active' &&
      sale.autoRevert &&
      new Date(sale.endsAt).getTime() <= now
    ) {
      await revertScheduledSale(store, sale);
      reverted += 1;
    }
  }
  for (const shop of touchedShops) {
    await pruneShopSnapshots(store, shop);
  }
  return { started, reverted, checkedAt: new Date(now).toISOString() };
}

export function startScheduler(store: Store): NodeJS.Timeout {
  return setInterval(() => {
    void runSchedulerTick(store).catch((err) => {
      console.error('[scheduler] tick failed:', err);
    });
  }, 60_000);
}
