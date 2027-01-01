import fs from 'node:fs/promises';
import path from 'node:path';
import { gunzipSync, gzipSync } from 'node:zlib';
import { Firestore, Timestamp, type DocumentReference } from '@google-cloud/firestore';
import { Pool, type PoolClient } from 'pg';
import { createDemoCatalog, createDemoDiscounts, createDemoMarkets } from './demoCatalog.js';
import { normalizePlan } from './shopify.js';
import type {
  AutoDiscount,
  MarketCatalogInfo,
  PlanLimits,
  PriceJob,
  ProductVariant,
  ScheduledSale,
  ShopSession,
  SnapshotItem,
} from './types.js';

const SNAPSHOT_CHUNK_BYTES = 700_000;
const PG_SNAPSHOT_BATCH_SIZE = 500;
const FIRESTORE_BATCH_LIMIT = 400;
const JOB_LIST_LIMIT = 50;
const REVERTED_GRACE_MS = 24 * 60 * 60 * 1000;
const DAY_MS = 86_400_000;

interface JsonDb {
  shops: Record<string, ShopSession>;
  jobs: PriceJob[];
  schedules: ScheduledSale[];
  demoCatalog: ProductVariant[];
  demoMarkets?: MarketCatalogInfo[];
  demoDiscounts?: AutoDiscount[];
}

export interface Store {
  mode: 'firestore' | 'postgres' | 'json';
  init(): Promise<void>;
  close(): Promise<void>;
  getShop(shop: string): Promise<ShopSession | null>;
  upsertShop(session: ShopSession): Promise<void>;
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
  markJobReverted(shop: string, id: string, revertedAt: string): Promise<void>;
  pruneSnapshots(shop: string, limits: PlanLimits, protectedJobIds: Set<string>): Promise<number>;
  listSchedules(shop?: string): Promise<ScheduledSale[]>;
  getSchedule(id: string): Promise<ScheduledSale | null>;
  upsertSchedule(sale: ScheduledSale): Promise<void>;
  deleteSchedule(id: string): Promise<void>;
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

  async function load(): Promise<JsonDb> {
    if (cache) return cache;
    try {
      const raw = await fs.readFile(filePath, 'utf8');
      cache = JSON.parse(raw) as JsonDb;
      return cache;
    } catch {
      cache = {
        shops: {},
        jobs: [],
        schedules: [],
        demoCatalog: createDemoCatalog(),
        demoMarkets: createDemoMarkets(),
        demoDiscounts: createDemoDiscounts(),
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
      return s ? { ...s, plan: normalizePlan(s.plan) } : null;
    },
    async upsertShop(session) {
      const db = await load();
      db.shops[session.shop] = { ...session, plan: normalizePlan(session.plan) };
      await save(db);
    },
    async deleteShop(shop) {
      const db = await load();
      delete db.shops[shop];
      db.jobs = db.jobs.filter((j) => j.shop !== shop);
      db.schedules = db.schedules.filter((s) => s.shop !== shop);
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
    async markJobReverted(shop, id, revertedAt) {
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
    async upsertSchedule(sale) {
      const db = await load();
      const idx = db.schedules.findIndex((s) => s.id === sale.id);
      if (idx >= 0) db.schedules[idx] = sale;
      else db.schedules.unshift(sale);
      await save(db);
    },
    async deleteSchedule(id) {
      const db = await load();
      db.schedules = db.schedules.filter((s) => s.id !== id);
      await save(db);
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
      const refs = Array.from({ length: chunkCount }, (_, i) =>
        snapRef.collection('chunks').doc(String(i)),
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
      return;
    }

    const chunkCount = Math.ceil(compressed.byteLength / SNAPSHOT_CHUNK_BYTES);
    await snapRef.set({
      jobId,
      shop,
      chunkCount,
      itemCount: snapshotCount,
      createdAt,
      expiresAt,
    });

    for (let i = 0; i < chunkCount; i += FIRESTORE_BATCH_LIMIT) {
      const batch = db.batch();
      const end = Math.min(i + FIRESTORE_BATCH_LIMIT, chunkCount);
      for (let idx = i; idx < end; idx++) {
        const slice = Buffer.from(
          compressed.subarray(idx * SNAPSHOT_CHUNK_BYTES, (idx + 1) * SNAPSHOT_CHUNK_BYTES),
        );
        batch.set(snapRef.collection('chunks').doc(String(idx)), { index: idx, data: slice });
      }
      await batch.commit();
    }
  }

  // Short-TTL in-memory cache avoids 3-5 redundant Firestore reads per API request
  const SHOP_CACHE_TTL_MS = 30_000;
  const shopCache = new Map<string, { value: ShopSession | null; expiresAt: number }>();

  return {
    mode: 'firestore',
    async init() {},
    async close() {
      shopCache.clear();
      await db.terminate();
    },
    async getShop(shop) {
      const cached = shopCache.get(shop);
      if (cached && cached.expiresAt > Date.now()) {
        return cached.value ? { ...cached.value } : null;
      }
      const doc = await db.collection('shops').doc(shop).get();
      if (!doc.exists) {
        shopCache.set(shop, { value: null, expiresAt: Date.now() + SHOP_CACHE_TTL_MS });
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
      };
      shopCache.set(shop, { value: session, expiresAt: Date.now() + SHOP_CACHE_TTL_MS });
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
      };
      await db.collection('shops').doc(session.shop).set(normalized, { merge: true });
      shopCache.set(session.shop, { value: normalized, expiresAt: Date.now() + SHOP_CACHE_TTL_MS });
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

      const schedSnap = await db.collection('schedules').where('shop', '==', shop).get();
      if (schedSnap.docs.length > 0) {
        await commitDeletes(schedSnap.docs.map((d) => d.ref));
      }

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
    async markJobReverted(shop, id, revertedAt) {
      const jobRef = db.collection('shops').doc(shop).collection('jobs').doc(id);
      await jobRef.set({ status: 'reverted', revertedAt }, { merge: true });

      const snapRef = db.collection('job_snapshots').doc(id);
      const snapDoc = await snapRef.get();
      if (snapDoc.exists) {
        await snapRef.update({
          expiresAt: Timestamp.fromMillis(Date.now() + REVERTED_GRACE_MS),
        });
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
        : await db.collection('schedules').get();
      return snap.docs
        .map((doc) => doc.data() as ScheduledSale)
        .sort((a, b) => b.createdAt.localeCompare(a.createdAt));
    },
    async getSchedule(id) {
      const doc = await db.collection('schedules').doc(id).get();
      return doc.exists ? (doc.data() as ScheduledSale) : null;
    },
    async upsertSchedule(sale) {
      await db.collection('schedules').doc(sale.id).set(sale);
    },
    async deleteSchedule(id) {
      await db.collection('schedules').doc(id).delete();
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
              prev_market_fixed, new_market_fixed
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
        const base = idx * 16;
        placeholders.push(
          `($${base + 1},$${base + 2},$${base + 3},$${base + 4},$${base + 5},$${base + 6},$${base + 7},$${base + 8},$${base + 9},$${base + 10},$${base + 11},$${base + 12},$${base + 13},$${base + 14},$${base + 15},$${base + 16})`,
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
        );
      });
      await client.query(
        `INSERT INTO price_snapshots (
           job_id, product_id, variant_id, product_title, variant_title,
           prev_price, new_price, prev_compare_at, new_compare_at,
           prev_cost, new_cost, prev_tags, new_tags, inventory_item_id,
           prev_market_fixed, new_market_fixed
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
        installedAt: new Date(row.installed_at).toISOString(),
        updatedAt: new Date(row.updated_at).toISOString(),
      };
    },
    async upsertShop(s) {
      await pool.query(
        `INSERT INTO shops (
           shop, access_token, scope, plan, refresh_token, token_expires_at,
           refresh_token_expires_at, monthly_variant_count, usage_month, installed_at, updated_at
         ) VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11)
         ON CONFLICT (shop) DO UPDATE SET
           access_token = EXCLUDED.access_token,
           scope = EXCLUDED.scope,
           plan = EXCLUDED.plan,
           refresh_token = EXCLUDED.refresh_token,
           token_expires_at = EXCLUDED.token_expires_at,
           refresh_token_expires_at = EXCLUDED.refresh_token_expires_at,
           monthly_variant_count = EXCLUDED.monthly_variant_count,
           usage_month = EXCLUDED.usage_month,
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
          s.installedAt,
          s.updatedAt,
        ],
      );
    },
    async deleteShop(shop) {
      await pool.query('DELETE FROM price_jobs WHERE shop = $1', [shop]);
      await pool.query('DELETE FROM scheduled_sales WHERE shop = $1', [shop]);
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
             has_snapshot, snapshot_count, market_meta, created_at, reverted_at
           ) VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12)`,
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
            job.createdAt,
            job.revertedAt,
          ],
        );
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
    async markJobReverted(shop, id, revertedAt) {
      await pool.query(
        'UPDATE price_jobs SET status = $3, reverted_at = $4 WHERE id = $1 AND shop = $2',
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
           job_id = EXCLUDED.job_id`,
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
