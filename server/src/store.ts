import crypto from 'node:crypto';
import fs from 'node:fs/promises';
import path from 'node:path';
import { gunzipSync, gzipSync } from 'node:zlib';
import { Firestore, Timestamp, type DocumentReference } from '@google-cloud/firestore';
import { Pool, type PoolClient } from 'pg';
import { createDemoCatalog, createDemoDiscounts, createDemoJobs, createDemoMarkets } from './demoCatalog.js';
import { createDemoOmnibusLedger, normalizeOmnibusCurrency, omnibusRecordKey } from './omnibusLedger.js';
import { normalizePlan } from './shopify.js';
import {
  ValidationError,
  normalizeLocalePreference,
  type AutoDiscount,
  type MarginDriftAlert,
  type MarginDriftCadenceHours,
  type MarginDriftConfig,
  type MarginDriftRiskItem,
  type MarginDriftWebhookStatus,
  type MarketCatalogInfo,
  type OmnibusLedgerRecord,
  type PlanKey,
  type PlanLimits,
  type PriceJob,
  type ProductVariant,
  type ScheduledSale,
  type ShopSession,
  type ShopSettings,
  type SnapshotItem,
} from './types.js';

const SNAPSHOT_CHUNK_BYTES = 700_000;
const PG_SNAPSHOT_BATCH_SIZE = 500;
const FIRESTORE_BATCH_LIMIT = 400;
const JOB_LIST_LIMIT = 50;
const REVERTED_GRACE_MS = 24 * 60 * 60 * 1000;
const DAY_MS = 86_400_000;
const DEFAULT_LEASE_TTL_MS = 15 * 60 * 1000;
export const MAX_SCHEDULE_VARIANT_IDS = 15_000;

export interface ShopTokenPatch {
  accessToken: string;
  scope?: string;
  refreshToken: string | null;
  tokenExpiresAt: string | null;
  refreshTokenExpiresAt: string | null;
}

interface JsonDb {
  shops: Record<string, ShopSession>;
  shopSettings?: Record<string, ShopSettings>;
  jobs: PriceJob[];
  schedules: ScheduledSale[];
  demoCatalog: ProductVariant[];
  demoMarkets?: MarketCatalogInfo[];
  demoDiscounts?: AutoDiscount[];
  omnibusLedger?: OmnibusLedgerRecord[];
  marginDriftConfigs?: Record<string, MarginDriftConfig>;
  marginDriftAlerts?: Record<string, MarginDriftAlert[]>;
}

export interface Store {
  mode: 'firestore' | 'postgres' | 'json';
  init(): Promise<void>;
  close(): Promise<void>;
  getShop(shop: string, options?: { bypassCache?: boolean }): Promise<ShopSession | null>;
  upsertShop(session: ShopSession): Promise<void>;
  updateShopTokens(shop: string, patch: ShopTokenPatch): Promise<void>;
  updateShopPlan(shop: string, plan: PlanKey): Promise<void>;
  getShopSettings(shop: string): Promise<ShopSettings>;
  updateShopSettings(shop: string, settings: ShopSettings): Promise<ShopSettings>;
  reserveMonthlyUsage(
    shop: string,
    month: string,
    delta: number,
    limit: number | null,
  ): Promise<{ allowed: boolean; used: number }>;
  releaseMonthlyUsage(shop: string, month: string, delta: number): Promise<void>;
  reserveMonthlyRevert(
    shop: string,
    month: string,
    limit: number | null,
  ): Promise<{ allowed: boolean; used: number }>;
  releaseMonthlyRevert(shop: string, month: string): Promise<void>;
  deleteShop(shop: string): Promise<void>;
  getDemoCatalog(): Promise<ProductVariant[]>;
  saveDemoCatalog(variants: ProductVariant[]): Promise<void>;
  getDemoMarkets(): Promise<MarketCatalogInfo[]>;
  saveDemoMarkets(markets: MarketCatalogInfo[]): Promise<void>;
  getDemoDiscounts(): Promise<AutoDiscount[]>;
  saveDemoDiscounts(discounts: AutoDiscount[]): Promise<void>;
  listJobs(shop: string): Promise<PriceJob[]>;
  getJob(shop: string, id: string): Promise<PriceJob | null>;
  createJob(job: PriceJob, retentionDays?: number): Promise<void>;
  appendJobSnapshots(shop: string, jobId: string, newSnapshots: SnapshotItem[]): Promise<void>;
  replaceJobSnapshots(shop: string, jobId: string, snapshots: SnapshotItem[]): Promise<void>;
  claimJobRevert(
    shop: string,
    id: string,
    leaseToken: string,
    ttlMs?: number,
  ): Promise<{ claimed: boolean; job: PriceJob | null }>;
  releaseJobRevertLease(shop: string, id: string, leaseToken: string): Promise<void>;
  markJobReverted(shop: string, id: string, revertedAt: string): Promise<void>;
  pruneSnapshots(shop: string, limits: PlanLimits, protectedJobIds: Set<string>): Promise<number>;
  listSchedules(shop?: string): Promise<ScheduledSale[]>;
  getSchedule(id: string): Promise<ScheduledSale | null>;
  claimScheduleTransition(
    id: string,
    expectedStatus: ScheduledSale['status'],
    leaseToken: string,
    ttlMs?: number,
  ): Promise<{ claimed: boolean; current: ScheduledSale | null }>;
  releaseScheduleLease(id: string, leaseToken: string): Promise<void>;
  upsertSchedule(sale: ScheduledSale): Promise<void>;
  deleteSchedule(id: string): Promise<void>;
  listOmnibusLedger(shop: string): Promise<OmnibusLedgerRecord[]>;
  upsertOmnibusLedgerRecords(shop: string, records: OmnibusLedgerRecord[]): Promise<void>;
  getMarginDriftConfig(shop: string): Promise<MarginDriftConfig | null>;
  saveMarginDriftConfig(shop: string, config: MarginDriftConfig): Promise<void>;
  listEnabledMarginDriftShops(
    limit?: number,
  ): Promise<Array<{ shop: string; config: MarginDriftConfig }>>;
  listMarginDriftAlerts(shop: string, limit?: number): Promise<MarginDriftAlert[]>;
  saveMarginDriftAlert(shop: string, alert: MarginDriftAlert): Promise<void>;
  acknowledgeMarginDriftAlert(shop: string, alertId: string): Promise<MarginDriftAlert | null>;
}

interface PruneCandidate {
  id: string;
  status: 'applied' | 'reverted';
  createdAt: string;
  revertedAt: string | null;
  snapshotCount: number;
}

export function selectJobIdsToPrune(
  candidates: PruneCandidate[],
  limits: PlanLimits,
  protectedJobIds: Set<string>,
  nowMs = Date.now(),
): string[] {
  const sorted = candidates.slice().sort((a, b) => b.createdAt.localeCompare(a.createdAt));
  const retentionMs = limits.snapshotRetentionDays * DAY_MS;
  const toPrune: string[] = [];
  let keptCount = 0;
  let keptRows = 0;

  for (const job of sorted) {
    if (protectedJobIds.has(job.id)) continue;

    if (job.status === 'reverted') {
      const revertedMs = new Date(job.revertedAt ?? job.createdAt).getTime();
      if (nowMs - revertedMs >= REVERTED_GRACE_MS) {
        toPrune.push(job.id);
        continue;
      }
    }

    const ageMs = nowMs - new Date(job.createdAt).getTime();
    if (
      ageMs <= retentionMs &&
      keptCount < limits.maxSnapshotJobs &&
      keptRows + job.snapshotCount <= limits.maxSnapshotRows
    ) {
      keptCount += 1;
      keptRows += job.snapshotCount;
    } else {
      toPrune.push(job.id);
    }
  }

  return toPrune;
}

function toBuffer(value: unknown): Buffer | null {
  if (!value) return null;
  if (Buffer.isBuffer(value)) return value;
  if (value instanceof Uint8Array) {
    return Buffer.from(value.buffer, value.byteOffset, value.byteLength);
  }
  return null;
}

function createJsonStore(filePath: string): Store {
  let cache: JsonDb | null = null;
  const scheduleLeases = new Map<string, { token: string; until: number }>();
  const jobRevertLeases = new Map<string, { token: string; until: number }>();

  async function load(): Promise<JsonDb> {
    if (cache) return cache;
    try {
      const raw = await fs.readFile(filePath, 'utf8');
      cache = JSON.parse(raw) as JsonDb;
      return cache;
    } catch {
      const demoCatalog = createDemoCatalog();
      cache = {
        shops: {},
        jobs: createDemoJobs('demo-sandbox.myshopify.com', demoCatalog),
        schedules: [],
        demoCatalog,
        demoMarkets: createDemoMarkets(),
        demoDiscounts: createDemoDiscounts(),
        omnibusLedger: createDemoOmnibusLedger('demo-sandbox.myshopify.com', demoCatalog),
      };
      await save(cache);
      return cache;
    }
  }

  async function save(db: JsonDb): Promise<void> {
    await fs.mkdir(path.dirname(filePath), { recursive: true });
    await fs.writeFile(filePath, JSON.stringify(db, null, 2), 'utf8');
  }

  return {
    mode: 'json',
    async init() {
      await load();
    },
    async close() {},
    async getShop(shop) {
      const db = await load();
      const s = db.shops[shop];
      return s
        ? {
            ...s,
            plan: normalizePlan(s.plan),
            localePreference: normalizeLocalePreference(s.localePreference),
          }
        : null;
    },
    async upsertShop(session) {
      const db = await load();
      const existing = db.shops[session.shop];
      db.shops[session.shop] = {
        ...session,
        plan: normalizePlan(session.plan),
        localePreference: normalizeLocalePreference(
          session.localePreference ?? existing?.localePreference ?? db.shopSettings?.[session.shop]?.localePreference,
        ),
      };
      await save(db);
    },
    async updateShopTokens(shop, patch) {
      const db = await load();
      const existing = db.shops[shop];
      if (!existing) return;
      db.shops[shop] = {
        ...existing,
        accessToken: patch.accessToken,
        scope: patch.scope !== undefined ? patch.scope : existing.scope,
        refreshToken: patch.refreshToken,
        tokenExpiresAt: patch.tokenExpiresAt,
        refreshTokenExpiresAt: patch.refreshTokenExpiresAt,
        updatedAt: new Date().toISOString(),
      };
      await save(db);
    },
    async updateShopPlan(shop, plan) {
      const db = await load();
      const existing = db.shops[shop];
      if (!existing) return;
      db.shops[shop] = {
        ...existing,
        plan: normalizePlan(plan),
        updatedAt: new Date().toISOString(),
      };
      await save(db);
    },
    async getShopSettings(shop) {
      const db = await load();
      const raw = db.shops[shop]?.localePreference ?? db.shopSettings?.[shop]?.localePreference;
      return { localePreference: normalizeLocalePreference(raw) };
    },
    async updateShopSettings(shop, settings) {
      const db = await load();
      const localePreference = normalizeLocalePreference(settings.localePreference);
      const existing = db.shops[shop];
      if (existing) {
        db.shops[shop] = {
          ...existing,
          localePreference,
          updatedAt: new Date().toISOString(),
        };
      } else {
        db.shopSettings = { ...(db.shopSettings ?? {}), [shop]: { localePreference } };
      }
      await save(db);
      return { localePreference };
    },
    async reserveMonthlyUsage(shop, month, delta, limit) {
      if (delta <= 0) return { allowed: true, used: 0 };
      const db = await load();
      const s = db.shops[shop];
      if (!s) return { allowed: true, used: 0 };
      const prev = s.usageMonth === month ? (s.monthlyVariantCount ?? 0) : 0;
      if (limit !== null && prev + delta > limit) {
        return { allowed: false, used: prev };
      }
      db.shops[shop] = {
        ...s,
        usageMonth: month,
        monthlyVariantCount: prev + delta,
        updatedAt: new Date().toISOString(),
      };
      await save(db);
      return { allowed: true, used: prev + delta };
    },
    async releaseMonthlyUsage(shop, month, delta) {
      if (delta <= 0) return;
      const db = await load();
      const s = db.shops[shop];
      if (!s || s.usageMonth !== month) return;
      db.shops[shop] = {
        ...s,
        monthlyVariantCount: Math.max(0, (s.monthlyVariantCount ?? 0) - delta),
        updatedAt: new Date().toISOString(),
      };
      await save(db);
    },
    async reserveMonthlyRevert(shop, month, limit) {
      const db = await load();
      const s = db.shops[shop];
      if (!s) return { allowed: true, used: 0 };
      const prev = s.revertUsageMonth === month ? (s.monthlyRevertCount ?? 0) : 0;
      if (limit !== null && prev + 1 > limit) {
        return { allowed: false, used: prev };
      }
      db.shops[shop] = {
        ...s,
        revertUsageMonth: month,
        monthlyRevertCount: prev + 1,
        updatedAt: new Date().toISOString(),
      };
      await save(db);
      return { allowed: true, used: prev + 1 };
    },
    async releaseMonthlyRevert(shop, month) {
      const db = await load();
      const s = db.shops[shop];
      if (!s || s.revertUsageMonth !== month) return;
      db.shops[shop] = {
        ...s,
        monthlyRevertCount: Math.max(0, (s.monthlyRevertCount ?? 0) - 1),
        updatedAt: new Date().toISOString(),
      };
      await save(db);
    },
    async deleteShop(shop) {
      const db = await load();
      delete db.shops[shop];
      if (db.shopSettings) delete db.shopSettings[shop];
      db.jobs = db.jobs.filter((j) => j.shop !== shop);
      db.schedules = db.schedules.filter((s) => s.shop !== shop);
      db.omnibusLedger = (db.omnibusLedger ?? []).filter((r) => r.shop !== shop);
      if (db.marginDriftConfigs) delete db.marginDriftConfigs[shop];
      if (db.marginDriftAlerts) delete db.marginDriftAlerts[shop];
      await save(db);
    },
    async getDemoCatalog() {
      const db = await load();
      return db.demoCatalog;
    },
    async saveDemoCatalog(variants) {
      const db = await load();
      db.demoCatalog = variants;
      await save(db);
    },
    async getDemoMarkets() {
      const db = await load();
      if (!db.demoMarkets) {
        db.demoMarkets = createDemoMarkets();
        await save(db);
      }
      return db.demoMarkets;
    },
    async saveDemoMarkets(markets) {
      const db = await load();
      db.demoMarkets = markets;
      await save(db);
    },
    async getDemoDiscounts() {
      const db = await load();
      if (!db.demoDiscounts) {
        db.demoDiscounts = createDemoDiscounts();
        await save(db);
      }
      return db.demoDiscounts;
    },
    async saveDemoDiscounts(discounts) {
      const db = await load();
      db.demoDiscounts = discounts;
      await save(db);
    },
    async listJobs(shop) {
      const db = await load();
      return db.jobs
        .filter((j) => j.shop === shop)
        .sort((a, b) => b.createdAt.localeCompare(a.createdAt))
        .slice(0, JOB_LIST_LIMIT)
        .map((j) => ({
          ...j,
          hasSnapshot: j.hasSnapshot ?? j.snapshots.length > 0,
          snapshotCount: j.snapshotCount ?? j.snapshots.length,
          snapshots: [],
        }));
    },
    async getJob(shop, id) {
      const db = await load();
      const job = db.jobs.find((j) => j.id === id && j.shop === shop);
      if (!job) return null;
      return {
        ...job,
        hasSnapshot: job.hasSnapshot ?? job.snapshots.length > 0,
        snapshotCount: job.snapshotCount ?? job.snapshots.length,
        snapshots: job.snapshots ?? [],
      };
    },
    async createJob(job) {
      const db = await load();
      db.jobs = db.jobs.filter((j) => !(j.id === job.id && j.shop === job.shop));
      db.jobs.unshift({
        ...job,
        hasSnapshot: job.hasSnapshot ?? job.snapshots.length > 0,
        snapshotCount: job.snapshotCount ?? job.snapshots.length,
      });
      await save(db);
    },
    async appendJobSnapshots(shop, jobId, newSnapshots) {
      if (newSnapshots.length === 0) return;
      const db = await load();
      const job = db.jobs.find((j) => j.id === jobId && j.shop === shop);
      if (!job) return;
      job.snapshots = [...(job.snapshots ?? []), ...newSnapshots];
      job.affectedCount = job.snapshots.length;
      job.snapshotCount = job.snapshots.length;
      job.hasSnapshot = job.snapshots.length > 0;
      await save(db);
    },
    async replaceJobSnapshots(shop, jobId, snapshots) {
      const db = await load();
      const job = db.jobs.find((j) => j.id === jobId && j.shop === shop);
      if (!job) return;
      job.snapshots = snapshots;
      job.snapshotCount = snapshots.length;
      job.hasSnapshot = snapshots.length > 0;
      await save(db);
    },
    async claimJobRevert(shop, id, leaseToken, ttlMs = DEFAULT_LEASE_TTL_MS) {
      const db = await load();
      const job = db.jobs.find((j) => j.id === id && j.shop === shop);
      if (!job) return { claimed: false, job: null };
      const normalized: PriceJob = {
        ...job,
        hasSnapshot: job.hasSnapshot ?? job.snapshots.length > 0,
        snapshotCount: job.snapshotCount ?? job.snapshots.length,
        snapshots: job.snapshots ?? [],
      };
      if (normalized.status === 'reverted') {
        return { claimed: false, job: normalized };
      }
      const key = `${shop}:${id}`;
      const now = Date.now();
      const existing = jobRevertLeases.get(key);
      if (existing && existing.until > now) {
        return { claimed: false, job: normalized };
      }
      jobRevertLeases.set(key, { token: leaseToken, until: now + ttlMs });
      return { claimed: true, job: normalized };
    },
    async releaseJobRevertLease(shop, id, leaseToken) {
      const key = `${shop}:${id}`;
      const existing = jobRevertLeases.get(key);
      if (existing && existing.token === leaseToken) {
        jobRevertLeases.delete(key);
      }
    },
    async markJobReverted(shop, id, revertedAt) {
      jobRevertLeases.delete(`${shop}:${id}`);
      const db = await load();
      const job = db.jobs.find((j) => j.id === id && j.shop === shop);
      if (job) {
        job.status = 'reverted';
        job.revertedAt = revertedAt;
        await save(db);
      }
    },
    async pruneSnapshots(shop, limits, protectedJobIds) {
      const db = await load();
      const candidates: PruneCandidate[] = db.jobs
        .filter((j) => j.shop === shop && (j.hasSnapshot ?? j.snapshots.length > 0))
        .map((j) => ({
          id: j.id,
          status: j.status,
          createdAt: j.createdAt,
          revertedAt: j.revertedAt,
          snapshotCount: j.snapshotCount ?? j.snapshots.length,
        }));
      const pruneSet = new Set(selectJobIdsToPrune(candidates, limits, protectedJobIds));
      if (pruneSet.size === 0) return 0;

      for (const job of db.jobs) {
        if (job.shop === shop && pruneSet.has(job.id)) {
          job.snapshots = [];
          job.hasSnapshot = false;
        }
      }
      await save(db);
      return pruneSet.size;
    },
    async listSchedules(shop) {
      const db = await load();
      return (shop ? db.schedules.filter((s) => s.shop === shop) : db.schedules)
        .slice()
        .sort((a, b) => b.createdAt.localeCompare(a.createdAt));
    },
    async getSchedule(id) {
      const db = await load();
      return db.schedules.find((s) => s.id === id) ?? null;
    },
    async claimScheduleTransition(id, expectedStatus, leaseToken, ttlMs = DEFAULT_LEASE_TTL_MS) {
      const db = await load();
      const current = db.schedules.find((s) => s.id === id) ?? null;
      if (!current || current.status !== expectedStatus) {
        return { claimed: false, current };
      }
      const now = Date.now();
      const existing = scheduleLeases.get(id);
      if (existing && existing.until > now) {
        return { claimed: false, current };
      }
      scheduleLeases.set(id, { token: leaseToken, until: now + ttlMs });
      return { claimed: true, current };
    },
    async releaseScheduleLease(id, leaseToken) {
      const existing = scheduleLeases.get(id);
      if (existing && existing.token === leaseToken) {
        scheduleLeases.delete(id);
      }
    },
    async upsertSchedule(sale) {
      scheduleLeases.delete(sale.id);
      const db = await load();
      const idx = db.schedules.findIndex((s) => s.id === sale.id);
      if (idx >= 0) db.schedules[idx] = sale;
      else db.schedules.unshift(sale);
      await save(db);
    },
    async deleteSchedule(id) {
      scheduleLeases.delete(id);
      const db = await load();
      db.schedules = db.schedules.filter((s) => s.id !== id);
      await save(db);
    },
    async listOmnibusLedger(shop) {
      const db = await load();
      if (!db.omnibusLedger && shop === 'demo-sandbox.myshopify.com') {
        db.omnibusLedger = createDemoOmnibusLedger(shop, db.demoCatalog);
        await save(db);
      }
      return (db.omnibusLedger ?? []).filter((r) => r.shop === shop);
    },
    async upsertOmnibusLedgerRecords(shop, records) {
      if (records.length === 0) return;
      const db = await load();
      const current = db.omnibusLedger ?? [];
      const indexByKey = new Map<string, number>();
      current.forEach((r, idx) => {
        indexByKey.set(`${r.shop}::${omnibusRecordKey(r.variantId, r.currency)}`, idx);
      });
      for (const rec of records) {
        const normalized: OmnibusLedgerRecord = {
          ...rec,
          shop,
          currency: normalizeOmnibusCurrency(rec.currency),
        };
        const k = `${shop}::${omnibusRecordKey(normalized.variantId, normalized.currency)}`;
        const existingIdx = indexByKey.get(k);
        if (existingIdx !== undefined) {
          current[existingIdx] = normalized;
        } else {
          indexByKey.set(k, current.length);
          current.push(normalized);
        }
      }
      db.omnibusLedger = current;
      await save(db);
    },
    async getMarginDriftConfig(shop) {
      const db = await load();
      const cfg = db.marginDriftConfigs?.[shop];
      return cfg ? { ...cfg } : null;
    },
    async saveMarginDriftConfig(shop, config) {
      const db = await load();
      if (!db.marginDriftConfigs) db.marginDriftConfigs = {};
      db.marginDriftConfigs[shop] = { ...config };
      await save(db);
    },
    async listEnabledMarginDriftShops(limit = 30) {
      const db = await load();
      const out: Array<{ shop: string; config: MarginDriftConfig }> = [];
      for (const [shop, cfg] of Object.entries(db.marginDriftConfigs ?? {})) {
        if (cfg.enabled) out.push({ shop, config: { ...cfg } });
      }
      out.sort((a, b) => (a.config.lastCheckedAt ?? '').localeCompare(b.config.lastCheckedAt ?? ''));
      return out.slice(0, limit);
    },
    async listMarginDriftAlerts(shop, limit = 30) {
      const db = await load();
      const list = db.marginDriftAlerts?.[shop] ?? [];
      return list
        .slice()
        .sort((a, b) => b.checkedAt.localeCompare(a.checkedAt))
        .slice(0, limit);
    },
    async saveMarginDriftAlert(shop, alert) {
      const db = await load();
      if (!db.marginDriftAlerts) db.marginDriftAlerts = {};
      const list = db.marginDriftAlerts[shop] ?? [];
      db.marginDriftAlerts[shop] = [alert, ...list.filter((a) => a.id !== alert.id)].slice(0, 100);
      await save(db);
    },
    async acknowledgeMarginDriftAlert(shop, alertId) {
      const db = await load();
      const list = db.marginDriftAlerts?.[shop];
      if (!list) return null;
      const item = list.find((a) => a.id === alertId);
      if (!item) return null;
      item.acknowledged = true;
      await save(db);
      return { ...item };
    },
  };
}

function createFirestoreStore(): Store {
  const projectId = process.env.FIRESTORE_PROJECT_ID?.trim();
  const db = new Firestore({
    ...(projectId ? { projectId } : {}),
    ignoreUndefinedProperties: true,
  });
  // shortcut: local demo catalog stays in memory when Firestore runs without a Shopify store
  let demoCatalog = createDemoCatalog();
  let demoMarkets = createDemoMarkets();
  let demoDiscounts = createDemoDiscounts();

  async function commitDeletes(refs: DocumentReference[]): Promise<void> {
    for (let i = 0; i < refs.length; i += FIRESTORE_BATCH_LIMIT) {
      const batch = db.batch();
      for (const ref of refs.slice(i, i + FIRESTORE_BATCH_LIMIT)) {
        batch.delete(ref);
      }
      await batch.commit();
    }
  }

  async function deleteSnapshotDocs(jobId: string): Promise<void> {
    const snapRef = db.collection('job_snapshots').doc(jobId);
    const chunkDocs = await snapRef.collection('chunks').listDocuments();
    if (chunkDocs.length > 0) {
      await commitDeletes(chunkDocs);
    }
    await snapRef.delete();
  }

  async function readFirestoreSnapshots(jobId: string): Promise<{
    snapshots: SnapshotItem[] | null;
    expiresAt?: Timestamp;
  }> {
    const snapRef = db.collection('job_snapshots').doc(jobId);
    const snapDoc = await snapRef.get();
    if (!snapDoc.exists) return { snapshots: null };
    const sd = snapDoc.data()!;
    const chunkCount = Number(sd.chunkCount ?? 0);
    let compressed: Buffer | null = null;

    if (chunkCount === 0) {
      compressed = toBuffer(sd.data);
    } else {
      const chunkPrefix = typeof sd.chunkPrefix === 'string' && sd.chunkPrefix ? sd.chunkPrefix : '';
      const refs = Array.from({ length: chunkCount }, (_, i) =>
        snapRef.collection('chunks').doc(chunkPrefix ? `${chunkPrefix}_${i}` : String(i)),
      );
      const chunkDocs = await db.getAll(...refs);
      const buffers: Buffer[] = [];
      for (const chunkDoc of chunkDocs) {
        const part = toBuffer(chunkDoc.data()?.data);
        if (!part) return { snapshots: null, expiresAt: sd.expiresAt as Timestamp | undefined };
        buffers.push(part);
      }
      compressed = Buffer.concat(buffers);
    }

    if (!compressed) return { snapshots: null, expiresAt: sd.expiresAt as Timestamp | undefined };
    return {
      snapshots: JSON.parse(gunzipSync(compressed).toString('utf8')) as SnapshotItem[],
      expiresAt: sd.expiresAt as Timestamp | undefined,
    };
  }

  async function writeFirestoreSnapshots(
    jobId: string,
    shop: string,
    createdAt: string,
    expiresAt: Timestamp,
    snapshots: SnapshotItem[],
  ): Promise<void> {
    const compressed = gzipSync(Buffer.from(JSON.stringify(snapshots), 'utf8'));
    const snapRef = db.collection('job_snapshots').doc(jobId);
    const snapshotCount = snapshots.length;

    if (compressed.byteLength <= SNAPSHOT_CHUNK_BYTES) {
      await snapRef.set({
        jobId,
        shop,
        chunkCount: 0,
        itemCount: snapshotCount,
        createdAt,
        expiresAt,
        data: compressed,
      });
      const oldChunks = await snapRef.collection('chunks').listDocuments();
      if (oldChunks.length > 0) {
        await commitDeletes(oldChunks);
      }
      return;
    }

    const chunkCount = Math.ceil(compressed.byteLength / SNAPSHOT_CHUNK_BYTES);
    const chunkPrefix = crypto.randomBytes(6).toString('hex');
    const keepIds = new Set<string>();

    for (let i = 0; i < chunkCount; i += FIRESTORE_BATCH_LIMIT) {
      const batch = db.batch();
      const end = Math.min(i + FIRESTORE_BATCH_LIMIT, chunkCount);
      for (let idx = i; idx < end; idx++) {
        const docId = `${chunkPrefix}_${idx}`;
        keepIds.add(docId);
        const slice = Buffer.from(
          compressed.subarray(idx * SNAPSHOT_CHUNK_BYTES, (idx + 1) * SNAPSHOT_CHUNK_BYTES),
        );
        batch.set(snapRef.collection('chunks').doc(docId), {
          index: idx,
          shop,
          expiresAt,
          data: slice,
        });
      }
      await batch.commit();
    }

    await snapRef.set({
      jobId,
      shop,
      chunkCount,
      chunkPrefix,
      itemCount: snapshotCount,
      createdAt,
      expiresAt,
    });

    const existingChunks = await snapRef.collection('chunks').listDocuments();
    const staleChunks = existingChunks.filter((ref) => !keepIds.has(ref.id));
    if (staleChunks.length > 0) {
      await commitDeletes(staleChunks);
    }
  }

  function stripScheduleLease(raw: Record<string, unknown>): ScheduledSale {
    const copy = { ...raw };
    delete copy.leaseToken;
    delete copy.leaseUntil;
    return copy as unknown as ScheduledSale;
  }

  function mapFirestoreJobDoc(shop: string, docId: string, d: Record<string, unknown>): PriceJob {
    return {
      id: String(d.id ?? docId),
      shop: String(d.shop ?? shop),
      kind: d.kind as PriceJob['kind'],
      title: String(d.title ?? ''),
      ruleSummary: String(d.ruleSummary ?? ''),
      status: d.status as PriceJob['status'],
      affectedCount: Number(d.affectedCount ?? 0),
      hasSnapshot: Boolean(d.hasSnapshot),
      snapshotCount: Number(d.snapshotCount ?? d.affectedCount ?? 0),
      createdAt: String(d.createdAt ?? ''),
      revertedAt: d.revertedAt ? String(d.revertedAt) : null,
      ...(d.marketMeta ? { marketMeta: d.marketMeta as PriceJob['marketMeta'] } : {}),
      ...(d.config ? { config: d.config as PriceJob['config'] } : {}),
      snapshots: [],
    };
  }

  function isFirestoreNotFound(err: unknown): boolean {
    if (!err || typeof err !== 'object') return false;
    const code = 'code' in err ? err.code : undefined;
    if (code === 5 || code === '5' || code === 'NOT_FOUND') return true;
    const message = 'message' in err ? err.message : undefined;
    return typeof message === 'string' && message.includes('NOT_FOUND');
  }

  // Short-TTL in-memory cache avoids 3-5 redundant Firestore reads per API request
  const SHOP_CACHE_TTL_MS = 30_000;
  const SHOP_CACHE_MAX_SIZE = 5_000;
  const shopCache = new Map<string, { value: ShopSession | null; expiresAt: number }>();

  function setShopCache(shop: string, value: ShopSession | null): void {
    const now = Date.now();
    shopCache.delete(shop);
    if (shopCache.size >= SHOP_CACHE_MAX_SIZE) {
      for (const [k, entry] of shopCache) {
        if (entry.expiresAt <= now) shopCache.delete(k);
      }
      while (shopCache.size >= SHOP_CACHE_MAX_SIZE) {
        const oldest = shopCache.keys().next().value;
        if (oldest === undefined) break;
        shopCache.delete(oldest);
      }
    }
    shopCache.set(shop, { value, expiresAt: now + SHOP_CACHE_TTL_MS });
  }

  return {
    mode: 'firestore',
    async init() {},
    async close() {
      shopCache.clear();
      await db.terminate();
    },
    async getShop(shop, options) {
      if (!options?.bypassCache) {
        const cached = shopCache.get(shop);
        if (cached) {
          if (cached.expiresAt > Date.now()) {
            shopCache.delete(shop);
            shopCache.set(shop, cached);
            return cached.value ? { ...cached.value } : null;
          }
          shopCache.delete(shop);
        }
      }
      const doc = await db.collection('shops').doc(shop).get();
      if (!doc.exists) {
        setShopCache(shop, null);
        return null;
      }
      const d = doc.data() as ShopSession;
      const session: ShopSession = {
        shop: d.shop ?? shop,
        accessToken: d.accessToken,
        scope: d.scope ?? '',
        plan: normalizePlan(d.plan),
        installedAt: d.installedAt,
        updatedAt: d.updatedAt,
        refreshToken: d.refreshToken ?? null,
        tokenExpiresAt: d.tokenExpiresAt ?? null,
        refreshTokenExpiresAt: d.refreshTokenExpiresAt ?? null,
        monthlyVariantCount: d.monthlyVariantCount ?? 0,
        usageMonth: d.usageMonth ?? null,
        monthlyRevertCount: d.monthlyRevertCount ?? 0,
        revertUsageMonth: d.revertUsageMonth ?? null,
        localePreference: normalizeLocalePreference(d.localePreference),
      };
      setShopCache(shop, session);
      return { ...session };
    },
    async upsertShop(session) {
      const normalized: ShopSession = {
        shop: session.shop,
        accessToken: session.accessToken,
        scope: session.scope,
        plan: normalizePlan(session.plan),
        installedAt: session.installedAt,
        updatedAt: session.updatedAt,
        refreshToken: session.refreshToken ?? null,
        tokenExpiresAt: session.tokenExpiresAt ?? null,
        refreshTokenExpiresAt: session.refreshTokenExpiresAt ?? null,
        monthlyVariantCount: session.monthlyVariantCount ?? 0,
        usageMonth: session.usageMonth ?? null,
        monthlyRevertCount: session.monthlyRevertCount ?? 0,
        revertUsageMonth: session.revertUsageMonth ?? null,
        ...(session.localePreference !== undefined
          ? { localePreference: normalizeLocalePreference(session.localePreference) }
          : {}),
      };
      await db.collection('shops').doc(session.shop).set(normalized, { merge: true });
      shopCache.delete(session.shop);
    },
    async updateShopTokens(shop, patch) {
      const updatedAt = new Date().toISOString();
      const fields: Record<string, unknown> = {
        accessToken: patch.accessToken,
        refreshToken: patch.refreshToken,
        tokenExpiresAt: patch.tokenExpiresAt,
        refreshTokenExpiresAt: patch.refreshTokenExpiresAt,
        updatedAt,
      };
      if (patch.scope !== undefined) {
        fields.scope = patch.scope;
      }
      try {
        await db.collection('shops').doc(shop).update(fields);
      } catch (err) {
        if (!isFirestoreNotFound(err)) throw err;
      }
      shopCache.delete(shop);
    },
    async updateShopPlan(shop, plan) {
      try {
        await db.collection('shops').doc(shop).update({
          plan: normalizePlan(plan),
          updatedAt: new Date().toISOString(),
        });
      } catch (err) {
        if (!isFirestoreNotFound(err)) throw err;
      }
      shopCache.delete(shop);
    },
    async getShopSettings(shop) {
      const s = await this.getShop(shop);
      return { localePreference: normalizeLocalePreference(s?.localePreference) };
    },
    async updateShopSettings(shop, settings) {
      const localePreference = normalizeLocalePreference(settings.localePreference);
      try {
        await db.collection('shops').doc(shop).update({
          localePreference,
          updatedAt: new Date().toISOString(),
        });
      } catch (err) {
        if (!isFirestoreNotFound(err)) throw err;
      }
      shopCache.delete(shop);
      return { localePreference };
    },
    async reserveMonthlyUsage(shop, month, delta, limit) {
      if (delta <= 0) return { allowed: true, used: 0 };
      const shopRef = db.collection('shops').doc(shop);
      const res = await db.runTransaction(async (tx) => {
        const doc = await tx.get(shopRef);
        if (!doc.exists) return { allowed: true, used: 0, updated: null as ShopSession | null };
        const d = doc.data() as ShopSession;
        const prev = d.usageMonth === month ? Number(d.monthlyVariantCount ?? 0) : 0;
        if (limit !== null && prev + delta > limit) {
          return { allowed: false, used: prev, updated: null as ShopSession | null };
        }
        const nextCount = prev + delta;
        const updatedAt = new Date().toISOString();
        tx.update(shopRef, { usageMonth: month, monthlyVariantCount: nextCount, updatedAt });
        return {
          allowed: true,
          used: nextCount,
          updated: {
            shop: d.shop ?? shop,
            accessToken: d.accessToken,
            scope: d.scope ?? '',
            plan: normalizePlan(d.plan),
            installedAt: d.installedAt,
            updatedAt,
            refreshToken: d.refreshToken ?? null,
            tokenExpiresAt: d.tokenExpiresAt ?? null,
            refreshTokenExpiresAt: d.refreshTokenExpiresAt ?? null,
            monthlyVariantCount: nextCount,
            usageMonth: month,
            monthlyRevertCount: Number(d.monthlyRevertCount ?? 0),
            revertUsageMonth: d.revertUsageMonth ?? null,
            localePreference: normalizeLocalePreference(d.localePreference),
          } satisfies ShopSession,
        };
      });
      if (res.updated) {
        setShopCache(shop, res.updated);
      }
      return { allowed: res.allowed, used: res.used };
    },
    async releaseMonthlyUsage(shop, month, delta) {
      if (delta <= 0) return;
      const shopRef = db.collection('shops').doc(shop);
      const updated = await db.runTransaction(async (tx) => {
        const doc = await tx.get(shopRef);
        if (!doc.exists) return null;
        const d = doc.data() as ShopSession;
        if (d.usageMonth !== month) return null;
        const prev = Number(d.monthlyVariantCount ?? 0);
        const nextCount = Math.max(0, prev - delta);
        const updatedAt = new Date().toISOString();
        tx.update(shopRef, { monthlyVariantCount: nextCount, updatedAt });
        return {
          shop: d.shop ?? shop,
          accessToken: d.accessToken,
          scope: d.scope ?? '',
          plan: normalizePlan(d.plan),
          installedAt: d.installedAt,
          updatedAt,
          refreshToken: d.refreshToken ?? null,
          tokenExpiresAt: d.tokenExpiresAt ?? null,
          refreshTokenExpiresAt: d.refreshTokenExpiresAt ?? null,
          monthlyVariantCount: nextCount,
          usageMonth: month,
          monthlyRevertCount: Number(d.monthlyRevertCount ?? 0),
          revertUsageMonth: d.revertUsageMonth ?? null,
          localePreference: normalizeLocalePreference(d.localePreference),
        } satisfies ShopSession;
      });
      if (updated) {
        setShopCache(shop, updated);
      }
    },
    async reserveMonthlyRevert(shop, month, limit) {
      const shopRef = db.collection('shops').doc(shop);
      const res = await db.runTransaction(async (tx) => {
        const doc = await tx.get(shopRef);
        if (!doc.exists) return { allowed: true, used: 0, updated: null as ShopSession | null };
        const d = doc.data() as ShopSession;
        const prev = d.revertUsageMonth === month ? Number(d.monthlyRevertCount ?? 0) : 0;
        if (limit !== null && prev + 1 > limit) {
          return { allowed: false, used: prev, updated: null as ShopSession | null };
        }
        const nextCount = prev + 1;
        const updatedAt = new Date().toISOString();
        tx.update(shopRef, { revertUsageMonth: month, monthlyRevertCount: nextCount, updatedAt });
        return {
          allowed: true,
          used: nextCount,
          updated: {
            shop: d.shop ?? shop,
            accessToken: d.accessToken,
            scope: d.scope ?? '',
            plan: normalizePlan(d.plan),
            installedAt: d.installedAt,
            updatedAt,
            refreshToken: d.refreshToken ?? null,
            tokenExpiresAt: d.tokenExpiresAt ?? null,
            refreshTokenExpiresAt: d.refreshTokenExpiresAt ?? null,
            monthlyVariantCount: Number(d.monthlyVariantCount ?? 0),
            usageMonth: d.usageMonth ?? null,
            monthlyRevertCount: nextCount,
            revertUsageMonth: month,
            localePreference: normalizeLocalePreference(d.localePreference),
          } satisfies ShopSession,
        };
      });
      if (res.updated) {
        setShopCache(shop, res.updated);
      }
      return { allowed: res.allowed, used: res.used };
    },
    async releaseMonthlyRevert(shop, month) {
      const shopRef = db.collection('shops').doc(shop);
      const updated = await db.runTransaction(async (tx) => {
        const doc = await tx.get(shopRef);
        if (!doc.exists) return null;
        const d = doc.data() as ShopSession;
        if (d.revertUsageMonth !== month) return null;
        const prev = Number(d.monthlyRevertCount ?? 0);
        const nextCount = Math.max(0, prev - 1);
        const updatedAt = new Date().toISOString();
        tx.update(shopRef, { monthlyRevertCount: nextCount, updatedAt });
        return {
          shop: d.shop ?? shop,
          accessToken: d.accessToken,
          scope: d.scope ?? '',
          plan: normalizePlan(d.plan),
          installedAt: d.installedAt,
          updatedAt,
          refreshToken: d.refreshToken ?? null,
          tokenExpiresAt: d.tokenExpiresAt ?? null,
          refreshTokenExpiresAt: d.refreshTokenExpiresAt ?? null,
          monthlyVariantCount: Number(d.monthlyVariantCount ?? 0),
          usageMonth: d.usageMonth ?? null,
          monthlyRevertCount: nextCount,
          revertUsageMonth: month,
          localePreference: normalizeLocalePreference(d.localePreference),
        } satisfies ShopSession;
      });
      if (updated) {
        setShopCache(shop, updated);
      }
    },
    async deleteShop(shop) {
      shopCache.delete(shop);
      const shopRef = db.collection('shops').doc(shop);
      const jobRefs = await shopRef.collection('jobs').listDocuments();
      if (jobRefs.length > 0) await commitDeletes(jobRefs);

      const snapSnap = await db.collection('job_snapshots').where('shop', '==', shop).get();
      for (const doc of snapSnap.docs) {
        const chunkRefs = await doc.ref.collection('chunks').listDocuments();
        if (chunkRefs.length > 0) await commitDeletes(chunkRefs);
      }
      if (snapSnap.docs.length > 0) {
        await commitDeletes(snapSnap.docs.map((d) => d.ref));
      }

      try {
        const orphanChunks = await db.collectionGroup('chunks').where('shop', '==', shop).get();
        if (orphanChunks.docs.length > 0) {
          await commitDeletes(orphanChunks.docs.map((d) => d.ref));
        }
      } catch (err) {
        console.warn('[store] deleteShop orphan chunk cleanup skipped:', err);
      }

      const schedSnap = await db.collection('schedules').where('shop', '==', shop).get();
      if (schedSnap.docs.length > 0) {
        await commitDeletes(schedSnap.docs.map((d) => d.ref));
      }

      const ledgerRefs = await shopRef.collection('omnibus_ledger').listDocuments();
      if (ledgerRefs.length > 0) await commitDeletes(ledgerRefs);

      const driftAlertRefs = await shopRef.collection('margin_drift_alerts').listDocuments();
      if (driftAlertRefs.length > 0) {
        await commitDeletes(driftAlertRefs);
      }
      await db.collection('margin_drift_configs').doc(shop).delete().catch(() => {});

      await shopRef.delete();
    },
    async getDemoCatalog() {
      return demoCatalog;
    },
    async saveDemoCatalog(variants) {
      demoCatalog = variants;
    },
    async getDemoMarkets() {
      return demoMarkets;
    },
    async saveDemoMarkets(markets) {
      demoMarkets = markets;
    },
    async getDemoDiscounts() {
      return demoDiscounts;
    },
    async saveDemoDiscounts(discounts) {
      demoDiscounts = discounts;
    },
    async listJobs(shop) {
      const snap = await db
        .collection('shops')
        .doc(shop)
        .collection('jobs')
        .orderBy('createdAt', 'desc')
        .limit(JOB_LIST_LIMIT)
        .get();
      return snap.docs.map((doc) => {
        const d = doc.data();
        return {
          id: String(d.id ?? doc.id),
          shop: String(d.shop ?? shop),
          kind: d.kind as PriceJob['kind'],
          title: String(d.title ?? ''),
          ruleSummary: String(d.ruleSummary ?? ''),
          status: d.status as PriceJob['status'],
          affectedCount: Number(d.affectedCount ?? 0),
          hasSnapshot: Boolean(d.hasSnapshot),
          snapshotCount: Number(d.snapshotCount ?? d.affectedCount ?? 0),
          createdAt: String(d.createdAt ?? ''),
          revertedAt: d.revertedAt ? String(d.revertedAt) : null,
          ...(d.marketMeta ? { marketMeta: d.marketMeta as PriceJob['marketMeta'] } : {}),
          ...(d.config ? { config: d.config as PriceJob['config'] } : {}),
          snapshots: [],
        };
      });
    },
    async getJob(shop, id) {
      const jobDoc = await db.collection('shops').doc(shop).collection('jobs').doc(id).get();
      if (!jobDoc.exists) return null;
      const d = jobDoc.data()!;
      const base: PriceJob = {
        id: String(d.id ?? jobDoc.id),
        shop: String(d.shop ?? shop),
        kind: d.kind as PriceJob['kind'],
        title: String(d.title ?? ''),
        ruleSummary: String(d.ruleSummary ?? ''),
        status: d.status as PriceJob['status'],
        affectedCount: Number(d.affectedCount ?? 0),
        hasSnapshot: Boolean(d.hasSnapshot),
        snapshotCount: Number(d.snapshotCount ?? d.affectedCount ?? 0),
        createdAt: String(d.createdAt ?? ''),
        revertedAt: d.revertedAt ? String(d.revertedAt) : null,
        ...(d.marketMeta ? { marketMeta: d.marketMeta as PriceJob['marketMeta'] } : {}),
        ...(d.config ? { config: d.config as PriceJob['config'] } : {}),
        snapshots: [],
      };
      if (!base.hasSnapshot) return base;

      const { snapshots } = await readFirestoreSnapshots(id);
      if (!snapshots) return { ...base, hasSnapshot: false };
      return { ...base, snapshots };
    },
    async createJob(job, retentionDays = 30) {
      const hasSnapshot = job.hasSnapshot && job.snapshots.length > 0;
      const snapshotCount = job.snapshotCount ?? job.snapshots.length;
      const jobRef = db.collection('shops').doc(job.shop).collection('jobs').doc(job.id);
      await jobRef.set({
        id: job.id,
        shop: job.shop,
        kind: job.kind,
        title: job.title,
        ruleSummary: job.ruleSummary,
        status: job.status,
        affectedCount: job.affectedCount,
        hasSnapshot,
        snapshotCount,
        ...(job.marketMeta ? { marketMeta: job.marketMeta } : {}),
        ...(job.config ? { config: job.config } : {}),
        createdAt: job.createdAt,
        revertedAt: job.revertedAt,
      });

      if (!hasSnapshot) return;

      const expiresAt = Timestamp.fromMillis(Date.now() + retentionDays * DAY_MS);
      await writeFirestoreSnapshots(job.id, job.shop, job.createdAt, expiresAt, job.snapshots);
    },
    async appendJobSnapshots(shop, jobId, newSnapshots) {
      if (newSnapshots.length === 0) return;
      const jobRef = db.collection('shops').doc(shop).collection('jobs').doc(jobId);
      const jobDoc = await jobRef.get();
      if (!jobDoc.exists) return;
      const createdAt = String(jobDoc.data()?.createdAt ?? new Date().toISOString());
      const existing = await readFirestoreSnapshots(jobId);
      const merged = [...(existing.snapshots ?? []), ...newSnapshots];
      const expiresAt = existing.expiresAt ?? Timestamp.fromMillis(Date.now() + 30 * DAY_MS);
      await writeFirestoreSnapshots(jobId, shop, createdAt, expiresAt, merged);
      await jobRef.update({
        affectedCount: merged.length,
        snapshotCount: merged.length,
        hasSnapshot: true,
      });
    },
    async replaceJobSnapshots(shop, jobId, snapshots) {
      const jobRef = db.collection('shops').doc(shop).collection('jobs').doc(jobId);
      const jobDoc = await jobRef.get();
      if (!jobDoc.exists) return;
      const createdAt = String(jobDoc.data()?.createdAt ?? new Date().toISOString());
      const existing = await readFirestoreSnapshots(jobId);
      const expiresAt = existing.expiresAt ?? Timestamp.fromMillis(Date.now() + 30 * DAY_MS);
      await writeFirestoreSnapshots(jobId, shop, createdAt, expiresAt, snapshots);
      await jobRef.update({
        snapshotCount: snapshots.length,
        hasSnapshot: snapshots.length > 0,
      });
    },
    async claimJobRevert(shop, id, leaseToken, ttlMs = DEFAULT_LEASE_TTL_MS) {
      const jobRef = db.collection('shops').doc(shop).collection('jobs').doc(id);
      const res = await db.runTransaction(async (tx) => {
        const doc = await tx.get(jobRef);
        if (!doc.exists) return { claimed: false, base: null as PriceJob | null };
        const d = doc.data()!;
        const base = mapFirestoreJobDoc(shop, doc.id, d);
        if (base.status === 'reverted') {
          return { claimed: false, base };
        }
        const now = Date.now();
        const leaseUntilMs = d.revertLeaseUntil ? Date.parse(String(d.revertLeaseUntil)) : 0;
        if (d.revertLeaseToken && Number.isFinite(leaseUntilMs) && leaseUntilMs > now) {
          return { claimed: false, base };
        }
        tx.update(jobRef, {
          revertLeaseToken: leaseToken,
          revertLeaseUntil: new Date(now + ttlMs).toISOString(),
        });
        return { claimed: true, base };
      });
      if (!res.base) return { claimed: false, job: null };
      if (!res.claimed) return { claimed: false, job: res.base };
      if (!res.base.hasSnapshot) return { claimed: true, job: res.base };
      try {
        const { snapshots } = await readFirestoreSnapshots(id);
        if (!snapshots) return { claimed: true, job: { ...res.base, hasSnapshot: false } };
        return { claimed: true, job: { ...res.base, snapshots } };
      } catch (err) {
        await this.releaseJobRevertLease(shop, id, leaseToken).catch(() => {});
        throw err;
      }
    },
    async releaseJobRevertLease(shop, id, leaseToken) {
      const jobRef = db.collection('shops').doc(shop).collection('jobs').doc(id);
      await db.runTransaction(async (tx) => {
        const doc = await tx.get(jobRef);
        if (!doc.exists) return;
        const d = doc.data()!;
        if (d.revertLeaseToken === leaseToken) {
          tx.update(jobRef, { revertLeaseToken: null, revertLeaseUntil: null });
        }
      });
    },
    async markJobReverted(shop, id, revertedAt) {
      const jobRef = db.collection('shops').doc(shop).collection('jobs').doc(id);
      await jobRef.set(
        { status: 'reverted', revertedAt, revertLeaseToken: null, revertLeaseUntil: null },
        { merge: true },
      );

      const snapRef = db.collection('job_snapshots').doc(id);
      const snapDoc = await snapRef.get();
      if (snapDoc.exists) {
        const revertedExpiresAt = Timestamp.fromMillis(Date.now() + REVERTED_GRACE_MS);
        try {
          await snapRef.update({ expiresAt: revertedExpiresAt });
        } catch (err) {
          if (!isFirestoreNotFound(err)) throw err;
        }
        const chunkRefs = await snapRef.collection('chunks').listDocuments();
        for (let i = 0; i < chunkRefs.length; i += FIRESTORE_BATCH_LIMIT) {
          const batch = db.batch();
          for (const ref of chunkRefs.slice(i, i + FIRESTORE_BATCH_LIMIT)) {
            batch.update(ref, { expiresAt: revertedExpiresAt });
          }
          try {
            await batch.commit();
          } catch (err) {
            if (!isFirestoreNotFound(err)) throw err;
          }
        }
      }
    },
    async pruneSnapshots(shop, limits, protectedJobIds) {
      // Single-field filter only (zero composite index required); sort in JS.
      const jobsSnap = await db
        .collection('shops')
        .doc(shop)
        .collection('jobs')
        .where('hasSnapshot', '==', true)
        .get();
      const candidates: PruneCandidate[] = jobsSnap.docs.map((doc) => {
        const d = doc.data();
        return {
          id: String(d.id ?? doc.id),
          status: d.status as PriceJob['status'],
          createdAt: String(d.createdAt ?? ''),
          revertedAt: d.revertedAt ? String(d.revertedAt) : null,
          snapshotCount: Number(d.snapshotCount ?? d.affectedCount ?? 0),
        };
      });
      const toPrune = selectJobIdsToPrune(candidates, limits, protectedJobIds);
      if (toPrune.length === 0) return 0;

      await Promise.all(toPrune.map((jobId) => deleteSnapshotDocs(jobId)));
      for (let i = 0; i < toPrune.length; i += FIRESTORE_BATCH_LIMIT) {
        const batch = db.batch();
        for (const jobId of toPrune.slice(i, i + FIRESTORE_BATCH_LIMIT)) {
          batch.update(db.collection('shops').doc(shop).collection('jobs').doc(jobId), {
            hasSnapshot: false,
          });
        }
        await batch.commit();
      }
      return toPrune.length;
    },
    async listSchedules(shop) {
      const snap = shop
        ? await db.collection('schedules').where('shop', '==', shop).get()
        : await db.collection('schedules').where('status', 'in', ['scheduled', 'active']).get();
      return snap.docs
        .map((doc) => stripScheduleLease(doc.data()))
        .sort((a, b) => b.createdAt.localeCompare(a.createdAt));
    },
    async getSchedule(id) {
      const doc = await db.collection('schedules').doc(id).get();
      return doc.exists ? stripScheduleLease(doc.data()!) : null;
    },
    async claimScheduleTransition(id, expectedStatus, leaseToken, ttlMs = DEFAULT_LEASE_TTL_MS) {
      const ref = db.collection('schedules').doc(id);
      return db.runTransaction(async (tx) => {
        const doc = await tx.get(ref);
        if (!doc.exists) return { claimed: false, current: null };
        const d = doc.data()!;
        const current = stripScheduleLease(d);
        if (current.status !== expectedStatus) {
          return { claimed: false, current };
        }
        const now = Date.now();
        const leaseUntilMs = d.leaseUntil ? Date.parse(String(d.leaseUntil)) : 0;
        if (d.leaseToken && Number.isFinite(leaseUntilMs) && leaseUntilMs > now) {
          return { claimed: false, current };
        }
        tx.update(ref, {
          leaseToken,
          leaseUntil: new Date(now + ttlMs).toISOString(),
        });
        return { claimed: true, current };
      });
    },
    async releaseScheduleLease(id, leaseToken) {
      const ref = db.collection('schedules').doc(id);
      await db.runTransaction(async (tx) => {
        const doc = await tx.get(ref);
        if (!doc.exists) return;
        const d = doc.data()!;
        if (d.leaseToken === leaseToken) {
          tx.update(ref, { leaseToken: null, leaseUntil: null });
        }
      });
    },
    async upsertSchedule(sale) {
      if (
        Array.isArray(sale.filter?.variantIds) &&
        sale.filter.variantIds.length > MAX_SCHEDULE_VARIANT_IDS
      ) {
        throw new ValidationError(
          `Scheduled sale filter.variantIds exceeds the maximum of ${MAX_SCHEDULE_VARIANT_IDS.toLocaleString()} variants.`,
        );
      }
      await db.collection('schedules').doc(sale.id).set(sale);
    },
    async deleteSchedule(id) {
      await db.collection('schedules').doc(id).delete();
    },
    async listOmnibusLedger(shop) {
      const snap = await db.collection('shops').doc(shop).collection('omnibus_ledger').get();
      return snap.docs.map((doc) => {
        const d = doc.data();
        return {
          shop: String(d.shop ?? shop),
          variantId: String(d.variantId ?? ''),
          productId: String(d.productId ?? ''),
          currency: normalizeOmnibusCurrency(typeof d.currency === 'string' ? d.currency : undefined),
          title: String(d.title ?? ''),
          variantTitle: String(d.variantTitle ?? ''),
          sku: String(d.sku ?? ''),
          lowestPrice30d:
            d.lowestPrice30d === null || d.lowestPrice30d === undefined
              ? null
              : Number(d.lowestPrice30d),
          lowestRecordedAt: d.lowestRecordedAt ? String(d.lowestRecordedAt) : null,
          latestPrice: Number(d.latestPrice ?? 0),
          latestCompareAtPrice:
            d.latestCompareAtPrice === null || d.latestCompareAtPrice === undefined
              ? null
              : Number(d.latestCompareAtPrice),
          observationCount: Number(d.observationCount ?? 0),
          entries: Array.isArray(d.entries) ? d.entries : [],
          updatedAt: d.updatedAt ? String(d.updatedAt) : undefined,
        } satisfies OmnibusLedgerRecord;
      });
    },
    async upsertOmnibusLedgerRecords(shop, records) {
      if (records.length === 0) return;
      const col = db.collection('shops').doc(shop).collection('omnibus_ledger');
      for (let i = 0; i < records.length; i += FIRESTORE_BATCH_LIMIT) {
        const batch = db.batch();
        for (const rec of records.slice(i, i + FIRESTORE_BATCH_LIMIT)) {
          const normalized: OmnibusLedgerRecord = {
            ...rec,
            shop,
            currency: normalizeOmnibusCurrency(rec.currency),
          };
          const docId = crypto
            .createHash('sha256')
            .update(omnibusRecordKey(normalized.variantId, normalized.currency))
            .digest('hex')
            .slice(0, 32);
          batch.set(col.doc(docId), normalized);
        }
        await batch.commit();
      }
    },
    async getMarginDriftConfig(shop) {
      const doc = await db.collection('margin_drift_configs').doc(shop).get();
      if (!doc.exists) return null;
      const d = doc.data()!;
      const cadence = Number(d.cadenceHours);
      return {
        enabled: Boolean(d.enabled),
        minMarginPct: Number(d.minMarginPct ?? 20),
        feePct: Number(d.feePct ?? 2.9),
        fixedFee: Number(d.fixedFee ?? 0.3),
        shippingCost: Number(d.shippingCost ?? 0),
        cadenceHours: (cadence === 6 || cadence === 12 || cadence === 24
          ? cadence
          : 24) as MarginDriftCadenceHours,
        webhookUrl: typeof d.webhookUrl === 'string' && d.webhookUrl ? d.webhookUrl : null,
        lastCheckedAt: d.lastCheckedAt ? String(d.lastCheckedAt) : null,
        lastAlertAt: d.lastAlertAt ? String(d.lastAlertAt) : null,
      };
    },
    async saveMarginDriftConfig(shop, config) {
      await db.collection('margin_drift_configs').doc(shop).set({
        shop,
        ...config,
        updatedAt: new Date().toISOString(),
      });
    },
    async listEnabledMarginDriftShops(limit = 30) {
      // Single-field filter avoids requiring a Firestore composite index
      const snap = await db
        .collection('margin_drift_configs')
        .where('enabled', '==', true)
        .get();
      const out = snap.docs.map((doc) => {
        const d = doc.data();
        const cadence = Number(d.cadenceHours);
        const config: MarginDriftConfig = {
          enabled: true,
          minMarginPct: Number(d.minMarginPct ?? 20),
          feePct: Number(d.feePct ?? 2.9),
          fixedFee: Number(d.fixedFee ?? 0.3),
          shippingCost: Number(d.shippingCost ?? 0),
          cadenceHours: (cadence === 6 || cadence === 12 || cadence === 24
            ? cadence
            : 24) as MarginDriftCadenceHours,
          webhookUrl: typeof d.webhookUrl === 'string' && d.webhookUrl ? d.webhookUrl : null,
          lastCheckedAt: d.lastCheckedAt ? String(d.lastCheckedAt) : null,
          lastAlertAt: d.lastAlertAt ? String(d.lastAlertAt) : null,
        };
        return { shop: String(d.shop ?? doc.id), config };
      });
      out.sort((a, b) => (a.config.lastCheckedAt ?? '').localeCompare(b.config.lastCheckedAt ?? ''));
      return out.slice(0, limit);
    },
    async listMarginDriftAlerts(shop, limit = 30) {
      const snap = await db
        .collection('shops')
        .doc(shop)
        .collection('margin_drift_alerts')
        .orderBy('checkedAt', 'desc')
        .limit(limit)
        .get();
      return snap.docs.map((doc) => {
        const d = doc.data();
        return {
          id: String(d.id ?? doc.id),
          checkedAt: String(d.checkedAt ?? ''),
          lossCount: Number(d.lossCount ?? 0),
          belowFloorCount: Number(d.belowFloorCount ?? 0),
          missingCostCount: Number(d.missingCostCount ?? 0),
          worstUnitLoss: Number(d.worstUnitLoss ?? 0),
          topRisks: Array.isArray(d.topRisks) ? (d.topRisks as MarginDriftRiskItem[]) : [],
          webhookStatus: (d.webhookStatus ?? 'none') as MarginDriftWebhookStatus,
          acknowledged: Boolean(d.acknowledged),
        };
      });
    },
    async saveMarginDriftAlert(shop, alert) {
      await db
        .collection('shops')
        .doc(shop)
        .collection('margin_drift_alerts')
        .doc(alert.id)
        .set(alert);
    },
    async acknowledgeMarginDriftAlert(shop, alertId) {
      const ref = db
        .collection('shops')
        .doc(shop)
        .collection('margin_drift_alerts')
        .doc(alertId);
      const doc = await ref.get();
      if (!doc.exists) return null;
      await ref.update({ acknowledged: true });
      const d = doc.data()!;
      return {
        id: String(d.id ?? doc.id),
        checkedAt: String(d.checkedAt ?? ''),
        lossCount: Number(d.lossCount ?? 0),
        belowFloorCount: Number(d.belowFloorCount ?? 0),
        missingCostCount: Number(d.missingCostCount ?? 0),
        worstUnitLoss: Number(d.worstUnitLoss ?? 0),
        topRisks: Array.isArray(d.topRisks) ? (d.topRisks as MarginDriftRiskItem[]) : [],
        webhookStatus: (d.webhookStatus ?? 'none') as MarginDriftWebhookStatus,
        acknowledged: true,
      };
    },
  };
}

function createPgStore(connectionString: string): Store {
  const needsSsl =
    process.env.PGSSLMODE === 'require' ||
    /(sslmode=require|neon\.tech|supabase\.co|supabase\.com)/i.test(connectionString);
  const pool = new Pool({
    connectionString,
    max: 5,
    idleTimeoutMillis: 10000,
    connectionTimeoutMillis: 10000,
    ...(needsSsl ? { ssl: { rejectUnauthorized: false } } : {}),
  });
  // shortcut: local demo catalog stays in memory when DB runs without a Shopify store
  let demoCatalog = createDemoCatalog();
  let demoMarkets = createDemoMarkets();
  let demoDiscounts = createDemoDiscounts();

  async function loadSnapshots(jobIds: string[]): Promise<Map<string, SnapshotItem[]>> {
    const map = new Map<string, SnapshotItem[]>();
    if (jobIds.length === 0) return map;
    const res = await pool.query(
      `SELECT job_id, product_id, variant_id, product_title, variant_title,
              prev_price, new_price, prev_compare_at, new_compare_at,
              prev_cost, new_cost, prev_tags, new_tags, inventory_item_id,
              prev_market_fixed, new_market_fixed,
              prev_title, new_title, prev_status, new_status,
              prev_vendor, new_vendor, prev_product_type, new_product_type,
              location_id, location_name, prev_inventory, new_inventory
       FROM price_snapshots WHERE job_id = ANY($1::text[])`,
      [jobIds],
    );
    for (const row of res.rows) {
      const list = map.get(row.job_id) ?? [];
      list.push({
        productId: row.product_id,
        variantId: row.variant_id,
        productTitle: row.product_title,
        variantTitle: row.variant_title,
        prevPrice: Number(row.prev_price),
        newPrice: Number(row.new_price),
        prevCompareAt: row.prev_compare_at === null ? null : Number(row.prev_compare_at),
        newCompareAt: row.new_compare_at === null ? null : Number(row.new_compare_at),
        prevCost: row.prev_cost === null ? null : Number(row.prev_cost),
        newCost: row.new_cost === null ? null : Number(row.new_cost),
        prevTags: row.prev_tags ?? [],
        newTags: row.new_tags ?? [],
        inventoryItemId: row.inventory_item_id ?? undefined,
        ...(row.prev_market_fixed !== null && row.prev_market_fixed !== undefined
          ? { prevMarketFixed: Boolean(row.prev_market_fixed) }
          : {}),
        ...(row.new_market_fixed !== null && row.new_market_fixed !== undefined
          ? { newMarketFixed: Boolean(row.new_market_fixed) }
          : {}),
        ...(row.prev_title !== null && row.prev_title !== undefined
          ? { prevTitle: String(row.prev_title) }
          : {}),
        ...(row.new_title !== null && row.new_title !== undefined
          ? { newTitle: String(row.new_title) }
          : {}),
        ...(row.prev_status !== null && row.prev_status !== undefined
          ? { prevStatus: row.prev_status as SnapshotItem['prevStatus'] }
          : {}),
        ...(row.new_status !== null && row.new_status !== undefined
          ? { newStatus: row.new_status as SnapshotItem['newStatus'] }
          : {}),
        ...(row.prev_vendor !== null && row.prev_vendor !== undefined
          ? { prevVendor: String(row.prev_vendor) }
          : {}),
        ...(row.new_vendor !== null && row.new_vendor !== undefined
          ? { newVendor: String(row.new_vendor) }
          : {}),
        ...(row.prev_product_type !== null && row.prev_product_type !== undefined
          ? { prevProductType: String(row.prev_product_type) }
          : {}),
        ...(row.new_product_type !== null && row.new_product_type !== undefined
          ? { newProductType: String(row.new_product_type) }
          : {}),
        ...(row.location_id !== null && row.location_id !== undefined
          ? { locationId: String(row.location_id) }
          : {}),
        ...(row.location_name !== null && row.location_name !== undefined
          ? { locationName: String(row.location_name) }
          : {}),
        ...(row.prev_inventory !== null && row.prev_inventory !== undefined
          ? { prevInventory: Number(row.prev_inventory) }
          : {}),
        ...(row.new_inventory !== null && row.new_inventory !== undefined
          ? { newInventory: Number(row.new_inventory) }
          : {}),
      });
      map.set(row.job_id, list);
    }
    return map;
  }

  async function insertPgSnapshots(
    client: PoolClient,
    jobId: string,
    snapshots: SnapshotItem[],
  ): Promise<void> {
    for (let i = 0; i < snapshots.length; i += PG_SNAPSHOT_BATCH_SIZE) {
      const chunk = snapshots.slice(i, i + PG_SNAPSHOT_BATCH_SIZE);
      const values: unknown[] = [];
      const placeholders: string[] = [];
      chunk.forEach((s, idx) => {
        const base = idx * 28;
        placeholders.push(
          `($${base + 1},$${base + 2},$${base + 3},$${base + 4},$${base + 5},$${base + 6},$${base + 7},$${base + 8},$${base + 9},$${base + 10},$${base + 11},$${base + 12},$${base + 13},$${base + 14},$${base + 15},$${base + 16},$${base + 17},$${base + 18},$${base + 19},$${base + 20},$${base + 21},$${base + 22},$${base + 23},$${base + 24},$${base + 25},$${base + 26},$${base + 27},$${base + 28})`,
        );
        values.push(
          jobId,
          s.productId,
          s.variantId,
          s.productTitle,
          s.variantTitle,
          s.prevPrice,
          s.newPrice,
          s.prevCompareAt,
          s.newCompareAt,
          s.prevCost,
          s.newCost,
          JSON.stringify(s.prevTags),
          JSON.stringify(s.newTags),
          s.inventoryItemId ?? null,
          s.prevMarketFixed ?? null,
          s.newMarketFixed ?? null,
          s.prevTitle ?? null,
          s.newTitle ?? null,
          s.prevStatus ?? null,
          s.newStatus ?? null,
          s.prevVendor ?? null,
          s.newVendor ?? null,
          s.prevProductType ?? null,
          s.newProductType ?? null,
          s.locationId ?? null,
          s.locationName ?? null,
          s.prevInventory ?? null,
          s.newInventory ?? null,
        );
      });
      await client.query(
        `INSERT INTO price_snapshots (
           job_id, product_id, variant_id, product_title, variant_title,
           prev_price, new_price, prev_compare_at, new_compare_at,
           prev_cost, new_cost, prev_tags, new_tags, inventory_item_id,
           prev_market_fixed, new_market_fixed,
           prev_title, new_title, prev_status, new_status,
           prev_vendor, new_vendor, prev_product_type, new_product_type,
           location_id, location_name, prev_inventory, new_inventory
         ) VALUES ${placeholders.join(',')}`,
        values,
      );
    }
  }

  function mapPgSchedule(r: Record<string, unknown>): ScheduledSale {
    return {
      id: String(r.id),
      shop: String(r.shop),
      name: String(r.name),
      filter: r.filter_json as ScheduledSale['filter'],
      rule: r.rule_json as ScheduledSale['rule'],
      scheduleType: (r.schedule_type as ScheduledSale['scheduleType']) ?? 'once',
      timezone: r.timezone ? String(r.timezone) : undefined,
      weeklyDays: Array.isArray(r.weekly_days) ? (r.weekly_days as number[]) : undefined,
      weeklyStartTime: r.weekly_start_time ? String(r.weekly_start_time) : undefined,
      weeklyEndTime: r.weekly_end_time ? String(r.weekly_end_time) : undefined,
      lastTriggeredWindowKey: r.last_triggered_window_key
        ? String(r.last_triggered_window_key)
        : null,
      syncNewProducts: Boolean(r.sync_new_products),
      startsAt: r.starts_at ? new Date(String(r.starts_at)).toISOString() : '',
      endsAt: r.ends_at ? new Date(String(r.ends_at)).toISOString() : '',
      autoRevert: Boolean(r.auto_revert),
      status: r.status as ScheduledSale['status'],
      jobId: r.job_id ? String(r.job_id) : null,
      createdAt: new Date(String(r.created_at)).toISOString(),
    };
  }

  return {
    mode: 'postgres',
    async init() {
      const schemaPath = path.resolve(process.cwd(), 'schema.sql');
      const sql = await fs.readFile(schemaPath, 'utf8');
      await pool.query(sql);
    },
    async close() {
      await pool.end();
    },
    async getShop(shop) {
      const res = await pool.query('SELECT * FROM shops WHERE shop = $1', [shop]);
      const row = res.rows[0];
      if (!row) return null;
      return {
        shop: row.shop,
        accessToken: row.access_token,
        scope: row.scope,
        plan: normalizePlan(row.plan),
        refreshToken: row.refresh_token ?? null,
        tokenExpiresAt: row.token_expires_at ? new Date(row.token_expires_at).toISOString() : null,
        refreshTokenExpiresAt: row.refresh_token_expires_at
          ? new Date(row.refresh_token_expires_at).toISOString()
          : null,
        monthlyVariantCount: Number(row.monthly_variant_count ?? 0),
        usageMonth: row.usage_month ?? null,
        monthlyRevertCount: Number(row.monthly_revert_count ?? 0),
        revertUsageMonth: row.revert_usage_month ?? null,
        localePreference: normalizeLocalePreference(row.locale_preference),
        installedAt: new Date(row.installed_at).toISOString(),
        updatedAt: new Date(row.updated_at).toISOString(),
      };
    },
    async upsertShop(s) {
      const explicitLocale = s.localePreference !== undefined
        ? normalizeLocalePreference(s.localePreference)
        : null;
      await pool.query(
        `INSERT INTO shops (
           shop, access_token, scope, plan, refresh_token, token_expires_at,
           refresh_token_expires_at, monthly_variant_count, usage_month,
           monthly_revert_count, revert_usage_month, locale_preference, installed_at, updated_at
         ) VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,COALESCE($12,'auto'),$13,$14)
         ON CONFLICT (shop) DO UPDATE SET
           access_token = EXCLUDED.access_token,
           scope = EXCLUDED.scope,
           plan = EXCLUDED.plan,
           refresh_token = EXCLUDED.refresh_token,
           token_expires_at = EXCLUDED.token_expires_at,
           refresh_token_expires_at = EXCLUDED.refresh_token_expires_at,
           monthly_variant_count = EXCLUDED.monthly_variant_count,
           usage_month = EXCLUDED.usage_month,
           monthly_revert_count = EXCLUDED.monthly_revert_count,
           revert_usage_month = EXCLUDED.revert_usage_month,
           locale_preference = COALESCE($12, shops.locale_preference),
           updated_at = EXCLUDED.updated_at`,
        [
          s.shop,
          s.accessToken,
          s.scope,
          normalizePlan(s.plan),
          s.refreshToken ?? null,
          s.tokenExpiresAt ?? null,
          s.refreshTokenExpiresAt ?? null,
          s.monthlyVariantCount ?? 0,
          s.usageMonth ?? null,
          s.monthlyRevertCount ?? 0,
          s.revertUsageMonth ?? null,
          explicitLocale,
          s.installedAt,
          s.updatedAt,
        ],
      );
    },
    async updateShopTokens(shop, patch) {
      await pool.query(
        `UPDATE shops
         SET access_token = $2,
             scope = COALESCE($3, scope),
             refresh_token = $4,
             token_expires_at = $5,
             refresh_token_expires_at = $6,
             updated_at = $7
         WHERE shop = $1`,
        [
          shop,
          patch.accessToken,
          patch.scope ?? null,
          patch.refreshToken,
          patch.tokenExpiresAt,
          patch.refreshTokenExpiresAt,
          new Date().toISOString(),
        ],
      );
    },
    async updateShopPlan(shop, plan) {
      await pool.query(
        `UPDATE shops
         SET plan = $2,
             updated_at = $3
         WHERE shop = $1`,
        [shop, normalizePlan(plan), new Date().toISOString()],
      );
    },
    async getShopSettings(shop) {
      const res = await pool.query<{ locale_preference: string | null }>(
        'SELECT locale_preference FROM shops WHERE shop = $1',
        [shop],
      );
      return { localePreference: normalizeLocalePreference(res.rows[0]?.locale_preference) };
    },
    async updateShopSettings(shop, settings) {
      const localePreference = normalizeLocalePreference(settings.localePreference);
      await pool.query(
        `UPDATE shops
         SET locale_preference = $2,
             updated_at = $3
         WHERE shop = $1`,
        [shop, localePreference, new Date().toISOString()],
      );
      return { localePreference };
    },
    async reserveMonthlyUsage(shop, month, delta, limit) {
      if (delta <= 0) return { allowed: true, used: 0 };
      const res = await pool.query<{ monthly_variant_count: number }>(
        `UPDATE shops
         SET monthly_variant_count = CASE
               WHEN usage_month = $2 THEN monthly_variant_count + $3
               ELSE $3
             END,
             usage_month = $2,
             updated_at = $5
         WHERE shop = $1
           AND (
             $4::int IS NULL
             OR (CASE WHEN usage_month = $2 THEN monthly_variant_count ELSE 0 END) + $3 <= $4
           )
         RETURNING monthly_variant_count`,
        [shop, month, delta, limit, new Date().toISOString()],
      );
      if (res.rows.length > 0) {
        return { allowed: true, used: Number(res.rows[0].monthly_variant_count) };
      }
      const cur = await pool.query<{ usage_month: string | null; monthly_variant_count: number }>(
        'SELECT usage_month, monthly_variant_count FROM shops WHERE shop = $1',
        [shop],
      );
      if (cur.rows.length === 0) return { allowed: true, used: 0 };
      const used =
        cur.rows[0].usage_month === month ? Number(cur.rows[0].monthly_variant_count ?? 0) : 0;
      return { allowed: false, used };
    },
    async releaseMonthlyUsage(shop, month, delta) {
      if (delta <= 0) return;
      await pool.query(
        `UPDATE shops
         SET monthly_variant_count = GREATEST(0, monthly_variant_count - $3),
             updated_at = $4
         WHERE shop = $1 AND usage_month = $2`,
        [shop, month, delta, new Date().toISOString()],
      );
    },
    async reserveMonthlyRevert(shop, month, limit) {
      const res = await pool.query<{ monthly_revert_count: number }>(
        `UPDATE shops
         SET monthly_revert_count = CASE
               WHEN revert_usage_month = $2 THEN monthly_revert_count + 1
               ELSE 1
             END,
             revert_usage_month = $2,
             updated_at = $4
         WHERE shop = $1
           AND (
             $3::int IS NULL
             OR (CASE WHEN revert_usage_month = $2 THEN monthly_revert_count ELSE 0 END) + 1 <= $3
           )
         RETURNING monthly_revert_count`,
        [shop, month, limit, new Date().toISOString()],
      );
      if (res.rows.length > 0) {
        return { allowed: true, used: Number(res.rows[0].monthly_revert_count) };
      }
      const cur = await pool.query<{ revert_usage_month: string | null; monthly_revert_count: number }>(
        'SELECT revert_usage_month, monthly_revert_count FROM shops WHERE shop = $1',
        [shop],
      );
      if (cur.rows.length === 0) return { allowed: true, used: 0 };
      const used =
        cur.rows[0].revert_usage_month === month ? Number(cur.rows[0].monthly_revert_count ?? 0) : 0;
      return { allowed: false, used };
    },
    async releaseMonthlyRevert(shop, month) {
      await pool.query(
        `UPDATE shops
         SET monthly_revert_count = GREATEST(0, monthly_revert_count - 1),
             updated_at = $3
         WHERE shop = $1 AND revert_usage_month = $2`,
        [shop, month, new Date().toISOString()],
      );
    },
    async deleteShop(shop) {
      await pool.query('DELETE FROM omnibus_price_ledger WHERE shop = $1', [shop]);
      await pool.query('DELETE FROM price_jobs WHERE shop = $1', [shop]);
      await pool.query('DELETE FROM scheduled_sales WHERE shop = $1', [shop]);
      await pool.query('DELETE FROM margin_drift_alerts WHERE shop = $1', [shop]);
      await pool.query('DELETE FROM margin_drift_configs WHERE shop = $1', [shop]);
      await pool.query('DELETE FROM shops WHERE shop = $1', [shop]);
    },
    async getDemoCatalog() {
      return demoCatalog;
    },
    async saveDemoCatalog(variants) {
      demoCatalog = variants;
    },
    async getDemoMarkets() {
      return demoMarkets;
    },
    async saveDemoMarkets(markets) {
      demoMarkets = markets;
    },
    async getDemoDiscounts() {
      return demoDiscounts;
    },
    async saveDemoDiscounts(discounts) {
      demoDiscounts = discounts;
    },
    async listJobs(shop) {
      const res = await pool.query(
        'SELECT * FROM price_jobs WHERE shop = $1 ORDER BY created_at DESC LIMIT $2',
        [shop, JOB_LIST_LIMIT],
      );
      return res.rows.map((r) => ({
        id: r.id,
        shop: r.shop,
        kind: r.kind,
        title: r.title,
        ruleSummary: r.rule_summary,
        status: r.status,
        affectedCount: r.affected_count,
        hasSnapshot: Boolean(r.has_snapshot ?? true),
        snapshotCount: Number(r.snapshot_count ?? r.affected_count ?? 0),
        createdAt: new Date(r.created_at).toISOString(),
        revertedAt: r.reverted_at ? new Date(r.reverted_at).toISOString() : null,
        ...(r.market_meta ? { marketMeta: r.market_meta } : {}),
        ...(r.config_json ? { config: r.config_json } : {}),
        snapshots: [],
      }));
    },
    async getJob(shop, id) {
      const res = await pool.query('SELECT * FROM price_jobs WHERE id = $1 AND shop = $2', [id, shop]);
      const r = res.rows[0];
      if (!r) return null;
      const hasSnapshot = Boolean(r.has_snapshot ?? true);
      const snapshots = hasSnapshot ? (await loadSnapshots([r.id])).get(r.id) ?? [] : [];
      return {
        id: r.id,
        shop: r.shop,
        kind: r.kind,
        title: r.title,
        ruleSummary: r.rule_summary,
        status: r.status,
        affectedCount: r.affected_count,
        hasSnapshot: hasSnapshot && snapshots.length > 0,
        snapshotCount: Number(r.snapshot_count ?? r.affected_count ?? snapshots.length),
        createdAt: new Date(r.created_at).toISOString(),
        revertedAt: r.reverted_at ? new Date(r.reverted_at).toISOString() : null,
        ...(r.market_meta ? { marketMeta: r.market_meta } : {}),
        ...(r.config_json ? { config: r.config_json } : {}),
        snapshots,
      };
    },
    async createJob(job) {
      const client = await pool.connect();
      const hasSnapshot = job.hasSnapshot && job.snapshots.length > 0;
      const snapshotCount = job.snapshotCount ?? job.snapshots.length;
      try {
        await client.query('BEGIN');
        await client.query(
          `INSERT INTO price_jobs (
             id, shop, kind, title, rule_summary, status, affected_count,
             has_snapshot, snapshot_count, market_meta, config_json, created_at, reverted_at
           ) VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13)
           ON CONFLICT (id) DO UPDATE SET
             title = EXCLUDED.title,
             rule_summary = EXCLUDED.rule_summary,
             status = EXCLUDED.status,
             affected_count = EXCLUDED.affected_count,
             has_snapshot = EXCLUDED.has_snapshot,
             snapshot_count = EXCLUDED.snapshot_count,
             market_meta = EXCLUDED.market_meta,
             config_json = EXCLUDED.config_json,
             created_at = EXCLUDED.created_at,
             reverted_at = EXCLUDED.reverted_at`,
          [
            job.id,
            job.shop,
            job.kind,
            job.title,
            job.ruleSummary,
            job.status,
            job.affectedCount,
            hasSnapshot,
            snapshotCount,
            job.marketMeta ? JSON.stringify(job.marketMeta) : null,
            job.config ? JSON.stringify(job.config) : null,
            job.createdAt,
            job.revertedAt,
          ],
        );
        await client.query('DELETE FROM price_snapshots WHERE job_id = $1', [job.id]);
        await insertPgSnapshots(client, job.id, job.snapshots);
        await client.query('COMMIT');
      } catch (err) {
        await client.query('ROLLBACK');
        throw err;
      } finally {
        client.release();
      }
    },
    async appendJobSnapshots(shop, jobId, newSnapshots) {
      if (newSnapshots.length === 0) return;
      const client = await pool.connect();
      try {
        await client.query('BEGIN');
        await insertPgSnapshots(client, jobId, newSnapshots);
        await client.query(
          `UPDATE price_jobs
           SET affected_count = affected_count + $3,
               snapshot_count = snapshot_count + $3,
               has_snapshot = TRUE
           WHERE id = $1 AND shop = $2`,
          [jobId, shop, newSnapshots.length],
        );
        await client.query('COMMIT');
      } catch (err) {
        await client.query('ROLLBACK');
        throw err;
      } finally {
        client.release();
      }
    },
    async replaceJobSnapshots(shop, jobId, snapshots) {
      const client = await pool.connect();
      try {
        await client.query('BEGIN');
        await client.query('DELETE FROM price_snapshots WHERE job_id = $1', [jobId]);
        await insertPgSnapshots(client, jobId, snapshots);
        await client.query(
          `UPDATE price_jobs
           SET snapshot_count = $3,
               has_snapshot = $4
           WHERE id = $1 AND shop = $2`,
          [jobId, shop, snapshots.length, snapshots.length > 0],
        );
        await client.query('COMMIT');
      } catch (err) {
        await client.query('ROLLBACK');
        throw err;
      } finally {
        client.release();
      }
    },
    async claimJobRevert(shop, id, leaseToken, ttlMs = DEFAULT_LEASE_TTL_MS) {
      const leaseUntil = new Date(Date.now() + ttlMs).toISOString();
      const claimRes = await pool.query(
        `UPDATE price_jobs
         SET revert_lease_token = $3, revert_lease_until = $4
         WHERE id = $1 AND shop = $2 AND status = 'applied'
           AND (revert_lease_until IS NULL OR revert_lease_until <= NOW())
         RETURNING *`,
        [id, shop, leaseToken, leaseUntil],
      );
      if (claimRes.rows[0]) {
        const r = claimRes.rows[0];
        const hasSnapshot = Boolean(r.has_snapshot ?? true);
        let snapshots: SnapshotItem[];
        try {
          snapshots = hasSnapshot ? (await loadSnapshots([r.id])).get(r.id) ?? [] : [];
        } catch (err) {
          await this.releaseJobRevertLease(shop, id, leaseToken).catch(() => {});
          throw err;
        }
        return {
          claimed: true,
          job: {
            id: r.id,
            shop: r.shop,
            kind: r.kind,
            title: r.title,
            ruleSummary: r.rule_summary,
            status: r.status,
            affectedCount: r.affected_count,
            hasSnapshot: hasSnapshot && snapshots.length > 0,
            snapshotCount: Number(r.snapshot_count ?? r.affected_count ?? snapshots.length),
            createdAt: new Date(r.created_at).toISOString(),
            revertedAt: r.reverted_at ? new Date(r.reverted_at).toISOString() : null,
            ...(r.market_meta ? { marketMeta: r.market_meta } : {}),
            ...(r.config_json ? { config: r.config_json } : {}),
            snapshots,
          },
        };
      }
      const existingRes = await pool.query(
        'SELECT * FROM price_jobs WHERE id = $1 AND shop = $2',
        [id, shop],
      );
      const r = existingRes.rows[0];
      if (!r) return { claimed: false, job: null };
      return {
        claimed: false,
        job: {
          id: r.id,
          shop: r.shop,
          kind: r.kind,
          title: r.title,
          ruleSummary: r.rule_summary,
          status: r.status,
          affectedCount: r.affected_count,
          hasSnapshot: Boolean(r.has_snapshot ?? true),
          snapshotCount: Number(r.snapshot_count ?? r.affected_count ?? 0),
          createdAt: new Date(r.created_at).toISOString(),
          revertedAt: r.reverted_at ? new Date(r.reverted_at).toISOString() : null,
          ...(r.market_meta ? { marketMeta: r.market_meta } : {}),
          ...(r.config_json ? { config: r.config_json } : {}),
          snapshots: [],
        },
      };
    },
    async releaseJobRevertLease(shop, id, leaseToken) {
      await pool.query(
        `UPDATE price_jobs
         SET revert_lease_token = NULL, revert_lease_until = NULL
         WHERE id = $1 AND shop = $2 AND revert_lease_token = $3`,
        [id, shop, leaseToken],
      );
    },
    async markJobReverted(shop, id, revertedAt) {
      await pool.query(
        `UPDATE price_jobs
         SET status = $3, reverted_at = $4, revert_lease_token = NULL, revert_lease_until = NULL
         WHERE id = $1 AND shop = $2`,
        [id, shop, 'reverted', revertedAt],
      );
    },
    async pruneSnapshots(shop, limits, protectedJobIds) {
      const res = await pool.query(
        `SELECT id, status, created_at, reverted_at, snapshot_count, affected_count
         FROM price_jobs
         WHERE shop = $1 AND has_snapshot = TRUE
         ORDER BY created_at DESC`,
        [shop],
      );
      const candidates: PruneCandidate[] = res.rows.map((r) => ({
        id: r.id,
        status: r.status,
        createdAt: new Date(r.created_at).toISOString(),
        revertedAt: r.reverted_at ? new Date(r.reverted_at).toISOString() : null,
        snapshotCount: Number(r.snapshot_count ?? r.affected_count ?? 0),
      }));
      const toPrune = selectJobIdsToPrune(candidates, limits, protectedJobIds);
      if (toPrune.length === 0) return 0;

      const client = await pool.connect();
      try {
        await client.query('BEGIN');
        await client.query('DELETE FROM price_snapshots WHERE job_id = ANY($1::text[])', [toPrune]);
        await client.query(
          'UPDATE price_jobs SET has_snapshot = FALSE WHERE id = ANY($1::text[]) AND shop = $2',
          [toPrune, shop],
        );
        await client.query('COMMIT');
      } catch (err) {
        await client.query('ROLLBACK');
        throw err;
      } finally {
        client.release();
      }
      return toPrune.length;
    },
    async listSchedules(shop) {
      const res = shop
        ? await pool.query('SELECT * FROM scheduled_sales WHERE shop = $1 ORDER BY created_at DESC', [shop])
        : await pool.query('SELECT * FROM scheduled_sales ORDER BY created_at DESC');
      return res.rows.map((r) => mapPgSchedule(r));
    },
    async getSchedule(id) {
      const res = await pool.query('SELECT * FROM scheduled_sales WHERE id = $1', [id]);
      const r = res.rows[0];
      return r ? mapPgSchedule(r) : null;
    },
    async claimScheduleTransition(id, expectedStatus, leaseToken, ttlMs = DEFAULT_LEASE_TTL_MS) {
      const leaseUntil = new Date(Date.now() + ttlMs).toISOString();
      const res = await pool.query(
        `UPDATE scheduled_sales
         SET lease_token = $3, lease_until = $4
         WHERE id = $1 AND status = $2
           AND (lease_until IS NULL OR lease_until <= NOW())
         RETURNING *`,
        [id, expectedStatus, leaseToken, leaseUntil],
      );
      if (res.rows[0]) {
        return { claimed: true, current: mapPgSchedule(res.rows[0]) };
      }
      const existing = await pool.query('SELECT * FROM scheduled_sales WHERE id = $1', [id]);
      return {
        claimed: false,
        current: existing.rows[0] ? mapPgSchedule(existing.rows[0]) : null,
      };
    },
    async releaseScheduleLease(id, leaseToken) {
      await pool.query(
        `UPDATE scheduled_sales
         SET lease_token = NULL, lease_until = NULL
         WHERE id = $1 AND lease_token = $2`,
        [id, leaseToken],
      );
    },
    async upsertSchedule(sale) {
      await pool.query(
        `INSERT INTO scheduled_sales (
           id, shop, name, filter_json, rule_json,
           schedule_type, timezone, weekly_days, weekly_start_time, weekly_end_time,
           last_triggered_window_key, sync_new_products,
           starts_at, ends_at, auto_revert, status, job_id, created_at
         ) VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14,$15,$16,$17,$18)
         ON CONFLICT (id) DO UPDATE SET
           name = EXCLUDED.name,
           filter_json = EXCLUDED.filter_json,
           rule_json = EXCLUDED.rule_json,
           schedule_type = EXCLUDED.schedule_type,
           timezone = EXCLUDED.timezone,
           weekly_days = EXCLUDED.weekly_days,
           weekly_start_time = EXCLUDED.weekly_start_time,
           weekly_end_time = EXCLUDED.weekly_end_time,
           last_triggered_window_key = EXCLUDED.last_triggered_window_key,
           sync_new_products = EXCLUDED.sync_new_products,
           starts_at = EXCLUDED.starts_at,
           ends_at = EXCLUDED.ends_at,
           auto_revert = EXCLUDED.auto_revert,
           status = EXCLUDED.status,
           job_id = EXCLUDED.job_id,
           lease_token = NULL,
           lease_until = NULL`,
        [
          sale.id,
          sale.shop,
          sale.name,
          JSON.stringify(sale.filter),
          JSON.stringify(sale.rule),
          sale.scheduleType ?? 'once',
          sale.timezone ?? null,
          sale.weeklyDays ? JSON.stringify(sale.weeklyDays) : null,
          sale.weeklyStartTime ?? null,
          sale.weeklyEndTime ?? null,
          sale.lastTriggeredWindowKey ?? null,
          Boolean(sale.syncNewProducts),
          sale.startsAt || null,
          sale.endsAt || null,
          sale.autoRevert,
          sale.status,
          sale.jobId,
          sale.createdAt,
        ],
      );
    },
    async deleteSchedule(id) {
      await pool.query('DELETE FROM scheduled_sales WHERE id = $1', [id]);
    },
    async listOmnibusLedger(shop) {
      const res = await pool.query(
        `SELECT shop, variant_id, currency, product_id, title, variant_title, sku,
                lowest_price_30d, lowest_recorded_at, latest_price, latest_compare_at_price,
                observation_count, entries_json, updated_at
         FROM omnibus_price_ledger
         WHERE shop = $1`,
        [shop],
      );
      return res.rows.map((r) => ({
        shop: String(r.shop),
        variantId: String(r.variant_id),
        currency: normalizeOmnibusCurrency(r.currency),
        productId: String(r.product_id),
        title: String(r.title),
        variantTitle: String(r.variant_title),
        sku: String(r.sku ?? ''),
        lowestPrice30d: r.lowest_price_30d === null ? null : Number(r.lowest_price_30d),
        lowestRecordedAt: r.lowest_recorded_at
          ? new Date(String(r.lowest_recorded_at)).toISOString()
          : null,
        latestPrice: Number(r.latest_price),
        latestCompareAtPrice:
          r.latest_compare_at_price === null ? null : Number(r.latest_compare_at_price),
        observationCount: Number(r.observation_count ?? 0),
        entries: Array.isArray(r.entries_json) ? r.entries_json : [],
        updatedAt: r.updated_at ? new Date(String(r.updated_at)).toISOString() : undefined,
      }));
    },
    async upsertOmnibusLedgerRecords(shop, records) {
      if (records.length === 0) return;
      const client = await pool.connect();
      try {
        await client.query('BEGIN');
        const batchSize = 250;
        for (let i = 0; i < records.length; i += batchSize) {
          const chunk = records.slice(i, i + batchSize);
          const values: unknown[] = [];
          const placeholders: string[] = [];
          chunk.forEach((rec, idx) => {
            const base = idx * 14;
            placeholders.push(
              `($${base + 1},$${base + 2},$${base + 3},$${base + 4},$${base + 5},$${base + 6},$${base + 7},$${base + 8},$${base + 9},$${base + 10},$${base + 11},$${base + 12},$${base + 13},$${base + 14})`,
            );
            values.push(
              shop,
              rec.variantId,
              normalizeOmnibusCurrency(rec.currency),
              rec.productId,
              rec.title,
              rec.variantTitle,
              rec.sku ?? '',
              rec.lowestPrice30d,
              rec.lowestRecordedAt,
              rec.latestPrice,
              rec.latestCompareAtPrice,
              rec.observationCount,
              JSON.stringify(rec.entries ?? []),
              rec.updatedAt ?? new Date().toISOString(),
            );
          });
          await client.query(
            `INSERT INTO omnibus_price_ledger (
               shop, variant_id, currency, product_id, title, variant_title, sku,
               lowest_price_30d, lowest_recorded_at, latest_price, latest_compare_at_price,
               observation_count, entries_json, updated_at
             ) VALUES ${placeholders.join(',')}
             ON CONFLICT (shop, variant_id, currency) DO UPDATE SET
               product_id = EXCLUDED.product_id,
               title = EXCLUDED.title,
               variant_title = EXCLUDED.variant_title,
               sku = EXCLUDED.sku,
               lowest_price_30d = EXCLUDED.lowest_price_30d,
               lowest_recorded_at = EXCLUDED.lowest_recorded_at,
               latest_price = EXCLUDED.latest_price,
               latest_compare_at_price = EXCLUDED.latest_compare_at_price,
               observation_count = EXCLUDED.observation_count,
               entries_json = EXCLUDED.entries_json,
               updated_at = EXCLUDED.updated_at`,
            values,
          );
        }
        await client.query('COMMIT');
      } catch (err) {
        await client.query('ROLLBACK');
        throw err;
      } finally {
        client.release();
      }
    },
    async getMarginDriftConfig(shop) {
      const res = await pool.query('SELECT * FROM margin_drift_configs WHERE shop = $1', [shop]);
      const r = res.rows[0];
      if (!r) return null;
      const cadence = Number(r.cadence_hours);
      return {
        enabled: Boolean(r.enabled),
        minMarginPct: Number(r.min_margin_pct),
        feePct: Number(r.fee_pct),
        fixedFee: Number(r.fixed_fee),
        shippingCost: Number(r.shipping_cost),
        cadenceHours: (cadence === 6 || cadence === 12 || cadence === 24
          ? cadence
          : 24) as MarginDriftCadenceHours,
        webhookUrl: r.webhook_url ? String(r.webhook_url) : null,
        lastCheckedAt: r.last_checked_at ? new Date(String(r.last_checked_at)).toISOString() : null,
        lastAlertAt: r.last_alert_at ? new Date(String(r.last_alert_at)).toISOString() : null,
      };
    },
    async saveMarginDriftConfig(shop, config) {
      await pool.query(
        `INSERT INTO margin_drift_configs (
           shop, enabled, min_margin_pct, fee_pct, fixed_fee, shipping_cost,
           cadence_hours, webhook_url, last_checked_at, last_alert_at, updated_at
         ) VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11)
         ON CONFLICT (shop) DO UPDATE SET
           enabled = EXCLUDED.enabled,
           min_margin_pct = EXCLUDED.min_margin_pct,
           fee_pct = EXCLUDED.fee_pct,
           fixed_fee = EXCLUDED.fixed_fee,
           shipping_cost = EXCLUDED.shipping_cost,
           cadence_hours = EXCLUDED.cadence_hours,
           webhook_url = EXCLUDED.webhook_url,
           last_checked_at = EXCLUDED.last_checked_at,
           last_alert_at = EXCLUDED.last_alert_at,
           updated_at = EXCLUDED.updated_at`,
        [
          shop,
          config.enabled,
          config.minMarginPct,
          config.feePct,
          config.fixedFee,
          config.shippingCost,
          config.cadenceHours,
          config.webhookUrl,
          config.lastCheckedAt,
          config.lastAlertAt,
          new Date().toISOString(),
        ],
      );
    },
    async listEnabledMarginDriftShops(limit = 30) {
      const res = await pool.query(
        `SELECT * FROM margin_drift_configs
         WHERE enabled = TRUE
         ORDER BY last_checked_at ASC NULLS FIRST
         LIMIT $1`,
        [limit],
      );
      return res.rows.map((r) => {
        const cadence = Number(r.cadence_hours);
        return {
          shop: String(r.shop),
          config: {
            enabled: true,
            minMarginPct: Number(r.min_margin_pct),
            feePct: Number(r.fee_pct),
            fixedFee: Number(r.fixed_fee),
            shippingCost: Number(r.shipping_cost),
            cadenceHours: (cadence === 6 || cadence === 12 || cadence === 24
              ? cadence
              : 24) as MarginDriftCadenceHours,
            webhookUrl: r.webhook_url ? String(r.webhook_url) : null,
            lastCheckedAt: r.last_checked_at ? new Date(String(r.last_checked_at)).toISOString() : null,
            lastAlertAt: r.last_alert_at ? new Date(String(r.last_alert_at)).toISOString() : null,
          },
        };
      });
    },
    async listMarginDriftAlerts(shop, limit = 30) {
      const res = await pool.query(
        `SELECT * FROM margin_drift_alerts
         WHERE shop = $1
         ORDER BY checked_at DESC
         LIMIT $2`,
        [shop, limit],
      );
      return res.rows.map((r) => ({
        id: String(r.id),
        checkedAt: new Date(String(r.checked_at)).toISOString(),
        lossCount: Number(r.loss_count),
        belowFloorCount: Number(r.below_floor_count),
        missingCostCount: Number(r.missing_cost_count),
        worstUnitLoss: Number(r.worst_unit_loss),
        topRisks: Array.isArray(r.top_risks_json) ? (r.top_risks_json as MarginDriftRiskItem[]) : [],
        webhookStatus: (r.webhook_status ?? 'none') as MarginDriftWebhookStatus,
        acknowledged: Boolean(r.acknowledged),
      }));
    },
    async saveMarginDriftAlert(shop, alert) {
      await pool.query(
        `INSERT INTO margin_drift_alerts (
           id, shop, checked_at, loss_count, below_floor_count,
           missing_cost_count, worst_unit_loss, top_risks_json, webhook_status, acknowledged
         ) VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10)
         ON CONFLICT (id) DO UPDATE SET
           acknowledged = EXCLUDED.acknowledged,
           webhook_status = EXCLUDED.webhook_status`,
        [
          alert.id,
          shop,
          alert.checkedAt,
          alert.lossCount,
          alert.belowFloorCount,
          alert.missingCostCount,
          alert.worstUnitLoss,
          JSON.stringify(alert.topRisks),
          alert.webhookStatus,
          alert.acknowledged,
        ],
      );
    },
    async acknowledgeMarginDriftAlert(shop, alertId) {
      const res = await pool.query(
        `UPDATE margin_drift_alerts
         SET acknowledged = TRUE
         WHERE id = $1 AND shop = $2
         RETURNING *`,
        [alertId, shop],
      );
      const r = res.rows[0];
      if (!r) return null;
      return {
        id: String(r.id),
        checkedAt: new Date(String(r.checked_at)).toISOString(),
        lossCount: Number(r.loss_count),
        belowFloorCount: Number(r.below_floor_count),
        missingCostCount: Number(r.missing_cost_count),
        worstUnitLoss: Number(r.worst_unit_loss),
        topRisks: Array.isArray(r.top_risks_json) ? (r.top_risks_json as MarginDriftRiskItem[]) : [],
        webhookStatus: (r.webhook_status ?? 'none') as MarginDriftWebhookStatus,
        acknowledged: Boolean(r.acknowledged),
      };
    },
  };
}

export function createStore(): Store {
  const dbUrl = process.env.DATABASE_URL?.trim();
  const backend = process.env.STORE_BACKEND?.trim().toLowerCase();
  if (
    backend === 'firestore' ||
    (!dbUrl && (process.env.FIRESTORE_PROJECT_ID?.trim() || process.env.K_SERVICE))
  ) {
    return createFirestoreStore();
  }
  if (dbUrl) return createPgStore(dbUrl);
  const dataFile = process.env.STORE_FILE?.trim() || path.resolve(process.cwd(), 'data', 'store.json');
  return createJsonStore(dataFile);
}
