import fs from 'node:fs/promises';
import path from 'node:path';
import { Pool } from 'pg';
import { createDemoCatalog } from './demoCatalog.js';
import type {
  PriceJob,
  ProductVariant,
  ScheduledSale,
  ShopSession,
  SnapshotItem,
} from './types.js';

interface JsonDb {
  shops: Record<string, ShopSession>;
  jobs: PriceJob[];
  schedules: ScheduledSale[];
  demoCatalog: ProductVariant[];
}

export interface Store {
  mode: 'postgres' | 'json';
  init(): Promise<void>;
  close(): Promise<void>;
  getShop(shop: string): Promise<ShopSession | null>;
  upsertShop(session: ShopSession): Promise<void>;
  deleteShop(shop: string): Promise<void>;
  getDemoCatalog(): Promise<ProductVariant[]>;
  saveDemoCatalog(variants: ProductVariant[]): Promise<void>;
  listJobs(shop: string): Promise<PriceJob[]>;
  getJob(id: string): Promise<PriceJob | null>;
  createJob(job: PriceJob): Promise<void>;
  markJobReverted(id: string, revertedAt: string): Promise<void>;
  listSchedules(shop?: string): Promise<ScheduledSale[]>;
  getSchedule(id: string): Promise<ScheduledSale | null>;
  upsertSchedule(sale: ScheduledSale): Promise<void>;
  deleteSchedule(id: string): Promise<void>;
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
      return db.shops[shop] ?? null;
    },
    async upsertShop(session) {
      const db = await load();
      db.shops[session.shop] = session;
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
    async listJobs(shop) {
      const db = await load();
      return db.jobs
        .filter((j) => j.shop === shop)
        .sort((a, b) => b.createdAt.localeCompare(a.createdAt));
    },
    async getJob(id) {
      const db = await load();
      return db.jobs.find((j) => j.id === id) ?? null;
    },
    async createJob(job) {
      const db = await load();
      db.jobs.unshift(job);
      await save(db);
    },
    async markJobReverted(id, revertedAt) {
      const db = await load();
      const job = db.jobs.find((j) => j.id === id);
      if (job) {
        job.status = 'reverted';
        job.revertedAt = revertedAt;
        await save(db);
      }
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

  async function loadSnapshots(jobIds: string[]): Promise<Map<string, SnapshotItem[]>> {
    const map = new Map<string, SnapshotItem[]>();
    if (jobIds.length === 0) return map;
    const res = await pool.query(
      `SELECT job_id, product_id, variant_id, product_title, variant_title,
              prev_price, new_price, prev_compare_at, new_compare_at,
              prev_cost, new_cost, prev_tags, new_tags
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
      });
      map.set(row.job_id, list);
    }
    return map;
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
        plan: row.plan,
        installedAt: new Date(row.installed_at).toISOString(),
        updatedAt: new Date(row.updated_at).toISOString(),
      };
    },
    async upsertShop(s) {
      await pool.query(
        `INSERT INTO shops (shop, access_token, scope, plan, installed_at, updated_at)
         VALUES ($1, $2, $3, $4, $5, $6)
         ON CONFLICT (shop) DO UPDATE SET
           access_token = EXCLUDED.access_token,
           scope = EXCLUDED.scope,
           plan = EXCLUDED.plan,
           updated_at = EXCLUDED.updated_at`,
        [s.shop, s.accessToken, s.scope, s.plan, s.installedAt, s.updatedAt],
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
    async listJobs(shop) {
      const res = await pool.query(
        'SELECT * FROM price_jobs WHERE shop = $1 ORDER BY created_at DESC LIMIT 100',
        [shop],
      );
      const snapshots = await loadSnapshots(res.rows.map((r) => r.id));
      return res.rows.map((r) => ({
        id: r.id,
        shop: r.shop,
        kind: r.kind,
        title: r.title,
        ruleSummary: r.rule_summary,
        status: r.status,
        affectedCount: r.affected_count,
        createdAt: new Date(r.created_at).toISOString(),
        revertedAt: r.reverted_at ? new Date(r.reverted_at).toISOString() : null,
        snapshots: snapshots.get(r.id) ?? [],
      }));
    },
    async getJob(id) {
      const res = await pool.query('SELECT * FROM price_jobs WHERE id = $1', [id]);
      const r = res.rows[0];
      if (!r) return null;
      const snapshots = await loadSnapshots([r.id]);
      return {
        id: r.id,
        shop: r.shop,
        kind: r.kind,
        title: r.title,
        ruleSummary: r.rule_summary,
        status: r.status,
        affectedCount: r.affected_count,
        createdAt: new Date(r.created_at).toISOString(),
        revertedAt: r.reverted_at ? new Date(r.reverted_at).toISOString() : null,
        snapshots: snapshots.get(r.id) ?? [],
      };
    },
    async createJob(job) {
      const client = await pool.connect();
      try {
        await client.query('BEGIN');
        await client.query(
          `INSERT INTO price_jobs (id, shop, kind, title, rule_summary, status, affected_count, created_at, reverted_at)
           VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9)`,
          [
            job.id,
            job.shop,
            job.kind,
            job.title,
            job.ruleSummary,
            job.status,
            job.affectedCount,
            job.createdAt,
            job.revertedAt,
          ],
        );
        for (const s of job.snapshots) {
          await client.query(
            `INSERT INTO price_snapshots (
               job_id, product_id, variant_id, product_title, variant_title,
               prev_price, new_price, prev_compare_at, new_compare_at,
               prev_cost, new_cost, prev_tags, new_tags
             ) VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13)`,
            [
              job.id,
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
            ],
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
    async markJobReverted(id, revertedAt) {
      await pool.query(
        'UPDATE price_jobs SET status = $2, reverted_at = $3 WHERE id = $1',
        [id, 'reverted', revertedAt],
      );
    },
    async listSchedules(shop) {
      const res = shop
        ? await pool.query('SELECT * FROM scheduled_sales WHERE shop = $1 ORDER BY created_at DESC', [shop])
        : await pool.query('SELECT * FROM scheduled_sales ORDER BY created_at DESC');
      return res.rows.map((r) => ({
        id: r.id,
        shop: r.shop,
        name: r.name,
        filter: r.filter_json,
        rule: r.rule_json,
        startsAt: new Date(r.starts_at).toISOString(),
        endsAt: new Date(r.ends_at).toISOString(),
        autoRevert: r.auto_revert,
        status: r.status,
        jobId: r.job_id,
        createdAt: new Date(r.created_at).toISOString(),
      }));
    },
    async getSchedule(id) {
      const res = await pool.query('SELECT * FROM scheduled_sales WHERE id = $1', [id]);
      const r = res.rows[0];
      if (!r) return null;
      return {
        id: r.id,
        shop: r.shop,
        name: r.name,
        filter: r.filter_json,
        rule: r.rule_json,
        startsAt: new Date(r.starts_at).toISOString(),
        endsAt: new Date(r.ends_at).toISOString(),
        autoRevert: r.auto_revert,
        status: r.status,
        jobId: r.job_id,
        createdAt: new Date(r.created_at).toISOString(),
      };
    },
    async upsertSchedule(sale) {
      await pool.query(
        `INSERT INTO scheduled_sales (
           id, shop, name, filter_json, rule_json, starts_at, ends_at, auto_revert, status, job_id, created_at
         ) VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11)
         ON CONFLICT (id) DO UPDATE SET
           name = EXCLUDED.name,
           filter_json = EXCLUDED.filter_json,
           rule_json = EXCLUDED.rule_json,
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
          sale.startsAt,
          sale.endsAt,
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
  if (dbUrl) return createPgStore(dbUrl);
  const dataFile = path.resolve(process.cwd(), 'data', 'store.json');
  return createJsonStore(dataFile);
}
