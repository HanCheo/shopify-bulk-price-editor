import crypto from 'node:crypto';
import {
  computePriceChange,
  computeTagChange,
  filterVariants,
  summarizePriceRule,
  summarizeTagRule,
} from './engine.js';
import {
  fetchShopifyProducts,
  pushShopifyProductTags,
  pushShopifyVariantPrices,
} from './shopify.js';
import type { Store } from './store.js';
import type {
  FilterSpec,
  PriceJob,
  PriceRule,
  ProductVariant,
  ScheduledSale,
  SnapshotItem,
  TagRule,
} from './types.js';

export async function getCatalogForShop(store: Store, shop: string): Promise<{
  variants: ProductVariant[];
  connected: boolean;
}> {
  if (shop !== 'demo-sandbox.myshopify.com') {
    const session = await store.getShop(shop);
    if (session) {
      const variants = await fetchShopifyProducts(shop, session.accessToken);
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
  },
): Promise<PriceJob> {
  const { variants, connected } = await getCatalogForShop(store, params.shop);
  const targets = filterVariants(variants, params.filter);
  const snapshots = targets.map((v) => computePriceChange(v, params.rule));

  if (connected && snapshots.length > 0) {
    const session = await store.getShop(params.shop);
    if (session) {
      await pushShopifyVariantPrices(
        params.shop,
        session.accessToken,
        snapshots.map((s) => ({
          productId: s.productId,
          variantId: s.variantId,
          price: s.newPrice,
          compareAtPrice: s.newCompareAt,
        })),
      );
    }
  } else if (snapshots.length > 0) {
    const byId = new Map(snapshots.map((s) => [s.variantId, s]));
    const nextCatalog = variants.map((v) => {
      const s = byId.get(v.id);
      if (!s) return v;
      return { ...v, price: s.newPrice, compareAtPrice: s.newCompareAt, unitCost: s.newCost };
    });
    await store.saveDemoCatalog(nextCatalog);
  }

  const job: PriceJob = {
    id: `job_${crypto.randomBytes(6).toString('hex')}`,
    shop: params.shop,
    kind: params.kind,
    title: params.title,
    ruleSummary: summarizePriceRule(params.rule),
    status: 'applied',
    affectedCount: snapshots.length,
    createdAt: new Date().toISOString(),
    revertedAt: null,
    snapshots,
  };
  await store.createJob(job);
  return job;
}

export async function applyBulkTagJob(
  store: Store,
  params: {
    shop: string;
    title: string;
    filter: FilterSpec;
    rule: TagRule;
  },
): Promise<PriceJob> {
  const { variants, connected } = await getCatalogForShop(store, params.shop);
  const targets = filterVariants(variants, params.filter);
  const snapshots = targets.map((v) => computeTagChange(v, params.rule));

  if (connected && snapshots.length > 0) {
    const session = await store.getShop(params.shop);
    if (session) {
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
      await pushShopifyProductTags(params.shop, session.accessToken, productChanges);
    }
  } else if (snapshots.length > 0) {
    const byId = new Map(snapshots.map((s) => [s.variantId, s]));
    const nextCatalog = variants.map((v) => {
      const s = byId.get(v.id);
      return s ? { ...v, tags: s.newTags } : v;
    });
    await store.saveDemoCatalog(nextCatalog);
  }

  const job: PriceJob = {
    id: `job_${crypto.randomBytes(6).toString('hex')}`,
    shop: params.shop,
    kind: 'tags',
    title: params.title,
    ruleSummary: summarizeTagRule(params.rule),
    status: 'applied',
    affectedCount: snapshots.length,
    createdAt: new Date().toISOString(),
    revertedAt: null,
    snapshots,
  };
  await store.createJob(job);
  return job;
}

export async function revertJob(store: Store, jobId: string): Promise<PriceJob | null> {
  const job = await store.getJob(jobId);
  if (!job || job.status === 'reverted') return job;

  const { variants, connected } = await getCatalogForShop(store, job.shop);
  if (connected && job.snapshots.length > 0) {
    const session = await store.getShop(job.shop);
    if (session) {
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
        await pushShopifyProductTags(job.shop, session.accessToken, changes);
      } else {
        await pushShopifyVariantPrices(
          job.shop,
          session.accessToken,
          job.snapshots.map((s) => ({
            productId: s.productId,
            variantId: s.variantId,
            price: s.prevPrice,
            compareAtPrice: s.prevCompareAt,
          })),
        );
      }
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
  await store.markJobReverted(job.id, revertedAt);
  return { ...job, status: 'reverted', revertedAt };
}

export async function activateScheduledSale(store: Store, sale: ScheduledSale): Promise<ScheduledSale> {
  if (sale.status !== 'scheduled') return sale;
  const job = await applyBulkPriceJob(store, {
    shop: sale.shop,
    title: `Flash Sale: ${sale.name}`,
    kind: 'flash_sale',
    filter: sale.filter,
    rule: sale.rule,
  });
  const updated: ScheduledSale = { ...sale, status: 'active', jobId: job.id };
  await store.upsertSchedule(updated);
  return updated;
}

export async function revertScheduledSale(store: Store, sale: ScheduledSale): Promise<ScheduledSale> {
  if (sale.status !== 'active') return sale;
  if (sale.jobId) {
    await revertJob(store, sale.jobId);
  }
  const updated: ScheduledSale = { ...sale, status: 'reverted' };
  await store.upsertSchedule(updated);
  return updated;
}

export async function runSchedulerTick(store: Store): Promise<{
  started: number;
  reverted: number;
  checkedAt: string;
}> {
  const now = Date.now();
  const sales = await store.listSchedules();
  let started = 0;
  let reverted = 0;
  for (const sale of sales) {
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
  return { started, reverted, checkedAt: new Date(now).toISOString() };
}

export function startScheduler(store: Store): NodeJS.Timeout {
  return setInterval(() => {
    void runSchedulerTick(store).catch((err) => {
      console.error('[scheduler] tick failed:', err);
    });
  }, 60_000);
}
